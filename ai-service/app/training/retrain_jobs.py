"""重训任务注册表：真正的排队 + 启动/停止 + 真实执行 + 状态查询。

背景：`/api/ai/drift/retrain` 与 `/api/ai/drift/retrain/{job_id}` 此前返回硬编码的
"RUNNING / 45% / Epoch 10/100, Loss 0.234" —— 前端会把它当真实训练进度渲染，
但实际上没有任何训练发生。现在改为：

1. `submit()` 创建任务（`auto_start=True` 时立即启动，保持旧接口兼容）；
   `start()` 启动/重启任务，`pause()` 停止任务，`delete()` 删除任务；
2. 后台线程真实运行 `app/training/train_xgboost.py`（训练脚本子进程可被停止）；
3. `get()` 返回该任务的真实状态（QUEUED / RUNNING / SUCCEEDED / FAILED / SKIPPED / PAUSED）；
4. 训练脚本本身不输出细粒度 epoch 进度，因此 `progress` 只表示**阶段**
   （5 排队 / 30 启动子进程 / 90 解析结果 / 100 结束），并在 `progressNote` 里写明，
   不编造百分比；`epochs/lr/batchSize` 只作为任务审计配置记录，脚本当前使用固定超参，
   这一点会写入任务日志，不假装超参被训练脚本消费。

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
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

#: 训练脚本位置（真实调用本机 Python 子进程）
_TRAIN_SCRIPT = Path(__file__).resolve().parent / "train_xgboost.py"
_TRAIN_LSTM = Path(__file__).resolve().parent.parent.parent / "scripts" / "training" / "train_lstm_displacement.py"
_TRAIN_YOLO = Path(__file__).resolve().parent.parent.parent / "scripts" / "training" / "train_crack_yolo.py"
_AI_ROOT = Path(__file__).resolve().parent.parent.parent
_MODELS_DIR = _AI_ROOT / "models"
_DATASETS_DIR = _AI_ROOT / "datasets"
_REPO_ROOT = _AI_ROOT

#: 支持的模型族（key 归一化后）与展示名 / 白名单数据集
FAMILY_LABELS: Dict[str, str] = {
    "xgboost": "XGBoost 综合研判",
    "lstm": "LSTM 位移预测",
    "yolo": "YOLO 图像检测",
}
FAMILY_MODEL_IDS: Dict[str, str] = {
    "xgboost": "xgboost_fusion",
    "lstm": "lstm_displacement",
    "yolo": "yolov8n-business",
}
#: 数据集代码 → 本机真实数据路径（只允许白名单，禁止客户端传任意路径）
FAMILY_DATASETS: Dict[str, Dict[str, Path]] = {
    "xgboost": {"feedback_real": _DATASETS_DIR / "feedback", "feedback_augmented": _DATASETS_DIR / "feedback"},
    "lstm": {"lstm_displacement_rate": _DATASETS_DIR / "lstm-displacement" / "device_metric.csv"},
    "yolo": {"disaster_v2": _DATASETS_DIR / "disaster-v2"},
}
DATASET_LABELS: Dict[str, str] = {
    "feedback_real": "真实反馈样本（带设备特征快照）",
    "feedback_augmented": "真实反馈 + 物理规则合成补足（标注合成比例）",
    "lstm_displacement_rate": "真实位移速率时序（PostgreSQL device_metric 导出）",
    "disaster_v2": "disaster-v2 真实标注数据集（770 图 / 2632 框）",
}


def normalize_family(family: Optional[str] = None, model_id: Optional[str] = None) -> str:
    """把前端/接口传入的模型族名称归一化为内部 key。"""
    raw = (family or "").strip().lower()
    if not raw:
        mid = (model_id or "").lower()
        if "lstm" in mid:
            raw = "lstm"
        elif "yolo" in mid:
            raw = "yolo"
        else:
            raw = "xgboost"
    if "lstm" in raw:
        return "lstm"
    if "yolo" in raw or "图像" in raw or "yolo" in raw:
        return "yolo"
    if "xgboost" in raw or "综合研判" in raw or "fusion" in raw:
        return "xgboost"
    raise ValueError(f"不支持的模型族：{family}（当前支持：{', '.join(FAMILY_LABELS.values())}）")


def validate_dataset(family_key: str, dataset: Optional[str], has_custom_runner: bool = False) -> Optional[str]:
    """校验数据集代码并返回路径字符串；自定义 runner 的测试任务可无数据集。"""
    allowed = FAMILY_DATASETS[family_key]
    if dataset is None or str(dataset).strip() == "":
        if has_custom_runner:
            return None
        raise ValueError(f"缺少数据集代码；{FAMILY_LABELS[family_key]} 支持：{', '.join(allowed.keys())}")
    code = str(dataset).strip()
    if code not in allowed:
        raise ValueError(
            f"数据集「{code}」不在 {FAMILY_LABELS[family_key]} 白名单中；支持：{', '.join(allowed.keys())}"
        )
    return str(allowed[code])


#: runner 协议：(job) -> (returncode, stdout, stderr)
Runner = Callable[["RetrainJob"], Tuple[int, str, str]]


@dataclass
class RetrainJob:
    """一次重训任务的真实状态。"""

    job_id: str
    model_id: str
    reason: str
    dataset: Optional[str] = None
    family: Optional[str] = None
    epochs: Optional[int] = None
    lr: Optional[float] = None
    batch_size: Optional[int] = None
    allow_synthetic: bool = False
    #: 模型族专属超参数（imgsz / inputSize / horizon / hiddenSize / device / exportOnnx ...）
    params: Dict[str, Any] = field(default_factory=dict)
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
        # camelCase 与既有 API 返回风格保持一致（显式构造，避免把运行态对象带出）
        return {
            "jobId": self.job_id,
            "modelId": self.model_id,
            "reason": self.reason,
            "dataset": self.dataset,
            "family": self.family,
            "epochs": self.epochs,
            "lr": self.lr,
            "batchSize": self.batch_size,
            "allowSynthetic": self.allow_synthetic,
            "params": {k: v for k, v in (self.params or {}).items() if not str(k).startswith("_")},
            "status": self.status,
            "progress": self.progress,
            "progressNote": self.progress_note,
            "createdAt": self.created_at,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "logs": list(self.logs),
            "error": self.error,
            "returncode": self.returncode,
            "result": self.result,
        }


class RetrainJobRegistry:
    """进程内训练任务表。

    线程安全但**非分布式**：单进程内多线程共享一个 registry；多副本部署时每个副本
    只能看到自己发起的任务，届时需换 Redis/DB 队列。
    """

    def __init__(self, max_jobs: int = 50, state_file: Optional[Path] = None) -> None:
        self._jobs: Dict[str, RetrainJob] = {}
        self._order: List[str] = []
        self._runtime: Dict[str, Dict[str, Any]] = {}
        # 使用 RLock：_run 持锁时可能经 _default_runner_for 再次进入，避免自锁
        self._lock = threading.RLock()
        self._max_jobs = max_jobs
        #: 生产单例传入 data/retrain_jobs.json 做任务历史持久化；单元测试默认纯内存
        self._state_file = state_file
        if self._state_file is not None:
            self._load_state()

    # ---------- 对外接口 ---------- #
    def submit(
        self,
        model_id: str,
        reason: str,
        dataset: Optional[str] = None,
        samples: Optional[int] = None,
        force: bool = True,
        runner: Optional[Runner] = None,
        *,
        auto_start: bool = True,
        family: Optional[str] = None,
        epochs: Optional[int] = None,
        lr: Optional[float] = None,
        batch_size: Optional[int] = None,
        allow_synthetic: bool = False,
        params: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """创建训练任务；auto_start=True 时立即启动（兼容旧行为）。"""
        family_key = normalize_family(family, model_id)
        family_label = FAMILY_LABELS[family_key]
        merged_params: Dict[str, Any] = dict(params or {})
        # 顶层参数兼容旧调用（epochs/lr/batchSize）；params 里的同名值优先级更高
        if epochs is not None and "epochs" not in merged_params:
            merged_params["epochs"] = epochs
        if lr is not None and "lr" not in merged_params:
            merged_params["lr"] = lr
        if batch_size is not None and "batchSize" not in merged_params:
            merged_params["batchSize"] = batch_size
        if allow_synthetic:
            merged_params["allowSynthetic"] = True
        allow_synth = bool(merged_params.get("allowSynthetic", allow_synthetic))
        # 校验数据集白名单：自定义 runner 的单元测试允许无数据集
        dataset_path = validate_dataset(family_key, dataset, has_custom_runner=runner is not None)
        resolved_dataset = dataset if dataset is not None else None

        job = RetrainJob(
            job_id=f"retrain-{uuid.uuid4().hex[:8]}",
            model_id=model_id or FAMILY_MODEL_IDS[family_key],
            reason=reason,
            dataset=resolved_dataset,
            family=family_label,
            epochs=epochs,
            lr=lr,
            batch_size=batch_size,
            allow_synthetic=allow_synth,
            params=merged_params,
            created_at=_now(),
            progress_note="已入队，等待执行" if auto_start else "已创建，等待手动启动",
        )
        # 记录解析后的本机数据路径，便于日志排查（不把绝对路径直接暴露给前端）
        if dataset_path:
            merged_params["_dataset_path"] = dataset_path
        with self._lock:
            self._jobs[job.job_id] = job
            self._order.append(job.job_id)
            self._runtime[job.job_id] = {
                "runner": runner,
                "samples": samples,
                "force": force,
                "cancel": threading.Event(),
                "proc": None,
            }
            self._evict_locked()
            self._persist_locked()

        if auto_start:
            self.start(job.job_id)
        logger.info(
            "训练任务已创建: %s model=%s family=%s auto_start=%s",
            job.job_id, model_id, family, auto_start,
        )
        return job.to_dict()

    def start(self, job_id: str) -> Optional[Dict[str, Any]]:
        """启动排队中/已停止/失败的任务；已在运行时直接返回当前状态。"""
        with self._lock:
            job = self._jobs.get(job_id)
            runtime = self._runtime.get(job_id)
            if job is None or runtime is None:
                return None
            if job.status == "RUNNING":
                return job.to_dict()
            if job.status in ("SUCCEEDED", "SKIPPED"):
                return job.to_dict()
            runtime["cancel"] = threading.Event()
            runtime["proc"] = None
            job.status = "RUNNING"
            job.started_at = _now()
            job.finished_at = None
            job.progress = 30
            job.progress_note = "训练子进程启动中"
            job.error = None
            job.returncode = None
            job.logs.append(f"[{_now()}] 任务启动：model={job.model_id} reason={job.reason}")
            self._persist_locked()
            thread = threading.Thread(
                target=self._run,
                args=(job_id,),
                name=f"retrain-{job_id}",
                daemon=True,
            )
        thread.start()
        with self._lock:
            return job.to_dict()

    def pause(self, job_id: str) -> Optional[Dict[str, Any]]:
        """停止运行中/排队中的任务，状态置为 PAUSED（可再次 start）。"""
        with self._lock:
            job = self._jobs.get(job_id)
            runtime = self._runtime.get(job_id)
            if job is None or runtime is None:
                return None
            if job.status in ("SUCCEEDED", "SKIPPED", "FAILED"):
                return job.to_dict()
            runtime["cancel"].set()
            proc = runtime.get("proc")
            if proc is not None and proc.poll() is None:
                try:
                    proc.terminate()
                except Exception:  # noqa: BLE001
                    logger.warning("终止训练子进程失败: %s", job_id)
            job.status = "PAUSED"
            job.progress_note = "已手动停止，可重新启动"
            job.finished_at = _now()
            job.logs.append(f"[{_now()}] 任务已手动停止")
            self._persist_locked()
            return job.to_dict()

    def delete(self, job_id: str) -> bool:
        """删除任务；运行中的任务会先终止子进程。"""
        with self._lock:
            job = self._jobs.get(job_id)
            runtime = self._runtime.get(job_id)
            if job is None:
                return False
            if runtime is not None:
                runtime["cancel"].set()
                proc = runtime.get("proc")
                if proc is not None and proc.poll() is None:
                    try:
                        proc.terminate()
                    except Exception:  # noqa: BLE001
                        pass
            self._jobs.pop(job_id, None)
            self._runtime.pop(job_id, None)
            if job_id in self._order:
                self._order.remove(job_id)
            self._persist_locked()
            return True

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
            if job is None or job["status"] in ("SUCCEEDED", "FAILED", "SKIPPED", "PAUSED"):
                return job
            time.sleep(0.05)
        return self.get(job_id)

    # ---------- 内部实现 ---------- #
    def _run(self, job_id: str) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            runtime = self._runtime.get(job_id)
            if job is None or runtime is None:
                return
            runner: Runner = runtime["runner"] or self._default_runner_for(job_id)
            cancel: threading.Event = runtime["cancel"]

        if job.dataset:
            desc = DATASET_LABELS.get(str(job.dataset), str(job.dataset))
            if (job.family or "").startswith("XGBoost"):
                desc += f"；合成补足={'开启' if job.allow_synthetic else '关闭'}"
            job.logs.append(f"dataset={job.dataset}（{desc}）")
        if (job.family or "").startswith("XGBoost") and (
            job.epochs is not None or job.lr is not None or job.batch_size is not None
        ):
            job.logs.append(
                "epochs/lr/batchSize 仅记录为任务配置；当前 train_xgboost.py 脚本使用固定超参"
            )

        try:
            returncode, stdout, stderr = runner(job)
            if cancel.is_set() or job.status == "PAUSED":
                return
            job.returncode = returncode
            job.progress = 90
            job.progress_note = "解析训练结果"

            for line in _tail_lines(stdout, 12):
                job.logs.append(f"stdout| {line}")

            parsed = _parse_train_result(stdout)
            if returncode == 0:
                job.status = "SUCCEEDED"
                job.progress = 100
                fam_label = job.family or ""
                if fam_label.startswith("YOLO"):
                    exported = bool((parsed or {}).get("export_onnx")) if parsed else bool((job.params or {}).get("exportOnnx"))
                    job.progress_note = ("训练完成，ONNX 已导出（旧模型已备份）" if exported
                                         else "训练完成，权重已保存（未覆盖线上 ONNX）")
                elif fam_label.startswith("LSTM"):
                    job.progress_note = "训练完成，LSTM 权重已更新（重启 AI 服务后生效）"
                else:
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
                if parsed and parsed.get("reason"):
                    job.error = str(parsed.get("reason"))[:800]
                else:
                    job.error = (stderr or stdout or "")[-800:] or f"训练脚本退出码 {returncode}"
                job.logs.append(f"[{_now()}] 训练失败 rc={returncode}")
        except subprocess.TimeoutExpired as exc:  # pragma: no cover - 真跑超时才触发
            if not cancel.is_set():
                job.status = "FAILED"
                job.progress = 100
                job.progress_note = "训练超时"
                job.error = f"训练超时（{exc.timeout}s）"
                job.logs.append(f"[{_now()}] 训练超时")
        except Exception as exc:  # noqa: BLE001
            if not cancel.is_set():
                job.status = "FAILED"
                job.progress = 100
                job.progress_note = "训练异常"
                job.error = str(exc)
                job.logs.append(f"[{_now()}] 训练异常: {exc}")
                logger.exception("重训任务 %s 异常", job.job_id)
        finally:
            if not cancel.is_set():
                job.finished_at = _now()
            with self._lock:
                if job_id in self._runtime:
                    self._runtime[job_id]["proc"] = None
                self._persist_locked()

    def _default_runner_for(self, job_id: str) -> Runner:
        with self._lock:
            runtime = self._runtime.get(job_id) or {}
            samples = runtime.get("samples")
            force = runtime.get("force", True)
        return lambda job: self._run_subprocess(job_id, job, samples, force)

    def _run_subprocess(
        self,
        job_id: str,
        job: RetrainJob,
        samples: Optional[int],
        force: bool,
    ) -> Tuple[int, str, str]:
        """真正调用对应模型族训练脚本，并登记 Popen 以便 pause() 终止。"""
        try:
            family_key = normalize_family(job.family, job.model_id)
        except ValueError as exc:
            return 1, "", str(exc)
        p = job.params or {}
        epochs = _int_param(p.get("epochs"), job.epochs, 1, 500, 50)
        lr = _float_param(p.get("lr"), job.lr, 0.00001, 0.1, 0.001)
        batch_size = _int_param(p.get("batchSize"), job.batch_size, 1, 128, 32)

        if family_key == "xgboost":
            script = _TRAIN_SCRIPT
            if not script.exists():
                return 1, "", f"训练脚本不存在: {script}"
            cmd = [sys.executable, str(script), "--samples", str(samples or _int_param(p.get("samples"), None, 10, 20000, 1500))]
            if force:
                cmd.append("--force")
            if job.allow_synthetic:
                cmd.append("--allow-synthetic")
        elif family_key == "lstm":
            script = _TRAIN_LSTM
            if not script.exists():
                return 1, "", f"训练脚本不存在: {script}"
            try:
                data_path = p.get("_dataset_path") or validate_dataset("lstm", job.dataset)
            except ValueError as exc:
                return 1, "", str(exc)
            cmd = [
                sys.executable, str(script),
                "--data", str(data_path),
                "--metric", str(p.get("metric") or "displacement_rate"),
                "--input-size", str(_int_param(p.get("inputSize"), None, 10, 240, 30)),
                "--horizon", str(_int_param(p.get("horizon"), None, 1, 60, 7)),
                "--epochs", str(epochs),
                "--lr", str(lr),
                "--hidden-size", str(_int_param(p.get("hiddenSize"), None, 8, 512, 64)),
                "--output-dir", str(_MODELS_DIR),
            ]
            if job.allow_synthetic:
                cmd.append("--allow-synthetic")
        elif family_key == "yolo":
            script = _TRAIN_YOLO
            if not script.exists():
                return 1, "", f"训练脚本不存在: {script}"
            try:
                data_path = p.get("_dataset_path") or validate_dataset("yolo", job.dataset)
            except ValueError as exc:
                return 1, "", str(exc)
            pretrained = _MODELS_DIR / "pretrained" / "yolov8n.pt"
            model_arg = str(pretrained) if pretrained.exists() else "yolov8n.pt"
            cmd = [
                sys.executable, str(script),
                "--data", str(data_path),
                "--model", model_arg,
                "--epochs", str(_int_param(p.get("epochs"), job.epochs, 1, 200, 30)),
                "--imgsz", str(_int_param(p.get("imgsz"), None, 160, 1280, 640)),
                "--batch", str(batch_size),
                "--workers", str(_int_param(p.get("workers"), None, 0, 16, 0)),
                "--device", str(p.get("device") or "cpu"),
                "--project", str(_AI_ROOT / "runs" / "detect"),
                "--name", f"job-{job_id}",
            ]
            if bool(p.get("noPlots", True)):
                cmd.append("--no-plots")
            if bool(p.get("exportOnnx", False)):
                cmd.append("--export-onnx")
                cmd += ["--models-dir", str(_MODELS_DIR)]
        else:  # pragma: no cover
            return 1, "", f"未支持的模型族: {family_key}"

        job.logs.append("[runner] family=" + FAMILY_LABELS[family_key]
                        + " cmd=" + " ".join(cmd[1:]))
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            cwd=str(_REPO_ROOT),
        )
        # YOLO/LSTM 可能跑数分钟；给足 2 小时超时，仍支持 pause() 终止子进程
        timeout_sec = 7200 if family_key in ("yolo", "lstm") else 1800
        with self._lock:
            runtime = self._runtime.get(job_id)
            if runtime is not None:
                runtime["proc"] = proc
                if runtime["cancel"].is_set():
                    proc.terminate()
        try:
            stdout, stderr = proc.communicate(timeout=timeout_sec)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        return proc.returncode, stdout or "", stderr or ""

    def _evict_locked(self) -> None:
        if len(self._order) <= self._max_jobs:
            return
        overflow = len(self._order) - self._max_jobs
        for job_id in self._order[:overflow]:
            self._jobs.pop(job_id, None)
            self._runtime.pop(job_id, None)
        del self._order[:overflow]

    def _persist_locked(self) -> None:
        """把任务快照原子写入 JSON 文件（仅持久化单例；测试内存实例跳过）。"""
        if self._state_file is None:
            return
        try:
            self._state_file.parent.mkdir(parents=True, exist_ok=True)
            data = [self._jobs[i].to_dict() for i in self._order if i in self._jobs]
            tmp = self._state_file.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(self._state_file)
        except Exception:  # noqa: BLE001
            logger.warning("持久化训练任务历史失败", exc_info=True)

    def _load_state(self) -> None:
        """服务重启后恢复历史任务；上次未结束的任务标记为 PAUSED（可重新启动）。"""
        if self._state_file is None or not self._state_file.exists():
            return
        try:
            raw = json.loads(self._state_file.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            logger.warning("读取训练任务历史失败，忽略旧文件", exc_info=True)
            return
        if not isinstance(raw, list):
            return
        with self._lock:
            for d in raw[-self._max_jobs:]:
                if not isinstance(d, dict) or not d.get("jobId"):
                    continue
                status = str(d.get("status") or "PAUSED")
                note = str(d.get("progressNote") or "")
                if status == "RUNNING":
                    status = "PAUSED"
                    note = "AI 服务重启中断，可重新启动"
                job = RetrainJob(
                    job_id=str(d["jobId"]),
                    model_id=str(d.get("modelId") or "xgboost_fusion"),
                    reason=str(d.get("reason") or ""),
                    dataset=d.get("dataset"),
                    family=d.get("family"),
                    epochs=d.get("epochs"),
                    lr=d.get("lr"),
                    batch_size=d.get("batchSize"),
                    allow_synthetic=bool(d.get("allowSynthetic")),
                    params=dict(d.get("params") or {}),
                    status=status,
                    progress=int(d.get("progress") or 100),
                    progress_note=note,
                    created_at=str(d.get("createdAt") or ""),
                    started_at=d.get("startedAt"),
                    finished_at=d.get("finishedAt"),
                    logs=list(d.get("logs") or []),
                    error=d.get("error"),
                    returncode=d.get("returncode"),
                    result=d.get("result"),
                )
                self._jobs[job.job_id] = job
                self._order.append(job.job_id)
                self._runtime[job.job_id] = {
                    "runner": None,
                    "samples": None,
                    "force": True,
                    "cancel": threading.Event(),
                    "proc": None,
                }


def _parse_train_result(stdout: str) -> Optional[Dict[str, Any]]:
    """解析训练脚本输出的结果 JSON。

    新脚本统一输出一行 `TRAIN_RESULT_JSON={...}`（避免日志中其它花括号干扰）；
    xgboost 旧脚本直接 print 多行 JSON，保留兼容解析。
    """
    if not stdout:
        return None
    marker = "TRAIN_RESULT_JSON="
    idx = stdout.rfind(marker)
    if idx >= 0:
        tail = stdout[idx + len(marker):].strip()
        line = tail.splitlines()[0] if tail else ""
        if line:
            try:
                return json.loads(line)
            except Exception:  # noqa: BLE001
                pass
    start = stdout.find("{")
    if start < 0:
        return None
    try:
        return json.loads(stdout[start:])
    except Exception:  # noqa: BLE001
        return None


def _int_param(value: Any, fallback: Optional[int], lo: int, hi: int, default: int) -> int:
    try:
        v = int(value) if value is not None else (int(fallback) if fallback is not None else default)
    except (TypeError, ValueError):
        v = default
    return max(lo, min(hi, v))


def _float_param(value: Any, fallback: Optional[float], lo: float, hi: float, default: float) -> float:
    try:
        v = float(value) if value is not None else (float(fallback) if fallback is not None else default)
    except (TypeError, ValueError):
        v = default
    return max(lo, min(hi, v))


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
                state_file = Path(__file__).resolve().parents[2] / "data" / "retrain_jobs.json"
                _registry = RetrainJobRegistry(state_file=state_file)
    return _registry