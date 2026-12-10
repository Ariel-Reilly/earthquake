# DisasterGuard 前端流畅度基线（HEAD）

- 基线版本：`6291c8d`（`chore(git): 忽略根目录一次性审计工作区 .tmp-*/`）
- 生成时间：2026-12-10（Asia/Shanghai）
- 数据来源（真实输出，均由本仓库脚本在纯净副本上跑出）：
  - 构建产物：Lead 用 HEAD 产出的完整生产构建 `.tmp-build-baseline/`（未改产品代码，未二次构建）
  - 首屏/主包/路由：`node scripts/perf/measure-bundle.mjs --dir .tmp-build-baseline`
  - 页面瀑布：`node scripts/perf/scan-waterfall.mjs`（`git archive HEAD` → `.tmp-perf/head/` 纯净副本扫描）
- 口径：raw = 文件字节数；gzip = `zlib.gzipSync(buf)` 实算（默认级别，与 `vite build` 输出逐字节一致）；Vite 的 kB 为十进制（1 kB = 1000 B）。
- 结论只针对 HEAD 基线，后续改动请用 `--compare <before> <after>` 出差异表再判断。

## 一、首屏资源（index.html 直接引用，去重后 5 个请求）

| # | 角色 | 文件 | raw | gzip |
|---|------|------|----:|-----:|
| 1 | 入口 module script | `assets/index-B4uh-FW3.js` | 246,588 | 80,778 |
| 2 | modulepreload | `assets/vue-BWAjU5Xq.js` | 111,062 | 43,068 |
| 3 | modulepreload | `assets/icons-Bfmode9P.js` | 83,185 | 15,437 |
| 4 | stylesheet（render-blocking） | `cesium/Widgets/widgets.css` | 30,710 | 6,012 |
| 5 | stylesheet | `assets/index-CarItt0K.css` | 329,210 | 57,567 |
| — | **首屏 JS 小计（3 个）** |  | **440,835** | **139,283** |
| — | **首屏 CSS 小计（2 个）** |  | **359,920** | **63,579** |
| — | **首屏合计** | **5 个请求** | **800,755** | **202,862** |

- 入口 chunk 的 2 个静态依赖（`vue`、`icons`）都已被 `modulepreload` 预加载，**不存在「发现依赖再请求」的串行往返**。
- 首屏 CSS gzip 63.6 kB 占首屏总量 31%：其中 `index.css` 57.6 kB（见第二节归因），`Cesium/widgets.css` 6.0 kB 是 `vite-plugin-cesium` 注入的 public 静态文件，**在所有页面（含非 3D 页）都 render-blocking**——Cesium JS 已懒加载，但这个 CSS 没有。
- JS 占 68.7%：入口 80.8 kB + vue 43.1 kB + icons 15.4 kB。

## 二、主包（`index-*.js` 246,588 B / gzip 80,778）源码归因 Top10

从 `main.js` 沿相对 `import` 递归解析（43 个源码文件，闭包合计 575,554 B 源码；压缩后为 246,588 B 产物）。

| 源码文件 | raw | 为什么在主包里 |
|----------|----:|----------------|
| `views/WelcomePage.vue` | 138,705 | **router/index.js 第 11 行 eager import**（首屏只该有 layout，登录页不该进主包） |
| `services/dashboardApi.js` | 77,782 | main.js 直接 import（`initBackendMode()`） |
| `components/AiAssistant.vue` | 34,960 | MainLayout eager 链路 |
| `components/alarm/GlobalAlarmModal.vue` | 26,853 | MainLayout eager 链路 |
| `components/layout/TopToolbar.vue` | 26,133 | MainLayout eager 链路 |
| `stores/auth.js` | 24,502 | router/main 依赖 |
| `router/index.js` | 22,686 | 路由表本身 |
| `layouts/MainLayout.vue` | 20,970 | router 第 12 行 eager import |
| `services/_architecture/domain/aiApi.js` | 16,578 | dashboardApi 依赖 |
| `components/layout/SidebarNav.vue` | 14,500 | MainLayout eager 链路 |

- entry chunk 内可见组件标记（`__name`）已确认：`WelcomePage`、`MainLayout`、`App`、`AiAssistant`、`GlobalAlarmModal`、`TopToolbar`、`SidebarNav`、`NotificationDrawer` 等全部在入口包里。
- 全局 CSS 源码（`index.css` 329,210 B 的来源）：`styles.css` 212,310、`design-system/disasterguard/tokens.css` 35,019、`styles/premium-tech.css` 26,583、`styles/reference-patterns.css` 25,609、`styles/visual-refresh.css` 9,662（合计 309,183 B），余量是 eager 组件的 `<style>`。
- **最大单点收益**：`WelcomePage.vue`（138.7 kB 源码）改懒加载即可把 entry chunk 砍掉可观一块；`styles.css`（212 kB 源码）是首屏 CSS 的主因。

## 三、路由页面 chunk Top15（按 JS raw 降序）

50 个页面 chunk 全部懒加载，JS+CSS 合计 gzip 441,293；首屏不包含任何页面 chunk。

| 页面 | 路由 name | JS raw | JS gzip | CSS raw | CSS gzip | 合计 gzip |
|------|-----------|-------:|--------:|--------:|---------:|----------:|
| OverviewPage | overview | 71,394 | 24,264 | 19,163 | 3,664 | 27,928 |
| WarningDetailPage | warning-detail | 48,663 | 15,658 | 30,748 | 4,895 | 20,553 |
| HazardDetailPage | hazard-detail, confirmation-detail | 39,409 | 11,949 | 23,785 | 3,811 | 15,760 |
| WarningsPage | warnings-list | 32,198 | 11,620 | 23,410 | 3,835 | 15,455 |
| HazardsListPage | hazards-list | 30,614 | 10,776 | 21,249 | 3,629 | 14,405 |
| AiInsightPage | ai-insight | 30,280 | 10,738 | 24,658 | 3,778 | 14,516 |
| ModelManagePage | ai-models | 29,646 | 9,734 | 20,662 | 3,640 | 13,374 |
| DataCatalogPage | data-catalog | 26,726 | 7,991 | 11,121 | 2,309 | 10,300 |
| EventCenterPage | event-center, event-detail | 26,690 | 9,701 | 24,431 | 4,466 | 14,167 |
| FieldInspectionPage | field-inspection | 26,162 | 7,877 | 14,082 | 2,376 | 10,253 |
| SettingsPage | settings | 21,924 | 7,435 | 0 | 0 | 7,435 |
| TaskDetailPage | task-detail | 21,775 | 7,458 | 11,466 | 2,282 | 9,740 |
| DeviceMapPage | device-map | 21,699 | 7,964 | 10,002 | 2,045 | 10,009 |
| RuleEnginePage | rule-engine | 21,570 | 7,349 | 17,023 | 2,957 | 10,306 |
| DamageAssessmentPage | damage-assessment | 21,070 | 7,130 | 13,729 | 2,450 | 9,580 |

- 共享 chunk：`Cesium` 4,890,582 B（gzip 1,348,065，已独立懒加载，仅 3D 地图页触发）、`map`（ol）307,772 B、`vue` 111,062 B、`icons` 83,185 B。
- 约 20 个页面还各自带 20–30 kB 的 scoped CSS，样式层与 JS 层同量级，优化样式时按页面 gzip 合计看。

## 四、页面数据加载瀑布 Top10（纯净 HEAD 静态扫描，51 个页面）

口径：串行深度 = `onMounted/onActivated` 线性区 `await` 数 + 被 await 的本地加载函数内部 `await` 数（递归 ≤4 层），`Promise.all` 整体算 1 次；非阻塞启动链 = `onMounted(() => { loadData() })` 这类不 await 的 fire-and-forget 加载的内部串行深度；有效深度 = 两者取大。

| # | 页面 | 路由 name | 有效深度 | 串行深度 | 非阻塞启动链 | API 调用数 | Promise.all |
|---|------|-----------|---------:|---------:|-------------:|-----------:|:-----------:|
| 1 | OverviewPage | overview | 16 | 16 | 2 | 10 | ✅ |
| 2 | TaskDetailPage | task-detail | 8 | 8 | 0 | 6 | ✅ |
| 3 | HazardDetailPage | hazard-detail, confirmation-detail | 6 | 6 | 1 | 6 | — |
| 4 | RealTimeMapPage | real-time-map | 6 | 6 | 0 | 4 | ✅ |
| 5 | DeviceMapPage | device-map | 5 | 5 | 0 | 13 | ✅ |
| 6 | FieldInspectionPage | field-inspection | 5 | 5 | 0 | 2 | — |
| 7 | DisasterForecastPage | disaster-forecast | 4 | 4 | 0 | 2 | — |
| 8 | NotificationChannelsPage | notification-channels | 4 | 4 | 0 | 2 | — |
| 9 | ZoneDashboardPage | zone-dashboard | 4 | 0 | 4 | 5 | ✅ |
| 10 | SystemMonitorPage | system-monitor | 4 | 0 | 4 | 0 | — |

- 全站平均有效深度 2.39、中位 2；有效深度 ≥5 的 6 个页面：OverviewPage(16)、TaskDetailPage(8)、HazardDetailPage(6)、RealTimeMapPage(6)、DeviceMapPage(5)、FieldInspectionPage(5)。
- 18 个页面已用 `Promise.all`；串行等待轮次合计 99 次。按 RTT≈120 ms 粗估，Top10 页面首屏数据等待约 0.5–2 s 量级（不含接口自身耗时，仅作数量级参考）。
- Top10 之外值得注意：`AnalyticsPage`/`SettingsPage`/`AiInsightPage`/`AiResultsPage`/`DataSourcesPage` 串行深度 0，但是 fire-and-forget 加载（有效深度 2–3），**不能当成"不用优化"**，它们的问题是缺骨架屏/首屏占位。
- 完整 51 页表：重跑 `node scripts/perf/scan-waterfall.mjs`（每次从 `git archive HEAD` 解出纯净副本，不受工作区并行改动污染）。

## 五、最该先修的 5 个页面（按"可修性 × 收益"排序）

1. **TaskDetailPage**（8/6，✅已并行）——最易改：现在是 `await loadBasic()` 之后再 `await Promise.all([loadRuntime(), refreshLog(), …])`，把 `loadBasic()` 并入同一个 `Promise.all` 即可把串行 8 降到 ~4，改动 1 行级别。
2. **OverviewPage**（16/10，首屏默认页）——收益最大：`loadData` 内已是 Promise.all(5)，但 hook 串行 3 段 + `loadData` 内 6 段串行（waitForSkeleton/nextTick/forceMapResize/loadAiScores）+ `requestViewportData` 3 段。改法：`loadAiScores` 并入 `loadData` 的 Promise.all、`tryAutoLocateOnMount` 改 fire-and-forget（GPS 不该阻塞首屏）、`requestViewportData` 与 `loadData` 合并；预期 16→5~6。
3. **HazardDetailPage**（6/6，未用 Promise.all）——`onMounted(loadData)` 里 6 个独立请求完全串行，并行化后预期 6→2~3；同时它被 `confirmation-detail` 复用，收益覆盖两条路由。
4. **FieldInspectionPage**（5/2，未用 Promise.all）——只有 2 个调用但串行 5 段（含地图/定位等待），结构简单、改动小。
5. **DeviceMapPage**（5/13，调用数最多）——已用 Promise.all，但 13 个请求的并发开销与串行 5 段仍偏重；先把 `loadAll`/`initMap` 内的独立请求合并，再考虑按需懒加载地图图层。

> 次优先：RealTimeMapPage（6/4，已并行，主要是地图初始化耗时）、ConfirmationWorkbenchPage/CommandScreenPage/MobileCommandPage（3/5–9）。`WelcomePage` 虽然瀑布深度 0，但它是 138.7 kB eager 主包的最大来源（见第二节），**若目标是首屏加载速度，第一刀应切 WelcomePage 懒加载 + styles.css 拆分，而不是瀑布**。

## 六、真实后端可行性评估（只评估，未启动任何服务）

| 检查项 | 实测结果 | 判定 |
|--------|----------|------|
| Docker daemon | `com.docker.service` = Stopped；`docker info` 连 `dockerDesktopLinuxEngine` 命名管道失败；Docker Desktop 进程未运行 | ❌ 不可用 |
| PostgreSQL | Windows 服务 `postgresql-x64-18` Stopped；**5432 与 15432 均未监听**。注意 backend 默认端口是 **15432**（compose 映射），不是 5432 | ❌ 需 Docker |
| Redis / MinIO / EMQX / TDengine | 16379 / 19000–19001 / 11883 / 16030–16041 全部未监听 | ❌ 需 Docker |
| JDK | `E:\Java\jdk-17.0.18` 存在，`java -version` = 17.0.18，`JAVA_HOME` 已指向它 | ✅ |
| Maven | `E:\Apache\apache-maven-3.9.16\bin\mvn.cmd` 存在且在 PATH（`mvn` 可解析） | ✅ |
| 后端产物 | `backend/target/` 只有 `classes/`，无 jar（未 package） | ⚠ 需 `mvn spring-boot:run` 现编 |
| 数据源配置 | `application.yml`：`jdbc:postgresql://127.0.0.1:15432/disasterguard`，用户 `disasterguard`；`spring.sql.init.mode=always`（首启跑 schema.sql/data.sql，依赖 PostGIS 扩展） | ✅ 与 compose 对齐 |
| 端口 8080 / 8001 / 5173 | 全部空闲（无残留进程） | ✅ |

**结论：不能起 —— 需要用户点一下 Docker Desktop。** JDK、Maven、端口、配置都就绪；唯一硬阻塞是 Docker daemon 未运行，而后端强依赖 Postgres(15432)/Redis(16379)/MinIO(19000)。直接启动 Windows 自带的 PostgreSQL 18 也不行：端口是 5432、缺 PostGIS 扩展，`schema.sql` 会在初始化阶段失败。

**最短启动路径**（`start-dev.ps1` 的真实顺序：Docker 检测 → infra → backend → AI → frontend）：

```powershell
# 0) 用户手动：启动 Docker Desktop，等托盘变绿（或 docker ps 能出表）
# 1) 基础设施（postgres/redis/minio/emqx/tdengine），脚本会等 15432/16379/19000/11883/16041 就绪
.\start-dev.ps1 -Infra -Up
# 2) 只起后端（前台，便于看日志；首启 mvn 需拉依赖 + 跑 schema/data 初始化）
.\start-dev.ps1 -Backend
#    或一把起全栈（后端 + AI 8001 + 前端 5173，脚本等 8080/5173/8001 全部就绪）
.\start-dev.ps1 -All -Wait
```

- `-All` 在 Docker daemon 不可用时会**直接短路退出**并提示先起 Docker（脚本第 517–547 行），不会静默半启动。
- `.env` 已按宿主机直跑端口配好（`POSTGRES_PORT=15432`、`REDIS_PORT=16379`），无需手改。
- 风险：首次启动 `spring.sql.init` 会全量灌 `data.sql`（87 kB），耗时与后端日志重点关注 `schema.sql` 是否报 PostGIS/几何类型错误。

## 七、复现与口径

```powershell
# 首屏 / 主包 / 路由（任意构建目录，含 Lead 新产物）
node scripts/perf/measure-bundle.mjs --dir .tmp-build-baseline
# before/after 对比（改造后出差异表，负数为改进）
node scripts/perf/measure-bundle.mjs --compare .tmp-build-baseline .tmp-build-after
# 页面瀑布（默认重新从 git archive HEAD 解包；调参时用 --no-refresh 复用 .tmp-perf/head/）
node scripts/perf/scan-waterfall.mjs
```

- 两份脚本都只读构建产物/源码，**不执行构建、不装依赖、不改产品代码**，可重复执行。
- 瀑布是静态结构分析，不是运行时实测：真实耗时还取决于接口耗时、缓存(SWR)、骨架屏与后端聚合，最终以浏览器 Performance 面板为准。
- 已知局限：`scan-waterfall` 靠正则解析，不跟踪跨文件 composable/store 内部逻辑（会记作一次调用）；`measure-bundle` 的主包源码归因读当前工作区源码，若并行改动未提交会有轻微漂移（chunk 体积本身不受影响）。
