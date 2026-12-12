"""融合结果库测试（v1.8.0）。

覆盖：fuse 后能读到真实结果、空态不编造分数、权重持久化后刷新分数随之变化、
未知模态被拒绝。
"""
from __future__ import annotations

from fastapi.testclient import TestClient

import app.models.fusion_store as fusion_store_module
from app.main import app
from app.models.fusion_store import FusionStore


def _client() -> TestClient:
    return TestClient(app)


def _isolate(monkeypatch, tmp_path) -> FusionStore:
    """把全局单例换成临时目录下的 store，避免测试污染 models/fusion 真实数据。"""
    store = FusionStore(persist_dir=tmp_path)
    monkeypatch.setattr(fusion_store_module, "_store", store)
    return store


def test_融合结果写入后insight返回真实分数(tmp_path, monkeypatch):
    _isolate(monkeypatch, tmp_path)
    client = _client()

    empty = client.get("/api/ai/multimodal/insight/UFE-TEST-1").json()
    assert empty["available"] is False
    assert "fusedScore" not in empty, "没有结果时不得编造分数"

    fused = client.post("/api/ai/multimodal/fuse", json={
        "eventId": "UFE-TEST-1",
        "modals": ["satellite", "device"],
        "satelliteData": {"score": 80, "confidence": 0.9, "source": "Sentinel-1"},
        "deviceData": {"score": 40, "confidence": 0.8},
    })
    assert fused.status_code == 200
    score = fused.json()["fusedScore"]

    insight = client.get("/api/ai/multimodal/insight/UFE-TEST-1").json()
    assert insight["available"] is True
    assert insight["fusedScore"] == score
    assert insight["dataSource"] == "fusion_store"
    assert insight["historyCount"] >= 1

    contributions = client.get("/api/ai/multimodal/contributions/UFE-TEST-1").json()
    assert contributions["available"] is True
    assert contributions["contributions"]["satellite"]["score"] == 80


def test_权重重配后刷新分数真实变化(tmp_path, monkeypatch):
    _isolate(monkeypatch, tmp_path)
    client = _client()

    client.post("/api/ai/multimodal/fuse", json={
        "eventId": "UFE-TEST-2",
        "modals": ["satellite", "device"],
        "satelliteData": {"score": 90, "confidence": 0.9},
        "deviceData": {"score": 10, "confidence": 0.9},
    })
    before = client.get("/api/ai/multimodal/insight/UFE-TEST-2").json()["fusedScore"]

    put = client.put("/api/ai/multimodal/weights/landslide", json={
        "disasterType": "landslide",
        "weights": {"satellite": 0.1, "forecast": 0.0, "social_media": 0.0, "device": 0.9},
    })
    assert put.status_code == 200
    assert put.json()["persisted"] is True

    refreshed = client.post("/api/ai/multimodal/refresh",
                            json={"eventId": "UFE-TEST-2", "disasterType": "landslide"})
    assert refreshed.status_code == 200
    body = refreshed.json()
    assert body["refreshed"] is True
    # 把权重从 satellite 0.4 改成 device 0.9 后，分数必然变化
    assert body["fusedScore"] != before


def test_未知模态被拒绝且不落盘(tmp_path, monkeypatch):
    store = _isolate(monkeypatch, tmp_path)
    client = _client()

    resp = client.put("/api/ai/multimodal/weights/landslide", json={
        "disasterType": "landslide",
        "weights": {"satelite": 0.5, "device": 0.5},
    })
    assert resp.status_code == 400
    assert "未知模态" in resp.json()["detail"]
    assert store.has_custom_weights("landslide") is False


def test_没有模态输入时刷新返回空态(tmp_path, monkeypatch):
    _isolate(monkeypatch, tmp_path)
    client = _client()
    resp = client.post("/api/ai/multimodal/refresh", json={"eventId": "UFE-NOBODY"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["refreshed"] is False
    assert body["status"] == "no_data"