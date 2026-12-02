package cn.disasterguard.event;

import static org.assertj.core.api.Assertions.assertThat;

import cn.disasterguard.PostgresTestBase;
import cn.disasterguard.event.service.EventStateService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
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
@AutoConfigureMockMvc
@DisplayName("统一事件 — 确认成果与预警链路")
class EventStateFlowIntegrationTest extends PostgresTestBase {

  private static final String CODE = "EVT-HZ-001";
  private static final String HAZARD = "HZ-001";

  @Autowired
  private EventStateService eventStateService;

  @Autowired
  private JdbcTemplate jdbcTemplate;

  @Autowired
  private MockMvc mockMvc;

  @Autowired
  private ObjectMapper objectMapper;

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

  private String login(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                    .post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"username\":\"" + username + "\",\"password\":\"admin123\"}"))
            .andReturn();
    return objectMapper
        .readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8))
        .path("data")
        .path("token")
        .asText();
  }

  @Test
  @DisplayName("端到端：值班员确认 → 管理员人工发布预警 → 派发 → 事件 WARNING_ISSUED")
  void manualWarningFlowAdvancesConfirmedEvent() throws Exception {
    confirmSeedEvent();
    assertThat(stateOf(CODE)).isEqualTo("CONFIRMED");

    String adminToken = login("admin");

    // 人工发布预警（前端「预警发布向导」的同一路径）
    MvcResult created =
        mockMvc
            .perform(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                    .post("/api/warnings")
                    .header("Authorization", "Bearer " + adminToken)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(Map.of(
                        "title", "牯牛塘滑坡临灾预警",
                        "level", "red",
                        "hazardCode", HAZARD,
                        "hazardType", "滑坡",
                        "content", "位移速率超阈值"))))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
            .andReturn();
    JsonNode warning = objectMapper
        .readTree(created.getResponse().getContentAsString(StandardCharsets.UTF_8))
        .path("data");

    String warningId = warning.path("id").asText();
    assertThat(warningId).as("预警应创建成功").isNotBlank();
    // WarningDto 未暴露 unifiedEventCode，关联落库直接查表验证（R13 P1-2）
    String linked = jdbcTemplate.queryForObject(
        "SELECT unified_event_code FROM warning_event WHERE id = ?",
        String.class, Long.parseLong(warningId));
    assertThat(linked).as("人工预警必须关联统一事件").isEqualTo(CODE);

    // 派发预警 → 统一事件应推进到 WARNING_ISSUED
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .post("/api/warnings/" + warningId + "/dispatch")
                .header("Authorization", "Bearer " + adminToken))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());

    assertThat(stateOf(CODE))
        .as("派发后事件必须进入预警已发布状态")
        .isEqualTo("WARNING_ISSUED");
  }
}
