# Phase 12：取消「无权访问」整页，入口按角色收敛

日期：2026-12-11　范围：仅权限入口与登录落点，不动业务页面与视觉层

## 一句话判断

截图不是「403 页设计得不好」，而是**角色矩阵之外的角色拿到了一个它进不去的默认首页**：
`role='duty'`（用户名被当角色写进 session）→ 菜单表查不到 → 侧栏为空 →
`homePath` 又用 `?? '/dashboard'` 硬兜底 → 守卫放行到 `/dashboard` 后被权限码拦下 → 整页 403。
本轮把这个链条从两头掐断：**矩阵外的角色不给首页、入口不进菜单就不出现**，403 整页删除。

## 根因链（可复现）

| 步骤 | 旧行为 | 位置 |
|---|---|---|
| 1 | 脏 session `role:'duty'`（历史版本把 username 当 role 写入） | localStorage |
| 2 | `ROLE_MENU_MAP['duty']` 不存在 → `allowedPaths=[]` → 侧栏「暂无可访问的菜单」 | `stores/auth.js` |
| 3 | `homePath = ROLE_HOME_MAP[role] ?? '/dashboard'` → 返回一个进不去的地址 | `stores/auth.js:765` |
| 4 | 守卫：路径判定为 false 但 `to.path === homePath` 不跳转；随后权限码 `overview:view` 缺失 → 跳 403 | `router/index.js` |

> 真实账号 `duty` 的 `sys_user.role_code='attendant'`（`data.sql:541`）。真库 + 真后端实测
> `POST /api/auth/login {username:'duty'}` 返回 `{name:'duty', role:'attendant', username:'duty'}`；
> 截图里的 `duty` 是前端 session 残留（历史版本把 username 当 role 写入），不是后端角色。

## 改动

| 文件 | 改动 |
|---|---|
| `src/stores/auth.js` | 新增 `isKnownRole()` / `resolveRoleHome()`：首页必须落在自己菜单内，未知角色返回 `''`；`homePath` getter 改用后者；移除 `FRAMEWORK_PATHS`（403 页已删，死循环风险随之消失） |
| `src/router/index.js` | 删除 `/dashboard/error/403` 路由与 `ForbiddenPage` 懒加载；守卫改为「无首页 → 清 session 回欢迎页（`reason=role-unmapped`）」「越权/缺权限码 → 回落角色首页 + `?denied=`」；首页自身不通过按配置错误处理（清 session，不再停在首页撞墙） |
| `src/views/ForbiddenPage.vue` | **删除**（git rm） |
| `src/views/WelcomePage.vue` | 登录后先算 `resolveRoleHome`，为空则不写 session，直接在弹窗内报「当前账号未配置可访问模块」；`reason=role-unmapped` 回来时自动弹窗并说明 |
| `src/components/layout/SidebarNav.vue` | 删除「暂无可访问的菜单」空态与样式（出现即代表配置错误，由登录/守卫拦截，不再靠文案兜底） |
| `src/layouts/MainLayout.vue` | 读 `?denied=` 弹一次轻提示并从地址栏抹掉，避免刷新重复提示、也避免用户以为没反应 |
| `tests/roleMenuConsistency.spec.js` | 追加 4 条：三表键集合一致、每个角色首页在自己菜单内、未知角色无首页、路由表无 `forbidden` |
| `src/__tests__/auth.spec.js` | 删除「403 页可达」断言，改为「未知角色不派生首页」+「每角色首页可访问」 |
| `scripts/delivery/browser-smoke.mjs` | SM-01 由「越权被 403 拦截」改为「越权回落角色首页且无 403」 |
| `scripts/dev/warning-fixture-server.mjs` | 增加 `/api/auth/login`（签发未过期假 JWT，角色码与 `sys_user.role_code` 一致），供无库环境跑守卫链路 |
| `scripts/dev/verify-role-guard.mjs` | 新增 7 项行为核验（见下） |
| `docs/delivery/SMOKE_TEST.md`、`docs/FRONTEND_API.md` | 同步删除 403 路由描述，改为回落 + 提示口径 |

## 验收证据

**四件套 + 门禁**

- `eslint src/`：0 error / 0 warning
- `stylelint "src/**/*.{css,scss,vue}"`：0 problem
- `vitest run`：**334/334 PASS**（37 文件，含新增 4 条一致性断言）
- `vite build`：通过（为避开沙箱对 `dist/` 的批量删除保护，输出到 `dist-verify`，产物结构与正常构建一致）
- 骨架门禁：**41/41 PASS**
- 文案门禁 `check:copy`：通过（豁免表 0 条）

**浏览器行为核验**：`node scripts/dev/verify-role-guard.mjs` → **7/7 PASS（真库 + 真后端）**

| 场景 | 断言 | 实测 |
|---|---|---|
| duty 登录 | 后端签发 `role=attendant` | ✅ `POST /api/auth/login` 返回 `{role:'attendant'}` |
| A 正常访问 | `/dashboard/warnings` 渲染，无「无权访问此页面」 | ✅ path 正确、layout 在 |
| B 越权直达 | 回落 `/dashboard`，提示「该模块当前角色无权访问」，`?denied` 已清理 | ✅ 提示可见、Overview 真实数据渲染 |
| C 脏角色 | session 清空、回 `/` 且 `reason=role-unmapped`、弹窗说明原因 | ✅ `storedUser=null` |
| D admin 对照 | `/dashboard` 正常渲染 | ✅ 守卫未误伤 |

**运行环境**：PostgreSQL 18（`disasterguard_verify`，`sys_user` 7 行）+ 后端 jar :8080 + 前端 dev :5199（`VITE_USE_BACKEND=true`）。
核对数据来自真库：`GET /api/dashboard/overview` 返回「监测灾害点 5 / 在线设备 0/8 / 突发预警 2」，页面右下「实时诊断·更新于 2026/12/11 19:37:09」。
**PG 必须用后台任务持住**（`postgres -D E:/PostgreSQL/18/data -p 5432`）；`pg_ctl start` 会随 shell 退出被 SIGTERM。

> **环境辨识踩坑（已纠正）**：第一次尝试时，上一轮核验残留的 fixture 还占着 8080，
> 后端 jar 实际启动失败（`Port 8080 was already in use`），而 `/api/system/health` 仍返回 200
> （fixture 也实现该端点），于是把 fixture 数据当成了真库，截图上「24h 新增预警 1 / 暂无活跃预警」
> 与真库不符。判定真后端的可靠信号是：`POST /api/auth/login` 返回 HS384 签名 JWT（含 `jti`/`iss`），
> 或后端日志出现 `Started DisasterguardApplication`。清理 8080 后已用真库重跑，结论不变（7/7）。

截图：`docs/screenshots/2026-12-11-role-guard/{a,b,c,d}.png` + `report.json`
（截图前仅隐藏全局告警浮层，不改数据与页面状态；页面右上角「实时诊断·更新于 …」为真库时间戳）

## 未做 / 边界（如实说明）

1. `frontend/dist-verify` 是本次构建验证产物，`.gitignore` 已覆盖 `dist-*/`；
   沙箱 fail-closed 拒绝删除，需手工清理。
2. 375 宽 Warnings 横向溢出（`DEBT-MOBILE-375-OVERFLOW`）与 `DEBT-SEMANTIC-KPI-SELECTOR` 不在本轮范围。
3. 角色矩阵本身未动：`attendant` 等 7 个角色的菜单/权限/首页三表经一致性闸门校验，无死链、无「菜单有入口但缺权限码」。
4. 后端接口级 200/403 语义未重测（本轮只改前端入口与落点，后端鉴权代码未动）；
   前端不再有 403 页，但后端 `@PreAuthorize` 仍会对越权 API 返回 403。
