# PREMIUM-TECH · 高级 / 科技感视觉规范

> 适用版本：2026-12-06 起。配套文件：
> `src/styles/premium-tech.css`（主题层）、`tokens.css`（深色令牌块）、`useTheme.js`（主题状态）、
> `TopToolbar.vue`（主题切换）、`REFERENCE-PATTERN.md`（版式层）。
>
> 目标：在「雾绿 / 森林绿 / 亮绿」品牌三色与参考版式之上，解决用户提出的
> **“UI 不够高级、不够科技”**，同时不牺牲 B 端可读性与可访问性。

---

## 1. 两套主题

| | 浅色主题（默认） | 深色指挥模式 |
|---|---|---|
| 定位 | 白天办公、长时间阅读、报表 | 夜间值守、指挥大屏、投屏演示 |
| 页面底 | `#F4F9F5` 浅雾绿 + 极淡网格 + 柔光 | 近黑墨绿 `#07130D` + 绿色网格 + 径向辉光 |
| 面板 | 白色玻璃 72% + 白色发丝边 + 分层阴影 | 深森林绿玻璃 78% + 绿色发丝边 + 绿色辉光 |
| 外壳 | 森林绿渐变顶栏/侧栏 | 更深森林绿 + 亮绿下划线 |
| 数字 | 深墨绿、等宽 | 近白、等宽、极淡绿辉光 |
| 强调 | 亮绿 CTA + 深墨绿字 | 亮绿 CTA + 深墨绿字 |

主题由 `useTheme` 统一写入 `html.theme-dark` / `html[data-theme="dark"]`，
并持久化到 `localStorage.disasterguard_theme`；顶栏右侧月/日图标一键切换。
**不要在页面里直接写 `document.documentElement.dataset.theme`**，统一走 `useTheme().setTheme()`。

---

## 2. 主题令牌

### 2.1 深色基础令牌（tokens.css 深色块）

| 令牌 | 深色值 | 用途 |
|---|---|---|
| `--color-background` | `#101A14` | 页面底 |
| `--color-foreground` | `#E7F1E9` | 主文字 |
| `--color-card` | `#1A2A20` | 卡片 |
| `--color-muted` | `#22352A` | 分组底/胶囊 |
| `--color-muted-foreground` | `#A8BEAF` | 次级文字 |
| `--color-tertiary` | `#A8BEAF` | 三级文字（深色下不再用低对比灰） |
| `--color-border` | `#2E4436` | 边框 |
| `--color-bright` | `#4FD42F` | 深色下的亮绿强调 |
| `--sys-blue / --sys-indigo / --sys-teal / --sys-amber` | 提亮版本 | 语义色，深底可读 |

### 2.2 科技层别名（premium-tech.css）

| 别名 | 浅色 | 深色 |
|---|---|---|
| `--tech-panel` | 白 72% | 深森林绿 78% |
| `--tech-border` | 白 90% | 绿 16% |
| `--tech-hairline` | 墨绿 10% | 绿 12% |
| `--tech-glow` | 亮绿 20% | 亮绿 30% |
| `--tech-shadow` | 白色内高光 + 深绿分层阴影 | 黑色内阴影 + 绿色外辉光 |
| `--tech-topbar` | 亮绿→森林绿渐变 | 深绿→近黑渐变 |
| `--tech-sidebar` | `#1B412D → #0D281B` | `#0F2E1E → #07170F` |

**原则**：页面只消费令牌；新增“玻璃/辉光”需求优先复用 `--tech-*`，不要写死色值。

---

## 3. 组件语言

1. **玻璃面板**：`.panel` / `.ref-panel` / `.ref-rail` / `stat-card` 等统一
   `background: var(--tech-panel)` + `1px var(--tech-border)` + `--tech-shadow` + `backdrop-filter`。
2. **深绿摘要条**：`.ref-summary` 深绿渐变 + 亮绿径向光 + 四角 HUD 短角标 + 9s 扫描光（`prefers-reduced-motion` 关闭）。
3. **字段瓦片**：`.ref-tile` 玻璃底、发丝边；只允许 1 个 `.ref-tile--tint` 用品牌绿读数。
4. **等宽数字**：`.ref-tile__value` / `.ref-summary__value` / `.ref-row__value` / `.stat-num` 等使用 `--font-mono` + `tabular-nums`。
5. **外壳**：顶栏渐变 + 底部亮绿渐变发丝线；侧栏深绿渐变；深色下激活项用暗玻璃 + 亮绿指示条，不再用整块高饱和绿。
6. **表格**：表头雾绿/深色暗玻璃、行高 42–48、行 hover 绿色 5–6%、数字等宽。
7. **空/错态**：`.empty-state` / `.ref-empty` / `.ref-alert` 字号与留白统一；错误用语义红，不写死浅底。
8. **主题切换**：顶栏 `.theme-toggle`，`aria-pressed` 表示当前是否深色，`title/aria-label` 说明“切换到…”。

---

## 4. 可访问性红线

- **禁止把 `--c-scrim` 当文字色**：它是遮罩色（深色下近黑），文字用 `--c-ink-1`（= foreground）。
  历史审计发现 64 处 / 14 文件因此深色下 1.02:1，已全部修复；新代码不得再引入。
- **禁止把 `--c-forest` 当文字色**：深色下 `#12261A` 在深面板上 1.02:1；标题/按钮文字用 `--c-ink-1`。
- 正文对比度 ≥ 4.5:1；亮绿底必须配 `--color-on-bright` 深墨绿字（白字仅 2.5:1）。
- 所有可交互元素保留可见焦点（`--shadow-focus` 或 2px 亮绿 outline）。
- 尊重 `prefers-reduced-motion`：扫描光、悬停位移等动效可关闭。
- 深色下不要用纯白卡片/纯黑文字；统一走令牌，避免“白块”穿帮。

---

## 5. 新增页面 / 迁移检查

- [ ] 页面文字色全部来自 `--color-*` / `--c-ink-*`，没有 `--c-scrim` / `--c-forest` 当字色
- [ ] 浅色 + 深色各截一张 1440x1000；深色下标题、正文、表格、图表标签可读
- [ ] 触摸目标 ≥ 44×44（移动端），焦点可见
- [ ] 数据数字等宽，单位弱化
- [ ] 不写死业务数据；缺失显示 “—”
- [ ] 页面有唯一 h1（全局页头或页面自有 h1，二选一）
- [ ] 跑 `check:copy / check:tokens / check:sfc / lint / lint:css` 与 `format:check`

---

## 6. 已知取舍

- 玻璃 `backdrop-filter` 在 ≤900px 关闭，优先保证移动端性能。
- 深色下 KPI/图表等业务语义色保留色相，仅提亮；不要为了统一而全部染绿。
- 既有部分页面仍有历史硬编码色（见 `docs/audit/frontend` 与 `.tmp-audit/AUDIT.md`），
  迁移时优先替换为令牌；新增页面不得再写死。
