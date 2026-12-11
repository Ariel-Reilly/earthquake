# 布局层收口：视口锁定 + 滚动分层（2026-12-11）

范围：只做布局层。未改卡型、未改材质、未铺新页、未接图片。已改造页只有 **DevicesPage / WarningsPage**。

## 一、computed 判据先修正，再谈布局

`audit-computed-six-pages.mjs` 的判据由旧三条件：

`背景非 transparent && 圆角非 0 && box-shadow 非 none`

改为用户指定的三选二口径（三条同时成立，每条内部是 OR）：

`(background-color alpha > 0.02 || background-image 非 none) && border-radius >= 8px && (backdrop-filter 非 none || border-top-color alpha > 0)`

**去掉 `box-shadow` 必要条件**的原因：本项目 M2 指标带（`.stat-strip`）是「填充 100% + 20px 圆角 + 1px 发丝边」，
没有阴影；旧判据把它漏计。新判据用「填充 / 圆角 / 描边或模糊」识别材质，与 §12.3 的设计意图一致。

### 判据变更前后数字对比（旧 computed=8 作废，不作基线）

| 页面 | 静态 | 自声明 | 旧 computed | 新 computed | 差异原因 |
|---|---:|---:|---:|---:|---|
| DevicesPage | 3 | 2 | 1 | **2** | `stats-grid.stat-strip`（bg alpha=1、radius=20px、border-top alpha=1、shadow=none）旧判据漏计，新判据计入 |
| WarningsPage | 3 | 2 | 2 | **2** | 无变化 |
| ConfirmationWorkbench | 1 | 1 | 1 | **1** | 无变化 |
| EmergencyPage | 2 | 2 | 2 | **2** | 无变化 |
| SystemMonitor | 1 | 1 | 1 | **1** | 无变化 |
| HazardsListPage | 2 | 2 | 1 | **1** | 静态仍多 1：隐藏的 load-error 分支带 `data-tier=m2`，运行时 `getClientRects().length=0`，不进 computed |
| **合计** | **12** | **10** | **8（作废）** | **9（新基线）** | 唯一正差来自 Devices 指标带 |

命令：`node scripts/audit-computed-six-pages.mjs`（fixture :8080 + dev :5199，脚本自拉 CDP Chrome）。
证据：`reports/computed-material-six.txt`、`reports/computed-material-six.json`（`criterionVersion: v2`）。

静态 12 / 自声明 10 / computed 9 **仍不一致**，但差异已归因，不是判据摇摆：
静态口径计入隐藏条件分支，自声明口径计入不可见标记；computed 只数当前视口内真实可见元素。
本轮不改闸门阈值，静态 12 只作上限估算，新基线取 **computed 9**。

## 二、布局层改动

### 1. 视口锁定（app shell）

- `MainLayout.vue`：`.main-layout` `height:100vh; height:100dvh` + `overflow:hidden`；
  `.main-layout-body` 补 `min-block-size:0`；`.main-layout-content` 由 `overflow:hidden auto` 改为 `overflow:hidden`
  （旧实现与 `.content-body` 形成双层滚动），并改 flex 列、`min-block-size:0`。
- `ContentArea.vue`：`.content-area` / `.content-body` 不再滚动，补 `min-block-size:0`；
  `.content-slot` 补 `flex:1` + `min-block-size:0`；页头/工具栏 `flex:0 0 auto`。
- `styles.css` 新增 `.dg-scroll`（`min-block-size:0` + `overflow-y:auto` + `scrollbar-width:thin` +
  `scrollbar-gutter:stable`）与 shell 链 `min-block-size:0`、`img/svg/canvas/.hero-chart` `min-width:0`。
- `tokens.css` 新增 `--scroll-width / --scroll-track / --scroll-thumb / --scroll-thumb-hover`，
  深色模式在 `styles.css` 反相覆盖；WebKit 伪元素同步走令牌，不再写死系统滚动条色。

### 2. 次级滚动

- 两页的 `.warning-panel` 都是本页**唯一** `.dg-scroll` 容器；`.panel-header.compact`（含状态 tab / 操作区）
  `position:sticky; top:0`，`.pagination-bar` `position:sticky; bottom:0`，均带不透明底色。
- 详情区在不动层，`overflow:hidden` 且本身不滚动；1440×900 实测内容完整、未裁切。
- 未出现第三层嵌套滚动；三层级契约写入规范 §13。

### 3. 连带修正

- Devices 新增弹窗、Warnings 关闭/解除弹窗均 `<Teleport to="body">`，不再挂在滚动容器内。
- `@media (width <= 900px)`（等价 `(max-width:900px)`，Stylelint context 记法）解除外壳与滚动容器锁定，
  恢复整页滚动；理由：触屏地址栏手势抢占 + 竖屏不动层吃掉大半屏（已写入 §13.2 与源码注释）。
- `AMBIENT-GLASS.md` v5.6 新增 §13「视口锁定与滚动分层」，原 §13「Phase 0 裁定记录」顺延为 §14，
  并标明历史变更记录中的 §13 仍指该节。

## 三、闸门

`npm run check:viewport-lock`（1440×900 / glass / fixture :8080）：

| 页面 | a 外层不滚 | b 唯一溢出容器 | c sticky 表头/筛选 | 实际溢出容器 |
|---|---|---|---|---|
| DevicesPage | PASS（900/900） | PASS（1 个） | PASS（panel-header compact） | `section.panel.warning-panel.dg-scroll` 1187>661 |
| WarningsPage | PASS（900/900） | PASS（1 个） | PASS（panel-header compact） | `section.panel.warning-panel.dg-scroll` 424>384 |

失败时输出选择器路径，证据 `reports/viewport-lock.json`。
故意失败验证：`--mode=report` 可只观察不阻断；当前 gate 模式 2/2 PASS。

其余全量门禁：ESLint ✅ / Stylelint ✅ / Prettier ✅ / Vitest 37 文件 328 例一次过 ✅ /
`vite build --outDir dist-layout` ✅ / `check:tier-markers`（markerMismatch=0、cellOrphan=0）✅ /
`check:card-budget` 138 实例（自声明）✅ / tokens / skin / sfc / design / spec / copy ✅ /
骨架门禁 41/41 ✅（证据 `reports/skeleton-gate-layout.txt`）。

> 测试 fixture 从 4 行扩到 12 行设备（仅 `scripts/dev/warning-fixture-server.mjs`）：
> 4 行在 1440×900 下不溢出，无法真实验证「实际溢出的 overflow-y:auto 容器」这一断言。
> 生产代码与数据未改。

## 四、截图

`docs/screenshots/2026-12-11-viewport-lock/`：`devices.glass-on.png` / `devices.glass-off.png` /
`warnings.glass-on.png` / `warnings.glass-off.png` / `index.json`。
两张 glass-on 人工核验：外层无可见滚动条；指标带、主角图形（Warnings）、列表卡内部细滚动条、
sticky 表头与分页条均正常；详情区无裁切。

## 五、停点

只改造了 2 页并跑通契约与闸门。**未**批量铺到其余页面、**未**接图片、**未**改闸门阈值。
等用户确认滚动体验后再决定批量节奏。
