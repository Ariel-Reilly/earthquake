# 运行时流畅度验收（真实 Chrome + 真实后端）

- 采集时间：2026-12-10 18:00–18:20（Asia/Shanghai）
- 浏览器：Chrome 157.0.8103.79，headless，视口 1280×800（CDP `Emulation.setDeviceMetricsOverride`，两份产物同口径）
- 后端：本机 Spring Boot `:8080`（真实 PostgreSQL 15 + PostGIS / Redis / MinIO / EMQX / TDengine 容器均 healthy）；**AI 服务 `:8001` 未启动**，后端自动降级 RULE_ONLY
- 前端：静态服务器 + `/api` 反代；`Origin`/`Referer` 改写为 `http://localhost:5173`（与项目 vite dev proxy 一致，绕过后端 CORS 白名单）
- 登录：真实 `POST /api/auth/login`（admin / admin123），**未使用假 JWT**
- 场景：公开页 `/` 首屏 ×3 + 用户旅程（登录 → `/dashboard` → 侧栏切 `/dashboard/warnings` → 详情页 → 按钮交互）×3，取中位数
- 原始报告：[runtime-baseline.md](./runtime-baseline.md) · [runtime-p8.md](./runtime-p8.md)（含逐次裸值与 JSON）

## 一、公开页首屏（HEAD 基线 vs P8）

| 指标 | 基线（6291c8d） | P8（含白屏修复） | 变化 |
|---|---:|---:|---:|
| FCP | 256 ms | **40 ms** | **−84%** |
| LCP | 652 ms | 648 ms | −0.6%（基本持平） |
| CLS | 0.0000 | 0.0000 | 持平 |
| DOMContentLoaded | 181 ms | **24 ms** | −87% |
| load | 198 ms | **42 ms** | −79% |
| 长任务数 / 总时长 | 1 / 167 ms | 1 / 145 ms | −13% |
| 首屏请求数 | 6 | 37 | **+31**（见「已知问题」） |
| 首屏传输 | 988.5 KB | 1039.2 KB | +5% |
| DOM 节点 / 白屏 | 647 / 否 | 678 / 否 | 无回归 |

## 二、用户旅程（真实登录，同一后端）

| 指标 | 基线 | P8 | 变化 |
|---|---:|---:|---:|
| 登录往返 | 83 ms | 82 ms | 持平 |
| 登录后 → `/dashboard` 导航完成 | 147 ms | **116 ms** | −21% |
| 侧栏切页「点击 → 下一帧」 | 7–17 ms | 2–23 ms | 均在 1 帧量级（≈16.7 ms） |
| 交互「点击 → 下一帧」 | 3 ms / 511 ms 步骤 | 7–15 ms / 508–531 ms 步骤 | 相当 |
| 白屏步骤数 | 0 | 0 | — |
| JS 未捕获异常 / console.error | 0 / 0 | 0 / 0 | — |

> 旅程步骤总耗时（约 500 ms）主要花在页面数据加载与图元绘制上，属后端与业务成本，不是前端框架开销。

## 三、结论

1. **首屏「看得见」显著变快**：FCP 256 → 40 ms，DCL 181 → 24 ms，load 198 → 42 ms。原因是首屏不再被 30.7 kB Cesium 阻塞样式、329 kB 全局 CSS 与 246 kB 入口包拖住。
2. **LCP 没有改善**（652 → 648 ms）。瓶颈已经从「JS/CSS 关键路径」转移到**欢迎页自身的媒体资源**（如 `mascot.jpg` ≈200 KB 与字体），这是下一轮该优化的点，与本次拆包无关。
3. **切页与交互都在 1 帧内响应**，没有出现输入延迟或卡顿型长任务（仅 1 个 ≈145 ms 的长任务，发生在首屏，且比基线更短）。
4. **功能无回归**：真实登录成功、可进入 `/dashboard`、切页成功、无 JS 异常、无白屏。

## 四、已知问题（本轮发现，未在本轮修）

| 问题 | 现象 | 判断 |
|---|---|---|
| **P8 白屏崩溃**（已在本轮修复） | 公开页 DOM 只有 11 节点、`#app` 空 | `prefetchFirstScreenChunks()` 在 router 模块顶层执行，早于 `app.use(pinia)`，触发 `pinia._s` TypeError。已把调用移到 main.js 的 `app.use(pinia)` 之后，并补回归测试（328 条单测全过） |
| **首屏请求数 6 → 37** | 主要是 lucide 图标从「单个 83 kB chunk」改成「按需大量 <2 KB chunk」 | 本地/HTTP2 下无感；弱网或 HTTP/1.1 下 RTT 会放大。建议后续恢复成单个 icons chunk（保留按需加载、不进 modulepreload） |
| **1176 次 `net::ERR_BLOCKED_BY_ORB`** | 两次构建都出现（基线 1168 / P8 1176），非本轮引入 | Chrome 的 Opaque Response Blocking：应用把返回 JSON 的接口地址当作图片/瓦片资源请求。不影响主渲染，但说明存在一批坏资源请求在跑，建议功能侧排查 |
| **「路由稳定」20 s** | 侧栏切页的「路由稳定」指标每次都卡在 20001 ms（探针超时上限） | 仪表盘存在轮询/动画导致的持续 DOM 变更，「静默 250 ms」永远不满足；该指标当前不可用，参考「点击→下一帧」即可 |
| AI 服务未起 | 部分页面显示 AI 降级提示 | 环境限制（`:8001` 未启动），两次构建同等条件，不影响对比公平性 |

## 五、复现

```powershell
# 前端静态服务 + /api 反代 + headless Chrome，全部由脚本内置
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-baseline --out docs/audit/frontend/perf/runtime-baseline
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-p8b   --out docs/audit/frontend/perf/runtime-p8
```

前置条件：后端 `:8080` 已启动（真实数据库），`admin/admin123` 可用；脚本会自动改写 Origin 绕过后端 CORS 白名单。
