# Phase 8 · 矮屏校准 + 闸门判据修正（2026-12-11）

> 范围：只改 Devices / Warnings 两页 + `check:viewport-lock`。未铺新页、未改卡型、未接图片、未改 verif 阈值。
> 全部数字来自 `npm run check:viewport-lock`（fixture + CDP，三视口）与 `scripts/dev/shot-stack-budget.mjs` 实测。

## 1. 固定栈高度预算（先算，再改）

**规则**：固定层（顶栏 + 标题行 + 指标带 + 主角图）总高 ≤ 视口高 − 240px；列表可视区任何视口 ≥ 240px。

**档位实现（一条 clamp，不写三套断点）**

```css
/* tokens.css */
--stack-gutter: 240px;
--hero-h: clamp(160px, 100dvh - 700px, 240px);
```

| 视口高 | `100dvh - 700px` | clamp 结果 | 目标档位 |
|---:|---:|---:|---:|
| 1080 | 380 → 上限 | **240** | 240 ✅ |
| 900 | 200 | **200** | 200 ✅ |
| 768 | 68 → 下限 | **160**，再被矮屏降级覆盖为 **48** | 160 / 48 ✅ |

**矮屏降级（容器查询，非视口宽度断点）**：`.page-shell` 声明 `container-type: size; container-name: page`；
`@container page (height < 700px)`（⇔ 视口高 < ~832px，覆盖 1366×768 一类）把 `.hero-chart` 压成 48px 趋势条：
保留折线，`display:none` 掉面积路径 `.hero-area` 与刻度 `.hero-tick`，标题收成左侧单行标签。

`.content-grid { min-block-size: var(--stack-gutter) }` 兜底列表下限。

**实测（glass）**

| 视口 | 页面 | 固定层 | 预算（vh−240） | 余量 | 列表可视 | 主角图 |
|---|---:|---:|---:|---:|---:|---:|
| 1920×1080 | Devices | 213 | 840 | −627 | 841 | — |
| 1920×1080 | Warnings | 490 | 840 | −350 | 564 | 240 |
| 1440×900 | Devices | 213 | 660 | −447 | 661 | — |
| 1440×900 | Warnings | 450 | 660 | −210 | 424 | 200 |
| 1366×768 | Devices | 213 | 528 | −315 | 529 | — |
| 1366×768 | Warnings | 290 | 528 | −238 | 452 | 48 |

固定层口径 = 列表卡上沿到视口顶的实测距离（顶栏 + 标题行 + 指标带 + 主角图），与闸门 d 断言同一把尺。

## 2. 详情区上限 8 行 + 「查看全部」覆盖层

- 两页都改为数据驱动字段表：`detailFields`（Warnings 含等级/点位/时间/状态/编号/隐患编号/AI 评分/关闭原因/
  关闭时间），`slice(0, DETAIL_ROW_CAP=8)` 内联，其余走 L4 覆盖层。
- **入口不占字段行高**：Warnings 放在区头（`全部字段`）；Devices 保留在 AI 卡下方（`查看全部（26 条）`）。
- 新增组件 `src/components/common/DetailOverlay.vue`：`Teleport to="body"` + `position:fixed` + `--z-modal`，
  不进页面滚动容器，因此不受「每页最多 1 个次级滚动容器」约束 —— §13 已把它写成**第四类「覆盖层」（L4）**。
- 矮屏压实（容器查询，全部是"改结构"而不是"裁切"）：
  - `@container system-panel (height < 560px)`：字段由卡片压成行（标签左/值右，1 行 30px），
    收起 `dispatch-hint`、描述 2 行截断、按钮/内边距收紧；
  - `@container system-panel (width <= 360px) and (height < 520px)`：内联字段再降到 5 行（1366×768 的详情列宽 353px 为单列）；
  - 收起/未内联的字段全部在覆盖层可达，**面板 `scrollHeight` 必须等于 `clientHeight`**（闸门 e）。

**长 fixture 验证**：`scripts/dev/warning-fixture-server.mjs` 给排序后默认选中的设备（GW-012）挂
`LONG_REASONING` 20 条 + 2 条建议。

| 指标 | 结果 |
|---|---|
| 入口文案 | `查看全部（26 条）` |
| 覆盖层行数 | 30（8 字段 + 22 条明细） |
| 打开前后固定层 | 213px → **213px**（未被撑开） |
| 详情面板 | `663 / 663`（scrollHeight = clientHeight，无裁切） |
| 覆盖层自身 | `panelScroll 1757`（覆盖层内部滚动，属 L4） |

## 3. 闸门判据修正

`scripts/check-viewport-lock.mjs` 重写判据：

| 断言 | 旧 | 新 |
|---|---|---|
| a | 外壳不滚 | 同左 |
| b | 恰好 1 个**实际溢出**的 `overflow-y:auto` | **恰好 1 个 `[data-scroll="main"]`**；标记外不得有溢出容器；未溢出时 PASS 并提示「当前数据未触发溢出」 |
| c | 该容器内有 sticky 表头/筛选条 | 同左 |
| d | — | 固定层 ≤ 视口高 − 240px，且列表可视 ≥ 240px；输出实测值与差值 |
| e | — | 详情区不裁切：`scrollHeight ≤ clientHeight` |
| 视口 | 仅 1440×900 | **1920×1080 / 1440×900 / 1366×768** |

两页列表容器已加 `data-scroll="main"`。结果：**6/6 PASS**（2 页 × 3 视口），证据 `reports/viewport-lock.json`。
`check-card-budget` 阈值与口径本轮未动（全站 138 实例，自声明口径不变）。

## 4. 交付截图

`docs/screenshots/2026-12-11-stack-budget/`（左侧 6px 竖条 = 固定层/列表可视分区，虚线 = 列表卡上沿，
侧栏下部两个 chip = 实测数值）：

| 文件 | 视口 | 固定层 | 列表可视 |
|---|---:|---:|---:|
| `devices.1440x900.png` | 1440×900 | 213 | 661 |
| `warnings.1440x900.png` | 1440×900 | 450 | 424 |
| `devices.1366x768.png` | 1366×768 | 213 | 529 |
| `warnings.1366x768.png` | 1366×768 | 290 | 452 |
| `devices.overlay.1440x900.png` | 1440×900 | 213（开覆盖层后不变） | — |

截图由 `node scripts/dev/shot-stack-budget.mjs` 生成（fixture :8080 + dev :5199）。

## 5. 改动清单

| 文件 | 改动 |
|---|---|
| `design-system/disasterguard/tokens.css` | 新增 `--stack-gutter` / `--hero-h`（clamp 档位） |
| `design-system/disasterguard/AMBIENT-GLASS.md` | §13 升 v5.7：13.1 扩为 L1–L4、13.3 新判据、新增 13.4 预算 / 13.5 详情上限 |
| `src/views/warning/WarningsPage.vue` | `container-type:size`（page + system-panel）、hero 用 `--hero-h`、矮屏降级、字段表 + 区头入口、`data-scroll="main"` |
| `src/views/device/DevicesPage.vue` | 字段表 + 8 行预算 + `查看全部` 入口、矮屏压实、`data-scroll="main"`、`container-type:size` |
| `src/components/common/DetailOverlay.vue` | 新增 L4 覆盖层组件 |
| `scripts/check-viewport-lock.mjs` | 判据重写（b 改标记、新增 d/e、三视口） |
| `scripts/dev/shot-stack-budget.mjs` | 新增：标注固定层/列表可视的取证截图 + 覆盖层长数据验证 |
| `scripts/dev/warning-fixture-server.mjs` | 新增 20 条长数据（挂默认选中设备） |

## 6. 门禁

ESLint ✅ · Stylelint ✅ · Prettier ✅ · Vitest **37 文件 328 例** ✅ · build ✅ ·
`check:viewport-lock` **6/6** ✅ · `check:tier-markers` ✅ · tokens / skin / sfc / spec / copy ✅ ·
骨架门禁 **41/41** ✅ · `check:card-budget` 口径不变（report 模式，21 项既有违规属未迁移页）。

## 7. 未做 / 已知边界

- 未铺到第 3 页起，未接图片，未改卡型与材质，未改 `verify:skeleton` / `check:card-budget` 阈值。
- 1366×768 详情列（353px 宽）为单列，矮屏时内联字段收到 5 行，其余只在覆盖层 —— 这是高度分配的结果，
  不是裁切；`e` 断言保证面板不裁切。
- 覆盖层内可滚动，属 L4 明确豁免；1080p 下 Warnings 详情列不做压实（面板 566 ≥ 560 阈值）。
- computed 材质实测基线（6 页 9 实例）本轮未重跑，仍以上一轮 `reports/computed-material-six.txt` 为准。
