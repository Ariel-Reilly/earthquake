# 技术债闭环记录（v1.8.0）

最后更新：2026-12-13

本轮把代码里**真实存在的 14 条 TODO 标记**逐条落地，而不是改成「已注释的 TODO」。
同时修掉了一个此前被静默掩盖的环境问题（`scipy` 包损坏导致 XGBoost / scikit-learn 不可用）。

> 口径说明：全仓库 `\bTODO\b` 精确匹配 19 处，其中前端 5 处是测试用的 `const TODO = ...`
> 变量名（注释门禁的误报回归样本），真实待办 14 条：后端 6、AI 7、前端 0。
> 另有 31 处 `XXX` 是占位符（`getXxx()`、`jti:xxx` 等），11 处「未实现」是刻意返回 501 的诚实
> 降级（训练任务下发、备份校验、资产访问申请、已废弃 Gap 接口），都不属于技术债。

## 一、后端（6 条）

| # | 原待办 | 落地方式 | 关键文件 |
|---|---|---|---|
| 1 | `SmsSender` 只有 mock | 接入可配置 HTTP 网关：配 `notification.sms.endpoint` 就真发，2xx 才算送达；未配则返回 `mockSuccess` + 明确原因 | `notification/channel/AbstractHttpGatewaySender.java`、`SmsSender.java` |
| 2 | `EmailSender` 只有 mock | 同上，走 HTTP 邮件网关（离线构建不能加 `spring-boot-starter-mail`） | `EmailSender.java` |
| 3 | `AppSender` 只有 mock | 同上，网关侧可对接极光/个推/FCM | `AppSender.java` |
| 4 | `SoundLightSender` 只有 mock | 同上；等级→声光模式（红=连续高音+红灯闪）保留在本地，不让网关猜 | `SoundLightSender.java` |
| 5 | `RuleEngineService.rollback()` 直接抛 `UnsupportedOperationException` | 新增 `rule_version` 快照表 + 实体 + 仓储；create/update/toggle 落快照，update 前补 `BACKFILL` 快照保证历史可回滚；回滚后版本号继续前进（不倒流），并落 `ROLLBACK` 快照记录来源版本；新增 `GET /api/rules/{id}/versions` | `ruleengine/entity/RuleVersion.java`、`repository/RuleVersionRepository.java`、`RuleEngineService.java`、`schema.sql` |
| 6 | `WarningService.resolveScope()` 硬编码「龙安镇/石桥镇/清河镇」 | 改查 `region` 表镇级行政区（真实为歌乐山镇 500106401、歇马镇 500109101、蔡家岗镇 500109102），异常时降级为只返回「全部」 | `warning/service/WarningService.java` |

四个渠道共用一个基类，避免四份重复的 HTTP 代码；请求体契约（`id/channel/target/title/content/timestamp/variables` + 渠道特有字段）写在基类注释里，任何厂商都能在网关侧对接。

## 二、AI 服务（7 条）

| # | 原待办 | 落地方式 | 关键文件 |
|---|---|---|---|
| 1 | `drift.py:230` 重训只返回假 jobId | 新增进程内任务注册表 `RetrainJobRegistry`，后台线程真跑 `train_xgboost.py`，返回可查询的 jobId | `app/training/retrain_jobs.py` |
| 2 | `drift.py:249` 状态是写死的 RUNNING/45%/Epoch 日志 | 改为读注册表真实状态：`QUEUED/RUNNING/SUCCEEDED/FAILED/SKIPPED` + 真实日志、返回码、脚本 JSON 结果；不存在返回 404 | `app/routers/drift.py` |
| 3-5 | `multimodal.py` 三个端点返回硬编码 87.5 分与编造描述 | 新增融合结果库（内存 + JSONL 落盘）：`fuse()` 每次落库，`insight`/`contributions` 读真实记录，无记录返回明确空态（不编分数） | `app/models/fusion_store.py`、`fusion_engine.py`、`multimodal.py` |
| 6 | `multimodal.py` `refresh` 不重算、`weights` GET/PUT 仅回显 | 权重按灾害类型持久化到 `models/fusion/weights.json`；`refresh` 复用上次模态输入**真正重算**，改权重后分数随之变化；未知模态 400 | `multimodal.py`、`fusion_store.py` |
| 7 | `sentinel.py:799/1177` 网格聚类 + 512×512 假设 | 改为 OpenCV 连通域分析（8 连通），坐标按输入图像真实尺寸归一化，返回质心；无 cv2 时回退网格法 | `app/routers/sentinel.py` |

`feedback` 的重训也切到同一注册表，返回 `job_id` 与 `status_url`，不再只能翻 stdout 日志。

## 三、前端（补入口，0 条 TODO）

前端没有 TODO 标记，但回滚能力此前**只有接口没有入口**：`ruleEngineService.js` 导出了
`rollbackRule()` 却没有任何调用方，等于死代码，用户在页面上看不到也点不到版本历史。

本轮补上最小可用入口（不新增页面，挂在现有规则列表里）：

| 改动 | 说明 |
|---|---|
| `services/.../ruleEngineService.js` | 新增 `getRuleVersions(id)`，与后端 `GET /rules/{id}/versions` 对应 |
| `components/rule/RuleList.vue` | 每行操作区新增「版本历史 / 回滚」按钮，右侧抽屉展示版本序列（版本号、变更类型、名称、操作人、时间）与「回滚到此版本」按钮；当前版本标注「当前版本」且不可点 |
| `components/rule/RuleList.vue` | 时间列与版本时间统一格式化为 `YYYY-MM-DD HH:mm`（原来直接显示 ISO 串） |
| `views/ai/RuleEnginePage.vue` | 修正文件头注释里的错误路由（`/dashboard/settings/rule-engine` → `/dashboard/rule-engine`） |

回滚按钮走 `confirm()` 二次确认，成功提示新版本号并刷新列表，失败把后端文案原样透出（例如「没有版本快照」）。

## 四、顺带修掉的两个真实缺陷（回滚上线时暴露）

1. **更新规则会清空 DSL 文本**：`applyRequest()` 末尾无条件 `rule.setDslText(request.dslText())`，
   前端只提交结构化条件时 `dslText` 为 null，于是刚由条件生成的表达式被覆盖成空，
   `rule.dsl_text` 与版本快照一起丢文本。改为「非空才覆盖」。
2. **DSL 生成与解析不对等**：条件 JSON 里的操作符是 `gt/lt/ge/le`（种子数据与老前端都是这套），
   `toDsl()` 原样输出 `gt`，而 `parseDsl()` 的正则只认 `> < >= <=`，且完全不处理括号与 `OR`
   （多条件一律按 AND）。结果是「页面显示的表达式读不回来」。修复：
   - `toDsl()` 输出前把 `gt/lt/ge/le/eq/ne` 归一成符号；
   - `parseDsl()` 改为递归下降：先按顶层 `OR` 切、再按 `AND` 切（AND 优先级更高），
     支持括号嵌套、剥外层括号、兼容 `&&` / `||`，并按词边界匹配避免把 `order_no` 里的
     `or` 当逻辑符；
   - 回滚时若历史快照没有 DSL 文本，从 JSON 条件重新生成，而不是把表达式清空。

## 五、注释门禁的豁免表清空（CI 会用到）

`scripts/quality/check-comments.mjs` 里原有 7 条 `ALLOWLIST`，用来豁免 drift / multimodal /
sentinel 那 7 处「已知待实现」。这 7 处本轮已实装，条目全部失效——而 `--selfcheck` 的契约是
「豁免条目必须命中，否则失败」，所以不清理会直接把 CI 的 `Comment gate selftest` 打红。

处理方式：

- 真实豁免表改为默认空，`LEGACY_SAMPLE_ALLOWLIST` 仅作 selftest 的样例数据保留；
- 新增 `QC_ALLOWLIST=<json 路径>` 注入点，selftest 的「缺失文件 / 重复命中 / 7-7 命中」三个用例
  改用 fixture 注入，不再依赖真实仓库还剩几条 TODO；
- 结果：`node scripts/quality/check-comments.mjs --selfcheck` → `OK`，exit 0；
  `check-comments.selftest.mjs` → 19 passed / 0 failed。

## 六、配置项

```yaml
notification:
  sms:        { enabled, endpoint, api-key, signature, timeout-ms }
  email:      { enabled, endpoint, api-key, from, timeout-ms }
  app:        { enabled, endpoint, api-key, timeout-ms }
  soundlight: { enabled, endpoint, api-key, timeout-ms }
```

对应 `.env` 变量：`NOTIFICATION_{SMS,EMAIL,APP,SOUNDLIGHT}_{ENDPOINT,API_KEY}`。全部留空 = 演示发送。

AI 侧目录可用环境变量覆盖：`AI_FUSION_DIR`（默认 `ai-service/models/fusion`）。

## 七、验证记录（2026-12-13 实测）

- **通知渠道**：起本地假网关（127.0.0.1:9911）后配置 `NOTIFICATION_SMS_ENDPOINT`，`POST /api/notification/test` 返回 `SUCCESS`，网关收到完整 JSON 与 `X-Api-Key: demo-key-123`；不配 endpoint 时返回 `MOCK_SENT` +「未真实投递」文案。
- **规则回滚**：R001 `v1(BACKFILL) → v2(UPDATED) → 回滚到 v1 得到 v3(ROLLBACK, source=1)`，名称/等级/DSL 全部还原；R002 复验 `v1..v4`，回滚后名称与表达式回到 v1 内容、版本号继续递增。
- **DSL 往返**：更新请求不带 `dslText` 时 `rule.dsl_text` 保留为 `(rainfall_24h > 80 AND displacement_rate > 5)`（修复前为 `null`）；该文本可被 `parseDsl` 解析回同构条件树。
- **解除范围**：返回「全部/歌乐山镇/歇马镇/蔡家岗镇」。
- **多模态**：`fuse` 67.7 分 → `insight` 读回同分 → PUT 权重 → `refresh` 48.7 分（真实变化）→ 权重落盘。
- **重训**：任务 `SKIPPED`，原因「可用训练样本过少 (0<50)：真实样本需携带 device_metric 特征快照，当前跳过 174 条无特征反馈」；不存在任务返回 404。
- **前端页面**：`/dashboard/rule-engine` 列表每行可见「版本历史 / 回滚」；抽屉显示 R002 的 v4(回滚·自 v1)/v3(更新)/v2(更新)/v1(历史补录) 与操作人、格式化时间，当前版本标注且无回滚按钮。
- **测试**：后端 257 全过；AI `140 passed / 4 skipped`；前端 `381 passed`（43 文件）+ eslint / stylelint / SFC 校验全通过。

## 八、边界与未做

1. **没有真实厂商凭据**：短信/邮件/推送/声光只做到「配置驱动 + 有网关就真发」，没有接入真实厂商账号，因此线上对外投递仍需你填 endpoint 与 key。
2. **重训真实样本为 0**：`feedback` 里 174 条反馈都不带 `factors` 特征快照，脚本按设计拒绝用合成数据训练。要让重训真正产出模型，需要反馈提交时带上 `displacement_rate/rainfall_24h/crack_width` 等实测值。
3. **任务表是进程内的**：服务重启或多副本部署会丢任务记录，代码注释里已标注，需要时换 Redis/DB 队列。
4. **`rule_version` 需要建表**：`schema.sql` 已加入，本地库已执行；其他环境需按 `schema.sql` 初始化或手工建表。
5. **1 个真实的 skill 缺口保留**：`sentinel` 的连通域只做矩形包围盒 + 质心，没有做凸包/多边形轮廓（当前 API 契约只接受矩形热点）。
6. **回滚 UI 只做了最小版**：抽屉里能看版本差异的名称/等级/时间，但没有逐字段 diff 与「预览将变成什么」；回滚依赖浏览器原生 `confirm()`，没有自定义确认弹窗。

## 九、环境修复：scipy 损坏导致 AI 模型「静默降级」

排查重训时发现 `.venv` 里的 `scipy` 是**损坏安装**：包内子目录被改名为 `~dimage`、`~parse`
且顶层缺 `__init__.py`，表现为 `import scipy` 成功但 `scipy.sparse` 不存在。连锁后果：

- `xgboost` / `sklearn` 无法导入 → 启动日志一直打印「xgboost 未安装，降级为加权融合」；
- `FusionRiskModel`、`ComprehensiveRiskModel v2`、`AnomalyDetector` 全部走降级路径。

修复：`pip install --force-reinstall --no-deps scipy==1.13.1`（与 numpy 1.26.4 兼容；1.18 要求 numpy≥2.0 会再次失败）。

修复后启动日志变为：`[FusionRiskModel] 模型加载成功 ... (objective=reg:squarederror)`、
`[AnomalyDetector] 模型加载成功`，AI 测试从 `123 passed / 7 skipped` 变为 `140 passed / 4 skipped`。

> 注意：修复后 XGBoost 真实参与打分，融合分数会与之前「加权降级」结果不同——这是修复，不是回归。