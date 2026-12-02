package cn.disasterguard.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import cn.disasterguard.PostgresTestBase;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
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
 * 账号安全数据隔离契约测试（真实 PG + 真实登录 + 真实安全过滤链）。
 *
 * <p>守护的不变量：
 * <ol>
 *   <li>普通角色（值班员 / 专家 …）只能读到自己的登录历史、会话、审计；</li>
 *   <li>{@code admin} / {@code system_admin} 拥有全局视角，能看到多个账号的记录；</li>
 *   <li>{@code user_id} 为 NULL 的存量演示数据不返回给任何人（旧数据已归档）；</li>
 *   <li>普通角色撤销他人会话时按「不存在」处理，不泄露会话归属；</li>
 *   <li>会话列表标记 {@code current}，前端据此保护当前会话；</li>
 *   <li>安全设置返回的是「当前登录者」的真实信息，而非硬编码的 admin。</li>
 * </ol>
 */
@SpringBootTest
@AutoConfigureMockMvc
@DisplayName("账号安全 — 数据隔离契约")
class AccountSecurityIsolationTest extends PostgresTestBase {

  private static final String SEED_PASSWORD = "admin123";

  @Autowired
  private MockMvc mockMvc;

  @Autowired
  private ObjectMapper objectMapper;

  @Autowired
  private JdbcTemplate jdbcTemplate;

  // ---------- 辅助 ----------

  private String loginAndGetToken(String username) throws Exception {
    String body = "{\"username\":\"" + username + "\",\"password\":\"" + SEED_PASSWORD + "\"}";
    MvcResult result =
        mockMvc
            .perform(
                post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(body))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode json =
        objectMapper.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    String token = json.path("data").path("token").asText();
    assertThat(token).as("登录应返回 token: " + username).isNotBlank();
    return token;
  }

  private JsonNode getData(String path, String token) throws Exception {
    MvcResult result =
        mockMvc
            .perform(get(path).header("Authorization", "Bearer " + token))
            .andExpect(status().isOk())
            .andReturn();
    return objectMapper
        .readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8))
        .path("data");
  }

  // ---------- 隔离 ----------

  @Test
  @DisplayName("值班员只能读到自己账号的登录历史")
  void attendantSeesOnlyOwnLoginHistory() throws Exception {
    String token = loginAndGetToken("duty");
    JsonNode items = getData("/api/account/login-history?size=100", token).path("items");

    assertThat(items.isArray()).isTrue();
    assertThat(items.size()).as("种子 + 本次登录应至少产生 1 条").isGreaterThan(0);
    for (JsonNode item : items) {
      assertThat(item.path("username").asText()).isEqualTo("duty");
    }
  }

  @Test
  @DisplayName("值班员只能读到自己账号的活跃会话与审计")
  void attendantSeesOnlyOwnSessionsAndAudit() throws Exception {
    String token = loginAndGetToken("duty");

    JsonNode sessions = getData("/api/account/sessions", token);
    assertThat(sessions.size()).isGreaterThan(0);
    for (JsonNode session : sessions) {
      assertThat(session.path("username").asText()).isEqualTo("duty");
    }

    JsonNode audit = getData("/api/account/audit?size=100", token).path("items");
    for (JsonNode row : audit) {
      assertThat(row.path("username").asText()).isEqualTo("duty");
    }
  }

  @Test
  @DisplayName("超管拥有全局视角：能看到多个账号的记录")
  void adminSeesAllAccounts() throws Exception {
    String token = loginAndGetToken("admin");
    JsonNode items = getData("/api/account/login-history?size=300", token).path("items");

    Set<String> owners = new HashSet<>();
    for (JsonNode item : items) {
      owners.add(item.path("username").asText());
    }
    assertThat(owners).as("超管应看到不止一个账号的登录历史").hasSizeGreaterThan(1);
  }

  @Test
  @DisplayName("系统管理员同样拥有全局视角")
  void systemAdminSeesAllAccounts() throws Exception {
    String token = loginAndGetToken("sysadmin");
    JsonNode items = getData("/api/account/login-history?size=300", token).path("items");

    Set<String> owners = new HashSet<>();
    for (JsonNode item : items) {
      owners.add(item.path("username").asText());
    }
    assertThat(owners).size().isGreaterThan(1);
  }

  @Test
  @DisplayName("user_id 为 NULL 的存量数据不返回给任何人")
  void legacyRowsWithoutOwnerAreHidden() throws Exception {
    long legacyId = 9_900_001L;
    String payload =
        "{\"id\":9900001,\"username\":\"ghost_legacy\","
            + "\"loggedInAt\":\"2020-01-01T00:00:00Z\",\"status\":\"SUCCESS\"}";
    jdbcTemplate.update(
        "INSERT INTO login_history_entry (id, user_id, payload) VALUES (?, NULL, ?::jsonb) "
            + "ON CONFLICT (id) DO NOTHING",
        legacyId,
        payload);
    try {
      String adminToken = loginAndGetToken("admin");
      JsonNode items = getData("/api/account/login-history?size=500", adminToken).path("items");
      for (JsonNode item : items) {
        assertThat(item.path("id").asLong()).isNotEqualTo(legacyId);
        assertThat(item.path("username").asText()).isNotEqualTo("ghost_legacy");
      }
    } finally {
      jdbcTemplate.update("DELETE FROM login_history_entry WHERE id = ?", legacyId);
    }
  }

  // ---------- 越权 ----------

  @Test
  @DisplayName("普通角色撤销他人会话按「不存在」处理")
  void attendantCannotRevokeOthersSession() throws Exception {
    String adminToken = loginAndGetToken("admin");
    String adminSessionId = null;
    for (JsonNode session : getData("/api/account/sessions", adminToken)) {
      if ("admin".equals(session.path("username").asText())) {
        adminSessionId = session.path("sessionId").asText();
        break;
      }
    }
    assertThat(adminSessionId).as("应能取到 admin 的会话").isNotBlank();

    String dutyToken = loginAndGetToken("duty");
    MvcResult result =
        mockMvc
            .perform(
                delete("/api/account/sessions/" + adminSessionId)
                    .header("Authorization", "Bearer " + dutyToken))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode body =
        objectMapper.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    assertThat(body.path("code").asInt()).as("越权撤销应返回 404 而非成功").isEqualTo(404);

    // 会话必须还在
    JsonNode stillThere = getData("/api/account/sessions", adminToken);
    boolean found = false;
    for (JsonNode session : stillThere) {
      if (adminSessionId.equals(session.path("sessionId").asText())) {
        found = true;
        break;
      }
    }
    assertThat(found).as("越权撤销不应真正删除会话").isTrue();
  }

  // ---------- 契约字段 ----------

  @Test
  @DisplayName("会话列表标记 current，且返回 sessionId")
  void sessionsMarkCurrentSession() throws Exception {
    String token = loginAndGetToken("expert");
    JsonNode sessions = getData("/api/account/sessions", token);

    boolean hasCurrent = false;
    for (JsonNode session : sessions) {
      assertThat(session.path("sessionId").asText()).isNotBlank();
      if (session.path("current").asBoolean()) {
        hasCurrent = true;
      }
    }
    assertThat(hasCurrent).as("当前登录的会话应被标记 current").isTrue();
  }

  @Test
  @DisplayName("安全设置返回当前登录者信息，而非硬编码 admin")
  void securityReturnsCurrentUser() throws Exception {
    String expertToken = loginAndGetToken("expert");
    JsonNode expert = getData("/api/account/security", expertToken);
    assertThat(expert.path("username").asText()).isEqualTo("expert");
    assertThat(expert.path("realName").asText()).isEqualTo("张海燕");
    assertThat(expert.path("globalView").asBoolean()).isFalse();

    String adminToken = loginAndGetToken("admin");
    JsonNode admin = getData("/api/account/security", adminToken);
    assertThat(admin.path("username").asText()).isEqualTo("admin");
    assertThat(admin.path("globalView").asBoolean()).isTrue();
  }

  @Test
  @DisplayName("会话滑动窗口：同账号反复登录只保留最近 5 条，当前会话不被误删")
  void sessionWindowKeepsLatestFive() throws Exception {
    String lastToken = null;
    for (int i = 0; i < 8; i++) {
      lastToken = loginAndGetToken("aiengineer");
    }

    Long userId =
        jdbcTemplate.queryForObject(
            "SELECT id FROM sys_user WHERE username = 'aiengineer'", Long.class);
    Integer stored =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM login_session WHERE user_id = ?", Integer.class, userId);
    assertThat(stored).as("超过上限的旧会话应被物理删除").isEqualTo(5);

    JsonNode sessions = getData("/api/account/sessions", lastToken);
    assertThat(sessions.size()).isEqualTo(5);

    boolean hasCurrent = false;
    for (JsonNode session : sessions) {
      if (session.path("current").asBoolean()) {
        hasCurrent = true;
      }
    }
    assertThat(hasCurrent).as("最后一次登录的会话必须保留并标记为当前").isTrue();
  }
}
