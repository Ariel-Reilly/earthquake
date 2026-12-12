# Phase 18 · B1 收口：AiResults 空态 + 监测地图合并（+ 前两页复验）

> 日期：2026-12-12 · 基线提交 `db8a423`（tag `v5.14-b1-analytics-workbench`）· 工作区未提交（提交由 T5 在 Lead 授权后执行）
> 本轮**没做**的事：没碰 `AiTaskManage`（AI 服务不可运行，按停点留待下一轮）；没推送远端；没改 `hardware-sandbox/**` 与 `stash`；
> 没重拍 12:45–12:51 的旧 fixture 截图（见 §9.4 证据口径）。
> 落笔时间 **2026-12-12 19:11**（`+08:00`，T9 修复后定稿）；闸门/截图/探针时间戳均取自最终证据文件，见 §9.4。

---

## 0. 一句话结论

- **四页闸门**：`b1-two-pages` **16/16 PASS**，零裁切、零横向溢出；报告生成 `2026-12-12T11:10:05.490Z`（= `19:10:05`），
  正式截图时间窗 **19:09:09–19:10:05**（`frontend/reports/b1-two-pages.txt` / `.json`，T9 修复后终版）。
- **真机探针**：地图页 **19/19 PASS**（图例 6 行合计 **98** = 接口 top6；无 legend-empty；点位 **702**；zoom **8.04**；
  三 tab stage **588/588/588**；T9 新断言：track tab 下地图舞台仍可见、轨迹覆盖层 absolute 且与舞台同几何、多次往返 canvas 892×588），
  Workbench **10/10 PASS**（摘要条=主角图标题=队列头=左栏 **40**；全员排队 **44** 只在脚注）。
- **真实 PG（用户态）**：`scope=mine` **total=40**、`scope=all` **total=44**，`ΣbyStatus = ΣbyType = total`（40/44）；
  零计数不入表；未认证 **403** 不返回数据；`/api/devices/stats` **104 = 89 + 15**。
- **有偏演示分布**：`user_todo` 状态 **18/12/8/2**（最长/最短 **9 倍**长尾）、创建时间堆在 **4 天**（6/4/7/27）；
  `warning_event` **593**（demo 588 + AI_AUTO 5，月分布 3→406 长尾）；设备类型 **28→2** 长头稀疏尾。
- **`.is-group` 全局上提**：唯一实现在 `frontend/src/styles.css` 顶层 **8214–8230**（不跟随 `data-skin`），`ambient-glass.css` 内副本已删，
  四页页面级材质补丁清零（`!important` 补丁 grep **0 命中**）；`check:skin` 扫描 **235** 个源码文件、违反 **0**。
- **AiResults 空态**：真空态三段说人话（为什么没有 / 什么条件才会产生 / 现在可以做什么）+ 3 个入口；静态 M2 **2**、可见 M2 **2**（≤3）。
- **地图合并**：`DeviceMapPage`（1525 行）删除，`/dashboard/device-map` 改 `redirect` → 监测地图；菜单只剩「监测地图」；
  一页 3 tab（态势总览 / 设备分布 / 轨迹回放）**只切图层不切布局**，固定栈高度三 tab 一致（588/588/588）。
- **闸门测不出的 bug**：本轮真机发现 **3 个**——① `Map` 图标遮蔽全局构造器、② 视野 fit 发生在骨架隐藏期（均已修复）；
  ③ tab 往返异常：**经 T6→T7→T8 三代修复仍未除根（`display:none` 与 OL 异步瓦片渲染竞态），T9 以「地图 DOM 常驻 + 轨迹回放绝对定位覆盖层」根治**，
  真机探针 **19/19 PASS**、两次往返截图均底图满幅（§8.5.3）。
- **检查**：vitest **43 文件 / 381 用例全 PASS**；eslint(src) 0 error、stylelint 0 error；`check:sfc` **140/140**；
  `check:card-budget` B1 四页**静态自声明** M2 **3/3/2/0**（闸门 computed/可见 **2/3/2/0**）、全站 **12 页**历史超预算；
  `check:kpi-paged` 无未登记命中；`check:spec` 硬冲突 **0**。

---

## 1. 本轮范围与停点

### 1.1 用户 7 项要求 → 本轮落点

| # | 用户要求（原文摘要） | 落点 | 结论 |
|---|---|---|---|
| 一 | Workbench：主角图按当前用户过滤；全表排队量不得进「我的」清单；同屏只能有一个“待办”总数，两处数字必须相等 | §2 | PASS（40/40/40/40，44 只作脚注） |
| 二 | Analytics：唯一主角二选一（92 做大 48–56px 且趋势降为伴随条 / 92 降到 24px 并入指标带），报告说明理由；遮标题截图存在 | §3 | PASS（选后者，遮标题试验 + 1366 标注齐全） |
| 三 | 用户态 PG 真实 SQL（T2 负责，前端确认数字来自接口） | §4 | PASS（40/44/104 接口实测，页面读数同源） |
| 四 | 演示分布有偏（T2 核对 seed） | §5 | PASS（18/12/8/2、593 长尾、28→2） |
| 五 | `.is-group` 材质重置上提全局、删页面级补丁；非玻璃皮肤三页截图；规范补条（T3） | §6 + 规范 §9/§13.9 | PASS（四页 `.ios` 齐；`check:skin` 0 违反） |
| 六 | AiResults 真空态说人话 + M2≤3；地图页合并、地图即主角、tab 只切图层、固定栈高度一致；两页四视口闸门 + 各三张图；各一句话主角 | §7 / §8 / §10 | **PASS**：闸门 16/16；tab 往返异常已由 T9 根治（地图常驻+轨迹覆盖层，19/19 探针） |
| 七 | 停点：两页做完停，AiTaskManage 不动 | §11 | PASS（未越界） |

### 1.2 为什么停在这里

- `AiTaskManage`（AI 任务管理）依赖可运行的 AI 服务（Python 侧 / 消息链路）。当前环境 AI 服务不可用，
  页面只能做静态骨架，**无法验证真实任务数据**，按用户第 7 条要求停手，留待 AI 服务可运行后单开一轮。
- 本轮是**被 429 打断后的收口**：代码大部已由上一代理落盘，但地图图例修复未在真实浏览器验证、闸门报告停在 13:46（之后 map 页改到 18:04）。
  本次由 Lead + `dshbaton-front`(T1) / `dshbaton-back`(T2) / `dshbaton-doc`(T3) 分工复跑与补证，T4 独立验收、T5 提交（提交需 Lead 授权）。

### 1.3 本轮交付物

- 代码/数据：四页前端 + 后端两处口径修复 + `seed-demo.mjs` 有偏分布（工作区未提交）。
- 证据：`frontend/reports/b1-two-pages.{txt,json}`、`frontend/reports/b1-real-db-verify.txt`（T2 追加小节）、
  真机探针 `frontend/reports/map-page-probe.{txt,json}`、`frontend/reports/workbench-probe.{txt,json}`、有偏 SQL `.tmp-dsh/back/db-bias.txt`、
  截图 `docs/screenshots/2026-12-12-b1-two-pages/`（本轮 17 张有产出/更新，见 §12）。
- 文档：本报告 + `design-system/disasterguard/AMBIENT-GLASS.md` v5.15 补条。

---

## 2. Workbench：全页只有一个“待办总数”

### 2.1 唯一数字来源

**唯一来源 = `GET /api/todo/status-stats?scope=mine`**（`user_todo WHERE user_id = 当前登录用户`，由 JWT 取 `sys_user.id`）。
摘要条、主角图标题、队列头、左栏分类四个读数全部指向同一个 `total`；`scope=all`（全员排队）只做脚注。

### 2.2 四个读数 + 脚注（真机 DOM 断言）

证据：`frontend/reports/workbench-probe.{txt,json}`（**10/10 PASS**，2026-12-12T11:24:55.483Z，1440×900，real-login），
接口真值同时刻实测 `mine.total=40 / mine.open=30 / all.total=44`。

| 位置 | 读数 | 与接口真值 |
|---|---|---|
| 摘要条「我的待办」 | **40 项**（附注「未闭环 30 项」） | = `mine.total` 40 |
| 主角图标题 | 「我的待办 **40** 项」 | = 摘要条 40 |
| 队列头 | 「**40** 项」 | = 摘要条 40 |
| 左栏「我的待办 · 按类型」 | 待确认事件 **17** + 待发布预警 **16** + 待审批 **5** + 应急处置 **2** = **40** | = `ΣbyType` 40 |
| 页脚脚注 | 「全员排队 **44** 项 · 6 类（不在我的清单内）」 | = `all.total` 44（**不参与主数字**） |

- 旧文案「待我处理」已清零：`body.innerText` 含「待我处理」= **false**（probe）。
- 页面截图：`docs/screenshots/2026-12-12-b1-two-pages/workbench.1440.glass.png`（19:09:25）——
  摘要条 40 项 / 主角图「我的待办 40 项」/ 左栏 17·16·5·2 / 队列 40 项；「今日概况」里的「未闭环待办 30 项」= `mine.open`。

### 2.3 接口真值（T2 用户态 PG 复验，与 DOM 同源）

`GET /api/todo/status-stats?scope=mine`（admin，2026-12-12 18:2x，真实库 `disasterguard_verify`）：

```
{"scope":"mine","total":40,"open":30,
 "byStatus":{"CANCELLED":2,"COMPLETED":8,"OVERDUE":12,"PENDING":18},
 "byType":{"APPROVAL":5,"CONFIRMATION":17,"EMERGENCY_UPDATE":2,"WARNING_DRAFT":16}}
```

`total=40 = ΣbyStatus=40 = ΣbyType=40`；`scope=all` → `total=44`（byStatus PENDING 22、其余同 mine 的终态）。
来源：`frontend/reports/b1-real-db-verify.txt` §2（T2 追加小节）。

### 2.4 代码落点

- `frontend/src/views/system/WorkbenchPage.vue`：`myTodo`（scope=mine，唯一来源）+ `allTodo`（scope=all，仅脚注）；
  `myTodoTotal = myTodo.total`、`myTodoOpen = myTodo.open`；摘要条 / 主角图标题 / 队列头 / 左栏均读 `myTodoTotal`。
- `frontend/src/utils/b1HeroSeries.js`：新增 `TODO_TYPE_META` + `toTodoTypeRows(byType)`（类型计数 → 队列行，按数量降序；
  未知类型保留编码不吞掉）。
- `frontend/src/services/dashboardApi.js`：`getTodoStatusStats(scope)` 返回 `{scope,total,open,byStatus,byType}`。
- 旧的跨模块 `/api/todo/summary`（确认 / 审批 / 预警 / 应急）**不再进入工作台任何主数字**——避免第二个“待办总数”。

### 2.5 闸门

四视口可见 M2 **3/3/3/3**（=static 3），主角形态 `bar`，高度 240/200/48/48，固定层 135/135/135/127，滚动层高 921/741/609/625，裁切 0（§9.1）。
**一句话**：这页的主角是**我的待办 40 项的状态分布**；第一眼看深绿摘要条的「40 项 / 未闭环 30 项」，第二眼看主角图里 18/12/8/2 的长尾。

---

## 3. Analytics：唯一主角仍是趋势图，92 分并入指标带

### 3.1 二选一决策与理由

| 选项 | 做法 | 结论 |
|---|---|---|
| A | 「AI 整体风险评分」放大到 48–56px，趋势图降为 60–80px 伴随条 | **不采用** |
| B | 评分降到 **24px** 并入指标带第 1 格，趋势图保持唯一主角 | **采用** |

理由（三条，按权重）：

1. **数据的“时间维度”只属于趋势**：`风险评分` 是单值（5 个灾害点的最高综合分），`近 7 个月预警触发` 是真实时序
   （后端按月 `GROUP BY`：13, 12, 19, 25, 43, 67, 411，见 §5.2）。把单值放到页面最大字号，等于让一个没有时间维度的数字
   占据“趋势”的注意力——与 §13.8「按真实数据量级选型」相反。
2. **主角图契约不允许双主角**：`HeroChart` 的形态由数据量级运行时判定（§13.8.5），页面只能有一个 `data-hero-form`。
   方案 A 会把趋势压成 60–80px 的“伴随条”，仍占主角位，等于在主角位塞两个东西。
3. **遮标题试验证实第一眼落点**：遮掉所有标题/标签后，第一眼仍先读到指标带的 `93/100`、`67%`、`4 个`、`1 个`，
   再顺着趋势线看形态——说明 24px 的指标带已足够当第一个锚点，不需要放大到 48–56px（见 §3.4）。

### 3.2 评分的位置与最终字号

- **位置**：指标带（`.stats-grid.stat-strip[data-tier="m2"]`）**第 1 格**，标签「AI 整体风险评分」（`AnalyticsPage.vue:249-253`）。
- **字号**：全局唯一实现 `frontend/src/styles.css:8176-8182` `.stat-value { font-size: 24px }`；
  本页此前的页面级 `26px` 覆写**已删除**（本轮 diff：`AnalyticsPage.vue` 删除 `.stat-value` / `.stat-strip` / `.stat-cell` 等 60 行页面级材质与字号声明，
  字号回到全局 24px）。
- **数值口径修正**：Phase 17 报告写「92/100」，那是上一轮数据；本轮真机与接口实测都是 **93/100**——
  `GET /api/ai/comprehensive-analysis/all`（admin）5 个灾害点 `riskScore = 93.2 / 78.5 / 72 / 71.1 / 62.3`，
  页面取 `Math.round(safeMax(...))` = **93**。本报告与截图一律以 **93** 为准，**不再沿用旧数字 92**。

### 3.3 趋势主角高度（四视口实测）

`styles.css:8706-8710` `.hero-chart { height: var(--hero-h, 200px) }`；矮屏档 `styles.css:8750-8753`
`@container page (height < 700px) { --hero-h: 48px }`。

| 视口 | 主角形态 | 主角高度 | 来源 |
|---|---|---:|---|
| 1920×1080 | trend | **240px** | `b1-two-pages.json` hero.height |
| 1440×900 | trend | **200px** | 同上 |
| 1366×768 | trend | **48px** | 同上（容器高 <700px 命中） |
| 1024×768 | trend | **48px** | 同上 |

### 3.4 遮标题试验结论

- 证据：`docs/screenshots/2026-12-12-b1-two-pages/analytics.1440.glass.masked.png`（18:43:27 重拍）。
- 遮罩实现：`frontend/scripts/dev/b1-two-pages.mjs` `MASK_TITLES`（遮 `.hero-chart-head strong`、`.panel-header h2`、
  `.mini-chart-header strong`、`.stat-cell-head`、`.stat-cell-note`、`.analytics-tab-bar`、AI 排行与热力行的标签文字等）。
- 实测肉眼核对：标题/标签全部隐藏后，画面只剩 **93/100、67%、4 个、1 个 + 趋势线**；第一眼先落在指标带，
  第二眼顺趋势线看到 2026-09 之后抬头——与 §3.1 的选择一致，**不需要把评分放大**。

### 3.5 1366×768 的 48px 档标注

- 证据：`docs/screenshots/2026-12-12-b1-two-pages/analytics.1366.hero-annotated.png`（18:43:34），
  红框 + 红标「主角区 48px (@container page height<700px 命中)」。
- 同一页 1440×900 = 200px、1920×1080 = 240px；1366/1024 都是 48px 档。

**一句话**：这页的主角是**近 7 个月预警触发趋势**；评委第一眼看指标带第 1 格「AI 整体风险评分 93/100」，
第二眼沿趋势线看最近三个月是否抬头。

---

## 4. 用户态 PostgreSQL 真实 SQL 复验（T2 主证 + T3 复测）

### 4.1 环境

- 实例：`E:/Projects/pgdata`（`initdb -U postgres -A trust`），端口 **55432**，库 `disasterguard_verify`；
  迁移 `schema.sql + data.sql`（68 表）；演示数据 `seed-demo.mjs`（`source='demo'`，2026-12-12 13:24 重跑）。
- 后端：`mvn spring-boot:run -Dspring-boot.run.profiles=dev`（`POSTGRES_PORT=55432`），:8080；
  登录 `admin/admin123`。详见 `frontend/reports/b1-real-db-verify.txt` 头部。

### 4.2 `GET /api/todo/status-stats`（真实表 `user_todo`，按登录用户过滤）

来源：`b1-real-db-verify.txt` 新增小节 §2（T2，18:2x）；T3 在 18:5x 用 curl 复测 admin 两项，数值一致。

| 账号 | scope | total | open | ΣbyStatus | ΣbyType | 零计数入表 | 断言 |
|---|---|---:|---:|---:|---:|---|---|
| admin | mine | **40** | 30 | 40 | 40 | 否 | PASS |
| admin | all | **44** | 34 | 44 | 44 | 否 | PASS |
| expert | mine | 1 | 1 | 1 | 1 | 否 | PASS |
| duty | mine | 1 | 1 | 1 | 1 | 否 | PASS |
| fieldops | mine | 1 | 1 | 1 | 1 | 否 | PASS |
| aiengineer | mine | 1 | 1 | 1 | 1 | 否 | PASS |
| sysadmin | mine | **0** | 0 | 0（空 map） | 0（空 map） | 否 | PASS |

admin mine 明细：`byStatus={CANCELLED:2, COMPLETED:8, OVERDUE:12, PENDING:18}`，
`byType={APPROVAL:5, CONFIRMATION:17, EMERGENCY_UPDATE:2, WARNING_DRAFT:16}`；
admin all：`PENDING` 变 22、`CONFIRMATION` 18、`WARNING_DRAFT` 17，其余同 mine。

### 4.3 口径与边界（逐条有实测）

- **同源同口径**：`total == ΣbyStatus == ΣbyType`（40/40/40、44/44/44）；`open = PENDING + OVERDUE`
  （mine 30=18+12；all 34=22+12）。`byStatus` 与 `byType` 在**同一次接口返回**里，前端无法拼出“状态合计 40、类型合计 38”。
- **零计数不入表**：`TodoStats.from` 过滤 `count <= 0`；`sysadmin`（库内无待办）返回 `total=0` + 空 map，
  而不是 null 或全表（SQL 侧 `GROUP BY` 本身不产 0 行，过滤在 Java 侧，单测已钉死）。
- **未认证边界**：不带 `Authorization` → **403**（空 body；全局 `anyRequest().authenticated()` + 默认 `Http403ForbiddenEntryPoint`）。
  T3 复测 `curl /api/todo/status-stats?scope=mine` 无 token → **403**，**不返回全表**。
  伪造/过期 token → **401**（「登录状态已过期，请重新登录」）。即 403 而非 401 是全站既有行为，不是本次引入。
- **权限边界**：`commander`（emergency_commander）无 `todo:view` → 403「无权访问该资源」；`scope` 非法值（如 `BOGUS`）按 mine 处理。
- **mine 与 all 差 4**：admin 名下 40 条 demo 待办 + expert/duty/fieldops/aiengineer 各 1 条真实待办 = 44；
  `user_id` 取自 JWT → `sys_user.id`，不再退化成全表。

### 4.4 `GET /api/devices/stats`

```
{"total": 104, "online": 89, "offline": 15}   // 104 = 89 + 15，断言 PASS
```

T2 与 T3 两次取值一致（`b1-real-db-verify.txt` §3）。

### 4.5 后端编译 / 单测

来源：`b1-real-db-verify.txt` §1（在 `.tmp-dsh/back/build` 镜像树执行）。

| 命令 | 结果 |
|---|---|
| `mvn -o -q -DskipTests compile` | **PASS** |
| `mvn -o -Dtest=TodoStatsTest test` | **PASS**，Tests run: 3, Failures: 0, Errors: 0, Skipped: 0 |
| `mvn -o test`（沙箱内直接跑） | Tests run: 234, Failures: 6, Errors: 137 —— **环境性**，非本次改动 |
| 加 `-DargLine=-Djdk.attach.allowAttachSelf=true` 重跑 | Tests run: 234, **Failures: 0, Errors: 41**；41 个 error 全在 8 个需要 Docker 的 `*IntegrationTest` / `DisasterguardApplicationTests`，纯 JUnit **0 失败** |

环境根因：① mockito inline mock maker 自附加被沙箱阻断（`ByteBuddyAgent: Could not self-attach ...`）；
② testcontainers 找不到 Docker（`Could not find a valid Docker environment`）。**后端 Docker 集成测试本轮未跑**（§11）。

---

## 5. 有偏演示分布（seed-demo 对照实测）

### 5.1 `user_todo`：40 条，长头 + 稀疏尾

来源：`.tmp-dsh/back/db-bias.txt` A.1 + SQL [4][5]（用户态 PG，admin `user_id=1`）。

- 状态：`PENDING 18 / OVERDUE 12 / COMPLETED 8 / CANCELLED 2`，合计 **40**；最长柱 18、最短柱 2 = **9 倍**长尾，不是 12/12/8/8 均分。
- 创建日堆积：`12-09 6 / 12-10 4 / 12-11 7 / 12-12 27`——只落在 **4 天**，最近一天比前三天之和还多，符合「2–3 天堆积 + 尾巴」。
- seed 侧权重（`scripts/demo/seed-demo.mjs:387-392` 状态 `18/12/8/2`；`:404-409` 天权重 `55/28/12/5`；`:394-400` 类型权重 `45/25/20/10`）。
- diff 前后对照：旧实现状态 `PENDING 12 / COMPLETED 12 / CANCELLED 8 / OVERDUE 8`（`git diff` 的 `-` 行），
  类型固定 `WARNING_CONFIRM` 单一值；新实现同表按权重抽 PENDING/OVERDUE/COMPLETED/CANCELLED 与 4 类类型。

### 5.2 `warning_event`：593 条，200 天长尾

- 总数 **593** = demo **588** + 真实 `AI_AUTO` **5**（SQL [8]）。
- 演示按月：`2026-05 3 / 06 13 / 07 12 / 08 19 / 09 25 / 10 43 / 11 67 / 12 406`（SQL [7]，demo 合计 588）；
  **接口「近 7 个月预警触发」实测 13, 12, 19, 25, 43, 67, 411**——末月 411 = 406（demo）+ 5（AI_AUTO），
  其余 6 个月与 SQL 逐月一致。旧 seed 只铺 7 天（0,0,0,0,0,0,593 的“竖棍”），本轮改为 60% 最近一周 / 25% 近两月 / 15% 半年内
  （`seed-demo.mjs:274-285`），另加 3 个尖峰批次（+36 / +42 / +30，`:269-273`）。

### 5.3 `monitoring_device`：104 台，类型长头 / 稀疏尾

SQL [9][10]（来源 `.tmp-dsh/back/db-bias.txt`）：

```
camera 28 > crack_meter 18 = gnss 18 > rain_gauge 14 > inclinometer 13 > water_level 7 > weather_station 4 > soil_moisture 2
demo 在线 89 / demo 离线 7 / 非 demo 离线 8  →  全表 104 = 在线 89 + 离线 15（/api/devices/stats 实测）
```

- 旧实现 `DEVICE_TYPES[i % DEVICE_TYPES.length]`（`git diff` 的 `-` 行）→ 每类 12 台的“尺子”分布；
  新实现权重 `30 / 22 / 16 / 13 / 8 / 5 / 4 / 2`（`seed-demo.mjs:223-232`）。
- `.demo-baseline.json` 的 demo total=96 与 104 不矛盾：baseline 只统计 `source='demo'`（96 台，其中在线 89），
  另有 8 台历史/非 demo 设备（全离线）→ 全表 104（`seed-demo.mjs:628-639` 的 baseline 查询带 `WHERE source='demo'`）。

### 5.4 对页面选型的影响

有偏分布让同一套运行时判定（§13.8.5）在演示库下自动升级形态：Workbench 主角图从真库的 `single`（1 类）
升级为 `bar`（4 类 18/12/8/2）；Analytics 趋势从“只有末月有值”变为 7 个月真实曲线。
这是**演示数据的形状**，不是前端造假：接口返回的每个计数都能在 SQL 里复算（§4/§5 的 psql 输出）。

---

## 6. `.is-group` / `.is-bare` 材质重置全局上提

### 6.1 现状：唯一一份在 `styles.css` 顶层

`frontend/src/styles.css:8214-8230`（本轮新增/合并，带整段注释）：

```css
/* 去材质组（.is-group / .is-bare）—— 全局唯一一份
   语义：.panel 等卡类是「默认要材质」，.is-group 表示「这一段不是一个块，是一组内容」…
   规则必须与皮肤无关：原先只写在 html[data-skin='glass'] 作用域内，关掉玻璃皮肤后同一段内容又长回一张白卡（Analytics 实测）。
   §13.9 第 3 条：同一规则补到第三次必须上提，页面不得再各写一份 background:none。 */
.is-group,
.is-bare {
  background: none !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  backdrop-filter: none !important;
}
```

### 6.2 删掉的副本与页面级补丁

| 位置 | 处理 |
|---|---|
| `frontend/src/styles/ambient-glass.css` | 删除 `html[data-skin='glass'] .is-group, html[data-skin='glass'] .is-bare { 5 条声明 }`，原位置留注释「重置已上提到全局（styles.css），本文件不再重复定义」 |
| `frontend/src/views/data/AnalyticsPage.vue` | 删除页面级 `.system-panel.is-group / .warning-panel.is-group` 的 `background/border/border-radius/box-shadow` 四条补丁，只留布局 |
| `frontend/src/views/device/DevicesPage.vue` | 同上（`.system-panel.is-group` 只留 `overflow/padding-top`） |
| `frontend/src/views/hazard/ConfirmationWorkbenchPage.vue` | 同上（`.detail-panel.is-group`） |
| `frontend/src/views/hazard/HazardsListPage.vue` | 同上（`.detail-panel.is-group`） |

验证：`frontend/src/views/**` 对 `background:none!important / backdrop-filter:none!important / box-shadow:none!important / border:0!important`
grep **0 命中**（本轮 T3 复跑）；页面里剩余的 `background: none` 属实心按钮/工具条自身样式（如 `WorkbenchPage.vue:566`），与材质无关。

### 6.3 非玻璃（`data-skin` 关闭）回归

四页 1440×900 的 `.ios` 截图齐全，均在本轮最终闸门（19:09）重拍：

| 页面 | 文件 | 时间戳 | 与 `.glass` 图对比 |
|---|---|---|---|
| Analytics | `analytics.1440.ios.png` | 19:09:13 | SHA256 不同（符合预期，皮肤有色场/材质差异）；T1 已肉眼核对三块 `.is-group`（预警类型分布 / 月度巡检完成数 / 区域风险热力）在非玻璃皮肤下无材质 |
| Workbench | `workbench.1440.ios.png` | 19:09:29 | SHA256 不同；T3 肉眼核对：摘要条 / 主角图 / 左栏与玻璃态结构一致，无“关皮肤后长回白卡”现象（该页去材质靠主角图无材质 + `.is-group` 全局规则） |
| AiResults | `ai-results.1440.ios.png` | 19:09:39 | SHA256 **与 `.glass` 图完全相同**（该页无皮肤依赖材质，开关皮肤渲染一致） |
| 监测地图 | `map.1440.ios.png` | 19:09:49 | SHA256 **与 `.glass` 图完全相同**（该页 M2=0、无玻璃材质，皮肤开关不产生像素差异；底图瓦片/图层均不受 skin 影响） |

`check:skin`（`node scripts/verify-skin-scope.mjs`）本轮复跑：扫描 **235** 个源码文件，`data-skin` 写操作仅存在于
`src/composables/useGlassSkin.js`，**违反 0 处**。

### 6.4 规范变更（本报告配套）

`frontend/design-system/disasterguard/AMBIENT-GLASS.md` 升 **v5.15**（check:spec 结果见 §9.3）：

- §9.2 第 3 条：由「重置只在 `html[data-skin="glass"]` 下生效」改为「**全局生效**（`styles.css` 顶层），页面不得再写补丁」；
  保留 §5.10 的 data-skin 回退承诺，并写明 v5.15 有意的行为变化（移除皮肤后去材质组仍保持无材质）。
- §9.2 第 4 条 + §5.2 II.3：`!important` 收敛规则新增**唯一例外**——全局去材质重置写在顶层且带 `!important`；
  `ambient-glass.css` 自身仍由 `verify-token-integrity.mjs` 规则 6 强制前缀内 0 例外。
- §9.3 代码形态：从「glass 作用域示意」改为 `styles.css` 真实实现。
- §5.10 回退承诺：补 v5.15 说明。
- §13.9：标题由「五条硬约束」改为「**六条硬约束**」，第 3 条改写为全局口径，新增第 6 条
  「**同一规则补到第 3 次必须上提，禁止页面级复制**」。

遗留：`frontend/design-system/disasterguard/VISUAL-REFACTOR-PLAN.md:18` 仍写「修饰类的材质重置只在 `html[data-skin="glass"]` 下生效」，
该文件不在本轮写范围（只允许改 AMBIENT-GLASS.md），条文以 v5.15 为准，见 §11。

---

## 7. AiResults：真空态“说人话”

### 7.1 空态三段（截图 + 代码）

真机 1440×900（`ai-results.1440.glass.png`，19:09:36）：指标带四格全 **0 条**（推理结果总数 / 已评估 / 高置信度 ≥0.8 / AI 综合分 ≥60）；
主角图位显示「置信度分布 — 还没有推理结果，暂时没有置信度分布可画」；下方空态卡分三段：

| 段 | 文案要点（代码 `AiResultsPage.vue` `.ai-empty`） |
|---|---|
| **为什么没有** | 不是加载失败、不是权限问题：页面只列 AI 监测建档（`source='AI_MONITOR'`）的点；手工建档与政务公开点不进这张表。三条具体原因：① AI 监测调度器还没跑出过 ≥HIGH 结果；② AI 模型服务未连通；③ 之前的命中点已被确认转正或归档为误报 |
| **什么条件才会产生** | AI 模型服务在线 → 区域在监测扫描范围 → 调度周期内模型给出高风险判定 → 后端以 `source='AI_MONITOR'` 自动建档（30 分钟内同区域同灾种去重） |
| **现在可以做什么** | 3 个真实入口：① 派一次 AI 巡检任务（→ `/dashboard/ai-tasks`）；② 核对 AI 服务状态（→ `/dashboard/system-monitor`）；③ 重算综合评分（调 `POST /api/ai/comprehensive-analysis/refresh`，只给**已有**灾害点重算评分，**不会新建 AI 监测点**——页面明确写出这一点，避免“点了按钮结果会变多”的误解） |

### 7.2 材质与闸门

- 静态 M2：指标带 `data-tier="m2"`（1）+ 空态 `section.ai-empty[data-tier="m2"]`（1）= **2**；
  空态材质是**显式声明**的，不靠“没登记”躲预算。
- 四视口可见 M2 均 = computed = **2**；主角形态 `empty`、高度 **66px**（不画 5 根 0 高柱）；
  固定层 352/352/352/344；滚动层高 680/500/368/384（1024 有 32px 内部滚动，判据 e 仍 ≥240，PASS）。
- 截图：`ai-results.1440.glass.png` / `ai-results.1440.ios.png` / `ai-results.1366.glass.png`（19:09:36–42）。

### 7.3 未验证

- **“有结果时”的置信度分布条形**：当前真实库无 `AI_MONITOR` 结果，本轮只验证了空态；`HeroChart` 的 5 桶分类条
  （`confidenceBuckets` → `confidenceSeries`）**未在真实数据上验证**。
- 空态文案里的「`hazard_point` 里 `source='AI_MONITOR'` 目前是 0 行」是页面说明文字；本轮未用 psql 复核该表来源分布（T4 可复核）。

**一句话**：这页的主角是**空态本身（为什么还没有 AI 监测命中点）**；第一眼看指标带四个 0，然后读三段说明与三个入口。

---

## 8. 地图页合并：`DeviceMapPage` → `RealTimeMapPage`

### 8.1 一个入口、三个图层

| 项 | 处理 |
|---|---|
| 旧页 | `frontend/src/views/monitor/DeviceMapPage.vue` **删除**（-1525 行，`git diff --stat`） |
| 路由 | `/dashboard/device-map` 保留为 `redirect: { name: 'real-time-map' }`（书签/外链不断，redirect 路由无 name→权限判定落在 `real-time-map`）；`routePermissionMap['device-map']` 删除并留注释 |
| 菜单 | `dashboardMenu` 删「设备地图」项、「实时监测地图」改名「**监测地图**」；`moduleMeta['/dashboard/device-map']` 改为「监测地图（设备 / 轨迹图层）」；4 个角色的 `ROLE_MENU_MAP` 删 `/dashboard/device-map` |
| 页内 | 3 个 tab：**态势总览 / 设备分布 / 轨迹回放**；`TAB_LAYERS` 只切图层集合；**T9 起地图舞台常驻不隐藏，轨迹回放是 `.map-stage` 内的绝对定位覆盖层**（`position:absolute; inset:0; z-index:5; background:var(--c-surface)`，与舞台同几何 892×588） |

### 8.2 地图即主角

- `[data-map-hero]` 存在于地图舞台（probe：`{exists:true, rect:{top:182,left:524,width:892,height:588}, visible:true}`）。
- 闸门主角列：1920=768px / 1440=588px / 1366=456px / 1024=472px，形态 `map`；可见 M2 = **0**（地图页不用卡）。
- 左栏是唯一滚动层（`.layer-panel[data-scroll="main"]`），地图舞台不滚；图层/图例段头 sticky。

### 8.3 三个 tab 只切图层、不切布局（真机几何断言）

`frontend/reports/map-page-probe.{txt,json}`（2026-12-12T11:24:47.449Z，1440×900，real-login，**19/19 PASS**，含 T9 四条往返断言）：

| 断言 | 实测 |
|---|---|
| 三 tab 的 layout 几何完全一致 | `top/left/width/height = 182/284/1132/588` × 4 次（初始 + 三个 tab） |
| 三 tab 的 stage 几何完全一致 | `182/524/892/588` × 4 次 |
| 三 tab 的 scroller 几何完全一致 | `182/284/240/588` × 4 次 |
| 固定栈高度三 tab 一致 | stage 高度 **588 / 588 / 588 / 588**（差 ≤1px） |
| 三 tab 外层无滚动 | 900/900（scrollHeight/clientHeight） |
| 唯一滚动层仍是左栏 | 588px × 4 |
| tab 文案 | 态势总览 / 设备分布 / 轨迹回放 |

实现要点：**时间轴 footer 去掉 `v-if="!trackTabActive"`**，三个 tab 都保留这条（否则切到轨迹回放时页面突然长高 106px，1440×900 实测）。
**T9 起**：`.map-stage` 不再 `v-if`/`v-show`（地图 DOM 常驻、永不 `display:none`），轨迹回放是舞台内的绝对定位覆盖层——
这样三 tab 的 stage 几何天然一致（探针 19/19 里 stage 在 track tab 下仍为 `182/524/892/588`）。

### 8.4 数据与图例（真实台账现算）

| 项 | 实测（probe） | 来源 |
|---|---|---|
| 左栏图层计数 | 灾害点 **5** / 监测设备 **104** / 预警事件 **593** / AI 实时监测 **0** / 气象叠加 — / 值守人员 — | DOM + 接口 `hazards=5 devices=104 warnings=593 ai=0` |
| 点位注册表 | `count=702`（5 + 104 + 593），`byLayer {GOV_PUBLIC:5, unknown:697}`，`zoom=8.04` | `controller.getItems` |
| 设备类型图例 | **6 行**：视频监控 28 / GNSS 位移站 18 / 裂缝计 18 / 雨量计 14 / 倾角计 13 / 水位计 7，合计 **98** = 接口 top6 合计（设备总数 104） | `.legend-list--types li` |
| 空图例 | `.legend-empty` **不存在**（“当前视野没有设备”不出现） | DOM |

图例来自**当前数据**的 `buildDeviceTypeRows(devices)`（按类型计数降序取前 6），颜色走固定 `DEVICE_TYPE_TONE`；
图层计数修复：旧模板 `stats[m.key]` 与 `stats` 的复数字段名不匹配，6 行全显示 0；改为 `statKey` 映射（`hazards/devices/warnings/ai`）。

### 8.5 真机发现：闸门 16/16 测不出的 bug（本轮真机发现 3 个：2 个直接修好；第 3 个经 T6→T7→T8→T9 四代修复，T9 根治）

> 这三个 bug 都在**真机点击/DOM 层**才暴露：`b1-two-pages.mjs` 只做“单次快照 + 几何/材质断言”，
> 不点 tab 往返、不数 canvas、不检查 fit 后的 zoom；`map-probe` 早期也只断言初始态（T9 新增往返断言后才成为防线）。

#### 8.5.1 `Map` 图标遮蔽全局构造器 → 设备类型图例恒空

| 项 | 内容 |
|---|---|
| 现象 | 左栏「设备类型」恒显示「当前视野没有设备」，地图无点位 |
| 根因 | `import { …, Map } from "lucide-vue-next"` 把全局 `Map` 构造器遮蔽；`buildDeviceTypeRows()` 里 `new Map()` 抛 `TypeError: Map is not a constructor`，被 `loadAllOverlays()` 的 `try/catch` **静默吞掉** → 图例永远空；`applyOverlays()` 在抛错点之后才铺点，所以点位也没铺 |
| 修法 | `Map as MapIcon` 改名导入 + 模板两处 `<MapIcon>`；`catch` 里补 `console.warn`；图例与数据同源（数据一到就重算，不依赖地图是否就绪） |
| 证据 | 修复前 `.tmp-dsh/lead/map-state.txt`：`deviceTypeRows: []`、`legendEmpty: "当前视野没有设备"`；修复后 `frontend/reports/map-page-probe.txt`：6 行 98 台、无 legend-empty、点位 702 |
| 同类隐患 | `.tmp-dsh/front/scan-icon-shadow.mjs`（本地草稿）全仓扫描 `shadows=0` |

#### 8.5.2 视野 fit 发生在骨架隐藏期 → 点位全在屏外

| 项 | 内容 |
|---|---|
| 现象 | 地图能出底图，但 5 个灾害点 + 104 台设备全不在视野内（「地图即主角」只剩底图） |
| 根因 | `.ol-map` 在骨架/加载态是 `display:none` → 容器 **0×0**；此时 `fit` 算出坏分辨率并被 `maxZoom=15` 夹住（实测只剩 200m 比例尺）；默认中心 `[107.21, 30.61]` 与演示点位（横跨 106.25–109.9 / 28.8–31.08）也不同视野 |
| 修法 | `fitOverlayExtentOnce()` 加**尺寸守卫**（`clientWidth < 40 || clientHeight < 40` 直接 return，不置 `didFit`）；`watch(loading, {flush:'post'})` 等 DOM 真正去掉 hidden 后 `updateSize()` + **双 rAF** 再 fit；只 fit 一次，之后刷新/轮询不抢用户缩放 |
| 证据 | 修复后 `frontend/reports/map-page-probe.txt`：`zoom=8.04`、点位 `702`、舞台 `892×588` 可见；`real-time-map` 页截图可见重庆全域点位与聚簇 |

#### 8.5.3 阻断级：tab 往返异常（T6→T7→T8→T9 四代修复，T9 根治）

> 这是本轮**最值钱的一条**：闸门 16/16 完全覆盖不到，只有真机来回点 tab 才暴露；
> 修复跨了四代，最终根因是 `.map-stage` 隐藏/恢复与 OpenLayers 异步瓦片渲染的竞态，T9 用「地图常驻 + 轨迹覆盖层」从架构上取消该路径。

**过程链（每一步都有真机证据）**

| 阶段 | 现象 | 根因 / 修法 | 证据 |
|---|---|---|---|
| T6 前 | 第一次「离开地图再回来」就整块白图 | `.map-stage` 用 `v-if`：DOM 被移除，OL controller 绑在旧 element，切回时新建 div 但没人重新初始化 | `.tmp-dsh/lead/map-roundtrip.txt`（18:51）：`overview-again canvas=0`；`roundtrip-4` 白图 |
| T6 | **白图消除**（canvas 恒为 1） | `.map-stage` 改 `v-show` 保 DOM；`onShow → mapController.resume()` + `watch(trackTabActive)` 双 rAF 兜底 | 同文件（18:55）：各步 `canvas=1` |
| T7 | **画布尺寸**未恢复满幅（约 265×271 / 660×512 vs 舞台 892×588） | 加 **ResizeObserver + updateSize/render 尺寸同步** | `roundtrip-4/8`（19:02 前后）先盲后满 |
| T8 | 第 1 次回切满幅、**第 2 次回切又空白**（flaky） | 再补 renderSync 仍不稳 → 判定根因是 **`display:none` 期间/恢复瞬间与 OL 异步瓦片渲染的竞态** | `map-repaint.txt`（19:03）+ Lead 两次往返复跑 |
| **T9（根治）** | **多次往返稳定、底图满幅** | **地图 DOM 常驻、永不 `display:none`**；轨迹回放改为 `.map-stage` 内**绝对定位不透明覆盖层**（`position:absolute; inset:0; z-index:5; background:var(--c-surface)`，与舞台同几何 **892×588**）；overview/devices 只切图层 | 见下 |

> 说明：`.tmp-dsh/lead/map-roundtrip.txt` 与 `roundtrip-*.png` 每轮复跑都会覆盖；上表 18:51 / 18:55 / 19:02 / 19:03 的值是各轮**当时**读到的内容
> （当前文件只剩 19:07:41 终版），T4 独立复核时以终版为准。

**T9 真机证据（已 PASS）**

- 地图探针（`frontend/scripts/dev/map-page-probe.mjs` → `frontend/reports/map-page-probe.{txt,json}`）**19/19 PASS**（`2026-12-12T11:24:47.449Z`），新增 4 条断言全部通过：
  ① track tab 下**地图舞台仍可见**（`mapStageVisible:true`，stage `182/524/892/588`）；
  ② 轨迹回放是**绝对定位覆盖层**且与舞台同几何（`position:"absolute"`，rect 与 stage 差 ≤1px）；
  ③ 多次往返回切后 **canvas≥1、舞台可见、`mapSize=892x588`、点位 702 仍在**；
  ④ `OL 画布=892x588 / 容器=892x588 / stage=892x588`（PASS）。
- Lead roundtrip 两次往返（`map-roundtrip.txt`，19:07:41）9 个采样点全部：
  `canvas=1 canvasCss=892x588 canvasPx=892x588 olSize=892x588 items=702`（track tab 下 stage 仍 892×588，不再是 0×0）。
- 截图：`roundtrip-4-overview-again.png` / `roundtrip-8-overview-final.png`（19:07）**均底图满幅**；
  `map.1440.glass.track.png`（19:10:05）显示覆盖层「暂无可用轨迹」空态，底图与左栏布局不变。

**结论**：**已修复**——T9 根因修复（地图 DOM 常驻 + 轨迹回放绝对定位覆盖层），多次往返稳定；
**闸门覆盖缺口成立**：`b1-two-pages.mjs` 只做「单次快照 + 几何/材质断言」，不点 tab 往返、不数 canvas、不检查绘制，
`map-page-probe.mjs` 新增的 4 条 T9 断言才是这条的回归防线。

### 8.6 闸门与截图

- 地图页四视口（`b1-two-pages.txt`）：M2 = 0/0/0/0，主角 `map` 768/588/456/472，固定层 182/182/182/174，滚动层高 768/588/456/472，裁切 0，**全部 PASS**。
- 截图：`map.1440.glass.png`（19:09:46）、`map.1440.ios.png`（19:09:49）、`map.1366.glass.png`（19:09:53）、
  `map.1440.glass.devices.png`（19:09:59）、`map.1440.glass.track.png`（19:10:05，T9 覆盖层空态）。
- 已知限制：轨迹回放 tab 截图呈现「暂无可用轨迹」空态——**该 tab 的轨迹地图实例从未创建**（`trackMapCtrl` 只有声明/销毁，
  没有 `createOpenLayersController`；`trackPoints` 只用于时间轴/进度/GeoJSON 导出，未绑定图层），属合并前既有缺口，
  本轮只验证了覆盖层的布局与空态，**未验证真实轨迹渲染**（详见 §11 第 2 条）。

**一句话**：这页的主角是**地图本身**；第一眼看 5 个灾害点 + 104 台设备的聚簇分布，第二眼看左栏「设备类型」6 行图例
（28/18/18/14/13/7，合计 98）确认地图上那些簇到底是什么设备。

---

## 9. 闸门与检查结果

### 9.1 四页闸门明细（16/16 PASS）

来源：`frontend/reports/b1-two-pages.txt`（16 行全部 PASS，文件时间 **19:10:05**）与 `.json`
（`generatedAt: 2026-12-12T11:10:05.490Z`，`results` 16 条 `pass:true`）。判据：a 无横向溢出 / b 可见 M2 ≤ 3 / c 唯一滚动层 /
d 固定层 ≤ 视口高−240 / e 滚动层 ≥ 240px / f 主角图有形态 / 0 裁切。

| 视口 | 页面 | M2 | computed | 主角 | 固定层 | 上限 | 滚动层高 | 裁切 | 结论 |
|---|---|---:|---:|---|---:|---:|---:|---:|---|
| 1920×1080 | AnalyticsPage | 2 | 2 | trend 240px | 522 | 840 | 534 | 0 | PASS |
| 1920×1080 | WorkbenchPage | 3 | 3 | bar 240px | 135 | 840 | 921 | 0 | PASS |
| 1920×1080 | AiResultsPage | 2 | 2 | empty 66px | 352 | 840 | 680 | 0 | PASS |
| 1920×1080 | RealTimeMapPage | 0 | 0 | map 768px | 182 | 840 | 768 | 0 | PASS |
| 1440×900 | AnalyticsPage | 2 | 2 | trend 200px | 482 | 660 | 394 | 0 | PASS |
| 1440×900 | WorkbenchPage | 3 | 3 | bar 200px | 135 | 660 | 741 | 0 | PASS |
| 1440×900 | AiResultsPage | 2 | 2 | empty 66px | 352 | 660 | 500 | 0 | PASS |
| 1440×900 | RealTimeMapPage | 0 | 0 | map 588px | 182 | 660 | 588 | 0 | PASS |
| 1366×768 | AnalyticsPage | 2 | 2 | trend 48px | 330 | 528 | 414 | 0 | PASS |
| 1366×768 | WorkbenchPage | 3 | 3 | bar 48px | 135 | 528 | 609 | 0 | PASS |
| 1366×768 | AiResultsPage | 2 | 2 | empty 66px | 352 | 528 | 368 | 0 | PASS |
| 1366×768 | RealTimeMapPage | 0 | 0 | map 456px | 182 | 528 | 456 | 0 | PASS |
| 1024×768 | AnalyticsPage | 2 | 2 | trend 48px | 396 | 528 | 356 | 0 | PASS |
| 1024×768 | WorkbenchPage | 3 | 3 | bar 48px | 127 | 528 | 625 | 0 | PASS |
| 1024×768 | AiResultsPage | 2 | 2 | empty 66px | 344 | 528 | 384 | 0 | PASS |
| 1024×768 | RealTimeMapPage | 0 | 0 | map 472px | 174 | 528 | 472 | 0 | PASS |

> 闸门脚本 `frontend/scripts/dev/b1-two-pages.mjs`：`PAGES × VIEWPORTS = 4 × 4 = 16` 条；截图 `SHOTS` + `ALT_SHOTS`
> 覆盖四页各三张 + 地图 tab 变体 + 遮标题 + 1366 标注 + 三态 fixture（三态为本轮之前的旧产物，见 §9.4）。
> **闸门覆盖不到的路径**：tab 往返（§8.5.3）、`fit` 后 zoom、canvas 数量——这些由真机探针/人工点击暴露。

### 9.2 真机探针

| 探针 | 结果 | 时间戳 | 来源 |
|---|---|---|---|
| 地图（图例/tab 几何/点位/T9 往返） | **19/19 PASS** | 2026-12-12T11:24:47.449Z（=19:24:47） | `frontend/reports/map-page-probe.{txt,json}` |
| Workbench（单一口径/脚注/M2/滚动） | **10/10 PASS** | 2026-12-12T11:24:55.483Z（=19:24:55） | `frontend/reports/workbench-probe.{txt,json}` |

> 两个探针脚本按 A2 决策**转正**（`frontend/scripts/dev/map-page-probe.mjs`、`frontend/scripts/dev/workbench-probe.mjs`，随本轮提交入库），
> 输出分别写 `frontend/reports/map-page-probe.{txt,json}` 与 `frontend/reports/workbench-probe.{txt,json}`；
> `.tmp-dsh/` 为本轮本地草稿，**正式证据以上述仓库内路径为准**。正式输出生成时间：地图 **19:24:47**（`11:24:47.449Z`）、
> Workbench **19:24:55**（`11:24:55.483Z`）；数字与草稿一致（**19/19**、**10/10**）。

地图探针 19 条 = 原 15 条（图例 6 行/98 台、无 legend-empty、点位 702、三 tab 几何一致、唯一滚动层等）
+ T9 新增 4 条（track tab 下 map-stage 仍可见；轨迹覆盖层 absolute 且同几何；往返回切 canvas≥1/舞台高≥500/点位 702；
OL 画布 = 容器 = stage = 892×588）。

### 9.3 其它检查（本轮 T3 复跑；T9 代码定稿后 19:12 复跑关键项）

| 检查 | 命令 | 结果 |
|---|---|---|
| Vitest | `node node_modules/vitest/vitest.mjs run`（workdir frontend） | **43 文件 / 381 用例全 PASS**，3.67s，exit 0 |
| eslint（src） | `npx eslint src/` | **0 error**，exit 0 |
| stylelint | `npx stylelint "src/**/*.{css,scss,vue}"` | **0 error**，exit 0 |
| SFC 完整性 | `node scripts/verify-sfc-integrity.mjs` | 扫描 140 个 `.vue`，**通过 140 / 失败 0**，exit 0 |
| 皮肤作用域 | `node scripts/verify-skin-scope.mjs` | 扫描 235 文件，**违反 0**，exit 0 |
| 规范一致性 | `node scripts/check-spec-consistency.mjs` | 扫描 10 个 md、269 条数值约束、**硬冲突 0 组**、info 3 组（不阻断），exit 0（v5.15 改后复跑） |
| 卡面预算（report） | `node scripts/check-card-budget.mjs --mode=report` | exit 0；**违规 17 项**：M2 超预算 **12 页**（均非 B1 四页）+ 槽 1 空置 4 + 第四类占 M2 槽 1；B1 四页**静态自声明** M2 = **3/3/2/0**（脚本逐页输出：Analytics `3/0=3`、Workbench `3/0=3`、AiResults `2/0=2`、Map `0`；闸门 computed/可见 = **2/3/2/0**） |
| KPI 分页 | `node scripts/audit-kpi-paged.mjs --gate` | 无未登记命中；豁免 8 条全命中，exit 0 |
| 前端构建 | `npm run build` | `✓ built in 10.01s`（T9 后 19:12 复跑），exit 0 |
| 后端编译/单测 | `mvn -o -q -DskipTests compile` / `-Dtest=TodoStatsTest test` | PASS / **3/3**；全量 `mvn -o test` 为环境性失败，见 §4.5 |

**闸门与脚本覆盖缺口（如实记录）**：
- eslint 配置（`frontend/eslint.config.js`）的 `files` 只含 `**/*.js|mjs|cjs`，**不覆盖 `.vue`**；`npm run lint` = `eslint src/`，
  因此 `.vue` 的脚本错误只能靠 SFC 编译与构建兜底。`frontend/tests/uiCopyLayoutContract.spec.js` 有 1 处既有 `curly` 违规
  （不在 `npm run lint` 范围，历史遗留）。
- `check:card-budget` 本轮以 `--mode=report` 运行（不阻断）；12 页历史超预算清单见 §11。

### 9.4 证据口径与时间戳（重要）

| 证据 | 时间戳 | 说明 |
|---|---|---|
| 闸门报告 `b1-two-pages.{txt,json}` | **19:10:05**（本地）/ `2026-12-12T11:10:05.490Z` | **本轮 16/16 的正式依据（T9 修复后终版）**；Lead 重跑 exit 0（T4 会独立复跑） |
| 15 张正式截图 | **19:09:09–19:10:05** | 四页 glass+ios+1366 + analytics-report + 地图 devices/track 变体 |
| 遮标题 / 1366 标注 | `18:43:27` / `18:43:34` | 本轮 `ALT_SHOTS` 重拍（`analytics.1440.glass.masked.png` / `analytics.1366.hero-annotated.png`） |
| 地图探针 | `19:24:47`（`11:24:47.449Z`） | **19/19 PASS**，含 T9 四条新断言 → `frontend/reports/map-page-probe.{txt,json}`（正式输出） |
| Workbench 探针 | `19:24:55`（`11:24:55.483Z`） | **10/10 PASS** → `frontend/reports/workbench-probe.{txt,json}`（正式输出） |
| 地图 tab 往返（T6→T9） | `18:51` → `19:07:41` | 白图（18:51 canvas=0）→ T6 消白图 → T7 修尺寸 → T8 flaky → **T9 根治**；19:07:41 两次往返 9 个采样点 canvas/olSize 全 892×588、点位 702 |
| 旧 fixture 图（**非本轮证据**） | `12:45:54–12:51:01` | `analytics.1440.glass.empty.png`、`workbench.1440.glass.empty.png`、`workbench.1440.glass.demo.png`、`workbench.1366.glass.demo.png` 是上一阶段旧代码产物；**本轮未重拍**，仅在需要说明“三态形态”时作历史参考，不参与本轮判据 |

数字来源速查：40/44/104/Σ 口径 → `b1-real-db-verify.txt`；18/12/8/2、593、28→2、4 天堆积 → `.tmp-dsh/back/db-bias.txt`；
98/702/8.04/588 与 19/19 → `frontend/reports/map-page-probe.{txt,json}`；40/44/17+16+5+2 → `frontend/reports/workbench-probe.{txt,json}`；
16/16 与四视口数值 → `b1-two-pages.{txt,json}`；93.2 等评分 → `GET /api/ai/comprehensive-analysis/all`（T3 实测）。

---

## 10. 每页一句话主角

| 页面 | 主角 | 第一眼该看什么 |
|---|---|---|
| **Analytics**（数据分析） | 近 7 个月预警触发**趋势图** | 指标带第 1 格「AI 整体风险评分 **93/100**」，再顺趋势线看 2026-09 之后是否抬头 |
| **Workbench**（我的工作台） | **我的待办 40 项**的状态分布（18/12/8/2） | 深绿摘要条「我的待办 **40 项** · 未闭环 **30 项**」，与主角图/左栏/队列四处数字一致；44 只在脚注 |
| **AiResults**（AI 推理结果） | **空态本身**（为什么还没有 AI 监测命中点） | 指标带四个 0 → 三段“为什么/什么条件/现在做什么” → 三个入口（派巡检 / 核对 AI 服务 / 重算评分） |
| **监测地图** | **地图本身**（点位聚类） | 5 个灾害点 + 104 台设备聚簇；左栏「设备类型」6 行图例 28/18/18/14/13/7（合计 98）说明簇里是什么 |

---

## 11. 遗留 / 停点

1. **AiTaskManage 未开工（按用户第 7 条停手）**：依赖可运行的 AI 服务；当前只能做静态骨架，未验证任何真实任务数据。
2. **轨迹回放的地图实例从未创建（合并前既有缺口，本轮未验证）**：
   - `trackMapCtrl` 在 `RealTimeMapPage.vue` 里**只有声明与销毁**，从未调用 `createOpenLayersController(trackMapContainer)`；
     主地图的 controller 只绑定 `.ol-map`（地图舞台），轨迹容器 `.track-ol-map` 没有自己的地图实例；
   - `trackPoints` 只用于时间轴 / 进度 / GeoJSON 导出，**未绑定到任何 LineString 图层**；
   - 无轨迹数据时页面显示「暂无可用轨迹」覆盖层空态（`map.1440.glass.track.png`，19:10:05）；
   - 属**合并前既有缺口**（不是本轮 T9 改造引入）；本轮只验证了覆盖层的布局/空态与三 tab 几何一致；
   - 后续补齐路径：track tab 激活时创建独立 OL controller（或复用主地图加轨迹图层）→ 把 `trackPoints` 绑 LineString → 接轨迹接口 + 回放进度。
3. **`check:card-budget` 12 页历史超预算**（均非 B1 四页）：DamageAssessment(4)、ModelManage(8)、SatelliteCompare(7)、
   DataCatalog(6)、DataSources(4)、FieldInspection(7)、HazardDetail(5)、TaskDetail(7)、MobileCommand(4)、
   ZoneDashboard(8)、Settings(5)、WarningDetail(7)；另有 4 处「槽 1 空置」、1 处「第四类占 M2 槽」，共 17 项违规（report 模式不阻断）。
4. **eslint 不覆盖 `.vue`**：配置 `files` 只有 `js/mjs/cjs`（§9.3）；且 `tests/uiCopyLayoutContract.spec.js` 有 1 处既有 `curly` 违规
   （历史遗留，不在 `npm run lint` 范围）。
5. **region 种子口径不一致（T2 发现，本轮不改）**：`data.sql` 的 `region` 表 `500110=渝北区`、`500112=巴南区`，
   而 hazard/device 数据里 `500110=万盛经开区`、`500112=两江新区（渝北）`——同一编码两处指不同地方。
   DashboardService 修复后热力卡按 region 表显示「渝北区」，与灾害点名「万盛经开区…」矛盾（`b1-real-db-verify.txt` §4、`.tmp-dsh/back/db-bias.txt` A.7）。
   **已知限制**：需 Lead 决定是否对齐 region 种子（500110/500112/500113）或接受现状。
6. **后端 Docker 集成测试未跑**：testcontainers 找不到 Docker；41 个 error 全落在 `*IntegrationTest` / `DisasterguardApplicationTests`（环境性）。
7. **旧 fixture 截图未重拍**：12:45–12:51 的 empty/demo 四张（§9.4）仅作历史参考，本轮判据不使用。
8. **AiResults 有结果态未验证**：真实库无 `AI_MONITOR` 结果，仅验证空态；置信度分布条形（5 桶）未在真实数据上跑过。
9. **规范遗留**：`frontend/design-system/disasterguard/VISUAL-REFACTOR-PLAN.md:18` 仍写「材质重置只在 `html[data-skin="glass"]` 下生效」，
   与 v5.15 冲突；该文件不在本轮写范围，需下一轮同步（或由 Lead 决定是否接受“以 AMBIENT-GLASS.md 为准”）。

---

## 12. 本轮改动文件清单（按主题分组，排除 `hardware-sandbox/**` 与 `stash`）

### 12.1 后端：待办口径 + 区域名

| 文件 | 改动 |
|---|---|
| `backend/.../todo/TodoStats.java` | **新增** record（scope/total/open/byStatus/byType；`PENDING+OVERDUE` 才算 open；零计数不入表；`empty()` 兜底） |
| `backend/.../todo/TodoCenterController.java` | `statusStats(scope=mine|all)`：按 `CurrentUser.userId()` 过滤，无身份返回空清单不退化成全表；`byType` 同源查询 |
| `backend/.../todo/TodoStatusStats.java` / `TodoStatusStatsTest.java` | **删除**（被 TodoStats / TodoStatsTest 取代） |
| `backend/.../todo/TodoStatsTest.java` | **新增** 3 条单测 |
| `backend/.../dashboard/service/DashboardService.java` | `inferRegionName` 改查 `region` 表（`findByRegionCode`），查不到 `orElse(regionCode)`；不再用 `hazard.owner` 冒充地名 |

### 12.2 前端：四页与合并

| 文件 | 改动 |
|---|---|
| `frontend/src/views/data/AnalyticsPage.vue` | 指标带材质/字号收回全局；删页面级 `.is-group` 材质补丁；主角仍为趋势图 |
| `frontend/src/views/system/WorkbenchPage.vue` | 唯一数字来源 `scope=mine`；`all` 降为脚注；左栏/队列改 `toTodoTypeRows`；主角图标题与摘要条同源 |
| `frontend/src/views/ai/AiResultsPage.vue` | 指标带 + 主角图位 + 三段空态 + 3 个入口；`page-shell` 视口锁定，结果区唯一滚动 |
| `frontend/src/views/monitor/RealTimeMapPage.vue` | `Map as MapIcon`；设备类型图例；`fitOverlayExtentOnce` + `watch(loading)` 时序；3 tab 只切图层；时间轴常驻；**T9 地图 DOM 常驻 + 轨迹回放绝对定位覆盖层（根治 tab 往返 `display:none` 竞态）** |
| `frontend/src/views/monitor/DeviceMapPage.vue` | **删除**（-1525 行） |
| `frontend/src/router/index.js` | `device-map` 改 redirect 到 `real-time-map`；删除 lazy import 与权限登记 |
| `frontend/src/stores/auth.js` | 4 个角色菜单删 `/dashboard/device-map` |
| `frontend/src/data/dashboardData.js` | 菜单只剩「监测地图」；moduleMeta 改名 |
| `frontend/src/services/dashboardApi.js` | `getTodoStatusStats(scope)` 返回 total/open/byStatus/byType |
| `frontend/src/utils/b1HeroSeries.js` | `TODO_TYPE_META` + `toTodoTypeRows` |
| `frontend/src/styles.css` | 顶层 `.is-group/.is-bare` 全局重置（8214–8230）；指标带/stat-value 全局段 |
| `frontend/src/styles/ambient-glass.css` | 删除 glass 作用域 `.is-group/.is-bare` 副本，留注释 |
| `frontend/src/views/device/DevicesPage.vue`、`hazard/ConfirmationWorkbenchPage.vue`、`hazard/HazardsListPage.vue` | 删 `.is-group` 页面级材质补丁，只留布局 |

### 12.3 脚本 / 测试 / 数据

| 文件 | 改动 |
|---|---|
| `frontend/scripts/dev/b1-two-pages.mjs` | 4 页 × 4 视口闸门 + `SHOTS`/`ALT_SHOTS`（mask / annotate / tab 变体） |
| `frontend/scripts/dev/map-page-probe.mjs` | **新增（探针转正，随本轮提交）**：地图页真机探针（图例/几何/点位/T9 往返），输出 `frontend/reports/map-page-probe.{txt,json}` |
| `frontend/scripts/dev/workbench-probe.mjs` | **新增（探针转正，随本轮提交）**：Workbench 真机探针（单一口径/脚注/M2/滚动），输出 `frontend/reports/workbench-probe.{txt,json}` |
| `frontend/tests/uiCopyLayoutContract.spec.js` | 「设备地图」用例改写为合并后 `RealTimeMapPage` 契约 |
| `scripts/demo/seed-demo.mjs` | 有偏分布：todo 18/12/8/2、类型 45/25/20/10、天权重 55/28/12/5、warnings 60/25/15 + 尖峰、设备 30/22/16/13/8/5/4/2 |
| `scripts/demo/.demo-baseline.json` | baseline 随 seed 更新（seededAt 2026-12-12T05:24:26.337Z） |

### 12.4 报告 / 截图 / 文档

| 文件 | 说明 |
|---|---|
| `frontend/reports/b1-two-pages.{txt,json}` | 16/16 闸门报告（T9 后终版，19:10:05 重跑） |
| `frontend/reports/map-page-probe.{txt,json}` | **新增（随本轮提交）**：地图页真机探针正式输出（**19/19 PASS**，生成时间 **19:24:47** / `2026-12-12T11:24:47.449Z`） |
| `frontend/reports/workbench-probe.{txt,json}` | **新增（随本轮提交）**：Workbench 真机探针正式输出（**10/10 PASS**，生成时间 **19:24:55** / `2026-12-12T11:24:55.483Z`） |
| `frontend/reports/b1-real-db-verify.txt` | **新增**（T2 用户态 PG 复验 + TodoStats 复验小节） |
| `docs/screenshots/2026-12-12-b1-two-pages/*.png` | 本轮 **17 个图片文件有产出/更新**（8 改 + 9 新）；其中 **15 张正式图时间窗 19:09:09–19:10:05**，另有 masked（18:43:27）/ annotated（18:43:34）；12:45–12:51 的 4 张旧 fixture 未重拍（§9.4） |
| `frontend/design-system/disasterguard/AMBIENT-GLASS.md` | v5.15 补条（§9.2.3/4、§9.3、§5.2 II.3、§5.10、§13.9 六条） |
| `frontend/reports/phase18-b1-ai-results-and-map.md` | 本报告 |

> 明确**不在**本轮提交范围：`hardware-sandbox/**`（`esp32s3_node.ino` 修改 + 新增固件目录/文档，属 DSH 硬件工作线）、`stash`、`.tmp-dsh/**`、`output/**`、`node_modules/**`、`dist/**`、`target/**`。

---

## 13. 复现命令

```bash
# 0) 前置：前端 dev :5199 / 后端 :8080（dev profile + POSTGRES_PORT=55432）/ 用户态 PG :55432 已运行

# 1) 四页闸门（16/16）+ 截图 + 报告
cd frontend && node scripts/dev/b1-two-pages.mjs

# 2) 真机探针（headless Chrome CDP；正式脚本与输出走仓库内路径，随本轮提交入库）
cd frontend
node scripts/dev/map-page-probe.mjs     # 输出 reports/map-page-probe.{txt,json}（19 条：图例/几何/点位/T9 往返）
node scripts/dev/workbench-probe.mjs    # 输出 reports/workbench-probe.{txt,json}（10 条：单一口径/脚注/滚动）
# 注：`.tmp-dsh/` 为本轮本地草稿，正式证据以上述仓库内路径为准
node .tmp-dsh/lead/map-roundtrip.mjs    # （Lead 本地草稿）T9 tab 往返：canvas/olSize 全 892×588、点位 702

# 3) 单测与前端检查
cd frontend
node node_modules/vitest/vitest.mjs run
npx eslint src/
npx stylelint "src/**/*.{css,scss,vue}"
node scripts/verify-sfc-integrity.mjs            # check:sfc
node scripts/verify-skin-scope.mjs              # check:skin
node scripts/check-spec-consistency.mjs         # check:spec
node scripts/check-card-budget.mjs --mode=report
node scripts/audit-kpi-paged.mjs --gate
npm run build

# 4) 真实 PG 断言（T2 复现口径，详见 reports/b1-real-db-verify.txt）
TOKEN=$(curl -s -X POST http://127.0.0.1:8080/api/auth/login \
  -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin123"}' | jq -r .data.token)
curl -s -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:8080/api/todo/status-stats?scope=mine' | jq .
curl -s -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:8080/api/todo/status-stats?scope=all'  | jq .
curl -s -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:8080/api/devices/stats' | jq .
# 未认证应为 403（不返回全表）
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:8080/api/todo/status-stats?scope=mine'

# 5) 有偏分布 psql（psql 在 E:\PostgreSQL\18\bin，库 disasterguard_verify @55432）
psql -h 127.0.0.1 -p 55432 -U postgres -d disasterguard_verify -c \
  "SELECT status, COUNT(*) FROM user_todo WHERE user_id=1 GROUP BY status ORDER BY status;"
psql -h 127.0.0.1 -p 55432 -U postgres -d disasterguard_verify -c \
  "SELECT to_char(triggered_at,'YYYY-MM') ym, COUNT(*) FROM warning_event WHERE source='demo' GROUP BY 1 ORDER BY 1;"
psql -h 127.0.0.1 -p 55432 -U postgres -d disasterguard_verify -c \
  "SELECT device_type, COUNT(*) FROM monitoring_device GROUP BY 1 ORDER BY 2 DESC;"

# 6) 后端编译/单测（注意：沙箱内编译需在 .tmp-dsh/back/build 镜像树执行，见 b1-real-db-verify.txt §1）
cd backend && mvn -o -q -DskipTests compile && mvn -o -Dtest=TodoStatsTest test
```

---

## 附：本轮判定为「未验证」的项（汇总）

1. 轨迹回放的真实轨迹渲染：`trackMapCtrl` 从未创建地图实例、`trackPoints` 未绑图层（§11 第 2 条），当前只有覆盖层空态。
2. AiResults 有结果时的置信度分布条形（真实库无数据；§7.3）。
3. 后端 Docker 集成测试（testcontainers 环境缺失；§4.5）。
4. 后端全量 `mvn -o test` 的失败归因（已归因为环境性，但未在无沙箱限制环境下全绿；§4.5）。
