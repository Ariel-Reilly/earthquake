# 换机复现：数据集、权重与训练

本文件说明如何在一台全新机器上 clone 本仓库后，直接运行平台、复现评测与重新训练。
所有命令默认在 `ai-service/` 目录下执行，Windows PowerShell 与 Linux/macOS 通用。

## 1. 仓库里已经带了什么

- **线上权重（直接可用，无需下载）**
  - `models/yolo_crack.onnx`：当前线上 YOLO v3.0.0，2 类（`crack`、`landslide`），平台默认加载它。
  - `models/state_risk_xgb.json` + `.meta.json`：未来 7 天位移风险状态模型（XGBoost）。
  - `models/lstm_displacement.pt` + `.norm.json`：位移趋势 LSTM。
  - `models/pretrained/yolov8n.pt`：YOLO 预训练基座。
- **最小数据集（可直接训练/评测）**
  - `datasets/disaster-v2/{images,labels}/{train,val,test}`：593 / 106 / 71 张。
  - `datasets/external/disaster-external-v1/`：692 张外部标注图 + 白家包 2,832 天日尺度时序 CSV。
  - `datasets/disaster-v3/split_manifest.json`：外部样本的固定 train/val/test 切分（481 / 109 / 102）。
  - `datasets/lstm-displacement/device_metric.csv`：LSTM 训练用的设备位移序列。
- **不入库的内容**
  - 原始下载源 `datasets/external/_src/`、完整外部数据包 `datasets/external/baijiabao/`、训练历史 `models/history/`、候选模型 `models/candidates/`、派生的 `datasets/disaster-v3/{images,labels}`。派生数据可一键重建。

## 2. 环境安装

```powershell
cd ai-service
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
# 先装与 CUDA 12.1 匹配的 GPU 版 torch/torchvision
.\.venv\Scripts\python.exe -m pip install torch==2.5.1 torchvision==0.20.1 --index-url https://download.pytorch.org/whl/cu121
# 再装其余依赖（其中 torch==2.5.1 已被满足，不会替换为 CPU 版）
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
# 验证 GPU 可用（应输出 True）
.\.venv\Scripts\python.exe -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu')"
```

没有 NVIDIA GPU 时去掉 `--index-url` 安装 CPU 版即可，训练命令把 `--device auto` 保留会自动回退。

## 3. 重建 disaster-v3 并训练

```powershell
# 由已入库的 disaster-v2 + 外部测试集重建 v3（数量与 split_manifest 不一致会直接报错）
.\.venv\Scripts\python.exe scripts\dataset\build_disaster_v3.py

# 训练 YOLO（30 epoch，RTX 4070 Laptop 约 7 分钟；会写到 runs/detect/v3-ext-n30）
.\.venv\Scripts\python.exe scripts\training\train_crack_yolo.py `
  --data datasets\disaster-v3 `
  --epochs 30 --imgsz 640 --batch 16 --device 0 --name v3-ext-n30

# 训练未来状态 XGBoost（只依赖已入库 CSV，几秒完成）
.\.venv\Scripts\python.exe scripts\training\train_state_risk_xgb.py `
  --csv datasets\external\disaster-external-v1\timeseries\baijiabao_daily.csv `
  --cutoff 2023-06-14 --output models\state_risk_xgb.json

# 外部留出集评测（YOLO + 时序）
.\.venv\Scripts\python.exe scripts\evaluation\evaluate_external.py `
  --yolo-model models\yolo_crack.onnx `
  --split-manifest datasets\disaster-v3\split_manifest.json `
  --out-dir ..\output\external-eval
```

训练后若要上线新 YOLO 权重：导出 ONNX 并复制覆盖 `models/yolo_crack.onnx`，同时更新 `models/yolo_crack.meta.json` 的版本/指标字段；建议先在 `output/external-eval/` 对比留出集指标再晋升。

## 4. 平台启动

```powershell
# 仓库根目录；需要先启动 Docker Desktop
.\start-dev.ps1 -Infra -Up
.\start-dev.ps1 -All -Wait
```

- 前端：http://localhost:5173/
- 后端：http://localhost:8080/api
- AI：http://localhost:8001/docs

## 5. 数据许可与使用限制

DeepCrack 与滑坡照片源仓库未声明统一许可证，仅用于本项目非商业竞赛/教学；白家包数据为 CC BY 4.0（需保留引用，见 `datasets/external/disaster-external-v1/DATASET_CARD.md`）。对外分发或商用前请重新核实许可。