# computed 实测 + WarningsPage 主角假设验证（2026-12-11）

> 本轮不做：不铺新页面、不改闸门、不接图片。只做两件事（拆分三块执行）：两处澄清、六页 computed 实测、WarningsPage 单页主角验证。
> 工程正本：`E:\Projects\DisasterGuard`。

## 0. 一句话结论

六页 computed 实测完成：静态 **12** / 自声明 **10** / computed **8**，三列**不一致**，静态口径高估 4、自声明高估 2；原因是隐藏条件元素与 Devices 指标带缺 `box-shadow`，不是闸门或页面回归。按用户规则保留诚实口径并给出修正基线，不谎称"computed 实测通过"。WarningsPage 单页主角图形已落地并通过前后对照：图形区 240px、无材质、指标数字降至 24px。

---

## 1. 两处澄清

### 1.1 band 探针口径

- **统一口径**：`band` 统计当前 DOM 中**所有可见的 `[data-tier="m2"]` 元素**，不是只数 `.stat-strip`。指标带、列表面板、详情面板只要带 `data-tier="m2"` 都会计入；弹窗因 `v-if=false` 不渲染，天然不计入。
- **DevicesPage 的 `band=2` 具体是**：
  1. `.stats-grid.stat-strip[data-tier="m2"]`（`DevicesPage.vue:206`，指标带）
  2. `.panel.warning-panel[data-tier="m2"]`（`DevicesPage.vue:226`，设备列表卡）
- 该口径已写进 `scripts/dev/shot-two-state.mjs` 探针注释；本报告与截图 `index.json` 同一口径。

### 1.2 dist 输出目录

- **唯一有效目录**：`frontend/dist`。`npm run build` / `npx vite build` 默认写这里，部署与归档只认这一份。
- `dist-closeout`、`dist-hero` 等带后缀目录只是沙箱阻止批量删除旧 `dist` 时的一次性核验产物，**不是第二个有效目录**，验证后已/应删除。
- 已写入根目录 `README.md`「快速启动 → 启动前端」段落，包含清理命令：
  `Remove-Item -LiteralPath "frontend/dist-<tag>" -Recurse -Force -Confirm:$false`。

---

## 2. computed 材质实测（关掉"未实测"）

### 2.1 命令

```bash
cd E:/Projects/DisasterGuard/frontend
node scripts/dev/warning-fixture-server.mjs                       # :8080
VITE_USE_BACKEND=true npx vite --host 127.0.0.1 --port 5199
node scripts/audit-computed-six-pages.mjs                         # 自拉 CDP :9333
```

脚本：`scripts/audit-computed-six-pages.mjs`；原始证据：`reports/computed-material-six.json` 与 `reports/computed-material-six.txt`。
判据（用户指定）：`background-color` 非 transparent **且** `border-radius` 非 0 **且** `box-shadow` 非 none，三者同时成立才计为材质实例；只统计 `getClientRects().length > 0` 的可见元素。皮肤固定 `data-skin="glass"`，不需要后端/数据库。

### 2.2 三列对照表

| 页面 | 静态计数 | 自声明标记 | computed 实测 | 差异 |
|---|---:|---:|---:|---|
| DevicesPage | 3 | 2 | 1 | 静态 +2、声明 +1 |
| WarningsPage | 3 | 2 | 2 | 静态 +1 |
| ConfirmationWorkbench | 1 | 1 | 1 | 一致 |
| EmergencyPage | 2 | 2 | 2 | 一致 |
| SystemMonitor | 1 | 1 | 1 | 一致 |
| HazardsListPage | 2 | 2 | 1 | 静态/声明各 +1 |
| **合计** | **12** | **10** | **8** | **静态高估 4，声明高估 2** |

### 2.3 偏差方向与原因

- **静态 > computed（+4）**：静态扫描把不可见的条件元素也计入。Devices 的 `.panel.loading-container`（`v-if="loading"`，审计时 loading=false）、Warnings 的 `.panel.warning-load-error`（`v-else-if="loadError"`，fixture 正常返回时不渲染）都是隐藏候选；HazardsList 的 `.panel.queue-panel` 在 `currentTab='pending'` 的互斥分支里，当前 tab 不渲染。
- **自声明 > computed（+2）**：Devices 指标带 `.stats-grid.stat-strip[data-tier="m2"]` 没有 `panel` 类，computed 为 `bg=rgb(255,255,255)`、`radius=20px`、**`shadow=none`**，未满足三者同时成立；HazardsList 第二条声明是隐藏的 `queue-panel`。
- 其余页声明与 computed 一致：`ConfirmationWorkbench` 的 `queue-panel`、`Emergency` 的指标带+列表、`SystemMonitor` 的 KPI 带均满足三条件；`is-group`/`is-cell` 元素正确扣除。

### 2.4 修正后的阈值与口径

- **闸门阈值未改**（本轮禁止改闸门）：每页 M2 ≤ 3 仍是静态闸门规则，六页 computed 实测最高 2，**验收通过**。
- **报告基线修正**：这 6 页的实测材质总数为 **8**（Devices 1 / Warnings 2 / Confirmation 1 / Emergency 2 / SystemMonitor 1 / Hazards 1），替代静态 12 与自声明 10 作为"实测"引用值。
- 静态 12 只保留为**上限债务估算**；未审计页面仍标"自声明，未实测"。本报告不再把 `data-tier` 单独当作实测依据。

---

## 3. WarningsPage 主角假设（只做一页）

- **位置**：指标带下方、列表卡上方，横向占满内容宽度，高 **240px**（落在 220–260px 区间）。
- **内容**：选 **(a) 24h 告警数量趋势**。数据来自 `warnings` 的 `updatedAt/time` 字段，按小时分 24 格，空档画 0，不补假数据；当前 fixture 为 4 起，标题写明"截至 10:00 · 共 4 起"。
- **图形规范**：折线 + 面积填充 **18%**（`--chart-area-from` 令牌）、无纵网格、无轴线、刻度文字用 `--chart-axis-label`；X 轴每 4 小时一个刻度，末端不补短间隔标签。
- **材质**：图形区无 `panel`、无 `data-tier`、无背景/圆角/阴影，直接画在页面底色上，未新增材质实例（computed 审计仍为 2）。
- **让位**：4 个指标数字保留，字号由 30px 降为 **24px** tabular-nums。
- **前后对照**（1440×900、同一 `data-skin="glass"`、同一 fixture 7 行）：
  - `docs/screenshots/2026-12-11-hero-warnings/warnings.before.glass-on.png`
  - `docs/screenshots/2026-12-11-hero-warnings/warnings.after.glass-on.png`
  - 并排页：`docs/screenshots/2026-12-11-hero-warnings/compare.html`

---

## 4. 回答上一轮三问（逐条是/否）

1. **第 4 个材质块是否为弹窗被重新计入？——是。** 它是 `modal-card data-tier="m2"`，`v-if=false` 时探针 `dialogHidden=true`，已在脚本恢复"弹窗排除页面预算"口径。
2. **是否为真实第 4 块、需要按槽位降级？——否。** 归因是弹窗而非可见块，恢复排除口径后 Devices 静态计数 4→3，未改布局。
3. **148→139 是否对不上、116 中值是否需降级为参考值？——否。** 五页差额 −1−2+0−3−3=−9、其他 0，差额为 0，基数吻合；116 保留为外推估算（仍非 computed 实测）。

---

## 5. 门禁与停点

ESLint / Stylelint / Prettier ✅；Vitest 37 文件 328 例 ✅；`check:tier-markers` / `check:card-budget` 与先前一致 ✅；生产构建 ✅（`--outDir dist-hero` 临时目录，验证后清理）。未改闸门、未铺新页、未接图片（图形为内联 SVG，不是图片资源）。按停点要求，不批量、不扩页，等待前后图确认后再定剩余页节奏。
