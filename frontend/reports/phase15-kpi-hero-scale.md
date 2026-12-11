# Phase 15 — KPI 全量口径 / 形态×高度二维降级 / demo 新鲜度 / Overview 单页标杆

> 承接 DeepSeek 会话中断前的六项要求（2026-12-12 00:43 指令）。本轮把中断处补齐并跑完闸门。
> 工程正本：`E:\Projects\DisasterGuard`。所有数字都是本轮实测，未实测的项在「遗留」里单独标注。

## 结论一句话

六项全部落地：KPI 取全量统计接口（三页截图脚本自带自洽断言，页面数字 == 接口值）、主角图形从「一维形态」升到「形态 × 高度」二维降级、demo 数据改滚动窗口并配套新鲜度检查、Overview 的 M2 从 15 降到 **2**、12 组视口闸门与 41 项骨架门禁全绿。另外本轮实测抓出两个**闸门测不出**的可读性缺陷（矮屏 4 行条形被压成 48px、预警详情区在矮屏裁切），已修复并附前后证据。

---

## 一、KPI 全量口径（按模式修，不按单页修）

### 1. 全站扫描命中清单

扫描口径：指标带 / KPI 卡里的数字，凡是来自**分页数组**（`devices`、`tasks`、`queue.items` 等）的 `filter().length` / `.reduce` 都算命中。

| # | 位置 | 写法 | 是否指标带 | 处置 |
|---|---|---|---|---|
| 1 | `DevicesPage.vue:37-40` | 在线/离线取 `/api/devices/stats` | 是 | 本轮前已改为全量接口 |
| 2 | `DevicesPage.vue:42,44` | `aiCriticalCount` / `aiAttentionCount` = `devices.value.filter(...).length` | 是（AI 健康两格） | **遗留**：后端无 AI 健康聚合接口，仍按当前页统计（DEBT-KPI-PAGED-AI） |
| 3 | `OverviewPage.vue:104-106` | 设备/预警取 `/api/devices/stats`、`/api/warnings/stats` | 是（四格指标带） | 已改全量 |
| 4 | `FieldInspectionPage.vue:285-287` | `pending/inProgress/done = tasks.filter().length` | 是 | **遗留**：后端无巡检统计接口（DEBT-KPI-PAGED-INSPECT） |
| 5 | `DataSyncPage.vue:136-138` | `s?.runningTasks ?? all.filter().length` | 是 | 已优先后端统计，数组仅兜底 |
| 6 | `ConfirmationWorkbenchPage.vue:51` | `pendingCount` = `queue.items.filter().length` | 是 | 后端 `queue.pending` 已有，可作为下一步替换点（未改，避免与 B1 撞车） |
| 7 | `OtaManagePage.vue:110-111` | `running/failed` 计数 | 否（仅详情步骤展示） | 不属指标带，不改 |

### 2. 后端统计接口

`GET /api/devices/stats`（`DeviceController:52` → `DeviceService:82`）返回 `{total, online, offline}`。

真库实测（`disasterguard_verify`，demo 数据 96 台 + 8 台历史设备）：

```
{"code":0,"data":{"total":104,"online":65,"offline":39}}
```

比对上轮任务书里的「65/31」：65 是 demo 在线数，31 是 demo 离线数；总数 104 含 8 台非 demo 设备，所以离线是 39（31 + 8）。**卡片必须显示 65/104，不是 65/96。**

### 3. 截图脚本的自洽断言（本轮新增）

`frontend/scripts/dev/shot-hero-forms.mjs` 在拍照前拉 `/api/devices/stats`、`/api/warnings/stats`，把页面指标带数字与之比对，不一致直接 `exit 1` 并打印两侧。

本轮补充两点：
- Overview 的「在线监测设备」是 `65/104` 这种比值文案，旧解析把整串去非数字得到 `65104` → 改为**取第一段数字**（分子）。
- 同时断言**分母**（`/` 后的总数）等于接口 `total`，避免「分子对了、总数还是截断数组长度」。

本轮三次采集全部通过：

```
✓ KPI 自洽 [overview/在线监测设备]：页面 65 == 接口 65
✓ KPI 自洽 [overview/当前预警事件]：页面 327 == 接口 327
✓ KPI 自洽 [devices/在线设备]：页面 65 == 接口 65
✓ KPI 自洽 [devices/离线设备]：页面 39 == 接口 39
✓ KPI 自洽 [warnings/未闭环预警]：页面 327 == 接口 327
（真库：0 == 0、4 == 4、8 == 8 同样通过）
```

---

## 二、形态 × 高度：从一维降级改为二维表

### 1. 常量表（`src/utils/heroForm.js`）

```
full     ≥ 200 点  全量呈现，铺满主角高度
compact  80–200 点 全量呈现（heat 折叠到近 6h）
sparse   < 80 点   折叠 / 换更省空间的形态

trend/step : full=全量  compact=全量  sparse=48px sparkline
heat       : full=4×N   compact=近6h   sparse=转 bar（不得压缩成不可读格子）
bar        : full=全分类 compact=全分类 sparse=top3+其他
```

`resolveHeroScale(form, profile)` 返回 `{form, tier, collapse, foldCount}`；渲染层（`HeroChart.vue`）只按返回值画，不再自己判断。

### 2. 单测

`src/__tests__/heroForm.spec.js` 共 13 条，其中二维部分 5 条覆盖「每形态三档 + 空态/单值无高度概念 + 阈值同源（200/80）」，断言的是**选出的形态与折叠点数**，不是快照。

### 3. 实测结果与一处必须说清的语义分歧

demo 数据下 Overview 的主角是 **bar（4 行分类条）**，不是热力：

```
overview [demo] form=bar heat=0x0 bars=4
```

原因：Overview 的主角窗口是「近 24h 按小时」，只有 **24 个时间桶**；按你给的表，heat 的点数 `<80` 走 sparse → 转 bar。

也就是说：**只要判据取「时间桶数」，24h 窗口永远不可能出热力**（要 ≥200 桶得 8 天以上）。两种口径的后果不一样：

| 判据 | 24h × 4 分类的结果 | 说明 |
|---|---|---|
| 时间桶数（本轮实现，`pointCount = labels.length`） | `<80` → 转 bar | 热力在 24h 窗口不可达 |
| 格子数（4×24 = 96） | `80–200` → compact「折叠近 6h」 | 24h 只剩 6 列，丢 18 小时 |

你原文写「heat：≥200 全量 4×96」，字面看 96 列 < 200，与「全量」自相矛盾，两种读法都会把 24h 热力降级。**本轮按「时间桶数」实现并如实标注，没有擅自改阈值**（你此前明确要求不动阈值）。要恢复「demo 出热力」，需要你二选一：

- A. heat 的判据改成格子数，且 compact 档的「折叠近 6h」解释为**按 6 小时聚合**（而不是只留最近 6 小时）；
- B. 保持现表，Overview 主角窗口扩到 7 天（168 桶，落在 80–200 → 折叠），代价是「24h 新增预警」这个语义要改标题。

### 4. 本轮抓出并修掉的可读性缺陷（闸门测不出）

**缺陷 A：矮屏把 4 行条形压成 48px。** `styles.css` 的矮屏规则是 `.hero-chart { --hero-h: 48px }`，本意只服务于「单序列趋势条」，但 bar/heat 也被压到 48px。1366×768 实测主角区高度 = 48px，4 行条形只剩 1.5 行可见，标签消失、数值浮在右侧：

```
修复前：.hero-chart height=48px  → 4 行条形互相重叠、被裁切
修复后：.hero-chart height=132px → 4 行完整（标签/条形/数值都在）
```

修法：矮屏降级**只对 `trend` / `step`** 生效；`bar` / `heat` 保底 `--hero-h: 132px`（≈4 行 × 25px + 30px 标题），并在 `HeroChart.vue` 里删掉「矮屏隐藏条形标签」的规则——隐藏标签等于把可读性问题藏进 CSS。

**缺陷 B：预警详情区在矮屏裁切。** 视口闸门 e) 断言在 1366×768 / 1024×768 报 FAIL（`scrollHeight` 384 vs `clientHeight` 334 / 371）。真实数据比 fixture 多字段，详情列高度只有 332–371px。修法：新增 `@container system-panel (height < 420px)` 档——操作区压成单行、概要块内边距收紧、字段收到 3 行（其余在「全部字段」覆盖层里）。修后 332/332、371/371，闸门 12/12。详情列在矮屏少显示一行字段，**信息不丢**（覆盖层承载）。

---

## 三、demo 数据集：滚动窗口 + 新鲜度检查

- `scripts/demo/seed-demo.mjs` 全部时间锚点改成**相对 now**（设备 `last_report_at`、metric 7×24 桶、预警 7 天昼夜加权 + 3 次尖峰、待办截止时间），重跑幂等（`source='demo'` 先删后写）。
- `scripts/demo/data-freshness.mjs`（`npm run data:freshness`）：最新 metric 桶距今 > 2h 或在线设备上报距今 > 2h → **exit 1** 并提示重跑 seed；5 分钟为软提示。
- 为什么必须有这一步：后端有个每 60s 的离线检查器，会把「在线但 5 分钟未上报」的设备打回离线；seed 与演示之间隔久了，65 台在线会变成 0，评审会以为功能没接数据。本轮实测就踩到过（隔 4 分钟后在线从 65 掉到 45）。

实测输出：

```
[data:freshness] demo 设备 96 台
[data:freshness] 最新 metric 桶距今 0.31 小时（硬上限 2h）
  ✓ 新鲜
  ✓ 在线设备上报距今 0.1 分钟，保鲜正常
```

**演示/答辩前固定三步：`seed:demo` → `data:freshness` → 截图。**

---

## 四、截图脚本：视口可换 + 自洽断言

`shot-hero-forms.mjs` 新增两个参数（默认值不变，历史证据口径 1440×900 不受影响）：

```
SHOT_W / SHOT_H   换视口，文件名与报告都带视口后缀（overview-demo.1366x768.png）
SHOT_PAGES        只拍指定页（逗号分隔）
```

截不出图的三种情况会直接拒绝运行：后端身份头缺失（fixture 冒充）、`SHOT_SET=demo` 但后端 `demo=false`（反之亦然）、KPI 自洽失败。

---

## 五、Overview 单页标杆

### 1. 结构与数字

- 固定层：视图切换 + 四格指标带（`data-tier="m2"` + 格内 `.is-cell`）+ 主角图（HeroChart，无 panel / 无 data-tier / 无材质）。
- 唯一滚动层：`[data-scroll="main"]`（地图 + 侧栏 + 底部面板），sticky 为地图卡区头。
- 列切换：`@container page (width < 980px)`，仍只有两态。

**M2：15 → 2**（`check:card-budget` 实测 `OverviewPage.vue 2 / 0 = 2`）。减法遵守「实例可减、语义类名不删」，被减实例的信息去向：底部面板并入唯一滚动层、辅助卡内容进详情/列表，未出现「信息无处可去」的强删。

全站口径随之变化：51 页 / 125 个实例 / **M2 超预算 15 页**（上一轮 16）。

### 2. 这页的主角是什么

> **「近 24h 新增预警」——打开综合态势先回答「比刚才更危险吗」，而不是「有多少个灾害点」。**
> 评委第一眼该看的是主角图右上角的「共 4 起 · 峰值 2 起/小时」（demo 下「共 77 起 · 峰值 14 起/小时」），四格指标降到 24px 让位。

### 3. 截图（`docs/screenshots/2026-12-12-hero-adaptive/`）

| 文件 | 数据 | 形态 | 关键数字 |
|---|---|---|---|
| `overview-demo.1440x900.png` | 演示 | bar（4 行） | 5 / 65·104 / 327 / 20.0% |
| `overview-demo.1366x768.png` | 演示 | bar（4 行，132px） | 同上 |
| `overview-real.1440x900.png` | 真库 | step（47 点） | 5 / 0·8 / 4 / 20.0% |
| `overview-real.1366x768.png` | 真库 | step | 同上 |
| `devices-demo.1440x900.png` | 演示 | trend（24 点） | 65 / 39 |
| `devices-real.1440x900.png` | 真库 | empty「24h 无在线率上报」 | 0 / 8 |
| `warnings-demo.1440x900.png` | 演示 | 手写趋势（24 点） | 327 |
| `overview-demo.1366x768.hero-zoom.png` | 缺陷 A 修复前的裁剪证据 | — | — |

真库与 demo 的两套图是**同一份代码、同一视口、同一脚本**采的（中途只切换数据：`seed:demo:purge` + 重启后端 → 拍真库 → `seed:demo` + 重启后端口 → 拍 demo），不是拿旧图凑对照。

---

## 六、闸门实测

| 项 | 命令 | 结果 |
|---|---|---|
| 单测 | `npx vitest run` | **371 / 371（42 文件）** |
| 视口锁定 | `npm run check:viewport-lock` | **12 / 12 PASS**（3 页 × 1920/1440/1366/1024） |
| 骨架门禁 | `npm run verify:skeleton` | **41 / 41 PASS** |
| 标记一致性 | `npm run check:tier-markers` | markerMismatch 0 / cellOrphan 0 |
| 卡预算 | `npm run check:card-budget` | 51 页 / 125 实例 / 超预算 15 页（report 模式不阻断） |
| 组合门禁 | `npm run check:all` | tokens / sfc / design / copy 全过 |
| 静态检查 | `eslint src/` · `stylelint` · `prettier --check` | 0 / 0 / 全部符合 |
| 构建 | `npm run build:safe` | ✓ built in 17.79s |

顺带清掉 `format:check` 的 6 个未格式化文件（`heroForm.js`、`stepTrend.js`、`kpiStatsContract.spec.js` 等，都是上一轮新增未 format 的），只跑 `.js`，**没有对 `.vue` 跑 prettier**（会把内联 `@click="a; b();"` 拆行导致模板编译失败，此坑已记在上一轮报告里）。

---

## 七、遗留 / 未做（不冒充实测）

1. **heat 阈值语义待你拍板**（见 §二.3）。当前实现：时间桶数判据，24h → bar，热力在 24h 窗口不可达。
2. **Warnings 主角仍是手写 SVG**（`WarningsPage.vue:735`，无 `data-hero-form`），所以二维降级对它不生效。登记 `DEBT-HERO-WARNINGS-LEGACY`；本轮未迁移，避免与 B1 改造混在一起。
3. **两处分页派生 KPI 未修**：`DevicesPage` 的 AI 健康两格（无后端聚合）、`FieldInspectionPage` 的巡检三格（无后端统计接口）。需要各补一个后端聚合接口才能一次修净，本轮只登记不改半截。
4. **computed 材质审计未重测**：本轮改动全是布局与数据口径，未新增材质实例；但「6 页 computed 材质 = 9」仍是 12-11 的基线，没有随本轮重新实测（需要再跑 `audit-computed-six-pages.mjs`）。
5. **375 宽 Warnings 横向溢出**（`DEBT-MOBILE-375-OVERFLOW`）仍未修，最宽元素是列表区头 380。
6. **未提交 git**：本轮改动都在工作区（含 DeepSeek 之前的大量未提交改动），按惯例等你确认后再提交。

---

## 八、停点

Overview 做完了，按你的停点要求停在这里，B1 剩下 4 页（Analytics / AiResults / Workbench / AiTaskManage）未动。等你两件事：heat 阈值口径二选一、以及是否把 Warnings 主角迁到 HeroChart。

后端 / PG / dev server 本轮验证用的进程在报告生成后已停止，端口释放。
