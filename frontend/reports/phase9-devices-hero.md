# Phase 9 · Devices 补主角 + 四视口闸门（2026-12-11）

> 只改 Devices 页与 `check:viewport-lock`，未铺其余页、未接图片、未改卡型材质、未改 verif 阈值。

## 1. Devices 主角：24h 在线率

| 项 | 实现 |
|---|---|
| 位置 | 指标带与列表卡之间，`<section class="hero-chart">`，占满内容宽度 |
| 形态 | 24 点折线 + 18% 面积（`--chart-area-from`），无纵网格、无轴线，刻度走 `--chart-axis-label` |
| 材质 | 无 panel、无 `data-tier`、无圆角/阴影/底色 —— 直接画在页面底色上（computed 材质计数不变） |
| 尺寸 | `--hero-h` 档位（1080=240 / 900=200 / 768=48），矮屏由 `@container page (height < 700px)` 降级为 48px 趋势条 |
| 样式来源 | 从 Warnings 抽出到 `src/styles.css` 的 `.hero-chart*`，**两页共用一份**，页面只写数据与 aria-label |
| 纵轴 | 下沿取 `floor((min−2)/5)*5`、上沿固定 100%，避免 92%→89% 的波动被 0–100 整轴压平 |

**数据来源**：`GET /api/dashboard/devices/online-trend?hours=24`（真实接口，
`DashboardController` → `DashboardService.deviceOnlineTrend` → `DeviceOnlineTrendAssembler`），
按小时聚合 `device_metric` 的有上报设备数，返回 `{ hours, source, points[] }`。
前端 `getDeviceOnlineTrend` **不内建兜底序列**：接口失败或空序列即抛错，页面显式报错。

> 补记（2026-12-11 晚）：本节最初写的是「数据源待接 + 前端锚点兜底」，本轮后端已实现该接口、
> 前端兜底与 `aria-label` 的「示例数据」标注已删除，详见 `reports/phase10-*.md`。

**固定层（glass，四视口实测）**

| 视口 | 固定层 | 预算 | 余量 | 列表可视 | 主角图 |
|---|---:|---:|---:|---:|---:|
| 1920×1080 | 453 | 840 | −387 | 601 | 240 |
| **1440×900** | **413** | 660 | −247 | 461 | 200 |
| 1366×768 | 261 | 528 | −267 | 481 | 48 |
| 1024×768 | 253 | 528 | −275 | 497 | 48 |

1440×900 落进 380–420 目标区间（429 → 413：指标带内边距 24→20、主角图下留白 16→12）；
四个视口列表可视均 ≥ 240px。

## 2. 闸门：加 1024×768 与横向溢出断言

`check:viewport-lock` 视口集改为 **1920×1080 / 1440×900 / 1366×768 / 1024×768**，新增：

- **f) 详情无横向溢出**：详情面板 `scrollWidth <= clientWidth`（1024 起内容区贴近单列，横向溢出必须为 0）；
- 失败时同时输出选择器路径与差值（`溢出=NNpx`）。

**1024×768 暴露了一个真 bug**：全局 `@media (width<=1180)` 把 `.content-grid` 降为 1 列，
但 901–1180 仍处于视口锁定区，列表与详情抢同一行高度 → 详情面板被压到 **16px / 32px**（实测），
属裁切而非降级。修复：两页各自用 `@media (901px <= width <= 1180px)` 覆盖回双列
`minmax(0,1fr) minmax(280px,0.85fr)`，并给列表卡加 `container-type: inline-size`，
窄列时设备行三列栅格收成 `minmax(0,1fr) 64px 68px`。该规则已写进 `AMBIENT-GLASS.md` §13.2 第 5 条。

**结果：4 视口 × 2 页 = 8 组全部 PASS**（`reports/viewport-lock.json`）

| 视口 | Devices | Warnings |
|---|---|---|
| 1920×1080 | PASS（固定 453 / 列表 601 / 详情 603=603 / 宽 542=542） | PASS（490 / 564 / 566=566 / 542=542） |
| 1440×900 | PASS（413 / 461 / 463=463 / 383=383） | PASS（450 / 424 / 426=426 / 383=383） |
| 1366×768 | PASS（261 / 481 / 483=483 / 358=358） | PASS（290 / 452 / 454=454 / 358=358） |
| 1024×768 | PASS（253 / 497 / 499=499 / 352=352） | PASS（259 / 491 / 493=493 / 352=352） |

## 3. 家族分组表

`reports/family-groups.md`：25 页归入四族（列表型 8 / 图表型 7 / 详情型 5 / 工作台型 5），
每页给建议主角与数据可得性，按「重复度 × 入口引用次数」排序成 5 批 × 5 页，
另列 4 处「找不到主角 / 建议合并」与 20 页排除理由。**只出表，未改任何页面代码。**

## 4. 改动清单

| 文件 | 改动 |
|---|---|
| `src/services/dashboardApi.js` | 新增 `getDeviceOnlineTrend`（后端接口 /dashboard/devices/online-trend，契约写进注释） |
| `src/views/device/DevicesPage.vue` | 主角区 + `heroTrend` 计算 + `container-type:size` + 901–1180 双列 + 窄列行栅格 + 详情压实 |
| `src/views/warning/WarningsPage.vue` | hero 样式移出（改共用）；901–1180 双列覆盖 |
| `src/styles.css` | 新增 `.hero-chart*` 共用样式（单一来源） |
| `scripts/check-viewport-lock.mjs` | 第四视口 + f 断言 + 差值输出 |
| `scripts/dev/warning-fixture-server.mjs` | `/api/dashboard/devices/online-trend` fixture |
| `scripts/dev/shot-stack-budget.mjs` | 覆盖层入口选择器改 `system-head-more` |
| `design-system/disasterguard/AMBIENT-GLASS.md` | §13 升 v5.8（四视口、f 断言、双列约束、Devices 实测） |

## 5. 门禁

ESLint ✅ · Stylelint ✅ · Prettier ✅ · Vitest **37 文件 328 例** ✅ · build ✅ ·
`check:viewport-lock` **8/8** ✅ · 骨架门禁 **41/41** ✅ ·
tokens / skin / sfc / spec / copy 沿用上一轮结论（本轮未触碰令牌与文案）。

## 6. 截图

`docs/screenshots/2026-12-11-devices-hero/`

| 文件 | 固定层 | 列表可视 | 主角图 |
|---|---:|---:|---:|
| `devices.1440x900.png` | 413 | 461 | 200 |
| `devices.1366x768.png` | 261 | 481 | 48（趋势条） |
| `warnings.1440x900.png` / `warnings.1366x768.png` | 450 / 290 | 424 / 452 | 200 / 48 |
| `devices.overlay.1440x900.png` | 413（打开覆盖层后不变） | — | — |

## 7. 未做 / 已知边界

- 未铺第 3 页起；未接图片；未改卡型、材质、`check:card-budget` 阈值。
- Devices 主角数据是 fixture / 兜底序列，**不是后端真实数据**（报告与 aria-label 均已标注）。
- 1024×768 下详情列宽 352px，内联字段收到 2 行（其余在「全部字段」覆盖层），属高度分配不是裁切。
- 家族表 25 页的筛选口径写在表头，20 页排除理由附后；若你对某页归属有异议，表结构不变即可挪位。
