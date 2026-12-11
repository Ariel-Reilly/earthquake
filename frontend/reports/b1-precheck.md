# B1 前置核对（OverviewPage 是「未改干净」还是「已改造重复计工」）

> 结论先给：**未改干净，需重做**。因此 **B1 仍为 5 页**，排序值不变（33 / 18 来自 Analytics / Overview，
> 两者都没有被 Phase 4/5 改造过，不存在重复计工）。
>
> **补记（2026-12-11 晚，Overview 单页标杆之后）**：Overview 已补布局 + 主角（`data-tier=1` / `.stat-strip=1` /
> `.hero-chart=1` / `data-scroll=main=1`），但 **M2 仍为 15（1 标记 + 14 兜底），减法未做**；
> 因此本页结论仍是「未改干净」，B1 里要按 §12.4 走一遍减法与信息去向登记。
> 顺序也按数据源重排：Analytics → Overview → AiResults → Workbench → AiTaskManage（详见 `b1-data-sources.md`）。

## 1. 判定方法

四条证据同时成立才算「已改造」：① `data-tier` 标记存在；② 指标带合并为 `.stat-strip`；
③ 主角区 `.hero-chart` 存在；④ 列表容器有 `data-scroll="main"` 且过 `check:viewport-lock`。
OverviewPage **四条全不成立**。

## 2. 实测证据（2026-12-11 18:30，`scripts/lib/card-scan.mjs` 同口径）

| 页面 | 卡实例 | M2 | `data-tier` | `.stat-strip` | `.hero-chart` | `data-scroll="main"` |
|---|---:|---:|---:|---:|---:|---:|
| **OverviewPage** | 15 | **15** | **0** | **0** | **0** | **0** |
| AnalyticsPage | 16 | 16 | 0 | 0 | 0 | 0 |
| WorkbenchPage | 4 | 4 | 0 | 0 | 0 | 0 |
| AiResultsPage | 4 | 4 | 0 | 0 | 0 | 0 |
| AiTaskManagePage | 0 | 0 | 0 | 0 | 0 | 0 |

OverviewPage 的 15 个卡全是**旧类名兜底**（`legacy:` 前缀），没有任何设计意图标记：

```
legacy:panel.overview-load-error   legacy:stat-card            legacy:panel.map-panel
legacy:panel.warning-panel         legacy:panel.weather-panel  legacy:panel.tasks-panel
legacy:panel.system-panel          legacy:panel.people-panel   legacy:chart-card.compare-toolbar.g-card
legacy:compare-kpi-card.g-tile     legacy:chart-card.compare-chart-card.g-card ×4
legacy:compare-diff-card.g-tile
```

## 3. 历史痕迹：只有一次「卫生级」改动，没有迁移

| 证据 | 内容 | 说明 |
|---|---|---|
| `git log -1 -- src/views/OverviewPage.vue` | `e126430 chore(phase0-3): 归档 Phase 0-3 全部遗留改动` | 最后一次触及是 Phase 0–3 归档，**不在** Phase 4/5 的 5 个批次提交里 |
| `reports/phase5-batches.md` §4 | `OverviewPage 4 → 3`，归因「3 处字面阴影改 `--mat-3-shadow` token」 | 只换了阴影写法，**材质数量 15 个未动、槽位未动** |
| `reports/card-variety.md` §1/§5 | M2 = 15，槽位 `H·BT`（Hero 已占 2/3 槽），排序值 18 | 与扫描结果一致：仍是「4 张平权卡 + 地图 + 3 张列表卡」的旧结构 |

也就是说：它被「顺手修过样式 token」，但**没有做过「指标带合并 / 主角区 / 唯一滚动层」这三件事**。
按 §12.3 口径，它属于「未改干净」，不是「已改造」。

## 4. B1 页数与排序值

| 项 | 结论 |
|---|---|
| B1 页数 | **5 页不变**（Analytics、Overview、Workbench、AiResults、AiTaskManage） |
| 排序值 | **不变**：Analytics 33（dup 11 × refs 3）、Overview 18（dup 3 × refs 6），其余 2 / 1 / 0 |
| 是否重复计工 | **否**：两页都没有 `data-tier` / `stat-strip` / `hero-chart`，此前未进入 Phase 4/5 的改造口径 |
| 批内顺序 | Analytics → Overview → Workbench → AiResults → AiTaskManage（先易后难：AiTaskManage 当前 0 卡，需先补容器） |

## 5. B1 验收清单（开工前定死，逐页逐项打勾）

### 5.1 通用硬指标（每页都必须满足）

| 项 | 标准 | 出处 |
|---|---|---|
| 固定层高度 | ≤ 视口高 − 240px：**1080→840 / 900→660 / 768→528**（实测值由闸门 d 断言输出） | §13.4 |
| 列表可视区 | ≥ 240px（≈4–5 行） | §13.4 |
| 唯一滚动容器 | 恰好 1 个 `[data-scroll="main"]`，表头/筛选条 `position: sticky` | §13.1 L2 |
| 详情区 | `scrollHeight == clientHeight`、`scrollWidth == clientWidth`（有详情列的页） | §13.5 |
| 主角区 | 无 `panel` / 无 `data-tier` / 无圆角阴影，直接画在页面底色上 | §13.4 |
| 材质预算 | 该页 M2 ≤ 3 且无 `markerMismatch` / `cellOrphan` | §12.3 |
| 断点 | 只用「≤900 解锁单列」+「<660 可用宽度单列」两个状态，不许再加 901–1180 补丁 | §13.6 |

### 5.2 逐页主角与数据

| 页面 | 主角类型 | 数据可得性 | 固定层上限（1440×900） | 需跑闸门 |
|---|---|---|---:|---|
| `AnalyticsPage` | 全站趋势大图（现在 4 张平权图 → 选 1 张，其余降级为带内格） | **有接口** `getAnalytics` | 660 | viewport-lock / tier-markers / card-budget / copy / sfc / vitest / build / skeleton |
| `OverviewPage` | 全局态势（地图或 24h 预警折线，二选一，不许两张开屏） | **有接口** `getOverview` / `getWarnings` / `getTasks`（24h 折线由预警时间派生） | 660 | 同上 + skeleton（`OverviewSkeleton` 列数需同步） |
| `WorkbenchPage` | 待办吞吐（近 7d 完成 / 积压） | **有接口** `getTodoSummary` | 660 | 同上 |
| `AiResultsPage` | AI 风险分分布条（0–100 分档堆叠） | **有接口** `getAiMonitorHazards` | 660 | 同上 |
| `AiTaskManagePage` | 任务排队 / 吞吐条 | **有接口** `getTasks`，但**当前 0 卡** | 660 | 同上 + 先补内容容器（0 卡时主角无意义） |

### 5.3 每页交付物（与 B1 前的两页同规格）

1. 两态截图（glass 开 / 关）在 1440×900 与 1366×768 各一套，另加 1024×768 一张；
2. `check:viewport-lock` 该页 4 视口全 PASS（B1 完成后视口集为 4，页数为 7 → 28 组）；
3. 该页的 M2 前后计数、`stat-strip` 前后结构、主角区位置说明；
4. 任一闸门红灯即停，不带病进下一批。

## 6. 待你确认

B1 是否按「5 页 / Analytics 先做」开工，或先把 AiTaskManagePage 换成 DataCatalogPage
（后者有 `getCatalogSummary`，但当前 0 卡页做主角的产出比更低）。
