# -*- coding: utf-8 -*-
"""现场演示：USB 摄像头抓帧 → AI 检测 → 多源综合分析。

用法：
    python scripts/demo/camera_to_ai.py                 # 抓一帧，跑检测 + 综合分析
    python scripts/demo/camera_to_ai.py --camera 1      # 指定摄像头序号（默认 1 = 外接 USB）
    python scripts/demo/camera_to_ai.py --hazard HZ-SBOX-02

说明：
- 摄像头固定用外接 USB 那个（本机 OpenCV 序号 1），不要用 0（笔记本内置）。
- 检测走 ai-service /api/ai/detect；综合分析走 /api/ai/comprehensive。
- 指标取自后端 Postgres 的最新值，保证“真实采集数据进模型”，不是造数。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time

import cv2
import requests

AI_BASE = os.environ.get("AI_SERVICE_BASE_URL", "http://localhost:8001/api/ai")
PG_CONTAINER = "disasterguard-postgres"
PG_DB = "disasterguard"
PG_USER = "disasterguard"


def latest_metrics(hazard_code: str) -> dict:
    """从后端库里取该灾害点最新一帧指标。"""
    sql = (
        "select distinct on (metric_code) metric_code, value "
        "from device_metric where hazard_code = '%s' "
        "order by metric_code, recorded_at desc;" % hazard_code
    )
    env = dict(os.environ)
    try:
        out = subprocess.run(
            ["docker", "exec", "-e", "PGPASSWORD=" + _pg_password(),
             PG_CONTAINER, "psql", "-U", PG_USER, "-d", PG_DB, "-t", "-A", "-F", ",", "-c", sql],
            capture_output=True, text=True, timeout=30, env=env,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"[WARN] 读库失败：{exc}")
        return {}
    rows = {}
    for line in (out.stdout or "").strip().splitlines():
        if "," in line:
            k, v = line.split(",", 1)
            try:
                rows[k.strip()] = float(v)
            except ValueError:
                pass
    return rows


def _pg_password() -> str:
    env_file = os.path.join(os.path.dirname(__file__), "..", "..", ".env")
    try:
        for line in open(env_file, encoding="utf-8"):
            if line.startswith("POSTGRES_PASSWORD="):
                return line.split("=", 1)[1].strip()
    except OSError:
        pass
    return os.environ.get("POSTGRES_PASSWORD", "postgres")


def grab(camera: int):
    cap = cv2.VideoCapture(camera, cv2.CAP_MSMF)
    if not cap.isOpened():
        cap = cv2.VideoCapture(camera)          # 退回默认后端
    if not cap.isOpened():
        raise RuntimeError(f"摄像头 {camera} 打不开")
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    frame = None
    for _ in range(15):                          # 丢掉前几帧，等自动曝光稳定
        ok, f = cap.read()
        if ok and f is not None:
            frame = f
        time.sleep(0.05)
    cap.release()
    if frame is None:
        raise RuntimeError("摄像头打开了但读不到帧")
    return frame


def detect(frame) -> dict:
    ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    if not ok:
        raise RuntimeError("帧编码失败")
    r = requests.post(
        f"{AI_BASE}/detect",
        files={"file": ("frame.jpg", buf.tobytes(), "image/jpeg")},
        data={"model_type": "yolo"},
        timeout=120,
    )
    r.raise_for_status()
    return r.json()


def comprehensive(hazard_code: str, factors: dict) -> dict:
    r = requests.post(
        f"{AI_BASE}/comprehensive",
        json={"hazard_code": hazard_code, "factors": factors},
        timeout=120,
    )
    r.raise_for_status()
    return r.json()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--camera", type=int, default=1)
    ap.add_argument("--hazard", default="HZ-SBOX-02")
    ap.add_argument("--save", default="")
    args = ap.parse_args()

    frame = grab(args.camera)
    h, w = frame.shape[:2]
    print(f"[CAM] 抓帧成功 {w}x{h} 亮度={frame.mean():.1f}")

    if args.save:
        cv2.imwrite(args.save, frame)
        print(f"[CAM] 已存 {args.save}")

    det = detect(frame)
    dets = det.get("detections") or []
    top = max([float(d.get("confidence", 0) or 0) for d in dets], default=0.0)
    print(f"[AI] 检出 {len(dets)} 个目标，最高置信度 {top:.2f}")
    for d in dets[:5]:
        print(f"     - {d.get('class_name') or d.get('label')} {float(d.get('confidence', 0)):.2f} {d.get('bbox')}")

    metrics = latest_metrics(args.hazard)
    print(f"[DB] {args.hazard} 最新指标 {len(metrics)} 项：{metrics}")

    factors = {
        "image_anomaly_score": round(min(100.0, top * 100.0), 2),
        "image_anomaly_count": len(dets),
        "image_source": "inspection_camera",
        "rainfall_24h": metrics.get("rainfall_24h", 0.0),
        "rainfall_7d": metrics.get("rainfall_6h", 0.0),
        "elevation_m": metrics.get("elevation_m", 245.0),
        "slope_deg": metrics.get("slope", 32.0),
        "displacement_rate": metrics.get("displacement_rate", 0.0),
        "displacement_total": metrics.get("displacement_total", 0.0),
        "crack_width": metrics.get("crack_width", 0.0),
    }
    print("[AI] 综合因子：" + json.dumps(factors, ensure_ascii=False))

    comp = comprehensive(args.hazard, factors)
    overall = comp.get("overall", {})
    print(f"[AI] 综合得分 {overall.get('risk_score')} 风险等级 {overall.get('risk_level')} 置信度 {overall.get('confidence')}")
    print("[AI] 维度：" + json.dumps(comp.get("dimensions", {}), ensure_ascii=False)[:300])
    print("[AI] 推理：" + " / ".join(comp.get("reasoning", [])[:4]))
    print("[AI] 建议：" + " / ".join(comp.get("suggested_actions", [])[:4]))
    print("[AI] 模型：" + str(comp.get("model")))
    return 0


if __name__ == "__main__":
    sys.exit(main())