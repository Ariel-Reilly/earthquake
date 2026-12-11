# 图标尺寸替换清单（Phase 2 · 只出清单，不改模板）

> 允许尺寸：**16 / 20 / 24**（AMBIENT-GLASS §10）。**after 截图需批准后改模板再补；本清单只给 before 现状。**
> 生成：`node scripts/icon-size-audit.mjs`（只读扫描 `src/**/*.vue` 的 `:size="N"` / `size="N"`）。
> 本轮未改任何现有 .vue；替换动作等 Lead 批准后按 §10 尺寸阶梯执行。

## 1. 汇总

| 旧尺寸 | 处数 | 建议尺寸 |
|---:|---:|---:|
| 140px | 2 | 24px（大锚点） |
| 88px | 1 | 24px |
| 56px | 2 | 24px |
| 48px | 9 | 24px |
| 44px | 1 | 24px |
| 42px | 1 | 24px |
| 40px | 5 | 24px |
| 36px | 6 | 24px |
| 34px | 1 | 24px |
| 32px | 16 | 24px |
| 30px | 4 | 24px |
| 28px | 5 | 24px |
| 22px | 44 | 20px |
| 19px | 15 | 20px |
| 18px | 64 | 16px |
| 17px | 6 | 16px |
| 15px | 77 | 16px |
| 14px | 330 | 16px |
| 13px | 145 | 16px |
| 12px | 86 | 16px |
| 11px | 42 | 16px |
| 10px | 12 | 16px |
| 9px | 5 | 16px |
| **合计** | **879** | — |

## 1.1 来源分桶（Phase 2-C 行级 + 语义，不用尺寸区间）

| 桶 | 判定 | 处数 | 文件数 |
|---|---|---:|---:|
| **图标桶** | `components/icons/*` / `icon-*` 命名 / 模板直写 `<svg>` 且用于图标位 / lucide 且 <40px | **856** | 80 |
| **插画桶** | 图片组件 / 空态 / 错误页 / 品牌吉祥物 / `.empty-*` / `.illustration` / **≥40px 主图形** | **21** | 16 |
| **人工清单** | 两桶都不匹配 | 2 | 2 |

**修正原因：** 旧脚本用 **file-level `importsLucide`** 把整个 `.vue` 判成图标桶，导致空态/错误页/吉祥物的大尺寸被误算（例如 `ForbiddenPage ShieldAlert :size="140"`、`WelcomePage BrandMascot :size="88"`）。现改为**行级组件名 + class 语义 + 页面语义 + 尺寸**联合判定。

## 1.2 修正前被误判为图标的插画（完整清单，21 处）

| # | 文件:行号 | 尺寸 | 上下文 |
|---:|---|---:|---|
| 1 | `src/components/AiAssistant.vue:597` | 56px | `BrandMascot :size="56"`（吉祥物） |
| 2 | `src/components/alarm/GlobalAlarmModal.vue:290` | 44px | `<AlertTriangle :size="44" />`（空态/提示主图形） |
| 3 | `src/components/common/ErrorBoundary.vue:43` | 48px | `<AlertTriangle :size="48" />`（错误页主图形） |
| 4 | `src/components/layout/ContentArea.vue:167` | 48px | `<Inbox :size="48" class="empty-icon" />`（空态） |
| 5 | `src/components/profile/ProfileInfo.vue:114` | 56px | `<UserCircle :size="56" />`（资料占位主图形） |
| 6 | `src/views/ai/DamageAssessmentPage.vue:435` | 48px | `<BarChart3 :size="48" class="dap-empty-icon" />`（空态） |
| 7 | `src/views/ai/DamageAssessmentPage.vue:604` | 48px | `<Globe :size="48" class="dap-empty-icon" />`（空态） |
| 8 | `src/views/ai/DisasterForecastPage.vue:580` | 48px | `<TrendingUp :size="48" class="dfp-empty-icon" />`（空态） |
| 9 | `src/views/data/DataSyncPage.vue:311` | 48px | `<XCircle :size="48" />`（空/错态） |
| 10 | `src/views/data/DataSyncPage.vue:319` | 48px | `<Database :size="48" />`（空/错态） |
| 11 | `src/views/ForbiddenPage.vue:78` | 140px | `<ShieldAlert :size="140" />`（错误页主图形） |
| 12 | `src/views/hazard/FieldInspectionPage.vue:404` | 40px | `<ClipboardCheck :size="40" class="fip-empty-icon" />`（空态） |
| 13 | `src/views/hazard/FieldInspectionPage.vue:716` | 40px | `<Navigation :size="40" class="fip-empty-icon" />`（空态） |
| 14 | `src/views/screen/CommandScreenPage.vue:754` | 48px | `<Bell :size="48" />`（大屏主图形） |
| 15 | `src/views/screen/CommandScreenPage.vue:852` | 48px | `<Cpu :size="48" />`（大屏主图形） |
| 16 | `src/views/ServerErrorPage.vue:107` | 140px | `<ServerCrash :size="140" />`（错误页主图形） |
| 17 | `src/views/settings/AccountSecurityPage.vue:544` | 42px | `<KeyRound :size="42" />`（空态主图形） |
| 18 | `src/views/system/NotificationChannelsPage.vue:631` | 40px | `<Loader2 :size="40" />`（空态 loading） |
| 19 | `src/views/system/NotificationChannelsPage.vue:632` | 40px | `<Bell :size="40" />`（空态） |
| 20 | `src/views/system/PersonnelManagePage.vue:274` | 40px | `<MapPin :size="40" class="pmp-empty-ico" />`（空态） |
| 21 | `src/views/WelcomePage.vue:1332` | 88px | `BrandMascot :size="88"`（品牌吉祥物） |

**误判插画共 21 处**（≥40px 共 21 处：140×2、88×1、56×2、48×9、44×1、42×1、40×5），修正后归**插画桶**、**不进图标替换清单**（Phase 4 另立标准）。§2 的按文件清单仍保留这些行的历史尺寸记录，替换时跳过插画桶。

## 1.3 指标：「同页图标尺寸种类 >2」的页面（只改这些页）

| # | 页面 | 图标尺寸种类 | 图标处数 |
|---:|---|---:|---:|
| 1 | `src/views/screen/CommandScreenPage.vue` | 9 | 20 |
| 2 | `src/views/hazard/HazardsListPage.vue` | 8 | 26 |
| 3 | `src/views/OverviewPage.vue` | 7 | 44 |
| 4 | `src/views/hazard/FieldInspectionPage.vue` | 7 | 39 |
| 5 | `src/views/data/DataCatalogPage.vue` | 7 | 25 |
| 6 | `src/views/WelcomePage.vue` | 7 | 23 |
| 7 | `src/views/mobile/MobileCommandPage.vue` | 7 | 18 |
| 8 | `src/views/ai/DamageAssessmentPage.vue` | 6 | 28 |
| 9 | `src/views/monitor/DeviceMapPage.vue` | 6 | 20 |
| 10 | `src/views/hazard/ConfirmationWorkbenchPage.vue` | 6 | 18 |
| 11 | `src/views/warning/WarningsPage.vue` | 6 | 18 |
| 12 | `src/views/RegisterPage.vue` | 6 | 16 |
| 13 | `src/views/system/NotificationChannelsPage.vue` | 6 | 14 |
| 14 | `src/views/warning/EmergencyPage.vue` | 6 | 13 |
| 15 | `src/views/monitor/WeatherPage.vue` | 6 | 12 |
| 16 | `src/views/system/PersonnelManagePage.vue` | 5 | 27 |
| 17 | `src/views/ai/ModelManagePage.vue` | 5 | 24 |
| 18 | `src/views/monitor/RealTimeMapPage.vue` | 5 | 18 |
| 19 | `src/views/device/OtaManagePage.vue` | 5 | 16 |
| 20 | `src/views/monitor/ZoneDashboardPage.vue` | 5 | 14 |
| 21 | `src/views/data/DataSyncPage.vue` | 5 | 12 |
| 22 | `src/views/warning/ResourceDispatchPage.vue` | 5 | 12 |
| 23 | `src/views/system/EventCenterPage.vue` | 5 | 11 |
| 24 | `src/components/AiAssistant.vue` | 5 | 10 |
| 25 | `src/views/hazard/HazardDetailPage.vue` | 4 | 23 |
| 26 | `src/views/hazard/TaskDetailPage.vue` | 4 | 20 |
| 27 | `src/views/warning/WarningDetailPage.vue` | 4 | 20 |
| 28 | `src/views/settings/SettingsPage.vue` | 4 | 14 |
| 29 | `src/views/data/DataSourcesPage.vue` | 4 | 13 |
| 30 | `src/views/data/AnalyticsPage.vue` | 4 | 12 |
| 31 | `src/components/WarningDeliveryTab.vue` | 4 | 11 |
| 32 | `src/components/WeatherOverlayLegend.vue` | 4 | 11 |
| 33 | `src/views/system/HelpCenterPage.vue` | 4 | 10 |
| 34 | `src/views/warning/RoutePlanningPage.vue` | 4 | 10 |
| 35 | `src/views/ai/DisasterForecastPage.vue` | 4 | 9 |
| 36 | `src/views/settings/ProfilePage.vue` | 4 | 9 |
| 37 | `src/components/warning/WarningAnalysisDetail.vue` | 4 | 7 |
| 38 | `src/views/system/NoticeTemplatePage.vue` | 3 | 13 |
| 39 | `src/components/event/EventDetailDrawer.vue` | 3 | 12 |
| 40 | `src/views/system/UserManagementPage.vue` | 3 | 10 |
| 41 | `src/components/EventStatusTimeline.vue` | 3 | 9 |
| 42 | `src/views/settings/AccountSecurityPage.vue` | 3 | 9 |
| 43 | `src/views/ai/SatelliteComparePage.vue` | 3 | 8 |
| 44 | `src/views/device/DevicesPage.vue` | 3 | 8 |
| 45 | `src/views/hazard/ConfirmationSignPage.vue` | 3 | 8 |
| 46 | `src/views/system/SystemMonitorPage.vue` | 3 | 8 |
| 47 | `src/components/alarm/GlobalAlarmModal.vue` | 3 | 5 |
| 48 | `src/components/notification/tabs/ApprovalCenterTab.vue` | 3 | 5 |
| 49 | `src/components/notification/tabs/MessageCenterTab.vue` | 3 | 5 |
| 50 | `src/components/route-planning/RouteCompareCard.vue` | 3 | 5 |
| 51 | `src/components/WarningCreateModal.vue` | 3 | 5 |
| 52 | `src/components/notification/tabs/TodoCenterTab.vue` | 3 | 3 |
| 53 | `src/components/profile/ThemeLanguage.vue` | 3 | 3 |

**共 53 页**需要处理；**不做 877 全量归一**。执行节奏：每批 ≤10 文件、每批 `check:sfc` + 一张截图。

## 2. 替换清单（按文件分组：行号 + 旧尺寸 → 新尺寸）

> `14px×12` 表示 14px 共 12 处，后接行号；`→16px` 表示建议改为允许档 16px。

- `src/components/ai/AiComprehensiveTab.vue`：14px→16px×3 @ L701,L734,L741
- `src/components/ai/AiForecastTab.vue`：32px→24px×1 @ L182；12px→16px×1 @ L213
- `src/components/AiAssistant.vue`：56px→24px×1 @ L597；36px→24px×1 @ L444；28px→24px×2 @ L457,L561；18px→16px×1 @ L450；14px→16px×1 @ L520；13px→16px×5 @ L488,L511,L532,L546,L551
- `src/components/AiHealthBadge.vue`：14px→16px×1 @ L50
- `src/components/alarm/GlobalAlarmModal.vue`：44px→24px×1 @ L290；18px→16px×1 @ L355；14px→16px×2 @ L306,L310；13px→16px×2 @ L369,L373
- `src/components/common/ErrorBoundary.vue`：48px→24px×1 @ L43；14px→16px×1 @ L56
- `src/components/common/SkeletonSlowHint.vue`：14px→16px×1 @ L39
- `src/components/confirmation/SignForm.vue`：14px→16px×3 @ L61,L106,L107；13px→16px×1 @ L84
- `src/components/confirmation/SignTimeline.vue`：14px→16px×2 @ L39,L58
- `src/components/event/EventDetailDrawer.vue`：22px→20px×1 @ L258；18px→16px×1 @ L276；14px→16px×10 @ L283,L317,L367,L390,L410,L419,L434,L454,L477,L510
- `src/components/EventStatusTimeline.vue`：15px→16px×1 @ L137；14px→16px×4 @ L167,L168,L169,L184；13px→16px×4 @ L141,L192,L211,L230
- `src/components/layout/ContentArea.vue`：48px→24px×1 @ L167
- `src/components/layout/SidebarNav.vue`：18px→16px×2 @ L189,L213
- `src/components/layout/TopToolbar.vue`：18px→16px×3 @ L363,L364,L375；14px→16px×1 @ L335
- `src/components/layout/UserProfileMenu.vue`：14px→16px×1 @ L128
- `src/components/notification/tabs/ApprovalCenterTab.vue`：32px→24px×1 @ L213；14px→16px×1 @ L150；13px→16px×3 @ L169,L202,L205
- `src/components/notification/tabs/MessageCenterTab.vue`：32px→24px×1 @ L221；14px→16px×3 @ L157,L166,L214；13px→16px×1 @ L180
- `src/components/notification/tabs/TodoCenterTab.vue`：32px→24px×1 @ L194；14px→16px×1 @ L135；13px→16px×1 @ L154
- `src/components/PermissionButton.vue`：14px→16px×1 @ L48
- `src/components/profile/NotificationPreference.vue`：14px→16px×3 @ L101,L102,L107
- `src/components/profile/PasswordChange.vue`：22px→20px×1 @ L70；14px→16px×2 @ L115,L116
- `src/components/profile/ProfileInfo.vue`：56px→24px×1 @ L114；14px→16px×4 @ L108,L117,L154,L155
- `src/components/profile/ThemeLanguage.vue`：22px→20px×1 @ L113；18px→16px×1 @ L96；14px→16px×1 @ L99
- `src/components/route-planning/RouteCompareCard.vue`：18px→16px×1 @ L49；13px→16px×2 @ L59,L62；12px→16px×2 @ L46,L53
- `src/components/route-planning/RouteForm.vue`：14px→16px×5 @ L98,L116,L134,L176,L177
- `src/components/rule/RuleEditor.vue`：14px→16px×9 @ L291,L295,L312,L343,L347,L359,L360,L364,L365
- `src/components/rule/RuleList.vue`：14px→16px×7 @ L151,L162,L237,L240,L247,L248,L251
- `src/components/ui/StatCard.vue`：19px→20px×1 @ L68
- `src/components/warning/WarningAnalysisDetail.vue`：22px→20px×1 @ L400；18px→16px×2 @ L229,L234；17px→16px×3 @ L245,L322,L385；14px→16px×1 @ L237
- `src/components/WarningCreateModal.vue`：22px→20px×1 @ L299；18px→16px×2 @ L237,L320；14px→16px×2 @ L355,L356
- `src/components/WarningDeliveryTab.vue`：22px→20px×1 @ L473；15px→16px×3 @ L387,L402,L415；14px→16px×5 @ L355,L458,L467,L493,L547；13px→16px×2 @ L436,L440
- `src/components/WeatherOverlayLegend.vue`：15px→16px×4 @ L127,L128,L142,L143；13px→16px×2 @ L208,L209；12px→16px×1 @ L175；11px→16px×4 @ L151,L154,L157,L165
- `src/layouts/MainLayout.vue`：18px→16px×2 @ L433,L445；17px→16px×1 @ L506
- `src/views/AdminApplicationsPage.vue`：14px→16px×2 @ L193,L209；12px→16px×3 @ L267,L268,L276
- `src/views/ai/AiInsightPage.vue`：14px→16px×2 @ L157,L158
- `src/views/ai/AiResultsPage.vue`：14px→16px×5 @ L188,L204,L222,L289,L348；12px→16px×2 @ L275,L278
- `src/views/ai/AiTaskManagePage.vue`：14px→16px×2 @ L218,L344；13px→16px×5 @ L294,L297,L298,L301,L304
- `src/views/ai/DamageAssessmentPage.vue`：48px→24px×2 @ L435,L604；15px→16px×6 @ L250,L253,L270,L271,L522,L523；14px→16px×11 @ L275,L280,L323,L377,L388,L403,L446,L507,L516,L528,L551；13px→16px×1 @ L393；12px→16px×7 @ L314,L470,L475,L480,L485,L490,L495；11px→16px×2 @ L310,L354；10px→16px×1 @ L355
- `src/views/ai/DisasterForecastPage.vue`：48px→24px×1 @ L580；18px→16px×1 @ L313；15px→16px×4 @ L372,L373,L381,L445；14px→16px×2 @ L326,L386；11px→16px×2 @ L401,L404
- `src/views/ai/ModelManagePage.vue`：32px→24px×2 @ L1006,L1013；15px→16px×4 @ L505,L508,L511,L1029；14px→16px×16 @ L532,L588,L621,L682,L689,L692,L698,L762,L775,L798,L815,L861,L921,L971,L975,L1009；13px→16px×1 @ L1071；12px→16px×1 @ L712
- `src/views/ai/RuleEnginePage.vue`：14px→16px×1 @ L60
- `src/views/ai/SatelliteComparePage.vue`：30px→24px×1 @ L361；14px→16px×4 @ L232,L289,L290,L301；13px→16px×3 @ L255,L263,L293
- `src/views/data/AnalyticsPage.vue`：19px→20px×8 @ L175,L183,L193,L201,L360,L368,L375,L382；15px→16px×2 @ L216,L321；13px→16px×1 @ L530；12px→16px×1 @ L340
- `src/views/data/DataCatalogPage.vue`：18px→16px×1 @ L365；14px→16px×9 @ L369,L372,L403,L422,L425,L435,L438,L550,L573；13px→16px×1 @ L405；12px→16px×6 @ L418,L477,L478,L480,L523,L526；11px→16px×1 @ L588；10px→16px×2 @ L582,L596；9px→16px×5 @ L576,L577,L583,L589,L597
- `src/views/data/DataSourcesPage.vue`：18px→16px×1 @ L201；14px→16px×5 @ L205,L207,L221,L230,L232；13px→16px×3 @ L255,L256,L257；12px→16px×4 @ L264,L265,L268,L271
- `src/views/data/DataSyncPage.vue`：48px→24px×2 @ L311,L319；22px→20px×6 @ L243,L250,L257,L264,L271,L278；18px→16px×1 @ L398；15px→16px×2 @ L304,L415；14px→16px×2 @ L370,L379；12px→16px×1 @ L353
- `src/views/device/DeviceDetailPage.vue`：15px→16px×4 @ L153,L162,L163,L164；12px→16px×1 @ L192
- `src/views/device/DevicesPage.vue`：19px→20px×5 @ L167,L168,L169,L169,L170；12px→16px×2 @ L210,L241；10px→16px×1 @ L206
- `src/views/device/OtaManagePage.vue`：22px→20px×1 @ L534；18px→16px×1 @ L378；15px→16px×2 @ L400,L463；14px→16px×6 @ L360,L363,L366,L391,L449,L604；13px→16px×6 @ L432,L435,L438,L508,L511,L514
- `src/views/ForbiddenPage.vue`：140px→24px×1 @ L78；14px→16px×1 @ L114
- `src/views/hazard/ConfirmationSignPage.vue`：14px→16px×5 @ L297,L426,L434,L437,L470；13px→16px×1 @ L303；12px→16px×2 @ L335,L357
- `src/views/hazard/ConfirmationWorkbenchPage.vue`：22px→20px×1 @ L458；18px→16px×2 @ L421,L497；15px→16px×5 @ L588,L597,L605,L613,L621；14px→16px×2 @ L521,L532；13px→16px×4 @ L499,L579,L625,L628；11px→16px×4 @ L474,L475,L478,L527
- `src/views/hazard/FieldInspectionPage.vue`：40px→24px×2 @ L404,L716；36px→24px×3 @ L549,L650,L654；32px→24px×2 @ L532,L533；18px→16px×1 @ L647；15px→16px×7 @ L384,L387,L390,L393,L396,L517,L518；14px→16px×10 @ L341,L348,L483,L525,L561,L623,L628,L638,L697,L759；13px→16px×5 @ L442,L465,L468,L471,L765；12px→16px×11 @ L436,L437,L438,L458,L459,L460,L485,L563,L642,L709,L761
- `src/views/hazard/HazardDetailPage.vue`：22px→20px×5 @ L608,L904,L990,L1006,L1037；15px→16px×1 @ L999；14px→16px×10 @ L510,L518,L553,L561,L569,L576,L583,L741,L820,L1077；13px→16px×7 @ L504,L507,L599,L748,L765,L782,L799
- `src/views/hazard/HazardsListPage.vue`：22px→20px×2 @ L740,L744；18px→16px×3 @ L676,L710,L782；15px→16px×5 @ L868,L877,L885,L893,L901；14px→16px×5 @ L576,L660,L696,L805,L814；13px→16px×4 @ L784,L859,L905,L908；12px→16px×1 @ L607；11px→16px×4 @ L760,L761,L764,L809；10px→16px×2 @ L595,L602
- `src/views/hazard/TaskDetailPage.vue`：18px→16px×1 @ L555；15px→16px×5 @ L302,L314,L315,L317,L482；14px→16px×13 @ L387,L388,L397,L403,L409,L415,L486,L487,L491,L513,L528,L544,L547；13px→16px×1 @ L431
- `src/views/mobile/MobileCommandPage.vue`：36px→24px×1 @ L364；32px→24px×1 @ L463；18px→16px×6 @ L354,L357,L379,L384,L389,L394；14px→16px×5 @ L340,L436,L455,L458,L476；13px→16px×2 @ L505,L510；12px→16px×2 @ L497,L500；11px→16px×1 @ L370
- `src/views/monitor/DeviceMapPage.vue`：32px→24px×1 @ L867；22px→20px×1 @ L611；18px→16px×1 @ L649；14px→16px×8 @ L616,L617,L621,L664,L744,L795,L832,L836；12px→16px×7 @ L669,L689,L708,L723,L756,L780,L781；11px→16px×2 @ L720,L785
- `src/views/monitor/RealTimeMapPage.vue`：32px→24px×1 @ L542；28px→24px×2 @ L533,L603；14px→16px×13 @ L484,L492,L507,L510,L511,L512,L516,L526,L537,L549,L554,L607,L635；13px→16px×1 @ L480；12px→16px×1 @ L493
- `src/views/monitor/WeatherPage.vue`：22px→20px×3 @ L235,L357,L362；18px→16px×1 @ L257；14px→16px×3 @ L249,L250,L313；13px→16px×2 @ L336,L337；12px→16px×1 @ L270；11px→16px×2 @ L370,L374
- `src/views/monitor/ZoneDashboardPage.vue`：19px→20px×1 @ L454；18px→16px×1 @ L508；14px→16px×3 @ L633,L637,L641；13px→16px×7 @ L399,L404,L426,L427,L431,L434,L445；11px→16px×2 @ L535,L614
- `src/views/OverviewPage.vue`：22px→20px×1 @ L2033；17px→16px×2 @ L1726,L2646；15px→16px×3 @ L1824,L1832,L1915；14px→16px×22 @ L1692,L1708,L1709,L1718,L1721,L1763,L1788,L1842,L1843,L1922,L1926,L1933,L1959,L2046,L2048,L2052,L2088,L2168,L2299,L2300,L2308,L2316；13px→16px×10 @ L1793,L1806,L1813,L2022,L2023,L2343,L2344,L2608,L2684,L2692；12px→16px×5 @ L1781,L1866,L1981,L2195,L2201；11px→16px×1 @ L1877
- `src/views/RegisterPage.vue`：30px→24px×3 @ L726,L727,L728；18px→16px×1 @ L387；15px→16px×3 @ L384,L712,L713；14px→16px×4 @ L394,L395,L754,L755；13px→16px×4 @ L589,L590,L629,L630；12px→16px×1 @ L706
- `src/views/screen/CommandScreenPage.vue`：48px→24px×2 @ L754,L852；32px→24px×4 @ L678,L685,L692,L699；28px→24px×1 @ L576；22px→20px×3 @ L529,L778,L840；18px→16px×1 @ L631；15px→16px×1 @ L544；14px→16px×4 @ L655,L660,L665,L847；13px→16px×4 @ L553,L864,L881,L884；12px→16px×1 @ L749；10px→16px×1 @ L781
- `src/views/ServerErrorPage.vue`：140px→24px×1 @ L107；14px→16px×2 @ L114,L162
- `src/views/settings/AccountSecurityPage.vue`：42px→24px×1 @ L544；14px→16px×3 @ L434,L493,L522；13px→16px×2 @ L597,L684；12px→16px×4 @ L572,L589,L661,L730
- `src/views/settings/ProfilePage.vue`：22px→20px×1 @ L149；18px→16px×6 @ L221,L229,L251,L262,L289,L305；14px→16px×1 @ L152；13px→16px×1 @ L186
- `src/views/settings/SettingsPage.vue`：22px→20px×1 @ L497；18px→16px×2 @ L648,L674；14px→16px×10 @ L472,L473,L567,L568,L603,L604,L639,L663,L699,L700；13px→16px×1 @ L653
- `src/views/system/AuditLogPage.vue`：14px→16px×2 @ L150,L166
- `src/views/system/EventCenterPage.vue`：36px→24px×1 @ L387；18px→16px×2 @ L302,L310；14px→16px×2 @ L355,L368；13px→16px×1 @ L331；12px→16px×5 @ L338,L358,L412,L415,L418
- `src/views/system/HelpCenterPage.vue`：18px→16px×4 @ L205,L245,L269,L290；15px→16px×3 @ L338,L355,L414；14px→16px×2 @ L328,L405；13px→16px×1 @ L234
- `src/views/system/NoticeTemplatePage.vue`：14px→16px×7 @ L295,L297,L303,L307,L381,L440,L457；13px→16px×5 @ L360,L363,L366,L369,L409；11px→16px×1 @ L347
- `src/views/system/NotificationChannelsPage.vue`：40px→24px×2 @ L631,L632；18px→16px×1 @ L687；15px→16px×5 @ L501,L505,L526,L637,L645；14px→16px×1 @ L535；13px→16px×4 @ L617,L618,L622,L625；12px→16px×1 @ L550；11px→16px×2 @ L668,L669
- `src/views/system/PersonnelManagePage.vue`：40px→24px×1 @ L274；18px→16px×1 @ L407；14px→16px×12 @ L222,L229,L265,L346,L388,L389,L394,L404,L421,L422,L423,L424；12px→16px×1 @ L348；11px→16px×8 @ L219,L236,L240,L244,L248,L252,L256,L329；10px→16px×5 @ L296,L297,L298,L299,L325
- `src/views/system/SystemMonitorPage.vue`：18px→16px×5 @ L155,L172,L179,L188,L197；14px→16px×2 @ L140,L261；12px→16px×1 @ L266
- `src/views/system/UserManagementPage.vue`：15px→16px×1 @ L430；14px→16px×4 @ L312,L344,L352,L360；13px→16px×5 @ L403,L406,L409,L410,L413
- `src/views/system/WorkbenchPage.vue`：22px→20px×2 @ L283,L445；13px→16px×4 @ L275,L312,L386,L426
- `src/views/warning/EmergencyPage.vue`：22px→20px×1 @ L346；18px→16px×1 @ L356；15px→16px×1 @ L271；14px→16px×8 @ L323,L362,L394,L412,L419,L444,L445,L449；13px→16px×1 @ L242；12px→16px×1 @ L285
- `src/views/warning/ResourceDispatchPage.vue`：22px→20px×1 @ L318；15px→16px×2 @ L355,L391；14px→16px×4 @ L264,L267,L392,L436；13px→16px×1 @ L411；12px→16px×4 @ L341,L343,L370,L375
- `src/views/warning/RoutePlanningPage.vue`：14px→16px×1 @ L206；13px→16px×5 @ L229,L311,L313,L333,L336；12px→16px×1 @ L320；11px→16px×3 @ L263,L270,L304
- `src/views/warning/WarningDetailPage.vue`：22px→20px×3 @ L1183,L1529,L1550；14px→16px×8 @ L1162,L1327,L1352,L1361,L1370,L1380,L1610,L1673；13px→16px×7 @ L1171,L1174,L1389,L1409,L1420,L1431,L1492；11px→16px×2 @ L1504,L1510
- `src/views/warning/WarningsPage.vue`：32px→24px×1 @ L675；22px→20px×1 @ L811；14px→16px×6 @ L650,L660,L687,L688,L870,L885；13px→16px×7 @ L774,L780,L786,L790,L794,L798,L804；12px→16px×2 @ L707,L714；11px→16px×1 @ L701
- `src/views/WelcomePage.vue`：88px→24px×1 @ L1332；34px→24px×1 @ L882；22px→20px×5 @ L898,L1242,L1248,L1254,L1274；18px→16px×3 @ L867,L1148,L1344；15px→16px×3 @ L942,L1398,L1399；14px→16px×5 @ L814,L821,L901,L1152,L1302；13px→16px×4 @ L961,L964,L967,L970；12px→16px×2 @ L886,L1299
