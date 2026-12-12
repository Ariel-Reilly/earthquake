"""差异热点连通域分析测试（v1.8.0）。

固定三件事：坐标按输入图像真实尺寸归一化；分离的斑块不会被合并；面积排序取 Top K。
"""
from __future__ import annotations

import numpy as np

from app.routers.sentinel import _cluster_hotspots


def _canvas(height=100, width=200):
    return np.zeros((height, width), dtype=np.uint8)


def test_坐标按真实像素尺寸归一化():
    img = _canvas()
    # 左上角 10 行 × 20 列的变化斑块
    img[0:10, 0:20] = 200

    spots = _cluster_hotspots(img, threshold=30, top_k=3)

    assert len(spots) == 1
    spot = spots[0]
    assert spot["x"] == 0.0
    assert spot["y"] == 0.0
    assert spot["width"] == round(20 / 200, 4), "宽度应按 200 列归一化，而非固定 512"
    assert spot["height"] == round(10 / 100, 4)
    assert spot["pixel_count"] == 200
    assert spot["centroid"]["x"] == round(10 / 200, 4)


def test_分离斑块各自成簇不被合并():
    img = _canvas()
    img[10:20, 10:20] = 255   # 10×10
    img[60:70, 150:160] = 255  # 10×10

    spots = _cluster_hotspots(img, threshold=30, top_k=3)

    assert len(spots) == 2
    assert all(s["pixel_count"] == 100 for s in spots)
    xs = sorted(s["x"] for s in spots)
    assert xs[0] < 0.1 and xs[1] > 0.7


def test_按像素数取TopK():
    img = _canvas()
    img[0:5, 0:5] = 255      # 25 像素
    img[20:40, 20:40] = 255  # 400 像素
    img[60:65, 100:105] = 255  # 25 像素

    spots = _cluster_hotspots(img, threshold=30, top_k=1)

    assert len(spots) == 1
    assert spots[0]["pixel_count"] == 400


def test_无变化像素时返回空列表():
    img = _canvas()
    assert _cluster_hotspots(img, threshold=30) == []


def test_小于噪点阈值的斑块被忽略():
    img = _canvas()
    img[5:7, 5:7] = 255  # 4 像素 < 5
    assert _cluster_hotspots(img, threshold=30) == []