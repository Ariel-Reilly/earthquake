# Phase 11 · 三条补充 + B1 数据源表 + Overview 单页标杆（2026-12-11）

> 本轮不做 B1 批量。产出：三条补口、B1 数据源表（核心）、减法约束（写进规范）、Overview 单页标杆（只动这一页）。
> **一句话结论：Overview 这页的主角是「近 24h 新增预警趋势」——它回答"现在比刚才更危险吗"，是全页唯一的时间序列。**

## 1. 三条补充

### 1.1 Overview 核对结论（有更新）

| 项 | 核对时（本轮改造前） | 本轮改造后 |
|---|---|---|
| `data-tier` | 0 | **1**（指标带） |
| `.stat-strip` | 0 | **1**（四联指标带） |
| `.hero-chart` | 0 | **1**（24h 预警趋势） |
| `data-scroll="main"` | 0 | **1** |
| 材质实例 M2 | 15（全 legacy 兜底） | **15**（1 标记 + 14 兜底，**未做减法**） |

**结论不变**：核对时它属于「**未改干净需重做**」，不是「已改造、重复计工」。
本轮只补了布局与主角，**减法还没做**，所以 B1 里它仍需走一遍 §12.4。

- **B1 页数 = 5**（Analytics / Overview / Workbench / AiResults / AiTaskManage）。
- **排序值不变**：Analytics 33（dup 11 × refs 3）、Overview 18（dup 3 × refs 6），其余 2 / 1 / 0。
  Overview 的 dup/refs 来自 `card-variety.md` 的入口引用与同构统计，本轮改布局不改这两个原始计数。

### 1.2 在线趋势接口：真库实测（不是只有单测）

本机有 PostgreSQL 18 + PostGIS（`E:\PostgreSQL\18`），本轮真起了一次：

1. `postgres -D E:/PostgreSQL/18/data -p 5432`（库 `disasterguard_verify`：68 张表 / 8 设备 / 5 灾害点 / 10 预警）；
2. `POSTGRES_DB=disasterguard_verify SERVER_PORT=8080 mvn -o spring-boot:run`；
3. `POST /api/auth/login`（`admin`）→ 真 token（后端校验签名，假 token 401）；
4. `GET /api/dashboard/devices/online-trend?hours=24`。

响应体（已脱敏，token 不回显；为让窗口内有真实聚合，向**验证库**注入 3 台设备 × 8 小时的 `raw_payload='DG_TREND_PROBE'` 上报，采样后已 `DELETE`）：

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "hours": 24,
    "source": "metrics",
    "points": [
      { "at": "2026-12-10T19:00+08:00", "hour": 19, "onlineCount": 3, "totalDevices": 8, "onlineRate": 37.5 },
      { "at": "2026-12-10T20:00+08:00", "hour": 20, "onlineCount": 3, "totalDevices": 8, "onlineRate": 37.5 },
      "…（共 24 点，缺小时沿用上一已知值）",
      { "at": "2026-12-11T18:00+08:00", "hour": 18, "onlineCount": 3, "totalDevices": 8, "onlineRate": 37.5 }
    ]
  }
}
```

- `source=metrics` 证明走的是**按小时聚合**而不是快照兜底；`hour` 跨零点回绕正确；
  `+08:00` 偏移与库会话时区一致；`onlineRate = 3/8 = 37.5` 取整正确。
- 未注入数据时同一接口返回 `source=snapshot`（`onlineCount` 恒等于当前在线数、`totalDevices=8`）——
  这条也实测过（首次调用，库内指标是 11-07 的旧数据，24h 窗口内为空）。
- **仍未覆盖**：多设备多指标的真实大数据量压测；该库设备 `online_status` 全为「离线」，所以
  `snapshot` 分支的 0% 是真实状态而非 bug。

### 1.3 Warnings 卡预算「3→2」的差额归因（更正我自己上一轮的表述）

先把数字钉死（`check:card-budget` 当前输出）：

```
src/views/warning/WarningsPage.vue  2 / 1 = 3
```

- **静态合计 = 3**：`2` 个已标记 M2（`.stats-grid.stat-strip` 指标带、`.panel.warning-panel` 列表卡）
  + `1` 个未标记兜底（`.panel.warning-load-error` 加载失败卡）。
- **`2` 是「已标记 M2 数」，也正好等于 computed 实测的可见材质数**（`reports/computed-material-six.txt`：Warnings computed=2）——
  因为 `warning-load-error` 只在请求失败时 `v-if` 出现，正常路径不可见。

所以**没有任何材质被"去掉"**：Phase 5 收口时它也是 3（4→3），现在仍是 3。
上一轮我在回复里写"Warnings 2"其实抄的是「已标记 / computed」那一列，把它当成了静态合计 ——
**是我口径混用，不是预算变化**，本轮更正并写进对账链：

| 列 | 值 | 出处 | 说明 |
|---|---:|---|---|
| 静态合计 | **3** | `check:card-budget` | 2 标记 + 1 错误态兜底 |
| 已标记 M2 | 2 | `check:card-budget` | 设计意图明确的两个块 |
| computed 可见 | 2 | `audit-computed-six-pages` | 错误态未渲染时的真实可见数 |

对账链：Phase 5 五页 148→139 的 −9 里，Warnings 贡献 **−1**（4→3），此后**无二次变化**。

## 2. B1 数据源表（核心产出 → `reports/b1-data-sources.md`）

结论：**B1 五页全部有真数据，0 页需要新接口、0 页需 fixture、0 页无源**。

| 页面 | 主角 | 需要的聚合 | 接口 | 真数据 |
|---|---|---|---|---|
| Analytics | 全站风险趋势 | 后端已聚合 `charts.riskTrend` | `GET /api/dashboard/analytics` | 有 |
| Overview | 24h 新增预警趋势 | 前端按 `triggeredAt` 分桶 | `GET /api/warnings` | 有（本轮已落地） |
| AiResults | AI 风险分分布条 | 前端按 `riskScore` 分箱 | `GET /api/hazards/ai-monitor` | 有 |
| Workbench | 待办结构条 | 状态计数（原「7d 完成」缺 `completedAt`，须改口径） | `GET /api/todo/summary` + `/api/tasks` | 有（口径待定） |
| AiTaskManage | 任务吞吐条 | 状态计数 | `GET /api/tasks` | 有（**0 卡空壳，先补容器**） |

**重排后的 B1 顺序**：Analytics → **Overview（已做标杆）** → AiResults → Workbench → AiTaskManage。
相对原顺序只把 Workbench 与 AiResults 互换（Workbench 有口径待定）。

**「≥2 页无源」不触发**，补接口工作量 = **0**；估算口径留档：列表型 `trend` 接口 ≈0.5 人日/个（本仓已有
`countReportingDevicesByHour` + `DeviceOnlineTrendAssembler` 可抄，实际可压到 0.3），缺时间字段加列 ≈1 人日/表。

## 3. 减法约束（写进规范 §12.4，本轮只写不执行）

1. **实例可减，语义类名不可删**（`.panel` / `.stat-card` / `.chart-card` 保留，测试与槽位判定依赖它们）。
2. 每个被减实例必须登记**信息去向**：合并进哪张卡 / 哪个 tab / 哪个 L4 覆盖层。
3. 信息无处可去 → **保留并降为 `.is-bare`**，不为数字好看删信息。

同时 §13.7 补硬规则：**无数据源的页面不得画趋势/分布图**，只允许空态说明与外部数据跳转。

## 4. Overview 单页标杆

### 4.1 结构与约束

```
.overview-page.page-shell (container-type: size; container-name: page)
├─ .overview-tab-bar            ← 固定层（视图切换）
├─ .stats-grid.stat-strip panel[data-tier=m2]  ← 固定层（四格指标带，格内 .is-cell 无材质）
├─ section.hero-chart           ← 固定层（24h 新增预警趋势，无 panel / 无 data-tier）
└─ .dash-scroll[data-scroll=main] ← 唯一主滚动层
   ├─ .content-grid（地图 + 侧栏）
   └─ .bottom-grid（任务 / 系统 / 人员 / 对比）
```

- 断点：`.overview-page` 升为 `container-type: size` + `container-name: page`，
  列切换写 `@container page (width < 980px)`（地图型页面，阈值比列表页的 660 高；仍是「双列 / 单列」两态）。
- sticky：滚动层内的 `.map-panel > .panel-header` 为 sticky 表头（闸门 c 断言用）。
- 主角数据：`warnings[].triggeredAt` 整点分桶 → 折线 + 18% 面积；0 起时显示「近 24h 暂无新增预警」，不画平线。

### 4.2 实测（真库 + 真登录，1440×900）

| 项 | 值 |
|---|---|
| 固定层 | **505px**（预算 660） |
| 列表可视 | **371px**（下限 240） |
| 主角图 | **200px** |
| 外层滚动 | `900 / 900`，无外层滚动条 |
| `data-scroll=main` | 1 个 |
| 详情面板（系统状态卡） | `476 / 476` 不裁切、`369 = 369` 无横溢 |

### 4.3 四视口闸门（3 页 × 4 视口 = 12 组）

| 视口 | Devices | Warnings | **Overview** |
|---|---|---|---|
| 1920×1080 | PASS（453 / 601） | PASS（490 / 564） | **PASS（545 / 511）** |
| 1440×900 | PASS（413 / 461） | PASS（450 / 424） | **PASS（505 / 371）** |
| 1366×768 | PASS（261 / 481） | PASS（290 / 452） | **PASS（345 / 407）** |
| 1024×768 | PASS（253 / 497） | PASS（259 / 491） | **PASS（345 / 407）** |

→ **12/12 PASS**。Overview 已作为第 3 页纳入 `check:viewport-lock`，后续 B1 页面照此验收。

### 4.4 一句回答

**这页的主角是「近 24h 新增预警趋势」——用户打开综合态势，第一个要回答的是"比刚才更危险吗"，
不是"有多少个灾害点"；所以四格指标带降为 24px 的陪衬，地图与列表下沉到唯一滚动层。**

### 4.5 截图

`docs/screenshots/2026-12-11-overview-benchmark/overview.1440x900.glass-on.png`
（真库数据；为让 24h 窗口有事件，向验证库注入 9 条 `source=probe` 预警用于成像，**截图后已删除**，
生产/演示库未动。另附 `overview.1440x900.json` 记录固定层/列表可视/主角图高度。）

## 5. 门禁

| 闸门 | 结果 |
|---|---|
| ESLint / Stylelint / Prettier | ✅ 全绿 |
| Vitest | ✅ 37 文件 328 例（见 `reports/ov-vitest.txt`） |
| build | ✅（见 `reports/ov-build.txt`） |
| `check:viewport-lock` | ✅ **12/12**（新增 Overview；登录态自动 real-login，fixture 模式回退 mock token） |
| `check:tier-markers` | ✅ markerMismatch / cellOrphan = 0 |
| `check:card-budget` | 138 实例；Overview **15**（1 标记 + 14 兜底，减法待做） |
| `check:copy` / `check:tokens` / `check:skin` / `check:sfc` / `check:spec` | ✅ |
| 骨架门禁 | ✅ **41/41** |

## 6. 已知未做（不藏）

1. **Overview 减法未做**：15 个 M2 里 14 个仍是 legacy 兜底，按 §12.4 在 B1 处理（要逐条登记信息去向）。
2. **Overview 对比 tab** 沿用原有结构（切到 `多时相对比` 时是另一视图，与态势视图互斥挂载）；
   本轮只验态势 tab 的四视口契约。
3. **375 宽 Warnings 横向溢出**（`422 > 375`）仍是既有债务 `DEBT-MOBILE-375-OVERFLOW`。
4. 验证库设备状态全「离线」，`snapshot` 分支的 0% 是真实状态，不代表接口异常。
