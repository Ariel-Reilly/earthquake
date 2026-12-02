package cn.disasterguard.event;

import static org.assertj.core.api.Assertions.assertThat;

import cn.disasterguard.PostgresTestBase;
import cn.disasterguard.event.service.EventStateService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 统一事件状态与预警创建的联动测试。
 *
 * <p>背景：确认工作台把事件推进到 CONFIRMED 后，Controller 返回的提示是
 * 「灾害已确认，即将进入预警流程」。这条承诺依赖两个前提：
 * <ol>
 *   <li>后续规则引擎为同一隐患点创建预警时，**不能把 CONFIRMED 打回 DETECTED** ——
 *       {@code EventStateService.create} 复用同一 hazardCode 的事件行，
 *       旧实现只要非终态就重置状态，值班员的确认成果会被一次新预警冲掉；</li>
 *   <li>CONFIRMED 事件必须能经 ISSUE_WARNING 进入 WARNING_ISSUED ——
 *       这是状态机里「已确认 → 预警」的唯一通道。</li>
 * </ol>
 * 此前没有任何测试覆盖这两点，缺口只能靠人工撞上。
 */
@SpringBootTest
@DisplayName("统一事件 — 确认成果与预警链路")
class EventStateFlowIntegrationTest extends PostgresTestBase {

  private static final String CODE = "EVT-HZ-001";
  private static final String HAZARD = "HZ-001";

  @Autowired
  private EventStateService eventStateService;

  @Autowired
  private JdbcTemplate jdbcTemplate;

  @BeforeEach
  void resetState() {
    jdbcTemplate.update(
        "UPDATE unified_event SET state = 'DETECTED' WHERE event_code = ?", CODE);
  }

  private String stateOf(String code) {
    return jdbcTemplate.queryForObject(
        "SELECT state FROM unified_event WHERE event_code = ?", String.class, code);
  }

  private void confirmSeedEvent() {
    assertThat(eventStateService.transition(CODE, EventTrigger.START_CONFIRM, "expert", null))
        .as("认领应成功").isTrue();
    assertThat(eventStateService.transition(CODE, EventTrigger.CONFIRM, "expert", null))
        .as("确认应成功").isTrue();
    assertThat(stateOf(CODE)).isEqualTo("CONFIRMED");
  }

  @Test
  @DisplayName("确认后规则引擎再触发预警，CONFIRMED 不被打回 DETECTED")
  void confirmedEventSurvivesNewWarningCreation() {
    confirmSeedEvent();

    // 模拟 WarningCreateService 为同一隐患点的新预警关联统一事件
    String reused = eventStateService.createFromAiDetectionIsolated(HAZARD, "位移超限新预警");

    assertThat(reused).as("应复用同一隐患点的统一事件").isEqualTo(CODE);
    assertThat(stateOf(CODE))
        .as("确认成果不能被新预警冲掉")
        .isEqualTo("CONFIRMED");
  }

  @Test
  @DisplayName("CONFIRMED 事件可经 ISSUE_WARNING 进入 WARNING_ISSUED")
  void confirmedEventReachesWarningIssued() {
    confirmSeedEvent();

    // 预警派发（DISPATCH）对应的统一事件触发器
    boolean ok = eventStateService.transition(CODE, EventTrigger.ISSUE_WARNING, "system", "DISPATCH");

    assertThat(ok).as("CONFIRMED → WARNING_ISSUED 应为合法流转").isTrue();
    assertThat(stateOf(CODE)).isEqualTo("WARNING_ISSUED");
  }

  @Test
  @DisplayName("预警派发后事件处于 WARNING_ISSUED，再确认会被拒（不倒退）")
  void warningIssuedRejectsConfirm() {
    confirmSeedEvent();
    eventStateService.transition(CODE, EventTrigger.ISSUE_WARNING, "system", "DISPATCH");
    assertThat(stateOf(CODE)).isEqualTo("WARNING_ISSUED");

    boolean ok = eventStateService.transition(CODE, EventTrigger.CONFIRM, "expert", null);

    assertThat(ok).as("WARNING_ISSUED 收到 CONFIRM 应被状态机拒绝").isFalse();
    assertThat(stateOf(CODE)).isEqualTo("WARNING_ISSUED");
  }
}
