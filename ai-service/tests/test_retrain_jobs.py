"""重训任务注册表测试（v1.8.0）。

覆盖：真实执行状态流转（SUCCEEDED / FAILED）、不存在任务的查询、
阶段进度不编造、结果 JSON 解析。
"""
from __future__ import annotations

import json

from app.training.retrain_jobs import RetrainJobRegistry


def _ok_runner(job):
    payload = {"status": "trained", "samples": 1500, "val_auc": 0.87}
    return 0, "训练开始\n" + json.dumps(payload), ""


def _fail_runner(job):
    return 1, "", "Traceback: XGBoostError: bad data"


def _skipped_runner(job):
    payload = {
        "status": "skipped",
        "reason": "可用训练样本过少 (0<50)：真实样本需携带 device_metric 特征快照",
        "samples": 0,
    }
    return 1, json.dumps(payload), ""


def test_成功任务的状态流转与结果解析():
    registry = RetrainJobRegistry(max_jobs=10)

    job = registry.submit("xgboost_fusion", "漂移超阈", runner=_ok_runner)
    assert job["jobId"].startswith("retrain-")
    assert job["status"] in ("QUEUED", "RUNNING", "SUCCEEDED")

    done = registry.wait(job["jobId"], timeout=10)
    assert done is not None
    assert done["status"] == "SUCCEEDED"
    assert done["progress"] == 100
    assert done["returncode"] == 0
    assert done["result"]["status"] == "trained"
    assert done["result"]["val_auc"] == 0.87
    assert done["startedAt"] and done["finishedAt"]


def test_失败任务保留错误与返回码():
    registry = RetrainJobRegistry(max_jobs=10)

    job = registry.submit("xgboost_fusion", "手动", runner=_fail_runner)
    done = registry.wait(job["jobId"], timeout=10)

    assert done["status"] == "FAILED"
    assert done["returncode"] == 1
    assert "XGBoostError" in (done["error"] or "")


def test_数据不足跳过不是失败():
    registry = RetrainJobRegistry(max_jobs=10)

    job = registry.submit("xgboost_fusion", "样本不足", runner=_skipped_runner)
    done = registry.wait(job["jobId"], timeout=10)

    assert done["status"] == "SKIPPED", "脚本刻意 skipped 时不能报成 FAILED"
    assert done["error"] is None
    assert "样本" in done["progressNote"]
    assert done["result"]["samples"] == 0


def test_查询不存在的任务返回None():
    registry = RetrainJobRegistry(max_jobs=10)
    assert registry.get("retrain-does-not-exist") is None


def test_任务表按上限淘汰最旧记录():
    registry = RetrainJobRegistry(max_jobs=2)
    ids = [registry.submit("m", "r", runner=_ok_runner)["jobId"] for _ in range(3)]

    assert registry.get(ids[0]) is None
    assert registry.get(ids[1]) is not None
    assert registry.get(ids[2]) is not None
    assert len(registry.list_recent(10)) == 2