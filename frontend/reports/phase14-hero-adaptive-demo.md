# Phase 14 — 主角图形运行时自适应 + 演示数据集 + B1 顺序调整

> 2026-12-12。本轮三件事，不开工 B1 页面。停点：B1 第一页（Overview）开工等确认。

## 结论先行

1. **主角图从「设计期否决」改成「运行时自适应」**：新增统一入口 `HeroChart.vue` + 形态选择器 `heroForm.js`，
   Overview / Devices 两页改用；四种量级各一条单测锁定选型。
2. **演示数据集可隔离**：`seed-demo.mjs` 幂等写入 `source='demo'`，`--purge` 一键清除；`DemoDataGuard`
   在 prod profile 检测到 demo 数据即拒绝启动；前端 demo 模式显示「演示数据」角标。
3. **B1 顺序调整**：Overview 提为 B1 第一页，其余后移；AiResults 主角改空态。

---

## 一、HeroChart 统一入口 + 形态选择常量表

### 1.1 组件与工具

| 文件 | 职责 |
|---|---|
| `src/utils/heroForm.js` | 阈值常量 + `profileSeries`（数据画像）+ `selectHeroForm`（形态选择）+ 几何构造 |
| `src/components/chart/HeroChart.vue` | 统一入口，内部按 `heroForm` 渲染 empty / single / bar / step / trend / heat |
| `src/__tests__/heroForm.spec.js` | 四种量级各一条，断言选出的形态正确（8 tests） |

页面只传数据 + `aria-label`，不再各自写 SVG 几何：

| 页面 | 传参 | 自动形态 |
|---|---|---|
| `OverviewPage` | `warnings[].triggeredAt` 分桶序列 | 真库 2 起 → `step`；demo 588 起 → `heat` |
| `DevicesPage` | `onlineTrendPoints`（在线率序列） | 真库无上报 → `empty`；demo 24h 连续 → `trend` |

### 1.2 降级规则（常量表，含阈值）

`src/utils/heroForm.js` 顶部常量：

| 常量 | 值 | 含义 |
|---|---|---|
| `MIN_POINTS_FOR_HEAT` | 20 | 点位 < 20 禁用热力/分布 |
| `MIN_CATEGORIES_FOR_SHARE` | 3 | 分类 < 3 禁用占比/桑基 |
| `MIN_NONZERO_HOURS_FOR_SMOOTH` | 12 | 非零小时桶 < 12 禁平滑折线 → 阶梯/柱 |

`selectHeroForm(series, opts)` 决策链：

1. 全零（无观测）→ `empty`（不画 0 线，文案「无上报」）
2. 点位 ≥ 20 且分类 ≥ 3 → `heat`（热力/分布）
3. 点位 < 20 → 时间序列 → 非零小时桶 ≥ 12 ? `trend`（平滑） : `step`（阶梯）
4. 分类数据 → 分类 ≥ 3 ? `bar`（分类条） : `single`（单值 + 文字）

### 1.3 单测锁定（8 tests）

| 量级 | 输入 | 断言形态 |
|---|---|---|
| 空态 | 全 0 序列 | `empty` |
| 点位充足 + 分类充足 | 20×3 矩阵 | `heat` |
| 点位不足 + 时间序列充足 | 24 点非零 | `trend` |
| 时间序列稀疏 | 24 点仅 2 非零 | `step` |

---

## 二、演示数据集（可隔离）

### 2.1 seed:demo 脚本

`scripts/demo/seed-demo.mjs`（`npm run seed:demo` / `seed:demo:purge`）：

| 表 | 量级 | 说明 |
|---|---|---|
| `monitoring_device` | **96**（规格 60–120） | 8 类设备，重庆坐标散布，`online_status` 与指标矩阵 h=0 对齐 |
| `warning_event` | **588**（规格 300–800/7天） | 昼夜加权 + 3 次尖峰（第2天15点/第5天20点/第7天9点） |
| `device_metric` | **12554**（7×24 完整） | `PRESENCE` 矩阵：昼 0.94 / 夜 0.62 + 3 处故障谷（0.35）；离线设备不发数据行 |
| `user_todo` | **40**（覆盖 4 状态） | PENDING / IN_PROGRESS / COMPLETED / CANCELLED |
| `ai_analysis_result` | **60**（规格 40–80） | 关联真库模型 `MDL-RISK-001` |
| `retrain_record` | **12**（规格 12 批） | 关联 `MDL-RISK-001`，v1.0→v1.12 |

幂等：写入前 `DELETE ... WHERE source='demo'`；`--purge` 只清 demo 行，不动真库数据。

### 2.2 profile 隔离

| 层 | 机制 | 断言 |
|---|---|---|
| 后端 | `DemoDataGuard`（`@PostConstruct`）扫描 6 张表 `source='demo'` 行数 | prod（或非 demo profile）下非 0 → `IllegalStateException` 拒绝启动 |
| 后端 | `HealthController` 暴露 `data.demo` | 前端据此切换角标 |
| 前端 | `RuntimeModeBadge` 读 `data.demo` | demo →「演示数据」角标；生产 →「真实数据」 |

`backend/src/test/java/cn/disasterguard/config/DemoDataGuardTest.java` **4/4 通过**：
- demo profile + demo 数据 → 允许启动
- prod profile + demo 数据 → 拒绝（`IllegalStateException`）
- prod profile + 无 demo 数据 → 允许
- demo profile + 无 demo 数据 → 允许

### 2.3 前端角标

`RuntimeModeBadge.vue` 区分三种态：`真实数据`（绿）/ `演示数据`（黄）/ `检测中`。截图已验证 demo 模式左下角显示「演示数据」、真库显示「真实数据」。

---

## 三、B1 顺序调整

`reports/family-groups.md` + `reports/b1-data-sources.md` 已更新：

| 新序 | 页面 | 排序值 | 理由 |
|---|---|---|---|
| **1** | `OverviewPage` | **18** | 15 个 M2、门面页、所有评委必看（原第 2 提前） |
| **2** | `AnalyticsPage` | 33 | 排序值最高，后端已聚合 |
| **3** | `AiResultsPage` | 1 | 主角改**空态**（AI 结果 0 条），不借用预警等级 |
| **4** | `WorkbenchPage` | 2 | 口径待定（待办 4 状态） |
| **5** | `AiTaskManagePage` | 0 | 0 卡空壳，先补容器 |

关键变更：**AiResults 主角改为空态**——`ai_analysis_result` 真库 0 条，不得借用预警等级做假分布；
待 AI 管线产出后再定主角。

---

## 四、验收证据

### 4.1 HeroChart 单测 + 四视口闸门

| 项 | 结果 |
|---|---|
| `heroForm.spec.js` | **8/8 PASS**（四种量级） |
| 全量 vitest | **357/357**（41 文件） |
| 四视口闸门（demo 数据，热力形态） | **12/12 PASS**（1920/1440/1366/1024 × 3 页） |

### 4.2 demo/profile 隔离断言

| 项 | 结果 |
|---|---|
| `DemoDataGuardTest` | **4/4 PASS**（含「prod profile 下注入 demo 数据必须失败」） |
| `shot-hero-forms.mjs` 身份断言 | 后端无 `X-DG-Backend` 头 → exit 2；`SHOT_SET` 与后端 `demo` 标记不一致 → exit 2 |

### 4.3 对照截图（同一页面同一视口）

`docs/screenshots/2026-12-12-hero-adaptive/`：

| 页面 | 真库（空/阶梯） | demo（热力/趋势） |
|---|---|---|
| Overview | `step`（阶梯 47 点，0 水平段 + 预警时刻跳升） | `heat`（热力 4×96 格） |
| Devices | `empty`（「24h 无在线率上报」） | `trend`（趋势 24 点，昼夜凹陷 + 尖峰） |

两者均带角标（真实数据 / 演示数据），无横向溢出。**同一份代码，数据量级变化 → 形态自动切换**。

### 4.4 门禁汇总

| 项 | 结果 |
|---|---|
| eslint | 0 |
| stylelint | 0 |
| vitest | 357/357 |
| build | 通过（dist 固定输出，未派生 dist-*） |
| 骨架门禁 | 41/41 |
| 文案门禁 | 通过 |

---

## 边界 / 未做（如实说明）

1. **设备指标带「在线设备 5/5」口径缺陷未修**：`DevicesPage` 的 `onlineCount/offlineCount`
   统计的是**当前分页页（size=10）**，不是全库 104 台。真库 demo 全库是 65 在线 / 39 离线，
   但指标带只显示当前页。这是既有缺陷，不在本轮三件事范围内，未动（改它需额外拉全量或后端统计接口）。
2. **demo 数据在线率趋势「当前 62.5%」与设备带「65 在线」口径不同**：趋势是「24h 内有上报的设备比例」，
   设备带是「当前快照」，两者语义本就不同（趋势看历史上报覆盖，设备带看实时状态），非 bug。
3. 后端 `@PreAuthorize` 鉴权未动；demo 数据只影响数据层，不改鉴权。
4. B1 页面一行未动，Overview 开工等确认。

## 测试环境（已停止）

- 后端（demo 模式 + `DEVICE_DEMO_PRESENCE_ENABLED=true`）：:8080
- 前端 dev：:5199
- PostgreSQL 18：:5432（`disasterguard_verify`，demo 数据在位）
