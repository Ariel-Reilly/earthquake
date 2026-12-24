"""XGBoost 融合模型加载与推理测试。

口径说明（2026-12-24 修正）：线上 ``models/xgboost_fusion.json`` 可能是 v3 回归模型
（``reg:squarederror``，输出 0~100 风险分），也可能是训练脚本/重训接口产出的
二分类模型（``binary:logistic``，输出概率后 ×100 归一到 0~100）。测试不再
硬编码某一个版本的模型标识和指标字段，而是按 ``model_contract`` 的 objective
契约断言真实行为，避免模型合法切换后测试大面积误报。
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.models.model_contract import (
    OBJECTIVE_REGRESSION,
    spec_for,
)
from app.models.xgboost_model import MODELS_DIR, FusionRiskModel, get_fusion_model


def _expected_model_id(model) -> str:
    spec = spec_for(model.objective)
    assert spec is not None, f"线上模型 objective 不受支持: {model.objective!r}"
    return spec["model_id"]


class TestFusionRiskModel:
    def test_model_path_exists(self):
        m = FusionRiskModel()
        assert m.model_path == MODELS_DIR / "xgboost_fusion.json"

    def test_singleton(self):
        a = get_fusion_model()
        b = get_fusion_model()
        assert a is b

    def test_load_real_model(self):
        """如果磁盘上有 xgboost_fusion.json，模型应加载成功。"""
        if not (MODELS_DIR / "xgboost_fusion.json").exists():
            pytest.skip("真实模型未训练")
        # xgboost 自身依赖 scipy；依赖缺失属环境问题（导入会抛 ImportError），
        # 不应被当成代码回归。契约本身由 test_model_contract.py 覆盖。
        pytest.importorskip("xgboost")
        m = FusionRiskModel()
        assert m.is_loaded()

    def test_high_factors_yields_critical(self):
        """极端高风险因子应给 CRITICAL。"""
        m = get_fusion_model()
        if not m.is_loaded():
            pytest.skip("模型未加载")
        result = m.score({
            "displacement_rate": 25.0,
            "displacement_total": 180.0,
            "rainfall_24h": 130.0,
            "rainfall_7d": 350.0,
            "crack_width": 40.0,
            "earthquake_mag": 5.5,
            "site_grade": 4.5,
        })
        assert result["risk_level"] == "CRITICAL"
        assert result["model"] == _expected_model_id(m)
        assert result["objective"] == m.objective
        assert result["mock"] is False

    def test_low_factors_yields_low(self):
        """低风险因子应给 LOW。"""
        m = get_fusion_model()
        if not m.is_loaded():
            pytest.skip("模型未加载")
        result = m.score({
            "displacement_rate": 0.5,
            "displacement_total": 5.0,
            "rainfall_24h": 5.0,
            "rainfall_7d": 20.0,
            "crack_width": 1.5,
            "earthquake_mag": 0.5,
            "site_grade": 1.5,
        })
        assert result["risk_level"] == "LOW"
        assert result["model"] == _expected_model_id(m)
        assert result["objective"] == m.objective

    def test_meta_json_exists(self):
        meta_path = MODELS_DIR / "xgboost_fusion.meta.json"
        if not meta_path.exists():
            pytest.skip("meta 未生成")
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        m = get_fusion_model()
        if not m.is_loaded():
            pytest.skip("模型未加载")

        # 基础结构：meta 与模型本体 objective 必须一致（防止 sidecar 过期误导）
        assert meta["objective"] == m.objective
        spec = spec_for(m.objective)
        assert spec is not None
        assert meta.get("model_id", spec["model_id"]) == spec["model_id"]
        assert meta["n_features"] == 7

        # 特征重要性：同时兼容 dict（v3 写入）与 list[{feature, importance}]（二分类 meta）
        fi = meta.get("feature_importance")
        if isinstance(fi, list):
            fi_map = {item["feature"]: float(item["importance"]) for item in fi}
        else:
            fi_map = {k: float(v) for k, v in (fi or {}).items()}
        assert len(fi_map) == 7, "meta 缺少 7 个特征的重要性"
        assert set(fi_map) == set(meta["feature_names"])
        assert all(v >= 0 for v in fi_map.values())
        assert sum(fi_map.values()) > 0

        vm = meta["val_metrics"]
        if m.objective == OBJECTIVE_REGRESSION:
            # 回归模型：MAE / RMSE / 分档一致性；阈值用于防回归劣化。
            assert vm["eval_dataset"] in ("synthetic", "real")
            assert vm["rmse"] < 2.0, f"验证集 RMSE 劣化: {vm['rmse']}"
            assert vm["mae"] < 1.5, f"验证集 MAE 劣化: {vm['mae']}"
            assert vm["level_agreement"] >= 0.9, f"分档一致性劣化: {vm['level_agreement']}"
            assert abs(meta["best_score"] - vm["rmse"]) < 0.01
        else:
            # 二分类模型：val_metrics 为 accuracy / precision / recall / f1 / logloss。
            for key in ("accuracy", "precision", "recall", "f1", "logloss"):
                assert key in vm, f"二分类 meta val_metrics 缺少 {key}"
            assert 0.0 <= vm["f1"] <= 1.0
            assert vm["f1"] >= 0.9, f"验证集 F1 劣化: {vm['f1']}"
            assert vm["logloss"] < 0.5, f"验证集 logloss 劣化: {vm['logloss']}"