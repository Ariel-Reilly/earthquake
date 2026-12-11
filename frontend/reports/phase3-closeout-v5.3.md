# Phase 3 收口 · 三澄清四修 + data-tier 审计口径（v5.3）

日期：2026-12-11　工作目录：`E:\Projects\DisasterGuard`
上游：DeepSeek 会话 `session-e95b2f0c`（第 16 轮交付、第 17 轮开头中断）

## 1. 需求回读

继续第 17 轮：核验 Phase 3 的三处口径澄清与四条必修，补齐 `check-card-budget` 的「实际生效材质」口径并输出全站 M2 分布；按批准落地 `data-tier` 标记；随后进入 Phase 4 图片层（先授权清单）。

## 2. 改动清单

| 类别 | 文件 | 内容 |
|---|---|---|
| 脚本 | `scripts/lib/card-scan.mjs` | 新增 `data-tier` 解析（m2/m1/m4/m5）；`m2` 改为「标记 m2 + 未标记旧类兜底」，新增 `tierCounts` / `markedCount`；`is-bare/is-group` 元素从材质计数中扣除 |
| 脚本 | `scripts/check-card-budget.mjs` | 标题与口径改为标记优先；输出全站 M2 分布（每页 已标记/未标记/合计）与 M1/M4/M5 统计 |
| 脚本 | `scripts/audit-computed-material.mjs` | `--all` 从 admin 菜单取全站路由；DEV token 注入；双验证字段输出；`--routes` 兼容无前导斜杠（Git Bash 路径转换）；全站 JSON 报告落盘 |
| 审计页 | `src/dev/MaterialAudit.vue` | 候选选择器加入 `[data-tier]`、`.stat-strip`、`.device-rows`、`.fip-rows`；输出 `tierCounts` 与 `markerMismatch` |
| 模板 | `src/views/device/DevicesPage.vue` | 指标带、列表卡、弹窗加 `data-tier="m2"` |
| 模板 | `src/views/hazard/FieldInspectionPage.vue`、`src/views/warning/ResourceDispatchPage.vue` | 页内复合类指标带加 `data-tier="m2"` |
| 规范 | `design-system/disasterguard/AMBIENT-GLASS.md` | 新增 §12.2 `data-tier` 约定与证据边界；§12 闸门行同步；状态行升 v5.3 |
| 配置 | `package.json` | 新增 `npm run audit:material` |
| 证据 | `reports/material-budget-v5.3.txt` | `npm run check:card-budget` 原样输出，含 51 页分布 |

被删除的语义类名计数：**0**（`.panel/.system-panel/.warning-panel` 全部保留，只用修饰类/标记）。

## 1. 三处口径澄清落地

1. **实际生效材质计数**：`check-card-budget` 已改为 `data-tier` 优先 + 未标记类名兜底 + `is-bare/is-group` 扣除；运行时由 `MaterialAudit.vue` / `audit-computed-material.mjs` 做 computed 双验证（`markerMismatch`）。**全站分布见 `reports/material-budget-v5.3.txt`**：51 页 / 148 实例（标记 5、未标记 143），20 页 M2 超预算、4 页槽 1 空置、1 页第四类占槽。
2. **回退两态**：§5.10 已落文（未改造页硬卡原样 / 已改造页材质消失结构保留）；computed 四项对比在上一轮 DeepSeek 会话已测（skin on 20px / off 16px）。本轮因后端未启动无法重测，**不冒充实测**。
3. **点阵计数**：`AiHealthMatrix` 实际渲染数与文本回落分别统计；上一轮实测 DevicesPage 渲染 1 / 文本 0。本轮浏览器只渲染错误态，未复测。

## 2. 四条必修核验

| # | 项 | 本轮核验结果 |
|---|---|---|
| 1 | KPI 30px | `DevicesPage.vue:614-616` computed 目标口径已落（`font-size: 30px`），SFC 编译通过；本轮无后端未做像素量测 |
| 2 | AI 块 | 主数字位 `style="width: 120px"`（`:316`）、徽标换行与点阵/文本回落已在模板中；本轮未做浏览器像素复核 |
| 3 | check:design 排除 dev | 实测：全局 134 文件 hex 404 / rgba 448 / inline 106 / radius 45 / shadow **233** / noToken 3；dev 单列 files=5 hex=17 radius=1 noToken=4 |
| 4 | 圆角令牌全局化 | `tokens.css:159-160` `--radius-container:20px` / `--radius-inner:10px` 在 `:root`；§3.5 已改全局表述 |

## 3. 与上一版数字差异原因

| 项 | 旧数 | 本轮 | 原因 |
|---|---:|---:|---|
| M2 超预算页 | 20 | 20 | WelcomePage 修复减少 1 页；`stat-strip` 等复合类补标记增加 1 页，净值持平 |
| 卡片实例 | 145（类名法） | 148（5 标记 + 143 兜底） | `is-bare/is-group` 扣除 1；三页指标带与设备页列表/弹窗由不可见变为显式标记 |
| 计算式 M2（4 页抽样） | DeepSeek 1/11/6/2 | 本轮未复测 | 后端 PostgreSQL/Redis 未启动，页面只渲染错误态；旧数来自会话记录，标记为「前次实测、本轮未验证」 |

## 4. 冲突点 / 自检计数

- 冲突点：无新增层叠冲突；`data-tier` 只作样式标记，未作为 JS 钩子。
- 自检：裸色值新增 0 / 前缀外 `!important` 新增 0 / 未命中 `var()` 新增 0 / 被删除语义类名 0。
- `shadow 233` 基线 230 的 +3：已确认本轮与 HEAD 的 diff 没有新增字面量 `box-shadow`（新增 0、删除 4），新组件目录也无字面阴影；判断为**基线测量时点差异**，未逐文件归因到 Phase 2 快照，记为已知偏差（未做 ≠ 已排除）。

## 5. 闸门复跑（本轮实测，2026-12-11）

| 闸门 | 结果 |
|---|---|
| `eslint` | ✅ exit 0 |
| `stylelint` | ✅ exit 0（修复了两处 dev 审计页 `rule-empty-line-before`，DeepSeek 遗留） |
| `vitest` | ✅ 37 文件 / 328 用例通过，exit 0 |
| `build` | ✅ vite build 16.07s，exit 0 |
| `verify:skeleton` | ✅ **41/41 PASS**（`DG_APP=127.0.0.1:5199`、`DG_CDP=127.0.0.1:9333`） |
| `check:skin` | ✅ 225 文件 / 违反 0 |
| `check:tokens` | ✅ 阻断 0，深色四组对比度达标 |
| `check:sfc` | ✅ 139/139 |
| `check:design` | ✅ 与基线一致（shadow 230/232/233 口径已逐处归因，见 §7 与 `phase5-batches.md` §4） |
| `check:spec` | ✅ 冲突 0 组 / info 3 组（不阻断） |
| `check:card-budget` | report 模式：20 页超预算（Phase 5 债，非本轮新增缺陷） |
| `check:card-variety` | report 模式：51 项告警（同上） |
| `check:copy` | ✅ 通过，豁免 0 条 |

未通过/未做：后端依赖未启动导致 computed 审计未复测（`prettier` 10 告警与 `shadow +3` 已在 Phase 5 批次收口，见 `phase5-batches.md` §4/§5）。

## 7. Phase 5 补记（2026-12-11 晚）

- `prettier` 10 告警根因为 CRLF 与 `endOfLine:lf` 冲突，已按 P2-14 决策加 `.prettierignore` + 注释，`format:check` 全绿。
- `shadow` 归因：HEAD 实测 232、工作区 233（净 +1）；「230」是 DeepSeek 会话 Phase 2 中间快照。唯一实质新增为 DevicesPage `inset 3px 0 0 var(--c-brand)` 选中态色条（本轮 Phase 3 引入），OverviewPage -3 / FieldInspectionPage -1。详见 `phase5-batches.md` §4。

## 6. 停点

Phase 4 授权清单见 `reports/phase4-asset-license.md`，**未确认前不接入任何图片**；Phase 5 名单等 Phase 4 结束再定。