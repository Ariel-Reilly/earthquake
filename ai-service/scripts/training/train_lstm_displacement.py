#!/usr/bin/env python3
"""LSTM 位移趋势预测模型训练脚本（真实数据优先，禁止静默合成）。

输入 CSV 格式（device_metric 导出，至少含 device_code, metric_code, recorded_at, value）：
    device_code,metric_code,recorded_at,value
    SB-GNSS-01,displacement_rate,2026-12-12T23:59:04+08:00,0.12
    ...

训练产物（写入 --output-dir，默认 models/）：
    lstm_displacement.pt         PyTorch state_dict（TinyLSTM: input=1, hidden, output=horizon）
    lstm_displacement.norm.json  推理端对齐的归一化与结构参数（mean/std/input_size/output_steps/hidden_size）
    lstm_displacement.meta.json  训练元数据与真实指标（n_samples/val_loss/val_mae/dataset）

用法：
    .venv/Scripts/python.exe scripts/training/train_lstm_displacement.py \
        --data datasets/lstm-displacement/device_metric.csv --metric displacement_rate \
        --epochs 100 --lr 0.001 --input-size 30 --horizon 7 --hidden-size 64
"""
from __future__ import annotations

import argparse
import csv
import json
import random
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

AI_ROOT = Path(__file__).resolve().parents[2]


def load_csv(path: Path, metric_filter: str = "displacement_rate"):
    """加载 CSV，返回 {device_code: [按 recorded_at 排序的 values]}。"""
    if not path.exists():
        return None, {"error": f"CSV 不存在: {path}"}
    metrics = {m.strip() for m in (metric_filter or "").split(",") if m.strip()}
    grouped: dict[str, list[tuple[str, float]]] = defaultdict(list)
    rows_seen = 0
    with path.open(newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            code = (row.get("metric_code") or "").strip()
            if metrics and code not in metrics:
                continue
            device = (row.get("device_code") or "unknown").strip()
            try:
                val = float(row.get("value", ""))
            except (TypeError, ValueError):
                continue
            ts = (row.get("recorded_at") or "").strip()
            grouped[device].append((ts, val))
            rows_seen += 1

    data: dict[str, list[float]] = {}
    for device, items in grouped.items():
        # 防止 CSV 乱序导致时间窗口错误：按 recorded_at ISO 字符串排序
        items.sort(key=lambda x: x[0])
        data[device] = [v for _, v in items]
    print(f"[train] 加载 {len(data)} 台设备，metric={sorted(metrics)}，总有效点={rows_seen}")
    return data, {"rows": rows_seen, "devices": {d: len(v) for d, v in data.items()}}


def synthesize_synthetic() -> dict[str, list[float]]:
    """仅当显式传入 --allow-synthetic 时才使用的合成演示数据。"""
    data: dict[str, list[float]] = {}
    rng = random.Random(42)
    for i in range(5):
        base = 10.0 + i * 5
        seq: list[float] = []
        for t in range(240):
            trend = 0.02 * t + rng.uniform(-0.3, 0.3)
            value = base + trend + rng.gauss(0, 0.5)
            seq.append(round(value, 3))
        data[f"DEV-SYN-{i:03d}"] = seq
    print(f"[train] 生成合成数据: {len(data)} 台设备，每台 240 点（synthetic=true）")
    return data


def build_sequences(series: list[float], input_size: int, horizon: int, mean: float, std: float):
    """构造多步预测 (X, Y) 序列对，使用全局 mean/std 归一化。"""
    arr = np.array(series, dtype=np.float32)
    arr_n = (arr - mean) / std
    X, Y = [], []
    for i in range(len(arr_n) - input_size - horizon + 1):
        X.append(arr_n[i:i + input_size])
        Y.append(arr_n[i + input_size:i + input_size + horizon])
    return np.asarray(X, dtype=np.float32), np.asarray(Y, dtype=np.float32)


def train(data: dict[str, list[float]], input_size: int, horizon: int,
          epochs: int, lr: float, hidden_size: int, output_dir: Path,
          dataset_info: dict, synthetic: bool = False):
    try:
        import torch
        import torch.nn as nn
        from torch.utils.data import DataLoader, TensorDataset
    except ImportError:
        print("[ERROR] 请先安装 pytorch: pip install torch")
        sys.exit(1)

    torch.manual_seed(42)
    np.random.seed(42)
    random.seed(42)

    min_points = input_size + horizon + 5
    eligible = {d: s for d, s in data.items() if len(s) >= min_points}
    skipped = {d: len(s) for d, s in data.items() if len(s) < min_points}
    if not eligible:
        print(json.dumps({
            "status": "failed",
            "reason": f"有效序列不足：每台设备至少需要 {min_points} 个数据点，当前所有设备均不足",
            "devices": {d: len(s) for d, s in data.items()},
        }, ensure_ascii=False))
        sys.exit(2)

    flat = np.concatenate([np.asarray(s, dtype=np.float32) for s in eligible.values()])
    mean_, std_ = float(flat.mean()), float(flat.std() + 1e-8)

    all_x, all_y = [], []
    for device, series in eligible.items():
        x, y = build_sequences(series, input_size, horizon, mean_, std_)
        if len(x) > 0:
            all_x.append(x)
            all_y.append(y)
    X = np.concatenate(all_x)
    Y = np.concatenate(all_y)
    if len(X) < 20:
        print(json.dumps({
            "status": "failed",
            "reason": f"训练序列过少: {len(X)} < 20",
            "devices": {d: len(s) for d, s in eligible.items()},
        }, ensure_ascii=False))
        sys.exit(2)

    # 按时间顺序划出最后 15% 作为验证集（不随机打乱，避免时间泄漏）
    n_val = max(1, int(len(X) * 0.15))
    n_train = len(X) - n_val
    X_tr, Y_tr = X[:n_train], Y[:n_train]
    X_va, Y_va = X[n_train:], Y[n_train:]

    X_tr_t = torch.tensor(X_tr, dtype=torch.float32).unsqueeze(-1)
    Y_tr_t = torch.tensor(Y_tr, dtype=torch.float32)
    X_va_t = torch.tensor(X_va, dtype=torch.float32).unsqueeze(-1)
    Y_va_t = torch.tensor(Y_va, dtype=torch.float32)
    print(f"[train] 数据集: train={tuple(X_tr_t.shape)}, val={tuple(X_va_t.shape)}, horizon={horizon}")

    class TinyLSTM(nn.Module):
        def __init__(self, input_size_, hidden_size_, num_layers=1, output_size=1):
            super().__init__()
            self.lstm = nn.LSTM(input_size_, hidden_size_, num_layers, batch_first=True)
            self.fc = nn.Linear(hidden_size_, output_size)

        def forward(self, x):
            out, _ = self.lstm(x)
            return self.fc(out[:, -1, :])

    # 与推理端 LstmForecaster.TinyLSTM(input=1, hidden, output=output_steps) 完全一致
    model = TinyLSTM(1, hidden_size, output_size=horizon)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)
    criterion = nn.MSELoss()
    loader = DataLoader(TensorDataset(X_tr_t, Y_tr_t), batch_size=32, shuffle=True)

    best_val = float("inf")
    best_state = None
    best_epoch = 0
    train_loss_last = 0.0
    val_mae_norm = 0.0
    for epoch in range(epochs):
        model.train()
        total_loss = 0.0
        for xb, yb in loader:
            optimizer.zero_grad()
            pred = model(xb)
            loss = criterion(pred, yb)
            loss.backward()
            optimizer.step()
            total_loss += loss.item() * xb.size(0)
        train_loss_last = total_loss / len(X_tr_t)
        model.eval()
        with torch.no_grad():
            val_pred = model(X_va_t)
            val_loss = float(criterion(val_pred, Y_va_t).item())
            val_mae_norm = float((val_pred - Y_va_t).abs().mean().item())
        if val_loss < best_val:
            best_val = val_loss
            best_epoch = epoch + 1
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        if epoch % 20 == 0 or epoch == epochs - 1:
            print(f"[train] epoch {epoch + 1}/{epochs}, train_loss={train_loss_last:.6f}, val_loss={val_loss:.6f}, val_mae={val_mae_norm:.4f}")

    if best_state is not None:
        model.load_state_dict(best_state)
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / "lstm_displacement.pt"
    # 先写临时文件再替换，避免训练中断把线上模型写坏
    tmp_model = output_dir / "lstm_displacement.pt.tmp"
    torch.save(model.state_dict(), str(tmp_model))
    tmp_model.replace(output_path)

    val_mae = float(val_mae_norm * std_)
    norm = {
        "mean": mean_,
        "std": std_,
        "input_size": int(input_size),
        "output_steps": int(horizon),
        "hidden_size": int(hidden_size),
    }
    norm_path = output_dir / "lstm_displacement.norm.json"
    norm_path.write_text(json.dumps(norm, ensure_ascii=False, indent=2), encoding="utf-8")

    meta = {
        "status": "trained",
        "version": "1.1.0",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "input_size": int(input_size),
        "hidden_size": int(hidden_size),
        "output_steps": int(horizon),
        "epochs": int(epochs),
        "lr": float(lr),
        "best_epoch": int(best_epoch),
        "n_samples": int(len(X)),
        "train_samples": int(n_train),
        "val_samples": int(n_val),
        "train_loss": round(float(train_loss_last), 6),
        "val_loss": round(float(best_val), 6),
        "val_mae_normalized": round(float(val_mae_norm), 6),
        "val_mae": round(val_mae, 6),
        "norm_mean": mean_,
        "norm_std": std_,
        "device_count": len(eligible),
        "devices": {d: len(s) for d, s in eligible.items()},
        "skipped_devices": skipped,
        "synthetic": bool(synthetic),
        "dataset": dataset_info,
        "model_path": str(output_path),
        "note": "真实 device_metric 时序训练；val 集按时间顺序切分，val_mae 单位与原始指标一致",
    }
    meta_path = output_dir / "lstm_displacement.meta.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[train] 模型已保存: {output_path}")
    print(f"[train] 归一化参数: {norm_path}")
    print(f"[train] 元数据: {meta_path}")
    return meta


def main():
    parser = argparse.ArgumentParser(description="LSTM 位移趋势预测训练（真实数据优先）")
    parser.add_argument("--data", required=True, help="CSV 文件（device_metric 导出）")
    parser.add_argument("--metric", default="displacement_rate", help="metric_code，可逗号分隔多个")
    parser.add_argument("--input-size", type=int, default=30, help="输入历史步数（默认 30）")
    parser.add_argument("--horizon", type=int, default=7, help="预测步数（默认 7）")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--lr", type=float, default=0.001)
    parser.add_argument("--hidden-size", type=int, default=64)
    parser.add_argument("--allow-synthetic", action="store_true",
                        help="CSV 不存在/无有效数据时是否允许合成演示数据（默认关闭，缺数据直接失败）")
    parser.add_argument("--output-dir", default=str(AI_ROOT / "models"))
    args = parser.parse_args()

    path = Path(args.data)
    if not path.is_absolute():
        candidate = (AI_ROOT / path).resolve()
        path = candidate if candidate.exists() else path.resolve()

    data, info = load_csv(path, args.metric)
    synthetic = False
    if not data:
        if args.allow_synthetic:
            data = synthesize_synthetic()
            synthetic = True
            info = {"error": info.get("error", "无有效数据"), "synthetic": True}
        else:
            print(json.dumps({
                "status": "failed",
                "reason": f"没有可用的真实训练数据: {info.get('error') or 'CSV 中无匹配 metric 的行'}",
                "metric": args.metric,
                "data": str(path),
            }, ensure_ascii=False))
            sys.exit(2)

    output_dir = Path(args.output_dir)
    if not output_dir.is_absolute():
        output_dir = (AI_ROOT / output_dir).resolve()

    result = train(
        data=data,
        input_size=args.input_size,
        horizon=args.horizon,
        epochs=max(1, args.epochs),
        lr=args.lr,
        hidden_size=args.hidden_size,
        output_dir=output_dir,
        dataset_info=info,
        synthetic=synthetic,
    )
    print("TRAIN_RESULT_JSON=" + json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())