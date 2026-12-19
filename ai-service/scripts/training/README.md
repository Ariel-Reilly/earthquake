# ai-service/scripts/training/

模型训练脚本，按版本迭代。

## 脚本一览

> **样本来源如实标注（2026-12-18 更新）**：
> - `train_crack_yolo.py`：真实人工标注数据集 `datasets/disaster-v2`（770 图 / 2632 实例），
>   默认从 `models/pretrained/yolov8n.pt` 预训练权重微调，`--export-onnx` 覆盖线上 ONNX 前自动备份到 `models/history/`。
> - `train_lstm_displacement.py`：真实监测时序 `datasets/lstm-displacement/device_metric.csv`
>   （PostgreSQL `device_metric` 表导出的 1215 条 `SB-GNSS-01` 位移速率，由 `scripts/dataset/export_lstm_dataset.py` 生成），
>   默认拒绝合成数据，只有显式 `--allow-synthetic` 才会合成；训练产物写 `lstm_displacement.pt / .norm.json / .meta.json`。
> - `app/training/train_xgboost.py`：真实带特征反馈样本（`feedback_real`），不足 50 条则跳过；
>   仅显式 `--allow-synthetic`（或界面选 `feedback_augmented`）才用物理规则合成补足，并在 meta 标注合成比例。
> - 旧的 `train_fusion_v1/v2`、`train_comprehensive_v1`、`train_isolation_forest` 等脚本仍保留合成默认行为，不再作为线上主训练入口。

| 脚本 | 版本 | 目标模型 | 状态 | 训练样本来源 |
|------|------|---------|------|---------|
| `train_comprehensive_v1.py` | v1 | comprehensive_v2.json | ⚠️ 已废弃（二分类） | 合成 |
| `train_comprehensive_v2.py` | v2.1.0 | comprehensive_v2.json | ⚠️ 可运行，合成样本 | 合成 |
| `train_fusion_v1.py` | v1 | xgboost_fusion.json | ⚠️ 已废弃（二分类） | 合成 |
| `train_fusion_v2.py` | v2 | xgboost_fusion.json | ⚠️ 已废弃（概率） | 合成 |
| `train_fusion_v3.py` | v3.0.0 | xgboost_fusion.json | ⚠️ 可运行，合成样本 | 合成 |
| `train_crack_yolo.py` | — | yolo_crack.onnx | ✅ 真实标注数据集 | disaster-v2（人工标注，770 图/2632 框） |
| `train_isolation_forest.py` | — | isolation_forest.joblib | ⚠️ 可运行，默认合成 | 合成（可传真实 CSV 覆盖） |
| `train_lstm_displacement.py` | 1.1.0 | lstm_displacement.pt | ✅ 真实监测时序 | `datasets/lstm-displacement/device_metric.csv`（1215 条） |
| `app/training/train_xgboost.py` | — | xgboost_fusion.json | ✅ 真实反馈优先 | 带设备特征的官方反馈；`--allow-synthetic` 时补足 |

## 输出目录

默认输出到 `ai-service/models/`（所有脚本统一）。

- v2 / v3 的 `--output-dir` 默认值是 `Path(__file__).resolve().parent.parent.parent / "models"`，
  相对 `scripts/training/` 上溯 3 层到 `ai-service/`，正确。
- v1 的默认值也已同步修正为 3 层 parent。
- 手动指定：`--output-dir /path/to/models`

## 输出契约（R11 E1，必须遵守）

同一个 `models/xgboost_fusion.json` 被多份脚本写入，但目标函数不同，**输出口径不能混用**：

| 脚本 | objective | 原生输出 | 推理端处理 |
|------|-----------|----------|-----------|
| `train_fusion_v3.py` | `reg:squarederror` | [0, 100] 风险分 | 直接使用 |
| `train_fusion_v1/v2.py`、`app/training/train_xgboost.py` | `binary:logistic` | [0, 1] 概率 | ×100 映射为分值 |

口径的唯一真相在 `app/models/model_contract.py`：推理端从模型本体读 `objective`，
二分类输出会 ×100 后再分档。此前推理端无条件当 [0, 100] 用，二分类模型一旦重训，
所有评分落到 0~1，全库判 LOW。

因此 v1/v2 已加覆盖保护：目标文件存在时必须显式 `--force` 才会写入，
避免手动跑一次废弃脚本就把线上模型的口径换掉。生产模型请用 v3。

## 使用

从 `ai-service/` 根运行：

    python scripts/training/train_comprehensive_v2.py
    python scripts/training/train_fusion_v3.py

本机真实训练（与后端 `/api/ai/drift/retrain` 三模型族调度保持一致）：

    # LSTM：真实位移速率时序（默认读 datasets/lstm-displacement/device_metric.csv）
    .venv/Scripts/python.exe scripts/training/train_lstm_displacement.py \
        --data datasets/lstm-displacement/device_metric.csv --metric displacement_rate \
        --input-size 30 --horizon 7 --hidden-size 64 --epochs 40 --lr 0.001

    # YOLO：disaster-v2 真实标注集，默认用 models/pretrained/yolov8n.pt
    .venv/Scripts/python.exe scripts/training/train_crack_yolo.py \
        --data datasets/disaster-v2 --epochs 30 --imgsz 640 --batch 16 --workers 0 --device cpu

    # 训练任务面板同款（YOLO 1 epoch 冒烟，不覆盖线上 ONNX）
    .venv/Scripts/python.exe scripts/training/train_crack_yolo.py \
        --data datasets/disaster-v2 --epochs 1 --imgsz 160 --batch 32 --workers 0 --device cpu --no-plots

从 `scripts/training/` 运行也可，路径计算基于 `__file__`。

## 版本历史

- v1 → v2：二分类改回归，33 → 36 特征，样本量 5000 → 8000
- v2 → v3：概率输出改回归输出，训练样本生成对齐 comprehensive_v2

## 关联

- 模型加载：`app/models/comprehensive_model.py`、`app/models/xgboost_model.py`
- 模型回退路径：`ai-service/config.py` 兼容 `models/`（项目根），详见 `docs/DEVELOPER.md`
