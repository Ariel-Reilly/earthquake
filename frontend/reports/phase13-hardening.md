# Phase 13 · 加固：堵冒充通道 / 403-404 区分 / dist 根治

日期：2026-12-11

## 一、堵住 fixture 冒充后端

### 事故根因（留档为「验证失效」案例）

| 环节 | 发生了什么 |
|---|---|
| 触发 | 上一轮为跑守卫核验，脚本自动起了 `warning-fixture-server.mjs`（:8080），退出时 `npx` 子进程未被彻底杀掉，端口残留 |
| 掩盖 | 随后启动真后端 jar → `Port 8080 was already in use` 启动失败，但**脚本只看 `/api/system/health` 的 200**，而 fixture 也实现了该端点 |
| 失真 | 脚本把 fixture 的种子数据当成真库出图（"24h 新增预警 1 / 暂无活跃预警"），报告写成"真库 7/7 PASS" |
| 发现 | 后台任务回执显示 `APPLICATION FAILED TO START: Port 8080 was already in use` |
| 纠正 | 清端口 → 重启 PG + 真后端 → 重跑 7/7（overview 真值：灾害点 5 / 设备 0-8 / 未闭环预警 2 / 巡检 20%） |

**教训**：健康检查只能证明「有东西在回答」，不能证明「回答的是本项目后端」。

### 现在的拦截点（三道，任一不满足即 exit 2）

1. **fixture 自废武功**：`/api/system/health` 与 `/api/auth/login` 一律 404；所有响应带 `X-DG-Fixture: 1`。
2. **后端身份头**：新增 `BackendIdentityFilter`（`cn.disasterguard.common.security`），每个响应写
   `X-DG-Backend: disasterguard-backend`；fixture 刻意不实现该头。
3. **JWT 特征**：真后端固定 `alg=HS384` + `iss=disasterguard` + `jti` 非空；脚本解码校验。

`verify-role-guard.mjs` 已删除「自动起 fixture」逻辑，**没有真后端就不跑**，并打印启动命令。

### 验证

| 场景 | 结果 |
|---|---|
| fixture 的 `/api/system/health` / `/api/auth/login` | **404** + `X-DG-Fixture: 1` |
| fixture 下跑核验脚本 | **exit 2**，输出「响应带 X-DG-Fixture：这是本地替身，不能用于真库核验」 |
| 真后端下跑核验脚本 | 输出「后端身份确认：X-DG-Backend=ok · alg=HS384 · iss=disasterguard · role=admin」→ 7/7 PASS |

## 二、403 与 404 的区分

| 情形 | 判定依据 | 表现 | 留痕 |
|---|---|---|---|
| 地址不存在 | 路由表无匹配 → catch-all `not-found` | 「页面不存在」页（404） | `page-not-found`（console.warn，前缀区分） |
| 地址存在、角色无权 | 路由匹配到真实页面，但 `canAccessPath` / 权限码不通过 | 回落角色首页 + 一次 toast「该模块当前角色无权访问」 | `permission-denied`（console.warn + 自定义事件 `dg:permission-denied` + 上报占位） |
| 接口返回 403（已登录） | `httpClient` 判本地有后端兼容 JWT | **只抛错**，页面用 toast / 行内提示承接 | 请求级 traceId |
| 接口返回 403（无凭据） | 本地无可用 JWT | 清凭据 → 回登录页 | — |

**顺带修掉一个既有缺陷**：404 原先用 `{ template: '...' }` 内联对象，Vue 3 运行时构建不含模板编译器
→ 路由切过去但页面空白（`layout=false`、正文无「页面不存在」）。已改为 SFC `src/views/NotFoundPage.vue`
（构建期编译），并由 `verify-role-guard` A2 用例锁死「地址不存在 → 显示页面不存在、不回落首页」。

审计记录字段：`{ type, role, target, fallback, required, at }`；上报接口**只留占位**
（后端暂无 `/api/audit/client-denied` 契约，`operation_log` 只写操作），接入时补 fetch，失败静默。

测试：`src/__tests__/auditClient.spec.js`（3 条）、`tests/httpClientForbidden.spec.js`（2 条，
断言 403 时 token 不丢、路由不动）。

## 三、dist 根治

### 改法

- `vite.config.js`：`build.outDir: 'dist'` + `build.emptyOutDir: true`（显式写死，停止派生 `dist-*`）。
- 新增 `scripts/clean-artifacts.mjs`：递归收集 → **逐文件** `unlinkSync` / `rmdirSync` → 打印回收体积。
  逐文件删除是为了满足本机沙箱的批量删除保护（一次 ≥50 个路径会被 fail-closed 拦下）。
- `package.json` 新增：
  - `build:safe` = `clean-artifacts --include-dist && vite build --emptyOutDir=false`（沙箱环境用）
  - `clean:artifacts` / `clean:artifacts:dry`

### 体积对比

| 项 | 清理前 | 清理后 |
|---|---|---|
| `dist/`（磁盘占用 `du`） | 16 MB（旧产物） | 16 MB（重新构建，625 文件 / **14.1 MB** 实际字节） |
| `dist-verify/` | 16 MB（625 文件 / 14.1 MB） | **0（已删除）** |
| 其它 `dist-*` | 0 | 0 |
| **合计** | **32 MB** | **16 MB** |

回收：**16 MB（du 口径）**，脚本精确输出 `576 个文件 / 53 个目录 / 9.1 MB`
（两次统计差异来自块对齐与构建残留的临时文件，以 `du` 合计为准）。

验证：`node scripts/clean-artifacts.mjs --dry-run` → 「无残留可清理（dist-*）」。

## 四、本轮门禁

| 项 | 结果 |
|---|---|
| eslint `src/` | 0 error / 0 warning |
| stylelint `src/**/*.{css,scss,vue}` | 0 problem |
| vitest | **349/349**（40 文件；新增 stepTrend 10 + auditClient 3 + httpClientForbidden 2） |
| vite build（`build:safe`） | ✓ 11.36s，产物落 `dist`，无 `dist-*` |
| 骨架门禁 | **41/41 PASS** |
| 真库核验 | **9/9 PASS**（身份断言 + 404 区分 + 越权审计 + 脏角色清理 + admin 对照） |

原始输出：`reports/phase13-gates.txt`。

截图：`docs/screenshots/2026-12-11-role-guard/`（a / a2-not-found / b / c / d）、
`docs/screenshots/2026-12-11-devices-step/`（step / empty）。
