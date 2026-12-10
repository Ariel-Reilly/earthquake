# 运行时流畅度探针（真实 Chrome + CDP）

- 构建产物：`.tmp-build-baseline`（--dir 指定）
- 浏览器：Chrome/157.0.8103.79；采集方式：CDP（Node v24.19.0 内置 WebSocket，无 puppeteer）
- HTTP 反代（/api）：http://127.0.0.1:8080；启动时后端健康：**UP**（HTTP 200）
- 登录账号：`admin`（真实 `POST /api/auth/login`，失败才降级假 JWT）
- 视口：1280x800 (Emulation.setDeviceMetricsOverride, deviceScaleFactor=1，两次产物同口径)（每个 page 用 Emulation.setDeviceMetricsOverride 固定，保证 baseline/p8 断点一致）
- CORS：Origin/Referer → http://localhost:5173（与 vite.config dev proxy 一致，绕过后端 CORS 白名单）
- 场景：公开页首屏 ×3 + 用户旅程（登录→overview→侧栏切页→详情页→交互）×3，各取中位数
- 静态服务器：http://127.0.0.1:60396（禁缓存；/api 透传真实后端）
- 结果：✅ 全部完成

## 一、公开页 `/` 首屏

| 运行 | FCP ms | LCP ms | CLS | DCL ms | load ms | 长任务数 | 长任务总时长 ms | 最长任务 ms | 请求数 | 传输 KB | DOM 节点 | 白屏 | 错误态 |
|------|-------:|-------:|----:|-------:|--------:|---------:|----------------:|------------:|-------:|--------:|---------:|:----:|:------:|
| #1 | 272 | 660 | 0.0000 | 192 | 205 | 1 | 175 | 175 | 7 | 989.1 | 647 | — | — |
| #2 | 244 | 608 | 0.0000 | 174 | 185 | 1 | 159 | 159 | 6 | 988.5 | 647 | — | — |
| #3 | 268 | 604 | 0.0000 | 186 | 200 | 1 | 161 | 161 | 6 | 988.5 | 647 | — | — |
| **中位** | **268** | **608** | **0.0000** | **186** | **200** | **1** | **161** | **161** | **6** | **988.5** | **647** | — | — |

## 二、用户旅程（真实登录 → dashboard/overview → 侧栏切页 → 详情页 → 交互）

| 运行 | 步骤 | 目标 | 落点 | 耗时 ms | 点击→下一帧 ms | 点击→路由就绪 ms | 路径 | 白屏 | 错误态 | 备注 |
|------|------|------|------|--------:|---------------:|-----------------:|------|:----:|:------:|------|
| #1 | welcome | `http://127.0.0.1:60396/` | — | 189 | — | — | / | — | — |  |
| #1 | login | — | — | — | — | — | — | - | — |  |
| #1 | dashboard-overview | — | `http://127.0.0.1:60396/dashboard` | 94 | — | — | /dashboard | — | ⚠ |  |
| #1 | switch-nav | `/dashboard/warnings` | — | 8 | 7 | 8 | /dashboard/warnings | — | — | 内容出现=content |
| #1 | switch-detail | — | — | — | — | — | — | - | — | 跳过：当前页与 hazards 列表都没找到详情链接（可能数据为空或无权限） |
| #1 | interaction | — | — | 508 | 8 | — | — | - | — |  |
| #2 | welcome | `http://127.0.0.1:60396/dashboard` | — | 167 | — | — | /dashboard | — | ⚠ |  |
| #2 | login | — | — | — | — | — | — | - | — |  |
| #2 | dashboard-overview | — | `http://127.0.0.1:60396/dashboard` | 51 | — | — | /dashboard | — | ⚠ |  |
| #2 | switch-nav | `/dashboard/warnings` | — | 17 | 17 | 17 | /dashboard/warnings | — | — | 内容出现=content |
| #2 | switch-detail | — | — | — | — | — | — | - | — | 跳过：当前页与 hazards 列表都没找到详情链接（可能数据为空或无权限） |
| #2 | interaction | — | — | 515 | 9 | — | — | - | — |  |
| #3 | welcome | `http://127.0.0.1:60396/dashboard` | — | 165 | — | — | /dashboard | — | ⚠ |  |
| #3 | login | — | — | — | — | — | — | - | — |  |
| #3 | dashboard-overview | — | `http://127.0.0.1:60396/dashboard` | 164 | — | — | /dashboard | — | ⚠ |  |
| #3 | switch-nav | `/dashboard/warnings` | — | 18 | 18 | 18 | /dashboard/warnings | — | — | 内容出现=content |
| #3 | switch-detail | — | — | — | — | — | — | - | — | 跳过：当前页与 hazards 列表都没找到详情链接（可能数据为空或无权限） |
| #3 | interaction | — | — | 515 | 15 | — | — | - | — |  |

- 登录耗时中位 **83 ms**；dashboard/overview 首屏导航中位 **94 ms**。
- 侧栏切页：路径变化 **17 ms** / **路由就绪（URL 变化+首屏内容出现+两帧绘制）17 ms**；详情页：路径变化 **— ms** / 路由就绪 **— ms**；交互 INP 中位 **0 ms**。
- 路由就绪超时：侧栏切页 **0/3**、详情页 **0/3**（主口径上限 5000 ms，超时记为「超时」而非耗时）。

### 登录后实际落点

- 第 1 次：登录后落点 `http://127.0.0.1:60396/dashboard`；整页导航 2 次，context 销毁 0 次，重建 target 0 次
- 第 2 次：登录后落点 `http://127.0.0.1:60396/dashboard`；整页导航 2 次，context 销毁 0 次，重建 target 0 次
- 第 3 次：登录后落点 `http://127.0.0.1:60396/dashboard`；整页导航 2 次，context 销毁 0 次，重建 target 0 次

## 三、控制台与网络错误汇总（功能性旁证）

| 场景 | 轮次 | console.error | 未捕获异常 | 网络失败数 | 白屏步骤数 | 错误态步骤数 |
|------|-----:|--------------:|-----------:|-----------:|-----------:|-------------:|
| publicLoad | 3 | 0 | 0 | 0 | 0 | 0 |
| journey | 3 | 0 | 0 | 903 | 0 | 5 |
| **合计** | **6** | **0** | **0** | **903** | **0** | **5** |

- 静态服务器反代统计：/api 请求 **150** 次，失败 **0** 次，状态码分布 {"200":150}；Origin 改写 **150** 次（浏览器 Origin → `http://localhost:5173`，与项目 vite dev proxy 行为一致）。

## 四、口径与注意事项

- FCP/LCP/CLS 取 PerformanceObserver 原始值；LCP 在 load 后额外等 900ms 收敛。
- 「侧栏切页」两维度：`点击→下一帧`（响应性）与 `点击→路由稳定`（新页 DOM 首次变化后静默 250ms）；INP 取 event timing 的 interactionId 条目最大值。
- 页面内探针自动统计：白屏（正文 <40 字且无布局）、错误态（正文命中 加载失败/403/500 等关键字）。
- 浏览器禁缓存 + 静态服务器 no-store：每次 run 都是真实网络请求。真实后端下 API 走反代透传（含 Authorization）。
- 假 JWT 只在真实登录失败时兜底：此时路由可渲染但接口全部 4xx，切页/加载数字仅供参考，报告已在「降级与诊断」标注。

## 复现

```powershell
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-baseline --out docs/audit/frontend/perf/runtime-baseline
node scripts/perf/runtime-probe.mjs --check --api-proxy http://127.0.0.1:8080   # 环境+静态服务器+反代自检，不启动 Chrome
```

