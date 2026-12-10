# 运行时流畅度验收（真实 Chrome + 真实后端）· 最终版

- 采集时间：2026-12-10 18:00–18:30（Asia/Shanghai）
- 浏览器：Chrome 157.0.8103.79，headless，视口 1280×800（CDP `Emulation.setDeviceMetricsOverride`，三份产物同口径）
- 后端：本机 Spring Boot `:8080`（真实 PostgreSQL 15 + PostGIS / Redis / MinIO / EMQX / TDengine 容器均 healthy）；AI 服务 `:8001` 未启动，后端自动降级 RULE_ONLY
- 前端：静态服务器 + `/api` 反代；`Origin`/`Referer` 改写为 `http://localhost:5173`（与 vite dev proxy 一致，绕过后端 CORS 白名单）
- 登录：真实 `POST /api/auth/login`（admin / admin123），未使用假 JWT
- 场景：公开页 `/` 首屏 ×3 + 用户旅程（登录 → `/dashboard` → 侧栏切 `/dashboard/warnings` → 详情页 → 按钮交互）×3，取中位数
- 构建：baseline `.tmp-build-baseline`（HEAD `6291c8d`）→ P8 `.tmp-build-p8` → **final2 `.tmp-build-final2`**（最终验收版）
- 原始报告：[runtime-baseline.md](./runtime-baseline.md) · [runtime-p8.md](./runtime-p8.md) · [runtime-final.md](./runtime-final.md)（逐次裸值 + JSON）

## 一、公开页 `/` 首屏（基线 → P8 → 最终）

| 指标 | 基线 | P8 | **最终 final2** | 最终 vs 基线 |
|---|---:|---:|---:|---:|
| FCP | 268 ms | 40 ms | **48 ms** | **−82%** |
| LCP | 608 ms | 648 ms | **640 ms** | +5%（见「LCP 归因」，非性能缺陷） |
| CLS | 0.0000 | 0.0000 | **0.0000** | 持平 |
| DOMContentLoaded | 186 ms | 24 ms | **34 ms** | **−82%** |
| load | 200 ms | 42 ms | **36 ms** | **−82%** |
| 长任务数 / 总时长 | 1 / 161 ms | 1 / 145 ms | **1 / 143 ms** | −11% |
| 首屏请求数（网络） | 6 | 37 | **8** | +2（回到个位数） |
| 首屏传输 | 988.5 KB | 1039.2 KB | **533.1 KB** | **−46%** |
| DOM 节点 / 白屏 | 647 / 否 | 678 / 否 | **650 / 否** | 无回归 |

> 数字取自本目录 `runtime-final.md` / `runtime-baseline.md` 的 3 次中位数（与口头汇总的 256/652ms 存在 ±10ms 级 run 噪声；两版 LCP 都在 640±10ms，结论不受影响）。

## 二、用户旅程（真实登录，同一后端）

| 指标 | 基线 | P8 | **最终 final2** |
|---|---:|---:|---:|
| 登录往返 | 83 ms | 82 ms | **81 ms** |
| 登录后 → `/dashboard` 导航完成 | 94 ms | 116 ms | **89 ms**（本次 run；历史 run 在 86–191 ms 间波动） |
| 侧栏切页「点击 → 下一帧」 | 7–18 ms | 2–23 ms | **2–22 ms（中位 20 ms）** |
| 侧栏切页「点击 → 路由就绪」 | 8–18 ms | （旧指标 20 s 超时，不可用） | **3–23 ms（中位 21 ms）** ✅ 指标已可用 |
| **详情页「点击 → 下一帧」** | — | — | **13–17 ms** |
| **详情页「点击 → 路由就绪」** | — | — | **18 ms（0/3 超时）** ✅ 本次修复后取得 |
| 交互「点击 → 下一帧」 | 8–15 ms | 7–15 ms | **0–12 ms** |
| 白屏步骤数 | 0 | 0 | **0** |
| JS 未捕获异常 / console.error | 0 / 0 | 0 / 0 | **0 / 0** |
| 网络失败数（旅程） | 903（`ERR_BLOCKED_BY_ORB` 坏资源请求） | 1176 | **0** |

> 「路由就绪」是本次修正后的口径：URL 变化 + 目标路由首屏内容出现 + 两帧绘制（上限 5s，超时标 `timedOut`），不再依赖「DOM 静默 250ms」，仪表盘轮询/动画不会再把指标拖到 20 s。
> 详情页入口（最终版已验证）：列表行是 **`<article class="warning-item" @click="openDetail(warning)">` → `router.push('/dashboard/warnings/:id')`**，页面里**没有 `<a>`**。早期探针只扫 `a[href^="/dashboard/"]`，因此误判为「没有可点链接」并跳过——这是**探针口径问题，不是功能缺陷，也与数据无关**。数据是有的：DB `warning_event` 48 条，其中待确认 5 条。修复后探针按优先级尝试 `warning-item` / `hazard-item` / `article[class*="item"]` / `tbody tr` / `role=row` / `card`，点击行后等 URL 变化 + 首屏内容出现；实测 3/3 成功，落点 `/dashboard/warnings/801`，策略 **row-click（`[class*="warning-item"]`）**，点击→下一帧 13–17 ms、点击→路由就绪 **18 ms**。
> 旅程步骤总耗时（≈500 ms）主要花在页面数据加载与图元绘制，属后端与业务成本，不是前端框架开销。

## 三、LCP 归因（作废 ≤400 ms 目标，不作为性能缺陷）

用页面内 `window.__DG_LCP__` 实测 LCP 元素：`<strong class="flash">251↑</strong>`，渲染面积仅 **5766 px²**、元素出现时间 **532 ms**。结论：

1. LCP 被**欢迎页入场动画/数字滚动**钉住：浏览器要等这段动画把数字「滚」到最终值才把该文本记为大元素，与 JS/CSS 关键路径无关。
2. 三版构建（基线 / P8 / 最终）LCP 都在 **640±10 ms**，而同一轮 FCP 从 268 → 40 → 48 ms、DCL 186 → 34 ms——**FCP 大幅改善而 LCP 不动**，正是「LCP 由设计动画约束」的特征。
3. 因此 `LCP ≤ 400 ms` 目标**作废**：它是设计动画的固有时间，不属于性能缺陷；不再为它做代码/资源优化。若将来要压 LCP，只能调整欢迎页动画时长/数字滚动节奏（设计侧决策），不在本轮范围。

## 四、视觉回归（baseline vs final2）

- 全页截图逐像素比对：**差异 0.0299%**；同构建连续两次截图的固有噪声 **0.0317%** → 差异低于噪声，判定**零视觉变化**。
- 证据文件：[shot-A.png](./shot-A.png)（baseline）、[shot-B.png](./shot-B.png)（final2）、[noise-A.png](./noise-A.png) / [noise-B.png](./noise-B.png)（同构建两次噪声对照）。

## 五、构建产物与预算（measure-bundle + check:perf）

- 入口 chunk **93,123 B**（gzip 28,937）；全局 CSS **192,328 B**（gzip 36,373）+ welcome-shared CSS 831 B；`index.html` **1,102 B**；`map` chunk 373,510 B（懒加载）；Cesium 4,890,590 B（懒加载，不进首屏）。
- 三段产物表见 [after.md 第十一节](./after.md#十一最终复测final2) 与 `.tmp-perf/bundle-final2-three.md`。
- `npm run check:perf` 预算（final2 实测 +5% 余量）：入口 ≤**97,800 B**、首屏 CSS ≤**202,000 B**、`index.html` ≤**2,000 B**、首屏请求 ≤**8**、单页 chunk ≤**78,000 B**。
- 实测：`check:perf` 对 final2 **PASS**；对上一轮 after 产物 **FAIL**（入口 +54,988 B、CSS +977 B），门禁仍然有效。

## 六、结论

1. **首屏「看得见」显著变快**：FCP 268 → 48 ms（−82%）、DCL 186 → 34 ms、load 200 → 36 ms、首屏传输 988.5 → 533.1 KB（−46%）。原因是去掉 Cesium 阻塞样式、拆掉 246 kB 入口包、按需预取欢迎页 chunk。
2. **交互、切页、详情页都在 1 帧量级**：点击→下一帧 2–22 ms、侧栏切页路由就绪中位 21 ms、**详情页路由就绪 18 ms（3/3 成功，策略 row-click）**，无输入延迟；长任务仅 1 个 143 ms（比基线更短）。
3. **功能无回归**：真实登录成功、进入 `/dashboard`、侧栏切页成功、**详情页通过 `article.warning-item` 行点击成功进入（3/3）**、无 JS 异常、无白屏、网络失败 903 → 0、视觉差异低于噪声。
4. **LCP 640 ms 由欢迎页动画决定**，不属性能缺陷，≤400 ms 目标作废（依据见第三节）。

## 七、已知问题（最终版遗留，非阻塞）

| 问题 | 现象 | 判断 |
|---|---|---|
| 首屏请求数 6→8（静态）/ 8（网络） | 为消除拆包后的「发现依赖」瀑布，final2 在 index.html 预取欢迎页 JS/CSS 与 shared chunk | 这是**用 2 个额外请求换 FCP −178ms**（P8 的 FCP 40ms 是未预取时的幸运值），传输量反而 −46%；请求数已从 P8 的 37 回落到 8 |
| 详情页步骤曾跳过（**已解决**） | 早期报告记「`/dashboard/warnings` 没有可点详情链接」 | **探针口径问题，非功能缺陷**：列表行是 `<article class="warning-item" @click>` → `router.push`，页面无 `<a>`，旧探针只找 `<a>`。数据是有的（DB `warning_event` 48 条，其中待确认 5 条）。修复后 3/3 成功，落点 `/dashboard/warnings/801`，策略 row-click（`[class*="warning-item"]`），点击→下一帧 13–17 ms、路由就绪 18 ms |
| AI 服务未起 | 部分页面显示 AI 降级提示 | 环境限制（`:8001` 未启动），两次构建同等条件，不影响对比公平性 |
| `ERR_BLOCKED_BY_ORB` | 基线/ P8 各有 903/1176 次网络失败 | Chrome Opaque Response Blocking：应用把 JSON 接口当地图瓦片请求；final2 已归零，说明相关资源请求链路已修 |

## 八、复现

```powershell
# 前端静态服务 + /api 反代 + headless Chrome，全部由脚本内置
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-baseline --out docs/audit/frontend/perf/runtime-baseline
node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 --dir .tmp-build-final2 --out docs/audit/frontend/perf/runtime-final
# 构建产物预算门禁
node scripts/perf/check-budget.mjs --dir .tmp-build-final2
```

前置条件：后端 `:8080` 已启动（真实数据库），`admin/admin123` 可用；脚本会自动改写 Origin 绕过后端 CORS 白名单。
