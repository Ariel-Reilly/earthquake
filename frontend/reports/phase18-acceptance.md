# Phase 18 · T4 独立验收审计报告

> 审计员：**dshbaton-audit**（独立于 T1 `dshbaton-front` / T2 `dshbaton-back` / T3 `dshbaton-doc` / T5 提交）
> 审计时间：**2026-12-12 19:13–19:26（+08:00）**（T9 终版证据之后、提交之前）；**19:25–19:33 完成 A1/A2 收尾复核并更新本结论**
> 基线：`db8a423`（tag `v5.14-b1-analytics-workbench`），本轮 Phase 18 工作区**未提交**
> 被审计对象：`frontend/reports/phase18-b1-ai-results-and-map.md` + 其引用的全部代码/截图/探针/接口/SQL 证据
> 审计环境：前端 dev `:5199`、后端 `:8080`（profile=dev、用户态 PG `:55432`、库 `disasterguard_verify`）、headless Chrome `157.0.8103.79`、`E:\PostgreSQL\18\bin\psql.exe`
>
> **审计方式说明（重要）**：本会话虽为 delegated 子会话，但实测拥有 `danger-full-access` 且 **headless Chrome 可以启动**，因此
> 任务书里「可能无法起浏览器/跑 vitest」的降级预案**不需要使用**——闸门、三支真机探针、地图往返、vitest、eslint、stylelint、
> 前端构建、curl、psql 全部为**我在本会话亲自复跑**，不是抄工人输出。所有复跑脚本与产物写在 `.tmp-dsh/audit/`（不提交），
> **没有覆盖任何既有代码/截图/报告**（`git status` 审计前后均为 56 条，逐项一致）。

---

## 0. 结论

### **PASS（A1/A2 已闭环）**（阻断项 0；原应修 2 项均已闭环；可遗留 10 项不变）

| 维度 | 裁决 |
|---|---|
| 用户 7 项验收要求 | **7/7 PASS**（逐条见 §2；均以真机/接口/SQL/截图为证，详见 §1） |
| 四页 × 四视口闸门 | **16/16 PASS**（我独立复跑，数值与 `b1-two-pages.txt` 逐项一致） |
| 真机探针 | 地图 **19/19**、Workbench **10/10**（我独立复跑通过） |
| 数字真实性 | 抽查 **22 组数字/结论，21 组完全吻合**；原 1 组不符（`map.1440.ios` 的 SHA 描述）已由 doc 订正并经我复核（A1 闭环，见 §10） |
| 提交就绪度 | 应提交 **54 个文件**（47 项原有改动 + 6 项探针转正 + 本验收报告）；**9 个 `hardware-sandbox/**` 改动必须排除**（见 §5） |

**A1/A2 闭环状态（19:25–19:33 复核）**：**A1 已订正**——`phase18-b1-ai-results-and-map.md` §6.3 现已写「SHA256 **与 `.glass` 图完全相同**（该页 M2=0、无玻璃材质，皮肤开关不产生像素差异）」，我逐字核对无误；**A2 已转正**——`frontend/scripts/dev/map-page-probe.mjs`（19 条）与 `frontend/scripts/dev/workbench-probe.mjs`（10 条）新增入库，输出固定写 `frontend/reports/map-page-probe.{txt,json}`、`frontend/reports/workbench-probe.{txt,json}`，正式证据 **19/19 PASS（11:24:47.449Z）/ 10/10 PASS（11:24:55.483Z）**，断言与转正前草稿逐条等价、脚本按 `import.meta.url` 解析路径、无 `.tmp-dsh` 硬编码（详见 §10）。因此本报告结论由「条件 PASS」升级为 **PASS**。

**放行理由一览**：闸门 16/16、地图探针 19/19（含 T9 四条往返断言）、Workbench 探针 10/10、路由/菜单 6/6、地图 tab 往返
9 个采样点全等、vitest 43 文件/381 用例全 PASS、eslint/stylelint 0 error、`npm run build` ✓、check:sfc 140/140、
check:skin 235 文件 0 违反、check:spec 硬冲突 0、kpi-paged gate PASS；接口 `mine=40 / all=44 / Σ=total / devices 104=89+15 /
未认证 403` 与 psql 有偏分布 `18/12/8/2`、`593`、`28→2` 全部由我独立复算一致。

---

## 1. 独立复跑与复算结果（真机证据，非引用）

> 本表每一行都是**我本会话执行的命令**；产物在 `.tmp-dsh/audit/`。复跑时间见「时间」列。

| # | 项目 | 我执行的命令（审计副本） | 我的结果 | 时间（本地） |
|---|---|---|---|---|
| 1 | 四页 × 四视口闸门 | `node .tmp-dsh/audit/gate.audit.mjs`（源=`frontend/scripts/dev/b1-two-pages.mjs`，仅改输出目录） | **16/16 PASS**；M2/hero/固定层/滚动层/裁切 16 行数值与 `frontend/reports/b1-two-pages.txt` **逐项一致**；`generatedAt 11:17:07.138Z` | 19:15:38–19:17:07 |
| 2 | 地图页真机探针 | `node .tmp-dsh/audit/map-probe.audit.mjs` | **19/19 PASS**（图例 6 行=28/18/18/14/13/7 合计 98；无 legend-empty；点位 702；zoom 8.04；三 tab layout/stage/scroller 几何全等；T9 四条全 PASS） | 19:15:11 |
| 3 | Workbench 真机探针 | `node .tmp-dsh/audit/workbench-probe.audit.mjs` | **10/10 PASS**（摘要条=主角图标题=队列头=左栏 `17+16+5+2` = **40** = 接口 `mine.total`；脚注「全员排队 44 项」= `all.total`；无「待我处理」；可见 M2=3） | 19:15:19 |
| 4 | 地图 tab 往返（T9 防线） | `node .tmp-dsh/audit/roundtrip.audit.mjs`（源=Lead 脚本，仅改输出目录/端口） | **9/9 采样点全部相等**：`canvas=1 canvasCss=892x588 canvasPx=892x588 olSize=892x588 items=702 zoom=8.037980964669256`（与 Lead `map-roundtrip.txt` 逐字一致，含 `+4s` 采样） | 19:19 |
| 5 | 路由 / 菜单（我自写，不在工人证据内） | `node .tmp-dsh/audit/route-check.audit.mjs` | **6/6 PASS**：浏览器打开 `/dashboard/device-map` 后 `location.pathname` 实为 `/dashboard/real-time-map`（Vue Router 客户端 redirect，非 HTTP 302）；重定向后 `[data-map-hero]` 可见 892×588；正文无「设备地图」；「监测地图」出现；无 device-map 菜单链接；三 tab 文案正确 | 19:18:58 |
| 6 | 单元测试 | `node node_modules/vitest/vitest.mjs run`（workdir `frontend`） | **43 文件 / 381 用例全 PASS**，3.47s，exit 0 | 19:17:36 |
| 7 | eslint | `npx eslint src/` | **0 error**，exit 0 | 19:17 |
| 8 | stylelint | `npx stylelint "src/**/*.{css,scss,vue}"` | **0 error**，exit 0 | 19:17 |
| 9 | 前端构建 | `npm run build` | **✓ built in 10.06s**，exit 0 | 19:18 |
| 10 | SFC 完整性 | `node scripts/verify-sfc-integrity.mjs` | 扫描 140 个 `.vue`，**通过 140 / 失败 0** | 19:14 |
| 11 | 皮肤作用域 | `node scripts/verify-skin-scope.mjs` | 扫描 235 文件，**违反 0** | 19:14 |
| 12 | 规范一致性 | `node scripts/check-spec-consistency.mjs` | 269 条数值约束，**硬冲突 0 组**，info 3 组（不阻断） | 19:14 |
| 13 | 卡面预算（report） | `node scripts/check-card-budget.mjs --mode=report` | 违规 17 项（**12 页** M2 历史超预算，均非 B1 四页）；B1 静态自声明 M2 = Analytics **3** / Workbench **3** / AiResults **2** / Map **0** | 19:14:53 |
| 14 | KPI 分页 gate | `node scripts/audit-kpi-paged.mjs --gate` | **无未登记命中**；豁免 8 条全命中，exit 0 | 19:14 |
| 15 | 待办接口 | curl `POST /api/auth/login`（admin）+ `GET /api/todo/status-stats` | `mine: total=40 open=30 ΣbyStatus=40 ΣbyType=40`；`all: total=44 open=34 Σ=44`；`scope=BOGUS` 回落 mine；**未认证=403（不返回数据）** | 19:14:02 |
| 16 | 多账号口径 | curl 各角色 `scope=mine` | expert/duty/fieldops/aiengineer 各 **1**、sysadmin **0**（空 map）、commander **403**（无 todo:view） | 19:16 |
| 17 | 设备统计 | curl `/api/devices/stats` | `{"total":104,"online":89,"offline":15}`（104=89+15） | 19:14:02 |
| 18 | 视口接口计数 | curl `/api/{devices,hazards,warnings}/viewport` | 104 / 5 / 593 | 19:16 |
| 19 | AI 风险评分 | curl `/api/ai/comprehensive-analysis/all` | `93.2/78.5/72/71.1/62.3` → 页面 `Math.round(max)` = **93**（不是 Phase17 的 92） | 19:16 |
| 20 | 用户态 PG SQL | `psql -p 55432 disasterguard_verify` | `user_todo` 状态 **CANCELLED 2 / COMPLETED 8 / OVERDUE 12 / PENDING 18**；`warning_event` **593**；设备类型 **camera 28 > crack 18 = gnss 18 > rain 14 > inclin 13 > water 7 > weather 4 > soil 2**；在线 **89** / 离线 **15** | 19:16 |
| 21 | AiResults 空态前提 | psql `hazard_point GROUP BY source` | **仅 `GOV_PUBLIC=5`，`AI_MONITOR` = 0 行** → 空态文案「`source='AI_MONITOR'` 目前是 0 行」成立 | 19:16 |
| 22 | region 种子口径 | psql `hazard_point LEFT JOIN region` | `500110`：hazard owner「万盛经开区…」vs region「**渝北区**」；`500112`：hazard「两江新区…」vs region「**巴南区**」——T2 已知限制复现成立 | 19:16 |
| 23 | 截图肉眼核对 | `read_image` 11 张 + 像素 diff（Pillow 12.3.0） | analytics / workbench / ai-results / map 玻璃与非玻璃共 8 张 + masked + annotated + map devices/track 变体：无裁切、无空白、图例/数字正确（详见 §2 各行）；另外核对 Lead 的 `roundtrip-4/8` 底图满幅 | 19:20–19:24 |

> 运行环境说明：`.tmp-dsh/front/*.mjs` 与 `frontend/scripts/dev/b1-two-pages.mjs` 的原件会把输出写回**既有证据文件**；
> 为遵守「不改既有证据」，我把三个脚本复制到 `.tmp-dsh/audit/` 并**只**改输出目录（`OUT_DIR`/`REPORTS`），
> 逻辑与判据一行未改；`b1-two-pages.mjs` 的 diff 也只新增了 4 页/截图/登录态，判据 a–f 未动（我核对过 `git diff`）。

---

## 2. 用户 7 项要求逐条裁决

| # | 用户要求（原文摘要） | 我的独立证据 | 与报告一致性 | 裁决 |
|---|---|---|---|---|
| 一 | Workbench 同屏**只能有一个「待办」总数**；按当前用户过滤；全员排队量不得进「我的」清单 | 我复跑 Workbench 探针 10/10：摘要条 **40 项**、主角图标题「我的待办 **40** 项」、队列头 **40 项**、左栏 `17+16+5+2=40`；脚注「全员排队 **44** 项 · 6 类（不在我的清单内）」；`body` 无「待我处理」；接口同时刻 `mine=40 / all=44`；截图中「更新于 **19:09**」与 19:09:25 时间戳自洽 | 完全一致（40/40/40/40，44 只在脚注） | **PASS** |
| 二 | Analytics **唯一主角**二选一；AI 整体风险评分降到 **24px 并入指标带**；**遮标题截图**存在 | 复跑闸门：Analytics hero=`trend` 240/200/48/48px，其余 3 页主角形态各不相同；`styles.css` `.stat-value{font-size:24px}` 全局唯一定义，AnalyticsPage 无页面级覆写；接口复算评分 **93**（93.2 最大）；我肉眼核对 `analytics.1440.glass.png`（指标带第 1 格「AI 整体风险评分 **93/100**」）与 `analytics.1440.glass.masked.png`（标题/标签隐藏后仍先读到 93/100、67%、4 个、1 个 + 趋势线）、`analytics.1366.hero-annotated.png`（红框标注 48px 命中 `<700px` 容器） | 一致；报告把 Phase17 的「92」更正为 **93**，接口/截图/代码三处同源 | **PASS** |
| 三 | 用户态 PG 真实 SQL：`mine 40 / all 44 / Σ=total / devices 104=89+15` | 我用 curl 直接复测：`mine.total=40`、`all.total=44`、`ΣbyStatus=ΣbyType=total`（40/44）、`devices 104=89+15`；`open=30=18+12`、`all.open=34=22+12`；零计数不入表（sysadmin 空 map）；未认证 **403**；`scope=BOGUS`→mine；commander 403。**全部与 `b1-real-db-verify.txt` 一致** | 一致（且我是独立 curl+psql，不依赖其文本） | **PASS** |
| 四 | 演示分布**有偏**：`user_todo 18/12/8/2`、warnings **593 长尾**、设备类型 **28→2** | psql 独立复算：user_todo 18/12/8/2（最长/最短 9 倍）；warning_event 593（demo 588 + AI_AUTO 5）；设备类型 28/18/18/14/13/7/4/2；Analytics 截图横轴 2026-06→12、峰值 **411** 与「13,12,19,25,43,67,411」口径吻合；`seed-demo.mjs` diff 权重（18/12/8/2、45/25/20/10、55/28/12/5、30/22/16/13/8/5/4/2、60/25/15）与报告一致 | 一致 | **PASS** |
| 五 | `.is-group` 材质重置**全局上提** + 删页面级补丁 + **非玻璃 4 页截图** + `check:skin` **0 违反** | `styles.css:8214-8230` 顶层全局规则（5 条 `!important`，不跟随 `data-skin`，与报告行号一致）；`ambient-glass.css` 内只剩注释、无副本；`frontend/src/views/**` 页面级材质 `!important` 补丁 grep **0 命中**；`check:skin` 235 文件 **0 违反**；4 页 `*.1440.ios.png` 齐全。逐像素对比：analytics glass↔ios 差 **359,420px(27.7%)**、workbench **469,607px(36.2%)**（皮肤确实生效）；**ai-results 0px、map 0px**（两页无玻璃材质，见 A1） | 4 页齐、`check:skin` 0；报告 §6.3 对 map 的 SHA 描述已订正并经我复核（§10 A1） | **PASS** |
| 六 | AiResults 空态**说人话** + 地图页合并（DeviceMapPage 删除、router redirect、菜单只剩「监测地图」、5 灾害+104 设备聚类图例、三 tab 只切图层、tab 回切正常） | AiResults 截图可见「推理结果总数/已评估/高置信度/AI 综合分」四格全 **0** + 「置信度分布 — 还没有推理结果」+ 三段「为什么/什么条件/现在做什么」+ 3 个真实入口；空态前提经 psql 证实（AI_MONITOR 0 行）。地图：`DeviceMapPage.vue` 已删除（-1525 行）、`git grep` 无残留引用；**真机 6/6**：`/dashboard/device-map` 实际跳转 `/dashboard/real-time-map`、地图主角 892×588 可见、正文无「设备地图」、菜单「监测地图」、三 tab 文案正确；探针 19/19：左栏 5/104/593/0、设备类型图例 6 行 28/18/18/14/13/7（合计 98=接口 top6）、点位 702；三 tab 的 layout/stage/scroller 几何**全等**且 track tab 下地图舞台仍可见（绝对定位覆盖层）；tab 往返 9 采样全等（T9 根治）。已知：轨迹回放 tab 只有「暂无可用轨迹」空态（合并前既有缺口，见 L1） | 一致（含已知限制） | **PASS** |
| 七 | **停点**：AiTaskManage 不动 | `git status --porcelain backend/.../AiTaskManagePage.vue` 空；`git diff --stat` 该文件 0 行；文件 mtime 仍是 2026-12-09。本轮改动集 47 项中无 AI 任务管理相关文件 | 一致 | **PASS** |

**附带确认**（不属于 7 项但审计必查）：

- **T6→T9 三处真机 bug 的修复成立**：①`Map as MapIcon` 改名导入（`legend-empty` 修复前证据 `.tmp-dsh/lead/map-state.txt` 里 `deviceTypeRows: []` / `"当前视野没有设备"` 与我复跑的 6 行图例对照，因果链成立）；②`fitOverlayExtentOnce` 尺寸守卫（探针 zoom=8.04、点位 702、舞台 892×588）；③T9 地图常驻 + 轨迹覆盖层（我的 19/19 探针 + 9 点往返全等）。**闸门确实覆盖不到 tab 往返**（`SHOTS` 只做单次快照），探针是唯一防线（见 A2）。
- **报告数字的「来源可追溯」**：§1 的 22 组数字我逐组回查了 `b1-two-pages.txt/json`、`map-probe.json`、`workbench-probe.json`、`b1-real-db-verify.txt`、`db-bias.txt`、接口与 psql——**未发现凭空数字**。

---

## 3. 问题分级

### 阻断（0 项）
无。

### 应修（2 项，均已闭环 —— 复核记录见 §10）

**A1 · 报告事实错误：`map.1440.ios.png` 的 SHA 描述与证据相反（提交前订正，1 行）**
- 报告原文（§6.3 表）：「监测地图 | `map.1440.ios.png` | 19:09:49 | **SHA256 不同**（地图瓦片/图层本身不依赖玻璃皮肤，差异来自周边壳层）」。
- 我的实测：`map.1440.glass.png` 与 `map.1440.ios.png` **SHA256 完全相同**（`377e2c7887a28412…`），Pillow 逐像素 diff = **0 像素**。
- 原因：监测地图页 M2=0、无玻璃材质，皮肤开关对该页**本来就不产生像素差异**（与 AiResults 同理，报告对 AiResults 写「相同」是对的）。
  另：我复跑闸门时这两张图出现 47px 差异、且落在左下「演示数据」徽标处（非皮肤区域），属地图瓦片/动画的抓取时序抖动，**不是皮肤差异**。
- 建议改法：「SHA256 **相同**，**0** 像素差异（该页 M2=0、无玻璃材质，皮肤开关不产生可见差异；与 AiResults 同因）」。**不要重拍/替换图片**——图是真的、抓取流程也确实移除了 `data-skin`。
- 影响：不改变任何 PASS 判定；但若原样提交，报告会带上一条**与仓库内证据相反**的陈述。
- **闭环（19:25 复核）**：doc 已把该行改为「SHA256 **与 `.glass` 图完全相同**…」；我核对 §6.3 全表 4 行：analytics/workbench 仍写「不同」（正确）、ai-results/map 均写「相同」（正确），与像素 diff（27.7% / 36.2% / 0 / 0）完全对应。

**A2 · 证据可复查性：T9 的唯一回归防线只存在于 `.tmp-dsh/`（提交前建议处理）**
- 现状：`map-probe`（含 T9 四条往返断言）、`workbench-probe`、`map-roundtrip`、我的 `route-check` 全部位于 `.tmp-dsh/`，而 `.gitignore:155` 忽略 `.tmp-*/`；报告 §13 的复现命令也写的是 `node .tmp-dsh/front/map-probe.mjs` 等路径——**提交后这些路径与证据在仓库内不存在，复现命令失效，T9 的回归防线也随之消失**。
- 建议（二选一，提交前定）：① 把 `map-probe.mjs` / `workbench-probe.mjs`（可合并为 `scripts/dev/probe-pages.mjs`）连同最新输出复制进 `frontend/scripts/dev/` 与 `frontend/reports/` 并纳入提交；② 明确不纳入，但把报告 §13 改成「证据为本地临时产物（`.tmp-dsh`，不入库），复现需按脚本段落自建」，避免读者按命令找不到文件。
- 影响：不影响本轮功能成立；影响的是**下一轮谁还能复跑 T9 防线**。task-4 的提交清单明确排除 `.tmp-dsh/**`，所以此条按「建议」记录，不阻断。
- **闭环（19:24 复核）**：已采用方案 ① 转正——6 个文件入库（2 脚本 + 4 输出），正式证据 19/19 PASS `11:24:47.449Z`、10/10 PASS `11:24:55.483Z`；报告 §2/§8.5.3/§9.2/§9.4/§12.2/§12.4/§13 已回填仓库内路径与时间，旧 `.tmp-dsh/front/map-probe|workbench-probe` 引用 **0 处**（§10 逐项复核）。

### 可遗留（10 项；均已在 phase18 报告中列明或属既有债务）

| # | 项 | 判定 |
|---|---|---|
| L1 | **轨迹回放的地图实例从未创建**（`trackMapCtrl` 只声明/销毁、`trackPoints` 未绑图层），tab 只有「暂无可用轨迹」空态 | 合并前既有缺口，本轮未验证真实轨迹渲染；报告 §11.2 已列 → 可遗留 |
| L2 | **AiResults 有结果态未验证**（真实库 `AI_MONITOR` 0 行；置信度 5 桶未在真实数据跑过） | 报告 §7.3 已列；我已 psql 证伪空态前提 → 可遗留 |
| L3 | `check:card-budget` **12 页历史超预算**（DamageAssessment 4 / ModelManage 8 / SatelliteCompare 7 / DataCatalog 6 / DataSources 4 / FieldInspection 7 / HazardDetail 5 / TaskDetail 7 / MobileCommand 4 / ZoneDashboard 8 / Settings 5 / WarningDetail 7），均非 B1 四页 | 我复跑确认 17 项违规；报告 §11.3 已列 → 可遗留 |
| L4 | **eslint 配置不覆盖 `.vue`**（`files: js/mjs/cjs`）；`tests/` 有历史 lint 债务 | 我核对 `tests/uiCopyLayoutContract.spec.js` **改动前后同为 1 处 curly**（HEAD 版 69 行→现 75 行，非本轮引入）；报告 §11.4 已列 → 可遗留 |
| L5 | **region 种子口径不一致**（500110/500112 在 region 表与 hazard/device 数据里指不同地方） | 我用 psql 独立复现；报告 §11.5 已列，等 Lead 决策 → 可遗留 |
| L6 | **后端 Docker 集成测试环境性未跑**（testcontainers 找不到 Docker，41 个 error 全在 `*IntegrationTest`） | 报告 §4.5/§11.6 已列 → 可遗留（见 §7） |
| L7 | 12:45–12:51 的 **4 张旧 fixture 截图未重拍**（`analytics.1440.glass.empty`、`workbench.1440.glass.empty`、`workbench.1440.glass.demo`、`workbench.1366.glass.demo`） | 报告 §9.4 明确标注「非本轮证据」，不参与判据 → 可遗留 |
| L8 | `VISUAL-REFACTOR-PLAN.md:18` 仍写「材质重置只在 `html[data-skin="glass"]` 下生效」，与 v5.15 规范冲突 | 报告 §11.9 已列，不在本轮写范围 → 可遗留 |
| L9 | `docs/FRONTEND_API.md:105-109` 仍把「设备地图 `/dashboard/device-map`」当独立页面文档化；`dashboardData.moduleMeta['/dashboard/real-time-map'].title` 仍为「实时监测地图」而菜单为「监测地图」 | 文档/死数据债务（`moduleMeta` 当前**无任何消费者**，grep 确认只定义不使用）→ 可遗留 |
| L10 | 冷缓存首访时，tab 回切后底图瓦片约 1–4s 才铺满（我的 fresh-profile 复跑实测） | **说明性、非缺陷**：canvas/OL 尺寸/点位在切换瞬间即正确（白图根因 `display:none` 竞态已消除）；属瓦片异步加载+网络时序。报告 §8.5.3 的「底图满幅」结论在其 19:07 证据（我逐图核对 `roundtrip-4/8`）成立 |

---

## 4. 报告数字真实性抽查（我复算 vs 报告声明）

| 报告声明 | 我的独立复算 | 结论 |
|---|---|---|
| `generatedAt 2026-12-12T11:10:05.490Z`（=19:10:05）、16 条 `pass:true` | 读 `b1-two-pages.json`：`11:10:05.490Z`、results 16 / pass 16 / shots 15 | ✅ |
| 15 张正式截图 19:09:09–19:10:05 | 文件系统 8 Modified + 9 New，其中 15 张 mtime 落在该窗口 | ✅ |
| 本轮「17 个图片文件有产出/更新（8 改 + 9 新）」 | `git status` 截图目录恰 17 项（8 M + 9 ??） | ✅ |
| 地图探针 19/19，`11:08:10.197Z` | json `pass=true failed=0 checks=19 generatedAt=11:08:10.197Z`；我复跑同样 19/19 | ✅ |
| Workbench 10/10，`10:41:18.875Z` | json `pass=true checks=10 generatedAt=10:41:18.875Z`；我复跑同样 10/10 | ✅ |
| `mine=40 / all=44 / open=30,34 / Σ=total` | curl 实测 `40/44/30/34`，`ΣbyStatus=ΣbyType=40/44` | ✅ |
| `devices 104 = 89+15` | curl + psql 双证 | ✅ |
| 未认证 403（不返回全表） | curl 无 token → **403** | ✅ |
| user_todo 18/12/8/2、最长/最短 9 倍 | psql 逐状态计数一致 | ✅ |
| warning_event 593（demo 588 + AI_AUTO 5） | psql `source` 分组：588+5=593 | ✅ |
| 设备类型 28→2、在线 89/离线 15 | psql 8 类计数一致 | ✅ |
| 图例 6 行合计 98 = 接口 top6（总数 104） | 探针 DOM=98、接口 top6=98（28+18+18+14+13+7） | ✅ |
| 点位 702 = 5+104+593、zoom 8.04 | 探针 `getItems().length=702`、`zoom=8.0379…` | ✅ |
| 三 tab stage 588/588/588/588 | 探针与闸门一致（1440×900） | ✅ |
| 评分 93.2/78.5/72/71.1/62.3 → 93 | curl `/api/ai/comprehensive-analysis/all` 完全一致 | ✅ |
| 趋势 13,12,19,25,43,67,411 | psql 月度 demo 3/13/12/19/25/43/67/406 + 5 AI_AUTO = 411；截图峰值 411 | ✅ |
| B1 四页静态 M2 = 3/3/2/0 | card-budget 输出 `Analytics 3/0=3`、`Workbench 3/0=3`、`AiResults 2/0=2`、Map 无 M2 | ✅ |
| 全站 12 页历史超预算 / 违规 17 项 | card-budget `--mode=report` 逐页清单一致 | ✅ |
| check:skin 235 文件 0 违反；check:sfc 140/140；check:spec 硬冲突 0 | 三项脚本我自己复跑，输出一致 | ✅ |
| vitest 43 文件 / 381 用例 | 我复跑 `43 passed / 381 passed` | ✅ |
| eslint 0 / stylelint 0 / build ✓（10.01s） | 我复跑 0 / 0 / 10.06s | ✅ |
| `data.sql` region 500110/500112 与 hazard 业务数据互斥 | psql JOIN 复现（渝北区 vs 万盛经开区…） | ✅ |
| AiResults「`hazard_point` 里 `source='AI_MONITOR'` 目前 0 行」 | psql：唯一 source=`GOV_PUBLIC`×5，AI_MONITOR=0 | ✅（报告标注「T4 可复核」，已复核） |
| 地图 `.ios` 与 `.glass` 「SHA256 不同」 | SHA 完全相同、像素 diff 0 | ⚠→✅ **已订正（A1 闭环）**：报告 §6.3 现写「SHA256 与 `.glass` 完全相同」 |

---

## 5. 应提交文件清单（**54 项** = 47 项原有改动 + 6 项探针转正 + 本验收报告；按主题分组）

> 生成方式：`git status --porcelain -uall` 逐项过一遍，**排除** `hardware-sandbox/**`、`.tmp-dsh/**`、`output/**`、
> `node_modules`、`dist`、`target` 后得 **53 项**（含 A2 转正的 6 个探针文件）；再加本验收报告共 **54 项**。提交前请再跑一次清单核对。

### A. 后端 · 待办口径 + 区域名（6）
```
M  backend/src/main/java/cn/disasterguard/dashboard/service/DashboardService.java
M  backend/src/main/java/cn/disasterguard/todo/TodoCenterController.java
D  backend/src/main/java/cn/disasterguard/todo/TodoStatusStats.java
D  backend/src/test/java/cn/disasterguard/todo/TodoStatusStatsTest.java
?? backend/src/main/java/cn/disasterguard/todo/TodoStats.java
?? backend/src/test/java/cn/disasterguard/todo/TodoStatsTest.java
```

### B. 前端源码 · 四页收口 + 地图合并（15）
```
M  frontend/src/views/data/AnalyticsPage.vue
M  frontend/src/views/system/WorkbenchPage.vue
M  frontend/src/views/ai/AiResultsPage.vue
M  frontend/src/views/monitor/RealTimeMapPage.vue
D  frontend/src/views/monitor/DeviceMapPage.vue
M  frontend/src/router/index.js
M  frontend/src/stores/auth.js
M  frontend/src/data/dashboardData.js
M  frontend/src/services/dashboardApi.js
M  frontend/src/utils/b1HeroSeries.js
M  frontend/src/styles.css
M  frontend/src/styles/ambient-glass.css
M  frontend/src/views/device/DevicesPage.vue
M  frontend/src/views/hazard/ConfirmationWorkbenchPage.vue
M  frontend/src/views/hazard/HazardsListPage.vue
```

### C. 闸门脚本 / 测试 / 演示数据（4）
```
M  frontend/scripts/dev/b1-two-pages.mjs
M  frontend/tests/uiCopyLayoutContract.spec.js
M  scripts/demo/seed-demo.mjs
M  scripts/demo/.demo-baseline.json
```

### C2. 探针转正 · A2 闭环新增（6）
```
?? frontend/scripts/dev/map-page-probe.mjs       # 19 条断言（地图页回归防线）
?? frontend/scripts/dev/workbench-probe.mjs      # 10 条断言（Workbench 单一口径防线）
?? frontend/reports/map-page-probe.txt           # 19/19 PASS，2026-12-12T11:24:47.449Z
?? frontend/reports/map-page-probe.json
?? frontend/reports/workbench-probe.txt          # 10/10 PASS，2026-12-12T11:24:55.483Z
?? frontend/reports/workbench-probe.json
```

### D. 文档 / 报告 / 设计规范（5）
```
M  frontend/design-system/disasterguard/AMBIENT-GLASS.md        # v5.15 六条硬约束
?? frontend/reports/b1-real-db-verify.txt                        # T2 用户态 PG 复验
M  frontend/reports/b1-two-pages.json                            # 16/16 终版
M  frontend/reports/b1-two-pages.txt
?? frontend/reports/phase18-b1-ai-results-and-map.md             # Phase 18 主报告
```

### E. 截图 · 17 张（`docs/screenshots/2026-12-12-b1-two-pages/`）
```
M  analytics.1440.glass.png / analytics.1440.ios.png / analytics.1366.glass.png
M  analytics.1366.hero-annotated.png / analytics-report.1440.glass.png
M  workbench.1440.glass.png / workbench.1440.ios.png / workbench.1366.glass.png
?? analytics.1440.glass.masked.png
?? ai-results.1440.glass.png / ai-results.1440.ios.png / ai-results.1366.glass.png
?? map.1440.glass.png / map.1440.ios.png / map.1366.glass.png
?? map.1440.glass.devices.png / map.1440.glass.track.png
```
（12:45–12:51 的 `analytics.1440.glass.empty.png` / `workbench.1440.glass.empty.png` / `workbench.1440.glass.demo.png` / `workbench.1366.glass.demo.png` **未被本轮改动**，不在提交集内。）

### F. 本验收报告（1）
```
?? frontend/reports/phase18-acceptance.md
```

### **明确不得提交（9 项，全部在当前工作区为脏状态，极易被 `git add -A` 误收）**
```
M  hardware-sandbox/firmware/esp32s3_node/esp32s3_node.ino
?? hardware-sandbox/firmware/board_a_node/board_a_node.ino
?? hardware-sandbox/firmware/board_c_node/board_c_node.ino
?? hardware-sandbox/firmware/bringup/node_bringup.ino
?? hardware-sandbox/firmware/bringup/node_bringup/node_bringup.ino
?? hardware-sandbox/firmware/bringup/node_bringup/README.md
?? hardware-sandbox/firmware/bringup/node_bringup/_probe.txt
?? hardware-sandbox/firmware/pump_test/pump_test.ino
?? hardware-sandbox/板A板C_上电自检与固件起点.md
```
- 判定依据：① 这 9 项 mtime 全部在 **11:04–13:28**，早于本轮 B1 收口（T6–T9 在 18:00 之后）；② 内容属 DSH 硬件工作线（固件/上电自检），与 B1 四页无关；③ phase18 报告 §0/§12 声明「没改 `hardware-sandbox/**` 与 `stash`」。
- **`stash@{0}`（2026-10-25 19:23，「非本次修复的遗留改动」）未被动过**：`git stash list --date=iso` 时间戳未变。
- **禁止用 `git add -A` / `git add .`**；建议显式路径：
```bash
git add backend/src frontend/src frontend/scripts frontend/tests scripts/demo \
        frontend/design-system/disasterguard/AMBIENT-GLASS.md \
        frontend/reports docs/screenshots/2026-12-12-b1-two-pages
# 复核后再提交：
git status --short | grep -E 'hardware-sandbox|\.tmp-dsh' && echo '⚠ 有非本轮文件被 add，撤销后再提交'
```

### 不该提交、但本会话存在的构建/临时产物（均已被 .gitignore 覆盖，无需动作）
`frontend/node_modules/`、`frontend/dist/`、`backend/target/`、`output/`、`.tmp-dsh/`（含我全部审计证据与探针副本）。
我核对 `git check-ignore -v`：`.tmp-*/`（155 行）、`frontend/node_modules/`（2）、`frontend/dist/`（3）、`backend/target/`（24）、`/output/`（231）全部命中。

---

## 6. 提交信息与 tag 建议

**Commit message 建议**（沿用仓库 `type(scope): 摘要` 风格）：
```
feat(b1): AiResults 真空态 + 监测地图合并，四页闸门/真机探针收口

- AiResults：指标带 + 真空态三段「为什么/什么条件/现在做什么」+ 3 个真实入口；静态/可见 M2=2
- 地图合并：删除 DeviceMapPage（-1525 行），/dashboard/device-map 改 redirect；菜单只剩「监测地图」；
  三 tab 只切图层；T9 地图 DOM 常驻 + 轨迹回放绝对定位覆盖层（根治 tab 往返 display:none 竞态）
- Workbench：唯一数字来源 scope=mine，40/40/40/40 同源，全员排队 44 只做脚注
- Analytics：AI 整体风险评分并入指标带 24px，92→93 口径更正
- 后端：TodoStats 按 user_id 过滤 + open 口径 + 零计数不入表；DashboardService 区域名改查 region 表
- 演示数据：seed 有偏分布（user_todo 18/12/8/2、warnings 593 长尾、设备类型 28→2）
- 规范 v5.15：.is-group/.is-bare 材质重置全局上提（styles.css），页面级补丁清零
- 探针转正：map-page-probe（19 条）/ workbench-probe（10 条）入库为真机回归防线，正式输出 19/19、10/10
- 验证：四页×四视口闸门 16/16；map-page-probe 19/19；workbench-probe 10/10；vitest 381/381；build ✓
```

**Tag 建议**：`v5.15-b1-ai-results-map`（`v5.14-b1-analytics-workbench` 的下一号，语义「AiResults + 地图合并」；我核对 `git tag -l 'v5.15*'` 为空，不冲突）。建议 annotated tag：
```
git tag -a v5.15-b1-ai-results-map -m "B1 四页收口：AiResults 真空态 + 监测地图合并（16/16 闸门、19/19 地图探针、381/381 vitest）"
```
（提交顺序建议：先 `git add` 白名单 → 提交 → 打 tag → 只在你授权后 `git push --tags`；**本轮不要推送远端**，与报告 §0 声明一致。）

---

## 7. 我无法独立复跑 / 未验证项清单

| # | 项 | 原因 | 依赖 |
|---|---|---|---|
| 1 | 后端 `mvn -o -q -DskipTests compile`、`-Dtest=TodoStatsTest test`、全量 `mvn -o test`（含 6F/137E 与加 argLine 后 0F/41E 的两次环境性结果） | 未独立复跑 Maven（避免污染 `backend/target`；报告声明在 `.tmp-dsh/back/build` 镜像树执行）。**已补偿**：我静态审读了 `TodoStats`/`TodoCenterController` 全部源码（过滤/口径/零计数/空兜底逻辑正确），并用真机接口复算了 40/44/Σ/403/多账号边界 | **依赖 `b1-real-db-verify.txt` §1 原始输出**（未独立复跑） |
| 2 | 后端 Docker 集成测试（8 个 `*IntegrationTest` / `DisasterguardApplicationTests`） | 环境无 Docker（testcontainers 不可用） | 环境性，**未跑** |
| 3 | 轨迹回放的真实轨迹渲染 | 功能本身未实现（`trackMapCtrl` 从未创建地图实例、`trackPoints` 未绑图层），只有空态 | **未验证**（既有缺口 L1） |
| 4 | AiResults「有结果时」的置信度分布条形（5 桶） | 真实库 `AI_MONITOR` = 0 行（我已 psql 证实），无数据可验 | **未验证**（L2） |
| 5 | `--only=mask` / `--only=annotate` 的 ALT_SHOTS **生成流程** | 我**没有重跑**（避免覆盖 18:43 的既有截图）；但我核对了脚本实现（MASK_TITLES/ANNOTATE_HERO）与产物内容/时间戳 | 产物已肉眼核对，生成流程**未独立复跑** |
| 6 | T6→T7→T8→T9 **中间轮次**的历史数值（18:51 / 18:55 / 19:02 / 19:03 的 canvas/尺寸） | 那些文件每轮被覆盖，当前只剩终版；报告自己也注明「T4 以终版为准」 | **依赖 Lead 历史记录**；**终版我已独立复跑**（9 点全等） |
| 7 | 提交动作本身（T5） | 任务停点：T4 只审计不提交 | 待 Lead 授权 T5 |
| 8 | `git stash@{0}` 内容 | 与本轮无关（2026-10-25），仅确认未被本轮触碰 | 未审计内容（不需要） |

> 另：**截图不能做字节级对账**——页面含实时读数（Workbench 左栏「更新于 19:09」、今日完成数等）与地图瓦片时序，
> 我复跑闸门得到的 15 张图几何/数值与正式证据一致但字节不同（例如我的 Workbench「更新于 19:1x」）。因此截图以
> **时间戳窗口 + 复跑几何/数值 + 肉眼核对**为准；正式图 19:09:09–19:10:05 与 `b1-two-pages.json` 时间戳自洽。

---

## 8. 审计可复现命令（审计副本，输出不污染既有证据）

```bash
cd E:/Projects/DisasterGuard
# 前置：dev :5199、backend :8080（dev profile + POSTGRES_PORT=55432）、PG :55432、Chrome 已装

# A) 真机复跑（正式脚本已入库；输出固定写 frontend/reports/，跑完会刷新正式证据）
node scripts/dev/map-page-probe.mjs              # 19 条 → frontend/reports/map-page-probe.{txt,json}
node scripts/dev/workbench-probe.mjs             # 10 条 → frontend/reports/workbench-probe.{txt,json}
# 若只是审计、不想覆盖正式证据：用输出改到 .tmp-dsh/audit 的副本
node .tmp-dsh/audit/map-probe.audit.mjs
node .tmp-dsh/audit/workbench-probe.audit.mjs
node .tmp-dsh/audit/gate.audit.mjs               # 16 条 + 15 图 → .tmp-dsh/audit/{reports,screenshots}
node .tmp-dsh/audit/route-check.audit.mjs        # 6 条：redirect/菜单/tab 文案
node .tmp-dsh/audit/roundtrip.audit.mjs          # 9 采样：canvas/olSize/items/zoom

# B) 静态与单测
cd frontend
node scripts/verify-sfc-integrity.mjs
node scripts/verify-skin-scope.mjs
node scripts/check-spec-consistency.mjs
node scripts/check-card-budget.mjs --mode=report
node scripts/audit-kpi-paged.mjs --gate
node node_modules/vitest/vitest.mjs run
npx eslint src/ && npx stylelint "src/**/*.{css,scss,vue}" && npm run build

# C) 接口与 SQL（见 §1 第 15–22 行）
TOKEN=$(curl -s -X POST http://127.0.0.1:8080/api/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin123"}' | jq -r .data.token)
curl -s -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:8080/api/todo/status-stats?scope=mine' | jq .
curl -s -H "Authorization: Bearer $TOKEN" 'http://127.0.0.1:8080/api/devices/stats' | jq .
E:/PostgreSQL/18/bin/psql -h 127.0.0.1 -p 55432 -U postgres -d disasterguard_verify -c \
  "SELECT status, COUNT(*) FROM user_todo WHERE user_id=1 GROUP BY 1 ORDER BY 1;"
```

**本会话审计产物**（`.tmp-dsh/audit/`，不入库）：`map-probe.{json,txt}`、`workbench-probe.{json,txt}`、`gate.audit.mjs`、
`route-check.{json,txt}`、`reports/b1-two-pages.{json,txt}`、`screenshots/*.png`（15 张复跑图）、`roundtrip/`（9 采样 + 9 图）、
`pixdiff.py`、`card-budget.audit.txt`、`run-all.log`。

---

## 9. 审计时间线

`19:14:33–19:14:43` 复制三个探针/闸门脚本为审计副本（只改输出目录）→ 起后台批处理
`19:15:11` 地图探针 19/19 · `19:15:19` Workbench 探针 10/10 · `19:17:07` 闸门 16/16 + 15 张复跑图
`19:14–19:16` 静态检查五件套 + 接口/psql 复算 · `19:17:36` vitest 381/381 · `19:18` eslint/stylelint/build
`19:18:58` 路由/菜单复核 6/6 · `19:19` 地图往返 9 采样全等 · `19:20–19:24` 11 张关键截图肉眼核对 + Pillow 像素 diff
`19:24` 发现并复核 A1（map glass/ios 像素 0 差异）· `19:25` 生成提交清单与风险提示（`git status` 前后 56 条不变）
`19:25–19:33` **A1/A2 收尾复核**：6 个新探针文件/正式输出核验、报告回填核对、结论升级为 **PASS**（见 §10）

## 10. A1/A2 闭环复核（19:25–19:33）

| # | 复核项 | 结果 |
|---|---|---|
| A1-1 | `phase18` §6.3 监测地图行 | ✅ 已改为「SHA256 **与 `.glass` 图完全相同**（该页 M2=0、无玻璃材质，皮肤开关不产生像素差异；底图瓦片/图层均不受 skin 影响）」；同表 analytics/workbench 仍写「不同」、ai-results/map 写「相同」——4 行全部与实测（27.7% / 36.2% / 0 / 0 像素差异）一致 |
| A1-2 | 是否误改其他行 | ✅ 4 行中仅目标行被改；报告 737 行，关键数字（16/16、19/19、10/10、381 用例、93/100、593、18/12/8/2、104=89+15、19:10:05、19:09:09–19:10:05、6 行、702）逐项 grep 复核仍在 |
| A2-1 | 6 个新文件存在 | ✅ `frontend/scripts/dev/map-page-probe.mjs`（27,961B）、`workbench-probe.mjs`（13,367B）、`frontend/reports/map-page-probe.{txt,json}`、`workbench-probe.{txt,json}` 全部存在（脚本 19:23、输出 19:24） |
| A2-2 | 正式输出与 Lead 声明一致 | ✅ map `pass=true / failed=0 / 19 checks / 2026-12-12T11:24:47.449Z`；workbench `pass=true / failed=0 / 10 checks / 11:24:55.483Z`；图文头部 real-login、1440×900 |
| A2-3 | 断言未被削弱 | ✅ 与转正前草稿逐行 diff：**断言名 19/19、10/10 完全一致，check 列表逐字相同**；仅改输出路径（`import.meta.url` → `frontend/reports`）与登录失败提示文案；`api` 真值（devices 104 / hazards 5 / warnings 593 / top6Sum 98、mine 40 / all 44）与草稿完全一致 |
| A2-4 | 脚本无 `.tmp-dsh` 硬编码 | ✅ 两脚本 `OUT_DIR = path.join(FRONTEND_ROOT,'reports')`、`FRONTEND_ROOT = path.resolve(dirname(fileURLToPath(import.meta.url)), '../..')`，不依赖 cwd；grep `.tmp-dsh` = **0** |
| A2-5 | 报告回填 | ✅ 旧 `.tmp-dsh/front/map-probe|workbench-probe` 引用 **0 处**；§2 / §8.5.3 / §9.2 / §9.4 / §12.2 / §12.4 / §13 均改为仓库内路径并回填 **19:24:47 / 19:24:55**；`workbench-probe.{txt,json}` 两文件在 §12.4 均已列 |
| A2-6 | 无新增敏感信息 | ✅ 6 文件无 token / 密钥 / `eyJ`；登录仍用仓库既有演示账号 `admin/admin123`（仓库内 48 个文件早已存在该演示口令，非本轮新增泄露） |
| A2-7 | 提交清单最终版 | ✅ `git status --porcelain -uall` = **63 条** = 应提交 **54** + 排除 **9**（`hardware-sandbox/**`）；无其它不该提交项（dist/node_modules/target/output/.tmp-dsh 均被 `.gitignore` 覆盖） |
| 附 | 剩余 `.tmp-dsh` 引用 | 仅剩 `.tmp-dsh/back/db-bias.txt`（T2 SQL 明细）、`.tmp-dsh/lead/{map-state,map-roundtrip}.txt`、`.tmp-dsh/front/scan-icon-shadow.mjs` 等**本地草稿**，报告 §9.2/§13 已注明「正式证据以仓库内路径为准」；T2 关键 SQL 数字已由我独立 psql 复算、且 `b1-real-db-verify.txt` 已入库 → **不阻断**（可作后续文档清理） |

**闭环结论：A1、A2 均已完成且可复查；本报告结论由「条件 PASS」升级为 PASS。**

---

**审计方结论（最终）：PASS（A1/A2 已闭环）。** 阻断 0；应修 2 项均已闭环（§10）；可提交 **54 个文件**（排除 `hardware-sandbox/**` 9 项）；可随 tag `v5.15-b1-ai-results-map` 发布。
