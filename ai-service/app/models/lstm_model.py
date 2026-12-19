"""
LSTM 时序预测模型：位移/雨量趋势预测。

自动检测 models/lstm_displacement.pt 是否存在：
- 存在：用 PyTorch 加载并做真实推理（归一化参数从 lstm_displacement.norm.json 读取）
- 不存在：返回基于移动平均的启发式预测

模型目录可通过环境变量 MODELS_DIR 覆盖。
"""
from __future__ import annotations

import json
import math
import random
from pathlib import Path
from typing import List, Dict, Any, Optional

import numpy as np

from app.config import MODELS_DIR


class LstmForecaster:
    """LSTM 时序预测封装。"""

    def __init__(self, model_path: Optional[str] = None, input_size: int = 30, hidden_size: int = 64):
        self.input_size = input_size
        self.hidden_size = hidden_size
        self.model_path = Path(model_path) if model_path else (MODELS_DIR / "lstm_displacement.pt")
        self.model = None
        self.model_loaded = False
        self.norm_mean = 0.0
        self.norm_std = 1.0
        self.output_steps = 7
        self._load()

    def _load(self) -> None:
        # 加载归一化与结构参数（由 train_lstm_displacement.py 训练时保存）
        norm_path = MODELS_DIR / "lstm_displacement.norm.json"
        if norm_path.exists():
            try:
                norm_data = json.loads(norm_path.read_text(encoding="utf-8"))
                self.norm_mean = float(norm_data.get("mean", 0.0))
                self.norm_std = float(norm_data.get("std", 1.0))
                self.input_size = int(norm_data.get("input_size", self.input_size))
                self.output_steps = int(norm_data.get("output_steps", 7))
                self.hidden_size = int(norm_data.get("hidden_size", self.hidden_size))
            except Exception:
                pass

        if not self.model_path.exists():
            print(f"[LstmForecaster] 未找到模型: {self.model_path}，降级为启发式预测")
            return
        try:
            import torch
            import torch.nn as nn

            # 轻量 LSTM（与训练脚本结构一致）
            class TinyLSTM(nn.Module):
                def __init__(self, input_size, hidden_size, num_layers=1, output_size=1):
                    super().__init__()
                    self.lstm = nn.LSTM(input_size, hidden_size, num_layers, batch_first=True)
                    self.fc = nn.Linear(hidden_size, output_size)

                def forward(self, x):
                    out, _ = self.lstm(x)
                    return self.fc(out[:, -1, :])

            self.model = TinyLSTM(1, self.hidden_size, output_size=self.output_steps)
            state = torch.load(str(self.model_path), map_location="cpu", weights_only=True)
            self.model.load_state_dict(state)
            self.model.eval()
            self.model_loaded = True
            print(f"[LstmForecaster] 模型加载成功: {self.model_path} (norm_mean={self.norm_mean:.4f} std={self.norm_std:.4f})")
        except ImportError:
            print("[LstmForecaster] torch 未安装，降级为启发式预测")
        except Exception as e:
            print(f"[LstmForecaster] 模型加载失败: {e}，降级为启发式预测")

    def is_loaded(self) -> bool:
        return self.model_loaded

    def predict(self, history: List[float], horizon: int = 7) -> Dict[str, Any]:
        """对历史序列做未来 N 步预测。"""
        if self.model_loaded and self.model is not None:
            try:
                return self._run_torch(history, horizon)
            except Exception as e:
                print(f"[LstmForecaster] 推理异常: {e}，降级为启发式")
        return self._run_heuristic(history, horizon)

    def _run_torch(self, history: List[float], horizon: int) -> Dict[str, Any]:
        import torch
        series = [float(v) for v in history]
        arr = np.array(series[-self.input_size:], dtype=np.float32)
        # 使用训练时保存的归一化参数（更准确）；fallback 到运行时统计
        if self.norm_std > 1e-6:
            mean = self.norm_mean
            std = self.norm_std
        else:
            mean = float(np.mean(arr)) if len(arr) > 0 else 0.0
            std = float(np.std(arr)) if len(arr) > 1 else 1.0
            std = std if std > 1e-6 else 1.0

        # 自回归滚动：模型原生输出 7 步，超出部分把已预测值回填输入窗再推理。
        # 旧实现用「前 7 步首尾差」做直线外推，导致 24/48/72 步只是同一条斜线被截到不同长度，
        # 峰值随 horizon 线性增长、被前端当成风险信号，属于假预测。
        predictions: List[float] = []
        while len(predictions) < horizon:
            window = np.array(series[-self.input_size:], dtype=np.float32)
            norm = (window - mean) / std
            x = torch.tensor(norm, dtype=torch.float32).unsqueeze(0).unsqueeze(-1)
            with torch.no_grad():
                raw = self.model(x)
            step_preds = [round(float(v) * std + mean, 4) for v in raw.cpu().numpy()[0]]
            take = step_preds[: horizon - len(predictions)]
            predictions.extend(take)
            series.extend(take)

        return {
            "predictions": predictions[:horizon],
            "confidence": round(max(0.5, 1.0 - 0.05 * horizon), 4),
            "model": "lstm-displacement",
            "mock": False,
        }

    def _run_heuristic(self, history: List[float], horizon: int) -> Dict[str, Any]:
        """启发式：移动平均 + 阻尼趋势 + 随机抖动。

        趋势增量逐期衰减并收敛，避免旧实现「线性趋势无限外推」让峰值随 horizon
        线性膨胀；超长 horizon 的预测会趋于平台而非一条斜线。
        """
        if not history:
            history = [0.0]
        arr = np.array(history[-min(self.input_size, len(history)):])
        if len(arr) >= 2:
            trend = (arr[-1] - arr[0]) / max(1, len(arr) - 1)
        else:
            trend = 0.0
        base = float(np.mean(arr[-3:]))
        decay = 0.92
        cumulative_trend = 0.0
        predictions: List[float] = []
        for i in range(horizon):
            cumulative_trend += trend * (decay ** i)
            val = base + cumulative_trend + random.uniform(-0.1, 0.1)
            predictions.append(round(val, 4))
        return {
            "predictions": predictions,
            "confidence": round(max(0.3, 0.6 - 0.03 * horizon), 4),
            "model": "heuristic-moving-avg",
            "mock": True,
        }


_forecaster: Optional[LstmForecaster] = None


def get_forecaster() -> LstmForecaster:
    global _forecaster
    if _forecaster is None:
        _forecaster = LstmForecaster()
    return _forecaster
