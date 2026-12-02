package cn.disasterguard.confirmation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import cn.disasterguard.PostgresTestBase;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * 确认工作台端到端测试（真实 PG + 真实登录）。
 *
 * <p>这是系统最关键的业务链路：AI 初筛 → 值班员认领 → 确认（转入预警）/ 驳回。
 * 此前 5 个端点零测试覆盖，状态机守卫全靠人工点。
 *
 * <p>守护的不变量：
 * <ol>
 *   <li>认领把 DETECTED 推进到 CONFIRMING，且操作人取登录身份；</li>
 *   <li>只有 CONFIRMING 能确认/驳回 —— 跳过认领直接确认必须被拒；</li>
 *   <li>重复确认被拒（状态已变，不会二次流转）；</li>
 *   <li>驳回进入 REJECTED 终态；</li>
 *   <li>无 confirmation 权限的角色被 403 拦截。</li>
 * </ol>
 */
@SpringBootTest
@AutoConfigureMockMvc
@DisplayName("确认工作台 — 状态机与权限")
class ConfirmationQueueIntegrationTest extends PostgresTestBase {

  private static final String SEED_PREFIX = "EVT-HZ-";

  @Autowired
  private MockMvc mockMvc;

  @Autowired
  private ObjectMapper objectMapper;

  @Autowired
  private JdbcTemplate jdbcTemplate;

  /** 每个用例从「全部待确认」开始，避免状态互相污染。 */
  @BeforeEach
  void resetEventStates() {
    jdbcTemplate.update(
        "UPDATE unified_event SET state = 'DETECTED' WHERE event_code LIKE ?", SEED_PREFIX + "%");
  }

  private String login(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"username\":\"" + username + "\",\"password\":\"admin123\"}"))
            .andExpect(status().isOk())
            .andReturn();
    return objectMapper
        .readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8))
        .path("data")
        .path("token")
        .asText();
  }

  private JsonNode postJson(String path, String token, Object body) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post(path)
                    .header("Authorization", "Bearer " + token)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(body)))
            .andReturn();
    String raw = result.getResponse().getContentAsString(StandardCharsets.UTF_8);
    if (result.getResponse().getStatus() != 200) {
      throw new AssertionError("POST " + path + " -> HTTP " + result.getResponse().getStatus()
          + " body=" + raw);
    }
    return objectMapper.readTree(raw);
  }

  /** 取种子事件的内部 id。 */
  private long eventId(String eventCode) {
    Long id =
        jdbcTemplate.queryForObject(
            "SELECT id FROM unified_event WHERE event_code = ?", Long.class, eventCode);
    assertThat(id).as("种子事件应存在: " + eventCode).isNotNull();
    return id;
  }

  private String stateOf(String eventCode) {
    return jdbcTemplate.queryForObject(
        "SELECT state FROM unified_event WHERE event_code = ?", String.class, eventCode);
  }

  @Test
  @DisplayName("认领把 DETECTED 推进到 CONFIRMING，操作人取登录身份")
  void claimMovesToConfirming() throws Exception {
    String token = login("expert");
    long id = eventId("EVT-HZ-001");

    JsonNode resp =
        postJson("/api/confirmation/queue/" + id + "/claim", token,
            Map.of("operator", "伪造的操作人"));

    assertThat(resp.path("code").asInt()).isZero();
    assertThat(resp.path("data").path("state").asText()).isEqualTo("CONFIRMING");
    // 请求体里的 operator 必须被忽略
    assertThat(resp.path("data").path("assignedTo").asText()).isEqualTo("expert");
    assertThat(stateOf("EVT-HZ-001")).isEqualTo("CONFIRMING");
  }

  @Test
  @DisplayName("跳过认领直接确认被拒（只有 CONFIRMING 可确认）")
  void cannotConfirmWithoutClaim() throws Exception {
    String token = login("expert");
    long id = eventId("EVT-HZ-002");

    JsonNode resp =
        postJson("/api/confirmation/queue/" + id + "/confirm", token, Map.of("reason", "直接确认"));

    assertThat(resp.path("code").asInt()).isEqualTo(400);
    assertThat(stateOf("EVT-HZ-002")).as("状态不应变化").isEqualTo("DETECTED");
  }

  @Test
  @DisplayName("完整链路：认领后确认，事件进入 CONFIRMED")
  void claimThenConfirm() throws Exception {
    String token = login("expert");
    long id = eventId("EVT-HZ-003");

    postJson("/api/confirmation/queue/" + id + "/claim", token, Map.of());
    JsonNode confirmed =
        postJson("/api/confirmation/queue/" + id + "/confirm", token, Map.of("reason", "现场核实属实"));

    assertThat(confirmed.path("code").asInt()).isZero();
    assertThat(confirmed.path("data").path("state").asText()).isEqualTo("CONFIRMED");
    assertThat(confirmed.path("data").path("confirmedBy").asText()).isEqualTo("expert");
    assertThat(stateOf("EVT-HZ-003")).isEqualTo("CONFIRMED");
  }

  @Test
  @DisplayName("重复确认被拒，不会二次流转")
  void cannotConfirmTwice() throws Exception {
    String token = login("expert");
    long id = eventId("EVT-HZ-004");

    postJson("/api/confirmation/queue/" + id + "/claim", token, Map.of());
    postJson("/api/confirmation/queue/" + id + "/confirm", token, Map.of());
    JsonNode second =
        postJson("/api/confirmation/queue/" + id + "/confirm", token, Map.of());

    assertThat(second.path("code").asInt()).isEqualTo(400);
    assertThat(stateOf("EVT-HZ-004")).isEqualTo("CONFIRMED");
  }

  @Test
  @DisplayName("认领后驳回，事件进入 REJECTED 终态")
  void claimThenReject() throws Exception {
    String token = login("expert");
    long id = eventId("EVT-HZ-005");

    postJson("/api/confirmation/queue/" + id + "/claim", token, Map.of());
    JsonNode rejected =
        postJson("/api/confirmation/queue/" + id + "/reject", token, Map.of("reason", "误报"));

    assertThat(rejected.path("code").asInt()).isZero();
    assertThat(stateOf("EVT-HZ-005")).isEqualTo("REJECTED");
  }

  @Test
  @DisplayName("无 confirmation 权限的角色被 403 拦截")
  void roleWithoutPermissionIsForbidden() throws Exception {
    String token = login("fieldops");
    long id = eventId("EVT-HZ-001");

    MvcResult result =
        mockMvc
            .perform(
                post("/api/confirmation/queue/" + id + "/claim")
                    .header("Authorization", "Bearer " + token)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{}"))
            .andReturn();

    assertThat(result.getResponse().getStatus()).isEqualTo(403);
    assertThat(stateOf("EVT-HZ-001")).as("被拒后状态不变").isEqualTo("DETECTED");
  }
}
