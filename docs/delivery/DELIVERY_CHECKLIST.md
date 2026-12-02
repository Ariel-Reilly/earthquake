# 交付检查表（DisasterGuard · 御灾智巡）

> 版本：v1.8.14 · 检查日期：2026-11-12/15 · 检查人：开发交付组
> 结论：**可进入现场演示 / 试运行**。已知限制与二期能力见 [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)。

## 一、交付范围与环境

- 前端：Vue 3 + Vite 6 + Pinia；后端：Spring Boot 3.4 / Java 17；AI：FastAPI（8001，真实模型）
- 基础设施：Docker Compose（Postgres / Redis / MinIO；EMQX、TDengine 默认不启用）
- 演示入口：`http://127.0.0.1:5173`（admin / admin123；其余角色见 data.sql）
- 一键启动：`.\start-dev.ps1 -Infra -Up` → `.\start-dev.ps1 -All -Wait`；停止：`.\start-dev.ps1 -Stop`

## 二、构建与静态检查（必须全绿）

| 检查项 | 命令 | 结果 |
|---|---|---|
| 前端 lint | `cd frontend; npx eslint src/` | ✅ 0 error |
| 前端单测 | `cd frontend; npx vitest run` | ✅ **244 passed**（21 个测试文件；分页归一层 14 例 + 9 个页面/组件级回归 + **API 返回形态契约 76 例**） |
| 后端状态机单测 | `cd backend; mvn -q "-Dtest=EventStateMachineTest" test` | ✅ **11 passed**（B5-1；真实 Spring StateMachine 工厂，无 DB 凭据依赖） |
| 后端全量测试 | `cd backend; mvn test`（需 Docker） | ✅ **149 tests / 0 failures / 0 errors / 4 skipped** → BUILD SUCCESS（**v1.8.14 本轮实测** 34.23s；Testcontainers PostGIS 容器正常，见 §51.2） |
| ai-service pytest | `cd ai-service; .venv/Scripts/python.exe -m pytest tests -q` | ✅ **102 passed / 4 skipped**（v1.8.13 本轮实测 14.07s / B5-5） |
| 前端生产构建 | `npm run build` | ✅ 成功（v1.8.13 本轮实测 10.43s，`dist/`） |
| SFC 完整性 | `cd frontend; npm run check:sfc` | ✅ **98/98** 组件解析、脚本、模板、样式全部通过 |
| 注释门禁 | `node scripts/quality/check-comments.mjs` | ✅ 退出 0：命中 15 / 已带 owner 6 / allowlist 9 / **裸标记 0** |
| 注释门禁自检 | `node scripts/quality/check-comments.selftest.mjs` | ✅ **19/19**（含误报防护与 allowlist 完整性场景） |
| 设计令牌完整性 | `node scripts/verify-token-integrity.mjs` | ✅ 无未定义引用/依赖环 |
| 后端编译 | `cd backend; mvn -q -DskipTests compile` | ✅ 通过 |
| AI 模型健康 | `GET /api/ai/health` | ✅ UP；模型加载状态可查 |
| A1 现场项自动化预检 | 见 [A1_PREFLIGHT_REPORT.md](A1_PREFLIGHT_REPORT.md) | ✅ 隔离环境 4 脚本 / **34 项判定全通过**（移动端 8/8、音频链路 10/10、演示预演 5/5、有副作用按钮 11/11）；纯人工项仍见 `ONSITE_ACCEPTANCE_CHECKLIST.md` |
| 浏览器冒烟（真实 CDP） | `node scripts/delivery/browser-smoke.mjs` | ✅ **37/37 PASS / 0 失败**（v1.8.14 本轮实测，23 张截图；登录/警报/四档弹窗/移动端/深色/WS 阻断降级/403/登出） |
| 综合复测（双时区 + 全站时间线） | `node scripts/delivery/verify-retest-fixes.mjs` | ✅ **57/57 PASS**（v1.8.14 本轮实测；含模型库数据感知断言，详见 §51.3） |
| 演示数据刷新 | `APPLY=1 node scripts/delivery/verify-demo-data-refresh.mjs` | ✅ **9/9 PASS**（6/16 在线、`created_at`/`triggered_at`/`discovered_at` 全为今天；刷新前全库备份 + SHA256） |
| 源码交付包 | `git archive --format=zip --prefix=DisasterGuard-v1.8.14-delivery/ -o ... v1.8.14-delivery` | ✅ `output/delivery-verify/DisasterGuard-v1.8.14-delivery.zip` + 同名 `.sha256`（由 tag 生成，不含 `.git/` / `output/` / `dist/` / `target/`）；SHA256 以 `.sha256` 文件为准 |

## 三、接口与运行时验收

| 验收项 | 结果 |
|---|---|
| 后端健康 `/api/system/health` | ✅ UP（PostgreSQL OK） |
| 前端 dev server + `/api` 代理 | ✅ HTTP 200 |
| 6 角色权限矩阵（菜单/接口 200/403） | ✅ 接口级实测；值班员直达用户管理被 403 |
| `tasks:*` / `backup:*` / `plans:*` 权限 | ✅ 接口实测通过，前端权限码已同步 PermissionRegistry |
| 预警生命周期 | ✅ 待确认 → 已确认 → 处理中 → 已关闭；解除链路 200 |
| 预警/设备坐标字段（地图图层） | ✅ 响应含 lon/lat |
| WS 直连 + Vite `/ws` 代理握手 | ✅ 直连 Open；代理 101 Switching Protocols |
| **WS 预警广播** | ✅ 创建预警后收到 `type=warning`（修复 JavaTimeModule 后） |
| WS 断线降级轮询 | ✅ 阻断 `/ws?*` 后页面仍加载，新建预警经轮询刷新"活跃"计数与列表 |
| 会签多人 + 冒名防护 | ✅ 2 行同 signId 成功；**A6-1 决策后**：admin 持有 `sign:proxy` 可代签并写 warn 审计日志，其余角色代签仍 403（`SignProxyPermissionTest`） |
| AI 链路 | ✅ 综合评分 9 条、设备健康 16 条；多模态 501（设计边界）；四档颜色与 80/60/35 阈值一致 |
| 审计日志筛选 | ✅ 全量 1405 条，`action=LOGIN&range=7` 过滤后 68 条，服务端真实过滤 |
| 报表导出 | ✅ `POST /api/warnings/export`、`/api/devices/export` 200 + xlsx |
| **系统设置落库** | ✅ `system_setting` 表 + `GET/PUT /api/settings`；浏览器保存→刷新仍存在（SM-16） |
| **预警 AI 分析详情** | ✅ `GET /api/warnings/{id}/analysis-detail`：AI 结论 / 详细分析 / 事发前后 ±2h 指标 / 现场影像（SM-18） |
| 对比度/可访问性 | ✅ 审计"确定问题" 5→2（剩余 2 处经核对为脚本跨文件解析误报）；关键纯图标按钮补 aria-label |
| **时相对比页面（B1，必做）** | ✅ 独立页面 + Java 网关 + 菜单/路由/权限；**生产形态端到端实测**：网关 API 14/14 + 真实浏览器 15/15 PASS（nginx→新网关→ai-service）；无真实影像时只提示降级并给出具体原因（日期窗/AOI），不展示假图（SM-19） |
| **管理员代签（A6-1）** | ✅ `sign:proxy` 仅 admin；`SignProxyPermissionTest` 覆盖 admin 放行与 expert 403；每次代签写 warn 审计 |
| **演示材料归属（A2-2）** | ✅ 单独材料包（19 PPTX + 5 文档 + MANIFEST + SHA256，UTF-8 条目名），不入库 |
| **时间显示口径（A6-5）** | ✅ 决策跟随浏览器本地时区，无需改码；已写入 L-15 与 `OPERATOR_CARD.md` |

## 四、真实浏览器端到端（CDP 自动化）

- 脚本：`node scripts/delivery/browser-smoke.mjs`（Edge/Chrome CDP，无 Playwright/Puppeteer）
- 结果：**37 / 37 PASS**，截图 23 张在 `output/browser-verify/`，机器汇总 `summary.json`
- 覆盖：登录、设备页、红色全屏警报（样式/声音兜底/确认/详情跳转）、橙/黄/蓝弹窗、
  移动端 390px 抽屉与无横向溢出、深色模式、综合态势首页、实时地图 canvas、审计日志筛选、
  后端不可达错误态（不误报"态势平稳"）、网络恢复、AI 任务页、设置落库、WS 阻断轮询、
  预警详情确认→派发、AI 分析详情、角色越权 403、登出。
- 防缓存：脚本已启用 `Network.setCacheDisabled(true)`，避免 Vite dev 样式缓存污染颜色验收。

## 五、安全与数据可信

| 项 | 说明 |
|---|---|
| 认证/授权 | JWT + `PermissionRegistry`；前端菜单/路由与后端 `@PreAuthorize` 双向校验 |
| 会签冒名 | signerId 必须与当前登录用户一致，否则 403 |
| AI 图像下载 SSRF | ai-service 对图片 URL 做协议/主机白名单校验（file:// 拒绝） |
| 演示数据标识 | 首页/分析页对 synthetic/降级数据显式标识；空态不伪装成"态势平稳" |
| 审计 | 操作审计落库可查；告警/处置行为可追溯 |
| 初始账号 | 演示环境 admin/admin123，生产启用前必须改密 |

## 六、部署与回滚

1. 准备 `.env`（数据库/Redis/MinIO/AI 地址、JWT 密钥、生产域名）。
2. `docker compose up -d postgres redis minio`（按需启用 emqx/tdengine）。
3. 后端 `mvn -q -DskipTests package` 后 `java -jar`，或 `.\start-dev.ps1 -Backend`。
4. 前端 `npm run build` 产物交给 nginx；`/api` 与 `/ws` 反代到 8080。
5. 健康检查：`/api/system/health`、`/api/ai/health`、首页可登录。
6. 回滚：保留上一版 jar/dist 与数据库备份；schema 变更为幂等补丁，可直接回退应用版本。
7. 首次启动会自动建表/补表（`system_setting`、`event_sign` 补丁）；历史库无需手工迁移。
   > 2026-11-13 已按 [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) §9 用**隔离端口 + 全新数据卷**实跑：空库初始化、
   > 历史库补丁（含重复启动幂等）、`mvn package` + `npm run build` + nginx `/api`、`/ws`（101）全通。
   > 演练同时修复 4 个「全新部署」P0 阻断（initdb 脚本依赖、种子外键、规则镜像创建人、actions JSON 结构）。

## 七、生产安全与备份恢复（A4/A5，2026-11-13）

| 验收项 | 结果/证据 |
|---|---|
| 生产配置检查器 | ✅ `scripts/delivery/prod-config-check.mjs`（21 项）：合格模拟 env **21/21 PASS**；开发 env 按预期报 13 error |
| 生产 env 模板 | ✅ `docs/delivery/env.production.example`（所有密钥 `__GENERATE__`，含 EMQX 必需变量） |
| prod 启动 fail-fast | ✅ 不安全开关实测 `IllegalStateException: prod 配置校验失败（4 项）`，进程退出 1；MinIO 空凭证也会提前拒绝启动 |
| prod compose 解析 | ✅ `docker compose --env-file env.production.example -f docker-compose.yml -f docker-compose.prod.yml config --quiet` 退出码 0 |
| 端口收敛 | ✅ `.env.example` AI `127.0.0.1:8001`；`docker-compose.prod.yml` 后端默认 `127.0.0.1:8081`；公网仅 frontend nginx |
| **A5 Postgres 备份恢复** | ✅ dump 434,253 B（SHA256 `60839886…9434`）→ 临时库恢复；8 张关键表行数全部相等（预警 46/设备 16/审计 1764/规则 6/设置 1/灾害点 9/AI 9/指标 5899） |
| **A5 MinIO 备份恢复** | ✅ 5 个对象；tar 119,110 B（SHA256 `E548ED84…1B38`）解包后对象数 5=5 |
| **A5 恢复后应用验证** | ✅ 恢复库上独立后端（18080）：健康/登录/预警/设备/设置/规则/审计/首页全部 code=0；验证后清理临时库 |
| 仍待上线日（A4 环境项） | 真实域名/证书、强密钥注入、防火墙、改初始密码、审计留存——见 [PRODUCTION_HARDENING.md](PRODUCTION_HARDENING.md) §五 |

## 八、仍待现场确认（不阻塞交付）

- 红色警报声音实际外放（headless 无法听声；已提供点击开启兜底与单测）
- WS 断线重连计时/提示的现场观感
- 时相对比页面：端到端联调与越权路径已自动化通过；待现场补的是**真实卫星影像凭证**（CDSE / GEE / 公开 STAC）下的三栏真实结果与「取消任务」路径（见 SM-19 / [ONSITE_ACCEPTANCE_CHECKLIST.md](ONSITE_ACCEPTANCE_CHECKLIST.md)）
- 影像需真实上传：种子附件 URL 可能失效，页面显示占位而非伪造图片

## 九、验收结论

- 构建/单测/浏览器冒烟全部通过；核心业务闭环（预警发布→确认→派发→关闭→审计）可演示。
- 时相对比**生产形态端到端**已补做：网关 API 14/14 + 真实浏览器 15/15 PASS（见 `ACCEPTANCE_LOG` §三十三）。
- A1 可自动化项已预检完成；纯人工项见 [ONSITE_ACCEPTANCE_CHECKLIST.md](ONSITE_ACCEPTANCE_CHECKLIST.md)。
- **2026-11-14 审查 P0/P1 修复已回归**：设备地图 500 / 静默 mock 假数据、灾害预测序列化 500、
  admin 气象页 403、drift 路径与 0 值、预警空白 KPI、灾害列表首屏弹窗全部关闭；
  真实接口 **12/12** + 真实浏览器 **14/14** PASS（7 页面、无意外 5xx / JS 异常 / 横向溢出）；
  见 [REVIEW_FIX_REPORT.md](REVIEW_FIX_REPORT.md) 与 `ACCEPTANCE_LOG` §四十四。
- **2026-11-14 复测遗留项已回归**：设备地图 `fit` 到真实 16 台设备（中心重庆）、演示数据已在开发演示库
  刷新并备份（6/16 在线、日期今天）、AI 研判首屏 ~850ms（落库评分 + 异步实时刷新）、drift 首屏 0 个 501；
  `verify-demo-data-refresh.mjs` **4/4** + `verify-retest-fixes.mjs` **17/17** PASS。
  见 [RETEST_FIX_REPORT.md](RETEST_FIX_REPORT.md) 与 `ACCEPTANCE_LOG` §四十五。
- **2026-11-14 第三轮复测「预警时间」假绿已补修**：刷新脚本改直接覆盖 `triggered_at`（页面/DTO/统计
  实际字段）、自检双列、验证脚本增 DB 双列 + 接口层 + 真实浏览器页面时间断言；证据链
  修复前 **4/8**（抓到假绿）→ `APPLY=1` **9/9** → 浏览器 **20/20**（页面 `11-14 06:15`、旧 `11-06` 消失）。
  见 [RETEST_FIX_REPORT.md](RETEST_FIX_REPORT.md) §五、`ACCEPTANCE_LOG` §四十六。
- **2026-11-14 第四轮复测「预警时间 UTC → 浏览器本地时区」已补修**：前端统一用 `triggeredAt`
  按浏览器本地时区格式化（覆盖列表/详情/弹窗/送达/关联时间线），不改后端、不用服务器时区；
  验证脚本升级为 CDP 双时区语义断言（上海 `14:43` / UTC `06:43` 不同，页面取自 `triggeredAt`
  而非 UTC `time` 快照）。`verify-demo-data-refresh.mjs` **9/9** + `verify-retest-fixes.mjs`
  **23/23 PASS**；新增时区单测 9 例，vitest **86**。见 [RETEST_FIX_REPORT.md](RETEST_FIX_REPORT.md) §六、
  `ACCEPTANCE_LOG` §四十七、`KNOWN_LIMITATIONS.md` L-15 口径补正。
  现场换机器演示前须确认演示机时区，页面预警时间应为本地时间（不再是 UTC 早 8 小时）。
- 建议现场按 [DEMO_SCRIPT.md](DEMO_SCRIPT.md) 走一遍，并在试运行环境改密、配置真实地图/AI 服务地址。
- 演示数据已在开发演示库刷新（执行前全库备份 + SHA256）。⚠ `DeviceOnlineChecker` 5 分钟心跳会把
  在线数自然打回 0。**2026-11-20 起默认由 `DemoDevicePresenceScheduler` 自动保鲜**
  （见下「八、在线设备 0/16 数据修复」，dev 环境默认开启，prod 禁用）：
  dev compose / `start-dev.ps1` 启动后在线数持续稳定，无需人工重跑刷新脚本；
  仅当保鲜调度被显式关闭（`DEVICE_DEMO_PRESENCE_ENABLED=false`）时，才退回旧约定——
  **每场演示前 5 分钟内**重跑 `APPLY=1 node scripts/delivery/verify-demo-data-refresh.mjs`
  （幂等、只 UPDATE，默认只读不改写），长时间彩排每 4 分钟重跑。
  仍须确认「6 在线 + **页面**预警时间今天」，生产/试运行环境不要这样保活。

## 七、UI 骨架屏与加载容错批次（2026-11-20，已纳入 `v1.8.15-delivery`）

> 基线 tag：`v1.8.14-delivery`；本批收口 tag：`v1.8.15-delivery`。
> 分支：`release/delivery`。工作区仅 `hardware-sandbox/` 11 项刻意未跟踪（非交付物）。

### 提交链

| Commit | 内容 |
|---|---|
| `c7190f0` | 建立统一骨架屏体系（灰块 + 微光 + 慢提示 + 280ms 防闪） |
| `8f7ddd9` | 19 个页面接入骨架屏与 `waitForSkeleton` |
| `241855e` | 全局视觉刷新与响应式导航收口 |
| `00e4fda` | 详情页骨架与加载容错（Task / Device） |
| `22f993e` | OTA / 灾害详情骨架与错误态对齐（P2） |
| 本收口提交 | 固化骨架门禁脚本、登记 `npm run verify:skeleton`、补交付记录 |

本批新增（已纳入 `v1.8.15-delivery`）：
- `scripts/delivery/verify-skeleton-gate.mjs` — 正式骨架防回归门禁（从 `output/` 临时脚本固化；路径自推导、CDP 自动探测 9222/9223、`DG_CDP`/`DG_APP` 可覆盖、token 动态 exp）
- `frontend/package.json` — 新增 `npm run verify:skeleton` 入口

### 本批验证矩阵（2026-11-20 实测，均全绿）

| 检查项 | 命令 | 结果 |
|---|---|---|
| 前端 lint | `npm run lint` | ✅ 0 error |
| 样式检查 | `npm run lint:css` | ✅ 0 error |
| 前端单测 | `npm test` | ✅ **244 passed**（21 文件） |
| 生产构建 | `npx vite build --outDir <临时>` | ✅ 成功 |
| 骨架门禁（正式入口） | `npm run verify:skeleton` | ✅ **41/41 PASS**（四页骨架 role/aria、失败收起、错误重试、3s/8s 提示互斥、width 稳定、三档无溢出） |
| 错误态冒烟 | `node output/verify-detail-errorstate-9223.mjs` | ✅ **14/14 PASS**（Task/Device 接口失败→骨架撤掉→role=alert+重试可见） |
| 正常态渲染 | `node output/shot-detail-normal-9223.mjs` | ✅ 2/2（CDP 注入演示数据，Task/Device 真实内容渲染无破版） |
| 2K 缩放 | CDP 2560×1440 @100%/@150% | ✅ **2/2 PASS**（无横向溢出） |

### 关键截图（`output/video-review/`）

- 正常态：`normal-taskdetail.png`、`normal-devicedetail.png`（⚠ 注入演示数据）
- 骨架态：`gate-taskdetail.png`、`gate-devicedetail.png`、`gate-ota-skeleton.png`、`gate-hazard-skeleton.png`
- 错误重试态：`errorstate-taskdetail.png`、`errorstate-devicedetail.png`
- 2K：`gate-2k-taskdetail.png`；响应式：`gate-detail-375.png`

### v1.8.15 源码交付包（2026-11-20 已生成）

- `output/delivery-verify/DisasterGuard-v1.8.15-delivery.zip` + 同名 `.sha256`：
  `git archive --prefix` 从 tag 生成，SHA256 `38a17f27633e88a6ce90999ae89f0bf7716760619ec4dd0226ffc68511cc615d`，`sha256sum -c` **OK**。
- **1305 files**（v1.8.14 为 1284；增量 21 项 = 16 骨架组件 + `uiTiming.js` + `visual-refresh.css` + 正式门禁脚本，无删减）；排除 `.git/` / `output/` / PPTX / `dist/` / `target/`（包内命中 0）。

### 交付时仍需执行（非代码待确认项）

1. **推送远端（需明确授权）**：`origin` = GitHub `https://github.com/Ariel-Reilly/earthquake.git`。远端当前**无** `release/delivery` 分支，`v1.8.x` 系列 tag 也从未推送（远端仅 `pre-cleanup-2015eef`）——
   `git push origin release/delivery --tags` 属首次上传整条交付分支 + 全部 delivery tag，影响面大，本轮未执行。
2. **演示数据刷新**：现场演示前 5 分钟内重跑 `APPLY=1 node scripts/delivery/verify-demo-data-refresh.mjs`（需后端 8080 + Docker 起库；本轮后端未起故未执行）。
3. **正式浏览器冒烟**：`browser-smoke.mjs` 37 项需后端 8080；本批骨架相关改动已由正式骨架门禁 41/41、错误态 14/14、正常态 2/2、2K 2/2 等价覆盖。
4. **门禁复跑入口**：`cd frontend && npm run verify:skeleton`（需先启动前端 5173 与 Chrome/Edge CDP）。

## 八、v1.8.17 数据/入口/消息修复批次（2026-11-20）

### 修复

- 消息中心：`getMessages()` 统一返回 `{ items }`，修复「角标 42、列表没有消息」的分页字段契约。
- 导航收敛：一级导航 6 组 → 5 组；统计并入监测；低频侧栏项收进「更多功能」；个人中心/账号安全/帮助移到头像菜单。所有路由与权限保留。
- 预警归档：按 Tab 统计总数，明确「当前显示最近 3 条 / 共 N 条」，关闭时间按本地时区格式化，不再直出 ISO。
- 演示库清理：新增 `scripts/delivery/clean-demo-test-data.sql`，只清测试预警与验收/孤儿通知，不删除真实历史归档；执行前已 `pg_dump` 备份。

### 实测

| 项 | 结果 |
|---|---|
| 通知中心 | 修复后列表有消息；清理测试通知后为空，`items=0 empty=true` |
| 预警归档 | 测试清理后共 41 条归档；页脚「当前显示最近 3 条 / 共 41 条」；测试预警 0 |
| 导航 | 一级组 5；AI 5+5 更多、数据 4+4 更多、系统 5+5 更多 |
| 前端门禁 | eslint 0 / stylelint 0 / vitest 244 / build 成功 |
| 演示数据 | `APPLY=1` 刷新 9/9 PASS，6/16 在线 |

### 源码交付包

- Tag：`v1.8.17-delivery`
- `output/delivery-verify/DisasterGuard-v1.8.17-delivery.zip` + 同名 `.sha256`（tag 生成，排除口径同 v1.8.15/16）。

## 九、v1.8.18 窄视口响应式收口（2026-11-20）

### 修复

- 1045–1280 视口下，侧栏占用后内容只剩约 780–920px；`content-grid` 提前在 1180 收为单栏，避免预警列表被挤到 442px。
- 预警页 KPI 在 >1180 保持四列，≤1180 收为两列；Tab 文案禁止换行，避免「活跃 / 已解除归档」竖排。
- 一级导航在 ≤1280 隐藏菜单搜索、≤1180 收紧 Tab 内边距，五个一级组在 1045 宽度下完整显示。
- 修复「活跃」Tab 右侧误显示归档预警：加载后选中项必须属于当前 Tab。

### 实测

- 1567 / 1280 / 1100 / 1045 / 900 / 768 均无横向页面溢出；
- 1045 下：一级导航 5 组完整、内容单栏、KPI 2×2；
- 预警页「活跃」Tab 与右侧处置面板对象一致；
- eslint 0 / stylelint 0 / vitest 244 passed / build 成功。

### 源码交付包

- Tag：`v1.8.18-delivery`
- `output/delivery-verify/DisasterGuard-v1.8.18-delivery.zip` + 同名 `.sha256`（tag 生成，排除口径同 v1.8.15/16/17）。

## 八、在线设备 0/16 数据修复（2026-11-20，v1.8.23）

> 用户截图反馈总览页「在线监测设备 0/16」。定位到是演示数据保鲜机制缺失，非接口故障；其余三项 KPI（9 处 / 1 起 / 20.0%）与 DB count 一致，无问题。

### 根因

- 演示库设备不真实上报，在线状态由 `refresh-demo-data.sql` 刷成「在线」且 `last_report_at=now()`；
- `DeviceOnlineChecker` 每 60s 把「在线且 5 分钟未上报」的设备置为离线 → 刷新约 5 分钟后在线数必然回落 0；
- `DeviceMetricSimulator`（demo 灌指标）虽在跑但从未更新 `last_report_at`，且默认关闭，无法充当保鲜源。

### 修复（可配置，生产零影响）

- 新增 `DemoDevicePresenceScheduler`：每 60s 把「在线」设备的 `last_report_at` 刷成 now；只刷上报时间，不改 `online_status`、不广播。
- 开关 `DEVICE_DEMO_PRESENCE_ENABLED`（默认 false），间隔 `DEVICE_DEMO_PRESENCE_INTERVAL_SECONDS`（默认 60000）。
- dev compose / `start-dev.ps1`（default|dev profile）默认开启；`ProductionConfigValidator` 增加 prod fail-fast，禁止开启（掩盖真实断连）。
- 仓储新增 `findByOnlineStatus`；新增 4 例调度器单测 + 1 例 prod 校验测试。

### 实测（2026-11-20，新后端 PID 63188，profile default）

| 时点 | 在线数 | 证据 |
|---|---|---|
| 15:47:49 刷新脚本执行后 | 6/16 | 刷新脚本 9/9 PASS，DB/接口一致 |
| 15:49:48 | 6/16 | DB：6 台在线设备 `last_report_at` 已被刷新调度器刷成该时间 |
| **15:53:30（超过 5min 阈值 41s）** | **6/16** | 总览接口在线数仍 6/16；DB `last_report_at=15:52:48`，离线设备未变 |

- 后端单测：`DemoDevicePresenceSchedulerTest` 4/4 + `ProductionConfigValidatorTest` 9/9 = **13 passed**。
- 前端回归：lint 0 / stylelint 0 / vitest **244** / build 成功；正式骨架门禁 **41/41 PASS**（5174 + CDP 9223）。
- 生产安全：prod 下 `DEVICE_DEMO_PRESENCE_ENABLED=true` 会阻断启动（单测覆盖）。

### 交付记录（v1.8.23）

- 提交：`85980c5 fix(device): 演示设备在线保鲜，修复总览在线数 5 分钟回落 0`（9 文件 / +250 行，
  含本检查表本章、调度器及单测、compose 与 start-dev 注入）。
- Tag：`v1.8.23-delivery`（annotated，指向 `85980c5`；v1.8.16~22 已被其它批次占用故顺延）。
- 本地源码包（沿用 v1.8.9~v1.8.22 惯例，`git archive` 排除 output/dist/target/pptx）：
  - `output/delivery-verify/DisasterGuard-v1.8.23-delivery.zip`：**1309 files**
    （较 v1.8.22 包 1306 增 3 = 调度器 + 调度器单测两个新文件 + 新增测试目录项
    `backend/src/test/.../device/scheduler/`；两 tag 间 git diff 实测 2 新增 + 7 修改，
    排除项命中 0），sha256 校验 OK。
  - SHA256：`82269eaab1dbc9316bc46bdec12624b338aaaef54870e49d10801ab7ba3a262a`。
- ⚠ 推送记录：origin = GitHub `Ariel-Reilly/earthquake.git`，此前远端无 `release/delivery` 分支、
  v1.8.x tag 均未推送（首轮决策暂不推送，留待现场演示确认后授权）。**2026-11-20 16:38 用户明确授权后
  已完成首次推送**：`release/delivery`（= `660cac7`）+ 全部 24 个 `v1.8.*-delivery` tag，
  远端 `ls-remote` 复核与本地一致（tag v1.8.23 剥离 commit = `85980c5`）。
  本地 `main` 与远端 `main`（public_snapshot）已分叉（ahead 159 / behind 1），**未推送、未强推**。
- **2026-11-20 18:37 后续（用户反馈 GitHub 首页仍是旧快照 + CI 红 ❌）**：
  ① 经确认后把远端 `main` 强制更新为交付内容（`570c992 → 317e3ce`，public_snapshot 副本仍保留在本地
  `public_snapshot` 分支），GitHub 首页现在显示最新交付；② 随推送引爆的三处 CI 门禁当场修复
  （对账解析器 `*_BASE` 前缀 + prettier 无分号兼容并加 5 条前端自检断言；frontend-ci 变更文件
  剥 `frontend/` 前缀；AI job 移除无意义的 GB 级 pip 缓存），`1ab8e23` 起 **CI 与 Frontend CI
  双工作流 success**；③ prettier 曾把 108 个 .vue 重排并打破内联多语句处理器（vitest 2 文件
  编译失败），已回滚并把 .vue 移出 prettier 管辖（64 个 js/css/json/md 对齐保留）。

## 十、文案与提示裁剪批次（2026-11-20，UX/DX/AX 同向）

> 原则：页面不靠标语 / 说明文字 / 次要标签才看得懂；删完仍看不懂的，改布局而不是加文字。

- 删除 **38 处**纯静态页头副标题 + **3 处**装饰性英文 eyebrow（18 个文件，覆盖
  Overview / Warnings / Emergency / Analytics / Hazards / Devices / TaskDetail /
  DeviceDetail / HazardDetail / ModelManage / DataManage / Workbench / Weather /
  ZoneDashboard 与 2 个弹窗组件）。
- **保留 15 处动态数据型副标题**（更新时间、坐标、在线人数、条数统计）——是数据不是文案。
- 布局修复示范：灾种分布两张饼图原本仅靠「左：基准 / 右：对比」文字区分
  → 按区域分布图既有模式补可见列标题「基准时段 / 对比时段」。
- 新增可复跑门禁 `scripts/delivery/verify-copy-audit.mjs`：
  `DG_APP=http://127.0.0.1:5174 node scripts/delivery/verify-copy-audit.mjs`
  ——真实登录 token，6 页 × 1440/1024/375 断言「残留副标题仅动态数据、无横向溢出」并截图。
- 验证：eslint 0 / stylelint 0 / vitest 244 / build ✓ / 骨架门禁 41/41 PASS。
- 未动：`WelcomePage`（公开营销落地页，口号是其职责，如需一并裁剪另行确认）。

### 第二轮（2026-12-02，UX/DX/AX 同向，落地页解禁）

- **范围**：29 个文件（含公开落地页 `WelcomePage`）。审计口径升级为「分类 + 门禁」：
  `npm run audit:copy`（报告，`--json` 机读）/ `npm run check:copy`（阻断），
  已接入 `check:all` 与 `ci.yml`、`frontend-ci.yml` 两条 CI。
- **命中变化**：升级版审计首扫 69 处（高危 33：section-desc 22 / eyebrow 10 / empty-hint-row 1）
  → 最终**高危 0**、建议 5 处（版权行、产品定位句、TOTP 步骤、安全警告、操作后果），失效豁免 0。
- **布局承载示范（删文字 → 改结构）**：
  - DeviceMap 设备类型「紫色 = 无人机；橙色 = 车辆；绿色 = 手持终端」句子
    → 设备列表筛选区图例（色点 + 图标 + 类型名，满足 WCAG 1.4.1，色值/图标与列表同源 `mobilityBadge()`）；
    删「操作提示」卡（含上一轮删文案留下的空 `<li>` 空壳）；空态 →「未选择设备」；
    恢复被删空的 `<h1>设备地图</h1>`（页面身份，非同义说明）。
  - Settings 阈值单位并入 label（`位移速率阈值（mm/日）`、`小时雨量阈值（mm）`、`新密码（至少 6 位）`），
    解释转 `title`/`aria-label`；删 10 个分组小字与全部自明 `<small>`。
  - WelcomePage 删 9 个英文 eyebrow、硬编码统计条（128+/350+/99.9%）、hero 口号三件套、
    feature 营销段、4 个 promo badge / role-en / login-subtitle / 页脚重复小字；
    h2 改成与导航锚点一致的标签；只剩 h3 的图文列用「h3 + 渐变短横线」撑视觉；
    登录前置信息迁移到账号框 placeholder + title；技术词（JWT/PostgreSQL/TDengine/MQTT/WebSocket）
    改写为「用户能得到什么」。
  - HelpCenter 删 `stateDiagram-v2` 源码直出与 52px 空标题壳，状态机由 9 行结构化状态表
    （`role="table"`）承载；EventCenter 删「使用说明」卡与死变量，KPI 筛选卡补 `aria-pressed`/`title`。
  - 三处驳回确认统一「只写后果」（无证据不编造「不可撤销」）；TaskDetail 终止弹窗只留
    「已完成的部分会保留」；空态统一为短词（未选择设备 / 暂无日志 / 未接入监测设备 / 未连接后端）。
- **AX/DX 落地**：
  - 新增 `frontend/tests/uiCopyLayoutContract.spec.js`：锁 4 个「布局替代物」不被改回文字墙
    （设备图例、阈值单位、落地页无 eyebrow/假统计、帮助中心结构化状态表）。
  - 建立 `scripts/audit/copy-allowlist.json` 豁免机制（`file` + `match` + `reason`，失效自动阻断）。
  - 顺带修复：AiInsightPage 空态「前往设备管理」死链（emit 未声明 + 父级未监听 → 现在真实跳转）；
    清理 39 个未使用 import；清掉删除文案后遗留的空 `<div>` 占位、空壳页头与死 CSS。
- **验证**：check:sfc 115/115 · stylelint / prettier / eslint 全绿 · `check:all`（含 `check:copy`）通过 ·
  `vite build` ✓ · vitest **30 文件 290 用例全过**（基线 29/286 + 新增 4 条布局契约）。
- **未动（供后续裁决）**：DeviceMap 轨迹显隐按钮点后无恢复入口的既有交互缺陷；
  HazardsList 转派空下拉括号原因；TaskDetail 失败态「请检查输入或重试」；
  HelpCenter「7 状态 × 12 转移」与页面实际 10 状态 / 16 转移的口径漂移；
  其余 icon-only 按钮缺少可访问名的既有情况。→ **以上 5 项已在第三轮全部处理，见下。**

### 第三轮（2026-12-02 续，收尾上一轮「未动」清单）

- **文案审计补跨行文本扫描**：修掉单行正则漏掉的 `chart-hint` 类多行说明，新增建议项 29 处；
  逐条裁决后全库仅剩 **16 条建议、高危 0**（删除实现细节/操作引导/演示库解释；保留数据诚实性与安全警告）。
- **布局 / 语义 / 交互修复**：
  - DeviceMap 轨迹显隐按钮不再把自己一起隐藏（容器常显、按钮常驻可恢复，`aria-label`/`title`/`aria-expanded`
    随状态切换）；设备列表补可见在线状态（不再只靠颜色点，WCAG 1.4.1）；删界面里的
    `VITE_DEVICE_MAP_DEMO_FALLBACK` 部署说明。
  - HazardsList / ConfirmationWorkbench 转派：无人可选/未选接收人时按钮 disabled + 空态短词；
    TaskDetail 失败态删重复操作引导。
  - Overview 删 OpenLayers/3D、瓦片金字塔、备用子域切换等实现说明；TodoCenter 删「后端暂不支持…」说明；
    WarningAnalysisDetail 分数色阶解释改为「触发值 / 触发时间」数据结构，空态与快照说明收敛；
    Register 注册说明收敛为审核后果；AiTask 空态「暂无任务」；HazardDetail「等待 AI 研判」；
    FieldInspection 示例页去掉联调说明只留数据。
  - HelpCenter 状态说明表由 9 行非对齐口径改为与后端 `EventState` 一致的 **7 行**；
    ProfilePage 删 4 个不可点击假链接；清 `.card-tag` / `.help-links` / `.unsupported-hint` /
    `.timeline-empty-desc` / `.sentinel-info-sub` / `.map-overlay-hint` / `.panel-foot-tip code` /
    AiForecast `.empty-state p/ul/li` 等零引用 CSS。
- **AX（智能体/无障碍）**：全站 icon-only 按钮补齐中文 `title` + `aria-label`
  （核心 27 处 + 同文件一致性 20 处；同页多个「关闭」按对象区分、密码显隐动态命名、`aria-expanded`）；
  扫描器把 21 处 `{{ }}` 动态文案按钮判为误报、保留原样。
- **DX / 口径统一**：状态机计数统一为「**7 状态 · 10 触发 · 16 流转**」，唯一真源
  `backend/.../EventStateMachineConfig.java`；同步 README / docs README / architecture README / ADR-003 /
  HARDWARE_SANDBOX / UNIFIED_EVENT_STATEMACHINE 流转图 / EventState.java 注释 / StateMachineDiagram 组件注释。
- **契约测试扩展**：`uiCopyLayoutContract.spec.js` 增加「设备列表必须有可见状态文字、
  界面不得出现部署变量名、HelpCenter stateRows = 7」。
- **验证**：check:sfc 115/115 · `check:all`（含 `check:copy`）通过 · stylelint / prettier / eslint 全绿 ·
  `vite build` ✓ · vitest **30 文件 290 用例全过**。
- **仍未动（记录在案）**：AiComprehensiveTab 慢响应状态引用的「重新分析」按钮全仓不存在
  （原文案指向失效入口，本轮只收敛为状态词、未新增按钮）；DeviceMap 轨迹显隐只控制信息条、
  不控制地图轨迹线（语义可再收敛）；Overview 业务图层动态小字等未逐条处理。→ **以上三项已并入第四轮处理。**

### 第四轮（2026-12-02 续 2，收尾上一轮「仍未动」）

- **审计再补两类漏网**：① 含 `{{ }}` 的混合文本节点（先剥插值、再看剩余静态字）；
  ② 组件 `message` / `hint` / `desc` / `description` / `subtitle` prop（含 `:message` 绑定）。
  新增建议项后逐条裁决，全库收敛到 **25 条建议、0 高危**（剩余均为数据诚实性 / 安全警告 /
  操作后果 / 动态状态词）。
- **恢复入口（真实 UX 修复）**：AiComprehensiveTab 错误态此前是死胡同（旧文案还指向不存在的
  「重新分析」按钮），现在错误发生处就有「重试」按钮（复用 `loadReport`，不新增请求逻辑），
  慢提示收敛为「研判较慢，结果返回后自动替换」。
- **慢加载文案单一真源**：17 个骨架屏使用方删除页面专属 `message`，统一用 `SkeletonSlowHint`
  默认「加载时间较长，请稍候…」；组件注释写明 `message` 只用于确需页面专属状态词的场景。
- **灾害预测页**：删除「基于 LSTM…多指标维度」副标题与整套悬停/聚焦展开交互
  （`dfp-title-btn` / `dfp-title-expand` / 死 state / 43 行死 CSS 一并清，共 −168 行），标题改为真正的 `<h1>`。
- **其它收敛**：WarningDelivery 空态删 5 个渠道的原因 `desc` 与死 CSS；Overview 删
  OpenLayers/3D、瓦片金字塔、备用子域说明与业务图层同质小字；Weather 删失败卡片处置说明；
  AiResults 误报弹窗改用户语言；HazardDetail `javascript:void(0)` 改为 `<button>`
  （并补 button reset 样式）；DeviceMap 轨迹按钮改「收起/展开轨迹信息」；ConfirmationSign
  空态改「未选择会签事件」；清 12 个未使用 import（Overview / DisasterForecast / ConfirmationSign）。
- **契约测试扩展**：慢提示统一默认文案（common/*Skeleton + ConfirmationSign 均无 `message=`）、
  AI 错误态必须有重试入口、灾害预测页标题必须是静态 `h1`。
- **验证**：check:sfc 115/115 · `check:all`（含 `check:copy`）通过 · stylelint / prettier / eslint 全绿 ·
  `vite build` ✓ · vitest **30 文件 293 用例全过**。

- 甲方签字：____________________　日期：____________________
