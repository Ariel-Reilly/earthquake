# Phase 17 · 材质数字锁死 + 阈值单位校准 + B1 前两页（Analytics / Workbench）

> 日期：2026-12-12 · 基线提交 `9030c2b`（tag `v5.13-height-shell`）
> 本轮**没做**的事：没碰 AiResults / AiTaskManage；没推送远端；没改后端业务口径（只新增一个只读端点和 4 条单测）。

---

## 0. 一句话结论

- **材质三列**：七页同口径 = 静态 **14** / 自声明 `data-tier="m2"` **12** / computed **11**；`14 = 12 + 2`，
  多出的 2 个是加载/错误态占位容器（运行时不渲染），`.card` 残留 **0**。
- **6 → 12 不是新增标记，是审计范围从 3 页扩到 7 页**（6 + 新增四页的 6）。
- **阈值单位**：`--hero-h` 的 48px 档唯一触发条件写死为 `@container page (height < 700px)`（页面外壳容器高，CSS px）；
  1366×768 实测命中，主角区高度 **48px**（截图已标注）。
- **B1 前两页**：Analytics 材质 **16 → 3**、Workbench **4 → 3**，两页四视口闸门 **8/8 PASS**，零裁切、零横向溢出。

---

## 1. 材质三列拆解（先出数，不改代码）

### 1.1 逐页拆解（`scripts/lib/card-scan.mjs`，与 computed 审计同口径）

| 页面 | 静态 M2 | 已标记 `data-tier="m2"` | `.card` 残留 | 其他静态材质 | computed | 备注 |
|---|---:|---:|---:|---:|---:|---|
| Overview | 2 | 2 | 0 | 0 | 2 | 另有 2 个 `data-tier="m5"`，不计入 M2 |
| Devices | 3 | 2 | 0 | 1 | 2 | 隐藏的 `.panel.loading-container` |
| Warnings | 3 | 2 | 0 | 1 | 2 | 隐藏的 `.panel.warning-load-error` |
| ConfirmationWorkbench | 1 | 1 | 0 | 0 | 1 | — |
| Emergency | 2 | 2 | 0 | 0 | 2 | — |
| SystemMonitor | 1 | 1 | 0 | 0 | 1 | — |
| HazardsList | 2 | 2 | 0 | 0 | 1 | `queue-panel` 运行时判据未成立（填充/描边未达标） |
| **合计** | **14** | **12** | **0** | **2** | **11** | 差值 3 = 2 个隐藏占位 + 1 个未达 computed 判据 |

### 1.2 自声明从 6 涨到 12 的来源

**不是新增了 `data-tier`，是统计范围变了。**

- Phase 15 只审 3 页：Overview 2 / Devices 2 / Warnings 2 = **6**；
- Phase 16 扩到 7 页，新增 Confirmation 1 / Emergency 2 / SystemMonitor 1 / HazardsList 2 = **+6**；
- 6 + 6 = **12**，且七页的标记在其他提交里一个没动（`git log -S 'data-tier="m2"'` 与逐提交计数一致）。

### 1.3 `.card` 是否计入每页 ≤3 的预算

**计入。** 口径：`页 M2 = data-tier="m2"（去材质类排除后）+ 未标记的卡类兜底（含 `.card` / `.card.reveal` / `.card-panel`）`。
理由：`.card` 是**旧类名兜底**，如果把它排除在预算外，就等于「只要不改类名，材质就能无限加」。

因此不另开「影子口径」，报告只保留一列拆分：**静态 M2 = declared + .card + legacy 兜底**，三者相加即预算分子。

### 1.4 已改造三页的 `.card` 残留

**七页全部为 0**（本次复扫），不是「三页为 0」。逐页 grep `class="…card…"` 命中：

- Overview / Devices / Warnings：0 处 `.card` / `.card.reveal`；
- 另外四页：0 处。

也就是说这句话从「已改造三页应为 0」升级成「**全站 7 个已改造页为 0**」。

---

## 2. 阈值单位校准（已写进规范）

### 2.1 落文位置：`design-system/disasterguard/AMBIENT-GLASS.md` §13.4 / §13.8.1

新增一条**硬规则**：「任何阈值不得写裸数字，必须同时写明**测量对象 + 单位**」。
本节单位统一 CSS `px`，禁止把「视口高」与「外壳容器高」混称「屏幕高度」。

| 阈值 | 校准后的写法（测量对象 + 单位） |
|---|---|
| 固定层预算 | 固定层元素高度（CSS px）≤ 视口高（`dvh`→px）− 240px 列表可视区下限 |
| 列表下限 | 列表容器可视高度（CSS px）≥ 240px |
| `--hero-h` | 主角外壳元素高度（CSS px）：`clamp(160px, 100dvh − 700px, 240px)`，160/240 是外壳元素高度上下限，700 是视口高基数 |
| 矮屏 48px 档 | 唯一触发条件 **`@container page (height < 700px)`**：页面外壳容器高（CSS px）< 700px |

### 2.2 为什么二选一选容器查询

`@media (height < 700px)` 量的是**视口高**，而页面可用高 = 视口高 − 顶栏 − 页面内边距，
两者相差 72–96px。同一台 1366×768 机器，侧栏折叠与否、有无提示条都会改变可用高，
视口断点会把「明明放得下」的页面降级。容器查询量的正是**外壳容器**，与 `--hero-h` 的
计算基（`100dvh` 减固定栈）同源，所以规范只允许 `@container page`，
并在 §13.4 明确写了「不得写成 `@media (height < 700px)`，也不要写成『视口高 < 700px』」。

### 2.3 1366×768 实测：命中 48px 档

- 实测命令：`node scripts/dev/b1-two-pages.mjs --only=annotate`
- 实测值：`hero 实测高度 = 48px`，`data-hero-form=trend`
- 证据截图：`docs/screenshots/2026-12-12-b1-two-pages/analytics.1366.hero-annotated.png`
  （红框 + 红标「主角区 48px (@container page height<700px 命中)」）
- 对照：同一页 1440×900 = **200px**、1920×1080 = **240px**（见 §4 四视口表）

---

## 3. 离线备份（本轮开工前）

| 项 | 值 |
|---|---|
| 命令 | `git bundle create ../disasterguard-9030c2b.bundle --all` |
| 路径 | `E:/Projects/disasterguard-9030c2b.bundle` |
| 大小 | **92M** |
| 提交数 | **385**（`git rev-list --count --all`） |
| 校验 | `git bundle verify` → `is okay` / `The bundle records a complete history.` / `hash algorithm: sha1` |

推送远端**不在本轮**。

---

## 4. B1 前两页

### 4.1 AnalyticsPage（数据分析 · AI 综合分析）

**前后材质**

| 项 | 前 | 后 |
|---|---:|---:|
| 静态 M2 | **16** | **3** |
| 其中 `data-tier="m2"` | 0 | 3（主 Tab 指标带 / AI 排行卡 / 巡检 Tab 指标带） |
| `.card` 残留 | 0 | 0 |
| 4 个 `.chart-card` | 4 | 0（改 `.chart-card.is-group`，去材质但保留类名） |
| 4 张 `.stat-card` | 4 | 0（合并为一条 `.stat-strip` 四格） |
| 4 张 `.heatmap-card` | 4 | 0（改带内强度条形行） |

**结构**

```
.page-shell（container: page / size）
├─ .analytics-tab-bar                     不动层
├─ .stats-grid.stat-strip[data-tier=m2]   指标带（M2 #1）
├─ .hero-chart                           主角：近 7 个月预警触发（无材质）
└─ .content-grid.dg-scroll[data-scroll=main]   唯一滚动层
   ├─ section.panel.warning-panel.analytics-panel[data-tier=m2]  AI 排行（M2 #2）
   ├─ section.panel.system-panel.is-group      预警类型分布
   ├─ section.panel.warning-panel.is-group     月度巡检完成数
   └─ section.panel.system-panel.is-group      区域风险热力 + 关联隐患点
```

**主角**：`HeroChart` 绑 `charts.riskTrend`（后端按月 `GROUP BY`，缺失月补 0 = 真实 0）。
形态由量级决定：7 个点 → `trend`；真库全 0 → `empty`（**不画 0 线**，见空态截图）。

**减法清单与信息去向**

| 减少的实例 | 前 → 后 | 信息去向 |
|---|---|---|
| 4 × `.stat-card` | 4 → 0 | 合并为 `.stat-strip` 四格 `stat-cell`，四个字段与数值一字不改 |
| 4 × `.chart-card` | 4 → 0 | 保留类名、去材质（`.is-group`）；四块图仍在原位置，只是不再套一层白卡 |
| 2 次图表嵌套 | 4 图分 2 卡 → 4 图直排 | 每块只剩「标题 + 图」，无信息丢失 |
| `.risk-map` 风险区域图 | 1 → 0 | **删除**：x/y 由后端按数组下标合成（`x=10/50` 硬编码），不是真实地理配准，属"假图"；同一份数据改由「区域风险热力」的强度排序表达（region/level/intensity 三字段全保留） |
| `deviceTrend` 设备上报量 | 1 → 0 | **删除**：后端是 `device_metric` 按月上报**条数**，旧标签却写「近 12 周在线率」（标签错、量纲错），主题也与风险分析无关；设备侧趋势由设备页主角图（24h 在线率）承担 |
| 4 × `.heatmap-card` | 4 → 0 | 改「区域强度条形行」：`region · 强度条 · 等级 · 数值` 四列，读法从"色块大小"变成"排序 + 数字" |

**数据修正（顺手修的，都在本轮文件里）**

1. 月度巡检/预警类型的**条数**旧实现直接写进 `height: X%`（8–17 条贴在底部、22 条撑破容器）→ 改为按峰值归一 + 右侧标真实值；
2. `巡检覆盖率` 的数据来源备注改成三态：无值「暂无巡检统计」/ 有模拟值「演示数据 · 待接入真实统计」/ 真值「AI 巡检报告」；
3. 巡检 Tab 的 `<Loader2>` 图标此前**未 import**（Vue 会报 `Failed to resolve component`）→ 补上。

**四视口闸门（`reports/b1-two-pages.txt`）**

| 视口 | 可见 M2 | computed | 主角 | 固定层 | 上限 | 滚动层高 | 裁切 |
|---|---:|---:|---|---:|---:|---:|---:|
| 1920×1080 | 2 | 2 | trend 240px | 524 | 840 | 532 | 0 |
| 1440×900 | 2 | 2 | trend 200px | 484 | 660 | 392 | 0 |
| 1366×768 | 2 | 2 | trend 48px | 332 | 528 | 412 | 0 |
| 1024×768 | 2 | 2 | trend 48px | 341 | 528 | 411 | 0 |

**图**（`docs/screenshots/2026-12-12-b1-two-pages/`）
`analytics.1440.glass.png` · `analytics.1440.ios.png` · `analytics.1366.glass.png`
＋ `analytics.1440.glass.empty.png`（空态：主角写「当前窗口无预警触发记录」，四块全空态）
＋ `analytics-report.1440.glass.png`（巡检报告 Tab：演示数据横幅 + 指标带 + 4 图）
＋ `analytics.1366.hero-annotated.png`（48px 档标注）

**一句话**：这页的主角是**近 7 个月预警触发趋势**；评委第一眼该看指标带第 1 格「AI 整体风险评分 92/100」，
第二眼顺着趋势线看近三个月是否抬头。

### 4.2 WorkbenchPage（我的工作台）

**前后材质**

| 项 | 前 | 后 |
|---|---:|---:|
| 静态 M2 | **4** | **3** |
| 其中 `data-tier="m2"` | 0 | 3（身份栏 / 今日概况 / 我的队列） |
| `.ref-panel` 实例 | 3 | 2（「今日任务」并入「我的队列」第二段） |

**结构**

```
.page-shell.ref-workspace（grid: 2 列 / 2 行，container: page / size）
├─ header.ref-pagehead                     不动层
├─ aside.ref-rail[data-tier=m2]            左：我是谁 / 待我处理 4 数 / 快捷入口
└─ .ref-workspace__main.dg-scroll[data-scroll=main]   右：唯一滚动层
   ├─ .ref-summary（深绿摘要条，无材质）
   ├─ .hero-chart                          主角：我的待办清单（无材质）
   ├─ section.ref-panel[data-tier=m2]      今日概况（4 瓦片 + 今日/本周切换）
   └─ section.ref-panel[data-tier=m2]      我的队列（待我处理 4 行 + 任务明细）
```

**主角**：`HeroChart` 绑 `/api/todo/status-stats`（新增只读端点，`user_todo` 一次 `GROUP BY status`）。

| 环境 | 状态类别数 | HeroChart 形态 | 截图 |
|---|---:|---|---|
| 真库（只有 `PENDING`） | 1 类 | `single`：大字 **4 项** + 「待处理 · 清单内共 4 项」 | `workbench.1440.glass.png` |
| demo（4 类） | 4 类 | `bar`：待处理 12 / 已完成 12 / 已取消 8 / 已逾期 8 | `workbench.1440.glass.demo.png` |
| 空表 | 0 类 | `empty`：当前没有待办 | `workbench.1440.glass.empty.png` |

**为什么不是占比图**：真库只有 1 类，饼/环/堆叠占比在 1 类时恒等于 100%，属于"用图形说一句废话"；
4 类时才自动升级分类条（判定在 `utils/heroForm.js`，单测覆盖）。

**「待我处理 6 项」与「清单 40 项」不是同一件事**（标题已写明口径）

- 摘要条「待我处理」= 跨模块待办（待确认事件 + 待审批 + 待处理预警 + 进行中应急），来自 `/api/todo/summary`；
- 主角图「我的待办清单」= `user_todo` 表按状态计数，来自 `/api/todo/status-stats`；
- 两者口径不同，标题写「我的待办清单」而不是「待办状态分布」，避免读者把 6 和 40 当同一件事。

**合并与信息去向**

| 减少的实例 | 前 → 后 | 信息去向 |
|---|---|---|
| `section.ref-panel`（今日任务） | 3 → 2 | 并入「我的队列」第二段（同卡片内 1px 分隔线 + 段头），行结构、字段、跳转全保留 |
| 待办「4 分类」重复展示 | 2 处 → 2 处（保留） | 左栏「我的数」+ 右栏「我的队列」是参考版式的刻意重复：左看总量、右点进去处理 |
| 主角图 | 0 → 1 | 新增，无材质（画在页面底色上），占的是腾出来的第 3 个 M2 槽 |

**四视口闸门**

| 视口 | 可见 M2 | computed | 主角 | 固定层 | 上限 | 滚动层高 | 裁切 |
|---|---:|---:|---|---:|---:|---:|---:|
| 1920×1080 | 3 | 3 | single 104px | 135 | 840 | 921 | 0 |
| 1440×900 | 3 | 3 | single 104px | 135 | 660 | 741 | 0 |
| 1366×768 | 3 | 3 | single 104px | 135 | 528 | 609 | 0 |
| 1024×768 | 3 | 3 | single 104px | 127 | 528 | 625 | 0 |

**图**：`workbench.1440.glass.png` · `workbench.1440.ios.png` · `workbench.1366.glass.png`
（＋ `.demo` / `.empty` 各一张作为形态升级与空态证据）

**一句话**：这页的主角是**待我处理的积压**；评委第一眼该看摘绿色摘要条的「待我处理 6 项」
与紧跟着的主角图「我的待办清单 4 项」——一个是跨模块急件，一个是我自己的清单。

### 4.3 本轮闸门汇总

| 闸门 | 结果 |
|---|---|
| `npm run test`（Vitest） | **381 / 381**（43 文件；新增 `b1HeroSeries.spec.js` 7 条） |
| `node scripts/dev/b1-two-pages.mjs` | **8 / 8 PASS**（2 页 × 4 视口，判据 a–f + 0 裁切） |
| `npm run check:viewport-lock` | **12 / 12 PASS**（3 页 × 4 视口，未回归） |
| `npm run check:tier-markers` | markerMismatch **0** / cellOrphan **0**（全站 22 个 data-tier） |
| `npm run check:card-budget` | Analytics **3/0 = 3**、Workbench **3/0 = 3**（改造前 16 / 4） |
| `npm run check:chart-tokens` | 13 种在用令牌全部有 `:root` 兜底 |
| `npm run check:kpi-paged` | 无未登记命中（8 条豁免均为既有登记） |
| `npm run check:spec` | 硬冲突 **0** 组 |
| `npm run check:sfc` | 141 / 141 组件通过 |
| `npm run check:design` / `check:copy` | 通过（见 `reports/`） |
| `npm run lint` / `lint:css` / `format:check` | 全通过 |
| `npm run build` | 通过（15.0s） |
| 后端 `mvn -o -DskipTests compile` | 通过 |
| 后端 `mvn -o -Dtest=TodoStatusStatsTest test` | **4 / 4** |

### 4.4 本轮新增 / 修改文件

**新增**
- `frontend/src/utils/b1HeroSeries.js`（+ 单测 `src/__tests__/b1HeroSeries.spec.js`）
- `frontend/scripts/dev/b1-two-pages.mjs`（四视口闸门 + 三态截图 + 主角标注）
- `backend/.../todo/TodoStatusStats.java`（+ 单测 `TodoStatusStatsTest.java`）
- `frontend/reports/b1-two-pages.txt` / `.json`
- `docs/screenshots/2026-12-12-b1-two-pages/`（10 张）

**修改**
- `frontend/src/views/data/AnalyticsPage.vue`（重排 + 减法 + 主角）
- `frontend/src/views/system/WorkbenchPage.vue`（锁定 + 合并 + 主角）
- `frontend/src/components/chart/HeroChart.vue`（single/empty 高度与文案去重；`.hero-chart-note` 收进组件）
- `frontend/src/components/common/AnalyticsSkeleton.vue`（骨架与新版式同构 + 主角位占高）
- `frontend/src/services/dashboardApi.js`（新增 `getTodoStatusStats`）
- `backend/.../todo/TodoCenterController.java`（新增 `GET /api/todo/status-stats`）
- `frontend/scripts/dev/warning-fixture-server.mjs`（B1 两页夹具 + `data/demo/empty` 三态 + 巡检报告；AI 等级改英文档位）
- `frontend/design-system/disasterguard/AMBIENT-GLASS.md`（§13.4 阈值单位、§13.8.1 D 判据、新增 §13.9 五条硬约束）

---

## 5. 遗留 / 停点

1. **B1 剩余 4 页未开工**：AiResults、AiTaskManage（原计划 2+2），等确认。
2. **巡检报告 Tab 的 4 张图仍是占位级**（浮点 + 一条基线，没有连线），本轮只改了它的 KPI 带与滚动契约；
   要变成真图表需要单独一轮（数据是真的、画法不是）。
3. **真库验证未做**：本机 PostgreSQL 服务需要管理员权限启动、`pg_ctl` 被沙箱拒绝，因此
   两页的运行时验证走**夹具**（形状与后端 DTO 逐字段对齐，响应头 `X-DG-Fixture: 1`）。
   后端 `TodoStatusStats` 这条链路只验到「编译 + 纯函数单测 4/4」，**未在真实 `user_todo` 上跑过 SQL**。
4. **`check:card-budget` 仍有 18 项历史违规**（AiResults 4、AiTaskManage 之外的其它 12 页），不在本轮范围。
5. **`.is-group` 的全局材质重置只在 `html[data-skin='glass']` 内**：本轮两页已在**页面作用域**补齐非玻璃态清材质，
   其它页关掉玻璃皮肤仍会「长回一张卡」，建议下一轮把它提到全局。
