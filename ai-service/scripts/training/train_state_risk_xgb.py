"""用三峡白家包 2017–2024 真实日尺度监测数据训练“未来 7 日高风险状态”分类器。

- 输入：30 天日位移速率、降雨、库水位、季节项（21 维，见 app/models/state_features.py）
- 目标：未来 7 日累计位移 >= 5 mm（白家包公开数据集预警口径）
- 切分：2023-06-14 之前且目标完全落在训练期内的样本训练；之后为严格时间外推测试
- 训练算法：XGBoost（真实数据，不使用合成样本）
- 输出：models/state_risk_xgb.json + .meta.json
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import xgboost as xgb
from sklearn.metrics import average_precision_score, precision_recall_fscore_support, roc_auc_score

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from app.models.state_features import FEATURE_NAMES, compute_features  # noqa: E402


def load_samples(csv_path: Path, cutoff: date):
    rows = list(csv.DictReader(csv_path.open(encoding="utf-8-sig")))
    dates = [date.fromisoformat(r["date"]) for r in rows]
    rain = [float(r["rain_mm"]) for r in rows]
    level = [float(r["reservoir_level_m"]) for r in rows]
    samples = []
    train_end = cutoff - timedelta(days=7)  # 目标 7 日必须完全落在训练期
    for col in ("ZD1_cum_mm", "ZD2_cum_mm", "ZD3_cum_mm"):
        cum = [float(r[col]) if r.get(col) not in ("", None) else None for r in rows]
        rate = []
        for i in range(len(cum)):
            if i == 0 or cum[i] is None or cum[i - 1] is None or (dates[i] - dates[i - 1]).days != 1:
                rate.append(None)
            else:
                rate.append(cum[i] - cum[i - 1])
        for t in range(30, len(rows) - 7):
            w = rate[t - 29:t + 1]
            fut = rate[t + 1:t + 8]
            if any(v is None for v in w) or len(fut) < 7 or any(v is None for v in fut):
                continue
            d = dates[t]
            if d < train_end:
                split = "train"
            elif d >= cutoff:
                split = "test"
            else:
                continue  # 边界 7 天隔离带
            fut_sum = float(sum(fut))
            feats = compute_features(w, rain[t - 29:t + 1], level[t - 29:t + 1], d.timetuple().tm_yday)
            samples.append({"site": col.split("_")[0], "date": d.isoformat(), "split": split,
                            "x": feats, "y": 1 if fut_sum >= 5.0 else 0, "future_7d_mm": fut_sum})
    return samples


def metrics(y, p, th=0.5):
    y = np.asarray(y); pred = (np.asarray(p) >= th).astype(int)
    pr, rc, f1, _ = precision_recall_fscore_support(y, pred, average="binary", zero_division=0)
    return {"n": int(len(y)), "positives": int(y.sum()), "threshold": th,
            "roc_auc": round(float(roc_auc_score(y, p)), 4) if y.min() != y.max() else None,
            "pr_auc": round(float(average_precision_score(y, p)), 4) if y.sum() > 0 else None,
            "precision": round(float(pr), 4), "recall": round(float(rc), 4), "f1": round(float(f1), 4)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=str(ROOT / "datasets/external/disaster-external-v1/timeseries/baijiabao_daily.csv"))
    ap.add_argument("--cutoff", default="2023-06-14")
    ap.add_argument("--output", default=str(ROOT / "models/state_risk_xgb.json"))
    ap.add_argument("--threshold", type=float, default=0.5)
    args = ap.parse_args()
    cutoff = date.fromisoformat(args.cutoff)
    samples = load_samples(Path(args.csv), cutoff)
    tr = [s for s in samples if s["split"] == "train"]
    te = [s for s in samples if s["split"] == "test"]
    Xtr = np.asarray([s["x"] for s in tr], dtype=np.float32); ytr = np.asarray([s["y"] for s in tr], dtype=np.int32)
    Xte = np.asarray([s["x"] for s in te], dtype=np.float32); yte = np.asarray([s["y"] for s in te], dtype=np.int32)
    print(f"[state-xgb] train={len(tr)} pos={int(ytr.sum())} test={len(te)} pos={int(yte.sum())}")
    spw = max(1.0, (len(ytr) - ytr.sum()) / max(1, ytr.sum()))
    clf = xgb.XGBClassifier(n_estimators=300, max_depth=4, learning_rate=0.05, subsample=0.9,
                            colsample_bytree=0.8, scale_pos_weight=spw, eval_metric="logloss",
                            random_state=42, n_jobs=4)
    clf.fit(Xtr, ytr)
    prob = clf.predict_proba(Xte)[:, 1]
    report = {"pooled": metrics(yte, prob, args.threshold), "per_site": {}}
    for site in ("ZD1", "ZD2", "ZD3"):
        idx = [i for i, s in enumerate(te) if s["site"] == site]
        if idx:
            report["per_site"][site] = metrics(yte[idx], prob[idx], args.threshold)
    print(json.dumps(report, ensure_ascii=False, indent=2))

    out = Path(args.output); out.parent.mkdir(parents=True, exist_ok=True)
    clf.save_model(str(out))
    rows = list(csv.DictReader(Path(args.csv).open(encoding="utf-8-sig")))
    rain_med = float(np.median([float(r["rain_mm"]) for r in rows]))
    level_med = float(np.median([float(r["reservoir_level_m"]) for r in rows]))
    meta = {
        "model": "state-risk-xgb", "version": "1.0.0", "trained_at": datetime.now(timezone.utc).isoformat(),
        "algorithm": "XGBClassifier", "objective": "binary:logistic",
        "feature_names": FEATURE_NAMES, "feature_count": len(FEATURE_NAMES),
        "positive_rule": "future 7-day cumulative displacement >= 5 mm",
        "threshold": args.threshold, "risk_levels": {"green": "<0.35", "yellow": "0.35-0.6", "orange": "0.6-0.8", "red": ">=0.8"},
        "train_samples": len(tr), "train_positives": int(ytr.sum()),
        "test_samples": len(te), "test_positives": int(yte.sum()),
        "cutoff": cutoff.isoformat(), "measured_on": "Baijiabao 2017-2024 daily (CC BY 4.0)",
        "synthetic": False, "rain_fill": rain_med, "level_fill": level_med,
        "metrics": report,
        "note": "真实公开监测数据训练；平台接入时需提供最近 30 天 displacement_rate/rainfall/water_level 序列，缺失字段用训练中位数并标 degraded。",
    }
    Path(str(out).replace(".json", ".meta.json")).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[state-xgb] saved", out, "and meta")


if __name__ == "__main__":
    main()