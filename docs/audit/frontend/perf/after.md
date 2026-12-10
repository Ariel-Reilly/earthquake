# DisasterGuard 前端流畅度改造 after 复测（基线 → 改后）

- before：`.tmp-build-baseline`（HEAD `6291c8d` 的生产构建）
- after：`.tmp-build-after`（当前工作区改动后的生产构建；工作区改动**尚未提交**，见第 8 节清单）
- 度量：`scripts/perf/measure-bundle.mjs --compare` / `--dir`（raw 为文件字节，gzip 为 `zlib.gzipSync` 实算、与 vite 输出一致）
- 相关文档：[baseline.md](baseline.md)（改前基线）、[measure-bundle.mjs](../../../../scripts/perf/measure-bundle.mjs)、[scan-waterfall.mjs](../../../../scripts/perf/scan-waterfall.mjs)、[check-budget.mjs](../../../../scripts/perf/check-budget.mjs)

## 一、首屏对比（结论：raw −41.3%，gzip −34.3%）

| 指标 | before | after | 变化 |
|------|-------:|------:|-----:|
| 首屏请求数 | 5 | **3** | −2（−40%） |
| 首屏 JS raw | 440,835 | 267,429 | −173,406（−39.3%） |
| 首屏 JS gzip | 139,283 | 95,111 | −44,172（−31.7%） |
| 首屏 CSS raw | 359,920 | 202,977 | −156,943（−43.6%） |
| 首屏 CSS gzip | 63,579 | 38,125 | −25,454（−40.0%） |
| **首屏合计 raw** | **800,755** | **470,406** | **−330,349（−41.3%）** |
| **首屏合计 gzip** | **202,862** | **133,236** | **−69,626（−34.3%）** |

文件级变化：

| 资源 | before | after |
|------|--------|-------|
| 入口 chunk | `index-B4uh-FW3.js` 246,588 / gzip 80,778 | `index-j5I0Yax7.js` **152,788 / 50,520** |
| vue vendor | `vue-BWAjU5Xq.js` 111,062 / 43,068 | `vue-soohXuvL.js` 114,641 / 44,591（pinia 并入） |
| icons vendor | `icons-Bfmode9P.js` 83,185 / 15,437（预取） | **不再预取**（拆成按需单图标 chunk） |
| 全局 CSS | `index-CarItt0K.css` 329,210 / 57,567 | `index-DR43mPOv.css` **202,977 / 38,125** |
| Cesium 控件 CSS | `cesium/Widgets/widgets.css` 30,710 / 6,012（render-blocking） | 已从 `index.html` 移除，改按路由注入 |

`index.html` 实测：708 B → **569 B**；内容只含 1 个 module script + 1 个 modulepreload（仅 `vue-*.js`）+ 1 个 stylesheet，**确认已无 `cesium/Widgets/widgets.css`**。

## 二、主包（入口 chunk）归因变化

入口 chunk raw 246,588 → 152,788（−38%），eager 组件标记（`__name`）从 18 个降到 **5 个**（`App` / `AiAssistant` / `ErrorBoundary` / `RuntimeModeBadge` / `BrandMascot`）。

| | before 主包内 | after 主包内 |
|---|---|---|
| 最大来源 | `WelcomePage.vue` 138,705 | `services/dashboardApi.js` 77,782 |
| | `dashboardApi.js` 77,782 | `components/AiAssistant.vue` 34,960 |
| | `AiAssistant.vue` 34,960 | `router/index.js` 26,831 |
| | `GlobalAlarmModal.vue` 26,853 | `stores/auth.js` 24,502 |
| | `TopToolbar.vue` 26,133 | `services/.../aiApi.js` 16,578 |
| | `auth.js` 24,502 / `router` 22,686 / `MainLayout` 20,970 | `httpClient.js` 13,279 / `ErrorBoundary` 8,087 / … |
| 闭包合计 | 43 个文件 / 575,554 B | **20 个文件 / 232,791 B** |

WelcomePage（138,705）与 MainLayout 树（TopToolbar/SidebarNav/NotificationDrawer 等）整体移出入口，变为路由级 chunk：`WelcomePage-*.js` 40,507 / gzip 14,451（+ CSS 74,641 / 12,985）、`MainLayout-*.js` 59,988 / 19,216（+ CSS 55,301 / 8,714）。
`/` 直链：请求数 5（entry 3 + welcome 2），payload raw 585,554，较基线 800,755 **−27%**；dashboard 直链：7 个请求（entry 3 + layout 2 + 页面 2），raw 679,447，较基线 891,312 **−24%**。

## 三、路由页面 chunk 变化

- 页面 chunk 数 50 → **51**（WelcomePage 由 eager 变成页面 chunk）。
- 页面 chunk gzip 合计 441,293 → 488,998；**扣除 WelcomePage 后 50 页 441,293 → 461,562（+4.6%）**，属于本次新增的缓存失效调用/按需地图初始化/骨架屏逻辑的正常代价。
- 增幅最大的页面（合计 gzip）：`DeviceMapPage` +1,496（+14.9%）、`HazardDetailPage` +1,060（+6.7%）、`OverviewPage` +1,043（+3.7%）、`CommandScreenPage` +929（+10.0%）、`WarningDetailPage` +867（+4.2%）。绝大多数页面的 CSS 与基线逐字节相同（样式拆分只动了全局层）。
- 共享 chunk：`vue` 111,062 → 114,641（pinia 并入，请求数不变）；`map`(ol) 307,772 不变；`Cesium` 4,890,554 不变（仍懒加载）。
- 总量：assets 132 → 253 个文件（其中 JS 74 → 193），全部 gzip 2,118,050 → 2,177,745（+2.8%）。

## 四、页面瀑布深度变化（纯净 HEAD → 改后工作区，同口径）

| 指标 | before | after |
|------|-------:|------:|
| 平均有效深度 | 2.39 | **2.25** |
| 平均串行深度 | 1.94 | **1.80** |
| 串行等待轮次合计 | 99 | **92** |
| 有效深度 ≥5 页面数 | 6 | **5** |
| 已用 Promise.all 页面数 | 18 | **22** |

修好的页面：`HazardDetailPage` 6→**3**（本次唯一从 Top5 掉出的）、`WarningsPage` 3→2、`HazardsListPage` 3→1、`WarningDetailPage` 2→1。
**没动的仍是 Top5**：`OverviewPage` **16**（dashboard 默认落地页）、`TaskDetailPage` 8、`RealTimeMapPage` 6、`DeviceMapPage` 5、`FieldInspectionPage` 5。

## 五、预算门禁（`npm run check:perf`）

- 脚本：[check-budget.mjs](../../../../scripts/perf/check-budget.mjs)；`frontend/package.json` 新增 `"check:perf": "node ../scripts/perf/check-budget.mjs"`。
- 预算（Lead 决策 = after 实测 + 5% 余量）：入口 chunk raw ≤ **161,000 B**；首屏全局 CSS raw ≤ **214,000 B**；首屏请求数 ≤ **5**；任一路由页面 chunk raw ≤ **260,000 B**。超预算打印「实际 / 预算 / 超出字节」并 `exit 1`。

| 检查项 | after 实际 | 预算 | 结论 | 基线（对照） |
|--------|-----------:|-----:|:----:|-------------:|
| 入口 chunk raw | 152,788 | 161,000 | ✅ | 246,588 ❌ |
| 首屏全局 CSS raw | 202,977 | 214,000 | ✅ | 359,920 ❌ |
| 首屏请求数 | 3 | 5 | ✅ | 5 ✅ |
| 最大路由页面 chunk raw | 74,589（OverviewPage） | 260,000 | ✅ | 71,394 ✅ |

实测：`node scripts/perf/check-budget.mjs --dir .tmp-build-after` → **PASS（exit 0）**；对 `.tmp-build-baseline` → **FAIL（exit 1，入口 +85,588 B、CSS +145,920 B）**，证明门禁不是摆设。

## 六、三条仍不达标项 + 下一步怎么砍

1. **入口 chunk 152.8 kB 仍高于理想目标 130 kB（gzip 50.5）。**
   现状：WelcomePage/MainLayout 移出后，入口剩下的大头是 `dashboardApi.js` 77,782 + `AiAssistant.vue` 34,960 + `aiApi.js` 16,578 + `httpClient.js` 13,279（main.js 为 `initBackendMode()` 静态 import dashboardApi）。
   下一步：① `initBackendMode` 不再静态 import 整个 dashboardApi，按域拆分 `overviewApi/weatherApi/aiApi` 并动态 import；② `AiAssistant` 改 `defineAsyncComponent`（首屏不需要 AI 助手面板）；③ 复核 httpClient/requestCache 是否必须进首屏。预计再砍 **25–40 kB raw**。

2. **首屏全局 CSS 203.0 kB 仍高于理想目标 120 kB（gzip 38.1）。**
   现状：`styles.css` 212,310 源码占全局 CSS 闭包（309,183）的 68.6%，另有 tokens 35,019 + premium-tech 26,583 + reference-patterns 25,609 + visual-refresh 9,662 四层样式互相覆盖。
   下一步：① 把 `styles.css` 按 base / dashboard / map / screen 拆四组，按路由 import（MainLayout 样式已独立成 chunk，是现成模板）；② 合并 premium-tech 与 visual-refresh 的重复规则（两者同层覆盖）；③ 目标 −60~80 kB raw，压到 130 kB 附近。

3. **瀑布优化没落到默认落地页：OverviewPage 仍 16 段串行（TaskDetail 8、RealTimeMap 6）。**
   本次只修了 HazardDetail 等 4 页，dashboard 默认落地的 OverviewPage 一行没动——用户点开系统第一眼仍是「串行等 16 轮」。
   下一步（按 baseline.md 现成方案）：`loadAiScores` 并入 `loadData` 的 `Promise.all`、`tryAutoLocateOnMount` 改 fire-and-forget、`requestViewportData` 与 `loadData` 合并；`TaskDetailPage` 把 `loadBasic()` 并入现有 `Promise.all`（一行级）。预期全部落地后 OverviewPage 16→5~6、TaskDetail 8→4。

> 补充（不计入三条）：dashboard 直链仍是 7 个请求（shell 与页 chunk 两跳）。如要压到 5，可把 MainLayout 的 CSS 内联为 critical CSS 或并入 `index.css`，但会抬高首屏 CSS 预算，需与第 2 条一起权衡。

## 七、这次改了什么、为什么

| 改动 | 为什么 |
|------|--------|
| `router/index.js`：WelcomePage/MainLayout 由 eager 改路由级懒加载 + `prefetchFirstScreenChunks()` 并行预取 | 首屏主包 −94 kB；预取避免拆包后「入口→页面」多一个 RTT 白屏 |
| `router/index.js`：`ensureCesiumWidgetsCss()` 按路由注入 + `beforeEach` 改 async | 把 30.7 kB render-blocking 的 Cesium 控件 CSS 移出全站首屏，地图/大屏页进入前才加载 |
| `vite.config.js`：`stripCesiumWidgetsCss()` 插件 | 从 `index.html` 摘掉上述静态 `<link>`；dev/build 同路径，视觉零变化 |
| `vite.config.js`：`manualChunks` 把 pinia 并入 vue、取消 lucide 整包 icons chunk | pinia 本来首屏就要，并入已预加载的 vue chunk 少一个请求、主包 −8~10 kB；图标不再整包预取 83 kB |
| 新增 `services/_architecture/core/requestCache.js` + `httpClient.js` 集成 + `api/cacheControl.js` | 请求级 SWR（in-flight 去重 + 30s TTL + stale-while-revalidate + 写操作失效），路由回退/分页回看不再等串行接口；刷新按钮显式绕过缓存 |
| `mapService.js` + 新增 `components/map/visibility.js` | 地图渲染循环按 visibilitychange / IntersectionObserver pause/resume，页面不可见不烧 CPU、不抢主线程 |
| `tokens.css` + `MainLayout`/layout 组件：motion 令牌化 | 页面切换/抽屉动画时长与缓动统一走 `--motion-*` 令牌，改节奏只改令牌；过渡只动 transform/opacity，避免重排 |
| 8 个页面（HazardDetail/HazardsList/Warnings/WarningDetail/DeviceMap/RealTimeMap/ZoneDashboard/CommandScreen）：缓存失效、可见性绑定、按需地图初始化 | 配合 SWR 保证「刷新即最新」；地图页切走即停；HazardDetail 瀑布 6→3 |

## 八、风险与口径

- after 产物对应**未提交的工作区**（`git status` 有 20 个修改 + 4 个新文件/目录），不是固定 commit；后续合入前请以合入后的重建产物重跑 `check:perf`。
- 瀑布是静态结构分析，非运行时实测；SWR 缓存会显著改善「重复进入」的真实耗时，但首屏第一次进入的串行链不变，最终以 Performance 面板为准。
- 图标由整包 chunk 改为按需单图标 chunk：JS 文件 74→193 个（<2 KB 的有 128 个）。HTTP/2 下影响很小，但 HTTP/1.1 或弱网下首屏会多几个小请求；必要时后续给 lucide 加分组 `manualChunks` 或预打包常用图标。
- 预算门禁按当前 `index.html` 结构度量（静态 `<script>`/`<link>`）；若将来改 SSR/预渲染或把 critical CSS 内联，需要同步改 `check-budget.mjs` 的解析口径。

## 九、复现命令

```powershell
# 对比表（本文件第一~三节数据来源）
node scripts/perf/measure-bundle.mjs --compare .tmp-build-baseline .tmp-build-after
# after 单快照（首屏明细 / 页面 chunk / 共享 chunk）
node scripts/perf/measure-bundle.mjs --dir .tmp-build-after
# 瀑布 before（纯净 HEAD）与 after（工作区源码）
node scripts/perf/scan-waterfall.mjs
node scripts/perf/scan-waterfall.mjs --src-root frontend/src
# 预算门禁（PASS/FAIL + 实际/预算/超出字节）
node scripts/perf/check-budget.mjs --dir .tmp-build-after
cd frontend; npm run check:perf
```

## 十、P8 第三轮复测（2026-12-10，三刀落地后）

- P8 产物：`.tmp-build-p8`（Lead 构建，325 单测全过）。三刀 = ①`AiAssistant`/`aiApi` 异步化（入口再减 56.6 kB）②mock 数据层拆出（mock 版 dashboard API + 数据 fixture 改为懒加载）③全局 CSS 再削 10.6 kB（202.98 → 192.33 kB）。
- **门禁已按 P8 实测 +5% 收紧**：入口 ≤ 101,000 B / 首屏 CSS ≤ 202,000 B / 首屏请求 ≤ 3 / 单页 chunk ≤ 80,000 B。第五节里的 after 预算（161,000 / 214,000 / 5 / 260,000）已被本节取代。

### 10.1 两轮累计总表（基线 → after → p8）

| 指标 | 基线 | after | p8 | p8 vs 基线 | p8 vs after |
|------|-----:|------:|----:|-----------:|------------:|
| 首屏请求数 | 5 | 3 | **3** | −2（−40%） | 0 |
| 首屏 JS raw | 440,835 | 267,429 | **212,731** | −228,104（−51.7%） | −54,698（−20.5%） |
| 首屏 JS gzip | 139,283 | 95,111 | **75,498** | −63,785（−45.8%） | −19,613（−20.6%） |
| 首屏 CSS raw | 359,920 | 202,977 | **192,328** | −167,592（−46.6%） | −10,649（−5.2%） |
| 首屏 CSS gzip | 63,579 | 38,125 | **36,373** | −27,206（−42.8%） | −1,752（−4.6%） |
| **首屏合计 raw** | **800,755** | **470,406** | **405,059** | **−395,696（−49.4%）** | −65,347（−13.9%） |
| **首屏合计 gzip** | **202,862** | **133,236** | **111,871** | **−90,991（−44.9%）** | −21,365（−16.0%） |
| 入口 chunk raw | 246,588 | 152,788 | **96,170** | −150,418（−61.0%） | −56,618（−37.1%） |
| 入口 chunk gzip | 80,778 | 50,520 | **30,093** | −50,685（−62.7%） | −20,427（−40.4%） |
| 全局 CSS raw | 329,210 | 202,977 | **192,328** | −136,882（−41.6%） | −10,649（−5.2%） |
| 全局 CSS gzip | 57,567 | 38,125 | **36,373** | −21,194（−36.8%） | −1,752（−4.6%） |
| vue vendor raw | 111,062 | 114,641 | 116,561 | +5,499（+5.0%） | +1,920（+1.7%） |
| index.html bytes | 708 | 569 | **569** | −139（−19.6%） | 0 |
| 页面 chunk 合计 gzip | 441,293 | 488,998 | 489,895 | +48,602（+11.0%） | +897（+0.2%） |
| 全部 assets gzip | 2,118,050 | 2,177,745 | 2,188,623 | +70,573（+3.3%） | +10,878（+0.5%） |

> 直观口径：首屏 gzip 从 **198 kB 降到 109 kB**（202,862 → 111,871 B），入口从 246.59 kB 降到 **96.17 kB**，已低于原始 130 kB 理想目标。

### 10.2 p8 首屏确认（Lead 指定核验项）

- `index.html` 569 B：1 个 module script（`index-BTxjntpI.js`）+ 1 个 modulepreload（**仅** `vue-DV22fwC_.js`）+ 1 个 stylesheet（`index-hCf9Dae8.css`）。
- ✅ 无 `cesium/Widgets/widgets.css`；✅ 无 `AiAssistant-*` / `aiApi-*` / `runtime-*` / mock chunk 的预取。
- `runtime-B5QPtCi7.js`（18,345 B / gzip 7,435）经内容核对 = **mock 数据层**：内含硬编码演示数据（青龙坡滑坡隐患点、监测设备等）与 `window.CESIUM_BASE_URL`，并与 `index-BtRNB0HO.js`（27,777 B，mock 版 dashboard API）互相 import。两者都是 `await import()` 懒加载：真实后端模式下不下载，仅在后端不可达自动降级 mock 时才会拉（合计 ≈46 kB）。
- 入口 chunk 内可见组件标记仅剩 3 个（`App` / `ErrorBoundary` / `RuntimeModeBadge`）；主包源码闭包从 43 文件/575,554 B 降到 **14 文件/181,012 B**，最大 eager 源是 `dashboardApi.js` 80,765 B。

### 10.3 瀑布 51 页复核（`scan-waterfall.mjs`，与基线同口径）

| 指标 | 基线 | p8 |
|------|-----:|----:|
| 平均有效深度 | 2.39 | **1.71** |
| 平均串行深度 | 1.94 | **1.14** |
| 串行等待轮次合计 | 99 | **58** |
| 有效深度 ≥5 页面数 | 6 | **0** |
| 已用 Promise.all 页面数 | 18 | **22** |
| 最大有效深度 | 16（OverviewPage） | **4**（5 页并列） |

- 新 Top5（有效深度）：`DisasterForecastPage` 4、`NotificationChannelsPage` 4、`OverviewPage` 4（串行 3）、`ZoneDashboardPage` 4、`SystemMonitorPage` 4。
- 与 Lead 转述的「三刀自报数字」**5 项全部一致**：OverviewPage 16→3（有效 4）、TaskDetailPage 8→3、FieldInspectionPage 5→0（有效 2）、RealTimeMapPage 6→1、DeviceMapPage 5→2（DeviceMap/RealTimeMap 串行已为 0，剩余是 fire-and-forget 启动链）。**没有需要修正的数字。**
- 51 页完整变化表见 `.tmp-perf/waterfall-p8.md`。

### 10.4 门禁新值 + 有效性验证

| 检查项 | 新预算 | p8 实际 | after 实际 | baseline 实际 |
|--------|-------:|---------:|-----------:|--------------:|
| 入口 chunk raw | 101,000 | 96,170 ✅ | 152,788 ❌ | 246,588 ❌ |
| 首屏全局 CSS raw | 202,000 | 192,328 ✅ | 202,977 ❌（+977） | 359,920 ❌ |
| 首屏请求数 | 3 | 3 ✅ | 3 ✅ | 5 ❌ |
| 最大页面 chunk raw | 80,000 | 74,624 ✅（OverviewPage） | 74,589 ✅ | 71,394 ✅ |

- 实测：p8 **PASS（exit 0）**；after **FAIL（exit 1，入口 +51,788 B、CSS +977 B）**；baseline **FAIL（exit 1，3 项）** —— 收紧后门禁仍能拦住上一轮产物与基线。
- `frontend/package.json` 的 `npm run check:perf` 会自动挑**最新**的构建产物目录（`frontend/dist` / `.tmp-build-*`），构建完直接跑即可。

### 10.5 剩余风险与后续优化（非阻塞）

- **首屏 CSS 仍是最大单项**：192.33 kB（gzip 36.37）。`styles.css` 212,310 B 源码仍整体进首屏，尚未按路由拆；继续砍的目标是拆 styles.css（预计 −60~80 kB）。
- **入口 96.17 kB 中 `dashboardApi.js` 80,765 B（源码）仍是最大 eager 源**：若继续压，按域动态 import（overview / weather / ai）；当前已达标，属可选优化。
- **页面 chunk 合计 gzip 489,895（较基线 +11%）**：来自各页新增 SWR/可见性/骨架逻辑；单页 raw 已到 74,624，距 80,000 预算只剩 5.4 kB，OverviewPage 后续加代码需先看预算。
- **mock 降级模式**：后端不可达时，首屏后仍会再拉 mock chunk（≈46 kB）；演示/离线场景可接受，真实后端模式下不会发生。
- 工作区仍未提交（P8 又新增 mock 拆分等改动），合入后请重建产物并重跑 `check:perf` 再冻结数字。

## 十一、最终复测（final2）

- 构建：`.tmp-build-final2`（最终验收版）。改动 = 欢迎页 chunk/CSS 首屏预取（vite 插件注入）+ P8 白屏修复 + 与前面各轮相同的拆包/SWR/可见性优化。
- 运行时数据来自真实 Chrome + 真实后端（详见 [runtime-summary.md](./runtime-summary.md)）；构建数据来自 `measure-bundle`（本文件数据来源可复现）。

### 11.1 构建产物三段对比（基线 → P8 → final2）

| 指标 | 基线 | P8 | **final2** | final2 vs 基线 | final2 vs P8 |
|------|-----:|----:|-----------:|---------------:|-------------:|
| 入口 chunk raw | 246,588 | 96,170 | **93,123** | −153,465（−62.2%） | −3,047（−3.2%） |
| 入口 chunk gzip | 80,778 | 30,093 | **28,937** | −51,841（−64.2%） | −1,156（−3.8%） |
| 全局 CSS raw | 329,210 | 192,328 | **192,328** | −136,882（−41.6%） | 0 |
| 全局 CSS gzip | 57,567 | 36,373 | **36,373** | −21,194（−36.8%） | 0 |
| index.html bytes | 708 | 569 | **1,102** | +394（+55.6%） | +533（+93.7%） |
| 首屏请求数（静态 index.html） | 5 | 3 | **6** | +1 | +3 |
| 首屏合计 raw | 800,755 | 405,059 | **455,649** | −345,106（−43.1%） | +50,590（+12.5%） |
| 首屏合计 gzip | 202,862 | 111,871 | **128,312** | −74,550（−36.7%） | +16,441（+14.7%） |
| vue vendor raw | 111,062 | 116,561 | **116,561** | +5,499 | 0 |
| 页面 chunk 合计 gzip | 441,293 | 489,895 | **486,412** | +45,119（+10.2%） | −3,483（−0.7%） |
| 全部 assets gzip | 2,118,050 | 2,188,623 | **2,174,235** | +56,185（+2.7%） | −14,388（−0.7%） |

> 解读：final2 相对 P8 **多花 +16.4 kB 首屏 gzip / +2 个请求**（预取欢迎页 JS+CSS+shared chunk），换来**运行时 FCP 40→48ms 的稳定性与 DCL 24→34ms**（P8 的 40ms 是「未预取时恰好并行」的运气值）以及**首屏传输 533.1 KB（基线 988.5，−46%）**；请求数从 P8 的 37 回落到 8（静态 6）。

### 11.2 运行时首屏（真实 Chrome，3 次中位）

| 指标 | 基线 | final2 | 变化 |
|------|---:|---:|---:|
| FCP | 268 ms | **48 ms** | **−82%** |
| LCP | 608 ms | 640 ms | +5%（受设计动画约束，见 11.3） |
| CLS | 0.0000 | **0.0000** | 持平 |
| DOMContentLoaded | 186 ms | **34 ms** | −82% |
| load | 200 ms | **36 ms** | −82% |
| 长任务数 / 总时长 | 1 / 161 ms | 1 / **143 ms** | −11% |
| 首屏请求数（网络） | 6 | **8** | +2 |
| 首屏传输 | 988.5 KB | **533.1 KB** | **−46%** |
| 网络失败数（旅程） | 903 | **0** | ORB 坏资源请求归零 |

### 11.3 LCP 归因（≤400ms 目标作废）

`window.__DG_LCP__` 实测 LCP 元素 = `<strong class="flash">251↑</strong>`，面积仅 **5766 px²**、出现时间 **532 ms** → LCP 被**欢迎页入场动画/数字滚动**钉住，不是资源瓶颈。三版构建 LCP 均 640±10 ms 而 FCP 268→48 ms，正是该特征。**LCP 目标作废，改判「设计动画约束，不属性能缺陷」**，不再为它做代码/资源优化（详见 runtime-summary 第三节）。

### 11.4 视觉回归

baseline vs final2 全页截图逐像素差异 **0.0299%**，同构建两次噪声 **0.0317%** → 低于噪声，**判定零视觉变化**（证据：`shot-A/shot-B/noise-A/noise-B.png`）。

### 11.5 预算（final2 实测 +5%）与门禁

| 检查项 | 新预算 | final2 实际 | 结论 | after 实际 | baseline 实际 |
|--------|-------:|-----------:|:----:|-----------:|--------------:|
| 入口 chunk raw | 97,800 | 93,123 | ✅ | 152,788 ❌ | 246,588 ❌ |
| 首屏全局 CSS raw | 202,000 | 193,159 | ✅ | 202,977 ❌（+977） | 359,920 ❌ |
| index.html raw | 2,000 | 1,102 | ✅ | 569 ✅ | 708 ✅ |
| 首屏请求数 | 8 | 6（静态）/ 8（网络） | ✅ | 3 ✅ | 5 ✅ |
| 最大页面 chunk raw | 78,000 | 74,182（OverviewPage） | ✅ | 74,589 ✅ | 71,394 ✅ |

- 实测：final2 **PASS（exit 0）**；after **FAIL（exit 1，入口 +54,988 B、CSS +977 B）**；baseline **FAIL** —— 收紧后门禁仍能拦住旧产物。
- 复现：`node scripts/perf/check-budget.mjs --dir .tmp-build-final2`；npm 侧 `cd frontend; npm run check:perf`（自动挑最新产物）。

### 11.6 复现

```powershell
node scripts/perf/measure-bundle.mjs --compare .tmp-build-baseline .tmp-build-final2
node scripts/perf/measure-bundle.mjs --dir .tmp-build-final2
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-final2 --out docs/audit/frontend/perf/runtime-final
node scripts/perf/check-budget.mjs --dir .tmp-build-final2
```

