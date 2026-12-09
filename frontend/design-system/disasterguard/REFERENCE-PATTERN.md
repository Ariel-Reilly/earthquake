# REFERENCE-PATTERN · 参考版式规范

> 来源：用户提供的 UI 参考视频截图（截图已随会话提供，未纳入仓库）。
> 适用版本：2026-12-05 起。配色与外壳沿用 12-02 的「雾绿 / 森林绿 / 亮绿」改版，
> 本规范只解决**版式与数据文字的呈现方式**。
>
> 落地样式：`frontend/src/styles/reference-patterns.css`（main.js 最后引入）。
> 首批试点：我的工作台（`views/system/WorkbenchPage.vue`）、预警详情（`views/warning/WarningDetailPage.vue`）。

---

## 1. 参考图拆解

参考界面是一个「人才匹配」工作区，去掉业务语义后，结构只有四层：

```
┌──────────────────────────────────────────────────────────────┐
│  深绿渐变外壳（现有顶栏/侧栏已覆盖，本规范不重复实现）        │
│  ┌────────────────────────┐  ┌─────────────────────────────┐ │
│  │ 左：身份栏             │  │ 上：深绿摘要条              │ │
│  │  头像 + 姓名 + 角色    │  │  关键指标 ×2   |   主 CTA   │ │
│  │  ─────────────         │  ├─────────────────────────────┤ │
│  │  小标签 + 值（成对）   │  │ 面板标题 + 等宽分段 Tab     │ │
│  │  胶囊标签组            │  │ 字段瓦片 ×4（图标/标签/数值）│ │
│  │  2×2 指标              │  │ 列表行（左标题 · 右数值）   │ │
│  └────────────────────────┘  └─────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

四个可复用的视觉决策：

1. **左栏承担身份与轻量计数，右栏承担决策与明细**。主任务永远在右栏，左栏不抢视线。
2. **深绿摘要条是页面重心**：只放 2 个关键指标 + 1 个主 CTA，横向一条，不再堆第三张卡。
3. **数据用「小标签 + 大数值」表达**，不用段落解释。标签 11–12px 雾绿灰，数值 20–30px 深墨绿、等宽数字。
4. **同一组数据只出现一次**：摘要条给“总数/主指标”，瓦片给“构成”，列表给“逐条”。

---

## 2. 版式骨架

### 2.1 两栏工作区

```html
<div class="ref-workspace">
  <header class="ref-pagehead">
    <h1 class="ref-pagehead__title">我的工作台</h1>
    <div class="ref-pagehead__tools">…刷新/操作…</div>
  </header>
  <aside class="ref-rail">…身份 / 计数 / 胶囊…</aside>
  <div class="ref-workspace__main">…摘要条 + 面板…</div>
</div>
```

- 页头 `grid-column: 1 / -1` 横跨两栏，20px 标题；本项目的顶栏不含页面名，这一行负责“我在哪”。
- 左栏宽 248–300px；≤1180px 收窄到 228–260px；≤900px 单列堆叠。
- 栅格间距 16px，页面外边距 24px（≤900px 用 16px，≤640px 用 8px）。

### 2.2 深绿摘要条

```html
<div class="ref-summary">
  <div class="ref-summary__stat">
    <span class="ref-summary__label">待我处理</span>
    <span class="ref-summary__value">12 <span class="ref-summary__unit">项</span></span>
  </div>
  <div class="ref-summary__divider"></div>
  <div class="ref-summary__stat">…第二个指标…</div>
  <div class="ref-summary__spacer"></div>
  <button class="ref-cta">进入预警中心 <ArrowRight :size="16" /></button>
</div>
```

- 深绿渐变 `forest → secondary-hover`，右上角一道 24% 亮绿径向光。
- 指标 2 个为限；第三个指标放字段瓦片，不塞进摘要条。
- 主 CTA 亮绿底 + `--color-on-bright` 深墨绿字，最小高度 44px；全条只允许一个实心 CTA。

### 2.3 面板与分段 Tab

```html
<!-- 筛选型分段控件（如工作台「今日 / 本周」）：不是 WAI-ARIA Tabs -->
<div class="ref-tabs" role="group" aria-label="统计范围">
  <button class="ref-tab" type="button" aria-pressed="true">今日</button>
  <button class="ref-tab" type="button" aria-pressed="false">本周</button>
</div>
```

- Tab 放在标题行下方、内容上方，等分铺满面板宽度；激活态白底 + 1px 雾绿边 + `--shadow-sm`。
- **语义分两种**：
  - 只是切换同一块数据的口径（今日/本周、全部/未读）→ `role="group"` + `aria-pressed`，Enter/Space 即可，不要滥用 `role="tab"`。
  - 真正切换页面区块（如预警详情 4 个 Tab）→ 完整 WAI-ARIA Tabs：`role="tablist"` / `role="tab"` / `aria-selected` / `aria-controls` + `role="tabpanel"`，并补左右方向键、Home/End 的 roving tabindex；缺任何一项就退回 `role="group"` + `aria-pressed`。
- 视觉上两者共用 `.ref-tabs` / `.ref-tab`，差别只在语义与键盘行为。
- **Tab 必须切换真实数据/真实内容**，不能做纯装饰的假页签。
- 面板标题只写 4–8 个字；标题旁不跟说明段落（文案门禁会阻断）。

### 2.4 字段瓦片

```html
<div class="ref-tiles">
  <div class="ref-tile">
    <div class="ref-tile__head">
      <span class="ref-tile__icon"><Clock :size="13" /></span>
      <span class="ref-tile__label">今日任务</span>
    </div>
    <div class="ref-tile__figure">
      <span class="ref-tile__value">8 <span class="ref-tile__unit">项</span></span>
      <span class="ref-tile__note">本周 23 项</span>
    </div>
  </div>
</div>
```

- 4 列；≤1180px 2 列；≤640px 1 列。
- 瓦片最小高 128px：标签贴顶，数值贴底，中间留白由 `margin-top: auto` 撑开。
- 需要区分重点时用 `.ref-tile--tint`（雾绿底）标 1 个，不要满屏着色。

### 2.5 列表行

```html
<div class="ref-rows">
  <button class="ref-row ref-row--link">
    <span class="ref-row__main">
      <span class="ref-row__title">待处理预警</span>
      <span class="ref-row__meta">最近更新 10:42</span>
    </span>
    <span class="ref-row__value">5</span>
    <ArrowRight class="ref-row__arrow" :size="16" />
  </button>
</div>
```

- 行间 1px 雾绿分隔线，首行无线；行高由 16px 上下内边距撑开。
- 数值靠右、等宽数字；可点击行必须 `cursor: pointer` + 键盘焦点环。
- 行内不再放按钮组；需要动作就整行可点，或另起操作面板。

---

## 3. 数据与文字规则

参考图真正值得抄的是**信息密度**，不是装饰：

| 规则 | 做法 | 反例 |
|---|---|---|
| 标签小、数值大 | 标签 11–12px 雾绿灰；数值 20–30px 深墨绿、600–700 字重、`tabular-nums` | 标签和数值同字号同字重 |
| 成对数据并排 | 2 列 `ref-rail-pair`；4 列 `ref-tiles` | 一个字段占一行、留大片空白 |
| 单位弱化 | 数值后跟 `ref-tile__unit` / `ref-summary__unit` | 数值里混单位并加粗 |
| 状态用胶囊 | `.ref-tag` / `.ref-tag--bright`，≤6 个字 | 状态写成长句 |
| 不解释自己 | 字段名 + 值即信息；空态给一句下一步动作 | 面板标题下写一段说明 |
| 一组数据只出现一次 | 摘要条总数 / 瓦片构成 / 列表明细 | 摘要条、瓦片、列表各报一遍总数 |
| 数字缺失显示 — | 未加载/无权限统一 `—`，配色不变 | 用 0 冒充真实结果 |

### 文案门禁（`npm run check:copy`）

- 禁止 `<h2>` 后紧跟静态说明 `<p>`（`section-desc` 阻断）。
- 禁止装饰性 eyebrow / kicker / overline（`eyebrow` 阻断）。
- 禁止只剩图标的空提示行（`empty-hint-row` 阻断）。
- 标签类静态文本（`ref-rail-label` / `ref-tag`）只记为建议，不阻断，但也别写长句。

### 可访问性

- 正文对比度 ≥ 4.5:1：主文字 `--color-foreground`，次级 `--color-muted-foreground`。
- 亮绿底只用 `--color-on-bright` 深墨绿字（5.9:1）；不要用白字（2.5:1）。
- 所有可交互元素保留 `:focus-visible` 焦点环（`--shadow-focus`）。
- 分段筛选用 `role="group"` + `aria-pressed`；只有实现完整 tab 键盘模型（方向键 + tabpanel）时才用 `role="tablist"`。
- 列表可点击行用 `<button>`，保留 `:focus-visible` 焦点环。
- 尊重 `prefers-reduced-motion`（样式层已统一关闭过渡）。

---

## 4. 令牌映射

| 用途 | 令牌 |
|---|---|
| 页面底 | `--color-background` / `--color-surface-1` |
| 面板 | `--color-card` + `--color-border` + `--shadow-card` |
| 分组底 / 表头 / 胶囊 | `--color-muted` / `--color-surface-2` |
| 深绿摘要条 | `--color-forest` → `--color-secondary-hover` |
| 主 CTA | `--color-bright` + `--color-on-bright` |
| 圆角 | `--radius-lg`（瓦片 16）、`--radius-xl`（面板 20）、`--radius-md`（控件 10） |
| 间距 | `--space-sm/md/lg`（8/16/24） |
| 字号 | `--text-xs`（11）标签、`--text-xl/2xl/3xl`（18/20/24）数值 |

> 语义色（红/橙/蓝）继续走 `--color-destructive-*` / `--color-warning-*` / `--color-info-*`，不要被品牌绿吞掉。

---

## 5. 迁移片段（从旧卡片到参考版式）

**Before**：三张并排 KPI 卡 + 两个独立面板，各带一段说明文字。

**After**：

```html
<div class="ref-workspace">
  <aside class="ref-rail">身份 + 2×2 计数 + 快捷胶囊</aside>
  <div class="ref-workspace__main">
    <div class="ref-summary">2 个关键指标 + 主 CTA</div>
    <section class="ref-panel">
      标题 + 分段 Tab
      <div class="ref-tiles">4 个字段瓦片</div>
    </section>
    <section class="ref-panel">列表行</section>
  </div>
</div>
```

旧样式（`.stat-card` / `.todo-card` / `.quick-card`）可以保留给未迁移页面；迁移页优先用 `ref-*`，不要再在 scoped 里复制一套圆角、阴影和间距。

---

## 6. 验收清单

- [ ] 1440 / 1024 / 640 三档无横向滚动，瓦片对齐
- [ ] 数据缺失显示 —，不出现写死示例数据
- [ ] Tab 切换真实内容/真实统计口径
- [ ] 主 CTA 深墨绿字 + 44px 高；键盘可聚焦
- [ ] 列表行 ≤6 字标签/状态，无说明段落
- [ ] `npm run check:copy` / `check:tokens` / `check:design` 通过
- [ ] `npm run lint:css` 通过
