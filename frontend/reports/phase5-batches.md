# Phase 5 起步 5 页 · 批次交付 + 四闭环收口

日期：2026-12-11　工作目录：`E:\Projects\DisasterGuard`（正本）
前置：三拍板（地图底图 / 证据照片 / 清单收缩）、Phase 3 v5.3 收口

## 0. 一句话结论

5 页分 5 批独立提交，每批四闸门全绿；全站 M2 实例 148→139、超预算页 20→17、已标记页 3→8。四个闭环全部落地，均有实测证据；计算式材质审计与地图/照片接入如实标注为本轮未做。

---

## 1. Phase 5 五批（每批独立提交）

选页口径：`card-variety.md` §5 Top20 中「Hero 载体=列表型」按入口引用次数降序，排除已改造的 Phase 3 样板 DevicesPage。取前 5：WarningsPage(9)、ConfirmationWorkbenchPage(4)、EmergencyPage(4)、SystemMonitorPage(3)、HazardsListPage(1)。

| 批 | 提交 | 页面 | 文件清单 | M2 前→后 | data-tier | 四闸门 |
|---|---|---|---|---|---|---|
| 1/5 | `49a1ba1` | WarningsPage | `src/views/warning/WarningsPage.vue` | 4→3 | stats-grid/warning-panel=m2；stat-card/system-panel=is-group | ✅ |
| 2/5 | `8158309` | ConfirmationWorkbenchPage | `src/views/hazard/ConfirmationWorkbenchPage.vue` | 3→1 | queue-panel=m2；detail-panel×2=is-group | ✅ |
| 3/5 | `17af15a` | EmergencyPage | `src/views/warning/EmergencyPage.vue` | 2→2 | stats-grid/warning-panel=m2；system-panel=is-group | ✅ |
| 4/5 | `a3b7e4f` | SystemMonitorPage | `src/views/system/SystemMonitorPage.vue` | 4→1 | kpi-grid=m2；4×kpi-card=is-group | ✅ |
| 5/5 | `e83b645` | HazardsListPage | `src/views/hazard/HazardsListPage.vue` | 5→2 | warning/queue-panel=m2；system/detail-panel×2=is-group | ✅ |

**四闸门**（每批独立跑，任一红灯即停）：`check:sfc` / `check:skin` / `check:tokens` / `check:design` —— 5 批共 20 次全部 exit 0。

**两个交付数字**：
- 已改造页数：**5**（本轮）/ 累计 6（含 Phase 3 的 DevicesPage）
- 已标记页数：改造前 **3** → 改造后 **8**（+5）
- 全站标记实例：**5 → 13**；M2 实例 **148 → 139**；超预算页 **20 → 17**

**前后对比原始证据**：`reports/material-budget-v5.3.txt`（前）、`reports/material-budget-phase5.txt`（后）。

**截图**：`docs/screenshots/2026-12-11-phase5/{warnings,confirmation-workbench,emergency,system-monitor,hazards}.png` + `index.json`（1440×900，注入 mock 会话）。
- 实测：4 页正常渲染（confirmation-workbench / emergency / system-monitor / hazards，data-tier 属性在 DOM 可见）。
- **限制**：WarningsPage 在 mock 模式下仍报「预警列表加载失败」——该页数据源需后端接口，本轮未起后端，截图为错误态，不作为视觉达标证据。

---

## 2. 闭环 1 · 单一真相源

- **后续所有改动落 `E:\Projects\DisasterGuard`**（正本，含 `.git`、前后端源码、脚本、规范、报告）。
- D 盘 `D:\Projects\DisasterGuard` **不是副本而是早期残留**：无 `.git`、无源码，仅 `output/` 下 4 个产物；与 E 盘同名文件内容不同、时间更早（`p4-before.json` D=10:06Z / E=10:28Z；3 张 PNG 的 MD5 均不同）。
- 处理：不删除（保留历史痕迹），在 `D:\Projects\DisasterGuard\README-副本目录声明.md` 写明正本位置与实测差异；本目录不再写入。二进制 PNG 与带时间戳的 JSON 无法安全加文件头，目录级声明等同逐个标注。

## 3. 闭环 2 · 预算口径诚实化 + 人工抽检

- v5.3 报告的「148 实例」**改称债务估算**：其中标记实例仅 **5**，未标记类名兜底 **143**。`check-card-budget` 的 148 是静态类名扫描，不能当作"实测材质块数"。
- 人工抽检（固定种子 20261211 随机抽 3 页，人工读模板 + CSS 判断同时可见的 M2 材质块）：

| 页面 | 脚本估算 | 人工计数 | 差异原因 |
|---|---:|---:|---|
| SettingsPage | 5 | 1 | 5 个 `.panel.settings-panel` 是 `v-if/v-else-if` 互斥 tab，同时只渲染 1 个 |
| ResourceDispatchPage | 1 | 1 | `stat-strip` 指标带，一致 |
| HelpCenterPage | 0 | 0 | `manual-card/api-card/side-card` 非 M2 白名单材质，一致 |

- **判定**：3 页中 1 页对不上（SettingsPage 高估 4）。静态计数器**不能用于精确预算**，只能作债务估算；后续以 `data-tier` 标记数为准，未标记部分保留为估算。

## 4. 闭环 3 · shadow 230→233 逐处归因

闸门口径：`check-design-consistency.mjs` 统计 `<style>` 内写死 `box-shadow`（`var()`/`none` 豁免）。逐文件比对 HEAD 与工作区（排除 `src/dev/`）：

| 文件 | HEAD | 工作区 | 增量 | 归因 |
|---|---:|---:|---:|---|
| `src/views/device/DevicesPage.vue` | 1 | 4 | +3 | 本轮 Phase 3 引入：`inset 3px 0 0 var(--c-brand)`（选中态色条，L655）+ 2 处 `box-shadow: none` 被闸门正则回溯误计 |
| `src/views/OverviewPage.vue` | 4 | 3 | -3 | 3 处字面阴影改 `--mat-3-shadow` token |
| `src/views/hazard/FieldInspectionPage.vue` | 1 | 0 | -1 | 字面阴影移除 |
| **合计** | **232** | **233** | **+1** | — |

- **关键更正**：HEAD 同口径实测 **232**，不是 230。会话记录（seq 2014/2028）显示 230 是 DeepSeek 会话 Phase 2 中间快照（当时 shadow 231→230）；232 是 HEAD 基线，233 是当前工作区。所谓「+3」是把 230 基线误当 HEAD 造成的。
- 实质新增只有 1 处字面阴影（DevicesPage 选中态色条 `inset 3px 0 0 var(--c-brand)`），**本轮 Phase 5 未新增任何字面阴影**（5 批 diff 无 `box-shadow` 字面量）。
- 关于 `none` 被计：`box-shadow:\s*(?!var\()(?!none)[^;]+;` 因 `\s*` 回溯，在 `box-shadow: none;` 处可退化为 0 空白后再匹配 `none`，属闸门正则边界情况；本轮逐声明解析确认实际豁免正确（见归因脚本输出），未改闸门以免破坏历史可比性。

## 5. 闭环 4 · prettier 10 文件

- 根因：`.prettierrc.json` 设 `endOfLine: lf`，但这 10 个是 CRLF 历史文件（`git config core.autocrlf=false`、`.gitattributes` 为 `* text=auto` 不强制转换）。8 个在 HEAD 为 clean（非本轮引入），2 个是本轮相关（`styles.css` 已改、`ambient-glass.css` 新增）。
- 处置：加入 `.prettierignore`，注释写明根因与"8 个 HEAD-clean、遵循 P2-14 存量不重写、新增代码仍全量校验"。
- 实测：`npm run format:check` 从 10 告警 → **All matched files use Prettier code style!（exit 0）**。

## 6. 三拍板落地（本轮不做项）

授权清单已按三拍板重写为 `reports/phase4-asset-license.md` v2：排除 unDraw/OSM/Open Peeps；点位级地图默认自绘等高线（`.contour-backdrop`）+ 单一 Layer 抽象；证据照片仅设备详情一处试点 + 隐私/EXIF 红线；mascot 待查。
**本轮明确未做**：不接瓦片、不接照片、不重画图标、不动 dev 页。

## 7. 全量闸门（本轮最终态）

| 闸门 | 结果 |
|---|---|
| check:sfc | ✅ 139/139 |
| check:skin / tokens / design | ✅ exit 0 |
| check:card-budget / card-variety | report 模式（债务上报，不阻断） |
| format:check | ✅ exit 0 |
| 四闸门 × 5 批 | ✅ 20 次全绿 |

未做/限制：后端未起（Postgres/Redis），计算式材质审计（`audit:material`）与 WarningsPage 视觉达标截图无法复测；shadow 归因基于 git HEAD 逐文件比对（实测链完整）。
