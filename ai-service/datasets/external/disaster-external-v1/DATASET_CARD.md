# disaster-external-v1 — 御灾智巡外部验证测试集

> 生成日期：2026-12-24（UTC）
> 用途：**只做独立外部验证/候选模型训练，不混入原有 `disaster-v2` 的 test 口径**。所有来源、转换方式和许可限制在此如实记录，避免把外部数据包装成“实采数据”。

## 1. 组成总览

| 子任务 | 子集 | 数量 | 标注形式 | 本仓库内归一化形式 |
|---|---|---:|---|---|
| 图像目标检测 | DeepCrack | 537 张图 / 537 框 | 像素级二值裂缝掩码 | 掩码非零区域外接矩形 → YOLO 框（class 0 = crack） |
| 图像目标检测 | Landslide Mask R-CNN | 155 张图 / 158 框 | VIA 多边形标注 | 多边形外接矩形 → YOLO 框（class 1 = landslide） |
| 时序位移预测 | 三峡白家包滑坡 | 2,832 天（2017-04-01 ~ 2024-12-31） | 日尺度监测表 | 统一 CSV：`baijiabao_daily.csv` |

- 图像：`images/crack/`、`images/landslide/`；标签：`labels/crack/`、`labels/landslide/`（YOLO txt，每行 `class xc yc w h`）。
- 时序：`timeseries/baijiabao_daily.csv`（原表字段重命名，未改数值）。
- 完整逐图清单：`manifest.json`（含原文件名 `orig`，可追溯来源）。
- 分组训练/验证/测试切分：`../disaster-v3/split_manifest.json`（外部 692 张图按来源分组 70%/15%/15% = 481/109/102，测试 102 张不参与训练）。

## 2. 来源、许可与引用

### 2.1 DeepCrack（裂缝）
- 来源：<https://github.com/yhlleo/DeepCrack>（Computer Vision and Remote Sensing Lab, Wuhan University）
- 内容：537 张裂缝图像（300 train / 237 test）+ 对应像素级标注。
- 仓库/论文引用：Liu, Yahui; Yao, Jian; Lu, Xiaohu; Xie, Renping; Li, Li. *DeepCrack: A Deep Hierarchical Feature Learning Architecture for Crack Segmentation*. Neurocomputing, 338 (2019) 139–153. DOI: 10.1016/j.neucom.2019.01.036
- 许可：公开 GitHub 仓库未标注统一开源许可证；README 明确要求引用论文。**本项目仅用于非商业教学/竞赛/内部评测，不随商业交付分发。**
- 转换：掩码缩放到原图尺寸，取 `>127` 像素外接矩形并外扩 1px；不生成任何像素。

### 2.2 Landslide Mask R-CNN（滑坡照片）
- 来源：<https://github.com/tanishakumbhakar/Landslide_detection_using_Mask_RCNN>
- 内容：公开滑坡照片 155 张有 VIA 多边形标注（158 个滑坡区域），用于真实场景照片的滑坡检测评测。
- 许可：公开 GitHub 仓库未标注统一开源许可证；README 说明图片来自公开来源并用于研究。**本项目仅用于非商业教学/竞赛/内部评测，不随商业交付分发。**
- 转换：VIA `via_region_data.json` 多边形 `all_points_x/y` 取外接矩形，clip 到图像范围；每区域一个框。

### 2.3 白家包滑坡监测数据（三峡库区，2017–2024）
- 来源：ScienceDB 数据集《Monitoring data of the Baijiabao landslide in the Three Gorges Reservoir area (2017–2024) and data and code for reproducing the dual-timescale graded early-warning method》
- DOI：<https://doi.org/10.57760/sciencedb.014lj>
- 许可：数据 **CC BY 4.0**；代码 MIT（原包 `LICENSE.md`）。
- 原始观测：国家冰川冻土沙漠科学数据中心白家包滑坡观测数据集（DOI `10.12072/ncdc.sanxia.db6815.2025`，CC BY 4.0）。
- 本测试集使用字段：`ts`、`rain_mm`、`level_m`、`ZD1/ZD2/ZD3` 累计位移（mm）；`LF1-LF4` 裂缝相对位移保留为原始空值，不插值。
- 转换：仅把原 `baijiabao_merged_daily.csv` 重命名列名并合并为单 CSV，未改动数值；训练/评测脚本自行按相邻有效日差分为日位移速率（mm/day）。
- 数据质量：原包声明 2,832 天库水位/降雨无缺口；GNSS 位移起于 2017-10-12，ZD1 2,514 / ZD2 2,550 / ZD3 2,238 条有效记录；缺口保持空值，不插值。

## 3. 已知限制（如实披露）

1. 这三个来源**不是实地采集数据**：DeepCrack 是混凝土/路面裂缝，滑坡仓库是地面照片，白家包是三峡库区真实监测站点；域迁移与实际项目现场的 A+C 硬件传感器类型、拍摄距离、光照均不同。
2. 滑坡照片只有 155 张且来自公开网络，无法代表所有滑坡场景；其标注是多边形，不是标准检测框，转框会引入背景冗余。
3. 白家包 GNSS 位移为累计位移，评测时差分为日速率；由于原 LSTM 训练目标是 `displacement_rate`，因此用日速率迁移评测，不能把该结果当作白家包累计位移的直接预测精度。
4. 本数据集不自动进入线上训练；是否使用由训练脚本显式选择。原始来源的许可限制按各自条目执行，不因本仓库整理而改变。