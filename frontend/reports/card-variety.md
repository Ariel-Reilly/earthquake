# 全站卡面普查报告 v2（Phase 2 · card-variety）

> 生成：`scripts/check-card-variety.mjs --stdout`（只读扫描，不改任何 .vue）；口径见 `AMBIENT-GLASS.md` v5.2 §8 / §12.1。
> 扫描页面 51 个（`src/views/**/*.vue`）；卡片实例 149 个。

## 0. 口径与可复现说明

- 页面 = `src/views/**/*.vue`；卡实例 = 模板中 `class` 命中材质类集合的元素（嵌套卡分别计数）。
- **M2 实例数 = 卡实例数**（当前全站尚未迁移，白卡按 M2 计；Phase 3 后由 `.is-bare/.is-group` 修正）。
- 槽位占位：`H`=Hero、`L`=列表、`B`=指标带、`T`=Toolbar，`·`=未识别。
- **重复度** = 该页卡片中，与全站其它页共享同一结构指纹的卡片数（原始计数）。
- **入口引用次数** = 其他页面 `router.push` / `<router-link>` / 路由 `redirect` / 菜单数据对该页路径的引用数（排除自引用）。
- **路由归一（v2）**：从 router 配置按嵌套父级拼完整 path，禁止相对子串；带参路由取 path 模板原文并标注参数（如 `/zone/:kind?/:region?`），不展开。
- **排序值 = 重复度 × 入口引用次数**；两项原始计数均列在 Top 20 表中，可复算，禁止主观排序。
- 旧圆角令牌引用数 = `--radius-lg` / `--r-lg` / `--radius-2xl` / `--r-2xl` 在 `src/` 的 `var()` 或独立 token 引用（tokens 定义除外）。

## 1. 每页卡面概况

| 页面 | 路由 | M2 实例 | 槽位 | Hero 载体类型 | 卡型分布（H/D/L/N/Tb/?） |
|---|---|---:|---|---|---|
| `AnalyticsPage.vue` | `/dashboard/analytics` | 16 | H·B· | 地图型 | 4/8/0/0/0/4 |
| `OverviewPage.vue` | `/dashboard` | 15 | H·BT | 地图型 | 6/2/0/0/0/7 |
| `ModelManagePage.vue` | `/ai-models` | 8 | H·BT | 宽幅列表卡（列表型） | 0/4/0/0/0/4 |
| `ZoneDashboardPage.vue` | `/zone/:kind?/:region?` | 8 | H·BT | 图表型 | 1/1/0/0/1/5 |
| `SatelliteComparePage.vue` | `/dashboard/satellite-compare` | 7 | H··· | 宽幅列表卡（列表型） | 0/0/0/3/0/4 |
| `DevicesPage.vue` | `/dashboard/devices` | 7 | H·B· | 宽幅列表卡（列表型） | 0/4/0/0/0/3 |
| `TaskDetailPage.vue` | `/dashboard/ai-tasks/:id` | 7 | H··T | 图表型 | 2/0/0/0/0/5 |
| `WarningDetailPage.vue` | `/dashboard/warnings/:id` | 7 | H··T | 宽幅列表卡（列表型） | 0/0/0/0/0/7 |
| `DataCatalogPage.vue` | `/data-catalog` | 6 | ··BT | — | 0/4/0/0/2/0 |
| `FieldInspectionPage.vue` | `/field-inspection` | 6 | HLBT | 宽幅列表卡（列表型） | 0/0/1/0/0/5 |
| `HazardDetailPage.vue` | `/dashboard/hazards/:id` | 5 | H··· | 宽幅列表卡（列表型） | 0/0/0/0/0/5 |
| `HazardsListPage.vue` | `/dashboard/hazards` | 5 | HL·T | 宽幅列表卡（列表型） | 0/0/1/0/0/4 |
| `SettingsPage.vue` | `/settings` | 5 | ···T | — | 0/0/0/0/0/5 |
| `AiResultsPage.vue` | `/dashboard/ai-results` | 4 | H·BT | 宽幅列表卡（列表型） | 0/4/0/0/0/0 |
| `DamageAssessmentPage.vue` | `/damage-assessment` | 4 | H··T | 宽幅列表卡（列表型） | 0/0/0/0/0/4 |
| `DataSourcesPage.vue` | `/dashboard/data-sources` | 4 | ··BT | — | 0/4/0/0/0/0 |
| `MobileCommandPage.vue` | `/mobile` | 4 | ··B· | — | 0/4/0/0/0/0 |
| `SystemMonitorPage.vue` | `/dashboard/system-monitor` | 4 | H·BT | 宽幅列表卡（列表型） | 0/4/0/0/0/0 |
| `WorkbenchPage.vue` | `/dashboard/workbench` | 4 | H··T | 宽幅列表卡（列表型） | 0/0/0/0/0/4 |
| `WarningsPage.vue` | `/dashboard/warnings` | 4 | H·BT | 宽幅列表卡（列表型） | 0/1/0/0/0/3 |
| `ConfirmationWorkbenchPage.vue` | `/dashboard/confirmation-workbench` | 3 | HL·T | 宽幅列表卡（列表型） | 0/0/1/0/0/2 |
| `WeatherPage.vue` | `/dashboard/weather` | 3 | H··· | 地图型 | 1/0/0/0/0/2 |
| `RoutePlanningPage.vue` | `/route-planning` | 3 | H··· | 地图型 | 1/0/0/0/0/2 |
| `DeviceDetailPage.vue` | `/dashboard/devices/:id` | 2 | H··· | 宽幅列表卡（列表型） | 0/0/0/0/0/2 |
| `ConfirmationSignPage.vue` | `/confirmation-sign` | 2 | HL·T | 宽幅列表卡（列表型） | 0/0/1/0/0/1 |
| `EventCenterPage.vue` | `/events` | 2 | H·BT | 宽幅列表卡（列表型） | 0/2/0/0/0/0 |
| `EmergencyPage.vue` | `/dashboard/emergency` | 2 | H·B· | 宽幅列表卡（列表型） | 0/0/0/0/0/2 |
| `OtaManagePage.vue` | `/devices/ota` | 1 | H··· | 宽幅列表卡（列表型） | 0/1/0/0/0/0 |
| `WelcomePage.vue` | `/` | 1 | H··· | 宽幅列表卡（列表型） | 0/0/0/0/0/1 |
| `AdminApplicationsPage.vue` | `/admin/applications` | 0 | ···T | — | 0/0/0/0/0/0 |
| `AiInsightPage.vue` | `/dashboard/ai-insight` | 0 | ···T | 列表型 | 0/0/0/0/0/0 |
| `AiTaskManagePage.vue` | `/dashboard/ai-tasks` | 0 | ···T | — | 0/0/0/0/0/0 |
| `DisasterForecastPage.vue` | `/disaster-forecast` | 0 | ···· | 图表型 | 0/0/0/0/0/0 |
| `RuleEnginePage.vue` | `/rule-engine` | 0 | ···T | — | 0/0/0/0/0/0 |
| `DataManagePage.vue` | `/dashboard/data-manage` | 0 | ···T | — | 0/0/0/0/0/0 |
| `DataSyncPage.vue` | `/dashboard/data-sync` | 0 | ···T | — | 0/0/0/0/0/0 |
| `ForbiddenPage.vue` | `/error/403` | 0 | ···· | — | 0/0/0/0/0/0 |
| `DeviceMapPage.vue` | `/device-map` | 0 | ···· | 地图型 | 0/0/0/0/0/0 |
| `RealTimeMapPage.vue` | `/dashboard/real-time-map` | 0 | ···T | 地图型 | 0/0/0/0/0/0 |
| `RegisterPage.vue` | `/register` | 0 | ···· | — | 0/0/0/0/0/0 |
| `CommandScreenPage.vue` | `/screen` | 0 | ···T | 地图型 | 0/0/0/0/0/0 |
| `ServerErrorPage.vue` | `/error/500` | 0 | ···· | — | 0/0/0/0/0/0 |
| `AccountSecurityPage.vue` | `/account-security` | 0 | ···T | 列表型 | 0/0/0/0/0/0 |
| `ProfilePage.vue` | `/profile` | 0 | ···· | 列表型 | 0/0/0/0/0/0 |
| `AuditLogPage.vue` | `/dashboard/audit-log` | 0 | ···· | — | 0/0/0/0/0/0 |
| `HelpCenterPage.vue` | `/help` | 0 | ···· | 列表型 | 0/0/0/0/0/0 |
| `NoticeTemplatePage.vue` | `/notice-templates` | 0 | ···T | — | 0/0/0/0/0/0 |
| `NotificationChannelsPage.vue` | `/notification-channels` | 0 | ···T | — | 0/0/0/0/0/0 |
| `PersonnelManagePage.vue` | `/personnel` | 0 | ···· | 地图型 | 0/0/0/0/0/0 |
| `UserManagementPage.vue` | `/dashboard/user-management` | 0 | ···T | — | 0/0/0/0/0/0 |
| `ResourceDispatchPage.vue` | `/dashboard/resource-dispatch` | 0 | ··BT | 地图型 | 0/0/0/0/0/0 |

## 2. 全站结构指纹重复度排名（Top 20）

| # | 指纹（截断） | 全站出现次数 |
|---|---|---:|
| 1 | `div||div.copy,div.icon` | 13 |
| 2 | `div||div.body,div.icon` | 4 |
| 3 | `div||div.bar,span._,strong._` | 4 |
| 4 | `section||div.body,div.foot,div.header` | 4 |
| 5 | `section||div.empty,div.panel__head,div.rows` | 3 |
| 6 | `section||div.header,div.row,template._` | 3 |
| 7 | `div||span._,strong._` | 2 |
| 8 | `div||div.header,div.scroll` | 2 |
| 9 | `section||div.card,div.card,div.header` | 2 |
| 10 | `div||div.chart-header,div.list` | 2 |
| 11 | `section||div.grid,header.head` | 2 |
| 12 | `section|placeholder|p._` | 2 |
| 13 | `section||div.body,div.header` | 2 |
| 14 | `section||div.empty,div.header,ul.list` | 2 |
| 15 | `div|load-error|button.btn,p.load-error-desc,p.load-error-title` | 2 |
| 16 | `section||div.header,div.list` | 2 |
| 17 | `div||DatabaseIcon._,div.progress,span._,strong._,strong._` | 2 |
| 18 | `section||div.panel__head,div.rows` | 2 |
| 19 | `div||span._,strong.num--brand` | 1 |
| 20 | `div||span._,strong.num--danger` | 1 |

## 3. 缺 Hero 拆分（两个独立数字，不得合并）

**类型未匹配（四类都不属 → 考虑并页）：16 页**

- `src/views/AdminApplicationsPage.vue`（路由 `/admin/applications`，M2 0）
- `src/views/ai/AiTaskManagePage.vue`（路由 `/dashboard/ai-tasks`，M2 0）
- `src/views/ai/RuleEnginePage.vue`（路由 `/rule-engine`，M2 0）
- `src/views/data/DataCatalogPage.vue`（路由 `/data-catalog`，M2 6）
- `src/views/data/DataManagePage.vue`（路由 `/dashboard/data-manage`，M2 0）
- `src/views/data/DataSourcesPage.vue`（路由 `/dashboard/data-sources`，M2 4）
- `src/views/data/DataSyncPage.vue`（路由 `/dashboard/data-sync`，M2 0）
- `src/views/ForbiddenPage.vue`（路由 `/error/403`，M2 0）
- `src/views/mobile/MobileCommandPage.vue`（路由 `/mobile`，M2 4）
- `src/views/RegisterPage.vue`（路由 `/register`，M2 0）
- `src/views/ServerErrorPage.vue`（路由 `/error/500`，M2 0）
- `src/views/settings/SettingsPage.vue`（路由 `/settings`，M2 5）
- `src/views/system/AuditLogPage.vue`（路由 `/dashboard/audit-log`，M2 0）
- `src/views/system/NoticeTemplatePage.vue`（路由 `/notice-templates`，M2 0）
- `src/views/system/NotificationChannelsPage.vue`（路由 `/notification-channels`，M2 0）
- `src/views/system/UserManagementPage.vue`（路由 `/dashboard/user-management`，M2 0）

**类型已匹配但未识别 Hero 载体（脚本缺陷，修复后应为 0）：0 页**

（无——`lib/card-scan.mjs` 已加"类型命中即虚拟 Hero 占槽 1"修复；修复前误报的 10 页为 AiInsightPage / DisasterForecastPage / DeviceMapPage / RealTimeMapPage / CommandScreenPage / AccountSecurityPage / ProfilePage / HelpCenterPage / PersonnelManagePage / ResourceDispatchPage，现已全部计入 Hero 载体。）

## 4. 第四类内容占用 M2 槽页清单

> 口径：M2 实例 > 3（3 个槽位容量），即超出 Hero / 列表 / 指标带的第四类内容仍带材质；按 M2 实例数降序。

- `src/views/ai/AiResultsPage.vue`：M2 4 个，槽位 H·BT（已占 2/3 槽）
- `src/views/ai/DamageAssessmentPage.vue`：M2 4 个，槽位 H··T（已占 1/3 槽）
- `src/views/ai/ModelManagePage.vue`：M2 8 个，槽位 H·BT（已占 2/3 槽）
- `src/views/ai/SatelliteComparePage.vue`：M2 7 个，槽位 H···（已占 1/3 槽）
- `src/views/data/AnalyticsPage.vue`：M2 16 个，槽位 H·B·（已占 2/3 槽）
- `src/views/data/DataCatalogPage.vue`：M2 6 个，槽位 ··BT（已占 1/3 槽）
- `src/views/data/DataSourcesPage.vue`：M2 4 个，槽位 ··BT（已占 1/3 槽）
- `src/views/device/DevicesPage.vue`：M2 7 个，槽位 H·B·（已占 2/3 槽）
- `src/views/hazard/FieldInspectionPage.vue`：M2 6 个，槽位 HLBT（已占 3/3 槽）
- `src/views/hazard/HazardDetailPage.vue`：M2 5 个，槽位 H···（已占 1/3 槽）
- `src/views/hazard/HazardsListPage.vue`：M2 5 个，槽位 HL·T（已占 2/3 槽）
- `src/views/hazard/TaskDetailPage.vue`：M2 7 个，槽位 H··T（已占 1/3 槽）
- `src/views/mobile/MobileCommandPage.vue`：M2 4 个，槽位 ··B·（已占 1/3 槽）
- `src/views/monitor/ZoneDashboardPage.vue`：M2 8 个，槽位 H·BT（已占 2/3 槽）
- `src/views/OverviewPage.vue`：M2 15 个，槽位 H·BT（已占 2/3 槽）
- `src/views/settings/SettingsPage.vue`：M2 5 个，槽位 ···T（已占 0/3 槽）
- `src/views/system/SystemMonitorPage.vue`：M2 4 个，槽位 H·BT（已占 2/3 槽）
- `src/views/system/WorkbenchPage.vue`：M2 4 个，槽位 H··T（已占 1/3 槽）
- `src/views/warning/WarningDetailPage.vue`：M2 7 个，槽位 H··T（已占 1/3 槽）
- `src/views/warning/WarningsPage.vue`：M2 4 个，槽位 H·BT（已占 2/3 槽）

## 5. Top 20 待改页（排序值 = 重复度 × 入口引用次数）

> 两项原始计数均列出，可复算；`入口引用次数=0` 表示无静态引用（可能由菜单/动态路径进入），不代表无人访问。

| # | 页面 | 重复度（原始） | 入口引用次数（原始） | 排序值 | M2 | Hero 载体 |
|---|---|---:|---:|---:|---:|---|
| 1 | `AnalyticsPage.vue`（`/dashboard/analytics`） | 11 | 3 | 33 | 16 | 地图型 |
| 2 | `OverviewPage.vue`（`/dashboard`） | 3 | 6 | 18 | 15 | 地图型 |
| 3 | `DevicesPage.vue`（`/dashboard/devices`） | 3 | 3 | 9 | 7 | 宽幅列表卡（列表型） |
| 4 | `WarningsPage.vue`（`/dashboard/warnings`） | 1 | 9 | 9 | 4 | 宽幅列表卡（列表型） |
| 5 | `ConfirmationWorkbenchPage.vue`（`/dashboard/confirmation-workbench`） | 2 | 4 | 8 | 3 | 宽幅列表卡（列表型） |
| 6 | `SystemMonitorPage.vue`（`/dashboard/system-monitor`） | 2 | 3 | 6 | 4 | 宽幅列表卡（列表型） |
| 7 | `EmergencyPage.vue`（`/dashboard/emergency`） | 1 | 4 | 4 | 2 | 宽幅列表卡（列表型） |
| 8 | `HazardsListPage.vue`（`/dashboard/hazards`） | 2 | 1 | 2 | 5 | 宽幅列表卡（列表型） |
| 9 | `WorkbenchPage.vue`（`/dashboard/workbench`） | 2 | 1 | 2 | 4 | 宽幅列表卡（列表型） |
| 10 | `AiResultsPage.vue`（`/dashboard/ai-results`） | 1 | 1 | 1 | 4 | 宽幅列表卡（列表型） |
| 11 | `DataSourcesPage.vue`（`/dashboard/data-sources`） | 1 | 1 | 1 | 4 | — |
| 12 | `ModelManagePage.vue`（`/ai-models`） | 6 | 0 | 0 | 8 | 宽幅列表卡（列表型） |
| 13 | `SettingsPage.vue`（`/settings`） | 5 | 0 | 0 | 5 | — |
| 14 | `DataCatalogPage.vue`（`/data-catalog`） | 4 | 0 | 0 | 6 | — |
| 15 | `TaskDetailPage.vue`（`/dashboard/ai-tasks/:id`） | 4 | 0 | 0 | 7 | 图表型 |
| 16 | `ZoneDashboardPage.vue`（`/zone/:kind?/:region?`） | 4 | 0 | 0 | 8 | 图表型 |
| 17 | `WarningDetailPage.vue`（`/dashboard/warnings/:id`） | 2 | 0 | 0 | 7 | 宽幅列表卡（列表型） |
| 18 | `HazardDetailPage.vue`（`/dashboard/hazards/:id`） | 1 | 0 | 0 | 5 | 宽幅列表卡（列表型） |
| 19 | `DamageAssessmentPage.vue`（`/damage-assessment`） | 0 | 0 | 0 | 4 | 宽幅列表卡（列表型） |
| 20 | `SatelliteComparePage.vue`（`/dashboard/satellite-compare`） | 0 | 1 | 0 | 7 | 宽幅列表卡（列表型） |

## 6. 旧圆角令牌引用数基线（Phase 5 收尾门槛 = 0）

| 令牌 | 引用数 |
|---|---:|
| `--radius-lg` | 16 |
| `--r-lg` | 189 |
| `--radius-2xl` | 0 |
| `--r-lg` | 188 |
| `--r-2xl` | 8 |
| **合计** | **212** |

> **基线口径（写死）：212 次**（`node scripts/radius-migration-scan.mjs` 输出）；**Phase 5 目标 = 脚本输出 0**。
> 扫描范围 `src/**/*.{vue,css,scss,js,mjs}`（不含 `tokens.css` 定义层）；算法：匹配 4 个 @deprecated 名字的 `var(--x)` 或独立 token，每行每名计 1。
> `--r-lg` 188 次主要来自既有页面对紧凑圆角别名的历史引用；Phase 3/5 逐页替换为 `--radius-container` / `--radius-inner`。

## 7. 本轮 report 模式告警汇总（不阻断）

- 同页同指纹 ≥3 次：6 页
- 同型相邻：12 页
- 缺 Hero：16 页（类型未匹配 16 / 类型匹配但脚本缺陷 0）
- 第四类占 M2 槽：20 页

_本报告由 `npm run check:card-variety -- --stdout` 生成；仅报告，不修改任何 .vue 文件。_
