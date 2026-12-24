# AI 模型文件目录

> **⚠ 权重使用范围（2026-11-06 项目决策：本项目不商用）**
> `yolo_crack.onnx` 由 `datasets/disaster-v2` 训练，其中滑坡影像来自
> CAS Landslide Dataset（**CC-BY-NC-4.0，禁止商业使用**）。该权重仅限教学 / 竞赛演示 /
> 项目内部测试使用，**不得随商业交付分发**。商用前必须换源重训，详见
> `datasets/disaster-v2/DATASET_CARD.md` §6.5 与 `DEPLOYMENT.md`「6. 当前阶段使用边界」。

将训练好的模型文件放入此目录，ai-service 启动时自动加载：

| 文件 | 模型类型 | 训练脚本 | 推理依赖 |
|------|----------|----------|----------|
| `yolo_crack.onnx` | 图像目标检测（crack / landslide） | `scripts/training/train_crack_yolo.py` | `onnxruntime`、`opencv-python` |
| `lstm_displacement.pt` | 时序预测（位移趋势） | `scripts/training/train_lstm_displacement.py` | `torch` |
| `state_risk_xgb.json` | 未来 7 日高风险状态（≥5 mm 事件） | `scripts/training/train_state_risk_xgb.py` | `xgboost` |
| `isolation_forest.joblib` | 异常检测 | `scripts/training/train_isolation_forest.py` | `scikit-learn`、`joblib` |
| `xgboost_fusion.json` | 综合研判（风险评分） | `app/training/train_xgboost.py`（训练任务）/ `scripts/training/train_fusion_v3.py` | `xgboost` |
| `pretrained/yolov8n.pt` | YOLO 预训练微调起点（COCO 权重，非业务模型） | `train_crack_yolo.py --model` | `ultralytics` |

模型缺失时，ai-service 自动降级为启发式/mock 实现，不阻塞后端主流程。

### `xgboost_fusion.json` 的输出口径

该文件可能由不同目标函数的脚本产出，推理端**按模型自身的 `objective` 解释输出**
（见 `app/models/model_contract.py`）：

- `reg:squarederror` → 原生即 [0, 100] 风险分（`model_id=xgboost-fusion-v3`）
- `binary:logistic` → 原生是 P(发生) ∈ [0, 1]，推理端 ×100 后分档（`model_id=xgboost-fusion-binary`）

未知 objective 会直接降级为加权融合并打日志，而不是把概率当分数静默使用。

---

## ✓ 关于当前仓库里的 `yolo_crack.onnx`（2026-11-06 重建为 clean 版）

现在的 `yolo_crack.onnx` 是**用 `datasets/disaster-v2`（clean 重建版）真实训练出来的 2 类检测模型**，
输出维度 `[1, 6, 8400]`（4 个 bbox + 2 类），类别 `["crack", "landslide"]`。
onnxruntime 加载后 `is_business_model=True`，对真实裂缝图输出 crack P/R 在 0.6–0.9 量级，
对无人机滑坡图输出 landslide 在 0.6 量级——不再是空结果。

> 相对上一版（inpaint 重建）：只改了旋转裁切的填充策略——由 TELEA inpaint 改为"裁到最大内接矩形、
> 不生成任何像素"，消除了人造涂抹纹理伪影；统计数字因此略有上升（见 `datasets/disaster-v2/DATASET_CARD.md` §5）。

| 项目 | 值 |
|---|---|
| 骨干/规模 | YOLOv8n（3.13 M 参数，8.6 GFLOPs） |
| 训练数据 | `datasets/disaster-v2`（770 图 / 2632 实例 / 2 类，clean 重建） |
| 训练配置 | imgsz 640、batch 16、30 epoch、CPU（本机 torch 为 CPU 版） |
| 训练耗时 | 约 50 分钟（CPU，i9-13980HX） |
| 权重来源 | `runs/detect/runs/detect/v2-clean-n30/weights/best.pt`（epoch 29 最佳） |

**实测指标（不要外推）**：

| 评估集 | 类别 | P | R | mAP50 | mAP50-95 |
|---|---|---|---|---|---|
| val（106 图 / 272 实例） | all | 0.642 | 0.519 | **0.564** | 0.240 |
| test（71 图 / 206 实例） | all | 0.432 | 0.359 | **0.327** | 0.144 |

**各类别 mAP50-95**（val / test）：crack **0.261 / 0.153**、landslide **0.218 / 0.134**。
滑坡类因为 CAS 标注是"语义区域外接框"，且 test 仅 31 张滑坡图，单图波动就会拉动整类指标，
故 test 比 val 低约 0.2；**对外报数应以 test 为准**，val 只能说明训练收敛情况。

> 同架构、同 30 epoch、同测试集（71 图 / 206 实例）下，用旧 disaster-v1 数据训练的对照组
> `v1-n30` 仅拿到 test mAP50=0.150 / mAP50-95=0.076。v2-clean 的提升（+117% / +88%）
> 可归因于数据升级（512×512 原始分辨率 + 内接矩形去伪影），而非架构或超参变化。
> 详见 `datasets/disaster-v2/DATASET_CARD.md` §8。

现在的加载判定逻辑（`app/models/yolo_model.py`）仍然按输出维度把关：

- 类别数 == `len(CLASSES)`（当前 2 类）→ 业务模型，正常使用
- 类别数 == 80 → COCO 占位，日志告警，`routers/detection.py` 返回 `disaster_type=none`
- 其它类别数 → 判为不兼容并告警，避免类别名错位导致误报灾种

历史占位文件已归档到 `models/history/yolo_crack.coco80.onnx`（COCO 80 类，对裂缝图 0 框），保留仅供追溯。

---

## 训练

数据：`datasets/disaster-v2`（770 图 / 2632 实例 / 2 类，clean 重建，来源与限制见该目录的 `DATASET_CARD.md`）。

```bash
cd ai-service
pip install ultralytics

# 训练 + 导出 ONNX（直接覆盖 models/yolo_crack.onnx）
python scripts/training/train_crack_yolo.py \
    --data ./datasets/disaster-v2 \
    --epochs 30 --imgsz 640 --export-onnx
```

产物：`runs/detect/runs/detect/<name>/weights/best.pt` + `models/yolo_crack.onnx` + 同名 `.meta.json`。

训练中断后可以续训，不必从头再来（权重里存了优化器状态与轮次）：

```bash
python -c "from ultralytics import YOLO; YOLO('runs/detect/runs/detect/v2-clean-n30/weights/last.pt').train(resume=True)"
```

> 本机 `torch` 是 CPU 版（`.venv` 与 `E:\anaconda3` 均为 `+cpu`），有 RTX 4070 也用不上。
> 想提速需装 CUDA 版 torch（约 2.5 GB），否则 30 epoch 就是 50 分钟量级。

**要继续提精度，按性价比排序**：① 再补 CAS 的 Lombok / 九寨沟 / Tiburon 子集（数据量翻倍）→
② 换 YOLOv8s（mAP 通常 +3~5 个点，CPU 训练时间翻倍）→ ③ 加到 100 epoch 并开 mosaic 收尾退火。

其余模型的训练（**LSTM 与 XGBoost 已有本机真实数据链路，见下**）：

```bash
# LSTM：真实位移速率时序（1215 条，来自 PostgreSQL device_metric 导出）
.venv/Scripts/python.exe scripts/dataset/export_lstm_dataset.py            # 重新从数据库导出 CSV
.venv/Scripts/python.exe scripts/training/train_lstm_displacement.py \
    --data datasets/lstm-displacement/device_metric.csv --metric displacement_rate \
    --input-size 30 --horizon 7 --hidden-size 64 --epochs 40 --lr 0.001
# 产物：models/lstm_displacement.pt + .norm.json + .meta.json（推理端动态读 norm.json）
# 实测：train=1003 / val=176 / 40 epoch 约 41.5s（CPU），val_mae≈0.29

# XGBoost 综合研判：真实带特征反馈优先，不足 50 条才需 --allow-synthetic（meta 标注合成比例）
.venv/Scripts/python.exe app/training/train_xgboost.py --samples 1500          # 默认禁止合成
.venv/Scripts/python.exe app/training/train_xgboost.py --samples 1500 --allow-synthetic

# 旧脚本（仍为合成样本，仅作历史/对照）
pip install scikit-learn joblib
python scripts/training/train_isolation_forest.py --data ./any.csv
python scripts/training/train_fusion_v3.py --data ./any.csv
```

YOLO 训练脚本默认已改为读取 `models/pretrained/yolov8n.pt` 并输出到绝对路径
`ai-service/runs/detect/<name>/`；`--export-onnx` 覆盖 `models/yolo_crack.onnx` 前会自动把旧 ONNX 与 meta
备份到 `models/history/yolo_crack.backup.<stamp>.onnx`。本机训练任务面板（`/api/ai/models/training-jobs`）
已支持 XGBoost / LSTM / YOLO 三个模型族的真实建单、启停、日志与参数校验。

---

## 验证

ai-service 实际监听 **8001** 端口（不是 8081）：

```bash
curl http://localhost:8001/api/ai/detect/status
curl http://localhost:8001/api/ai/forecast/status
curl http://localhost:8001/api/ai/anomaly/status
curl http://localhost:8001/api/ai/fusion/status
```

`model_loaded: true` 表示真实推理就绪，`false` 表示降级为启发式。
对检测模型还要额外看 `num_classes` 与 `is_business_model`：
`num_classes=80` 意味着仍是 COCO 占位，不能当作灾害识别能力。

---

## 2026-12-24 外部验证与 YOLO v3 更新

- **YOLO**：线上 `yolo_crack.onnx` 已更新为 v3.0.0（`runs/detect/v3-ext-n30/weights/best.pt` 导出），训练数据 `datasets/disaster-v3` = `disaster-v2` + 外部 DeepCrack/滑坡照片 train 划分；外部 102 张 test 严格留出。
  - 外部留出集：DeepCrack F1 0.7451→**0.8765**；滑坡照片 F1 0.0000→**0.8000**（conf 0.35, IoU 0.5）。
  - `disaster-v2` test：mAP50 **0.327→0.3574**，mAP50-95 **0.144→0.1717**。
  - 旧权重备份：`models/history/before-external-20261224/yolo_crack.onnx`。
- **未来状态模型**：新增 `state_risk_xgb.json`（白家包 2017–2024 真实监测），严格时间外推 586 窗口/45 事件：ROC-AUC **0.9611**、PR-AUC **0.7097**、F1 **0.5957**（ZD1 0.7857 / ZD2 0.7097 / ZD3 0.3429）。接口 `POST /api/ai/state-forecast`。
- **LSTM**：白家包迁移评测显示事件判定 F1 低（0~0.22），因此不替换原 `lstm_displacement.pt`，仍只用于 7 日连续曲线；候选重训权重保留在 `models/candidates/lstm_v2/` 未晋升。
- **GPU**：`.venv` 的 torch 已换为 2.5.1+cu121，RTX 4070 Laptop 可用；详细报告 `../output/external-eval/EXTERNAL_EVAL_REPORT.md`。
