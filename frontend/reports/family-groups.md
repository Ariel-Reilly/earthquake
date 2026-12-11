# 家族分组表（Phase 9 · 只出表，未改任何页面代码）

> 数据来源：`scripts/check-card-variety.mjs` 同口径导出（`dup` = 同构重复度原始计数，
> `refs` = 入口引用次数原始计数），排序值 = dup × refs。表内 25 页为**待改清单**；
> 其余 20 页的排除理由见 §4，可随时改判并挪回表内。

## 1. 筛选口径（25 页从 51 页里怎么来的）

51 个 `src/views/**/*.vue` − 已迁移 6 页（Devices / Warnings / ConfirmationWorkbench / SystemMonitor /
Emergency / HazardsList）− 非业务控制台 20 页 = **25 页**。

排除的 20 页（理由）：

| 类别 | 页面 | 理由 |
|---|---|---|
| 认证 / 错误 / 营销 | WelcomePage、RegisterPage、ForbiddenPage、ServerErrorPage | 无业务数据，不该有主角 |
| 个人 / 帮助 / 设置 | ProfilePage、AccountSecurityPage、HelpCenterPage、SettingsPage | 表单与设置项，主角会变成噪音 |
| 大屏 / 移动端 | CommandScreenPage、MobileCommandPage | 独立布局范式（大屏/移动），不套桌面视口锁定契约 |
| 后台配置 | AdminApplicationsPage、AuditLogPage、UserManagementPage、NoticeTemplatePage、NotificationChannelsPage | 低频配置类，价值在表单不在图形 |
| 数据平台配置 | RuleEnginePage、DataManagePage、DataSyncPage、DataSourcesPage、AiInsightPage | 规则/同步/数据源配置；AiInsightPage 当前 0 卡（空壳） |

## 2. 四族分组（25 页）

> 数据可得性：**有接口** = 页面已在调用 `request()` 型 API，主角指标可由现有字段派生；
> **需 fixture** = 只有 mock 或后端无时序接口；**无数据** = 纯静态/无数据源。

### 2.1 列表型（8 页）——主角 = 列表上方的趋势/分布带，列表仍是唯一材质卡

| 页面 | 路由 | dup | refs | 排序值 | M2 | 建议主角 | 数据可得性 | 当前降级形态 / 升级阈值（§13.8） |
|---|---|---:|---:|---:|---:|---|---|---|
| `ModelManagePage` | `/ai-models` | 6 | 0 | 0 | 8 | 近 7d 训练任务吞吐（折线 + 18% 面积） | 有接口（模型/训练任务）；时序需 fixture | **单值（7 台在线）+ 模型清单**｜升级：7d 训练记录 ≥12 批 → 吞吐折线 |
| `AiResultsPage` | `/dashboard/ai-results` | 1 | 1 | 1 | 4 | **空态**（AI 结果 0 条，待管线产出） | **有接口**（`getAiMonitorHazards`） | **空态「AI 分析结果 0 条」**｜升级：`ai_analysis_result` ≥40 条 → 风险分档分布；**不借用预警等级**（等级不是 AI 分数） |
| `FieldInspectionPage` | `/field-inspection` | 0 | 0 | 0 | 6 | 巡检完成率 7d 折线 | 有接口（`getInspection*`）；时序需 fixture | **单值 20% + 状态分类条（3 类）**｜升级：日桶 ≥12 → 7d 完成率折线 |
| `EventCenterPage` | `/events` | 0 | 0 | 0 | 2 | 24h 事件趋势（已有 stats 接口） | **有接口**（`getUnifiedEventStats`） | **单值「5 起，均为灾害事件」**｜升级：`kind` ≥3 且 24h 非零桶 ≥12 → 事件趋势 |
| `OtaManagePage` | `/devices/ota` | 0 | 0 | 0 | 1 | 升级批次进度条（按状态堆叠） | **有接口**（`getOta*`） | **单值进度 + 批次列表**｜升级：状态 ≥3 且批次 ≥20 → 状态堆叠条 |
| `DataCatalogPage` | `/data-catalog` | 4 | 0 | 0 | 6 | 资产覆盖率条（已编目 / 总量） | **有接口**（`getCatalogSummary`） | **覆盖率单值条**｜阈值：分母 = 0 → 空态（单值条不属密度图，不受 A/B/C 约束） |
| `PersonnelManagePage` | `/personnel` | 0 | 0 | 0 | 0 | **无主角**（降为 ResourceDispatch 的班组视图，不带指标带） | 有接口（`getPersonnel`） | **无主角**：班组视图，不设指标带（§13.7 已裁定） |
| `SatelliteComparePage` | `/dashboard/satellite-compare` | 0 | 1 | 0 | 7 | **无主角**：暂缓空态，只写「待接入影像源」 | 无数据（仅 `getHazards`，影像无源） | **无主角**：空态「待接入影像源」｜升级：影像源接入后再定 |

### 2.2 图表型（7 页）——页面本身已有图，主角 = 指定"哪一张说了算"

| 页面 | 路由 | dup | refs | 排序值 | M2 | 建议主角 | 数据可得性 | 当前降级形态 / 升级阈值（§13.8） |
|---|---|---:|---:|---:|---:|---|---|---|
| `AnalyticsPage` | `/dashboard/analytics` | 11 | 3 | **33** | 16 | 全站趋势大图（现在是 4 张平权图表） | **有接口**（`getAnalytics`） | **风险趋势线**（后端已按周期聚合）｜非零桶 <12 → 自动降阶梯；点位 <20 不上升到分布 |
| `ZoneDashboardPage` | `/zone/:kind?/:region?` | 4 | 0 | 0 | 8 | 区域风险热力条 | **需 fixture**（`getZoneRiskTrend/Summary` 仅 mock） | **空态（接口仅 mock）**｜升级：风险接口落地 + 区域 ≥20 → 分类条/分布 |
| `DisasterForecastPage` | `/disaster-forecast` | 0 | 0 | 0 | 0 | 72h 预报折线 | **有接口**（`getDisasterForecast`） | **72h 折线**（72 点 ≥12，无降级） |
| `DamageAssessmentPage` | `/damage-assessment` | 0 | 0 | 0 | 4 | 损害面积分档条 | **有接口**（`getDisasterAssessment`） | **分档条（≥3 档）**｜档位 <3 → 单值 + 文字 |
| `WeatherPage` | `/dashboard/weather` | 0 | 1 | 0 | 3 | **无主角**：当前预警摘要 + 第三方外链 | **无数据**（页面无 API，取 store/静态） | **无主角**：预警摘要 + 外链（无数据源不画图） |
| **地图（合并）** `RealTimeMapPage` + `DeviceMapPage` | `/dashboard/real-time-map`（`/device-map` 并入） | 0 | 2 | 0 | 0 | 地图即主角；tab「实时态势 / 设备分布」**只切图层不切布局** | **有接口**（`getDevices*`） | **地图标点**（逐点可读）｜**禁止**升级为密度热力（点位 <20） |

### 2.3 详情型（5 页）——主角 = 状态时间线，不是再来一张图

| 页面 | 路由 | dup | refs | 排序值 | M2 | 建议主角 | 数据可得性 | 当前降级形态 / 升级阈值（§13.8） |
|---|---|---:|---:|---:|---:|---|---|---|
| `TaskDetailPage` | `/dashboard/ai-tasks/:id` | 4 | 0 | 0 | 7 | 执行时间线（阶段 + 耗时） | **有接口**（`getTaskExecutionLog`） | **执行时间线**｜阶段 <3 → 单值 + 文字 |
| `WarningDetailPage` | `/dashboard/warnings/:id` | 2 | 0 | 0 | 7 | 处置时间线（状态流转） | **有接口**（`getWarningDetail*`） | **处置时间线（3–5 节点）**｜节点 <3 → 单值 + 文字 |
| `HazardDetailPage` | `/dashboard/hazards/:id` | 1 | 0 | 0 | 5 | 形变/位移曲线 | 有接口（`getHazard*`）；时序需 fixture | **当前值 + 阈值条 + 最近观测列表**｜升级：24h 非零小时 ≥12 → 形变曲线 |
| `DeviceDetailPage` | `/dashboard/devices/:id` | 0 | 0 | 0 | 2 | 24h 信号/电量细线 | 有接口（`getDeviceDetail`）；时序需 fixture | **单值 + 观测列表**｜升级：24h 非零 ≥12 → 阶梯曲线 |
| `ConfirmationSignPage` | `/confirmation-sign` | 0 | 0 | 0 | 2 | 签署进度条（步骤） | **有接口**（`getConfirmationQueue`） | **步骤条（流程结构）**；图区空态（`event_sign` = 0） |

### 2.4 工作台型（5 页）——主角 = 任务流/负载，不是数据图

| 页面 | 路由 | dup | refs | 排序值 | M2 | 建议主角 | 数据可得性 | 当前降级形态 / 升级阈值（§13.8） |
|---|---|---:|---:|---:|---:|---|---|---|
| `OverviewPage` | `/dashboard` | 2 | 6 | **12** | 15 | 全局态势（地图 + 24h 预警折线二选一） | **有接口** | **阶梯线**（24h 非零 2 桶）｜demo 数据 24 桶 × 4 级自动升级热力；形态由 `HeroChart` 运行时判定 |
| `WorkbenchPage` | `/dashboard/workbench` | 2 | 1 | 2 | 4 | 待办吞吐（近 7d 完成/积压） | **有接口**（`getTodoSummary`） | **单值 + 文字（4 条待办 / 高优 2）**｜升级：状态 ≥3 且 ≥20 条 → 状态分布条 |
| `ResourceDispatchPage` | `/dashboard/resource-dispatch` | 0 | 1 | 0 | 1 | 资源负载条（人/车/物资） | **有接口**（`getResources`） | **分类条（4 类）/ 列表优先**｜每类 ≥5 → 条形 |
| `RoutePlanningPage` | `/route-planning` | 0 | 0 | 0 | 3 | 路径耗时对比条 | **有接口**（`planRoutes`） | **文字对比（"比最短多 12 分钟"）**｜方案 ≥3 → 耗时条 |
| `AiTaskManagePage` | `/dashboard/ai-tasks` | 0 | 5 | 0 | 0 | 任务排队/吞吐条（当前 0 卡空壳） | **有接口**（`getTasks`） | **空态（0 卡，先补容器）**｜升级：任务状态 ≥3 类 → 排队条 |

## 3. 找不到主角的页（大概率该合并，不硬塞图）

| 页面 | 拍板结论（2026-12-11） | 边界与理由 |
|---|---|---|
| `SatelliteComparePage` | **暂缓**：保留入口，只做空态 +「待接入影像源」，不投入设计工时 | **不并入隐患详情**——卫星页问的是「同一区域两期影像的差异」，隐患详情问的是「这一个点的演化与处置记录」，**视角不同**（面 vs 点、对比 vs 时间线），并进去会让两边都变糊 |
| `DeviceMapPage` + `RealTimeMapPage` | **合并为单一入口「地图」**，内部 tab 切「实时态势 / 设备分布」 | tab **只切图层不切布局**：两个 tab 的固定栈高度必须一致（同一 `data-scroll=main`、同一 hero 区），底图 / 图例 / 缩放控件共用一套实例，禁止各建一份 |
| `PersonnelManagePage` | **降为 `ResourceDispatchPage` 的一个视图**，只保留班组列表 | 不带指标带、不设主角；两页不得各有一套 KPI（指标只在调度页出现一次，人员视图只做筛选与班组编排） |
| `WeatherPage` | **不设主角**：当前预警摘要 + 第三方外链 | **无数据源不画图**：页面没有气象 API，硬画 24h 折线等于自造数据 |
| `AiInsightPage` | 维持排除（0 卡空壳，不改） | 已在 §1 排除清单；若将来并入 `AiResultsPage` 另议 |

> 4 个详情页（Task / Warning / Hazard / Device）不合并页面，但共用一套详情骨架（字段 8 行上限 + 覆盖层）。

## 4. 批量顺序（每批 ≤5 页，拍板后按 23 项重排）

排序键：排序值 desc → refs desc → dup desc → M2 desc（改造收益）。

| 批次 | 页数 | 页面 | 主题 | 为什么先做 |
|---|---:|---|---|---|
| **B1** | 5 | **OverviewPage**、AnalyticsPage、AiResultsPage、WorkbenchPage、AiTaskManagePage | 门面页 + 高频入口（refs 6/3/1/1/5） | **Overview 提前为第一页**：15 个 M2、所有评委必看，且它是 HeroChart 的标杆页；其余 4 页按排序值后移：Analytics 33 → Workbench 2 → AiResults 1 → AiTaskManage 0（AiResults 置于 Workbench 前只因其主角已定为空态、落地成本最低） |
| **B2** | 5 | **地图（合并）**、ResourceDispatchPage（含人员班组视图）、WeatherPage（无主角）、DataCatalogPage、SatelliteComparePage（空态） | 合并 / 无主角 / 轻量 | 先把"合并、空态、降为视图"三种处置落地，后面不会重复返工；这几页的设计工时接近 0 |
| **B3** | 4 | ModelManagePage、FieldInspectionPage、EventCenterPage、OtaManagePage | 列表型批量 | 列表型是主力族，用这批把「趋势带 + 唯一材质卡」模板固化 |
| **B4** | 4 | ZoneDashboardPage、DisasterForecastPage、DamageAssessmentPage、RoutePlanningPage | 图表型批量 | 这批多为页内已有图，重点是**减法**（选出唯一主角、其余降级） |
| **B5** | 5 | WarningDetailPage、HazardDetailPage、DeviceDetailPage、ConfirmationSignPage、TaskDetailPage | 详情型批量 | 详情页共用骨架，最后统一模板、复用 DetailOverlay |

**合计 23 项 = 25 − 1（地图两页合一）− 1（人员页降为视图，不再单列批次）**，每批未超 5 页。

**排序值已按 2026-12-12 复跑刷新**（`check-card-variety.mjs --stdout`）：Analytics **33** / Overview **12** /
Workbench **2** / AiResults **1** / AiTaskManage **0**。Overview 由 18 降到 12 是 dup 3→2 ——
主角抽成 `HeroChart` 后同页重复卡面减少，不是改造收益变小。B1 顺序以产品口径为准：
**Overview 是门面页且 M2 最多，排第一**，其余按排序值后移。

> 2026-12-12 列口径变更：原「量级判定 / 否决」列改为「**当前降级形态 / 升级阈值**」。
> 形态不再在设计期一锤定音，而是由 `HeroChart` 按运行时数据量级选择（阈值常量表见
> `src/utils/heroForm.js`，单测 `src/__tests__/heroForm.spec.js`）。表内写的是
> **当前真库下的形态**与**升级到下一形态需要的数据条件**。

## 5. 拍板结论（2026-12-11，已定，不再待确认）

| # | 议题 | 结论 | 落地口径 |
|---|---|---|---|
| 1 | `SatelliteComparePage` | **暂缓**，保留入口 | 空态 +「待接入影像源」；**不并入** HazardDetail（视角不同：面/对比 vs 点/时间线）；不投设计工时 |
| 2 | `DeviceMapPage` / `RealTimeMapPage` | **合并为单一入口「地图」** | 内部 tab「实时态势 / 设备分布」；tab 只切图层不切布局；两 tab 固定栈等高；底图 / 图例 / 缩放共用 |
| 3 | `PersonnelManagePage` | **降为 ResourceDispatch 的视图** | 只保留班组列表；无指标带、无主角；KPI 只在调度页存在一套 |
| 4 | `WeatherPage` | **不设主角** | 当前预警摘要 + 第三方外链；**无数据源不画图** |

对应规范：`AMBIENT-GLASS.md` §13.7「无主角页的四种处置」——暂缓（空态）/ 合并入口（tab）/ 降为视图 / 换形态。
