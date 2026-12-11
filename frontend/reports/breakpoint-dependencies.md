# 断点依赖清单（改 `@media (width<=1180)` 前先看这里）

> 本轮只把 **DevicesPage / WarningsPage** 的单列判定从「视口断点」迁到「容器可用宽度」。
> 全局规则一处未改 —— 因为下面这些页面还在依赖它。

## 1. 全局规则现状

| 位置 | 规则 | 影响面 |
|---|---|---|
| `src/styles.css:578` | `.content-grid { grid-template-columns: minmax(0,1.65fr) minmax(280px,0.85fr) }` | 全部 10 个使用页的基准双列 |
| `src/styles.css:10033` | `@media (width<=1180) { .content-grid,.bottom-grid { 1fr } }` | 下列页面的单列来源 |
| `src/styles.css:8694` | `@media (width<=1024) { .content-grid { 1fr } }` | 同上（更窄一档） |
| `src/styles.css:8673` | `@media (width<=900) { .content-grid { 1fr } }` | 解锁态单列 |

## 2. 依赖全局 1180 单列的页面（改全局前必须逐页迁移）

| 页面 | 用法 | 自有覆盖 | 迁移风险 |
|---|---|---|---|
| `src/views/data/AnalyticsPage.vue` | 2 处 `content-grid`（主区 + `.analytics-bottom`） | **无** | 高：直接吃全局 1180/1024 单列 |
| `src/views/device/DeviceDetailPage.vue` | 1 处 `content-grid`（详情两栏） | **无** | 高：同上，且详情列含 `kv` 两列 |
| `src/components/common/DeviceDetailSkeleton.vue` | 注释「断点与全局 content-grid 一致：1024px 折单列」 | — | 中：骨架列数需与真页同步 |

## 3. 已有自有覆盖、不依赖全局的页面（迁移时改为容器查询即可）

| 页面 | 自有规则 | 说明 |
|---|---|---|
| `src/views/hazard/HazardsListPage.vue` | `.content-grid` @1013 / @2189 | 自带单列断点 |
| `src/views/warning/EmergencyPage.vue` | `.content-grid` @997 / @1004 | 自带单列断点 |
| `src/views/OverviewPage.vue` | `.overview-page .content-grid` @2754 / @2773 | 自带单列断点 |
| `src/views/hazard/TaskDetailPage.vue` | `.task-detail-grid` @620 重定义列 | 独立栅格 |
| `src/views/monitor/ZoneDashboardPage.vue` | `.zone-grid` @796 + @1218 | 独立栅格与断点 |

## 4. 已迁移（本轮）

| 页面 | 做法 |
|---|---|
| `DevicesPage` / `WarningsPage` | `.page-shell > .content-grid` 声明基准双列（特异性高于全局 `.content-grid`）+ `container-type: inline-size`；单列由 `@container page (width < 660px)` 判定；`@media (width<=900px)` 只保留「解锁 + 单列」 |

## 5. 结论与后续

- 本轮**不动全局规则**：一旦把 `@media (width<=1180)` 改成容器查询，Analytics / DeviceDetail 会停在双列，
  在 1024–1180 区间把两栏挤到 280px 以下 —— 那正是当初加补丁的原因。
- 迁移节奏：**每页迁移时同步换成同一套容器查询**（§13.6），全部迁完后才删除全局 1180/1024 规则。
- 删除条件（写在这里，避免口头约定）：10 个使用页中，凡是「无自有覆盖」的 2 页都迁完后，
  全局 `@media (width<=1180)` 与 `(width<=1024)` 可整段删除，届时单列只剩「≤900 解锁」与「<660 可用宽度」两条。
