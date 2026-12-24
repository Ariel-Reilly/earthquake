"""外部验证集评测：YOLO 目标检测 + LSTM 位移率时序预测。

数据来源为公开数据集（见 datasets/external/disaster-external-v1/manifest.json）：
  - DeepCrack：537 张裂缝图，像素掩码转外接框（crack）
  - Landslide Mask R-CNN：155 张真实滑坡照片 / 158 个多边形框（landslide）
  - 三峡白家包滑坡 2017-2024 日尺度监测（CC BY 4.0）：GNSS 位移、降雨、库水位

评测不修改、不覆盖现有模型，只输出真实指标到 output/external-eval/。
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import sys
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.models.lstm_model import LstmForecaster  # noqa: E402
from app.models.yolo_model import CLASSES, YoloDetector  # noqa: E402

DATA = ROOT / "datasets" / "external" / "disaster-external-v1"
OUT = ROOT.parent / "output" / "external-eval"


def box_iou(a, b):
    ix1 = max(a[0], b[0]); iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2]); iy2 = min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    ua = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    ub = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    denom = ua + ub - inter
    return inter / denom if denom > 0 else 0.0


def load_gt(label_path: Path, w: int, h: int):
    out = []
    for line in label_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        parts = line.split()
        cls = int(float(parts[0])); xc, yc, bw, bh = map(float, parts[1:5])
        out.append({
            "cls": cls,
            "box": [(xc - bw / 2) * w, (yc - bh / 2) * h, (xc + bw / 2) * w, (yc + bh / 2) * h],
        })
    return out


def eval_detection(conf: float, model_path: str | None = None,
                   manifest_path: Path | None = None, split_manifest_path: Path | None = None):
    det = YoloDetector(model_path=model_path, conf_threshold=conf)
    manifest = json.loads((manifest_path or (DATA / "manifest.json")).read_text(encoding="utf-8"))
    split_map = None
    if split_manifest_path and split_manifest_path.exists():
        sm = json.loads(split_manifest_path.read_text(encoding="utf-8"))
        split_map = sm.get("external_split", sm)
    per_ds = {k: {"images": 0, "gt": 0, "pred": 0, "tp": 0, "fp": 0, "fn": 0,
                  "image_tp": 0, "image_miss": 0, "ious": [], "per_conf": []}
              for k in ("deepcrack", "landslide-mrcnn")}
    for item in manifest["items"]:
        ds = item["dataset"]
        if ds not in per_ds:
            continue
        if split_map is not None and split_map.get(item["id"]) != "test":
            continue
        img_path = DATA / item["image"]
        img = cv2.imread(str(img_path))
        if img is None:
            continue
        h, w = img.shape[:2]
        gt = load_gt(DATA / item["label"], w, h)
        res = det.detect(img_path.read_bytes())
        preds = [d for d in res.get("detections", []) if d.get("class_name") == item["class"]]
        preds.sort(key=lambda d: d["confidence"], reverse=True)

        used = set(); tp = 0; ious = []
        for p in preds:
            best_i, best_iou = -1, 0.0
            for i, g in enumerate(gt):
                if i in used or g["cls"] != CLASSES.index(item["class"]):
                    continue
                iou = box_iou(p["bbox"], g["box"])
                if iou > best_iou:
                    best_iou, best_i = iou, i
            if best_i >= 0 and best_iou >= 0.5:
                used.add(best_i); tp += 1; ious.append(best_iou)

        s = per_ds[ds]
        s["images"] += 1; s["gt"] += len(gt); s["pred"] += len(preds)
        s["tp"] += tp; s["fp"] += len(preds) - tp; s["fn"] += len(gt) - tp
        s["ious"].extend(ious)
        if tp > 0:
            s["image_tp"] += 1
        else:
            s["image_miss"] += 1

    report = {}
    for ds, s in per_ds.items():
        tp, fp, fn = s["tp"], s["fp"], s["fn"]
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        report[ds] = {
            "images": s["images"], "gt_boxes": s["gt"], "predicted_boxes": s["pred"],
            "tp": tp, "fp": fp, "fn": fn,
            "precision": round(precision, 4), "recall": round(recall, 4), "f1": round(f1, 4),
            "mean_iou_tp": round(float(np.mean(s["ious"])) if s["ious"] else 0.0, 4),
            "image_level_recall": round(s["image_tp"] / s["images"], 4) if s["images"] else 0.0,
            "image_level_miss_rate": round(s["image_miss"] / s["images"], 4) if s["images"] else 0.0,
        }
    return {"model": det.model_variant, "conf_threshold": conf, "loaded": det.is_loaded(),
            "business_model": det.is_business_model, "classes": CLASSES, "datasets": report}


def parse_date(s: str) -> date:
    return datetime.strptime(s[:10], "%Y-%m-%d").date()


def eval_timeseries(horizon: int = 7, stride: int = 3):
    """在白家包 GNSS 日位移率（mm/day）上做时间外推评测。

    现有 LSTM 训练目标是 displacement_rate（日位移速率），因此把累计位移 ZD1-ZD3
    按相邻有效日差分得到日速率；窗口要求 37 天全部连续有效。
    最后 20% 日期作为时间测试集，不参与任何训练。
    """
    csv_path = DATA / "timeseries" / "baijiabao_daily.csv"
    rows = list(csv.DictReader(csv_path.open(encoding="utf-8-sig")))
    dates = [parse_date(r["date"]) for r in rows]
    fc = LstmForecaster()
    per_site = {}
    for col in ("ZD1_cum_mm", "ZD2_cum_mm", "ZD3_cum_mm"):
        vals = [float(r[col]) if r.get(col) not in ("", None) else None for r in rows]
        # 连续日有效序列 -> 日速率
        seq = []  # (date, cumulative, daily_rate)
        for i in range(1, len(rows)):
            if vals[i] is None or vals[i - 1] is None:
                continue
            if (dates[i] - dates[i - 1]).days != 1:
                continue
            seq.append((dates[i], vals[i], vals[i] - vals[i - 1]))
        # 测试集起点：最后 20% 日期
        split_date = dates[int(len(dates) * 0.8)]
        test_days = [x for x in seq if x[0] >= split_date]
        # 构造 30 天输入 -> 7 天输出的连续窗口
        windows = []
        valid_dates = {d: (c, r) for d, c, r in seq}
        # 以每个可能的目标起点扫描
        for start_idx in range(30, len(seq) - horizon + 1):
            start_date, start_cum, _ = seq[start_idx]
            # 测试窗口：预测起始日（start_idx 对应 t0）必须在测试期
            if start_date < split_date:
                continue
            in_hist = seq[start_idx - 30:start_idx]
            target = seq[start_idx:start_idx + horizon]
            if len(in_hist) != 30 or len(target) != horizon:
                continue
            # 日期必须连续（无缺口）
            all_dates = [x[0] for x in in_hist + target]
            if any((all_dates[i] - all_dates[i - 1]).days != 1 for i in range(1, len(all_dates))):
                continue
            if (start_idx - 30) % stride != 0:
                continue
            windows.append({
                "hist_rate": [x[2] for x in in_hist],
                "actual_rate": [x[2] for x in target],
                "actual_cum": float(target[-1][1] - start_cum),
                "date": start_date.isoformat(),
                "actual_high": (target[-1][1] - start_cum) >= 5.0,
            })
        if not windows:
            per_site[col] = {"windows": 0}
            continue
        mae_steps = []; bias = []; pred_high_flags = []
        preds_all, actuals_all, naive_all = [], [], []
        for w in windows:
            res = fc.predict(w["hist_rate"], horizon)
            pred = [float(v) for v in res["predictions"][:horizon]]
            pred1 = pred + [pred[-1]] * (horizon - len(pred))
            actual = w["actual_rate"]
            preds_all.extend(pred1); actuals_all.extend(actual)
            naive = [w["hist_rate"][-1]] * horizon
            naive_all.extend(naive)
            mae_steps.append(np.abs(np.array(pred1) - np.array(actual)).tolist())
            pred7 = float(np.sum(pred1))
            pred_high_flags.append((pred7 >= 5.0, w["actual_high"], pred7, w["actual_cum"]))
        p = np.array(preds_all); a = np.array(actuals_all); n = np.array(naive_all)
        mae = float(np.mean(np.abs(p - a))); rmse = float(np.sqrt(np.mean((p - a) ** 2)))
        naive_mae = float(np.mean(np.abs(n - a))); naive_rmse = float(np.sqrt(np.mean((n - a) ** 2)))
        # 7 日累计增量误差
        pred7s = np.array([x[2] for x in pred_high_flags]); act7s = np.array([x[3] for x in pred_high_flags])
        cum_mae = float(np.mean(np.abs(pred7s - act7s))); cum_rmse = float(np.sqrt(np.mean((pred7s - act7s) ** 2)))
        cum_naive_mae = float(np.mean(np.abs(np.array([x[3] for x in pred_high_flags]) - np.array([0.0] * len(pred_high_flags)))))
        tp = sum(1 for pr, ac, _, _ in pred_high_flags if pr and ac)
        fp = sum(1 for pr, ac, _, _ in pred_high_flags if pr and not ac)
        fn = sum(1 for pr, ac, _, _ in pred_high_flags if not pr and ac)
        tn = sum(1 for pr, ac, _, _ in pred_high_flags if not pr and not ac)
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        per_site[col] = {
            "windows": len(windows),
            "test_period_start": test_days[0][0].isoformat() if test_days else split_date.isoformat(),
            "daily_rate_mae": round(mae, 4), "daily_rate_rmse": round(rmse, 4),
            "naive_daily_mae": round(naive_mae, 4), "naive_daily_rmse": round(naive_rmse, 4),
            "mae_by_step": [round(float(x), 4) for x in np.mean(np.array(mae_steps), axis=0)],
            "cum7_mae_mm": round(cum_mae, 4), "cum7_rmse_mm": round(cum_rmse, 4),
            "event_windows": sum(1 for _, ac, _, _ in pred_high_flags if ac),
            "event_tp": tp, "event_fp": fp, "event_fn": fn, "event_tn": tn,
            "event_precision": round(prec, 4), "event_recall": round(rec, 4), "event_f1": round(f1, 4),
            "event_accuracy": round((tp + tn) / len(pred_high_flags), 4),
        }
    return {"model_loaded": fc.is_loaded(), "model": "lstm-displacement" if fc.is_loaded() else "heuristic",
            "horizon": horizon, "test_split": "last 20% dates", "event_rule": "7-day cumulative displacement >= 5 mm",
            "sites": per_site}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--conf", type=float, default=0.35)
    ap.add_argument("--yolo-model", default=None, help="ONNX 模型路径，默认使用 models/yolo_crack.onnx")
    ap.add_argument("--manifest", default=str(DATA / "manifest.json"))
    ap.add_argument("--split-manifest", default=None,
                    help="可选 disaster-v3/split_manifest.json；指定后仅评测 external_split == 'test' 的图片")
    ap.add_argument("--out-dir", default=str(OUT), help="报告输出目录")
    ap.add_argument("--skip-detect", action="store_true")
    ap.add_argument("--skip-timeseries", action="store_true")
    args = ap.parse_args()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    report = {"generated_at": datetime.now(timezone.utc).isoformat(), "dataset": str(DATA)}
    if not args.skip_detect:
        report["detection"] = eval_detection(
            args.conf, args.yolo_model, Path(args.manifest),
            Path(args.split_manifest) if args.split_manifest else None,
        )
    if not args.skip_timeseries:
        report["timeseries"] = eval_timeseries()
    (out_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    lines = ["# 御灾智巡外部验证报告", "", f"- 生成时间（UTC）：{report['generated_at']}",
             f"- 测试集：`{DATA}`", ""]
    if "detection" in report:
        d = report["detection"]
        lines += ["## 一、图像目标检测（线上 YOLO，conf=%s）" % d["conf_threshold"], "",
                  "| 外部测试集 | 图片 | GT 框 | 预测框 | TP | FP | FN | Precision | Recall | F1 | 图片级召回 |",
                  "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for name, s in d["datasets"].items():
            lines.append(f"| {name} | {s['images']} | {s['gt_boxes']} | {s['predicted_boxes']} | {s['tp']} | {s['fp']} | {s['fn']} | {s['precision']:.4f} | {s['recall']:.4f} | {s['f1']:.4f} | {s['image_level_recall']:.4f} |")
        lines += ["", "说明：DeepCrack 掩码与滑坡多边形均转换为外接矩形后评测；IoU>=0.5 且类别一致才算 TP。", ""]
    if "timeseries" in report:
        t = report["timeseries"]
        lines += ["## 二、时序位移率预测（白家包滑坡 2017-2024，时间外推）", "",
                  f"- 模型：{t['model']}；预测步长：{t['horizon']} 天；规则：{t['event_rule']}；划分：{t['test_split']}", "",
                  "| 监测点 | 测试窗口 | 日 MAE | 日 RMSE | 朴素基线 MAE | 7日累计 MAE(mm) | 事件数 | 事件 F1 | 事件召回 |",
                  "|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for name, s in t["sites"].items():
            if not s.get("windows"):
                lines.append(f"| {name} | 0 | - | - | - | - | - | - | - |")
                continue
            lines.append(f"| {name} | {s['windows']} | {s['daily_rate_mae']:.4f} | {s['daily_rate_rmse']:.4f} | {s['naive_daily_mae']:.4f} | {s['cum7_mae_mm']:.4f} | {s['event_windows']} | {s['event_f1']:.4f} | {s['event_recall']:.4f} |")
        lines += ["", "说明：现有 LSTM 训练目标为日位移速率 displacement_rate；白家包 GNSS 累计位移差分为日速率后输入，窗口要求连续 37 天有效。事件定义为未来 7 日累计位移 >= 5 mm。", ""]
    (out_dir / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()