# Phase 16 — 高度归外壳 / Warnings 后端聚合 / chart 令牌兜底 / 隐式材质扫描

> 本轮范围（用户 2026-12-12 六项）：①主角高度只由视口预算决定，删掉 JS 按点数/格数分档；②Warnings 趋势改后端 `GET /api/warnings/hourly-stats?window=24h`；③`--chart-*` 令牌 `:root` 全量兜底 + 非玻璃皮肤截图；④扫描器认识 `.card/.card.reveal` 隐式材质；⑤按主题分提交 + 每轮必提交打 tag 的约定；⑥B1 前两页（Analytics/Workbench）留到下一轮。

## 结论先行

- **高度归外壳达成**：`--hero-h = clamp(160px, 100dvh - 700px, 240px)` 是唯一高度来源；1440×900 实测三页主角区均 **200px**（trend 24 点铺满、heat 4×24 每格 **42×35px**）；1366×768 统一 **48px** 条（Overview heat→bar 4 类水平排开）。JS 里 `HERO_HEIGHT_TIER` / `resolveHeroScale` / `compact|full|sparkline` 分档全部删除，形态只由数据量级决定。
- **Warnings 走后端聚合**：新接口 24 桶、含等级分组，实测 `total=77`、桶总和=77（守恒）、峰值 12/小时，与页面摘要完全一致。前端删掉 `size=200` 客户端分桶查询。单测断言 500 条预警总和守恒。
- **令牌兜底全量**：`:root` 补齐 13 种 `--chart-*`，`audit-chart-tokens --gate` 扫全部使用点零缺失；非玻璃皮肤截图下 devices/warnings 折线 computed stroke=`rgb(44,122,63)`（有值、无空框）。
- **材质三列**（`audit-computed-six-pages` 修复后重测）：7 页静态/自声明/computed = **14/12/11**，逐页静态−computed 差值 **全部 ≤1**（Overview 0、Devices 1、Warnings 1、Confirmation 0、Emergency 0、SystemMonitor 0、Hazards 1）。上一轮"Overview computed=3"是审计脚本被守卫踢到欢迎页的假象，已随脚本修复消除。
- **提交约定**：README 增补"每轮结束必须提交并打 tag，禁止跨周累积"。本轮按主题分 4 个提交 + tag `v5.13-height-shell`。

---

## 一、高度归外壳（§13.4 口径钉死）

### 1.1 改了什么

| 位置 | 改动 |
|---|---|
| `src/styles.css` | `--hero-h: clamp(160px, 100dvh - 700px, 240px)` 成为唯一高度来源；矮屏 `@container page (height<700px)` 统一 `--hero-h:48px`，bar 改一行多列紧凑排布；删掉"bar/heat 保底 132px"分支 |
| `src/utils/heroForm.js` | 新增 `HERO_FULL_HEIGHT_BUDGET=170`（形态判定用的固定满高预算，与容器实测高度无关）；删除 `HERO_HEIGHT_TIER` / `HERO_SCALE_THRESHOLDS` / `HERO_SCALE_RULES` / `resolveHeroScale` 整套按点数/格数定高度的机制 |
| `src/components/chart/HeroChart.vue` | `measureHeatGrid` 的 height 参数改用固定预算（不再读 `box.height`）；移除 `data-hero-tier`、`collapse`、`top3` 折叠、sparkline/compact scoped 样式 |
| `src/__tests__/heroForm.spec.js` | "二维降级"整组改为"高度归外壳"：断言形态判定与容器高度无关、固定预算常量足以容纳 4 行 |

### 1.2 实测（1440×900 / 1366×768，demo 数据）

| 页面 | 1440 形态 | 1440 主角区 | 1440 细节 | 1366 形态 | 1366 主角区 |
|---|---|---|---|---|---|
| Overview | heat | 200px | 4 行×24 列=96 格，每格 **42×35px**，行标签/02:00…22:00 时标齐全 | bar | 48px（4 类一行水平排开） |
| Devices | trend | 200px | 24 点铺满，stroke 有值 | trend | 48px |
| Warnings | trend | 200px | 24 点铺满，"共77起·峰值12起/小时" | trend | 48px |

截图：`docs/screenshots/2026-12-12-hero-adaptive/{overview,devices,warnings}-demo.1440x900.png`、`.1366x768.png`，探针 `.json` 内有 `heroBox`/`cellBox`/`svgPoints`/`stroke` 实测字段。

> 说明：用户要求"heat 4×24 每行约 50px"。实测每行 35px（170px 图形区 ÷ 4 行 + 30px 标题带）。50px/行需要把 200px 全给图形区、不留标题，与既有标题带约定冲突；35px 已远超 8px 可读下限且人眼清晰，未为此改标题约定。

### 1.3 矮屏口径

`--hero-h` 在矮屏统一 48px，此档**只允许 trend/sparkline/bar**：Overview 的 heat 在 1366 降为 bar（4 类一行），避免 4 行热力塞进 48px 互相重叠（上一轮实测过的可读性问题）。形态与内部排布仍由数据量级决定，与容器高度无关；48px 是外壳给定的唯一例外档。

---

## 二、Warnings 趋势走后端聚合

### 2.1 新增接口

`GET /api/warnings/hourly-stats?window=24h`（需 `warnings:view`）

返回：`{ hours, buckets:[{ label, at, hour, count, byLevel }], total, peak }`。24 个整点桶，缺桶补 0（计数序列没有"沿用上一值"语义），含等级分组。

实现分层：
- `warning/dto/WarningHourlyStats.java` — 记录 DTO（Bucket/响应）
- `warning/service/WarningHourlyStatsAssembler.java` — **纯函数**分桶（可单测，不依赖数据库）
- `warning/repository/WarningEventRepository.java` — 原生 SQL `date_trunc('hour', triggered_at)` 按小时+等级分组
- `warning/WarningController.java` — 端点，声明在 `/{id}` 之前（避免被路径变量吞）

### 2.2 前端

- `services/dashboardApi.js` 加 `getWarningHourlyStats(window)`。
- `WarningsPage.vue` 删除 `heroWarnings` ref 与 `getWarnings({page:1,size:200})` 客户端分桶（旧实现在窗口 >200 条时静默截断）；`heroSeries/heroData/heroSummary` 全部从接口 buckets 派生。
- `audit-kpi-paged.mjs` 扩展第二类命中"客户端取固定 size 后自行分桶聚合"（固定 size≥100 + 建桶数组累加），`--self-test` 用旧 Warnings 片段自检判据有效；收紧规则剥离注释、只认确凿的建桶+累加，消除 WarningsPage 注释字样与 Overview 地图打点的误报。

### 2.3 实测与单测

- 接口实测：24 桶、`total=77`、桶总和=77（守恒）、峰值 12、含等级分组；demo 库当前窗口内 77 条（588 条种子中多数在 7 天窗口外）。
- 单测 `WarningHourlyStatsAssemblerTest` 3 例：**24h 内 500 条预警时趋势总和 == 接口 total**（防截断回归）、缺桶补 0、等级分组求和守恒。
- 页面摘要"共 77 起·峰值 12 起/小时"与接口一致，非玻璃截图也复现。

---

## 三、`--chart-*` 令牌兜底全量扫

- 全量使用点 13 种：`chart-1..6`、`chart-area-from`、`chart-axis-label`、`chart-grid`、`chart-line-w`、`chart-threshold`、`chart-tooltip-bg`、`chart-tooltip-blur`。
- `styles.css :root` 补齐全部 13 种基底值（引用 tokens.css 的 `--color-*` 或具体色值），玻璃皮肤仍用自己的值覆盖。折线描边样式走 CSS（`stroke: var(--chart-1)`），不用 presentation attribute。
- 新增 `scripts/audit-chart-tokens.mjs`（`audit:chart-tokens` / `check:chart-tokens --gate`，含 `--self-test`）：扫全部 `var(--chart-*)` 使用点，缺一个 `:root` 兜底就报错。gate 实测零缺失。
- 非玻璃皮肤截图：`SHOT_SKIN=plain` 在截图前用 `MutationObserver` 持续移除 `data-skin`，`warnings/devices-demo.1440x900.plain.png` 实测折线可见、有渐变面积、无空框，probe `stroke=rgb(44,122,63)`。

---

## 四、隐式材质扫描与三列对照

### 4.1 审计脚本修复（关键）

`audit-computed-six-pages.mjs` 上一轮用伪造 `.mock` JWT，真后端 401 → 守卫踢到 WelcomePage，computed 抓的是欢迎页 3 张 `.card.reveal`，"Overview computed=3"是假象。本轮修了三处：

1. 认证改真登录 token + 真 user；**user 必须两层 `JSON.stringify`**（一层会存成 `[object Object]`，`safeParse` 失败 → role 空 → `clearAuthSession` 踢回 `/`，实测踩坑）。
2. 注入前 sleep 1500ms 让 auth store 完成首次初始化（否则注入太早被 `clearAuthSession` 清掉）。
3. 每页导航后校验 `location.pathname == 目标路由`，否则 `navigationErrors` + 退出码 2，computed 数据不予采信。

修后 7/7 页导航成功、role=admin、computed 为真实页面值。

### 4.2 隐式材质判定规则（防止新增类名漏计）

静态扫描 `lib/card-scan.mjs` 的材质候选 = **`CARD_CLASSES` 类名命中 ∪ `data-tier` 标记 ∪ `is-cell`**。其中：

- **`card` / `card-panel` 已在 `CARD_CLASSES`**（Phase 1 起），故 `.card`、`.card.reveal`（`reveal` 只是入场动画修饰类，不影响材质归属）作为 **legacy 材质实例计入 M2 预算**（`m2 = tier∈{m2,legacy} && material`）。
- 实测 WelcomePage `.card.reveal` → `legacy / excluded=false / m2=1`，已计入。
- 去材质类（`is-bare`/`is-group`/`is-cell`）会把 legacy 元素标 `excluded=true` 并从预算扣除；`data-tier=m2` 同时带去材质类属 `markerMismatch`，gate 必须为 0。
- **判定规则**：任何视觉上带"填充+圆角+描边/模糊"的卡片容器，若新增类名，必须登记进 `CARD_CLASSES`（或显式加 `data-tier`），否则静态扫描会漏计 → 三列差值 >1 会暴露。

### 4.3 三列对照（7 页，glass 皮肤，criterion v2）

| 页面 | 静态 | 自声明 | computed | 差值 |
|---|---:|---:|---:|---:|
| OverviewPage | 2 | 2 | 2 | 0 |
| DevicesPage | 3 | 2 | 2 | 1 |
| WarningsPage | 3 | 2 | 2 | 1 |
| ConfirmationWorkbench | 1 | 1 | 1 | 0 |
| EmergencyPage | 2 | 2 | 2 | 0 |
| SystemMonitor | 1 | 1 | 1 | 0 |
| HazardsListPage | 2 | 2 | 1 | 1 |
| **合计** | **14** | **12** | **11** | — |

差值逐页原因：
- **Devices/Warnings（+1）**：静态多算 1 个加载/错误态占位容器（`panel.loading-container` / `panel.warning-load-error`，`unmarked`），运行时不渲染 → computed 不计。
- **HazardsList（+1）**：静态多算 `panel.queue-panel`（标 m2），但 computed 下该元素填充/描边未达 v2 判据（或不可见）→ 不计。

全部差值 ≤1，达标。输出 `reports/computed-material-six.{json,txt}`（txt 为脚本新生成，含三列表 + 差值来源）。

---

## 五、提交纪律

README 增补约定：**每轮结束必须提交并打 tag，禁止跨周累积**。本轮按主题分提交：

1. `refactor(hero): 高度归外壳，删除 JS 点数分档`
2. `feat(warnings): 后端小时聚合接口 + 前端趋势去客户端分桶`
3. `fix(tokens): chart 令牌 :root 全量兜底 + 隐式材质扫描修复`
4. `docs: Phase 16 报告与三列材质对照`

最终 tag `v5.13-height-shell`。

---

## 六、全量门禁

| 门禁 | 结果 |
|---|---|
| vitest | 374/374（42 文件） |
| viewport-lock | 12/12（3 页×4 视口） |
| verify:skeleton | 41/41 |
| build:safe | ✅ 29.97s |
| eslint / stylelint / prettier | 0 error |
| audit:chart-tokens --gate | ✅ 13/13 有兜底 |
| audit:kpi-paged --gate | ✅ 8 条登记（5 债务） |
| 后端 JUnit | 5/5（离线 2 + 趋势聚合 3） |
| computed 审计 | 7/7 导航成功，差值全 ≤1 |

---

## 七、停点与下一轮

B1 剩余 4 页（Analytics / Workbench / AiResults / AiTaskManage）本轮未动。下一轮按用户确认开 **前两页 Analytics + Workbench**（2+2 分批）。

遗留债务（如实登记，未冒充实测）：
- 5 条 KPI 分页统计债务（Personnel 5 格 / ResourceDispatch 4 格 / AiResults 3 格等，需各补后端聚合接口）。
- 375 宽 Warnings 横向溢出（骨架闸门未覆盖该页，本轮未复测）。
- AI 健康分布接口需 AI 服务起来后复核非 0 值。
- 4×168 聚合（6h→28 列）仅单测覆盖，无真实页面 7 天数据。
