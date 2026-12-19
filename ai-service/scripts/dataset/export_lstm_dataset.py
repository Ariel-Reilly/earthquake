#!/usr/bin/env python3
"""从 PostgreSQL 的 device_metric 表导出真实时序 CSV，供 LSTM 位移预测 / 异常检测训练。

数据来源：PostgreSQL `device_metric` 真实监测表（不是合成数据）。
默认导出 `metric_code = displacement_rate`，按设备、时间排序，列为：
    device_code,metric_code,recorded_at,value

用法（在 ai-service/ 下）：
    .venv/Scripts/python.exe scripts/dataset/export_lstm_dataset.py
    .venv/Scripts/python.exe scripts/dataset/export_lstm_dataset.py --metric displacement_rate
    .venv/Scripts/python.exe scripts/dataset/export_lstm_dataset.py --metric crack_width \
        --output datasets/lstm-displacement/crack_width.csv
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

AI_ROOT = Path(__file__).resolve().parents[2]
PROJECT_ROOT = AI_ROOT.parent


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def main() -> int:
    ap = argparse.ArgumentParser(description="导出 device_metric 真实时序 CSV")
    ap.add_argument("--metric", default="displacement_rate", help="指标编码，如 displacement_rate / crack_width")
    ap.add_argument(
        "--output",
        default=str(AI_ROOT / "datasets" / "lstm-displacement" / "device_metric.csv"),
        help="输出 CSV 路径",
    )
    ap.add_argument("--min-rows", type=int, default=0, help="每台设备最少行数（0=全部保留）")
    args = ap.parse_args()

    load_dotenv(PROJECT_ROOT / ".env")
    try:
        import psycopg2
    except ImportError:
        print("[ERROR] 缺少 psycopg2，请执行：.venv\\Scripts\\python.exe -m pip install psycopg2-binary")
        return 1

    conn = psycopg2.connect(
        host=os.environ.get("POSTGRES_HOST", "127.0.0.1"),
        port=int(os.environ.get("POSTGRES_PORT", "15432")),
        dbname=os.environ.get("POSTGRES_DB", "disasterguard"),
        user=os.environ.get("POSTGRES_USER", "disasterguard"),
        password=os.environ.get("POSTGRES_PASSWORD", "disasterguard123"),
        connect_timeout=10,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT device_code, metric_code, recorded_at, value
                FROM device_metric
                WHERE metric_code = %s
                  AND value IS NOT NULL
                ORDER BY device_code, recorded_at
                """,
                (args.metric,),
            )
            rows = cur.fetchall()
    finally:
        conn.close()

    # 按设备统计，min_rows>0 时移除过短的序列（LSTM 至少需要 input_size+horizon+5 点）
    by_device: dict[str, list[tuple]] = {}
    for r in rows:
        by_device.setdefault(str(r[0]), []).append(r)
    if args.min_rows > 0:
        removed = {d: len(v) for d, v in by_device.items() if len(v) < args.min_rows}
        by_device = {d: v for d, v in by_device.items() if len(v) >= args.min_rows}
        for d, n in removed.items():
            print(f"[export] 跳过设备 {d}：仅 {n} 行 < min_rows={args.min_rows}")

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    with out_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["device_code", "metric_code", "recorded_at", "value"])
        for device, vals in by_device.items():
            for r in vals:
                writer.writerow([r[0], r[1], r[2].isoformat(), r[3]])
                total += 1

    meta = {
        "dataset": "device_metric_real",
        "source": "PostgreSQL device_metric",
        "metric": args.metric,
        "rows": total,
        "devices": {d: len(v) for d, v in sorted(by_device.items())},
        "min_rows_filter": args.min_rows,
        "columns": ["device_code", "metric_code", "recorded_at", "value"],
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "note": "真实监测数据导出；训练脚本不会在缺少数据时静默使用合成数据",
    }
    meta_path = out_path.with_suffix(".meta.json")
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": "exported",
        "output": str(out_path),
        "meta": str(meta_path),
        "rows": total,
        "devices": meta["devices"],
    }, ensure_ascii=False, indent=2))
    return 0 if total > 0 else 1


if __name__ == "__main__":
    sys.exit(main())