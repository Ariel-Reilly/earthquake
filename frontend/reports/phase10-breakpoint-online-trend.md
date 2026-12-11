# Phase 10 · 拍板落地 + 断点迁移 + 在线趋势接口（2026-12-11）

> 本轮只做四件事：把四个拍板项写实、把单列断点从视口迁到容器、把设备在线趋势接成真接口、核对 B1 前置。
> 未铺新页、未改卡型与材质、未接图片、未改闸门阈值。

## 1. 四个拍板项（只落文档，不改代码）

写进 `reports/family-groups.md` §5 与 `design-system/disasterguard/AMBIENT-GLASS.md` §13.7：

| # | 议题 | 结论 | 关键边界 |
|---|---|---|---|
| 1 | `SatelliteComparePage` | 暂缓：保留入口，只做空态 +「待接入影像源」 | **不并入** `HazardDetailPage` —— 卫星页问「面/两期对比」，隐患详情问「点/时间线」，**视角不同** |
| 2 | `DeviceMapPage` + `RealTimeMapPage` | 合并为单入口「地图」，tab 切「实时态势 / 设备分布」 | tab **只切图层不切布局**；两 tab 固定栈必须等高；底图 / 图例 / 缩放共用一套 |
| 3 | `PersonnelManagePage` | 降为 `ResourceDispatchPage` 的班组视图 | 无指标带、无主角；两页不得各有一套 KPI |
| 4 | `WeatherPage` | 不设主角：当前预警摘要 + 第三方外链 | **无数据源不画图** |

同步改了批次表：25 → **23 项**（地图两页合一 −1、人员页降为视图 −1），B2 收进「合并 / 空态 / 降为视图 / 轻改」四类。
排序值不变（33 / 18），因为 Analytics / Overview 都没被改造过。

## 2. 断点从视口迁到容器

### 2.1 改法

- `.content-grid` 声明 `container-type: inline-size; container-name: content`；
- 列切换写成 `@container page (width < 660px) { .page-shell > .content-grid { 1fr } }`
  —— 容器查询不能作用于容器自身，所以声明在等宽的父容器 `.page-shell`（`container-name: page`）上；
- 基准双列写在 `.page-shell > .content-grid`（特异性高于全局 `.content-grid`），
  因此全局 `@media (width<=1180)` / `(width<=1024)` 的 `1fr` 对这两页**自动失效**；
- **删掉** 901–1180 的补丁块（Devices 与 Warnings 各一处），Warnings 自有 1180 块里的 `.content-grid { 1fr }` 一并删除。

### 2.2 两个状态（实测）

| 视口 | 可用宽度 | 列 | 详情列宽 | 详情 内容/可视 |
|---|---:|---|---:|---|
| 1440×900 | 1132 | 双列 | 383 | 463/463 · 426/426 |
| 1180×900 | 872 | 双列 | 295 | 463/463 · 447/447 |
| 1024×768 | 772 | 双列 | 280 | 499/499 · 493/493 |
| 960×900 | 708 | 双列 | 280 | 479/479 · 463/463 |
| 900×900（解锁） | 638 | 单列 | 638 | 526/526 · 581/581 |
| 880×900（解锁） | 618 | 单列 | 618 | — |

- >900 锁定：只要可用宽度 ≥660 就是双列 → 1440 / 1180 / 1024 / 960 全部双列；
- ≤900 解锁：整页滚动 + 单列（由 `@media (width<=900)` 兜，因为「是否锁定」只有视口知道）；
- 901–1000 之间侧栏吃掉 260px，可用宽度 <660 → 自动单列（内容驱动，不是补丁）。

### 2.3 全局规则没动，依赖清单在此

`reports/breakpoint-dependencies.md` 列出 10 个使用页：

- **依赖全局 1180 单列**（无自有覆盖）：`AnalyticsPage`、`DeviceDetailPage`（+ `DeviceDetailSkeleton` 注释同步）→ 迁移前改全局会把它们挤成 280px 以下；
- **已有自有断点**：`HazardsListPage`、`EmergencyPage`、`OverviewPage`、`TaskDetailPage`、`ZoneDashboardPage`；
- 删除条件写进清单：等那 2 个无覆盖页也迁完，再整段删 `@media (width<=1180)` 与 `(width<=1024)`。

### 2.4 闸门

`npm run check:viewport-lock`：四视口 × 两页 = **8/8 PASS**，详情全部 `scrollHeight == clientHeight`、`scrollWidth == clientWidth`。

## 3. 设备在线趋势接成真接口

### 3.1 后端

| 文件 | 改动 |
|---|---|
| `DeviceMetricRepository.java` | 新增 `countReportingDevicesByHour(hours)`：`date_trunc('hour', recorded_at)` + `count(distinct device_code)`，窗口 `make_interval(hours => :hours)` |
| `dashboard/dto/DashboardDtos.java` | 新增 `OnlineTrendPoint(at, hour, onlineCount, totalDevices, onlineRate)` 与 `OnlineTrend(hours, source, points)` |
| `dashboard/service/DeviceOnlineTrendAssembler.java` | 新增：整点补洞（缺小时沿用上一个已知值、窗口开头回填第一个已知值）、比率保留一位小数并夹 0–100、`source=metrics/snapshot`、三种时间列类型兼容 |
| `DashboardService.java` | 新增 `deviceOnlineTrend(int hours)`：窗口收敛 1–168，分母取设备总数、兜底取当前在线数 |
| `DashboardController.java` | 新增 `GET /api/dashboard/devices/online-trend?hours=24`，权限 `devices:view` 或 `overview:view` |

**为什么用「有上报设备数」当在线数**：`monitoring_device` 只有当前状态，没有状态历史表，无法回放 24h 前的在线情况；
「某小时内有数据上报」是这份数据里唯一可回溯的在线证据。窗口内完全没有上报时返回 `source=snapshot` 的水平线，
不假装是聚合结果。

### 3.2 前端

- `getDeviceOnlineTrend` 改成纯真实调用：`requireBackend` + `request('/dashboard/devices/online-trend?hours=24')`，
  **删除** `buildOnlineTrendFallback` 正弦兜底与 `anchor` 参数；
- 失败/空序列 → 抛错 → `DevicesPage` 记 `onlineTrendError`、`console.error`，主角区显示一句「在线率趋势暂不可用」，不画假曲线；
- `aria-label` 去掉「（示例数据，数据源待接）」；`reports/phase9-devices-hero.md` 与规范里的同名标注一并删除/更正。
- 顺带修了主图与指标带互相打脸的问题：fixture 末点强制等于当前在线数（截图里 75% ⇔ 9/12）。

### 3.3 验证（做了什么、没做什么）

| 项 | 结果 |
|---|---|
| `mvn -o -q -DskipTests compile` | 通过（exit 0） |
| `mvn -o test -Dtest=DeviceOnlineTrendAssemblerTest` | **8/8 通过**（补洞、首段回填、空数据 snapshot、跨零点小时标签、除零、取整夹取、窗口收敛、三种时间类型） |
| HTTP 端到端（真实 Postgres） | **未做**：本机无 Docker/Postgres，`backend:000`（无进程）。控制器与 SQL 只到编译与单测层面 |
| 前端契约 | 用 fixture 返回**与后端同形状**的 `{hours, source, points[]}`，经 CDP 截图与闸门验证解包路径 |

补验命令（有数据库时一条即可）：
```bash
curl -s "http://127.0.0.1:8088/api/dashboard/devices/online-trend?hours=24" | head -c 300
```

## 4. 顺带修掉的既有缺陷：≤900 解锁态整页塌成 0

改断点时按 900 / 880 复测，发现**页面高度 0**（不是本轮引入，Phase 7 解锁改造时就有）：

| 症状（900×900，warnings） | 根因 | 修法 |
|---|---|---|
| `page-shell = 0` | 父链 `content-slot` 在 auto 高度里 `flex:1 1 0%` → 0，page-shell 跟着 0 | `.page-shell { flex: 0 0 auto; min-block-size: 100dvh }` |
| 列表 `clientHeight = 0` | `.content-grid` 锁定态 `flex: 1 1 auto` 把行钉在剩余高度；网格项 `overflow:hidden` 使自动最小尺寸为 0，行被压扁 | 解锁态 `.content-grid { flex: 0 0 auto; grid-template-rows: auto }` |
| 详情 `92 / 32px`（内容 549 / 480） | `.system-panel` 是 `container-type: size`，size containment 让 auto 高度「当作没有内容」算 | 解锁态 `container-type: normal`（写在基类之后，否则被源序覆盖） |

修完实测：900 → shell 900 / 列表 1187（全内容）/ 详情 526 与 581，页面 `scrollHeight 2124 / 1433` 正常整页滚动；
768 与 375 同样不再裁切。**闸门仍是 8/8**（锁定态未受影响）。

**遗留债务（本轮不动）**：375 宽下 Warnings 的 `.content-grid` 单列仍有 `422 > 375` 横向溢出，
最宽元素是列表卡与其区头（`heading-actions` 380）。属窄屏排版欠账，记入 `DEBT-MOBILE-375-OVERFLOW`，
不属本轮（断点/接口）范围。

## 5. B1 前置核对（详见 `reports/b1-precheck.md`）

- **OverviewPage 属「未改干净」**：`data-tier=0`、`.stat-strip=0`、`.hero-chart=0`、`data-scroll=main=0`，
  15 个卡全是 `legacy:` 兜底；git 最后一次触及是 `e126430 chore(phase0-3)`，
  `phase5-batches.md` 里只记过一次「3 处字面阴影改 token」的卫生级改动。
- 因此 **B1 仍是 5 页**，排序值不变（Analytics 33 / Overview 18 / Workbench 2 / AiResults 1 / AiTaskManage 0），不存在重复计工。
- 验收清单已定：固定层 ≤ 视口高 −240（1080→840 / 900→660 / 768→528）、列表 ≥240、唯一 `data-scroll=main`、
  详情不裁切不横溢、主角无材质、M2 ≤3、断点只留两态；每页两态截图 + 4 视口闸门 + 前后材质计数。

## 6. 门禁（本轮全量）

ESLint ✅ / Stylelint ✅ / Prettier ✅ / Vitest **37 文件 328 例** ✅ / build ✅ /
`check:viewport-lock` **8/8** ✅ / `check:tier-markers` markerMismatch=0、cellOrphan=0 ✅ /
`check:card-budget` 138 实例（Devices 3、Warnings 2，自声明口径）✅ / `check:copy` ✅ /
tokens / skin / sfc / spec ✅ / 骨架门禁 **41/41** ✅。

截图：`docs/screenshots/2026-12-11-breakpoint-trend/`（devices / warnings × 1440×900、1366×768 + 覆盖层长数据）。
