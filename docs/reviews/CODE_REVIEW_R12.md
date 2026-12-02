# DisasterGuard 代码复审报告 R12

- **审查对象**：`main@671a790`（R11 全链路 + 三项残留 + DB 回归测试 + 重复外键去重 + Testcontainers 2.0.4 + 交付分支同步后的当前状态）
- **审查时间**：2026-12-02
- **审查方式**：dg-code-review 流程全量复审（后端 → 前端 → ai-service/compose/CI/scripts），三层并行深度扫描 + 逐条原文核对 + 门禁实测
- **结论**：**P0=0 / P1=9 / P2=8**。无阻断级问题；9 项 P1 均为可静态复现的鉴权越权、审计伪造、状态机绕过或"失败伪装成功"，建议按本报告分批修复。

## 0. 门禁基线（审查开始时实测）

| 门禁 | 结果 |
|---|---|
| `bash ../scripts/audit/mvn.sh clean compile` | BUILD SUCCESS |
| `check-missing-imports.mjs`（340 个 Java 文件） | 缺失 import 0 |
| `check-endpoint-parity.mjs`（后端 345 / 前端 227） | 疑似孤儿 5（均为 `satelliteCompareApi.js` 的 ai-service 代理路径，已登记 KNOWN_GAPS，非新增） |
| `check-broken-imports.mjs`（185 文件） | 断链 0 |
| `check-timer-leaks.mjs` | 全部 setInterval 有清理 |
| CI 最近一次 | main #70 四 job 全绿 |

## 1. P1（严重，建议本轮修复）

### P1-1　登录未知/禁用用户返回 HTTP 500 且构成用户枚举
- **位置**：`AuthController.java:56`、`DbUserDetailsService.java:62,74`、`GlobalExceptionHandler.java:120-126`
- **证据**：`loadUserByUsername()` 对不存在/禁用用户抛 `UsernameNotFoundException`，`login()` 未捕获，全仓无对应 `@ExceptionHandler`，落到 `handleUnexpectedException` → 500「系统繁忙」；密码错误分支却是 401。
- **影响**：错误状态码差异暴露账号是否存在；运维看到 500 误判为系统故障。
- **修复**：`GlobalExceptionHandler` 增加 `@ExceptionHandler(UsernameNotFoundException.class)` → 401 统一文案，或在 `login()` 内捕获后 `ApiResponse.fail(401, "用户名或密码错误")`。

### P1-2　数据源启停写操作只要求 `datasource:view`，运维角色可越权写入
- **位置**：`DataSourceController.java:150-165`（`:151` 注解）
- **证据**：`toggle()` 写 `status`/`lastSyncAt`/`updatedAt` 并 `repository.save(ds)`，注解却是 `hasAuthority('datasource:view')`；同文件 `:113` 的更新用 `datasource:edit`。`data.sql:520` 把 `datasource:view` 授予 `maintenance`，而 `datasource:edit` 只授予 ai_engineer 等。
- **影响**：maintenance 可 `POST /api/datasources/{code}/toggle` 把数据源置 `DISCONNECTED`，破坏采集链路。
- **修复**：注解改 `hasAuthority('datasource:edit')`，同步核对前端按钮权限映射。

### P1-3　事件转派只要求 `confirmation:view`，绕过 `confirmation:transfer`
- **位置**：`SignController.java:90-97`、`SignService.java:127-136`
- **证据**：`transfer()` 落库 `event_transfer`（含 fromUser/toUser/reason），注解是 `confirmation:view`；同语义的 `ConfirmationQueueController:293` 用 `confirmation:transfer`。`data.sql:330` 给 `emergency_commander` 授予 `confirmation:view`，但 `confirmation:transfer` 只授予 attendant/expert。
- **影响**：emergency_commander 可越权转派确认任务。
- **修复**：注解改 `hasAuthority('confirmation:transfer')`。

### P1-4　审批决策直接写库绕过状态机，可"复活"已关闭预警
- **位置**：`ApprovalCenterController.java:175-195`
- **证据**：`decide()` 仅 `findById → setStatus("已确认"/"已忽略") → save`，无终态校验、无 `transitionUnifiedEvent`；其余所有写路径（`WarningService.confirm/dispatch/close/dismiss/resolve/update`）均推状态机。
- **影响**：对 `status=已关闭` 的预警 `POST /api/approvals/{id}/decide {"decision":"approve"}` → 预警回到「已确认」、`closedAt` 被重写，而 `unified_event` 仍停在旧态，待办中心与预警列表口径相反。
- **修复**：委托 `WarningService.confirm(id)` / `dismiss(id, operator)`（或抽公共 `changeStatus` 复用 `triggerForStatus()`），加终态拒绝（409）+ `@Transactional`。

### P1-5　解除预警信任请求体 `resolvedBy`，可伪造操作人审计
- **位置**：`WarningController.java:189-191`、`WarningService.java:303,314`
- **证据**：`resolvedBy` 从 body 读取，非空即作为 `operator` 传入 `resolve()`，写入 `warning.closedBy` 与日志。MEMORY §三明确「操作人一律取 `Authentication#getName()`」；`ApprovalCenterController.currentUsername()` 等均遵守。`resolvedBy` 全仓前端零引用，是纯伪造通道。
- **影响**：`POST /api/warnings/{id}/resolve {"resolvedBy":"admin"}` → 库里 `closed_by=admin`，与实际操作者无关。
- **修复**：删除 `resolvedBy` 读取，固定用 `currentOperator()`；兼容旧参数则忽略并记 WARN。

### P1-6　分页参数未校验，单请求可打成 500（12+ 处）
- **位置**：`WarningDeliveryController.java:138-145`、`ApprovalCenterController.java:139-144`、`HazardService.java:70-72` 等共 12 处；另 `RuleEngineService.java:372-374`、`NotificationService.java:81`
- **证据**：`(safePage-1)*safeSize` 用 int 乘法未钳上界，`page=2147483647,size=20` 数学值溢出为 -40 → `subList(-40,…)` 抛 `IndexOutOfBoundsException` → 500；`PageRequest.of(page-1,size)` 未校验时 `page=0`/`size=0` 抛 `IllegalArgumentException` → 500。
- **影响**：任意认证用户可用单个请求触发 500。
- **修复**：钳上界用 `long` 计算后 `Math.min`；统一 `PageRequest.of(Math.max(page,1)-1, Math.min(Math.max(size,1),200))`；抽公共分页工具替换重复代码。

### P1-7　CI 的 ai-service job 从不执行 pytest，123 个契约测试无回归门禁
- **位置**：`.github/workflows/ci.yml:128-166`
- **证据**：job 名 `AI Service (Python syntax check)`，步骤只有 AST 解析 + `py_compile`，无 pytest。`ai-service/tests/` 有 13 个测试文件，R11 实测 `pytest tests -q` = 123 passed / 7 skipped，覆盖 feedback 落库、漂移、模型契约、adaptive norm 确定性。
- **影响**：R11 修好的 objective 映射、漂移 `available=false` 语义、`SCORING_USES_ADAPTIVE_MAX=False` 回归时 CI 仍全绿。
- **修复**：加 `pip install -r requirements.txt`（或轻量测试依赖子集）后 `pytest tests -q`；至少纳入 `test_model_contract.py` / `test_drift_monitor.py` / `test_adaptive_norm_determinism.py` / `test_feedback_store.py`。注意 pytest 会写 `feedback.jsonl`，需 `git restore` 或隔离输出路径。

### P1-8　移动指挥页状态词表与后端不一致，发布/解除按钮永不渲染
- **位置**：`frontend/src/views/mobile/MobileCommandPage.vue:92-98,114-118,208,270-271,281-282,467,472`
- **证据**：后端 `WarningService.toDto()` 下发中文状态（待确认/已确认/处理中/已解除/已忽略/已关闭），模板却用 `w.status === 'draft'` / `'published'` 判断按钮；`quickPublish` 写 `warning.status="published"`、`quickResolve` 写 `"resolved"`（后端不存在的值）。R11 P2-9 只修了等级颜色，未覆盖状态判断这一功能后果。
- **影响**：`/mobile` 预警卡片的"立即发布/解除预警"按钮完全不渲染，功能静默失效；"发布"实际调 `/dispatch`，语义被放大成派发。
- **修复**：用统一状态归一化把后端中文状态映射为规范值；按钮基于真实值域判断；本地状态以后端 DTO 为准，不硬写 `published/resolved`。

### P1-9　批量分析全部失败仍提示"所有灾害点已分析完成"
- **位置**：`frontend/src/views/ai/AiInsightPage.vue:87-102`
- **证据**：循环内每个异常被 `catch (_e) { /* 继续 */ }` 静默吞，不累计失败数；循环结束无条件 `emit('notify', "所有灾害点已分析完成")`。`disasterAssessment` 在 HTTP 非 2xx 或 `code!=0` 时抛错。
- **影响**：AI 服务未启（8001 常不启、`AI_SCHEDULER_ENABLED` 默认 false）时点批量分析，页面照样弹成功提示，属"接口失败显示成功"假状态。
- **修复**：统计 success/fail，失败时提示"成功 N 个，失败 M 个"并给首个失败原因，全失败提示失败，仅全成功才提示完成。

## 2. P2（中轻微）

### P2-1　`WarningController.stats` 硬编码终态字面量（R11 收敛漏网）
- **位置**：`WarningController.java:106-108`
- **证据**：同方法 `:102` 用 `WarningStatus.TERMINAL`，`:106-108` 却用三个裸字符串「已关闭/已解除/已忽略」求和。常量改名会静默归零且编译无感。
- **修复**：遍历 `WarningStatus.TERMINAL` 累加。

### P2-2　AI 全量刷新把 N 次远程推理包进单个 JPA 事务
- **位置**：`AiInsightService.java:79-99,115-136,316-318`
- **证据**：两个 `refreshAll` 方法 `@Transactional`，循环内逐个 `aiClient.disasterAssessment(req)`（单次约 27.6s），再 `save`；调度与手动入口可并发。
- **影响**：N 个灾害点 → 事务持续 N×秒级，持有 JDBC 连接与行锁；并发运行有覆盖风险。
- **修复**：移除方法级 `@Transactional`，下沉到单条 `analyzeOnePersist`（经代理调用）；手动全量刷新加互斥锁。

### P2-3　资源指派返回"分配成功"但不落库，专用权限码从未使用
- **位置**：`ResourceController.java:213-243`
- **证据**：方法只校验参数后拼 Map 返回"资源分配成功"，全程无 `repository.save`；`resource:assign`（`data.sql:189`）全仓 0 引用，端点用 `resource:view`（maintenance 有）。前端 `ResourceDispatchPage.vue:239` 调用并展示成功。
- **影响**：分配是假的，刷新即丢；运维角色可执行。
- **修复**：真正落库（资源↔任务关联）并改 `resource:assign`；若暂不实现，按诚信口径返回 501 或带 `mock:true`，不伪装成功。

### P2-4　账户安全端点把全部用户的会话/登录历史/审计返回给 `settings:view`
- **位置**：`AccountSecurityController.java:208-215,180-200,229-243`
- **证据**：三处均 `repository.findAll()` 无用户维度过滤；接口语义是"当前账户"。`settings:view` 除 admin 外还授予 attendant/expert/maintenance。
- **影响**：这些角色可读所有人 IP、位置、登录时间、审计条目。
- **修复**：取 `Authentication#getName()` 按 username 过滤；或收紧到 admin-only 权限码。

### P2-5　生产配置校验 E06 用 `||`，弱 MinIO AccessKey 可被无关变量掩盖
- **位置**：`scripts/delivery/prod-config-check.mjs:98-99`
- **证据**：`!isPlaceholder(get('MINIO_ROOT_USER')) || !isPlaceholder(get('MINIO_ACCESS_KEY'))`，而 `docker-compose.prod.yml` 只消费 `MINIO_ROOT_USER` 作 access key，`MINIO_ACCESS_KEY` 根本未被引用。
- **影响**：往 `MINIO_ACCESS_KEY` 填强值、保留 `MINIO_ROOT_USER=disasterguard` 时 E06 报绿，但生产 MinIO access key 仍是公开弱值。
- **修复**：只校验实际生效的 `MINIO_ROOT_USER`，去掉 `||` 分支。

### P2-6　`oneclick-fix.mjs` 的 srcDir 指向不存在的 `scripts/src`
- **位置**：`scripts/fix/oneclick-fix.mjs:11-12,28`
- **证据**：`path.resolve(__dirname,'..','src')` = `<repo>/scripts/src`，实测不存在（真实路径 `frontend/src`），`walk()` 首行 `fs.readdirSync` 必抛 ENOENT。
- **影响**：脚本完全不可用，被当交付修复流程一环时会误导运维。
- **修复**：改 `path.resolve(__dirname,'..','..','frontend','src')`，`walk()` 入口加存在性检查。

### P2-7　反馈 JSONL 落盘失败被静默吞掉
- **位置**：`ai-service/app/models/feedback_store.py:83-90`
- **证据**：`_append_to_disk()` 的 `except OSError: pass`，模块无 logging。该 JSONL 是"人工复核→训练样本"链唯一持久化来源。
- **影响**：只读卷/磁盘满/权限错误时，`POST /api/ai/feedback` 仍返回成功但反馈永久丢失，无人知晓。
- **修复**：`import logging`，`except OSError as e: logger.error(...)`；响应带 `persisted` 标记。

### P2-8　批量评分端点静默吞单点异常，全失败时表现为"0 个风险点"
- **位置**：`ai-service/app/routers/disaster_assessment.py:265-267,641-644`
- **证据**：两处 `try: result=model.score(...) / except Exception as exc: continue`，模块未定义 logger，响应无 `failed_count`。
- **影响**：模型全崩时返回 `results=[]`、`detected_count=0`，前端按"区域内无风险"渲染，以正常空结果掩盖故障。
- **修复**：加 `logger`，except 记录；响应模型加 `failed_count`，前端区分"无风险"与"推理失败"。

## 3. 验证为正确的部分（非只报问题）

- **鉴权覆盖面**：`AiController`（含全部写端点）、`TodoCenterController`、`WarningDeliveryController`、`ApprovalCenterController`、`HazardController` 端点均有方法级 `@PreAuthorize`；`SentinelCompareController` 类级 `@PreAuthorize("hasAuthority('satellite:view')")` 正确（扫描器短名误报已人工排除）。
- **注入/Optional**：所有 `@Query(nativeQuery=true)` 用命名参数；`AnalyticsController.buildSeries()` 表名/列名来自唯一硬编码调用；`Optional.get()` 均在 `isPresent()` 分支内。
- **状态机**：除 P1-4/P1-8/P2-1 外，其余写路径均走 `WarningStatus` / `EventState` 常量与 `transitionUnifiedEvent`；R11 收敛有效。
- **前端时区**：所有预警时间均经 `formatWarningTime(w)` 从 `triggeredAt` 按浏览器本地时区格式化，未发现直接渲染后端 UTC `time` 快照。
- **前端权限**：`routePermissionMap` 51 个权限码全部存在于 `ROLE_PERMISSION_MAP`，差集为空。
- **轮询/WS**：`startRealtimeSync` 先停旧实例，各页面定时器配对清理，`useWarningAlarm` 有基线登记防吞。
- **ai-service 降级**：模型文件/依赖/objective 不支持时均正确 `mock:true` 降级，无伪造检测框；漂移端点 `available:false` 语义保持。
- **compose/Dockerfile**：dev/prod 端口、健康检查、`:?` fail-fast、`!override` 卷替换、profile 隔离与 `.env` 变量名一致。

## 4. 遗留问题确认（已登记，非本轮新问题）

- KNOWN_LIMITATIONS L-01~L-22（ai-service 501 桩、训练任务、mock 数据、L-21 送达率统计、L-22 前端直连 8001 等刻意边界）。
- R11 归档 D1：`schema.sql` `mode:always` + 幂等迁移维持原样（改 `never` 会让冷启动建不出表），Flyway/Liquibase 版本化迁移属独立迭代。
- 前端 knip 剩余 15 组零引用导出（刻意保留的领域服务接口面）。

## 5. 提交拆分建议

1. **A（安全/审计 P1）**：P1-1 登录 500、P1-2 数据源越权、P1-3 转派越权、P1-4 审批绕过状态机、P1-5 resolvedBy 伪造。
2. **B（可用性/门禁 P1）**：P1-6 分页溢出、P1-7 CI pytest。
3. **C（前端 P1）**：P1-8 移动指挥状态词表、P1-9 批量假成功。
4. **D（P2 清理）**：P2-1 终态、P2-3 资源指派、P2-4 账户安全、P2-5 prod-check、P2-6 oneclick、P2-7/8 AI 异常可观测性。
5. **E（P2-2 事务重构）**：已按 `c18f34b` 落地（TransactionTemplate + 三入口互斥 + 8 例测试），详见 6.3。

每批合并后跑门禁四件套 + 全量测试 + CI，最后统一归档。

---

## 6. 修复归档（2026-12-02 当日全部完成）

| 批次 | 提交 | 内容 | 门禁 |
|---|---|---|---|
| 报告 | `4c687ef` | 本报告落盘 | CI #71 全绿 |
| A | `79cbcc4` | 5 项鉴权/审计 P1（登录 401、数据源 edit、转派 transfer、审批走状态机+终态 409、resolvedBy 忽略） | 编译成功、全量 169 例 0 失败、CI #72 全绿 |
| B | `3f34e78` | 分页溢出（Pagination 工具类，14 处内存分页 + 4 处 PageRequest）、CI AI pytest 门禁（requirements-test.txt，36 例）、前端状态词表/批量假成功、终态 P2 | 后端 169 / 前端 263 / build / eslint / format 全绿、CI #73 四 job 全绿（**AI pytest 门禁首次在 CI 通过**） |
| D | `d219a22` | 4 项 P2（prod-check `\|\|`、oneclick srcDir、feedback_store 日志、batch `failed_count`） | AI 全量 126 passed / 4 skipped、CI #74 四 job 全绿 |
| E | `c18f34b` | P2-2 AI 全量刷新长事务拆分 + 三入口互斥（见 6.3） | 全量 177 例 0 失败（+8 例事务边界测试） |

**本轮共修 16 项（9 P1 + 7 P2），CI #71→#74 及后续 E 批全绿。**

### 6.1 未在本次修复、登记独立迭代（0 项）

R12 全部 17 项已闭环：P2-2 见 6.3，P2-4 见 6.5，P2-3 见 6.6。

### 6.3 P2-2 已修复（E 批 `c18f34b`）

原判断"需独立评估"成立，但拆解后发现**不涉及数据模型改造**，可以单独干净修复，故补齐：

| 改造点 | 做法 |
|---|---|
| 事务边界 | 移除 `refreshAll`/`refreshAllNow`/`refreshOne` 的方法级 `@Transactional`，注入 `PlatformTransactionManager` 构造 `TransactionTemplate`；远程推理在事务外，只有 `persistOne` 落库走独立短事务 |
| 并发入口 | 三入口（cron / 手动 / 启动预热）共用 `ReentrantLock`：调度重叠时跳过本轮并记日志，手动入口 `tryLock` 失败返回 409 |
| 缓存时序 | `riskEnricher.invalidate()` 从 `persistOne`（事务内）移到 `analyzeOne`（提交后），避免回滚后白清缓存 |

**为什么不用自调用代理方案**：报告原建议"下沉到 `analyzeOnePersist` 并注意自调用需经代理"，但类内 `this.xxx()` 不经过 Spring 代理，要靠自注入或 `AopContext` 才能生效。`TransactionTemplate` 是编程式事务，无代理依赖、边界显式可见，更符合"单条落库"这种细粒度语义。

**测试守护（8 例，`AiInsightTransactionalBoundaryTest`）**：
- `InOrder` 断言 `aiClient.disasterAssessment` 早于 `txManager.getTransaction`、`save` 在其后、`commit` 收尾
- 真实两线程并发：第二路 `refreshAllNow` 抛 409，调度路径跳过且 `findAll` 只调 1 次
- 远程失败时不开事务、不落库、不失效缓存
- 反射断言三个批量入口**不得**带 `@Transactional`（单元测试不经过代理，只能这样锁住方法级回归）

**测试有效性已实证**：把 `analyzeOne` 临时改回"事务包裹远程调用"后，`remoteCallHappensOutsideTransaction` 与 `remoteFailureSkipsTransaction` 立即转红；恢复后转绿。


### 6.2 验证要点（历史教训复用）

- AI 契约测试在隔离 venv（Python 3.13）实测过：顶层只依赖 pytest/numpy/pydantic/fastapi/httpx/aiohttp/python-multipart/Pillow，torch/sklearn/xgboost 均为函数内懒加载 → CI（Python 3.11）不需装 GB 级依赖即可跑 36 例契约测试。
- `numpy` 用范围版本 `>=1.26,<3` 而非硬 pin 1.26.4：后者在 Python 3.13 无 wheel 会编译失败，CI 3.11 与本地 3.13 需兼容。
- `Pagination.fromIndex` 用 long 计算再 `Math.min`，从根上消除 `(safePage-1)*safeSize` 的 int 溢出（R12 P1-6 涉及 14 处内存分页 + 4 处 PageRequest）。

### 6.4 角色界面一致性修复（`7673a3a`，用户反馈「不要出现当前角色无权限」）

**问题**：账号安全页存在三层权限码漂移 —— 路由要 `profile:edit`、前端整页门控要 `settings:view`、后端 4 个读接口也要 `settings:view`。`emergency_commander` 与 `ai_engineer` 的权限表里没有 `settings:view`，因此**能进菜单、进去即整页「当前角色无权访问此页面」，且四个数据接口全 403**。

这是 R11 P1-A5「路由从 settings:view 改为 profile:*」时的漏网：路由改了，页面门控与后端接口没跟着改。

| 位置 | 旧值 | 新值 | 原因 |
|---|---|---|---|
| `AccountSecurityController` 4 个读接口 | `settings:view` | `profile:view` | 该页语义是「当前账户」，不是系统设置 |
| `AccountSecurityController` 4 个写接口 | `settings:edit` | `profile:edit` | 同上 |
| `AccountSecurityPage.vue` canView + 提示文案 | `settings:view` | `profile:view` | 与路由/后端对齐 |
| `NotificationChannelsPage.vue` 新增/配置/删除 | `notice:view` | `notice:edit` | 写操作用只读码，commander 可见按钮但点击 403 |
| `ResourceDispatchPage.vue` 分配按钮 | `resource:assign` | `resource:view` | 后端 `/resources/assign` 实际只要 `resource:view`，旧值过严使 maintenance 看不到按钮 |

**诊断方法**（可复用）：用 vitest 在真实模块环境 `import router` + `auth.js`，遍历「7 角色 × 菜单路径」，交叉校验 `canAccessPath` → 路由 name → `routePermissionMap` → `ROLE_PERMISSION_MAP`。结果：路由级 0 处权限码缺失，23 项"无对应 name"均为 redirect 或参数化路径（非 403）。据此把排查下推到**页面级门控**与**后端接口级**，才定位到账号安全这条三层漂移。

**验证**：
- 新增 `tests/roleMenuConsistency.spec.js` 6 例，锁定菜单×路由×页面门控三方一致；已实证注入旧码会立即转红。
- 真机：7 角色登录后调用 `/api/account/{security,login-history,sessions,audit}` **全部 200**；核心模块接口无 403。
- 门禁：后端 177 例、前端 269 例、build/eslint/format 全绿，CI 见后续 run。

### 6.5 P2-4 已修复：账号安全数据按人隔离（`07273e5` 后端 + `b38ee9d` 前端）

原判断「需数据模型改造」成立，但改造量比预估小：三张表结构是 `id + payload(jsonb)`，
只需加一个真列 `user_id`，不需要拆表或重构 DTO。

**可见范围裁决**

| 身份 | 范围 |
|---|---|
| `admin` / `system_admin` | 全局；可传 `userId` 只看某人 |
| 其余角色（含 commander / expert） | 强制只看自己 |
| DEV 内存 fallback 账号（库中无记录） | 返回空，**绝不退化成「不过滤」** |
| `user_id IS NULL` 的存量演示数据 | 一律不返回（保留在库可审计） |

**DB**
- 三表新增 `user_id BIGINT` + 三个索引；`schema.sql` 用 `ADD COLUMN IF NOT EXISTS` 兼容老库
- 独立脚本 `backend/migrate_account_security_user_id.sql`：只做结构变更，不动数据

**后端**
- 新增 `CurrentUser`：`username()` / `userId()` / `roleCode()` / `isGlobalSecurityViewer()`，
  并提供 `sessionIdOf(token)`（SHA-256 前 24 位）供登录、当前会话标记、登出三处共用
- 4 个读接口按身份过滤；撤销会话校验归属，越权按 404 处理（不泄露存在性）
- `/security` 改为返回当前登录者真实姓名/邮箱/手机号（脱敏），不再硬编码 admin
- 登录成功/失败写入登录历史、成功登记会话、登出删除会话 → 页面不再只有种子数据

**种子策略调整（对原方案的改进）**
原方案建议「彻底废弃演示数据」，但那样演示交付时该页会全空。改为：
为 7 个真实用户**各生成** 2 条历史 / 1 个会话 / 2 条审计，归属各自 `user_id`。
隔离依旧真实（每人只看到自己的），同时保住演示可用性；存量无主数据保持 NULL 不展示。

**前端（顺带修掉 4 处既有契约错配）**
真实数据接入后，这些错配会全部暴露成空页/错值：
1. `/account/security` 返回扁平结构，页面读 `data.profile` → 姓名邮箱永远 `—`
2. 登录历史读 `row.time`，后端是 `loggedInAt` → 时间列永远 `—`
3. 会话读 `sessions.value.records`，后端返回 `List` → 页签永远空
4. 审计读 `row.type`/`row.time`，后端是 `action`/`timestamp`；筛选项传枚举而后端按中文 `action` 匹配 → 筛选永远空

另加：全局视角提示条、三张表在管理员视角下显示「账号」列、空状态说明「升级前记录已归档」。

**验证**
- `AccountSecurityIsolationTest` 8 例（真实 PG + 真实登录 + 安全过滤链）：普通角色只见自己、
  管理员见全部、NULL 归属不返回、越权撤销 404、`current` 标记、安全设置返回本人
- 测试有效性已实证：临时让普通角色读全表，`attendantSeesOnlyOwnLoginHistory` 立即转红
- 真机迁移：7 用户各得 2/1/2 条归属数据；旧数据 2/5/5 条保留为 legacy（迁移前已备份）
- 7 角色实测：普通角色各 3 条历史均属自己、2 会话、2 审计；admin / sysadmin 看到全部 7 个账号
- 后端 185 例、前端 270 例全绿

**遗留**：会话记录随登录累积（每次登录一条，登出删除）。多设备场景合理，但若长期运行
可加「保留最近 N 条」的清理策略。

### 6.6 P2-3 已修复：资源指派真实落库（`4e71335`）

现场比报告描述的更严重——不只是「不落库」：

- 后端读 `taskCode`，前端传 `hazardCode` → **点一次「一键指派」直接 400「缺少参数 taskCode」**
- 即使参数对上，也只拼 Map 返回「资源分配成功」，全程无 `save`
- `/resources` 返回英文枚举 `AVAILABLE/DEPLOYED`，前端表格与筛选都用中文（可用/已派出）
  → 状态列显示英文、筛选永远空、「已派出」按钮禁用判断失效
- `resource:assign` 权限码从未被后端使用，`maintenance`（派出执行者）也没有该码

**改造**

| 层 | 内容 |
|---|---|
| DB | 新增 `resource_assignment`（resource_id / hazard_code / priority / note / operator / assigned_at / status / released_at）+ 3 索引；迁移脚本 `migrate_resource_assignment.sql` |
| 后端 | `/assign` 真正落库并同步 `resource.status=DEPLOYED`；改派把旧记录置 `RELEASED`（保留调度审计链）；操作人取服务端身份，不采信请求体；新增 `POST /resources/{id}/release`，无其它生效指派时资源回到 `AVAILABLE` |
| 接口契约 | `/resources` 返回中文 `status` + `statusCode` + `currentTask`；状态筛选同时接受中文与枚举 |
| 权限 | `/assign`、`/release` 改用 `resource:assign`；`PermissionRegistry`、`data.sql`、前端 `ROLE_PERMISSION_MAP` 三处同步给 `maintenance` 授权 |
| 前端 | 「一键指派」按钮权限码改为 `resource:assign` |

**验证**
- `ResourceAssignmentIntegrationTest` 5 例（真实 PG + 真实登录）：落库、列表中文状态与 `currentTask`、
  改派只留一条生效、释放回可用、无权限角色 403
- 测试有效性已实证：注释掉 `save` 后 4 例立即转红
- 真机：fieldops 指派 → 列表「已派出」+ `currentTask`；改派 GS-001→GS-002；释放 → 「可用」；expert 指派 403
- 后端 190 例、前端 271 例全绿

**副产品**：`resource:assign` 从「定义了但从未使用」变成真正生效的权限码，
`maintenance` 也因此恢复「一键指派」按钮（此前被更严的前端判断挡住）。
