package cn.disasterguard.ruleengine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import cn.disasterguard.notification.NotificationRouter;
import cn.disasterguard.ruleengine.dto.RuleCreateRequest;
import cn.disasterguard.ruleengine.dto.RuleDto;
import cn.disasterguard.ruleengine.entity.Rule;
import cn.disasterguard.ruleengine.entity.RuleVersion;
import cn.disasterguard.ruleengine.repository.FieldDictRepository;
import cn.disasterguard.ruleengine.repository.RuleExecutionLogRepository;
import cn.disasterguard.ruleengine.repository.RuleRepository;
import cn.disasterguard.ruleengine.repository.RuleVersionRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

/**
 * 规则版本回滚契约测试（v1.8.0）。
 *
 * <p>固定三件事：回滚确实把内容还原到历史快照；版本号只前进不倒流；没有快照的版本
 * 明确报错而不是静默「回滚成功但什么也没变」。
 */
@ExtendWith(MockitoExtension.class)
class RuleEngineRollbackTest {

  @Mock private RuleRepository ruleRepository;
  @Mock private RuleExecutionLogRepository logRepository;
  @Mock private FieldDictRepository fieldDictRepository;
  @Mock private RuleCompiler compiler;
  @Mock private RuleEvaluator evaluator;
  @Mock private NotificationRouter notificationRouter;
  @Mock private ApplicationEventPublisher eventPublisher;
  @Mock private WarningRuleSyncService warningRuleSyncService;
  @Mock private RuleVersionRepository ruleVersionRepository;

  private RuleEngineService service;

  @BeforeEach
  void setUp() {
    service = new RuleEngineService(ruleRepository, logRepository, fieldDictRepository, compiler,
        evaluator, notificationRouter, new ObjectMapper(), eventPublisher, warningRuleSyncService,
        ruleVersionRepository);
  }

  private Rule currentRule() {
    Rule rule = new Rule();
    rule.setId(1L);
    rule.setRuleCode("R-LANDSLIDE-001");
    rule.setName("滑坡-新版");
    rule.setLevel("HIGH");
    rule.setPriority(10);
    rule.setConditions("{\"logic\":\"AND\",\"conditions\":[]}");
    rule.setDslText("rain24 > 120");
    rule.setEnabled(true);
    rule.setVersion(3);
    return rule;
  }

  private RuleVersion snapshotV1() {
    RuleVersion v = new RuleVersion();
    v.setId(11L);
    v.setRuleId(1L);
    v.setRuleCode("R-LANDSLIDE-001");
    v.setVersion(1);
    v.setName("滑坡-初版");
    v.setLevel("MEDIUM");
    v.setPriority(0);
    v.setConditions("{\"logic\":\"AND\",\"conditions\":[]}");
    v.setDslText("rain24 > 80");
    v.setEnabled(true);
    v.setChangeType("CREATED");
    return v;
  }

  @Test
  void 回滚把内容还原到历史快照且版本号继续前进() {
    Rule rule = currentRule();
    when(ruleRepository.findById(1L)).thenReturn(Optional.of(rule));
    when(ruleVersionRepository.findFirstByRuleIdAndVersionOrderByIdDesc(1L, 1))
        .thenReturn(Optional.of(snapshotV1()));
    when(ruleRepository.save(any(Rule.class))).thenAnswer(inv -> inv.getArgument(0));
    when(warningRuleSyncService.applyToWarningRule(any(Rule.class)))
        .thenReturn(new WarningRuleSyncService.ApplyResult(true, "rain24 > 80", "已下发"));
    when(ruleRepository.findAllEnabledOrderByPriority()).thenReturn(List.of());

    RuleDto dto = service.rollback(1L, 1);

    assertEquals("滑坡-初版", dto.name(), "名称应回到 v1");
    assertEquals("MEDIUM", dto.level(), "等级应回到 v1");
    assertEquals("rain24 > 80", dto.dslText(), "DSL 应回到 v1");
    assertEquals(0, dto.priority(), "优先级应回到 v1");
    assertEquals(4, dto.version(), "回滚是前进而非倒流：v3 → v4");

    verify(ruleVersionRepository).save(argThat(v ->
        "ROLLBACK".equals(v.getChangeType())
            && Integer.valueOf(1).equals(v.getSourceVersion())
            && Integer.valueOf(4).equals(v.getVersion())));
  }

  @Test
  void 目标版本没有快照时明确报错() {
    when(ruleRepository.findById(1L)).thenReturn(Optional.of(currentRule()));
    when(ruleVersionRepository.findFirstByRuleIdAndVersionOrderByIdDesc(anyLong(), anyInt()))
        .thenReturn(Optional.empty());

    IllegalStateException ex = assertThrows(IllegalStateException.class,
        () -> service.rollback(1L, 2));

    assertTrue(ex.getMessage().contains("没有版本快照"), ex.getMessage());
    verify(ruleRepository, never()).save(any(Rule.class));
  }

  @Test
  void 已在目标版本时幂等不产生新版本() {
    Rule rule = currentRule();
    when(ruleRepository.findById(1L)).thenReturn(Optional.of(rule));
    when(warningRuleSyncService.effectiveExpressions(any()))
        .thenReturn(java.util.Map.of("R-LANDSLIDE-001", "rain24 > 120"));

    RuleDto dto = service.rollback(1L, 3);

    assertEquals(3, dto.version());
    verify(ruleRepository, never()).save(any(Rule.class));
    verify(ruleVersionRepository, never()).save(any(RuleVersion.class));
  }

  @Test
  void 快照缺DSL文本时回滚从条件重建表达式() {
    Rule rule = currentRule();
    RuleVersion v1 = snapshotV1();
    v1.setDslText(null); // 早期更新请求未带 dslText，快照里没有表达式文本

    when(ruleRepository.findById(1L)).thenReturn(Optional.of(rule));
    when(ruleVersionRepository.findFirstByRuleIdAndVersionOrderByIdDesc(1L, 1))
        .thenReturn(Optional.of(v1));
    when(compiler.buildConditionTree(any()))
        .thenReturn(new RuleCompiler.ConditionNode("rainfall_24h", ">", 80, "mm"));
    when(compiler.toDsl(any())).thenReturn("rainfall_24h > 80");
    when(ruleRepository.save(any(Rule.class))).thenAnswer(inv -> inv.getArgument(0));
    when(warningRuleSyncService.applyToWarningRule(any(Rule.class)))
        .thenReturn(new WarningRuleSyncService.ApplyResult(true, "rainfall_24h > 80", "已下发"));
    when(ruleRepository.findAllEnabledOrderByPriority()).thenReturn(List.of());

    RuleDto dto = service.rollback(1L, 1);

    assertEquals("rainfall_24h > 80", dto.dslText(), "缺文本的快照应从条件重建，而不是留空");
  }

  @Test
  void 更新请求不带DSL文本时保留由条件生成的表达式() {
    Rule rule = currentRule();
    when(ruleRepository.findById(1L)).thenReturn(Optional.of(rule));
    when(ruleVersionRepository.existsByRuleIdAndVersion(1L, 3)).thenReturn(true);
    when(compiler.buildConditionTree(any()))
        .thenReturn(new RuleCompiler.ConditionNode("rainfall_24h", ">", 100, "mm"));
    when(compiler.toDsl(any())).thenReturn("rainfall_24h > 100");
    when(ruleRepository.save(any(Rule.class))).thenAnswer(inv -> inv.getArgument(0));
    when(warningRuleSyncService.applyToWarningRule(any(Rule.class)))
        .thenReturn(new WarningRuleSyncService.ApplyResult(true, "rainfall_24h > 100", "已下发"));
    when(ruleRepository.findAllEnabledOrderByPriority()).thenReturn(List.of());

    RuleCreateRequest request = new RuleCreateRequest(
        "R-LANDSLIDE-001",
        "滑坡-改阈值",
        "landslide",
        "HIGH",
        10,
        new RuleCreateRequest.RuleConditions("AND", List.of(
            new RuleCreateRequest.ConditionItem("rainfall_24h", ">", 100, "mm"))),
        null,
        null, // 前端只提交结构化条件，不带 dslText
        true);

    RuleDto dto = service.update(1L, request);

    assertEquals("rainfall_24h > 100", dto.dslText(), "dslText 为 null 时不应覆盖由条件生成的表达式");
  }
}