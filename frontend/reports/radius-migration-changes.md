# 圆角迁移 change-list（Phase 2-B）

> 脚本：`scripts/apply-radius-migration.mjs`（受控，仅 `<style>` / `.css` 的圆角声明；模板区间零改动）。
> 分流：控件选择器 → `--radius-inner`；其余 → `--radius-container`；高度 <48px → `--radius-inner`；无选择器 → 人工（当前 0）。
> 当前仅 **dry-run**（本会话沙箱禁止脚本写盘，EPERM；见下"执行状态"）。

## 批 1 · 控件桶（controls → `--radius-inner`，26 处）

| # | 文件:行号 | 旧名 → 新名 | 命中规则 |
|---:|---|---|---|
| 1 | `src/components/FormModal.vue:304` | `--r-lg` → `--radius-inner` | control-selector |
| 2 | `src/components/layout/ContentArea.vue:300` | `--r-lg` → `--radius-inner` | control-selector |
| 3 | `src/components/layout/ContentArea.vue:330` | `--r-lg` → `--radius-inner` | control-selector |
| 4 | `src/components/layout/ContentArea.vue:401` | `--r-2xl` → `--radius-inner` | control-selector |
| 5 | `src/components/layout/TopToolbar.vue:515` | `--r-lg` → `--radius-inner` | control-selector |
| 6 | `src/components/layout/TopToolbar.vue:630` | `--r-lg` → `--radius-inner` | control-selector |
| 7 | `src/components/rule/RuleList.vue:379` | `--r-lg` → `--radius-inner` | control-selector |
| 8 | `src/components/rule/RuleList.vue:436` | `--r-lg` → `--radius-inner` | control-selector |
| 9 | `src/components/WarningDeliveryTab.vue:1039` | `--radius-lg` → `--radius-inner` | control-selector |
| 10 | `src/styles.css:960` | `--r-lg` → `--radius-inner` | control-selector |
| 11 | `src/styles.css:4502` | `--r-lg` → `--radius-inner` | control-selector |
| 12 | `src/styles.css:7048` | `--r-lg` → `--radius-inner` | control-selector |
| 13 | `src/styles.css:8144` | `--r-lg` → `--radius-inner` | control-selector |
| 14 | `src/views/ai/DamageAssessmentPage.vue:1033` | `--r-lg` → `--radius-inner` | control-selector |
| 15 | `src/views/ai/DamageAssessmentPage.vue:1276` | `--r-lg` → `--radius-inner` | control-selector |
| 16 | `src/views/ai/DisasterForecastPage.vue:1091` | `--r-lg` → `--radius-inner` | control-selector |
| 17 | `src/views/ai/ModelManagePage.vue:1106` | `--r-lg` → `--radius-inner` | control-selector |
| 18 | `src/views/data/DataSyncPage.vue:714` | `--r-lg` → `--radius-inner` | control-selector |
| 19 | `src/views/hazard/FieldInspectionPage.vue:1192` | `--r-lg` → `--radius-inner` | control-selector |
| 20 | `src/views/hazard/FieldInspectionPage.vue:1248` | `--r-lg` → `--radius-inner` | control-selector |
| 21 | `src/views/system/NoticeTemplatePage.vue:643` | `--r-lg` → `--radius-inner` | control-selector |
| 22 | `src/views/system/PersonnelManagePage.vue:634` | `--r-lg` → `--radius-inner` | control-selector |
| 23 | `src/views/WelcomePage.vue:2660` | `--r-lg` → `--radius-inner` | control-selector |
| 24 | `src/views/WelcomePage.vue:2767` | `--r-lg` → `--radius-inner` | control-selector |
| 25 | `src/views/WelcomePage.vue:3363` | `--r-lg` → `--radius-inner` | control-selector |
| 26 | `src/views/WelcomePage.vue:5361` | `--r-lg` → `--radius-inner` | control-selector |

**人工（不替换）**：0 处。

## 批 2 · 容器桶（containers → `--radius-container`，183 处，待批 1 验收后执行）

> 行号清单用 `node scripts/apply-radius-migration.mjs --batch=containers --list=md` 生成；脚本与扫描器同规则（容器 183 + 控件 26 + 人工 0 = 209 条声明；与引用计数 212 的差为同一行多令牌/定义行口径）。

## 执行状态与命令

```bash
# 批 1（控件桶）
node scripts/apply-radius-migration.mjs --batch=controls --write
# 校验：
git diff -- '*.vue' | grep -E '^[+-]' | grep -vE '^[+-]{3}'   # 不得出现 <template> 区间行
node scripts/radius-migration-scan.mjs                         # 旧圆角引用数单调下降（212 → 186 预期）
node scripts/check-sfc-integrity.mjs                           # exit 0

# 批 2（容器桶，批 1 验收后）
node scripts/apply-radius-migration.mjs --batch=containers --write
```

**本会话执行受阻**：`--write` 返回 `EPERM: operation not permitted, open '...AiComprehensiveTab.vue'`（沙箱禁止脚本写盘；DSH 文件沙箱只允许工具写）。dry-run 已确认计划数 26；请 Lead 在正常终端执行上述命令，或授权下一轮带写权限时由我执行。脚本已修复"非当前批次文件不落盘"的保护（`--batch=controls` 不会写容器行）。
## 圆角迁移 change-list · batch=controls（已执行）

| # | 文件:行号 | 旧名 → 新名 | 规则 |
|---:|---|---|---|
| 1 | `src/components/FormModal.vue:304` | `--r-lg` → `--radius-inner` | control-selector |
| 2 | `src/components/layout/ContentArea.vue:300` | `--r-lg` → `--radius-inner` | control-selector |
| 3 | `src/components/layout/ContentArea.vue:330` | `--r-lg` → `--radius-inner` | control-selector |
| 4 | `src/components/layout/ContentArea.vue:401` | `--r-2xl` → `--radius-inner` | control-selector |
| 5 | `src/components/layout/TopToolbar.vue:515` | `--r-lg` → `--radius-inner` | control-selector |
| 6 | `src/components/layout/TopToolbar.vue:630` | `--r-lg` → `--radius-inner` | control-selector |
| 7 | `src/components/rule/RuleList.vue:379` | `--r-lg` → `--radius-inner` | control-selector |
| 8 | `src/components/rule/RuleList.vue:436` | `--r-lg` → `--radius-inner` | control-selector |
| 9 | `src/components/WarningDeliveryTab.vue:1039` | `--radius-lg` → `--radius-inner` | control-selector |
| 10 | `src/styles.css:960` | `--r-lg` → `--radius-inner` | control-selector |
| 11 | `src/styles.css:4502` | `--r-lg` → `--radius-inner` | control-selector |
| 12 | `src/styles.css:7048` | `--r-lg` → `--radius-inner` | control-selector |
| 13 | `src/styles.css:8144` | `--r-lg` → `--radius-inner` | control-selector |
| 14 | `src/views/ai/DamageAssessmentPage.vue:1033` | `--r-lg` → `--radius-inner` | control-selector |
| 15 | `src/views/ai/DamageAssessmentPage.vue:1276` | `--r-lg` → `--radius-inner` | control-selector |
| 16 | `src/views/ai/DisasterForecastPage.vue:1091` | `--r-lg` → `--radius-inner` | control-selector |
| 17 | `src/views/ai/ModelManagePage.vue:1106` | `--r-lg` → `--radius-inner` | control-selector |
| 18 | `src/views/data/DataSyncPage.vue:714` | `--r-lg` → `--radius-inner` | control-selector |
| 19 | `src/views/hazard/FieldInspectionPage.vue:1192` | `--r-lg` → `--radius-inner` | control-selector |
| 20 | `src/views/hazard/FieldInspectionPage.vue:1248` | `--r-lg` → `--radius-inner` | control-selector |
| 21 | `src/views/system/NoticeTemplatePage.vue:643` | `--r-lg` → `--radius-inner` | control-selector |
| 22 | `src/views/system/PersonnelManagePage.vue:634` | `--r-lg` → `--radius-inner` | control-selector |
| 23 | `src/views/WelcomePage.vue:2660` | `--r-lg` → `--radius-inner` | control-selector |
| 24 | `src/views/WelcomePage.vue:2767` | `--r-lg` → `--radius-inner` | control-selector |
| 25 | `src/views/WelcomePage.vue:3363` | `--r-lg` → `--radius-inner` | control-selector |
| 26 | `src/views/WelcomePage.vue:5361` | `--r-lg` → `--radius-inner` | control-selector |

人工（不替换，0 处）：

## 批 1 执行结果（Lead 执行）

- 26 处已执行；`radius-migration-scan` 计数 **212 → 186**；`check:sfc` 通过（136/136）；模板零改动。

## 批 2 第一批 · 仅 DevicesPage（Phase 2-D）

> dry-run：`node scripts/apply-radius-migration.mjs --batch=containers --file=src/views/device/DevicesPage.vue`

| # | 文件:行号 | 旧名 → 新名 | 命中规则 |
|---:|---|---|---|
| 1 | `src/views/device/DevicesPage.vue:357` | `--r-lg` → `--radius-container` | default-container |

- 该文件仅 1 处容器圆角；批 2 剩余容器 182 处待后续批次。
- 执行命令：`node scripts/apply-radius-migration.mjs --batch=containers --file=src/views/device/DevicesPage.vue --write`
- 校验：`git diff -- '*.vue' | grep -E '^[+-]' | grep -vE '^[+-]{3}'`（不得出现 `<template>` 行）→ `node scripts/radius-migration-scan.mjs`（预期 **186 → 185**）→ `node scripts/check-sfc-integrity.mjs`。
- **本会话执行再次被沙箱阻断**：`--write` 返回 `EPERM: operation not permitted`（DSH 沙箱禁止 node 写盘）；请 Lead 执行上述命令，或授权下一轮带写权限。

## 圆角迁移 change-list · batch=containers（已执行）

| # | 文件:行号 | 旧名 → 新名 | 规则 |
|---:|---|---|---|
| 1 | `src/views/device/DevicesPage.vue:357` | `--r-lg` → `--radius-container` | default-container |

人工（不替换，0 处）：

## 批 2 全量验证页 · WelcomePage（Phase 2-F/task-30，已执行）

- 文件：`src/views/WelcomePage.vue`；**16 处**（`--r-lg` 13 + `--r-2xl` 3，均容器）→ `--radius-container`；`<template>` 零改动。
- 计数：`radius-migration-scan` **185 → 169**（69 → 68 文件）；`check:sfc` **138/138**。
- **执行节奏（写入规范）**：每批 **≤20 文件**；每批交付 = 文件清单 + 处数 + `check:sfc` + 该批截图（截图由 Lead 拍）。

| # | 文件:行号 | 旧名 → 新名 |
|---:|---|---|
| 1 | `src/views/WelcomePage.vue:1532` | `--r-lg` → `--radius-container` |
| 2 | `src/views/WelcomePage.vue:1544` | `--r-lg` → `--radius-container` |
| 3 | `src/views/WelcomePage.vue:1874` | `--r-lg` → `--radius-container` |
| 4 | `src/views/WelcomePage.vue:1922` | `--r-lg` → `--radius-container` |
| 5 | `src/views/WelcomePage.vue:2349` | `--r-lg` → `--radius-container` |
| 6 | `src/views/WelcomePage.vue:2383` | `--r-lg` → `--radius-container` |
| 7 | `src/views/WelcomePage.vue:2540` | `--r-lg` → `--radius-container` |
| 8 | `src/views/WelcomePage.vue:2882` | `--r-lg` → `--radius-container` |
| 9 | `src/views/WelcomePage.vue:3007` | `--r-lg` → `--radius-container` |
| 10 | `src/views/WelcomePage.vue:3082` | `--r-lg` → `--radius-container` |
| 11 | `src/views/WelcomePage.vue:3463` | `--r-2xl` → `--radius-container` |
| 12 | `src/views/WelcomePage.vue:3657` | `--r-lg` → `--radius-container` |
| 13 | `src/views/WelcomePage.vue:3753` | `--r-2xl` → `--radius-container` |
| 14 | `src/views/WelcomePage.vue:4665` | `--r-lg` → `--radius-container` |
| 15 | `src/views/WelcomePage.vue:5142` | `--r-lg` → `--radius-container` |
| 16 | `src/views/WelcomePage.vue:5296` | `--r-2xl` → `--radius-container` |


