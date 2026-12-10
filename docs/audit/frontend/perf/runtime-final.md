# 运行时流畅度探针（真实 Chrome + CDP）

- 构建产物：`.tmp-build-final2`（--dir 指定）
- 浏览器：Chrome/157.0.8103.79；采集方式：CDP（Node v24.19.0 内置 WebSocket，无 puppeteer）
- HTTP 反代（/api）：http://127.0.0.1:8080；启动时后端健康：**UP**（HTTP 200）
- 登录账号：`admin`（真实 `POST /api/auth/login`，失败才降级假 JWT）
- 视口：1280x800 (Emulation.setDeviceMetricsOverride, deviceScaleFactor=1，两次产物同口径)（每个 page 用 Emulation.setDeviceMetricsOverride 固定，保证 baseline/p8 断点一致）
- CORS：Origin/Referer → http://localhost:5173（与 vite.config dev proxy 一致，绕过后端 CORS 白名单）
- 场景：公开页首屏 ×3 + 用户旅程（登录→overview→侧栏切页→详情页→交互）×3，各取中位数
- 静态服务器：http://127.0.0.1:51918（禁缓存；/api 透传真实后端）
- 结果：✅ 全部完成

## 一、公开页 `/` 首屏

| 运行 | FCP ms | LCP ms | CLS | DCL ms | load ms | 长任务数 | 长任务总时长 ms | 最长任务 ms | 请求数 | 传输 KB | DOM 节点 | 白屏 | 错误态 |
|------|-------:|-------:|----:|-------:|--------:|---------:|----------------:|------------:|-------:|--------:|---------:|:----:|:------:|
| #1 | 52 | 656 | 0.0000 | 37 | 38 | 1 | 142 | 142 | 9 | 533.7 | 650 | — | — |
| #2 | 40 | 620 | 0.0000 | 23 | 24 | 1 | 139 | 139 | 8 | 533.1 | 650 | — | — |
| #3 | 72 | 608 | 0.0000 | 34 | 36 | 1 | 154 | 154 | 8 | 533.1 | 650 | — | — |
| **中位** | **52** | **620** | **0.0000** | **34** | **36** | **1** | **142** | **142** | **8** | **533.1** | **650** | — | — |

## 二、用户旅程（真实登录 → dashboard/overview → 侧栏切页 → 详情页 → 交互）

| 运行 | 步骤 | 目标 | 落点 | 耗时 ms | 点击→下一帧 ms | 点击→路由就绪 ms | 路径 | 白屏 | 错误态 | 备注 |
|------|------|------|------|--------:|---------------:|-----------------:|------|:----:|:------:|------|
| #1 | welcome | `http://127.0.0.1:51918/` | — | 194 | — | — | / | — | — |  |
| #1 | login | — | — | — | — | — | — | - | — |  |
| #1 | dashboard-overview | — | `http://127.0.0.1:51918/dashboard` | 191 | — | — | /dashboard | — | ⚠ |  |
| #1 | switch-nav | `/dashboard/warnings` | — | 21 | 20 | 21 | /dashboard/warnings | — | — | 内容出现=content |
| #1 | switch-detail | `/dashboard/warnings/801` | — | 14 | 13 | 14 | /dashboard/warnings/801 | — | ⚠ | 内容出现=content；策略=row-click（[class*="warning-item"]） |
| #1 | interaction | — | — | 505 | 4 | — | — | - | — |  |
| #2 | welcome | `http://127.0.0.1:51918/dashboard` | — | 180 | — | — | /dashboard | — | ⚠ |  |
| #2 | login | — | — | — | — | — | — | - | — |  |
| #2 | dashboard-overview | — | `http://127.0.0.1:51918/dashboard` | 86 | — | — | /dashboard | — | ⚠ |  |
| #2 | switch-nav | `/dashboard/warnings` | — | 22 | 22 | 22 | /dashboard/warnings | — | — | 内容出现=content |
| #2 | switch-detail | `/dashboard/warnings/801` | — | 18 | 17 | 18 | /dashboard/warnings/801 | — | ⚠ | 内容出现=content；策略=row-click（[class*="warning-item"]） |
| #2 | interaction | — | — | 519 | 15 | — | — | - | — |  |
| #3 | welcome | `http://127.0.0.1:51918/dashboard` | — | 174 | — | — | /dashboard | — | ⚠ |  |
| #3 | login | — | — | — | — | — | — | - | — |  |
| #3 | dashboard-overview | — | `http://127.0.0.1:51918/dashboard` | 89 | — | — | /dashboard | — | ⚠ |  |
| #3 | switch-nav | `/dashboard/warnings` | — | 21 | 20 | 21 | /dashboard/warnings | — | — | 内容出现=content |
| #3 | switch-detail | `/dashboard/warnings/801` | — | 24 | 6 | 24 | /dashboard/warnings/801 | — | ⚠ | 内容出现=content；策略=row-click（[class*="warning-item"]） |
| #3 | interaction | — | — | 510 | 9 | — | — | - | — |  |

- 登录耗时中位 **88 ms**；dashboard/overview 首屏导航中位 **89 ms**。
- 侧栏切页：路径变化 **20 ms** / **路由就绪（URL 变化+首屏内容出现+两帧绘制）21 ms**；详情页：路径变化 **18 ms** / 路由就绪 **18 ms**；交互 INP 中位 **0 ms**。
- 路由就绪超时：侧栏切页 **0/3**、详情页 **0/3**（主口径上限 5000 ms，超时记为「超时」而非耗时）。
- 详情页入口策略：**row-click** ×3（a-tag = 页面内 <a href> 详情链接；row-click = 无 <a> 时点击列表首行 <tr @click>；empty = 列表空态；skipped = 其他跳过原因）。

### 登录后实际落点

- 第 1 次：登录后落点 `http://127.0.0.1:51918/dashboard`；整页导航 2 次，context 销毁 0 次，重建 target 0 次
- 第 2 次：登录后落点 `http://127.0.0.1:51918/dashboard`；整页导航 2 次，context 销毁 0 次，重建 target 0 次
- 第 3 次：登录后落点 `http://127.0.0.1:51918/dashboard`；整页导航 2 次，context 销毁 0 次，重建 target 0 次

## 三、控制台与网络错误汇总（功能性旁证）

| 场景 | 轮次 | console.error | 未捕获异常 | 网络失败数 | 白屏步骤数 | 错误态步骤数 |
|------|-----:|--------------:|-----------:|-----------:|-----------:|-------------:|
| publicLoad | 3 | 0 | 0 | 0 | 0 | 0 |
| journey | 3 | 0 | 0 | 0 | 0 | 8 |
| **合计** | **6** | **0** | **0** | **0** | **0** | **8** |

- 静态服务器反代统计：/api 请求 **138** 次，失败 **0** 次，状态码分布 {"200":132,"503":6}；Origin 改写 **138** 次（浏览器 Origin → `http://localhost:5173`，与项目 vite dev proxy 行为一致）。

### 后端 4xx/5xx 诊断（反代捕获的响应体前 200 字）

| # | 状态 | 方法 | 路径 | 响应体（截断） |
|---|-----:|------|------|----------------|
| 1 | 503 | GET | `/api/ai/fusion-risk/auto` | {"code":503,"message":"AI 服务熔断中，剩余 237 秒","timestamp":1796900462824} |
| 2 | 503 | GET | `/api/ai/fusion-risk/auto` | {"code":503,"message":"AI 服务熔断中，剩余 236 秒","timestamp":1796900463475} |
| 3 | 503 | GET | `/api/ai/fusion-risk/auto` | {"code":503,"message":"AI 服务熔断中，剩余 232 秒","timestamp":1796900467145} |
| 4 | 503 | GET | `/api/ai/fusion-risk/auto` | {"code":503,"message":"AI 服务熔断中，剩余 232 秒","timestamp":1796900467796} |
| 5 | 503 | GET | `/api/ai/fusion-risk/auto` | {"code":503,"message":"AI 服务熔断中，剩余 228 秒","timestamp":1796900471482} |
| 6 | 503 | GET | `/api/ai/fusion-risk/auto` | {"code":503,"message":"AI 服务熔断中，剩余 227 秒","timestamp":1796900472149} |

状态码 × 路径 Top10：

| 状态 | 路径 | 次数 |
|-----:|------|-----:|
| 200 | `GET /api/auth/ws-ticket` | 13 |
| 200 | `GET /api/warnings/preview` | 13 |
| 200 | `GET /api/personnel/positions` | 13 |
| 200 | `GET /api/warnings` | 8 |
| 200 | `GET /api/warnings/801/delivery/summary` | 6 |
| 200 | `GET /api/warnings/801` | 6 |
| 503 | `GET /api/ai/fusion-risk/auto` | 6 |
| 200 | `GET /api/messages/stats` | 5 |
| 200 | `GET /api/dashboard/overview` | 5 |
| 200 | `GET /api/devices` | 5 |

## 四、口径与注意事项

- FCP/LCP/CLS 取 PerformanceObserver 原始值；LCP 在 load 后额外等 900ms 收敛。
- 「侧栏切页」两维度：`点击→下一帧`（响应性）与 **`点击→路由就绪`**（URL 变化 + 目标路由首屏内容出现 + 两帧绘制，上限 5s，超时标 `timedOut`；DOM 静默只作辅证、不阻塞）；INP 取 event timing 的 interactionId 条目最大值。
- 页面内探针自动统计：白屏（正文 <40 字且无布局）、错误态（正文命中 加载失败/403/500 等关键字）。
- 浏览器禁缓存 + 静态服务器 no-store：每次 run 都是真实网络请求。真实后端下 API 走反代透传（含 Authorization）。
- 假 JWT 只在真实登录失败时兜底：此时路由可渲染但接口全部 4xx，切页/加载数字仅供参考，报告已在「降级与诊断」标注。

## 复现

```powershell
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-final2 --out docs/audit/frontend/perf/runtime-final
node scripts/perf/runtime-probe.mjs --check --api-proxy http://127.0.0.1:8080   # 环境+静态服务器+反代自检，不启动 Chrome
```

