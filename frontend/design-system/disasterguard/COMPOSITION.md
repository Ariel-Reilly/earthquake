# COMPOSITION · 构图层 v1（去卡片化）

> **状态：v1 定稿（2026-12-10）。** 本文档只定义**信息载体的选择规则与三个非卡承载体**，
> 不定义页面结构、不新增业务逻辑。本轮先在两页试点（现场巡检 / AI 综合研判），全站铺开是后续轮次。
>
> 上游：`MASTER.md`（品牌三色 / 反模式）、`PREMIUM-TECH.md`（玻璃卡）、`AMBIENT-GLASS.md`（氛围玻璃，仅 /dashboard 开皮肤）。
> 本层与玻璃层互补：玻璃层决定“卡怎么做”，本层决定“什么时候不该用卡”。
>
> **规范指针（Phase 0）：** 卡型配额、材质预算、修饰类与图片/图形层规则以 `AMBIENT-GLASS.md` **v5**（§8–§11）为准；
> 与总纲 `VISUAL-REFACTOR-PLAN.md` 冲突时以总纲为准。本文档 v1 的“去卡片化”与 v5“卡是例外”同向，不冲突。

---

## 1. 为什么要有这一层

人类反馈的根因不是“卡不好看”，而是**所有信息都装进卡**：

- 全站卡片千篇一律 —— 卡片同时承担“容器 + 分组 + 强调”三种职责，层级被抹平；
- 右侧卡片没有设计感 —— 该用“数据块 + 大字 + 图标”表达的单指标，被塞进边框盒子里；
- 信息分布不均 —— 4 列栅格装 5 个 / 6 个元素必然出现 4+1、5+1，卡片尺寸让“孤儿”格外显眼。

**构图层只回答一件事：什么信息该用卡，什么信息不该用卡。**

---

## 2. 三条非卡承载体（必须复用，不逐页发明）

### 2.1 `.sect` 无边框分区

| 项 | 值 |
|---|---|
| 区块标题 | 14px / 600，`var(--c-ink-1)` |
| 下划线 | `border-bottom: 1px solid var(--c-border-2)`，标题下 8px |
| 内容间距 | `margin-top: var(--space-md)`（16px） |
| 背景 / 描边 / 阴影 | **无**（靠留白分组，不靠盒子） |

适用：把一屏拆成若干“标题 + 内容”的语义块；页面右栏的指标组、表单分组、底部当前任务摘要。

### 2.2 `.rows` 行列表

| 项 | 值 |
|---|---|
| 行高 | 56px（内容多可到 64px） |
| 左侧 glyph | 32px 圆角方块 / 图标，尺寸 20px stroke（lucide） |
| 主文 / 次文 | 14px `var(--c-ink-1)` / 12px `var(--c-text-3-ink)` |
| 右侧 | 数值 20px / 600 / `tabular-nums`，或操作按钮 |
| 分隔 | 行间 `1px solid var(--c-border-2)`，首行上边线、末行下边线可省 |
| 选中态 | **左侧 3px 语义色条**（`--c-brand` / 预警类色），不做整行变色 |

适用：任务 / 灾害点 / 告警 / 设备等“同类等结构”的列表；替代卡片网格，天然解决 4+1 分布问题。

### 2.3 `.strip` 横向指标条

沿用资源调度页已实现的样式：`4–6` 段等分、`min-height: 60px`、段间 `1px 竖分隔线`、
`padding: var(--sp-md) var(--sp-lg)`、容器 `background: var(--c-surface)` +
`border: 1px solid var(--c-border-2)` + `border-radius: var(--radius-md)`。
窄屏（≤768px）折 2 列并改“左 + 上”分隔线。

适用：一屏顶部 3–6 个计数指标（替代一排小卡）。

---

## 3. 图标语法 v1（2026-12 修订）

> 图标丑的根因不是图标库，而是**给图标套了装饰性气泡**：图标被 28px 圆形底 + 1px 描边 + 8% 半透明底
> 包住、padding 挤小、active 再叠一层彩色底。规则如下，全站统一。

1. **禁止装饰性图标容器**：不得使用「圆形/圆角底 + 1px 描边 + 半透明背景」三件套包图标。
   图标直接落在版面或极淡 tint 上（无描边、无渐变）。
   - 唯一例外：需要语义色底的数据锚点，可用 `border-radius: var(--radius-sm)` 的 6px **纯 tint**（无描边）。
2. **尺寸阶梯**（lucide，`stroke-width: 1.75` 统一）：
   - 侧栏菜单 18px；侧栏分组标题 16px；
   - 行内 / 按钮 / 表格 16px；区块标题 16px；
   - 数据卡 / 指标条 20px；大锚点（空态 / hero）24px。
3. **颜色**：默认 `--c-text-3-ink`（浅底）或 `--shell-text-2`（深色外壳）；激活/选中 `--c-brand` 或 `--shell-text`；
   **一个区块内只有一种图标颜色**，禁止每个图标一种彩色。
4. **激活态不用气泡表达**：侧栏激活 = 左侧 3px 指示条 + 文字 600 + 图标变亮；不再给图标加圆形底。
5. **对齐**：图标容器 `display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;`，
   不得用 padding 撑尺寸，不得用固定宽高 + 背景模拟“图标按钮”。

---

## 4. 五条硬规则

1. **一屏最多 1 个“重卡”**（M2 玻璃 / 深绿 HUD，或白底大卡）。其余信息必须用 `.sect` / `.rows` / `.strip`。
2. **卡片面积 ≤ 50%**：一屏内白卡 / 玻璃卡总面积不超过内容区 50%。
3. **每页 ≥ 1 个视觉锚点**：地图 / 影像缩略、`.contour-backdrop` 等高线纹理块、`MiniSpark` 迷你趋势、灾害类型 glyph 之一；
   **禁止整页纯文字卡片**。
4. **图标统一 20px stroke（lucide）+ 语义令牌色**；禁止 emoji 当图标、禁止一个图标一种彩色。
5. **趋势一律 mini chart**（`MiniSpark` 折线 / 迷你柱条），不用装饰性弧线、不用大面积面积图。

---

## 5. 视觉工具（本轮已实现）

### 5.1 `MiniSpark`（`src/components/ui/MiniSpark.vue`）

- `props.points: number[]`（趋势序列）；`:tone` 可选：`brand / warn / danger / muted`（映射到既有 `--c-*` 令牌）。
- 内联 SVG：88×28、`stroke: currentColor`、2px、圆头圆角；空数组渲染 1px 基线。
- 颜色由父级 `color`（令牌）决定，组件内**不写死色值**；无第三方依赖。

```vue
<MiniSpark :points="scoreSeries" tone="brand" />
```

### 5.2 `.contour-backdrop`（`src/styles/contour.css`）

- 一条等高线纹理背景类，内联 SVG data-URI（`background-size: cover`），不新增位图资源。
- 描边只用 `rgb(255 255 255 / ≤6%)` 与 `rgb(48 189 25 / ≤10%)`，给深色 HUD / 重卡做视觉锚点。
- 只做背景，不承载文字；卡片内容对比度由自身令牌保证。

```html
<section class="dap-heavy-card contour-backdrop">…</section>
```

---

## 6. 落地方式（试点约定）

- 非卡承载体在试点页用 **scoped CSS + 既有令牌**实现（`--c-*` / `--color-*` / `--radius-*` / `--space-*`），
  不新增全局组件类；等两次试点稳定后再考虑收敛为全局样式。
- **未开玻璃皮肤的页面禁止使用 `--mat-*` / `--amb-*`**（这些令牌只在 `html[data-skin='glass']` 下定义）。
- 不改数据 / 接口 / 交互逻辑；只换承载方式与信息密度。

---

## 7. 试点清单（本轮）

| 页面 | 改动 | 目标 |
|---|---|---|
| `views/hazard/FieldInspectionPage.vue` | 5 计数 → `.strip`；5 任务卡 → `.rows`；当前任务 → `.sect` | 消除 4+1 不均 |
| `views/ai/AiComprehensiveTab.vue`（AI 综合研判） | 右侧三因素卡 → `.sect` 数据块；综合评估块 → 唯一重卡 + 等高线 + `MiniSpark`；左侧灾害点清单 → `.rows` | 右栏去卡化、加视觉锚点 |

> 说明：任务原文写的是 `views/data/DamageAssessmentPage.vue`，但仓库中该路径不存在；「地理因素 / 气象因素 / 设备告警 + 综合风险评估 + 左侧灾害点清单」的实际实现位于 `components/ai/AiComprehensiveTab.vue`（由 `views/ai/AiInsightPage.vue` 承载），因此试点 B 落在该组件上。
