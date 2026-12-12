"""重训任务注册表：真正的排队 + 执行 + 状态查询。

背景：`/api/ai/drift/retrain` 与 `/api/ai/drift/retrain/{job_id}` 此前返回硬编码的
"RUNNING / 45% / Epoch 10/100, Loss 0.234" —— 前端会把它当真实训练进度渲染，
但实际上没有任何训练发生。现在改为：

1. `submit()` 真的启动一个后台线程，跑 `app/training/train_xgboost.py`；
2. `get()` 返回该任务的真实状态（QUEUED / RUNNING / SUCCEEDED / FAILED）；
3. 训练脚本本身不输出细粒度 epoch 进度，因此 `progress` 只表示**阶段**
   （5 排队 / 30 启动子进程 / 90 解析结果 / 100 结束），并在 `progressNote` 里写明，
   不编造百分比。

任务表是进程内的（单实例部署够用）；多副本部署时需要换成 Redis/DB 队列，
这一点在 `RetrainJobRegistry` 的注释里标注，避免被误当成分布式队列。
"""
from __future__ import annotations

import json
import logging
import subprocess
import sys
import threading
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

#: 训练脚本位置（与 feedback.py 使用的是同一个脚本）
_TRAIN_SCRIPT = Path(__file__).resolve().parent / "train_xgboost.py"
_REPO_ROOT = Path(__file__).resolve().parent.parent.parent

#: runner 协议：(job) -> (returncode, stdout, stderr)
Runner = Callable[["RetrainJob"], Tuple[int, str, str]]


@dataclass
class RetrainJob:
    """一次重训任务的真实状态。"""

    job_id: str
    model_id: str
    reason: str
    dataset: Optional[str] = None
    status: str = "QUEUED"
    progress: int = 5
    progress_note: str = "已入队，等待执行"
    created_at: str = ""
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    logs: List[str] = field(default_factory=list)
    error: Optional[str] = None
    returncode: Optional[int] = None
    #: 训练脚本 stdout 里的 JSON 结果（含 status/samples/val_auc 等），成功时才有
    result: Optional[Dict[str, Any]] = None

    def to_dict(self) -> Dict[str, Any]:
        data = asdict(self)
        # camelCase 与既有 API 返回风格保持一致
        return {
            "jobId": data["job_id"],
            "modelId": data["model_id"],
            "reason": data["reason"],
            "dataset": data["dataset"],
            "status": data["status"],
            "progress": data["progress"],
            "progressNote": data["progress_note"],
            "createdAt": data["created_at"],
            "startedAt": data["started_at"],
            "finishedAt": data["finished_at"],
            "logs": data["logs"],
            "error": data["error"],
            "returncode": data["returncode"],
            "result": data["result"],
        }


class RetrainJobRegistry:
    """进程内训练任务表。

    线程安全但**非分布式**：单进程内多线程共享一个 registry；多副本部署时每个副本
    只能看到自己发起的任务，届时需换 Redis/DB 队列。
    """

    def __init__(self, max_jobs: int = 50) -> None:
        self._jobs: Dict[str, RetrainJob] = {}
        self._order: List[str] = []
        self._lock = threading.Lock()
        self._max_jobs = max_jobs

    # ---------- 对外接口 ---------- #
    def submit(
        self,
        model_id: str,
        reason: str,
        dataset: Optional[str] = None,
        samples: Optional[int] = None,
        force: bool = True,
        runner: Optional[Runner] = None,
    ) -> Dict[str, Any]:
        """创建并启动一个真实训练任务，立即返回任务快照（含 jobId）。"""
        job = RetrainJob(
            job_id=f"retrain-{uuid.uuid4().hex[:8]}",
            model_id=model_id,
            reason=reason,
            dataset=dataset,
            created_at=_now(),
        )
        with self._lock:
            self._jobs[job.job_id] = job
            self._order.append(job.job_id)
            self._evict_locked()

        thread = threading.Thread(
            target=self._run,
            args=(job, runner or (lambda j: _default_runner(j, samples, force))),
            name=f"retrain-{job.job_id}",
            daemon=True,
        )
        thread.start()
        logger.info("重训任务入队: %s model=%s reason=%s", job.job_id, model_id, reason)
        return job.to_dict()

    def get(self, job_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.to_dict() if job else None

    def list_recent(self, limit: int = 20) -> List[Dict[str, Any]]:
        with self._lock:
            ids = list(reversed(self._order))[: max(1, limit)]
            return [self._jobs[i].to_dict() for i in ids if i in self._jobs]

    def wait(self, job_id: str, timeout: float = 30.0) -> Optional[Dict[str, Any]]:
        """仅测试使用：等待任务结束，避免断言时还在 RUNNING。"""
        import time

        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            job = self.get(job_id)
            if job is None or job["status"] in ("SUCCEEDED", "FAILED", "SKIPPED"):
                return job
            time.sleep(0.05)
        return self.get(job_id)

    # ---------- 内部实现 ---------- #
    def _run(
        self,
        job: RetrainJob,
        runner: Runner,
    ) -> None:
        job.status = "RUNNING"
        job.started_at = _now()
        job.progress = 30
        job.progress_note = "训练子进程启动中"
        job.logs.append(f"[{_now()}] 任务开始：model={job.model_id} reason={job.reason}")
        if job.dataset:
            # 训练脚本当前只用 FeedbackStore + 合成数据；dataset 仅作审计标记，不假装被使用
            job.logs.append(
                f"dataset={job.dataset} 仅作审计标记；训练数据来自 FeedbackStore 真实反馈 + 合成补足"
            )

        try:
            returncode, stdout, stderr = runner(job)
            job.returncode = returncode
            job.progress = 90
            job.progress_note = "解析训练结果"

            for line in _tail_lines(stdout, 12):
                job.logs.append(f"stdout| {line}")

            parsed = _parse_train_result(stdout)
            if returncode == 0:
                job.status = "SUCCEEDED"
                job.progress = 100
                job.progress_note = "训练完成，模型文件已更新"
                job.result = parsed
                job.logs.append(f"[{_now()}] 训练成功")
            elif parsed and parsed.get("status") == "skipped":
                # 训练脚本对「真实特征样本不足」是刻意 skipped，不是故障：
                # 单列 SKIPPED 状态，避免把数据不足误报成训练失败。
                job.status = "SKIPPED"
                job.progress = 100
                job.progress_note = "训练跳过：" + str(parsed.get("reason", ""))[:160]
                job.result = parsed
                job.logs.append(f"[{_now()}] 训练被跳过（样本不足），非故障")
            else:
                job.status = "FAILED"
                job.progress = 100
                job.progress_note = "训练失败"
                job.error = (stderr or stdout or "")[-800:] or f"训练脚本退出码 {returncode}"
                job.logs.append(f"[{_now()}] 训练失败 rc={returncode}")
        except subprocess.TimeoutExpired as exc:  # pragma: no cover - 真跑超时才触发
            job.status = "FAILED"
            job.progress = 100
            job.progress_note = "训练超时"
            job.error = f"训练超时（{exc.timeout}s）"
            job.logs.append(f"[{_now()}] 训练超时")
        except Exception as exc:  # noqa: BLE001
            job.status = "FAILED"
            job.progress = 100
            job.progress_note = "训练异常"
            job.error = str(exc)
            job.logs.append(f"[{_now()}] 训练异常: {exc}")
            logger.exception("重训任务 %s 异常", job.job_id)
        finally:
            job.finished_at = _now()

    def _evict_locked(self) -> None:
        if len(self._order) <= self._max_jobs:
            return
        overflow = len(self._order) - self._max_jobs
        for job_id in self._order[:overflow]:
            self._jobs.pop(job_id, None)
        del self._order[:overflow]


def _default_runner(
    job: RetrainJob,
    samples: Optional[int] = None,
    force: bool = True,
) -> Tuple[int, str, str]:
    """真正调用训练脚本。"""
    if not _TRAIN_SCRIPT.exists():
        return 1, "", f"训练脚本不存在: {_TRAIN_SCRIPT}"
    cmd = [sys.executable, str(_TRAIN_SCRIPT), "--samples", str(samples or 1500)]
    if force:
        cmd.append("--force")
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=900,
        cwd=str(_REPO_ROOT),
    )
    return proc.returncode, proc.stdout or "", proc.stderr or ""


def _parse_train_result(stdout: str) -> Optional[Dict[str, Any]]:
    """训练脚本最后会 print 一段 JSON（ensure_ascii=False, indent=2）。"""
    if not stdout:
        return None
    start = stdout.find("{")
    if start < 0:
        return None
    try:
        return json.loads(stdout[start:])
    except Exception:  # noqa: BLE001
        return None


def _tail_lines(text: str, n: int) -> List[str]:
    lines = [ln for ln in (text or "").splitlines() if ln.strip()]
    return lines[-n:]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


_registry: Optional[RetrainJobRegistry] = None
_registry_lock = threading.Lock()


def get_retrain_registry() -> RetrainJobRegistry:
    global _registry
    if _registry is None:
        with _registry_lock:
            if _registry is None:
                _registry = RetrainJobRegistry()
    return _registry