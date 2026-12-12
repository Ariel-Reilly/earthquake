package cn.disasterguard.ruleengine;

import cn.disasterguard.common.api.Pagination;
import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.common.api.PageResponse;
import cn.disasterguard.notification.dto.NotificationRequestDto;
import cn.disasterguard.notification.NotificationRouter;
import cn.disasterguard.ruleengine.dto.*;
import cn.disasterguard.ruleengine.entity.FieldDict;
import cn.disasterguard.ruleengine.entity.Rule;
import cn.disasterguard.ruleengine.entity.RuleExecutionLog;
import cn.disasterguard.ruleengine.entity.RuleVersion;
import cn.disasterguard.ruleengine.repository.FieldDictRepository;
import cn.disasterguard.ruleengine.repository.RuleExecutionLogRepository;
import cn.disasterguard.ruleengine.repository.RuleRepository;
import cn.disasterguard.ruleengine.repository.RuleVersionRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.*;

/**
 * 规则引擎服务
 * 
 * 【时序修复】规则缓存加载延迟到 @PostConstruct，确保 RuleInitializer (@Order(1) CommandLineRunner)
 * 已经先行插入演示规则到数据库，避免加载空规则集。
 */
@Service
public class RuleEngineService {

  private static final Logger log = LoggerFactory.getLogger(RuleEngineService.class);

  private final RuleRepository ruleRepository;
  private final RuleExecutionLogRepository logRepository;
  private final FieldDictRepository fieldDictRepository;
  private final RuleCompiler compiler;
  private final RuleEvaluator evaluator;
  private final NotificationRouter notificationRouter;
  private final ObjectMapper objectMapper;
  private final ApplicationEventPublisher eventPublisher;

  /**
   * 规则管理页 ↔ 预警引擎 的桥（R10 P1-5）。
   * 页面写 rule 表，预警读 warning_rule；没有这个桥，页面改阈值对预警零影响。
   */
  private final WarningRuleSyncService warningRuleSyncService;

  /** 规则版本快照，支撑回滚到历史版本（v1.8.0）。 */
  private final RuleVersionRepository ruleVersionRepository;

  // 缓存已编译的规则
  private volatile Map<Long, RuleCompiler.ConditionNode> compiledRules = new HashMap<>();

  public RuleEngineService(
      RuleRepository ruleRepository,
      RuleExecutionLogRepository logRepository,
      FieldDictRepository fieldDictRepository,
      RuleCompiler compiler,
      RuleEvaluator evaluator,
      NotificationRouter notificationRouter,
      ObjectMapper objectMapper,
      ApplicationEventPublisher eventPublisher,
      WarningRuleSyncService warningRuleSyncService,
      RuleVersionRepository ruleVersionRepository) {
    this.ruleRepository = ruleRepository;
    this.logRepository = logRepository;
    this.fieldDictRepository = fieldDictRepository;
    this.compiler = compiler;
    this.evaluator = evaluator;
    this.notificationRouter = notificationRouter;
    this.objectMapper = objectMapper;
    this.eventPublisher = eventPublisher;
    this.warningRuleSyncService = warningRuleSyncService;
    this.ruleVersionRepository = ruleVersionRepository;
  }

  /**
   * 获取当前缓存的规则数（用于诊断和监控）
   * 
   * Returns: 缓存中已编译的规则数，若缓存为 null 则返回 0
   */
  public int getCacheSize() {
    return compiledRules == null ? 0 : compiledRules.size();
  }

  /**
   * 规则变更事件监听
   */
  @org.springframework.context.event.EventListener
  public void onRuleChanged(RuleChangedEvent event) {
    log.info("规则变更，刷新规则缓存");
    reloadRules("RuleChangedEvent");
  }

  /**
   * 【时序修复】Spring 完全初始化后（在 @DependsOn 依赖的 bean 之后）加载规则缓存。
   * 确保 RuleInitializer 已经插入了演示规则到数据库。
   */
  @PostConstruct
  public void initializeRuleCache() {
    log.info("【规则引擎】正在初始化规则缓存...");
    reloadRules("RuleEngineService.@PostConstruct");
  }

  /**
   * 重新加载所有规则（默认来源标记为 "unknown"）
   */
  public void reloadRules() {
    reloadRules("unknown");
  }

  /**
   * 重新加载所有规则（带调用来源标记）
   * 
   * Args:
   *   source: 调用来源标记（用于日志诊断），例如 "RuleInitializer.if"、"RuleChangedEvent" 等
   */
  public void reloadRules(String source) {
    long startTime = System.currentTimeMillis();
    
    // 查询数据库中所有启用的规则
    List<Rule> enabledRules = ruleRepository.findAllEnabledOrderByPriority();
    long enabledRuleCount = enabledRules.size();
    Map<Long, RuleCompiler.ConditionNode> newCache = new HashMap<>();

    for (Rule rule : enabledRules) {
      try {
        RuleCompiler.ConditionNode node = null;

        // 优先使用 JSON 条件
        if (rule.getConditions() != null && !rule.getConditions().isBlank()) {
          RuleDto.RuleConditions conditions = objectMapper.readValue(
              rule.getConditions(),
              RuleDto.RuleConditions.class);
          node = compiler.buildConditionTree(conditions);
        }
        // 其次使用 DSL 文本
        else if (rule.getDslText() != null && !rule.getDslText().isBlank()) {
          node = compiler.parseDsl(rule.getDslText());
        }

        if (node != null) {
          newCache.put(rule.getId(), node);
        }
      } catch (Exception e) {
        log.error("编译规则失败: {} - {}", rule.getName(), e.getMessage());
      }
    }

    this.compiledRules = Collections.unmodifiableMap(newCache);
    long duration = System.currentTimeMillis() - startTime;
    
    // 【诊断】同时打印数据库启用规则数和实际编译成功的规则数
    if (enabledRuleCount != newCache.size()) {
      log.warn("规则缓存已更新，数据库启用规则: {} 条，编译成功: {} 条（不一致！），耗时 {}ms，调用来源: {}",
               enabledRuleCount, newCache.size(), duration, source);
    } else {
      log.info("规则缓存已更新，共加载 {} 条启用规则，耗时 {}ms，调用来源: {}",
               newCache.size(), duration, source);
    }
  }

  /**
   * 获取规则列表
   */
  public PageResponse<RuleDto> list(String disasterType, String level, Boolean enabled, int page, int size) {
    List<Rule> rules = ruleRepository.findByFilters(disasterType, level, enabled);
    int total = rules.size();

    int from = (page - 1) * size;
    int to = Math.min(from + size, total);
    List<Rule> pageRules = from < total ? rules.subList(from, to) : List.of();

    // 一次性取回这些编号在预警引擎里的实际表达式，用于页面标注"已生效/未生效"
    Map<String, String> effective = warningRuleSyncService.effectiveExpressions(
        pageRules.stream().map(Rule::getRuleCode).toList());

    List<RuleDto> dtos = pageRules.stream()
        .map(rule -> toDto(rule, effective.get(rule.getRuleCode())))
        .toList();

    return new PageResponse<>(dtos, total, page, size, (total + size - 1) / size);
  }

  /**
   * 获取规则详情
   */
  public RuleDto getById(Long id) {
    Rule rule = ruleRepository.findById(id)
        .orElseThrow(() -> new RuntimeException("规则不存在: " + id));
    return toDto(rule);
  }

  /**
   * 创建规则
   */
  @Transactional
  public RuleDto create(RuleCreateRequest request, String operator) {
    Rule rule = new Rule();
    rule.setRuleCode(generateRuleCode());
    applyRequest(rule, request);
    rule.setCreatedBy(operator);
    rule = ruleRepository.save(rule);

    // v1.8.0：落一条 v1 快照，后续回滚才有基线可读
    snapshot(rule, "CREATED", operator, null);

    // R10 P1-5：同步下发到预警引擎（warning_rule），否则页面新建的规则永远不会触发预警
    WarningRuleSyncService.ApplyResult applied = warningRuleSyncService.applyToWarningRule(rule);
    if (!applied.applied()) {
      log.warn("新建规则 {} 未下发预警引擎：{}", rule.getRuleCode(), applied.message());
    }

    // 刷新缓存
    reloadRules("RuleEngineService.create");

    // 发布变更事件
    publishRuleChanged(rule.getId(), "CREATED");

    return toDto(rule, applied.expression());
  }

  /**
   * 更新规则
   */
  @Transactional
  public RuleDto update(Long id, RuleCreateRequest request) {
    Rule rule = ruleRepository.findById(id)
        .orElseThrow(() -> new RuntimeException("规则不存在: " + id));

    // v1.8.0：改动前先把「当前版本」补成快照，否则种子数据/历史数据改一次就永久丢失旧内容
    ensureSnapshot(rule, "BACKFILL", currentOperator());

    applyRequest(rule, request);
    rule.setVersion(rule.getVersion() + 1);
    rule.setUpdatedAt(OffsetDateTime.now());
    rule = ruleRepository.save(rule);

    snapshot(rule, "UPDATED", currentOperator(), null);

    // R10 P1-5：把新阈值写回 warning_rule，下一轮调度即生效
    WarningRuleSyncService.ApplyResult applied = warningRuleSyncService.applyToWarningRule(rule);
    if (!applied.applied()) {
      log.warn("规则 {} 未下发预警引擎：{}", rule.getRuleCode(), applied.message());
    }

    // 刷新缓存
    reloadRules("RuleEngineService.update");

    // 发布变更事件
    publishRuleChanged(rule.getId(), "UPDATED");

    return toDto(rule, applied.expression());
  }

  /**
   * 删除规则
   */
  @Transactional
  public void delete(Long id) {
    Rule rule = ruleRepository.findById(id)
        .orElseThrow(() -> new RuntimeException("规则不存在: " + id));
    String ruleCode = rule.getRuleCode();
    ruleRepository.deleteById(id);

    // R10 P1-5：warning_event.rule_code 有外键指向 warning_rule，不能硬删；
    // 改为停用，让预警引擎立即停止该规则，同时保留历史预警的归属。
    warningRuleSyncService.disableInWarningRule(ruleCode);

    // 刷新缓存
    reloadRules("RuleEngineService.delete");

    // 发布变更事件
    publishRuleChanged(id, "DELETED");
  }

  /**
   * 启用/停用规则
   */
  @Transactional
  public RuleDto toggle(Long id) {
    Rule rule = ruleRepository.findById(id)
        .orElseThrow(() -> new RuntimeException("规则不存在: " + id));

    rule.setEnabled(!rule.getEnabled());
    rule.setUpdatedAt(OffsetDateTime.now());
    rule = ruleRepository.save(rule);

    snapshot(rule, "TOGGLED", currentOperator(), null);

    // R10 P1-5：启停状态也必须同步，否则页面上"已停用"的规则仍在后台报预警
    WarningRuleSyncService.ApplyResult applied = warningRuleSyncService.applyToWarningRule(rule);

    // 刷新缓存
    reloadRules("RuleEngineService.toggle");

    // 发布变更事件
    publishRuleChanged(rule.getId(), rule.getEnabled() ? "ENABLED" : "DISABLED");

    return toDto(rule, applied.expression());
  }

  /**
   * 测试规则
   */
  public RuleTestResponse test(RuleTestRequest request, Map<String, Object> inputData) {
    RuleCompiler.ConditionNode node = null;
    String ruleName = "测试规则";
    Rule rule = null;

    if (request.ruleId() != null) {
      rule = ruleRepository.findById(request.ruleId())
          .orElseThrow(() -> new RuntimeException("规则不存在: " + request.ruleId()));
      ruleName = rule.getName();
      node = compiledRules.get(request.ruleId());

      if (node == null && rule.getConditions() != null) {
        try {
          RuleDto.RuleConditions conditions = objectMapper.readValue(
              rule.getConditions(), RuleDto.RuleConditions.class);
          node = compiler.buildConditionTree(conditions);
        } catch (Exception e) {
          log.error("解析规则条件失败: {}", e.getMessage());
        }
      }
    } else if (request.conditions() != null) {
      node = compiler.buildConditionTree(toCanonicalConditions(request.conditions()));
    }

    if (node == null) {
      return new RuleTestResponse(false, "未找到可评估的条件", List.of(), List.of(), List.of());
    }

    // 评估条件
    RuleEvaluator.EvaluationResult evalResult = evaluator.evaluate(node, inputData);

    List<RuleTestResponse.RuleActionResult> actionResults = List.of();
    if (evalResult.passed()) {
      // 执行动作并收集每个动作的结果
      actionResults = executeActionsForTest(rule, null, null);
    }

    return new RuleTestResponse(
        evalResult.passed(),
        evalResult.message(),
        evalResult.matchedConditions(),
        evalResult.failedConditions(),
        actionResults
    );
  }

  /**
   * 评估数据并触发规则
   */
  public void evaluateAndTrigger(Map<String, Object> data, String disasterType, String level) {
    List<Rule> rules = ruleRepository.findByDisasterTypeAndEnabled(disasterType, true);

    for (Rule rule : rules) {
      RuleCompiler.ConditionNode node = compiledRules.get(rule.getId());
      if (node == null) continue;

      RuleEvaluator.EvaluationResult result = evaluator.evaluate(node, data);

      // 记录执行日志
      logExecution(rule.getId(), result, data);

      if (result.passed()) {
        log.info("规则触发: {} - {}", rule.getName(), result.message());
        executeActions(rule, disasterType, level);
      }
    }
  }

  /**
   * 获取执行日志
   */
  public PageResponse<RuleExecutionLogDto> logs(Long ruleId, int page, int size) {
    Page<RuleExecutionLog> logPage;
    if (ruleId != null) {
      logPage = logRepository.findByRuleIdOrderByExecutedAtDesc(ruleId, PageRequest.of(Pagination.safePage(page) - 1, Pagination.safeSize(size)));
    } else {
      logPage = logRepository.findAllByOrderByExecutedAtDesc(PageRequest.of(Pagination.safePage(page) - 1, Pagination.safeSize(size)));
    }

    Map<Long, String> ruleNames = ruleRepository.findAll().stream()
        .collect(HashMap::new, (m, r) -> m.put(r.getId(), r.getName()), Map::putAll);

    List<RuleExecutionLogDto> dtos = logPage.getContent().stream()
        .map(log -> toLogDto(log, ruleNames.get(log.getRuleId())))
        .toList();

    return new PageResponse<>(dtos, logPage.getTotalElements(), page, size, logPage.getTotalPages());
  }

  /**
   * 获取字段字典
   */
  public List<FieldDictDto> getFieldDicts() {
    return fieldDictRepository.findAllByOrderByField().stream()
        .map(this::toFieldDictDto)
        .toList();
  }

  /**
   * 把规则内容还原到指定历史版本（v1.8.0 实现）。
   *
   * <p>语义：{@code version} 指的是「历史上曾经出现过的规则版本号」，回滚后规则内容与被回滚版本的
   * 快照一致，但版本号继续向前递增（不会被改写回旧号），并额外落一条 {@code change_type=ROLLBACK}
   * 的快照记录来源版本 —— 这样审计上前进历史完整，不会出现「版本号倒流」。
   */
  @Transactional
  public RuleDto rollback(Long id, Integer targetVersion) {
    Rule rule = ruleRepository.findById(id)
        .orElseThrow(() -> new RuntimeException("规则不存在: " + id));

    int currentVersion = rule.getVersion() == null ? 1 : rule.getVersion();
    String ruleCode = rule.getRuleCode();
    if (targetVersion == null || targetVersion < 1) {
      throw new IllegalArgumentException("目标版本号必须 ≥ 1");
    }
    if (targetVersion == currentVersion) {
      // 幂等：已经在目标版本，直接返回（带出预警引擎里真正在跑的表达式），不制造无意义的版本递增
      Map<String, String> effective = warningRuleSyncService.effectiveExpressions(
          List.of(ruleCode == null ? "" : ruleCode));
      return toDto(rule, effective.get(ruleCode));
    }

    RuleVersion snapshot = ruleVersionRepository
        .findFirstByRuleIdAndVersionOrderByIdDesc(id, targetVersion)
        .orElseThrow(() -> new IllegalStateException(
            "规则 " + ruleCode + " 的 v" + targetVersion
                + " 没有版本快照（快照自 v1.8.0 起记录），无法回滚；可用版本请查看规则版本记录"));

    rule.setName(snapshot.getName());
    rule.setDisasterType(snapshot.getDisasterType());
    rule.setLevel(snapshot.getLevel());
    rule.setPriority(snapshot.getPriority());
    rule.setConditions(snapshot.getConditions());
    rule.setActions(snapshot.getActions());
    // 快照可能没有 DSL 文本（早期更新请求未带 dslText 时的快照），此时从条件重建，
    // 避免回滚把展示用的表达式清空；重建失败就保留当前值，不做静默清空。
    if (snapshot.getDslText() != null && !snapshot.getDslText().isBlank()) {
      rule.setDslText(snapshot.getDslText());
    } else {
      String rebuilt = rebuildDslText(rule);
      if (rebuilt != null) {
        rule.setDslText(rebuilt);
      }
    }
    rule.setEnabled(snapshot.getEnabled() == null ? Boolean.TRUE : snapshot.getEnabled());
    rule.setVersion(currentVersion + 1);
    rule.setUpdatedAt(OffsetDateTime.now());
    rule = ruleRepository.save(rule);

    snapshot(rule, "ROLLBACK", currentOperator(), targetVersion);

    // 回滚必须同步到预警引擎，否则页面显示旧阈值、后台仍按新阈值报预警
    WarningRuleSyncService.ApplyResult applied = warningRuleSyncService.applyToWarningRule(rule);
    if (!applied.applied()) {
      log.warn("回滚后的规则 {} 未下发预警引擎：{}", rule.getRuleCode(), applied.message());
    }

    reloadRules("RuleEngineService.rollback");
    publishRuleChanged(rule.getId(), "ROLLED_BACK");
    log.info("规则 {} 回滚到 v{}（新版本 v{}）", rule.getRuleCode(), targetVersion, rule.getVersion());

    return toDto(rule, applied.expression());
  }

  /**
   * 规则版本历史，供页面展示「可回滚到哪些版本」。
   */
  @Transactional(readOnly = true)
  public List<RuleVersionDto> versions(Long id) {
    return ruleVersionRepository.findByRuleIdOrderByVersionDescIdDesc(id).stream()
        .map(v -> new RuleVersionDto(
            v.getId(),
            v.getRuleId(),
            v.getRuleCode(),
            v.getVersion(),
            v.getName(),
            v.getLevel(),
            v.getDslText(),
            v.getEnabled(),
            v.getChangeType(),
            v.getSourceVersion(),
            v.getOperator(),
            v.getCreatedAt() != null ? v.getCreatedAt().toString() : null))
        .toList();
  }

  /**
   * 从规则的 JSON 条件重建 DSL 文本，用于历史快照缺文本时的回滚兜底。
   * 条件为空或编译失败返回 {@code null}，由调用方保留原值。
   */
  private String rebuildDslText(Rule rule) {
    String conditions = rule.getConditions();
    if (conditions == null || conditions.isBlank()) {
      return null;
    }
    try {
      RuleDto.RuleConditions parsed = objectMapper.readValue(conditions, RuleDto.RuleConditions.class);
      RuleCompiler.ConditionNode node = compiler.buildConditionTree(toCanonicalConditions(parsed));
      return node == null ? null : compiler.toDsl(node);
    } catch (Exception e) {
      log.warn("规则 {} 的 DSL 文本重建失败，保留当前表达式：{}", rule.getRuleCode(), e.getMessage());
      return null;
    }
  }

  /** 把规则当前状态写成一条快照；{@code sourceVersion} 仅回滚时使用。 */
  private void snapshot(Rule rule, String changeType, String operator, Integer sourceVersion) {
    RuleVersion v = new RuleVersion();
    v.setRuleId(rule.getId());
    v.setRuleCode(rule.getRuleCode());
    v.setVersion(rule.getVersion() == null ? 1 : rule.getVersion());
    v.setName(rule.getName());
    v.setDisasterType(rule.getDisasterType());
    v.setLevel(rule.getLevel());
    v.setPriority(rule.getPriority());
    v.setConditions(rule.getConditions());
    v.setActions(rule.getActions());
    v.setDslText(rule.getDslText());
    v.setEnabled(rule.getEnabled());
    v.setChangeType(changeType);
    v.setSourceVersion(sourceVersion);
    v.setOperator(operator);
    ruleVersionRepository.save(v);
  }

  /**
   * 确保「当前版本」有快照。种子数据与 v1.8.0 之前的历史规则没有快照，
   * 若不在首次改动前补一条，改完就再也回不到原样。
   */
  private void ensureSnapshot(Rule rule, String changeType, String operator) {
    if (rule.getId() == null) {
      return;
    }
    int version = rule.getVersion() == null ? 1 : rule.getVersion();
    if (!ruleVersionRepository.existsByRuleIdAndVersion(rule.getId(), version)) {
      snapshot(rule, changeType, operator, null);
    }
  }

  /** 当前登录用户名；无认证上下文（定时任务、内部调用）时记为 system。 */
  private String currentOperator() {
    var auth = org.springframework.security.core.context.SecurityContextHolder.getContext()
        .getAuthentication();
    if (auth == null || !auth.isAuthenticated()) {
      return "system";
    }
    String name = auth.getName();
    return (name == null || name.isBlank() || "anonymousUser".equals(name)) ? "system" : name;
  }


  private void applyRequest(Rule rule, RuleCreateRequest request) {
    rule.setName(request.name());
    rule.setDisasterType(request.disasterType());
    rule.setLevel(request.level());
    rule.setPriority(request.priority() != null ? request.priority() : 0);
    rule.setEnabled(request.enabled() != null ? request.enabled() : true);

    // 序列化条件
    if (request.conditions() != null) {
      try {
        rule.setConditions(objectMapper.writeValueAsString(request.conditions()));
        // 同时生成 DSL 文本
        RuleCompiler.ConditionNode node = compiler.buildConditionTree(toCanonicalConditions(request.conditions()));
        rule.setDslText(compiler.toDsl(node));
      } catch (Exception e) {
        log.error("序列化条件失败: {}", e.getMessage());
      }
    }

    // 序列化动作
    if (request.actions() != null) {
      try {
        rule.setActions(objectMapper.writeValueAsString(request.actions()));
      } catch (Exception e) {
        log.error("序列化动作失败: {}", e.getMessage());
      }
    }

    // v1.8.0：前端只提交结构化条件时不要用 null 覆盖上面刚生成的 DSL 文本，
    // 否则 rule.dsl_text 会被清空，版本快照与页面「生效表达式」一起丢文本。
    if (request.dslText() != null && !request.dslText().isBlank()) {
      rule.setDslText(request.dslText());
    }
  }

  private void executeActions(Rule rule, String disasterType, String level) {
    if (rule == null || rule.getActions() == null) {
      return;
    }

    try {
      List<RuleDto.RuleAction> actions = objectMapper.readValue(
          rule.getActions(),
          new TypeReference<List<RuleDto.RuleAction>>() {});

      for (RuleDto.RuleAction action : actions) {
        executeAction(action, rule.getName(), disasterType, level);
      }
    } catch (Exception e) {
      log.error("执行动作失败: {}", e.getMessage());
    }
  }

  /**
   * 用于规则测试：执行规则动作并返回每个动作的执行结果（成功/失败/原因），不抛出。
   * 当 rule 或 rule.getActions() 为空时返回空列表，调用方据此判断是否需要结果。
   */
  private List<RuleTestResponse.RuleActionResult> executeActionsForTest(Rule rule, String disasterType, String level) {
    List<RuleTestResponse.RuleActionResult> results = new ArrayList<>();
    if (rule == null || rule.getActions() == null) {
      return results;
    }
    List<RuleDto.RuleAction> actions;
    try {
      actions = objectMapper.readValue(
          rule.getActions(),
          new TypeReference<List<RuleDto.RuleAction>>() {});
    } catch (Exception e) {
      log.error("解析规则动作失败: {}", e.getMessage());
      return results;
    }
    for (RuleDto.RuleAction action : actions) {
      try {
        executeAction(action, rule.getName(), disasterType, level);
        results.add(new RuleTestResponse.RuleActionResult(action.type(), true, "执行成功", null));
      } catch (Exception e) {
        log.warn("测试执行动作失败: {} - {}", action.type(), e.getMessage());
        results.add(new RuleTestResponse.RuleActionResult(action.type(), false, "执行失败", e.getMessage()));
      }
    }
    return results;
  }

  /**
   * 把请求 DTO（RuleTestRequest.RuleConditions / RuleCreateRequest.RuleConditions 等）的条件
   * 规范化成 {@link RuleDto.RuleConditions}（编译器只接受这一种形状）。
   * 借助 Jackson 在两种 record 之间做结构等价转换，避免给编译器写三套重载。
   */
  private RuleDto.RuleConditions toCanonicalConditions(Object conditions) {
    return objectMapper.convertValue(conditions, RuleDto.RuleConditions.class);
  }

  private void executeAction(RuleDto.RuleAction action, String ruleName, String disasterType, String level) {
    String type = action.type();
    Map<String, Object> params = action.params();

    switch (type) {
      case "SEND_NOTIFICATION" -> {
        String templateId = params != null ? (String) params.get("template") : null;
        sendNotification(ruleName, disasterType, level, templateId);
      }
      case "CREATE_EVENT" -> {
        log.info("动作: 创建事件 - {}", ruleName);
      }
      case "PUSH_CONFIRM" -> {
        log.info("动作: 推送人工确认 - {}", ruleName);
      }
      default -> {
        log.warn("未知动作类型: {}", type);
      }
    }
  }

  private void sendNotification(String ruleName, String disasterType, String level, String templateId) {
    NotificationRequestDto request = new NotificationRequestDto(
        "WARNING",
        null,
        disasterType,
        level,
        "【" + level + "预警】规则 " + ruleName + " 触发",
        "监测数据满足预警条件，请及时处理。",
        List.of("admin"),
        null,
        List.of("SMS", "APP"),
        templateId,
        "HIGH",
        Map.of("ruleName", ruleName)
    );
    notificationRouter.route(request, "system");
  }

  private void logExecution(Long ruleId, RuleEvaluator.EvaluationResult result, Map<String, Object> data) {
    try {
      RuleExecutionLog logEntry = new RuleExecutionLog();
      logEntry.setRuleId(ruleId);
      logEntry.setTriggered(result.passed());
      logEntry.setInputData(objectMapper.writeValueAsString(data));
      logEntry.setResult(objectMapper.writeValueAsString(Map.of(
          "message", result.message(),
          "matched", result.matchedConditions(),
          "failed", result.failedConditions()
      )));
      logRepository.save(logEntry);
    } catch (Exception e) {
      RuleEngineService.log.error("记录执行日志失败: {}", e.getMessage());
    }
  }

  private String generateRuleCode() {
    return "RULE-" + System.currentTimeMillis();
  }

  private void publishRuleChanged(Long ruleId, String action) {
    // 发布规则变更事件，触发本服务及其他监听器重新加载规则
    try {
      eventPublisher.publishEvent(new RuleChangedEvent(this, ruleId, action));
    } catch (Exception ex) {
      log.warn("发布规则变更事件失败: {}", ex.getMessage());
    }
  }

  private RuleDto toDto(Rule rule) {
    Map<String, String> effective = warningRuleSyncService.effectiveExpressions(
        List.of(rule.getRuleCode() == null ? "" : rule.getRuleCode()));
    return toDto(rule, effective.get(rule.getRuleCode()));
  }

  /**
   * @param effectiveExpression 预警引擎里真正在跑的表达式；null 表示该规则未进入预警引擎
   */
  private RuleDto toDto(Rule rule, String effectiveExpression) {
    RuleDto.RuleConditions conditions = null;
    List<RuleDto.RuleAction> actions = null;

    try {
      if (rule.getConditions() != null && !rule.getConditions().isBlank()) {
        conditions = objectMapper.readValue(rule.getConditions(), RuleDto.RuleConditions.class);
      }
      if (rule.getActions() != null && !rule.getActions().isBlank()) {
        actions = objectMapper.readValue(rule.getActions(),
            new TypeReference<List<RuleDto.RuleAction>>() {});
      }
    } catch (Exception e) {
      RuleEngineService.log.error("解析规则失败: {}", e.getMessage());
    }

    return new RuleDto(
        rule.getId(),
        rule.getRuleCode(),
        rule.getName(),
        rule.getDisasterType(),
        rule.getLevel(),
        rule.getPriority(),
        conditions,
        actions,
        rule.getDslText(),
        rule.getVersion(),
        rule.getEnabled(),
        rule.getCreatedBy(),
        rule.getCreatedAt() != null ? rule.getCreatedAt().toString() : null,
        rule.getUpdatedAt() != null ? rule.getUpdatedAt().toString() : null,
        effectiveExpression,
        effectiveExpression != null && !effectiveExpression.isBlank()
    );
  }

  private RuleExecutionLogDto toLogDto(RuleExecutionLog log, String ruleName) {
    return new RuleExecutionLogDto(
        log.getId(),
        log.getRuleId(),
        ruleName,
        log.getTriggered(),
        log.getInputData(),
        log.getResult(),
        log.getExecutedAt() != null ? log.getExecutedAt().toString() : null
    );
  }

  private FieldDictDto toFieldDictDto(FieldDict field) {
    return new FieldDictDto(
        field.getId(),
        field.getField(),
        field.getType(),
        field.getSource(),
        field.getUnit(),
        field.getDescription()
    );
  }
}
