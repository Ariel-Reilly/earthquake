# 圆角迁移人工清单（Phase 2 · 只出表，不替换）

> 口径：`AMBIENT-GLASS.md` v5.2 §3.5.1。新体系仅 `--radius-container`(20) / `--radius-inner`(10) 两档；
> 4 个旧令牌标记 @deprecated，**禁止机械替换**；下表为「无法判定 → 保持原样」逐条清单。

## 1. 汇总

| 旧令牌 | 现值 | 容器类 → container(20) | 控件类 → inner(10) | 无法判定（本清单） | 合计 |
|---|---:|---:|---:|---:|---:|
| `--r-lg` | 10px | 82 | 27 | 79 | 188 |
| `--r-2xl` | 18px | 6 | 1 | 1 | 8 |
| `--radius-lg` | 16px | 11 | 2 | 3 | 16 |
| **合计** | — | 99 | 30 | 83 | 212 |

影响文件：71 个；总引用：**212 处**（基线以脚本输出 212 为准，Phase 5 目标 = 0；扫描范围 `src/**/*.{vue,css,scss,js,mjs}`，不含 tokens 定义层）。

## 2. 无法判定 → 保持原样（逐条：文件 + 行号 + 上下文）

| # | 文件:行号 | 旧令牌 | 上下文 |
|---:|---|---|---|
| 1 | `src/components/ai/AiComprehensiveTab.vue:817` | `--r-lg` | `border-radius: var(--r-lg);` |
| 2 | `src/components/ai/AiComprehensiveTab.vue:850` | `--r-lg` | `border-radius: var(--r-lg);` |
| 3 | `src/components/ai/AiForecastTab.vue:345` | `--r-lg` | `border-radius: var(--r-lg);` |
| 4 | `src/components/ai/AiForecastTab.vue:484` | `--r-lg` | `border-radius: var(--r-lg);` |
| 5 | `src/components/common/AiInsightSkeleton.vue:93` | `--r-lg` | `border-radius: var(--r-lg);` |
| 6 | `src/components/common/AiInsightSkeleton.vue:207` | `--r-lg` | `border-radius: var(--r-lg);` |
| 7 | `src/components/common/AiResultsSkeleton.vue:76` | `--r-lg` | `border-radius: var(--r-lg);` |
| 8 | `src/components/common/AiResultsSkeleton.vue:129` | `--r-lg` | `border-radius: var(--r-lg);` |
| 9 | `src/components/common/AnalyticsSkeleton.vue:130` | `--r-lg` | `border-radius: var(--r-lg);` |
| 10 | `src/components/common/DamageAssessmentSkeleton.vue:225` | `--r-lg` | `border-radius: var(--r-lg);` |
| 11 | `src/components/common/DataSourcesSkeleton.vue:64` | `--r-lg` | `border-radius: var(--r-lg);` |
| 12 | `src/components/common/DataSyncSkeleton.vue:66` | `--r-lg` | `border-radius: var(--r-lg);` |
| 13 | `src/components/common/EmergencySkeleton.vue:98` | `--r-lg` | `border-radius: var(--r-lg);` |
| 14 | `src/components/common/InspectionSkeleton.vue:101` | `--r-lg` | `border-radius: var(--r-lg);` |
| 15 | `src/components/common/OverviewSkeleton.vue:111` | `--r-lg` | `border-radius: var(--r-lg);` |
| 16 | `src/components/common/SystemMonitorSkeleton.vue:102` | `--r-lg` | `border-radius: var(--r-lg);` |
| 17 | `src/components/common/SystemMonitorSkeleton.vue:135` | `--r-lg` | `border-radius: var(--r-lg);` |
| 18 | `src/components/common/SystemMonitorSkeleton.vue:151` | `--r-lg` | `border-radius: var(--r-lg);` |
| 19 | `src/components/common/SystemMonitorSkeleton.vue:173` | `--r-lg` | `border-radius: var(--r-lg);` |
| 20 | `src/components/common/WarningsSkeleton.vue:89` | `--r-lg` | `border-radius: var(--r-lg);` |
| 21 | `src/components/common/ZoneDashboardSkeleton.vue:114` | `--r-lg` | `border-radius: var(--r-lg);` |
| 22 | `src/components/FormModal.vue:304` | `--r-lg` | `border-radius: var(--r-lg);` |
| 23 | `src/components/layout/ContentArea.vue:441` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 24 | `src/components/layout/TopToolbar.vue:447` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 25 | `src/components/layout/TopToolbar.vue:560` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 26 | `src/components/layout/TopToolbar.vue:680` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 27 | `src/components/layout/TopToolbar.vue:721` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 28 | `src/components/layout/UserProfileMenu.vue:210` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 29 | `src/components/layout/UserProfileMenu.vue:281` | `--r-lg` | `border-radius: var(--r-lg, 12px);` |
| 30 | `src/components/rule/RuleEditor.vue:376` | `--r-lg` | `border-radius: var(--r-lg);` |
| 31 | `src/components/rule/RuleList.vue:285` | `--r-lg` | `border-radius: var(--r-lg);` |
| 32 | `src/components/WarningCreateModal.vue:446` | `--r-lg` | `border-radius: var(--r-lg);` |
| 33 | `src/components/WarningDeliveryTab.vue:1029` | `--radius-lg` | `border-radius: var(--radius-lg);` |
| 34 | `src/styles.css:46` | `--r-lg` | `--r-lg: 10px;`（定义行，删除旧档时一并处理） |
| 35 | `src/styles.css:48` | `--r-2xl` | `--r-2xl: 18px;`（定义行） |
| 36 | `src/styles.css:115` | `--r-lg` | `border-radius: var(--r-lg);` |
| 37 | `src/styles.css:1227` | `--r-lg` | `border-radius: var(--r-lg);` |
| 38 | `src/styles.css:2000` | `--r-lg` | `border-radius: var(--r-lg);` |
| 39 | `src/styles.css:5018` | `--r-lg` | `border-radius: var(--r-lg);` |
| 40 | `src/styles.css:5277` | `--r-lg` | `border-radius: var(--r-lg);` |
| 41 | `src/styles.css:5475` | `--r-lg` | `border-radius: var(--r-lg);` |
| 42 | `src/styles.css:5482` | `--r-lg` | `border-radius: var(--r-lg);` |
| 43 | `src/styles.css:5513` | `--r-lg` | `border-radius: var(--r-lg);` |
| 44 | `src/styles.css:5639` | `--r-lg` | `border-radius: var(--r-lg);` |
| 45 | `src/styles.css:5673` | `--r-lg` | `border-radius: var(--r-lg);` |
| 46 | `src/styles.css:5733` | `--r-lg` | `border-radius: var(--r-lg);` |
| 47 | `src/styles.css:5763` | `--r-lg` | `border-radius: var(--r-lg);` |
| 48 | `src/styles.css:6342` | `--r-lg` | `border-radius: var(--r-lg);` |
| 49 | `src/styles.css:7048` | `--r-lg` | `border-radius: var(--r-lg);` |
| 50 | `src/styles.css:8617` | `--r-lg` | `border-radius: var(--r-lg) !important;` |
| 51 | `src/views/ai/DamageAssessmentPage.vue:683` | `--r-lg` | `border-radius: var(--r-lg);` |
| 52 | `src/views/ai/DisasterForecastPage.vue:615` | `--r-lg` | `border-radius: var(--r-lg);` |
| 53 | `src/views/ai/DisasterForecastPage.vue:1012` | `--r-lg` | `border-radius: var(--r-lg);` |
| 54 | `src/views/ai/ModelManagePage.vue:1216` | `--r-lg` | `border-radius: var(--r-lg);` |
| 55 | `src/views/ai/ModelManagePage.vue:1875` | `--r-lg` | `border-radius: var(--r-lg);` |
| 56 | `src/views/ai/ModelManagePage.vue:1994` | `--r-lg` | `border-radius: var(--r-lg);` |
| 57 | `src/views/ai/ModelManagePage.vue:2129` | `--r-lg` | `border-radius: var(--r-lg);` |
| 58 | `src/views/ai/ModelManagePage.vue:2245` | `--r-lg` | `border-radius: var(--r-lg);` |
| 59 | `src/views/data/AnalyticsPage.vue:671` | `--r-lg` | `border-radius: var(--r-lg);` |
| 60 | `src/views/data/AnalyticsPage.vue:935` | `--r-lg` | `border-radius: var(--r-lg);` |
| 61 | `src/views/hazard/HazardDetailPage.vue:1756` | `--radius-lg` | `border-radius: var(--radius-lg);` |
| 62 | `src/views/monitor/DeviceMapPage.vue:894` | `--r-lg` | `border-radius: var(--r-lg);` |
| 63 | `src/views/monitor/DeviceMapPage.vue:922` | `--r-lg` | `border-radius: var(--r-lg);` |
| 64 | `src/views/monitor/DeviceMapPage.vue:1074` | `--r-lg` | `border-radius: var(--r-lg);` |
| 65 | `src/views/monitor/RealTimeMapPage.vue:669` | `--r-lg` | `border-radius: var(--r-lg);` |
| 66 | `src/views/monitor/WeatherPage.vue:480` | `--r-lg` | `border-radius: var(--r-lg);` |
| 67 | `src/views/OverviewPage.vue:2931` | `--r-lg` | `border-radius: var(--r-lg);` |
| 68 | `src/views/settings/ProfilePage.vue:347` | `--r-lg` | `border-radius: var(--r-lg);` |
| 69 | `src/views/settings/ProfilePage.vue:391` | `--r-lg` | `border-radius: var(--r-lg);` |
| 70 | `src/views/settings/ProfilePage.vue:521` | `--r-lg` | `border-radius: var(--r-lg);` |
| 71 | `src/views/warning/WarningsPage.vue:1526` | `--radius-lg` | `border-radius: var(--radius-lg);` |
| 72 | `src/views/WelcomePage.vue:1532` | `--r-lg` | `border-radius: var(--r-lg);` |
| 73 | `src/views/WelcomePage.vue:1544` | `--r-lg` | `border-radius: var(--r-lg);` |
| 74 | `src/views/WelcomePage.vue:1874` | `--r-lg` | `border-radius: var(--r-lg);` |
| 75 | `src/views/WelcomePage.vue:1922` | `--r-lg` | `border-radius: var(--r-lg);` |
| 76 | `src/views/WelcomePage.vue:2349` | `--r-lg` | `border-radius: var(--r-lg);` |
| 77 | `src/views/WelcomePage.vue:2383` | `--r-lg` | `border-radius: var(--r-lg);` |
| 78 | `src/views/WelcomePage.vue:2660` | `--r-lg` | `border-radius: var(--r-lg);` |
| 79 | `src/views/WelcomePage.vue:2882` | `--r-lg` | `border-radius: var(--r-lg);` |
| 80 | `src/views/WelcomePage.vue:3082` | `--r-lg` | `border-radius: var(--r-lg);` |
| 81 | `src/views/WelcomePage.vue:3657` | `--r-lg` | `border-radius: var(--r-lg);` |
| 82 | `src/views/WelcomePage.vue:4665` | `--r-lg` | `border-radius: var(--r-lg);` |
| 83 | `src/views/WelcomePage.vue:5142` | `--r-lg` | `border-radius: var(--r-lg);` |

## 3. 备注

- 上述 83 处按 §3.5.1 保持原样，**本阶段不替换**；Phase 3/5 逐页迁移时人工判定。
- 容器类 99 处、控件类 30 处为扫描建议值，同样**不机械替换**，须逐页核对后再改。
- 定义行（`src/styles.css:46/48`）属于旧档声明，待 Phase 5 收尾删除时处理。
