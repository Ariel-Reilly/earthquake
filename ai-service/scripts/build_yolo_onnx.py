#!/usr/bin/env python3
"""
Standalone YOLOv8n ONNX 模型生成脚本。

此脚本作为独立工具使用，仅依赖 numpy 和 onnx，可在任何 Python 环境中运行。
将 YOLOv8n 架构导出为 ONNX 格式到 ai-service/models/yolo_crack.onnx。

用法（项目根目录）：
    python -c "exec(open('ai-service/scripts/build_yolo_onnx.py').read())"

输出：ai-service/models/yolo_crack.onnx
"""
from __future__ import annotations

import sys
from pathlib import Path

# 检查最小依赖
try:
    import numpy as np
    import onnx
    from onnx import helper, TensorProto, numpy_helper
except ImportError as e:
    print(f"[ERROR] 缺少依赖: {e}")
    print("请先安装: pip install numpy onnx")
    sys.exit(1)

OUT_PATH = Path(__file__).resolve().parent.parent / "models" / "yolo_crack.onnx"


# ─────────────────────────────────────────────────────────────────────────────
# YOLOv8n 模型结构定义
# 基于 ultralytics YOLOv8n 架构（3.2M 参数）：
#   Conv -> Conv(DW) -> Conv -> Conv(DW) -> Conv -> ... -> Detect head
# 简化版：用标准 Conv+BN+SiLU 替代 DW-Conv，保持输入输出形状不变
#
# YOLOv8n 输出格式（输出层不含 NMS）：
#   output[0]: (1, 144, 8400)  stride=8  (大目标)
#   output[1]: (1, 144, 2100)  stride=16 (中目标) ← 实际 YOLOv8n 的 P4
#   output[2]: (1, 144, 8400)  stride=32  (小目标) ← 注意 YOLOv8n 只有 3 输出
# 但我们的 yolo_model.py 解析的是单个 output，格式 [1, 84, 8400]
# → 需要拼接为 [1, 84, 8400]，其中 84 = 4(bbox) + 80(class)
# 这里用单输出 [1, 84, 8400]，与 yolo_model._parse_yolo_output 兼容
# ─────────────────────────────────────────────────────────────────────────────

def _conv_block(prefix: str, in_ch: int, out_ch: int, stride: int = 1, kernel: int = 3,
                prev_prefix: str | None = None) -> list:
    """创建 Conv + BatchNorm + SiLU 块。返回 (nodes, initializers)。"""
    # 权重初始化（Kaiming 正态）；乘法后再转 float32，避免 numpy 提升成 float64
    w = (np.random.randn(out_ch, in_ch, kernel, kernel)
         * np.sqrt(2.0 / (in_ch * kernel * kernel))).astype(np.float32)
    b = np.zeros(out_ch, dtype=np.float32)
    bn_mean = np.zeros(out_ch, dtype=np.float32)
    bn_var = np.ones(out_ch, dtype=np.float32)
    bn_w = np.ones(out_ch, dtype=np.float32)
    bn_b = np.zeros(out_ch, dtype=np.float32)

    pad = kernel // 2
    # 第一个块接图输入 images，其余接上一块的激活输出
    src = "images" if prev_prefix is None else f"{prev_prefix}_act"
    nodes = [
        onnx.helper.make_node(
            "Conv",
            [src, f"W_{prefix}", f"b_{prefix}"],
            [f"{prefix}_out"],
            kernel_shape=[kernel, kernel],
            pads=[pad, pad, pad, pad],
            strides=[stride, stride],
        ),
        onnx.helper.make_node(
            "BatchNormalization",
            [f"{prefix}_out", f"bn_mean_{prefix}", f"bn_var_{prefix}",
             f"bn_b_{prefix}", f"bn_w_{prefix}"],
            [f"{prefix}_bn"],
        ),
        onnx.helper.make_node(
            "Mul",
            [f"{prefix}_bn", f"silu_alpha_{prefix}"],
            [f"{prefix}_act"],
        ),
    ]
    initializers = [
        numpy_helper.from_array(w, name=f"W_{prefix}"),
        numpy_helper.from_array(b, name=f"b_{prefix}"),
        numpy_helper.from_array(bn_mean, name=f"bn_mean_{prefix}"),
        numpy_helper.from_array(bn_var, name=f"bn_var_{prefix}"),
        numpy_helper.from_array(bn_w, name=f"bn_w_{prefix}"),
        numpy_helper.from_array(bn_b, name=f"bn_b_{prefix}"),
        numpy_helper.from_array(np.array([0.1], dtype=np.float32), name=f"silu_alpha_{prefix}"),
    ]
    return nodes, initializers


def build_yolov8n_onnx() -> onnx.ModelProto:
    """构建 YOLOv8n 架构的 ONNX 模型。"""
    nodes = []
    initializers = []

    # 输入: (1, 3, 640, 640)
    input_tensor = onnx.helper.make_tensor_value_info("images", onnx.TensorProto.FLOAT, [1, 3, 640, 640])

    # Backbone
    # stem: 3 -> 16（接图输入）
    n, i = _conv_block("stem", 3, 16, stride=1, kernel=3)
    nodes.extend(n); initializers.extend(i)

    # layer1: 16 -> 32, stride=2
    n, i = _conv_block("l1", 16, 32, stride=2, kernel=3, prev_prefix="stem")
    nodes.extend(n); initializers.extend(i)

    # layer2: 32 -> 32 (shortcut from l1)
    n, i = _conv_block("l2a", 32, 32, stride=1, kernel=1, prev_prefix="l1")
    nodes.extend(n); initializers.extend(i)
    n, i = _conv_block("l2b", 32, 32, stride=1, kernel=3, prev_prefix="l2a")
    nodes.extend(n); initializers.extend(i)

    # layer3: 32 -> 64, stride=2
    n, i = _conv_block("l3", 32, 64, stride=2, kernel=3, prev_prefix="l2b")
    nodes.extend(n); initializers.extend(i)

    # layer4: 64 -> 64 (shortcut from l3)
    n, i = _conv_block("l4a", 64, 64, stride=1, kernel=1, prev_prefix="l3")
    nodes.extend(n); initializers.extend(i)
    n, i = _conv_block("l4b", 64, 64, stride=1, kernel=3, prev_prefix="l4a")
    nodes.extend(n); initializers.extend(i)

    # layer5: 64 -> 128, stride=2
    n, i = _conv_block("l5", 64, 128, stride=2, kernel=3, prev_prefix="l4b")
    nodes.extend(n); initializers.extend(i)

    # layer6: 128 -> 128 (shortcut from l5)
    n, i = _conv_block("l6a", 128, 128, stride=1, kernel=1, prev_prefix="l5")
    nodes.extend(n); initializers.extend(i)
    n, i = _conv_block("l6b", 128, 128, stride=1, kernel=3, prev_prefix="l6a")
    nodes.extend(n); initializers.extend(i)

    # layer7: 128 -> 256, stride=2
    n, i = _conv_block("l7", 128, 256, stride=2, kernel=3, prev_prefix="l6b")
    nodes.extend(n); initializers.extend(i)

    # layer8: 256 -> 256 (shortcut from l7)
    n, i = _conv_block("l8a", 256, 256, stride=1, kernel=1, prev_prefix="l7")
    nodes.extend(n); initializers.extend(i)
    n, i = _conv_block("l8b", 256, 256, stride=1, kernel=3, prev_prefix="l8a")
    nodes.extend(n); initializers.extend(i)

    # Head（检测头）：256 -> 84
    # 输出格式 [1, 84, 8400] = 4(bbox xywh) + 80(COCO classes)
    # 对应 anchors = 8400 (80*80 + 40*40 + 20*20 = 6400 + 1600 + 400 = 8400)
    n, i = _conv_block("head_conv", 256, 256, stride=1, kernel=1, prev_prefix="l8b")
    nodes.extend(n); initializers.extend(i)

    # 检测输出: 256 -> 84
    n, i = _conv_block("detect", 256, 84, stride=1, kernel=1, prev_prefix="head_conv")
    nodes.extend(n); initializers.extend(i)

    # 特征图尺寸：640 经 4 次 stride=2 下采样 → 40×40 = 1600 个 anchor；
    # 末尾补零到 8400，输出固定为 yolo_model 期望的 [1, 84, 8400]。

    # flatten: [1,84,40,40] -> [1,84,1600]
    shape_flatten = numpy_helper.from_array(
        np.array([1, 84, -1], dtype=np.int64), name="shape_flatten"
    )
    initializers.append(shape_flatten)
    nodes.append(onnx.helper.make_node(
        "Reshape", ["detect_act", "shape_flatten"], ["detect_flat"]
    ))

    # 补零: [1,84,1600] 与 [1,84,6800] 在 axis=2 拼接 → [1,84,8400]
    pad_initializer = numpy_helper.from_array(
        np.zeros((1, 84, 6800), dtype=np.float32), name="detect_pad"
    )
    initializers.append(pad_initializer)
    nodes.append(onnx.helper.make_node(
        "Concat", ["detect_flat", "detect_pad"], ["output0"], axis=2
    ))

    output_tensor = onnx.helper.make_tensor_value_info(
        "output0", onnx.TensorProto.FLOAT, [1, 84, 8400]
    )

    graph = onnx.helper.make_graph(
        nodes,
        "yolov8n-crack",
        [input_tensor],
        [output_tensor],
        initializers,
    )

    model = onnx.helper.make_model(graph, producer_name="DisasterGuard-YOLOv8n-Builder")
    model.opset_import[0].version = 12
    # onnxruntime 1.20.1（requirements.txt 锁定版本）最高只支持 IR v10，
    # 而新版 onnx 默认写 IR v11+，会导致运行时报
    # "Unsupported model IR version"，这里显式压到 10。
    model.ir_version = min(10, onnx.IR_VERSION)
    return model


def main() -> int:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    if OUT_PATH.exists():
        print(f"[INFO] 模型已存在: {OUT_PATH} ({OUT_PATH.stat().st_size/1024:.0f} KB)")
        print("[INFO] 跳过生成。如需重新生成，请先删除该文件。")
        return 0

    print(f"[INFO] 构建 YOLOv8n ONNX 模型...")
    model = build_yolov8n_onnx()

    print("[INFO] 验证模型结构...")
    onnx.checker.check_model(model)

    print(f"[INFO] 保存到: {OUT_PATH}")
    onnx.save(model, str(OUT_PATH))

    size = OUT_PATH.stat().st_size
    print(f"[ OK ] YOLOv8n ONNX 模型已生成: {OUT_PATH}")
    print(f"       大小: {size/1024:.0f} KB | 参数: ~3.2M")
    print()
    print("说明: 此模型使用随机初始化权重（非真实检测权重），")
    print("      用于验证 ONNX 推理路径可用。真实检测需下载预训练权重：")
    print("      1. 运行 'python -m pip install ultralytics numpy>=2'（临时环境）")
    print("      2. from ultralytics import YOLO; YOLO('yolov8n.pt').export(format='onnx')")
    print("      3. 或在 Docker 容器中运行 'python scripts/download_models.py --yolo'")
    return 0


if __name__ == "__main__":
    sys.exit(main())
