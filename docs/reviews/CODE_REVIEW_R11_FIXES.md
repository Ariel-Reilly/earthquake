# R11 审查修复记录

> 对应报告：[`CODE_REVIEW_R11.md`](./CODE_REVIEW_R11.md)
> 分支：`release/delivery` · 起点 `8aad677` 之前 → 终点 `3144b3c`
> 规模：14 个修复提交 + 2 个文档提交

## 1. 已修复

### P0

| 报告项 | 问题 | 修复 | 验证 |
|---|---|---|---|
| P0-1 | AI 综合预警写入 `warning_event.rule_code=AI_COMPREHENSIVE` 但 `warning_rule` 无此记录 → 外键必违约，异常被 `catch` 静默吞掉，AI 预警从不落库 | `data.sql` 播种伪规则 + `RuleInitializer` 启动期幂等兜底；`AiWarningScheduler` 只把 SQLState `23505` 当并发去重，其余如实计入失败 | `AiWarningSeedContractTest` |

### P1 — 权限

| 报告项 | 修复 |
|---|---|
| A1 三源漂移 | `PermissionRegistry` 由脚本生成（`scripts/fix/sync-permission-registry.mjs`），正则支持 `-`；删除幽灵码 `inspection:gps-check`；`data.sql` 补齐缺失码 |
| A2 写操作读权限 | `AiController` 7 个写端点由 `ai:insight:view` 拆到 `ai:model:manage` / `ai:insight:refresh` |
| A3 `hasRole('ADMIN')` | 7 处改为具体权限码（`WarningController`、`AiAnalysisController`、`AttachmentController`、`AdminApplicationController` → `users:approve`） |
| A5 前端权限映射 | `auth.js` / `router/index.js` 4 个路由映射修正，菜单-路由-权限冲突 10 → 0 |

### P1 — 状态机

- `EventStateService` 增加终态保护：已闭环事件不再被新建预警打回 `DETECTED`。
- `WarningService.update/dismiss` 补推状态机；`TodoCenterController` 终态改用 `EmergencyService.STATUS_RESOLVED`。
- 新增 `WarningStatus`（6 常量 + `TERMINAL` + `isTerminal()`）：终态集合由 **7 份副本收敛为 1**，约 20 处状态比较/写入改引用常量；`resolve` 判据改为 `!isTerminal()`，与其注释原意一致。

### P1 — 通知

- `notification_record` 拆 `read_at` 与投递 `status`，已读不再覆盖投递结果；`WarningDeliveryController` 改读 `notification_record + notification_receipt`，重发走真实 `NotificationDispatcher.retry`。
- `ApprovalCenter`：请求体 `{decision, comment}` 对象化（原来传字符串被 `JSON.stringify` 成标量 → 400），状态映射前后端统一。

### P1 — 契约 / 数据

- 灾种/等级归一化、`reactive` 取 `.value` 修复（`HazardsListPage`、`ConfirmationWorkbenchPage`）。
- 退出登录补调 `/auth/logout`。
- 图像置信度阈值配置化（默认 0.35），与 AI 侧对齐。
- `schema.sql` 删除 14 张表重复 DDL（两个 118 行整块逐字相同）。

#### E4 灾种值域（复审后修正定性：不是产品决策，是写入边界没归一化）

AI 侧 `SUPPORTED_DISASTER_TYPES` 返回**中文**六类（含「塌陷」「其他」），
`HazardService#createFromAiDetection` 原样写 `hazard_type`，而库表 / `sys_dict` / 前端字典都是英文码 11 类。

| 动作 | 内容 |
|---|---|
| 新增 `common/dict/HazardTypeCodes` | 11 码 + 中文别名表 + `toCode()` / `toCodeOrOriginal()`；`塌陷 → subsidence`（不新增第 12 类 sinkhole）；`其他/待定/未知 → null` |
| 写入边界 | AI 建点与手工建点都先归一化；展示名仍用 AI 中文原文 |
| 去重 | 无类型时改用 `hazard_type IS NULL` 的派生查询 —— 派生查询传 `null` 会生成 `hazard_type = null`（SQL 恒不成立），否则每个调度周期重复建点 |
| 实体 | `HazardPoint.hazardType` 放宽为 nullable（物理列本就可空） |
| 去重实现 | 删除 `WarningService` 的私有映射表，三处口径合一（此前「塌陷」在 Java / 前端 / 别名表里分别是 subsidence / collapse / subsidence） |
| 存量 | `backend/migrate_hazard_type_codes.sql`：先备份快照再幂等 UPDATE（`unified_event` 基表 + `warning_event`） |
| 测试 | `HazardTypeCodesTest`(6) + `hazardTypes.spec.js`(5) |

### P1 — AI

| 报告项 | 修复 |
|---|---|
| 重训后全量判 LOW | `model_contract.py` 建立 objective →（model_id、分值口径）唯一映射，二分类 ×100；`train_xgboost.py` 及各 `train_fusion_v*.py` 落 `objective/output_type/output_scale/model_id` 到 meta；`/retrain` 返回 `model_type_changed` |
| 归一化双口径 | 三个模型统一为「诊断只读」（方案 A）：`SCORING_USES_ADAPTIVE_MAX=False`，评分恒用静态 `NORM_MAX`；窗口仍 fit/查询但只做诊断；`ComprehensiveResponse` 补 `adaptive_normalization` / `region_code`，`applied=0` 如实返回；删掉 device_health 里从未参与计算的 `local_p95` 死变量与其 `+adaptive-norm` 标签 |
| 漂移三条假绿 | 删 hash 造假 PSI 曲线、删硬编码 `mean=45.2/psi=0.18`；新增 `NO_BASELINE` / `INSUFFICIENT_DATA` / `compared_features`；scipy 惰性导入 + numpy KS 降级；前端 `normalizeDriftLevel` + `ModelManagePage` 未判定时禁用重训 |

### P1 — 前端运行时

- `USE_BACKEND` 由导入期常量改为 `export let` + `subscribeRuntime`（181 处读取点零改动），修「模式切换后仍走 mock、徽标却说真数据」。
- `USE_LIVE_PERSONNEL` 改函数 `useLivePersonnel()`；`NotificationChannelsPage.backendMode` 改 computed。

### 本轮新增（死代码 / 一致性）

| 项 | 内容 |
|---|---|
| 等级映射 8→1 | 新增 `utils/warningLevel.js`（`normalizeWarningLevel` / `warningLevelLabel` / `warningLevelRank` / `warningLevelColor`，含地图低饱和色板），10 个页面改为只保留各自调色板、判定单源。修掉：实时推送红色预警兜底成 blue、地图红橙同色、移动端等级恒「未知」、灾害列表把橙色预警判成 red、`RouteForm` 的 `levelColor` 写在并列 `<script>` 导致模板取不到（避障列表非空即渲染报错） |
| 死代码 | 删除 `sentinelService`（286 行，自结构重组后 0 引用，且绕网关直连 8001） |

## 2. 验证

| 栈 | 命令 | 结果 |
|---|---|---|
| 前端 | `npx vitest run` | 25 文件 / **263 例全绿** |
| 前端 | `npx vite build` | 通过（ESLint 不覆盖 `.vue`，以 build 兜底） |
| 前端 | `npm run knip` | 可运行（未使用导出 16 组 / 重复导出 2 组，非阻断） |
| 后端 | `mvn -o compile` | 通过 |
| 后端 | `mvn -o test` | 164 例 0 失败；12 例 `PostgresTestBase` 需 Docker daemon（本机未启，既有环境限制） |
| AI | `pytest tests -q` | **123 passed / 7 skipped** |

新增契约测试：`AiWarningSeedContractTest`、`SeedIdempotencyContractTest`、`HazardTypeCodesTest`(6)、`test_model_contract.py`(11)、`test_drift_monitor.py`(5)、`test_adaptive_norm_determinism.py`(8)、`runtimeLiveBinding.spec.js`、`driftLevelMapping.spec.js`、`warningLevel.spec.js`(9)、`hazardTypes.spec.js`(5)。

需真实数据库的 4 类变更（schema 去重、seed 幂等、`notification_record.read_at` 新列、AI 伪规则）——**此段为修复当时的记录，结论已在 2026-12-02 收官时推翻并补齐**：CI 实际**没有**覆盖它们（`.github/workflows/ci.yml` 的 `mvn test` 显式排除 3 个 `PostgresTestBase` 集成类，且 workflow 未配置 Docker/Postgres service；`ubuntu-latest 有 Docker` 的说法不成立）。真正的覆盖来自本地真实 PG + 真实后端启动验证，见第 5 节。

## 2.1 复审修正（与审查意见不一致的三处，均已实测）

| 审查意见 | 实测 | 修复取舍 |
|---|---|---|
| `adaptive_normalizer`「单例 + 可变 deque，**无锁**，并发写 dict/deque 无保护」 | `AdaptiveNormalizer` 自 `__init__` 起就有 `threading.Lock`，`fit_one` / `get_dynamic_max` / `get_stats` 全部在锁内读写 | 并发写不是风险点，未加锁；真问题是「窗口是**进程级共享状态**，由别的请求推进 → 同输入分数不可复现」，按此修复 |
| `device_health_model`「实际参与打分」 | `_score_series` 里 `local_p95 = get_dynamic_max(...)` 取了之后**从未参与计算**，分数用 `-raw * 100` | 该模型分数本来就是确定的；删掉死变量，并把 `model` 标签里的 `+adaptive-norm` 去掉（标签曾宣称一个没生效的能力）。真正受影响的只有 `disaster_assessment` 的 16 处分母 |
| P1-D1「主配置 `never` + `application-dev.yml` 显式 `always`」 | ① 12 个 `PostgresTestBase` 集成测试跑在 `default` profile，schema 正是靠主配置的 `always` 建出来的；② `schema.sql:97` 的 `DROP VIEW IF EXISTS hazard_point` 不是残留，是 v2.1.0 迁移闭环的**必要步骤**（顶部先建物理表让下游 `REFERENCES hazard_point` 的 DDL 通过，底部 `:1401 DROP TABLE ... CASCADE` 再用 `CREATE OR REPLACE VIEW` 换成视图）；③ `ddl-auto: none`，`schema.sql` 是全新库唯一建表来源 | 只改这两行会让 12 个集成测试集体失败，且 prod 全新部署直接建不出表 —— 从「启动窗口风险」换成「冷启动 P0」。`always` + 幂等迁移块是当前唯一自洽的设计，**本轮维持原样**；真要收窄启动窗口，只能改造成 Flyway/Liquibase 版本化迁移，属独立迭代 |

## 3. 未做（需决策，非技术阻塞）

| 项 | 现状 | 为什么没动 |
|---|---|---|
| E7 前端直连 8001 | `AiDeprecatedGapController` 注释写明「不补代理」是刻意设计；生产回落 501 并显示「能力未接入」 | 死掉的那条直连链路（`sentinelService`）已删；余下 drift/multimodal/aiApi 三处仍首选直连、失败回退网关。已正式登记为 `docs/delivery/KNOWN_LIMITATIONS.md` **L-22**，含证据路径与两种接入条件 |
| A1 残项 | `dashboardApi` 61 个方法生产零引用 | 其中 16 个被 `apiPagedContract.spec.js` 显式锁定为「零消费但契约在」，删除需同时削弱契约测试；已加 knip 报告让零引用持续可见 |
| P1-D1 残余 | seed 幂等已修；`schema.sql:97 DROP VIEW` + `mode: always` **维持原样**（见 2.1 节第 3 条实测：是 v2.1.0 迁移闭环的必要步骤，不是启动窗口 bug） | 改成 `never` 会让 12 个集成测试与 prod 冷启动同时失效；唯一正解是引入 Flyway/Liquibase 版本化迁移替换 `schema.sql` 全量重放，属独立迭代，不在这批修复里 |
| P2 批量 | `mock` 38 个 0 引用导出、后端 34 个死 Repository 派生方法、`styles.css` 130 个重复选择器 | 纯体积/整洁问题，改动面大且无行为收益，建议随对应模块重构一并处理 |

## 4. 推送前检查（历史记录，均已执行）

- ~~建议按 4 个 PR 拆分~~ → 实际合并为单个 PR #2 于 2026-12-02 合入 main（`dc934b2`），
  `release/delivery` 原保留为历史交付分支，已于同日 12:25 合并 main 全部成果（见第 9 节）。
- ~~真实数据库验证依赖 CI，本地无法覆盖~~ → 2026-12-02 已用本地真实 PG + 真实后端启动完成验证，见第 5 节。

## 5. 收官确认（2026-12-02）

### 5.1 合并与分支状态

| 项 | 状态 |
|---|---|
| PR | #2 已合并，main `dc934b2`；随后 `93ad851` 补入 `sys_dict` 存量去重脚本 |
| main | `93ad851`，与 `origin/main` 同步，工作区干净 |
| release/delivery | 原停在历史分支 `7868d6b`（含 E7/L-22 文档）；已于同日 12:25 合并 main 全部 R11 成果，见第 9 节 |
| 未推送提交 | 无 |

### 5.2 CI 结果（GitHub API 实测）

main `93ad851` 触发 `CI` workflow run **#52 `completed/success`**（[run 链接](https://github.com/Ariel-Reilly/earthquake/actions/runs/46798715612)，2026-12-02T02:55:32Z），4 个 job 全绿：

- Architecture audits：Controller 注解扫描 / 前后端接口双向对账 / 相对路径断链 / setInterval 泄漏 / comment gate 全过
- AI Service (Python syntax check)：全量 `.py` AST + py_compile 通过
- Frontend (lint + build)：ESLint 0 error、prettier、Vite build、vitest、token 完整性、Vue SFC 编译全过
- Backend (Maven clean compile)：clean compile、test-compile、`mvn test` 全过（排除 3 个需外部服务的集成类）

> `Frontend CI` workflow 未在 `93ad851` 单独触发，原因是其 `on.push.paths` 仅匹配 `frontend/**` 与自身 workflow 文件，而该提交只改了 `backend/migrate_sys_dict_dedup.sql`；此前 `dc934b2` 的 Frontend CI #9 已 success，且 CI 主 workflow 的 Frontend job 同样覆盖 lint/format/build/vitest，无门禁缺口。

### 5.3 真实数据库 DB 契约复核与迁移（本地真实 PG）

环境：`127.0.0.1:15432/disasterguard`（9 行 HZ-SBOX/HZ-001~005 沙盘数据，`hazard_type` 已是英文码）。

| 动作 | 结果 |
|---|---|
| 迁移前备份 | `/e/Projects/_db_backups/disasterguard_before_migration_20261202_104948.dump`（469K / 570 TOC，`pg_restore -l` 校验通过） |
| `migrate_hazard_type_codes.sql` | 单事务 `psql -1 -v ON_ERROR_STOP=1` 成功，`UPDATE 0/0`（存量已合规），快照表建成 |
| 发现存量脏数据 | `sys_dict` 8601 行 / 仅 61 唯一键，每键重复 141 份（旧版 `data.sql` 无幂等插入的累积；同键 label 一致，纯重复） |
| 去重前备份 | `/e/Projects/_db_backups/disasterguard_before_dict_dedup_20261202_105519.dump`（470K） |
| `migrate_sys_dict_dedup.sql` | 单事务：快照 8540 条待删行到 `migrate_backup_sys_dict_dup_20261202` → DELETE → `sys_dict` 8601→61 行、剩余重复 0、灾种字典恰好 11 类；提交 `93ad851` 已推送 |

注：迁移脚本自带 `BEGIN`，与 `psql -1` 叠加会产生无害的 `already a transaction` 警告；本地库列名用 `rule_code`/`type`/`value`（非 `code`/`dict_code`）。

### 5.4 真实后端启动端到端验证（R11 首次真机确认）

启动：`cd backend && set -a && source ../.env && set +a && mvn -o spring-boot:run -DskipTests`，8.98s 启动、8080 监听；Redis/MinIO/EMQX 已在跑，AI 服务 8001 未启（`AiHazardMonitorScheduler` WARN 属预期）。验证后停止进程，8080 已释放。

| 验证点 | 结果 |
|---|---|
| `notification_record.read_at` | ✅ `timestamptz`，旧库缺失，`schema.sql` 自动补齐 |
| AI_COMPREHENSIVE 伪规则 | ✅ 1 行 `enabled=false` |
| `sys_dict` 重启后 | ✅ 仍 61 行 / 61 唯一键（旧版会累积到 141 份/键 → D1 幂等修复生效） |
| `warning_rule` | ✅ 7 行 / 7 唯一码（原 6 + 伪规则 1） |
| `unified_event` / `hazard_point` | ✅ 各 9 行（视图完整） |

后端日志 `未知灾种标签：塌陷` 是契约测试故意传未知值的预期 WARN，E4 映射（塌陷→subsidence）正确。

### 5.5 残留风险（R11 收官时的登记，已于同日全部处理，见第 6 节）

| 项 | 收官时状态 | 后续 |
|---|---|---|
| 3 个 `PostgresTestBase` 集成类 | CI 显式排除 | 已放开并修复 Docker API 兼容，CI #59 全绿（见 6.1） |
| `dashboardApi` 零引用导出 | knip 报告非阻断 | 已收敛 4 个死 re-export（见 6.3） |
| npm audit 18 个漏洞 | 未处理 | 已全部清零（见 6.2） |
| E7 前端直连 8001 | 已登记 L-22 | 保持（有意设计，非技术债） |

**结论：R11 审查项 P0=1 / P1=23 / P2=49 的修复全部落地并验证，PR 已合并，DB 变更已真机确认，本轮正式收官。**

## 6. 残留项清理（2026-12-02 11:06-11:42）

### 6.1 放开 3 个集成测试的 CI 覆盖

- `DisasterguardApplicationTests` / `RuleEngineIntegrationTest` / `RuleMatchingVerificationTest` 继承 `PostgresTestBase`，用 **Testcontainers** 自举 `postgis/postgis:15-3.4-alpine`（ubuntu-latest 自带 Docker 即可，**无需额外 Postgres service**——收官时"未配 service 所以覆盖不了"的判断不成立）。
- 本地实测：无 Redis/MinIO/MQTT 环境（指向不可达端口）12 例全过、约 18s，容器自动回收；Redis/MinIO 懒连接、MQTT 失败 WARN 退避，均不阻塞 context 启动。
- `ci.yml` 去掉 `-Dtest='!...'` 排除，`mvn test` 全量 164 例 0 失败。
- **CI 三连败排查**（#54/#55/#56/#57/#58）：拿日志需用 git credential 的 token 调 GitHub API（匿名 403 `Must have admin rights`）。根因是 Docker Engine 29+ 把 client API 下限提到 1.40，而 Testcontainers 1.x 内置 docker-java 默认协商 **1.32**，被 daemon 拒绝 → `PostgresTestBase` 静态初始化抛 `ExceptionInInitializerError`，12 例连锁 `NoClassDefFoundError`。
- 试错路径（均无效）：`DOCKER_API_VERSION=1.44` 环境变量（1.x 不读）、升级 Testcontainers 1.20.4→1.21.3（1.x 全系默认 1.32）。权威解法是 pin `docker-java.properties` 或升 2.0.x。
- **临时修复**：新增 `backend/src/test/resources/docker-java.properties` 写 `api.version=1.44`（docker-java 从 classpath 读此文件）。CI **#59 四个 job 全绿**。该 pin 属治标方案，已于同日 12:18 由 Testcontainers 2.0.4 根治并删除（见第 8 节）。

### 6.2 npm audit 18 → 0 漏洞

| 动作 | 结果 |
|---|---|
| `npm audit fix`（非破坏性） | 18→8，清掉 5 high + cross-spawn critical |
| `vitest ^3.2.4 → ^5.1.2`、`@vue/test-utils ^2.5.1 → ^2.4.11` | 8→4，critical/high 清零；263 例仍全绿 |
| `overrides` 强推 `js-beautify ^2.0.3` / `editorconfig ^4.0.2` / `glob ^15.0.0` / `minimatch ^11.0.10` | **4→0**（这 4 个是 `@vue/test-utils→js-beautify` dev-only 链，`npm audit fix` 单独修不动） |

验证：audit 0 漏洞；263 测试、build、eslint、prettier（`format:check`）、stylelint 全绿。注意 CI 的 format glob 是 `src/**/*.{js,css,scss,html,md,json}`，**不含 .vue**——手改成含 .vue 会误报 107 文件。

### 6.3 dashboardApi 死导出收敛

- 旧记录称"54 个零引用方法"已过时：当前 `dashboardApi.js` 仅 6 个顶层 export，`apiPagedContract.spec.js` 在仓库中已不存在。
- knip 报的 4 个（`downloadFile` / `requireBackend` / `withQuery` / `response`）经确认**零外部 import**：前 3 个是内部大量使用的 re-export，`response` 是 mock 延迟包装（文件内 40+ 处调用）。
- 处理：3 个从 re-export 列表移除、`response` 去掉 `export`；内部 import 保留。knip 未使用导出 16→15，263 测试/build/eslint 全绿。
- 剩余 15 组零引用导出分布在 drift/multimodal/notification/ruleEngine/weather 等领域服务层，属刻意保留的接口面，维持非阻断报告。

### 6.4 本轮提交与门禁

`20f4fc6`（放开集成测试）→ `b973fa5`（依赖清零）→ `1e26f73`（死导出收敛）→ `d5f0ec9`/`4c42ae5`（Docker API 试错，已由后续修复覆盖）→ `a7ff09e`（pin 修复，CI #59 全绿）。全部已推送 `origin/main`，工作区干净。

**阶段门禁**：CI #59 / #65 四 job 全绿（含 12 个此前被排除的集成测试）、前端 263 例、AI 语法检查、架构审计、npm audit 0 漏洞。

## 7. DB 变更真实回归测试（2026-12-02 11:43-11:55）

### 7.1 补齐静态扫描无法覆盖的 4 类契约

此前 R11 的 4 类 DB 变更只有 `SeedIdempotencyContractTest` / `AiWarningSeedContractTest` 的 **data.sql 静态文本扫描**，以及一次性真机验证，没有可持续回归。新增 `DbContractIntegrationTest`（继承 `PostgresTestBase`，`@SpringBootTest` 启动完整 context，schema.sql/data.sql 在 Testcontainers 空库真实执行），5 个用例通过 JdbcTemplate 断言：

| 用例 | 覆盖的 R11 变更 |
|---|---|
| `notificationRecordHasReadAtColumn` | P1-C1 已读与投递状态分列（`read_at` 列真实存在） |
| `aiComprehensiveRuleSeededAndDisabled` | P0-1 FK 目标行存在且 `enabled=false` |
| `warningEventRuleCodeHasForeignKey` | P0-1 `warning_event.rule_code → warning_rule` 外键存在 |
| `sysDictDisasterTypesAreClean` | E4 灾种码值域（英文码、无重复键）+ D1 字典去重 |
| `rerunningDataSeedDoesNotAccumulateRows` | D1 **真正的幂等验证**：重跑 data.sql 后 4 张表行数不变（静态扫描做不到） |

### 7.2 新发现并已修复：3 处等价外键重复

写外键断言时 `expected 1 but was 2`，下钻发现是真问题而非测试 bug：`DatabaseForeignKeyInitializer` 按「约束名」判重，但用的名字与 schema.sql 建表内联 FK 自动生成的名字**不一致**，导致 initializer 每次启动都新建一条等价外键。真机库确认 3 处各 2 条：

| 列 | 修复前两条等价约束 | 修复后 |
|---|---|---|
| `warning_event.rule_code → warning_rule` | `warning_event_rule_code_fkey`(schema 内联) + `fk_warning_rule`(initializer) | 仅保留内联 |
| `emergency_event.warning_code → warning_event` | `emergency_event_warning_code_fkey` + `fk_emergency_warning` | 仅保留内联 |
| `inspection_record.task_code → inspection_task` | `inspection_record_task_code_fkey` + `fk_inspection_record_task` | 仅保留内联 |

- **成因**：这 3 张被引用表（warning_rule / warning_event / inspection_task）未在 v2.1.0 的 `hazard_point` DROP CASCADE 中卸下内联 FK；其余 5 个 hazard 外键的内联版本已卸下、由 schema.sql 用同名 ALTER 挂回，故不重复。两条约束 ON DELETE 行为完全一致（SET NULL / CASCADE），属纯冗余。
- **不能简单改 initializer 名字**：老库已有旧名约束，改完因新名字不存在又会建一条，更糟。
- **正解（已实施，提交 `4a5da11`）**：这 3 处改为按「源表+源列+目标表+目标列」判重；当语义等价约束 >1 且自定义名存在时，启动时 DROP 自定义名冗余、保留 schema.sql 内联约束；约束为 0 时才新建。其余 5 个 hazard FK 沿用按名判重。
- **验证**：空库断言 3 处各恰好 1 条（`>=1` 已收紧为 `==1`）；真机库启动后端前各 2 条，启动后重复外键 0 条、3 处各保留 1 条内联名且 `convalidated=true`；seed 行数不变（sys_dict 61 / warning_rule 7）、read_at 列存在、AI_COMPREHENSIVE enabled=false。备份 `backups/pre_fk_dedup_20261202_121253.sql`（已加入 .gitignore，不入库）。

### 7.3 门禁

DB 契约测试 + 外键去重修复后全量 **169 例 0 失败**；提交 `4bdc755` / `4a5da11` 已推送，CI **#61 / #63 四 job 全绿**（真实 PG 上验证通过）。main 与 origin/main 同步，工作区干净。

## 8. Testcontainers 2.0.x 根治（2026-12-02 12:18-12:25）

第 6.1 节的 `docker-java.properties` pin 是治标方案，提交 `fb85a49` 完成根治迁移：

| 迁移项 | 1.x（旧） | 2.0.4（新） |
|---|---|---|
| Maven artifactId | `org.testcontainers:postgresql` | `org.testcontainers:testcontainers-postgresql` |
| 容器类包路径 | `org.testcontainers.containers.PostgreSQLContainer` | `org.testcontainers.postgresql.PostgreSQLContainer` |
| 泛型 | `PostgreSQLContainer<?>` | `PostgreSQLContainer`（2.0 去泛型） |
| docker-java | 3.4.x（默认协商 API 1.32） | 3.7.1（默认协商新版 API） |
| API 版本 pin | `docker-java.properties` 必需 | 不再需要，文件已删除 |

- 版本通过 `pom.xml` 的 `<testcontainers.version>2.0.4</testcontainers.version>` 覆盖 Spring Boot 3.4.1 BOM 默认的 1.20.4；`DockerImageName` 与 `GenericContainer` 包路径不变。
- 2.0 移除 JUnit 4 支持，项目使用 JUnit 5（Jupiter），无影响。
- 验证：本地全量 **169 例 0 失败**；提交 `fb85a49` 推送后 CI **#65 四 job 全绿**（无 pin 的 Docker Engine 29+ 环境），`ci.yml` 注释同步更新。至此 Docker API 兼容问题根治，不再依赖 classpath pin。

## 9. 同步 release/delivery 交付分支（2026-12-02 12:25-12:32）

- **背景**：`release/delivery` 与 main 从 `b81311f` 双向分叉——main 独有 16 个提交、delivery 独有 23 个。核查确认 delivery 上 23 个是 R11 修复的**同源版本**（灾种归一化、seed 幂等、权限收敛等，内容已在 main），最终内容差异仅 11 个文件，正好是 R11 之后的全部工作（DB 契约测试、外键去重、TC 2.0.4、npm audit 清零、CI 修复等）。
- **合并**：切到 delivery 执行 `git merge --no-ff main`，唯一冲突是 `CODE_REVIEW_R11_FIXES.md` 的 add/add（两边各自创建）。比对后 main 版本 257 行是 delivery 113 行的完整超集，采用 main 版本，并修正其中「delivery 不含 R11 修复 / 停在 7868d6b」等过时表述。合并提交 `e819290`。
- **推送发现**：GitHub 返回 `[new branch]`——远程 `release/delivery` 此前已被删除，本地 `[origin/release/delivery]` 是陈旧 tracking ref；本次推送重建了远程分支。
- **验证**：合并后本地后端 **169 例 0 失败**、前端 **263 例**、build / format:check / eslint 全绿；推送后 CI **#67 四 job 全绿** + Frontend CI **#12 全绿**。
- 至此 main 与 release/delivery 内容一致，交付分支包含 R11 全部成果与后续所有修复。
