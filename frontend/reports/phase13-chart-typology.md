# Phase 13 · 按真实量级重定主角选型

日期：2026-12-11　范围：只写规范与重判表，不改 B1 页面（Devices 阶梯线除外，见 §5）

## 一句话结论

之前的「建议主角」是按**页面结构**推的，没按**数据量级**验。用真库复核后：
25 页里只有 **9 页主角原样成立**，**3 页部分成立（改形态）**，**11 页否决**，2 页不适用。
否决的不是页面，是图形——B1 仍 5 页，Analyics 原样、Overview 改阶梯、AiResults 改分类条、
Workbench 降单值、AiTaskManage 先补容器。

## 1. 真库量级（实测）

采集：PostgreSQL 18 `disasterguard_verify`，`count(*)` / `count(distinct …)`，2026-12-11 23:50。

| 表 | 量级 | 分类分布 |
|---|---|---|
| `hazard_point` | 5 | 类型 5 类各 1；风险 高 2 / 中 2 / 低 1 |
| `monitoring_device` | 8 | 8 类各 1；在线 **0** / 离线 8 |
| `warning_event` | 10 | 橙 5 / 红 4 / 黄 1；待确认 2 / 已解除 8；24h 内 2 条 |
| `user_todo` | 4 | 状态 **仅 `PENDING` 1 类**；优先级 HIGH 2 / MEDIUM 2 |
| `ai_analysis_result` | 0 | — |
| `risk_score_log` | 5 | — |
| `device_metric` | 13 | 24h 非零小时桶 **0**；覆盖设备 7 |
| `inspection_task` | 5 | 待处理 2 / 执行中 2 / 已完成 1（完成率 20%） |
| `ota_task` | 2 | COMPLETED / IN_PROGRESS（2 类） |
| `resource` | 6 | 救援队 3 / 车辆 1 / 物资 1 / 安置点 1（4 类） |
| `unified_event` | 5 | 全 `HAZARD`（1 类） |
| `event_sign` | 0 | — |
| `ai_model` | 7 | 全 `ONLINE`（1 类）；`retrain_record` = 0 |
| `region` | 15 | 市 1 / 区 11 / 镇 3 |

原始输出：`/tmp/dg-metrics*.txt`（会话内临时文件，未入库；SQL 见上表口径）。

## 2. 规则（已写入 `AMBIENT-GLASS.md` §13.8）

| # | 判据 | 不满足禁止 | 替代 |
|---|---|---|---|
| A | 地理点位 ≥ 20 | 热力图 / 点位分布图 / 聚类气泡 | 时间趋势，或「分类 × 计数」条形 |
| B | 分类数 ≥ 3 | 占比图 / 桑基图 / 堆叠占比 | 单值 + 文字，或分类条形 |
| C | 小时级**非零**样本 ≥ 12 | 平滑折线（含面积） | 阶梯线，或按小时取峰值后再画 |

口径：点位指有坐标的业务对象；分类数用 `count(distinct)`；小时样本只数有观测的桶。
三条可叠加否决，叠加时退到「单值 + 文字」。

## 3. 25 页逐条重判（结论汇总）

逐条明细已写进 `reports/family-groups.md` 四张表的「量级判定」列（每行一句判定 + 替代）。

| 族 | 页数 | 成立 | 部分成立（改形态） | 否决 | 不适用 |
|---|---:|---:|---:|---:|---:|
| 列表型 | 8 | 1（DataCatalog） | 1（AiResults → 分类条） | 5（ModelManage / FieldInspection / EventCenter / Ota / —） | 2（Personnel / Satellite） |
| 图表型 | 6 | 4（Analytics / DisasterForecast / DamageAssessment / 地图） | 0 | 1（ZoneDashboard：点位 15<20 且无源） | 1（Weather） |
| 详情型 | 5 | 3（TaskDetail 条件 / WarningDetail / ConfirmationSign 步骤条） | 0 | 2（HazardDetail / DeviceDetail：24h 无观测） | 0 |
| 工作台型 | 5 | 1（ResourceDispatch，降级为列表+单值） | 1（Overview → 阶梯） | 3（Workbench / RoutePlanning / AiTaskManage） | 0 |
| **合计** | **25** | **9** | **3** | **11** | **2** |

> 注：列表型「否决 5」中含 DataCatalog 之外的 5 页；`SatelliteCompare` / `Weather` / `Personnel` 已按 §13.7 裁定无主角，不重复计否决。

**最需要立刻记住的三条**：

1. `user_todo` 状态只有 1 类 → **Workbench 的「待办状态结构条」一定画不出来**，硬画就是一条 100%。
2. `retrain_record` = 0 → **ModelManage 的「7d 训练吞吐」没有数据源**，不是时序稀疏而是完全空白。
3. `device_metric` 24h 非零桶 = 0 → **任何"24h 曲线"都只能是阶梯或空态**，包括 HazardDetail / DeviceDetail。

## 4. B1 五页裁决（数据源表已补两列）

见 `reports/b1-data-sources.md` §1：新增「是否受量级规则否决」「否决后的替代」两列。

| 页 | 原主角 | 裁决 | B1 执行口径 |
|---|---|---|---|
| Analytics | 全站风险趋势大图 | **成立** | 后端已聚合；点数 <12 时降阶梯 |
| Overview | 24h 新增预警趋势 | **部分成立（C）** | 改**阶梯线**（24h 非零桶 = 2） |
| AiResults | 0–100 分档堆叠 | **部分成立（A）** | 改**风险等级分类条**（3 类） |
| Workbench | 待办状态结构条 | **否决（B）** | 单值 + 文字（4 条 / 2 高优） |
| AiTaskManage | 任务吞吐条 | **否决（无数据 + 0 卡）** | 先补列表容器，主角待定 |

**B1 页数：仍 5。** 否决只改图形形态，不减页面；排序值不变（33 / 18 来自 Analytics / Overview）。

## 5. 已落地：Devices 在线率改阶梯线 + 小时峰值

本轮唯一改代码的主角（因为它是已上线页面，0–8 抖动会被读成故障）：

- 新增 `src/utils/stepTrend.js`：`hourlyPeak()`（同小时取峰值）、`toStepPolyline()` / `toStepArea()`（step-after 几何）、`hasObservation()`（全 0 的两种含义）。
- `DevicesPage` 主角改用阶梯线；`dashboardApi.getDeviceOnlineTrend` 返回 `{ source, points }`，`source=snapshot` 且全 0 时显示「24h 无在线率上报」空态，不再画 0 线。
- 单测 `src/__tests__/stepTrend.spec.js` 10 条（峰值合并 / 阶梯几何 / 全 0 判定）。

真库当前：8 台设备全离线、24h 无指标上报 → 页面显示空态（这是正确结果，不是故障）。

## 6. Overview 核对结论（补主线欠项）

**结论：未改干净，需重做；B1 仍 5 页，不存在重复计工。**

证据（`reports/b1-precheck.md`）：

| 证据 | 内容 |
|---|---|
| 四条判据 | `data-tier` / `.stat-strip` / `.hero-chart` / `data-scroll=main` —— 改造前**四条全 0** |
| 卡扫描 | 15 个卡实例、M2 = 15，全部 `legacy:` 兜底，无设计意图标记 |
| 历史 | 最后触及是 `e126430`（Phase 0–3 归档），不在 Phase 4/5 的 5 个批次提交里 |
| Phase5 记录 | 只有「3 处字面阴影改 token」的卫生级改动，材质数量与槽位未动 |
| 现状 | 已补布局 + 主角（`data-tier=1` / `.stat-strip=1` / `.hero-chart=1` / `scroll=main=1`），但 **M2 仍 15（1 标记 + 14 兜底）**，减法未做 |

所以它是「未改干净」，不是「已改造」：布局壳换了，材质/信息层级还没按 §12.4 走减法。
