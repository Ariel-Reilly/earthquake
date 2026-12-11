# Phase 3 · DevicesPage 样板改版报告（代码层交付）

> 文件：仅 `src/views/device/DevicesPage.vue`（script / template / style 同文件内改动；未碰其它业务页、未改 tokens）。
> 验收对象是卡片体系；截图、关皮肤截图、`npm run build` 由 Lead 在可构建环境补。

## 1. 改动段落

| 段落 | 改动 |
|---|---|
| KPI 四联 | `.stats-grid` 内 4 个 `.stat-card` → **一条 `.stat-strip` 槽 3 材质带**：4 格 + 1px 竖分隔线 + 24px 内距；标签 12 / 数值 30 tabular / 单位 12；每格状态用 **色点 + 文字** 双编码 |
| 设备列表 | `.warning-list` 卡片列表 → **全页唯一材质卡（槽 2）** + `.device-rows`：三列固定栅格 `minmax(320px,1fr) / 88px / 96px`，行高 88；状态贴状态列左缘；选中态左 3px 条 |
| 列表图标 | 统一 fallback：网关类型用真实 `IconDisasterGateway`（图标就位行），其余用 **色点占位**（图标占位行）；图标始终与类型文字同现；定稿后只改 import/映射 |
| 列表状态 | 真实使用 `SignalBars`（信号三格） |
| 列表电量 | 真实使用 `BatteryRing`（`.battery-inline`，旁边文字 `%`） |
| AI 分 | 列表只显示数值；详情单一数字位用 `AiHealthMatrix`（宽 32px → 点阵 + 并排完整 `39.1/100` 文本）；全页仅 1 处 |
| 详情区 | `.panel.system-panel` 保留语义类 + 加 **`.is-group`** 去材质；区头 20/600 + 上留白 32；`.kv-grid` 键值双列（标签 12 / 值 14）、行高 40、无行框 |
| AI 研判块 | `.ai-health-card` 去卡材质（`.ai-health-sect`）：左侧 3px 色条、指标 2px 细轨（语义 class，无内联色）、理由圆点、alpha-8 标签；无圆角套圆角 |
| 旧重复 | 删除 `.task-summary`（progress-ring + task-bars）与 KPI 彩色气泡，避免同义重复/多锚点 |

## 2. 卡元素计数（静态扫描，`lib/card-scan.mjs`）

| 类别 | 数量 |
|---|---:|
| 材质卡实例（M2） | **3**（列表卡 + 详情 panel + 新增弹窗 modal-card） |
| 槽位 | 槽 2 列表 ✓ / 槽 3 指标带 ✓ / Hero=虚拟（列表型） |
| KPI 卡 | 0（4 格收进一条材质带） |
| 详情卡材质 | 0（`.is-group`） |
| 全页点阵 | **1**（详情 AI 分，主数字位宽 **120px** ≥32 → 实际渲染点阵；并排完整 `39.1/100` 文本，非仅 aria-label） |

## 3. 指标落位对照

| 指标 | 载体 | 位置 |
|---|---|---|
| 在线 / 离线 / AI 严重 / AI 关注 | 4 格指标带（槽 3） | 首屏顶部 |
| 设备名 / 类型 / 点位 / 最近上报 | 列表身份列（min 320） | 列表行左 |
| 信号 | `SignalBars` + 状态文字 | 状态列（88） |
| 电量 | `BatteryRing` + `%` 文本 | 身份列 meta |
| AI 健康分 | 数值（列表）/ `AiHealthMatrix` + 完整文本（详情，主数字位 120px） | 列表分值列（96 右对齐）/ 详情 AI 块 |
| 设备 KV | `.kv-grid` 双列 | 详情区 |

### 3.1 KPI 数值字号（渲染计算值，供浏览器复核）

- 声明：`.stat-value { font-size: 30px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums }`
- 浏览器 computed style 预期：`font-size: 30px`、`line-height: 30px`（1×30）、`font-weight: 600`、`font-variant-numeric: tabular-nums`；
  标签/单位均 `font-size: 12px`（`.stat-cell-head` / `.stat-value small`）。
- 布局：`.stat-strip` 4 列 `repeat(4,minmax(0,1fr))`、padding 24、分隔线 1px、`min-height:60px`；数值为各格唯一视觉锚点。

### 3.2 AI 研判块布局

- 徽标（`.ai-tag-alpha`）已移到**下一行**：`.ai-score-row` 改为 `flex-direction: column`；点阵在上、徽标在下。
- 主数字位宽 **120px** → `AiHealthMatrix` 实际走点阵分支（≥32px），并排显示完整文本，与「点阵实例数=1」一致。

## 4. 静态闸门结果（本会话）

| 闸门 | 结果 |
|---|---|
| `check:sfc` | ✅ 138/138 |
| `check:skin`（report） | ✅ 违反 0 |
| `verify-token-integrity`（report） | ✅ 通过（`--radius-container/--radius-inner` 已入 `tokens.css :root`；四组深色对比度 0 失败） |
| `check:card-budget`（report） | ✅ DevicesPage 已不在 M2 超预算清单（全站 19 页为既有债） |
| `check-card-variety`（report） | ✅ DevicesPage 无告警；全站 51 项告警为既有页面债 |
| `check:design` | 全局（排除 src/dev）：hex **404** / rgba **448** / inline **106** / radius **45** / shadow **233** / noToken **3**；dev 单列 files=4 hex=17 radius=1 noToken=3。shadow 233 比基线 230 多 3（非本次改动引入，待你审计工具复核） |
| `npm run build` | ⛔ 沙箱不可执行（esbuild spawn EPERM），**需 Lead 复跑** |
| 截图（列表含占位/就位、关皮肤） | ⛔ 无浏览器，**需 Lead 拍摄** |

## 5. 待 Lead 处理

1. `npm run build` + 三张截图（列表占位/就位同屏、关皮肤、必要时全页）。
2. 六闸门 `--mode=gate` 全站复跑（预算/多样性仍有既有页面债，非本页引入）。
3. `check:design` shadow 233 vs 基线 230 的 +3 差异由你审计工具确认（本轮未新增阴影声明）。
