# Phase 5 视觉层修正 + 三闭环收口报告（v5.4）

> 日期：2026-12-11　工程正本：`E:\Projects\DisasterGuard`
> 基线 tag：`v5.3-phase0-3-baseline`（Phase 0-3 遗留改动已独立提交 `e126430`）
> 口径：凡以 `data-tier` 为唯一依据的数字，均标注「自声明，未实测」。

---

## 0. 一句话结论

五个拍板/闭环要求全部落地：静态 markerMismatch 进 gate 且故意失败验证通过；6-8 页口径校准得出真实同时可见材质块约 **111–129**（非 148，也非几十），超预算页 **17→13**；Phase 5 五页补齐视觉四条；每页两态截图齐备；Phase 0-3 遗留已 tag 固化。全量门禁全绿（骨架 41/41）。

---

## 1. 破除自证式审计（§一）

### 1.1 静态规则
- **规则**：同一元素同时带 `data-tier="m2"` 与 `is-group`/`is-bare` → `markerMismatch`。
- **实现**：`scripts/lib/card-scan.mjs` 在元素级计算 `markerMismatch`，页面级输出 `markerMismatches[]`；`check-card-budget.mjs` 计入违规并单列统计；新增专项闸门 `scripts/check-tier-markers.mjs`。
- **npm 脚本**：`check:tier-markers` = `node scripts/check-tier-markers.mjs --mode=gate`。
- **Phase 5 后续每批必须为 0**：本轮 5 页改造后实测 `markerMismatch = 0`（`reports/tier-markers-gate.txt`）。

### 1.2 故意失败验证（证明闸门会拦）
```
临时插入 <section class="panel is-group" data-tier="m2"> → GATE_EXIT=1, markerMismatch=1
删除探针 → GATE_EXIT=0
```

### 1.3 规范声明（AMBIENT-GLASS.md §12.3, v5.4）
> **`data-tier` 只表示「设计意图」，不是材质实测值。** 任何以 `data-tier` 为唯一依据的统计，
> 报告里必须标注「自声明，未实测」，不得写成「实测材质数」。

配套表格规定三条：静态 markerMismatch 为 0 / 标记 ≠ 实测（实测只能由 computed 判定）/ 报告分栏陈列。

---

## 2. 口径校准（§二）

### 2.1 抽检设计
抽 **8 页**，覆盖 v-if 互斥密度三档。方法：`scripts/inspect-visible.mjs` 输出每个材质候选的行号、类名、最近分支标记，人工读模板判定「同一时刻实际可见」数。

### 2.2 三行以上对照表（8 页）

| 页面 | 档 | 脚本数 | 人工可见数 | 比值 | 高估原因 |
|---|---|---:|---:|---:|---|
| SettingsPage | 高 | 5 | 1 | 0.20 | 5 个 `settings-panel` 是 `activeTab` 互斥 tab |
| HazardsListPage | 高 | 2 | 1 | 0.50 | `all/ai-monitor` 与 `pending` 两组 tab 互斥 |
| WarningsPage | 中 | 3 | 2 | 0.67 | error 态与正常态互斥；正常态 stats-grid+warning-panel |
| FieldInspectionPage | 中 | 7 | 3 | 0.43 | 5 个 `activeTab` 各含 0-2 卡，与常驻 stat-strip 并存 |
| ConfirmationWorkbenchPage | 中 | 1 | 1 | 1.00 | queue-panel 常驻 |
| ResourceDispatchPage | 中 | 1 | 1 | 1.00 | stat-strip 常驻 |
| WorkbenchPage | 低 | 4 | 4 | 1.00 | ref-rail + 3 ref-panel 全部无条件渲染 |
| RoutePlanningPage | 低 | 3 | 3 | 1.00 | 3 个 panel 无条件渲染 |
| **合计** | | **26** | **16** | **0.615** | |

分档比值：高 **0.286**（2/7）、中 **0.583**（7/12）、低 **1.00**。

### 2.3 全站分档（脚本 `scripts/lib/tier-classify.mjs`）
按「强互斥判别变量（activeTab/currentTab/tab/phase/step…）」归类材质实例（Phase 5 后总数 139）：

| 档 | 页数 | 脚本材质实例 |
|---|---:|---:|
| 高 | 4 | 21 |
| 中 | 3 | 19 |
| 低 | 23 | 99 |

高/中档共 9 页，仅 40 个实例；**99/139 在单视图低档页**，这正是 SettingsPage 效应不外推的原因。

### 2.4 真实同时可见材质块估算（回灌 148）
用分档比值回灌：

| 界 | 计算 | 结果 |
|---|---|---:|
| 下界 | 21×0.20 + 19×0.43 + 99×1.00 | **111.4** |
| 中值 | 21×0.286 + 19×0.583 + 99×1.00 | **116.1** |
| 上界 | 21×0.50 + 19×1.00 + 99×1.00 | **128.5** |

> **估算区间 ≈ 111–129（中值 116），量级仍是「一百出头」，不是「几十」。**
> 原报的 148 属**自声明脚本数**，因未做 computed 实测，高估约 10–20%。

### 2.5 超预算页数重估
用逐页可见估算重算 `M2 > 3`：

- 脚本口径（自声明）：**17 页**
- 可见估算口径：**13 页**
- 因互斥折减退出超预算的 4 页：DamageAssessment(4→2)、SatelliteCompare(7→2)、FieldInspection(7→2)、SettingsPage(5→1)。

**Phase 5 名单调整依据**：这 4 页是 tab 型假超预算，本就不需要迁移；Phase 5 起步 5 页是按入口引用次数选的列表型页，与「超预算」排序不同维，**范围不调整**（用户 §六也要求不扩到 6 页以后）。剩余 13 页中仍有 DevicesPage(4→4)，属 Phase 3 遗留缺口，本轮不动，登记为后续债务。

---

## 3. Phase 5 视觉四条验收（§三）

**每个页面四条全满足才算完成**：

| 页 | ① 指标带 | ② 列表唯一材质卡 | ③ 详情无材质+32px | ④ markerMismatch=0 | 提交 |
|---|---|---|---|---|---|
| WarningsPage | stats-grid→`panel stat-strip`，4 格 1px 分隔，30px tabular-nums | warning-panel，行高 68px，状态列 64px / 分值列 52px | system-panel.is-group + 32px + 区头 | ✅ | `ae007f7` |
| EmergencyPage | stats-grid→连续带，StatCard 降级单元格，30px | warning-panel，行高 64px，状态列 72px | system-panel.is-group + 32px | ✅ | `2ae4167` |
| SystemMonitorPage | kpi-grid→`panel stat-strip`，4 格分隔，30px tabular-nums | —（监控页无列表卡） | —（无详情区） | ✅ | `2ae4167` |
| ConfirmationWorkbenchPage | —（无并列指标） | queue-panel 唯一材质，行高 92px，等级/分值列各 64px | detail-panel.is-group + 32px + 区头 | ✅ | `2ae4167` |
| HazardsListPage | —（无并列指标） | warning/queue-panel 唯一材质，行高 72/92px，AI 分值列 64px | system/detail-panel.is-group + 32px | ✅ | `2ae4167` |

> **指标带设计说明**：带本身是 `panel` + `data-tier="m2"`，在 glass 开态继承 M2 材质；带内格子是 `is-group`（去自身材质，glass 规则不生效）或普通单元格，仅用 1px 竖线分隔。这避免了先前「给格子加 `is-group` 却留裸块」的问题——闭皮肤时 `.stat-strip`/`.kpi-grid` 的局部 CSS 仍保证整带底色+边框+圆角，两态均为连续带。

---

## 4. 截图规范（§四）

目录：`docs/screenshots/2026-12-11-phase5-visual/`（每页两张，共 10 张 + index.json）

| 页 | glass-on | glass-off | 列表行 | 说明 |
|---|---|---|---|---|
| warnings | ✅ | ✅ | **7 行**（fixture 提供真实列表数据） | 唯一强制出行的页 |
| system-monitor | ✅ | ✅ | 4 KPI | mock fixture 补全 system/monitor 字段后才正常渲染 |
| confirmation-workbench | ✅ | ✅ | 空队列（fixture 未提供队列数据） | 布局完整，无错误态 |
| emergency | ✅ | ✅ | 空事件（fixture 未提供事件数据） | 指标带可见 |
| hazards | ✅ | ✅ | 空列表（fixture 未提供灾害点） | 布局完整 |

**WarningsPage fixture 机制**：`scripts/dev/warning-fixture-server.mjs` 在 8080 提供 `{code:0,data}` 信封的 `/api/warnings`（4 条种子）、`/api/ai/comprehensive-analysis/all`（4 条评分）、`/api/system/monitor` 等；Vite `/api` 代理到此端口，dev server 以 `VITE_USE_BACKEND=true` 启动。截图脚本：`scripts/dev/shot-two-state.mjs`，CDP 切 `data-skin`（on=设 glass，off=移除属性）。**未向页面接入任何图片**，fixture 只在截图进程中存在。

---

## 5. 仓库 hygiene（§五）

- **独立提交**：`e126430 chore(phase0-3): 归档 Phase 0-3 全部遗留改动（非本轮新增）`——100 个文件（皮肤/令牌/脚本/规范/报告/截图/源码），提交信息显式写明来源。
- **回退 tag**：`v5.3-phase0-3-baseline`（指向 `e126430`），一条 `git checkout` 即可回到改造前。
- **提交前工作区干净**，回退不再依赖未提交状态。

---

## 6. 全量门禁（实测）

| 闸门 | 结果 |
|---|---|
| eslint / stylelint / format:check | ✅ |
| vitest | ✅ 37 文件 / 328 例（一次时序抖动复跑通过） |
| build | ✅ 16.32s |
| 骨架门禁 | ✅ 41/41（mock 模式） |
| check:tier-markers（gate） | ✅ markerMismatch = 0 |
| check:skin / tokens / sfc / design / spec | ✅ |
| check:card-budget（report） | 139 实例（**自声明，未实测**），超预算 17 页（脚本口径） |

> 骨架门禁在 backend+fixture 模式下曾 33/35（HazardDetail 骨架断言依赖 mock 数据），切回 mock 模式 41/41；此为环境 artifact，非代码回归。

---

## 7. 未做 / 限制（不冒充实测）

- **computed 材质审计未复测**：本轮 Postgres/Redis 未启动；`data-tier` 统计全部标注「自声明，未实测」，真实材质数区间来自**人工抽检比值外推**，非浏览器 computed 实测。
- **未扩 Phase 5 到 6 页以后**；未接图片、未动图标、未改任何 verif 阈值（闸门只新增 `check:tier-markers`，既有阈值原样）。
- 截图 fixture 仅覆盖强制出行页的完整数据；其余 4 页列表为空是 fixture 未提供数据，**布局与两态本身已核验无破版**。
- DevicesPage(4→4) 仍超预算，属 Phase 3 遗留，本轮登记不动。
