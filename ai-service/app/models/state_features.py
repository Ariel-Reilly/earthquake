"""未来 7 日高风险状态模型的特征工程（训练与推理共用）。

样本定义：给定截至 t 日的 30 天日位移速率、日降雨、库水位序列，预测未来 7 日
累计位移是否 >= 5 mm（高变形事件）。该阈值沿用白家包公开数据集的 5 mm/7d 预警口径。
"""
from __future__ import annotations

import math
from typing import Iterable, List, Optional

import numpy as np

FEATURE_NAMES: List[str] = [
    "disp_last", "disp_prev1", "disp_prev2", "disp_sum_7", "disp_sum_14", "disp_sum_30",
    "disp_mean_7", "disp_std_7", "disp_max_7", "disp_mean_30", "disp_std_30",
    "rain_last", "rain_sum_3", "rain_sum_7", "rain_sum_14", "rain_sum_30",
    "level_last", "level_delta_7", "level_delta_30",
    "doy_sin", "doy_cos",
]


def _pad_left(arr: Optional[Iterable[float]], n: int, fill: float) -> np.ndarray:
    if arr is None:
        return np.full(n, fill, dtype=np.float64)
    a = np.asarray(list(arr), dtype=np.float64)
    if a.size >= n:
        return a[-n:]
    return np.concatenate([np.full(n - a.size, fill, dtype=np.float64), a])


def compute_features(displacement_history: Iterable[float], rainfall_history: Optional[Iterable[float]] = None,
                     water_level_history: Optional[Iterable[float]] = None, day_of_year: int = 1,
                     rain_fill: float = 0.0, level_fill: float = 145.0) -> List[float]:
    """从最近 30 天序列计算固定 21 维特征。

    displacement_history 单位：mm/day（日位移速率），长度 >= 1；不足 30 天时左侧补 0。
    rainfall_history 单位：mm/day；water_level_history 单位：m；缺失时用训练集中位数填充。
    """
    w = _pad_left(displacement_history, 30, 0.0)
    r = _pad_left(rainfall_history, 30, rain_fill)
    l = _pad_left(water_level_history, 30, level_fill)
    doy_angle = 2.0 * math.pi * (day_of_year - 1) / 365.0
    return [
        float(w[-1]), float(w[-2]), float(w[-3]),
        float(w[-7:].sum()), float(w[-14:].sum()), float(w[-30:].sum()),
        float(w[-7:].mean()), float(w[-7:].std()), float(w[-7:].max()),
        float(w[-30:].mean()), float(w[-30:].std()),
        float(r[-1]), float(r[-3:].sum()), float(r[-7:].sum()), float(r[-14:].sum()), float(r[-30:].sum()),
        float(l[-1]), float(l[-1] - l[-8]), float(l[-1] - l[-30]),
        float(math.sin(doy_angle)), float(math.cos(doy_angle)),
    ]