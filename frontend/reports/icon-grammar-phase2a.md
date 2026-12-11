# Phase 2-A 图形层修正报告（图标分组锚定 / 点阵回落 / 盲测 / 分桶 / 迁移 / 基线）

## 1. 图标分组锚定（20px 网格）

### 1.1 现象组（无框，统一地平线 y=17）

地平线路径固定为 `M2 17 H18`（起点 `(2,17)`、终点 `(18,17)`，1.5px 线宽、圆头端点），六个图标共用。

| 图标 | 组 | 地平线（路径） | 起点 y | 终点 y | 符号部分起点/终点 y |
|---|---|---:|---:|---|
| `IconDisasterLandslide`（滑坡） | 现象组 | `M2 17 H18` | 17 | 17 | `M6 17` → `L15 6`（起 17 / 终 6） |
| `IconDisasterCollapse`（崩塌） | 现象组 | `M2 17 H18` | 17 | 17 | `M5 17` → `V17`（起 17 / 终 17）；第二块 `M11 17` → `V17` |
| `IconDisasterCrack`（裂缝） | 现象组 | `M2 17 H18` | 17 | 17 | `M10 17` → `L10 3`（起 17 / 终 3） |
| `IconDisasterWaterLevel`（水位） | 现象组 | `M2 17 H18` | 17 | 17 | 波浪 `M2 14` → `t4 0`（y=14，非地平线）；刻度 `M5 9 v4` / `M10 8 v5` |
| `IconDisasterRainfall`（雨量） | 现象组 | `M2 17 H18` | 17 | 17 | 云 `M5 9` → `a2.5 2.5…`；雨滴 `M6 17` / `M10 17` / `M14 17` 均落在地平线 y=17 |
| `IconDisasterTilt`（倾角） | 现象组 | `M2 17 H18` | 17 | 17 | 斜面 `M4 17` → `L12 7`（起 17 / 终 7）；角度弧 `M7 17` |

> **结论：** 六个现象组图标的地平线全部为 **y=17**（同一路径、同一线宽、同一端点处理）；符号描边统一 `stroke-width=1.5`、`linecap/linejoin=round`。不再存在"多数图标各自基线不同"。

### 1.2 设备组（有框，统一设备框）

设备框路径固定：
`M4 2 H16 A2 2 0 0 1 18 4 V16 A2 2 0 0 1 16 18 H4 A2 2 0 0 1 2 16 V4 A2 2 0 0 1 4 2 Z`

| 图标 | 组 | 设备框 | 外接框 | 圆角 | 内缩 | 符号 |
|---|---|---|---|---:|---:|---|
| `IconDisasterGnss`（GNSS） | 设备组 | 同一条 `DEVICE_FRAME` | x=2..18 / y=2..18（16×16） | r=2 | 2px | 框内信号波 + 天线 |
| `IconDisasterCamera`（摄像头） | 设备组 | 同上 | 同上 | r=2 | 2px | 框内机身 + 镜头 |
| `IconDisasterSiren`（声光报警） | 设备组 | 同上 | 同上 | r=2 | 2px | 框内喇叭 + 声波 |
| `IconDisasterGateway`（网关） | 设备组 | 同上 | 同上 | r=2 | 2px | 框内设备盒 + 天线 |
| `IconDisasterPower`（供电） | 设备组 | 同上 | 同上 | r=2 | 2px | 框内电池 + 闪电 |
| `IconDisasterComm`（通信） | 设备组 | 同上 | 同上 | r=2 | 2px | 框内信号塔 + 波 |

> **结论：** 六个设备组图标共用同一条设备框路径（外接框、圆角、内缩量完全一致）；跨组用「有框 / 无框」区分。

## 2. AI 健康点阵：尺寸自动分支（不暴露 mode/fallback prop）

组件：`src/components/ui/AiHealthMatrix.vue`。内部用 **ResizeObserver** 读取自身渲染宽度（选型原因：与外部布局解耦，不需要调用方传尺寸；阈值取 §10 尺寸阶梯 24px）：

| 渲染宽度 | 分支 | 实现 | aria-label |
|---:|---|---|---|
| **20px（<24px）** | `tabular-nums` 文本 | 渲染 `<span class="ai-health-matrix__text">`，内容为 `39.1/100` 等原值；`font-variant-numeric: tabular-nums` | `AI 健康分 {文本}` |
| **24px（=24px）** | 5×7 点阵（**两位整数分 0–99**） | SVG 点阵；为避免 8 字符全画进 24px 导致点距 <0.3px「看似空白」，点阵只画整数分（`39`）；r=0.36、节距 1、按宽度等比缩放 | `AI 健康分 39.1/100`（完整值在 aria-label） |
| **32px（≥24px）** | 5×7 点阵（两位整数分 0–99） | 同上；32px 下点阵高约 20px、点半径约 1px，肉眼可见 | `AI 健康分 39.1/100` |
| 无数据 | 随尺寸分支 | 点阵分支渲染 0.15 占位点阵；文本分支渲染 `--`；均不空白、不破图 | 同一 label（含 `--`） |

> **32px 空白修复（验收问题）：** 初版把 `39.1/100` 的 8 个字符全部塞进 32px 宽点阵，每个圆点实际半径 <0.3px、点阵高度仅 4.8px，肉眼视为空白。
> 现改为 **点阵只显示整数分（0–99 两位）**，完整 `39.1/100` 由 aria-label 与 <24px 文本分支承载；32px 下点阵高度约 20px、点半径约 1px，肉眼可见 5×7 数字。

> 3×5 方案已删除：3×5 无法表达小数点与斜杠（39.1/100 形态），故宽 <24px 直接回落文本，**组件内部判断，无 mode/fallback prop**。

## 3. 盲测页（Lead 执行）

- 地址（DEV 门控，需 `npm run dev`）：`/__dev/blind-icons`
- 文件：`src/dev/BlindIconTest.vue`
- 规格：12 图标 20px 实尺寸并排、隐藏文字标签、只留编号 1–12、白底黑图标、无装饰；顺序已打散（不按语义分组）。
- 预览页（同 dev 目录）：`/__dev/iconkit` → `src/dev/IconKitPreview.vue`

## 4. 分桶结论（来源白名单，只出清单不替换）

| 桶 | 判定 | 处数 | 文件数 |
|---|---|---:|---:|
| **图标桶** | `components/icons/*` / lucide-* / icon-* 命名 / 模板内直写 `<svg>` | 877 | 81 |
| **插画桶** | 图片文件 / `.illustration` / `.empty-*` | 0 | 0 |
| **人工清单** | 两桶都不匹配 | 2 | 2 |

执行节奏（批准后）：**每批 ≤10 文件**；每批跑 `check:sfc` + 一张截图；**禁止一次替换 879 处**。插画桶不进本清单（Phase 4 另立标准）。完整 879 处文件/行号清单见 `reports/icon-size-audit.md`。

## 5. 预览页迁移与构建证明

- `public/__iconkit.html` 已废弃（内容替换为迁移提示；**沙箱无删除权限，文件本体待 Lead 执行 `git rm public/__iconkit.html` 删除**）。
- 新位置：`src/dev/IconKitPreview.vue` + `src/dev/BlindIconTest.vue`；路由在 `if (import.meta.env.DEV)` 内动态注册（生产构建时该分支被静态替换为 false 并摇树移除）。
- 验证命令与预期（需在可构建环境执行）：

```bash
npm run build
# 预期无输出（空结果）：
grep -R "__iconkit\|dev-iconkit\|blind-icons\|IconKitPreview\|BlindIconTest" dist || true
find dist -iname "*iconkit*" -o -iname "*blind*"   # 预期同样为空
```

> 本会话沙箱禁止 `vite build`（esbuild spawn EPERM），无法在此执行；分支门控与动态 import 均已按 Vite 静态替换规则处理，请 Lead 复跑上述命令确认。

## 6. 圆角基线口径（写死）

- **基线值 = 212**（脚本 `node scripts/radius-migration-scan.mjs` 输出）；**Phase 5 目标 = 脚本输出 0**，不再讨论 213/212。
- 扫描范围：`src/**/*.{vue,css,scss,js,mjs}`；**不含** `design-system/disasterguard/tokens.css`（令牌定义层不计入引用）。
- 算法：正则匹配 4 个 @deprecated 名字（`--radius-lg` / `--r-lg` / `--radius-2xl` / `--r-2xl`）的 `var(--x)` 或独立 token 出现；每行每名计 1 次；`src/styles.css` 内的旧令牌**定义行**会计入当前输出并在人工清单中标注为"定义行，待 Phase 5 收尾删除"。
- 当前输出：212 处 / 71 文件（`--r-lg` 188、`--r-2xl` 8、`--radius-lg` 16、`--radius-2xl` 0）。
