"""未来 7 日高风险状态模型加载与推理（XGBoost 二分类）。

模型由 scripts/training/train_state_risk_xgb.py 用白家包公开监测数据训练；
缺失模型文件时降级为显式标注 mock=True 的启发式评分，绝不冒充真实模型。
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np

from app.config import MODELS_DIR
from app.models.state_features import FEATURE_NAMES, compute_features

logger = logging.getLogger("ai-service.state-risk")

MODEL_PATH = MODELS_DIR / "state_risk_xgb.json"
META_PATH = MODELS_DIR / "state_risk_xgb.meta.json"

RISK_LABELS = {
    "green": "低风险/平稳",
    "yellow": "关注",
    "orange": "较高风险",
    "red": "高风险",
}


def _level(p: float, thresholds=(0.35, 0.6, 0.8)) -> str:
    if p < thresholds[0]:
        return "green"
    if p < thresholds[1]:
        return "yellow"
    if p < thresholds[2]:
        return "orange"
    return "red"


class StateRiskModel:
    def __init__(self):
        self._model = None
        self.meta: dict = {}
        self._load()

    def _load(self):
        if MODEL_PATH.exists() and META_PATH.exists():
            try:
                import xgboost as xgb
                self.meta = json.loads(META_PATH.read_text(encoding="utf-8"))
                m = xgb.XGBClassifier()
                m.load_model(str(MODEL_PATH))
                self._model = m
                logger.info("state-risk model loaded: %s v%s", MODEL_PATH.name, self.meta.get("version"))
            except Exception as exc:  # pragma: no cover - 运行环境缺依赖/损坏时降级
                logger.warning("state-risk model load failed, fallback heuristic: %s", exc)
                self._model = None
        else:
            logger.warning("state-risk model not found (%s), fallback heuristic", MODEL_PATH)

    @property
    def loaded(self) -> bool:
        return self._model is not None

    def info(self) -> dict:
        return {
            "loaded": self.loaded,
            "model": self.meta.get("model", "state-risk-heuristic"),
            "version": self.meta.get("version"),
            "feature_names": self.meta.get("feature_names", FEATURE_NAMES),
            "threshold": self.meta.get("threshold", 0.5),
            "risk_levels": self.meta.get("risk_levels", {"green": "<0.35", "yellow": "0.35-0.6", "orange": "0.6-0.8", "red": ">=0.8"}),
            "positive_rule": self.meta.get("positive_rule", "future 7-day cumulative displacement >= 5 mm"),
            "metrics": self.meta.get("metrics"),
            "trained_at": self.meta.get("trained_at"),
            "synthetic": self.meta.get("synthetic", False),
        }

    def predict(self, displacement_history, rainfall_history=None, water_level_history=None,
                day_of_year: int = 1, rain_fill=None, level_fill=None) -> dict:
        rain_fill = self.meta.get("rain_fill", 0.0) if rain_fill is None else rain_fill
        level_fill = self.meta.get("level_fill", 145.0) if level_fill is None else level_fill
        feats = compute_features(displacement_history, rainfall_history, water_level_history,
                                 day_of_year=day_of_year, rain_fill=rain_fill, level_fill=level_fill)
        if self._model is not None:
            p = float(self._model.predict_proba(np.asarray([feats], dtype=np.float32))[0][1])
            return {"probability": round(p, 4), "risk_level": _level(p), "risk_label": RISK_LABELS[_level(p)],
                    "model": "state-risk-xgb", "mock": False}
        # 显式降级：只看近 7 日位移速率占 5mm/7d 的比例，不代表模型能力
        w = np.asarray(list(displacement_history)[-30:], dtype=float)
        p = float(np.clip(max(0.0, w[-7:].sum()) / 5.0, 0.0, 1.0)) if w.size >= 7 else 0.0
        return {"probability": round(p, 4), "risk_level": _level(p), "risk_label": RISK_LABELS[_level(p)],
                "model": "state-risk-heuristic", "mock": True}


_singleton: StateRiskModel | None = None


def get_state_risk_model() -> StateRiskModel:
    global _singleton
    if _singleton is None:
        _singleton = StateRiskModel()
    return _singleton


def reset_state_risk_model():
    global _singleton
    _singleton = None