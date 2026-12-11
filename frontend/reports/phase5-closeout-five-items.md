# Phase 5 五个收口项交付报告（2026-12-11）

> 工程正本：`E:\Projects\DisasterGuard`；基线：`e126430` + tag `v5.3-phase0-3-baseline`。
> 凡以 `data-tier` 为唯一依据的数字均为**自声明，未实测**；本轮（五收口）未复测 computed。
> **2026-12-11 续记**：6 页已完成 computed 实测，三列不一致，详见 `phase6-computed-hero.md`；本报告的历史数字仍按当时的诚实口径保留。

## 0. 一句话结论

五项全部完成，不扩页面：DevicesPage 第 4 块确认为**弹窗被重新计入**，已恢复"弹窗排除页面预算"口径（4→3，无需改布局）；`is-cell` 成为带内格语义并进 gate（故意失败验证 exit=1）；测试契约类 `kpi-card` 保留并登记语义化债务；160ms 断言改为 200ms 并写明依据；148→139 对账差额为 **0**，本轮新口径另使 139→138。

---

## 1. DevicesPage（最高优先级）

- **归因**：第 4 块是 `src/views/device/DevicesPage.vue:367` 的 `<div class="modal-card" data-tier="m2">`，即"新增设备"弹窗。它只在 `newDialog=true` 时渲染；Phase 3 给它挂 `data-tier="m2"` 后被静态扫描重新计入，才出现 4→4。**不是可见的第 4 个材质块**，因此不改布局/降级。
- **口径恢复**：`scripts/lib/card-scan.mjs` 文件头写明"预算对象 = 同一时刻可见的页面材质块；modal/dialog/drawer 默认不可见，不计入页面 M2 预算，弹窗打开时单独评估"；新增 `OVERLAY_CLASS_RE`，弹窗元素保留在结构指纹口径 `cards` 中，但不进入 `materialElements`/M2 预算。`check-card-budget` 输出"弹窗排除（不计入页面预算）1 个 overlay 元素"。
- **结果**：DevicesPage M2 = **3**（指标带 + 列表卡；详情区 `is-group` 去材质）；全站超预算页 17→16。
- **截图（重截）**：`docs/screenshots/2026-12-11-phase5-closeout/devices.glass-on.png` 与 `devices.glass-off.png`。`index.json` 探针：`band=2`、`rows=8`（4 条设备行 + 4 个统计格）、`dialogHidden=true`、`err=false`、`login=false`，两态均无第 4 块。
- **参考实现指向**：`AMBIENT-GLASS.md` §12.3 新增"参考实现"行，明确指向修正后的 DevicesPage 和上述截图目录；§12.2 的弹窗标记说明同步注明"标记保留供弹窗自身材质审计，但不计入页面预算"。

## 2. 语义拆分：`.is-cell`

- **新增语义**：`src/styles.css` 定义 `.is-cell` / `div.kpi-card.is-cell` 等：两态无材质、无圆角、无阴影；相邻格 `div.is-cell + div.is-cell` 用 1px 左分隔线分区。高权重选择器用于覆盖 `styles.css` 中 `kpi-card` 的历史 `!important` 材质规则。
- **替换范围**：仅带内格 `SystemMonitorPage.vue` 的 4 个 `kpi-cell`（现第 175/183/193/203 行，注释分别在 174/182/192/202 行）由 `is-group` 改为 `is-cell`；其余独立详情/辅助面板的 `is-group` 保持原义。`src/styles/ambient-glass.css` 注释说明 `.is-cell` 不加入 `border: 0` 重置组。
- **规范**：`AMBIENT-GLASS.md` §9.1 新增 `.is-cell` 行与三者边界表——`.is-cell`（带内，父级 `.panel`/`data-tier=m2`，如 SystemMonitor KPI 格）／`.is-group`（独立无材质组，如 DevicesPage 详情区）／`.is-bare`（原位去材质，如 `panel is-bare` 信息条）；§9.2 硬约束 3 注明 `.is-cell` 两态无材质的例外；§9.3 补代码形态。
- **闸门**：`scripts/lib/card-scan.mjs` 新增祖先链解析与 `cellOrphans[]`；`check-tier-markers.mjs` 报 `cellOrphan` 并计入 gate exit。**故意失败验证**：向 DevicesPage 插入裸 `<div class="is-cell">` → `cellOrphan=1`、exit=1；移除后 `cellOrphan=0`、exit=0。原始输出见 `reports/tier-markers-gate-closeout.txt`。

## 3. 测试契约

- `SystemMonitorPage.vue` 脚本头（第 6–8 行）与模板首格注释均写明：`kpi-card` 为**测试契约类，勿改名；改名前须同步更新 __tests__ 选择器**。4 个 `kpi-card` 全部保留。
- **长期债务（本轮不做）**：`DEBT-SEMANTIC-KPI-SELECTOR`——测试应断言语义 `[data-kpi]` 而非具体类名；新增属性前需先补测试并迁移选择器。已写入源码注释与本段。

## 4. flaky 测试

- 定位：`src/__tests__/uiTiming.spec.js` 原第 20 行 `expect(elapsed).toBeLessThan(160)`（"慢请求只补齐剩余时间"用例）。
- 修改：现第 20–22 行改为 `toBeLessThan(200)`，并在测试内注释依据：`SKELETON_MIN_MS=120`、预支 50ms、理论剩余 70ms；原上界在 CI 调度抖动下曾实测 166ms，160ms 过紧；200ms 仍低于"退化成固定等 280ms"的回归上界。**不是以重跑通过结案**，是全量测试中一次通过（37 文件 / 328 例）。

## 5. 148 → 139 对账表

基线来源：`reports/material-budget-v5.3.txt`（51 页 / 148 = 标记 5 + 兜底 143）与 `reports/material-budget-phase5.txt`、`material-budget-phase5-visual.txt`（51 页 / 139）。

| 项 | 前 | 后 | 差额 | 证据 |
|---|---:|---:|---:|---|
| WarningsPage | 4 | 3 | −1 | `phase5-batches.md` 批 1 |
| ConfirmationWorkbenchPage | 3 | 1 | −2 | 批 2 |
| EmergencyPage | 2 | 2 | 0 | 批 3 |
| SystemMonitorPage | 4 | 1 | −3 | 批 4 |
| HazardsListPage | 5 | 2 | −3 | 批 5 |
| **Phase 5 五页小计** | **18** | **9** | **−9** | — |
| 其他调整（Phase 5 期间） | — | — | **0** | 无其他页改动的标记/去材质提交 |
| **合计** | **148** | **139** | **−9** | **对账差额 0，基数吻合** |

**本轮新增口径（不计入上述历史对账）**：弹窗排除后 DevicesPage 4→3，全站 139→**138**（自声明），超预算页 17→16。证据：`reports/material-budget-closeout.txt`。

**"116 中值"处置**：对账吻合，基数来源明确，因此不降级为"参考值"；但其性质仍是**人工抽检比值外推的估算中值**，不是 computed 实测，报告口径继续写"111–129（中值 116），自声明基数 + 外推估算"。

## 6. 全量门禁（实测）

| 闸门 | 结果 | 证据 |
|---|---|---|
| eslint / stylelint / format:check | ✅ | 命令输出全绿 |
| vitest | ✅ 37 文件 / 328 例，一次通过 | 本轮输出 |
| check:tier-markers（gate） | ✅ markerMismatch=0 / cellOrphan=0；探针 exit=1 | `reports/tier-markers-gate-closeout.txt` |
| check:card-budget（report） | 138 实例（自声明，未实测），超预算 16 页，弹窗排除 1 | `reports/material-budget-closeout.txt` |
| check:tokens / check:skin / check:sfc / check:design / check:spec / check:copy | ✅（design/spec 硬冲突 0） | `reports/gates-closeout.txt` |
| build | ✅ 11.37s | `reports/build-closeout.txt` |
| 骨架门禁 | ✅ 41/41 | `reports/skeleton-gate-closeout.txt` |

> 构建说明：默认 `vite build` 清理旧 `dist` 时触发沙箱的批量删除保护（环境 artifact，非代码回归）；改用全新输出目录 `npx vite build --outDir dist-closeout` 后一次通过。未改任何构建配置或 verif 阈值。

## 7. 未做 / 边界

- 未接图片、未动图标、未扩 Phase 5 到 6 页以后、未改闸门阈值。
- computed 材质审计未复测（Postgres/Redis 未启动）：所有 `data-tier` 数字仍为自声明；其他页 fixture 空列表仅影响截图数据量，不影响本轮两处结构核验。
- 新增长期债务 `DEBT-SEMANTIC-KPI-SELECTOR`，本轮不做语义选择器迁移。
