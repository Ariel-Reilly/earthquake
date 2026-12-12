"""融合结果库 + 多模态权重配置（v1.8.0）。

背景：`/api/ai/multimodal/insight|contributions|refresh` 此前直接返回硬编码的
87.5 分与「青龙坡区域出现明显地表形变」这类编造描述，只靠 `mock: true` 标记提醒。
现在改为：

1. `FusionEngine.fuse()` 每次计算后把结果写入本库（内存 deque + JSONL 落盘）；
2. insight / contributions 读最近一次真实融合结果，没有就返回明确空态；
3. refresh 用该事件上次的模态输入**真正重算**（权重改动后重算结果会变）；
4. 各灾害类型的权重配置持久化到 JSON，PUT 后真实生效。

持久化风格与 `feedback_store` 一致：内存 + JSONL/JSON 落盘，读失败不影响服务启动。
"""
from __future__ import annotations

import json
import logging
import os
import threading
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

#: 融合库目录；容器内可用 AI_FUSION_DIR 挂载到持久卷
FUSION_DIR = Path(
    os.getenv("AI_FUSION_DIR")
    or (Path(__file__).resolve().parent.parent.parent / "models" / "fusion")
)
FUSION_FILE = FUSION_DIR / "fusion_results.jsonl"
WEIGHTS_FILE = FUSION_DIR / "weights.json"

#: 模态白名单，PUT /weights 时用于拒绝拼写错误导致的“静默无效权重”
KNOWN_MODALS = ("satellite", "forecast", "social_media", "device")


class FusionStore:
    """融合结果与权重配置存储（线程安全，内存 + 落盘）。"""

    def __init__(self, max_size: int = 2000, persist_dir: Optional[Path] = None) -> None:
        self._lock = threading.Lock()
        self._items: deque = deque(maxlen=max_size)
        self._dir = Path(persist_dir) if persist_dir else FUSION_DIR
        self._result_file = self._dir / "fusion_results.jsonl"
        self._weights_file = self._dir / "weights.json"
        self._weights: Dict[str, Dict[str, float]] = {}
        self._load_from_disk()

    # ---------- 融合结果 ---------- #
    def save(self, record: Dict[str, Any]) -> None:
        with self._lock:
            self._items.append(record)
            self._append_jsonl(record)

    def latest(self, event_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            for item in reversed(self._items):
                if item.get("eventId") == event_id:
                    return dict(item)
        return None

    def history(self, event_id: str, limit: int = 20) -> List[Dict[str, Any]]:
        with self._lock:
            matched = [dict(i) for i in self._items if i.get("eventId") == event_id]
        return list(reversed(matched))[: max(1, limit)]

    # ---------- 权重配置 ---------- #
    def get_weights(self, disaster_type: str, defaults: Dict[str, float]) -> Dict[str, float]:
        with self._lock:
            stored = self._weights.get(disaster_type) or self._weights.get("default")
            if stored:
                return dict(stored)
        return dict(defaults)

    def set_weights(self, disaster_type: str, weights: Dict[str, float]) -> Dict[str, float]:
        with self._lock:
            self._weights[disaster_type] = dict(weights)
            self._persist_weights_locked()
            return dict(weights)

    def has_custom_weights(self, disaster_type: str) -> bool:
        with self._lock:
            return bool(self._weights.get(disaster_type))

    # ---------- 内部 ---------- #
    def _load_from_disk(self) -> None:
        if self._result_file.exists():
            try:
                with self._result_file.open("r", encoding="utf-8") as fh:
                    for line in fh:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            self._items.append(json.loads(line))
                        except json.JSONDecodeError:
                            continue
            except OSError:
                logger.warning("融合结果库读取失败，按空库启动: %s", self._result_file)

        if self._weights_file.exists():
            try:
                self._weights = json.loads(self._weights_file.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                logger.warning("融合权重配置读取失败，使用默认权重: %s", self._weights_file)

    def _append_jsonl(self, record: Dict[str, Any]) -> None:
        try:
            self._result_file.parent.mkdir(parents=True, exist_ok=True)
            with self._result_file.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        except OSError:
            logger.warning("融合结果落盘失败（不影响本次响应）: %s", self._result_file)

    def _persist_weights_locked(self) -> None:
        try:
            self._weights_file.parent.mkdir(parents=True, exist_ok=True)
            self._weights_file.write_text(
                json.dumps(self._weights, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        except OSError:
            logger.warning("融合权重落盘失败（内存已生效，重启会丢）: %s", self._weights_file)


def fusion_result_to_record(result: Any, weights: Optional[Dict[str, float]] = None) -> Dict[str, Any]:
    """把 FusionResult 转成可落盘的 dict；保留各模态原始 details，供 refresh 重算。"""
    return {
        "eventId": result.event_id,
        "fusedScore": result.fused_score,
        "level": result.level,
        "confidence": result.confidence,
        "contributions": result.contributions,
        "modalScores": {
            modal: {
                "score": score.score,
                "confidence": score.confidence,
                "details": score.details or {},
            }
            for modal, score in result.modal_scores.items()
        },
        "modalDetails": result.modal_details,
        "explanation": result.explanation,
        "createdAt": result.created_at,
        "weights": dict(weights or {}),
        "savedAt": datetime.now(timezone.utc).isoformat(),
    }


def empty_state(event_id: str, hint: str) -> Dict[str, Any]:
    """无真实结果时的空态：不编造分数，明确告诉调用方为什么是空的。"""
    return {
        "eventId": event_id,
        "available": False,
        "dataSource": "fusion_store",
        "note": hint,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
    }


_store: Optional[FusionStore] = None
_store_lock = threading.Lock()


def get_fusion_store() -> FusionStore:
    global _store
    if _store is None:
        with _store_lock:
            if _store is None:
                _store = FusionStore()
    return _store