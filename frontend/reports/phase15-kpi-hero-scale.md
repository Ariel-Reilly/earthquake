# Phase 15 — heat 判据改写 / Warnings 迁 HeroChart / 离线与 demo 解耦 / KPI 全量聚合

> 承接 2026-12-12 02:00 指令（两个拍板项 + 三件收尾），B1 剩余 4 页未动。
> 工程正本：`E:\Projects\DisasterGuard`。所有数字为本轮实测；没做到的写在「遗留」。

## 结论先行

- heat 的「≥200 点」判据作废，改为**像素可读性判据**（分类 ≥3 + 时间桶 ≥12 + 格子 ≥8px），列数超上限按 6h/12h **聚合而非截断**。Overview 24h 窗口保持不动，demo 下出 **heat 4×24**（1440 / 1366 各一张图）。
- Warnings 主角从手写 SVG 迁到 `HeroChart`，参与同一套二维降级；矮屏现在是「48px 趋势条」，与旧的「整块平滑折线」不同（见 §2.3）。
- 离线检查器只改 `source != 'demo'` 的设备；demo 设备状态只由 seed 决定，配 2 条 JUnit 用例 + freshness 基准偏差告警。
- 后端补两个全量聚合接口（AI 健康、巡检状态），两处指标带改取接口；指标带分页统计扫描器上线，8 处命中全部登记（5 条债务、3 条已确认非 KPI）。
- 顺带修掉 3 个「截图才看得出来」的真缺陷：图表令牌缺兜底导致非玻璃皮肤下主角图**只剩空框**、sparkline 只压 svg 不压容器导致大片空白、Warnings 主角用列表第一页算 24h 导致 0 起。
- 7 个阶段提交 + tag `v5.12-hero-adaptive`；工作区干净。闸门：vitest 374、视口 12/12、骨架 41/41、build 12.86s。

---

## 一、heat 判据改写（作废「≥200」）

### 1.1 新判据

```js
// selectHeroForm(profile, metrics)
heat: categoryCount >= 3 && pointCount >= 12 && metrics.fits
// metrics.fits = cellWidth >= 8px && rowHeight >= 8px（可用宽高实测，非估算）
```

- 列上限 `floor(可用宽 / 8)`；超上限按 `resolveHeatAggregation` 聚合：先 6h，不够再 12h，仍不够继续按 12h（**永不截断**，时间轴只能变粗）。
- 聚合后总量守恒：168×4×2 = 1344，聚合到 28 列后 total 仍为 1344（单测断言）。
- 热力高度档改看**格子总数**：4×24=96 格 → compact（132px），4×96=384 格 → full。旧表「稀疏就转 bar」已删除——24h 窗口因此不会再被判成条形图。

### 1.2 单测（`src/__tests__/heroForm.spec.js`，17 条）

用户点名三条 + 一条反向边界：

| 用例 | 断言 |
|---|---|
| 4×24（24 小时 × 4 等级，1058px 画布） | `selectHeroForm` = heat，`cellWidth > 30`、`rowHeight > 8`，矩阵 24 列 |
| 4×168（7 天 × 4 等级） | `resolveHeatAggregation` → `stepHours=6`、28 列；聚合后 total 不变（1344），仍出 heat |
| 4×8（<12 桶） | 不出 heat，退回 bar（格子放得下也没用：8 个时间桶谈不上分布） |
| 4×24 但画布只有 300px | 格子 7.3px < 8 → 不出 heat，退回 bar |

### 1.3 实测截图

| 文件 | 形态 | 结果 |
|---|---|---|
| `overview-demo.1440x900.png` | heat | `heat=4x96`（4 行 × 24 列），格子 ~40×17px，行标签 + 时标（02:00…22:00）齐全 |
| `overview-demo.1366x768.png` | heat | 同上，132px 高，无横向溢出 |
| `overview-real.1440x900.png` | step | 真库 4 起，稀疏 → 阶梯（47 顶点），KPI 0/8 与 4 |

---

## 二、Warnings 主角迁到 HeroChart

### 2.1 改了什么

- 删掉手写 `<section class="hero-chart"><svg>…`（约 30 行内联几何 + `heroTrend` 计算），改用 `<HeroChart>`，`aria-label` 仍是「近24小时新增预警趋势」，`title` 仍是「24h 告警趋势」。
- 序列 = 近 24 小时 × 单序列（无 category）。形态交给规则：非零桶 <12 → step，否则 trend。
- 迁完 `WarningsPage` 里没有第二套画图逻辑。

### 2.2 迁移时踩到的两个坑（都已修）

1. **主角用了列表第一页**：列表 `size=50` 且按 AI 分/等级排序，第一页几乎全是 7 天前的尖峰，算「近 24h」得 0 起（真实 77 起）。改为主角单独取 `size=200` 的窗口数据（`heroWarnings`），与列表分页解耦，失败时退回当前列表并注明「宁少勿假」。
2. **折线根本不可见**：`stroke="var(--chart-1)"` 写在 presentation attribute 里，Chrome 下不生效（computed = `none`）——而 `--chart-*` 又**只**在 `html[data-skin='glass']` 定义，玻璃皮肤关掉时连兜底都没有，于是主角图只剩空框。修法：`styles.css` 的 `:root` 补 chart 令牌兜底（跟随主色/辅助文字色），描边改由 CSS 类控制。

### 2.3 矮屏形态对比（1366 / 1024）

| | 迁移前（手写 SVG） | 迁移后（HeroChart） |
|---|---|---|
| 1440×900 | 200px 高折线，**无论数据稀疏都平滑**（2 起事件也画成曲线） | 78px（sparkline 档）：标题行 + 48px 迷你趋势，不再侵占列表 |
| 1366×768 | 48px 条，仍是平滑折线 | 48px 条，形态由量级选（本数据 trend） |
| 1024×768 | 48px 条，且**非玻璃皮肤下空白**（令牌缺失） | 48px 条，线可见（令牌兜底后） |

截图：`warnings-demo.1440x900.png`、`warnings-demo.1366x768.png`、`warnings-demo.1024x768.png`，KPI 自洽（327）三张都过。

---

## 三、离线判定与 demo 数据解耦

1. `MonitoringDeviceRepository.findOfflineCandidates` 增加 `AND (d.source IS NULL OR d.source <> 'demo')`；`DeviceOnlineChecker` 里再挡一次（双保险 + 防死循环：整批都是 demo 时 break）。实体补 `source` 字段映射。
2. JUnit（`DeviceOnlineCheckerTest`，2 例，`mvn test -Dtest=DeviceOnlineCheckerTest` 通过）：
   - `seed 后 10 分钟再检查，demo 设备仍保持在线` —— 10 分钟前上报的 demo 设备，`save` 与广播均不发生；
   - `真实设备超时仍会被置为离线` —— 反向用例，证明解耦没有把功能一起关掉。
3. `seed:demo` 现在会写 `scripts/demo/.demo-baseline.json`（在线 65/96 + 写入时间）；`data:freshness` 增加一条：在线数偏离基准 >5% 打印 ⚠ 并以 exit 2 告警（不阻断演示，但演示前必须人确认）。

实测输出：

```
[data:freshness] demo 设备 96 台
  ✓ 新鲜（metric 桶 0.86h，硬上限 2h）
  ✓ 在线设备上报距今 0.1 分钟
  ✓ demo 在线数 65/65（偏差 0.0%，阈值 5%）
```

---

## 四、补齐同页剩余分页统计

### 4.1 新接口（与 /api/devices/stats 同级）

| 接口 | 实现 | 实测 |
|---|---|---|
| `GET /api/devices/ai-health-stats` | `ai_device_health` 全表 `GROUP BY health_level` → total/critical/attention/healthy/scored | `total=0`（本机 AI 服务未跑，评分表空） |
| `GET /api/tasks/stats` | `inspection_task` 全表 `GROUP BY status` → total/pending/inProgress/done/byStatus | `total=5, pending=2, inProgress=2, done=1`（已完成1 / 执行中2 / 待处理2） |

分类规则写在服务层一处：pending = `PENDING`/含「待」；inProgress = 含「进行」/含「执行」/`IN_PROGRESS`；done = 含「完成」/`DONE`。（首次实现漏了「执行中」，接口实测发现后补上。）

### 4.2 前端改用接口

- `DevicesPage`：AI 两格取 `/devices/ai-health-stats`；接口失败或 `scored=0`（评分表为空）显示「—」，**不再数当前页**。
- `FieldInspectionPage`：任务四格取 `/tasks/stats`，全为 null 时显示「—」；「异常签到」保留本地（是当前任务记录维度，不是全库概念）。

### 4.3 全站扫描清单（`npm run audit:kpi-paged`，141 个 .vue）

命中 8 处，全部登记（`--gate` 通过，结论打印「无未登记命中；豁免 8 条，其中登记债务 5 条」）：

| 位置 | 判定 | 处置 |
|---|---|---|
| `FieldInspectionPage.vue:295 stats` | 已修（4 格取接口） | 仅剩「异常签到」本地计数，语义非全库 |
| `DataSyncPage.vue:131 stats` | 后端优先，filter 兜底 | 保留，注释说明 |
| `DataSourcesPage.vue:67 stats` | `/datasources` 不分页 → list 即全量 | 保留 |
| `PersonnelManagePage.vue:137 STATS` | **债务** DEBT-KPI-PAGED-PERSONNEL | 人员列表分页，5 格需后端聚合 |
| `ResourceDispatchPage.vue:200 stats` | **债务** DEBT-KPI-PAGED-RESOURCE | 资源列表 size=50，4 格需后端聚合 |
| `AiResultsPage.vue:57/60/63` | **债务** DEBT-KPI-PAGED-AI-RESULTS | B1 剩余页，本批不动 |

---

## 五、提交与重测

### 5.1 提交（7 个 + tag）

```
97eb3b3 refactor(kpi): 指标带取全量聚合 + heat 像素判据 + Warnings 主角迁移（Phase 15）
0a7e0ec feat(chart): HeroChart 运行时自适应 + demo 数据集（Phase 14）
1a39937 refactor(chart): 图表类型学与硬化（Phase 13）
d8f0eda feat(auth): 角色守卫与权限兜底（Phase 11–12）
0f40324 refactor(devices): 设备页主角图 + 24h 在线率全量口径（Phase 9）
d78c064 refactor(audit): 材质预算改标记优先 + computed 实测对照（Phase 8）
fcffc08 refactor(layout): 视口锁定与滚动分层契约（Phase 7）
tag: v5.12-hero-adaptive
```

**分组口径（重要）**：工作区自 12-02 起长期未提交，同一文件在多个阶段被改过（`styles.css` / `WarningsPage` / `OverviewPage` / `DevicesPage`）。本批按**文件归属的首次阶段**分组，不做逐行拆分——逐行拆分的出错风险高于收益，每轮范围由对应 `phaseN-*.md` 报告界定。因此 Phase 15 对 `styles.css` / `WarningsPage` 的改动落在 Phase 14 提交里。

### 5.2 computed 材质审计（三列对照，`reports/computed-material-six.txt`）

| 页面 | 静态 | 自声明 | computed | 说明 |
|---|---|---|---|---|
| Overview | 2 | 2 | **3** | 多出的 1 个是 `.card.reveal`（无 data-tier）：静态扫描按类名兜底未计，computed 判为材质（渐变底 + 20px 圆角 + 毛玻璃） |
| Devices | 3 | 2 | 3 | 自声明少 1（指标带 `is-cell` 不计独立材质） |
| Warnings | 3 | 2 | 3 | 同上 |

结论：**自声明 2 vs computed 3 的不一致如实保留**，不调阈值、不改判据——「声明的是设计意图，实测的是渲染结果」，差额元素已记录。

### 5.3 闸门

| 项 | 结果 |
|---|---|
| vitest | **374 / 374（42 文件）** |
| 视口锁定 | **12 / 12 PASS**（3 页 × 4 视口） |
| 骨架门禁 | **41 / 41 PASS** |
| 指标带扫描 | `check:kpi-paged` 通过（8 豁免 / 5 债务） |
| eslint / stylelint / prettier | 0 / 0 / 全部符合 |
| 后端 | `mvn -o package` 成功；`DeviceOnlineCheckerTest` 2/2 |
| build | `vite build` 12.86s |

---

## 六、遗留（不冒充实测）

1. **24 点序列在 1440 也是 48px sparkline**：按「<80 点 → sparkline」的表，24h×小时（24 点）永远落在稀疏档，设备页 / 预警页主角在 1440 只剩 78px。本轮按表执行并把容器一起收（原先出现「48px 线 + 142px 空白」）。若希望 1440 保留满高主角，需要把 trend 的档位口径从「点数」改成「窗口时长」，这是口径变更，等你定。
2. **3 条 KPI 债务未清**：Personnel（5 格）、ResourceDispatch（4 格）、AiResults（3 格，B1）。前两个需各补一个后端聚合接口，按 2+2 批次做更稳。
3. **AI 健康分布实测为 0**：本机 AI 服务（8001）未启动，`ai_device_health` 为空；接口与降级逻辑已验证，等 AI 服务起来后需复核真实分布非 0。
4. **heat 聚合只有单测**：4×168 的聚合路径没有真实页面数据（Overview 固定 24h），如需现场证明要临时造 7 天窗口。
5. **375 宽 Warnings 横向溢出**（DEBT-MOBILE-375-OVERFLOW）仍未修；骨架门禁 375 只覆盖 h-001 / ota 两页。
6. 本轮验证用的后端 / PG / dev / 浏览器进程在报告完成后停止。

## 七、停点

按指令停在这里：B1 剩余 4 页（Analytics / Workbench / AiResults / AiTaskManage）未动，等你确认后按 2+2 推进。
