"""未来状态预测接口契约测试。"""
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402


def _history(n=30, rate=0.2):
    return [rate] * n


def test_state_forecast_contract():
    c = TestClient(app)
    meta = c.get("/api/ai/state-forecast/meta")
    assert meta.status_code == 200
    body = meta.json()
    assert "feature_names" in body and len(body["feature_names"]) == 21
    assert body["positive_rule"].startswith("future 7-day")

    r = c.post("/api/ai/state-forecast", json={
        "device_code": "TEST-01",
        "displacement_history": _history(30, 0.2),
        "rainfall_history": [0.0] * 30,
        "water_level_history": [145.0] * 30,
        "date": "2024-07-01",
    })
    assert r.status_code == 200
    d = r.json()
    for key in ("risk_level", "probability", "time_series_risk", "predicted_7d_displacement_mm",
                "predictions", "forecast_model", "state_model", "degraded_fields"):
        assert key in d
    assert d["risk_level"] in ("green", "yellow", "orange", "red")
    assert len(d["predictions"]) == 7
    assert d["degraded_fields"] == []


def test_state_forecast_missing_inputs_degraded_and_image_rule():
    c = TestClient(app)
    r = c.post("/api/ai/state-forecast", json={
        "device_code": "TEST-02",
        "displacement_history": _history(30, 0.1),
        "image_detections": [{"class_name": "landslide", "confidence": 0.9}],
    })
    assert r.status_code == 200
    d = r.json()
    assert "rainfall_history" in d["degraded_fields"]
    assert "water_level_history" in d["degraded_fields"]
    assert d["image_risk"] == "red"
    assert d["risk_level"] == "red"
    assert d["image_evidence"]["top_class"] == "landslide"