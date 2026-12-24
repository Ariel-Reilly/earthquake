"""在真实公开时序数据上训练/微调 LSTM 位移率预测模型（v2 候选）。

训练数据（全部为真实测量，不使用合成数据）：
  1. SB-GNSS-01 displacement_rate（原平台真实 device_metric 导出）
  2. 三峡白家包滑坡 2017-2024 GNSS 累计位移（ScienceDB CC BY 4.0）差分得到的日位移速率
     ZD1/ZD2/ZD3；训练只使用 --cutoff 之前日期，之后日期留给外部时间外推测试。

输出（默认 models/candidates/lstm_v2/，文件名与线上一致，便于 MODELS_DIR 切换评测）：
  lstm_displacement.pt / lstm_displacement.norm.json / lstm_displacement.meta.json
"""
from __future__ import annotations

import argparse
import csv
import json
import random
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]


def load_sb_csv(path: Path, metric: str = "displacement_rate"):
    items = []
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if (row.get("metric_code") or "").strip() != metric:
                continue
            try:
                items.append((row["recorded_at"], float(row["value"])))
            except Exception:
                continue
    items.sort(key=lambda x: x[0])
    return {"SB-GNSS-01": [v for _, v in items]}


def load_baijiabao(csv_path: Path, cutoff: str):
    rows = list(csv.DictReader(csv_path.open(encoding="utf-8-sig")))
    cutoff_d = date.fromisoformat(cutoff)
    dates = [date.fromisoformat(r["date"]) for r in rows]
    out = {}
    for col in ("ZD1_cum_mm", "ZD2_cum_mm", "ZD3_cum_mm"):
        vals = [float(r[col]) if r.get(col) not in ("", None) else None for r in rows]
        segs = []
        cur = []
        for i in range(1, len(rows)):
            if dates[i] >= cutoff_d:
                break
            if vals[i] is None or vals[i - 1] is None:
                if len(cur) > 0:
                    segs.append(cur); cur = []
                continue
            gap = (dates[i] - dates[i - 1]).days
            if gap != 1:
                if len(cur) > 0:
                    segs.append(cur); cur = []
                continue
            cur.append(vals[i] - vals[i - 1])
        if len(cur) > 0:
            segs.append(cur)
        # 缺口切成多段，每段独立成序列，避免窗口跨缺失
        for j, seg in enumerate(segs):
            if len(seg) >= 40:
                out[f"BAIJIABAO-{col.split('_')[0]}-seg{j}"] = seg
    return out


def build_sequences(series, input_size, horizon, mean, std):
    arr = (np.asarray(series, dtype=np.float32) - mean) / (std + 1e-8)
    X, Y = [], []
    for i in range(len(arr) - input_size - horizon + 1):
        X.append(arr[i:i + input_size])
        Y.append(arr[i + input_size:i + input_size + horizon])
    return np.asarray(X, dtype=np.float32), np.asarray(Y, dtype=np.float32)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sb-csv", default=str(ROOT / "datasets/lstm-displacement/device_metric.csv"))
    ap.add_argument("--baijiabao-csv", default=str(ROOT / "datasets/external/disaster-external-v1/timeseries/baijiabao_daily.csv"))
    ap.add_argument("--cutoff", default="2023-06-14", help="白家包训练截止日期（不含），之后留给测试")
    ap.add_argument("--output-dir", default=str(ROOT / "models/candidates/lstm_v2"))
    ap.add_argument("--input-size", type=int, default=30)
    ap.add_argument("--horizon", type=int, default=7)
    ap.add_argument("--hidden-size", type=int, default=64)
    ap.add_argument("--epochs", type=int, default=120)
    ap.add_argument("--lr", type=float, default=0.001)
    ap.add_argument("--val-ratio", type=float, default=0.15)
    ap.add_argument("--device", default="auto")
    args = ap.parse_args()

    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader, TensorDataset

    torch.manual_seed(42); np.random.seed(42); random.seed(42)
    device = torch.device("cuda" if args.device == "auto" and torch.cuda.is_available() else "cpu")
    print(f"[lstm-v2] device={device}, torch={torch.__version__}, cuda={torch.cuda.is_available()}")

    series_map = load_sb_csv(Path(args.sb_csv))
    bj = load_baijiabao(Path(args.baijiabao_csv), args.cutoff)
    series_map.update(bj)
    print("[lstm-v2] series:", {k: len(v) for k, v in series_map.items()})

    train_x, train_y, val_x, val_y = [], [], [], []
    for name, seg in series_map.items():
        if len(seg) < args.input_size + args.horizon + 5:
            continue
        # 先用该序列自身统计做临时归一化仅用于切分？这里先切分原始索引，再统一用训练集统计
        n = len(seg) - args.input_size - args.horizon + 1
        n_val = max(1, int(n * args.val_ratio))
        n_train = n - n_val
        # 注意：为对齐，用全局 mean/std 之前先保存原始切分索引
        train_cut = n_train + args.input_size + args.horizon - 1
        val_cut = n + args.input_size + args.horizon - 1
        train_vals = seg[:train_cut - args.horizon]  # 训练窗口覆盖的观测值上界
        # 收集训练窗口覆盖的原始值
        train_obs = []
        for i in range(n_train):
            train_obs.extend(seg[i:i + args.input_size + args.horizon])
        val_obs_placeholder = None
        # 暂存
        if not hasattr(main, "_splits"):
            main._splits = []
        main._splits.append((name, seg, n_train, n))

    # 计算归一化：仅使用训练窗口覆盖的观测值
    all_train_obs = []
    for name, seg, n_train, n in main._splits:
        for i in range(n_train):
            all_train_obs.extend(seg[i:i + args.input_size + args.horizon])
    mean_ = float(np.mean(all_train_obs)); std_ = float(np.std(all_train_obs) + 1e-8)
    print(f"[lstm-v2] norm mean={mean_:.4f} std={std_:.4f} (train windows only)")

    for name, seg, n_train, n in main._splits:
        x, y = build_sequences(seg, args.input_size, args.horizon, mean_, std_)
        train_x.append(x[:n_train]); train_y.append(y[:n_train])
        val_x.append(x[n_train:]); val_y.append(y[n_train:])
    Xtr = np.concatenate(train_x); Ytr = np.concatenate(train_y)
    Xva = np.concatenate(val_x); Yva = np.concatenate(val_y)
    print(f"[lstm-v2] train={Xtr.shape} val={Xva.shape}")

    class TinyLSTM(nn.Module):
        def __init__(self, input_size_, hidden_size_, output_size):
            super().__init__()
            self.lstm = nn.LSTM(input_size_, hidden_size_, batch_first=True)
            self.fc = nn.Linear(hidden_size_, output_size)

        def forward(self, x):
            out, _ = self.lstm(x)
            return self.fc(out[:, -1, :])

    model = TinyLSTM(1, args.hidden_size, args.horizon).to(device)
    opt = torch.optim.Adam(model.parameters(), lr=args.lr)
    crit = nn.MSELoss()
    Xtr_t = torch.tensor(Xtr, dtype=torch.float32).unsqueeze(-1).to(device)
    Ytr_t = torch.tensor(Ytr, dtype=torch.float32).to(device)
    Xva_t = torch.tensor(Xva, dtype=torch.float32).unsqueeze(-1).to(device)
    Yva_t = torch.tensor(Yva, dtype=torch.float32).to(device)
    loader = DataLoader(TensorDataset(Xtr_t, Ytr_t), batch_size=64, shuffle=True)
    best_val, best_state, best_epoch = float("inf"), None, 0
    for epoch in range(args.epochs):
        model.train()
        tot = 0.0
        for xb, yb in loader:
            opt.zero_grad(); pred = model(xb); loss = crit(pred, yb)
            loss.backward(); opt.step(); tot += loss.item() * xb.size(0)
        model.eval()
        with torch.no_grad():
            vp = model(Xva_t); vloss = float(crit(vp, Yva_t).item())
            vmae = float((vp - Yva_t).abs().mean().item())
        if vloss < best_val:
            best_val, best_epoch = vloss, epoch + 1
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        if epoch % 10 == 0 or epoch == args.epochs - 1:
            print(f"[lstm-v2] epoch {epoch+1}/{args.epochs} train_mse={tot/len(Xtr_t):.5f} val_mse={vloss:.5f} val_mae_norm={vmae:.4f}")
    if best_state:
        model.load_state_dict(best_state)

    out = Path(args.output_dir); out.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), out / "lstm_displacement.pt")
    norm = {"mean": mean_, "std": std_, "input_size": args.input_size, "output_steps": args.horizon, "hidden_size": args.hidden_size}
    (out / "lstm_displacement.norm.json").write_text(json.dumps(norm, ensure_ascii=False, indent=2), encoding="utf-8")
    meta = {
        "status": "trained", "version": "2.0.0", "trained_at": datetime.now(timezone.utc).isoformat(),
        "input_size": args.input_size, "hidden_size": args.hidden_size, "output_steps": args.horizon,
        "epochs": args.epochs, "lr": args.lr, "best_epoch": best_epoch,
        "n_samples": int(len(Xtr) + len(Xva)), "train_samples": int(len(Xtr)), "val_samples": int(len(Xva)),
        "val_loss": round(best_val, 6), "val_mae_normalized": round(float(vmae), 6),
        "val_mae": round(float(vmae * std_), 6),
        "norm_mean": mean_, "norm_std": std_,
        "device_count": len(main._splits), "devices": {n: len(seg) for n, seg, _, _ in main._splits},
        "synthetic": False, "device": str(device),
        "dataset": {"sb_gnss_rows": len(series_map.get("SB-GNSS-01", [])),
                    "baijiabao_cutoff": args.cutoff,
                    "baijiabao_series": {k: len(v) for k, v in bj.items()}},
        "note": "真实 SB-GNSS-01 + 三峡白家包 GNSS 日位移速率联合训练；白家包 cutoff 之后日期完全留作外部测试。",
    }
    (out / "lstm_displacement.meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[lstm-v2] saved", out, "best_epoch", best_epoch, "val_mae", meta["val_mae"])


if __name__ == "__main__":
    main()