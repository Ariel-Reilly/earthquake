package cn.disasterguard.emergency;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
 * 资源指派落库契约测试（R12 P2-3，真实 PG + 真实登录）。
 *
 * <p>原实现只校验参数就返回「资源分配成功」，全程无 save —— 刷新即丢，
 * 且前端传 {@code hazardCode} 而后端读 {@code taskCode}，实际点一次就 400。
 *
 * <p>守护的不变量：
 * <ol>
 *   <li>指派真正写入 {@code resource_assignment}，并把资源置为已派出；</li>
 *   <li>列表返回中文状态与 {@code currentTask}，前端可直接展示；</li>
 *   <li>改派会把旧记录置 RELEASED，不产生两条生效指派；</li>
 *   <li>释放后资源回到可用；</li>
 *   <li>无 {@code resource:assign} 的角色不能指派。</li>
 * </ol>
 */
@SpringBootTest
@AutoConfigureMockMvc
@DisplayName("资源指派 — 落库契约")
class ResourceAssignmentIntegrationTest extends PostgresTestBase {

  @Autowired
  private MockMvc mockMvc;

  @Autowired
  private ObjectMapper objectMapper;

  @Autowired
  private JdbcTemplate jdbcTemplate;

  /** 每个用例从干净状态开始：先前的指派与资源状态会互相干扰断言。 */
  @BeforeEach
  void resetAssignments() {
    jdbcTemplate.update("DELETE FROM resource_assignment");
    jdbcTemplate.update("UPDATE resource SET status = 'AVAILABLE' WHERE status = 'DEPLOYED'");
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
    int httpStatus = result.getResponse().getStatus();
    if (httpStatus != 200) {
      throw new AssertionError(
          "POST " + path + " -> HTTP " + httpStatus + " body=" + raw);
    }
    return objectMapper.readTree(raw);
  }

  private JsonNode getJson(String path, String token) throws Exception {
    MvcResult result =
        mockMvc
            .perform(get(path).header("Authorization", "Bearer " + token))
            .andExpect(status().isOk())
            .andReturn();
    return objectMapper.readTree(
        result.getResponse().getContentAsString(StandardCharsets.UTF_8));
  }

  /** 取一个库里真实存在的资源 id（data.sql 种子 RS-001…）。 */
  private long firstResourceId() {
    Long id = jdbcTemplate.queryForObject("SELECT min(id) FROM resource", Long.class);
    assertThat(id).as("data.sql 应注入资源种子").isNotNull();
    return id;
  }

  private int activeAssignmentCount(long resourceId) {
    Integer count =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM resource_assignment WHERE resource_id = ? AND status = 'ASSIGNED'",
            Integer.class,
            resourceId);
    return count == null ? 0 : count;
  }

  @Test
  @DisplayName("现场运维指派成功并真正落库，资源状态变为已派出")
  void maintenanceCanAssignAndPersists() throws Exception {
    long resourceId = firstResourceId();
    String token = login("fieldops");

    Map<String, Object> body =
        Map.of(
            "resourceId", resourceId,
            "hazardCode", "GS-001",
            "priority", "P1",
            "note", "测试指派",
            "operator", "伪造的操作人");

    JsonNode response = postJson("/api/resources/assign", token, body);
    assertThat(response.path("code").asInt()).isZero();
    JsonNode data = response.path("data");
    assertThat(data.path("hazardCode").asText()).isEqualTo("GS-001");
    assertThat(data.path("status").asText()).isEqualTo("ASSIGNED");
    assertThat(data.path("assignmentId").asLong()).isPositive();
    // 操作人以服务端身份为准，不采信请求体
    assertThat(data.path("operator").asText()).isEqualTo("fieldops");

    // 落库
    Integer rows =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM resource_assignment WHERE resource_id = ? AND hazard_code = ?",
            Integer.class,
            resourceId,
            "GS-001");
    assertThat(rows).isEqualTo(1);

    // 资源状态
    String status =
        jdbcTemplate.queryForObject(
            "SELECT status FROM resource WHERE id = ?", String.class, resourceId);
    assertThat(status).isEqualTo("DEPLOYED");
  }

  @Test
  @DisplayName("列表返回中文状态与 currentTask，前端可直接展示")
  void listShowsChineseStatusAndCurrentTask() throws Exception {
    long resourceId = firstResourceId();
    String token = login("fieldops");
    postJson(
        "/api/resources/assign",
        token,
        Map.of("resourceId", resourceId, "hazardCode", "GS-002", "priority", "P0"));

    JsonNode list = getJson("/api/resources?size=50", token);
    // PageResponse 字段是 records（不是 items）
    JsonNode items = list.path("data").path("records");
    JsonNode target = null;
    for (JsonNode item : items) {
      if (item.path("resourceId").asLong() == resourceId) {
        target = item;
        break;
      }
    }
    assertThat(target).as("列表中应能找到该资源").isNotNull();
    assertThat(target.path("status").asText()).isEqualTo("已派出");
    assertThat(target.path("statusCode").asText()).isEqualTo("DEPLOYED");
    assertThat(target.path("currentTask").path("hazardCode").asText()).isEqualTo("GS-002");
  }

  @Test
  @DisplayName("改派把旧记录置 RELEASED，不产生两条生效指派")
  void reassignReleasesPrevious() throws Exception {
    long resourceId = firstResourceId();
    String token = login("fieldops");
    postJson(
        "/api/resources/assign",
        token,
        Map.of("resourceId", resourceId, "hazardCode", "GS-003", "priority", "P1"));
    postJson(
        "/api/resources/assign",
        token,
        Map.of("resourceId", resourceId, "hazardCode", "GS-004", "priority", "P1"));

    assertThat(activeAssignmentCount(resourceId)).as("同一资源只能有一条生效指派").isEqualTo(1);

    Integer released =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM resource_assignment WHERE resource_id = ? AND status = 'RELEASED'",
            Integer.class,
            resourceId);
    assertThat(released).isGreaterThanOrEqualTo(1);

    String activeHazard =
        jdbcTemplate.queryForObject(
            "SELECT hazard_code FROM resource_assignment WHERE resource_id = ? AND status = 'ASSIGNED'",
            String.class,
            resourceId);
    assertThat(activeHazard).isEqualTo("GS-004");
  }

  @Test
  @DisplayName("释放指派后资源回到可用")
  void releaseRestoresAvailability() throws Exception {
    long resourceId = firstResourceId();
    String token = login("fieldops");
    JsonNode assigned =
        postJson(
                "/api/resources/assign",
                token,
                Map.of("resourceId", resourceId, "hazardCode", "GS-005", "priority", "P2"))
            .path("data");
    long assignmentId = assigned.path("assignmentId").asLong();
    assertThat(assignmentId).isPositive();

    JsonNode released = postJson("/api/resources/" + assignmentId + "/release", token, Map.of());
    assertThat(released.path("code").asInt()).isZero();
    assertThat(released.path("data").path("status").asText()).isEqualTo("RELEASED");

    String resourceStatus =
        jdbcTemplate.queryForObject(
            "SELECT status FROM resource WHERE id = ?", String.class, resourceId);
    assertThat(resourceStatus).isEqualTo("AVAILABLE");
    assertThat(activeAssignmentCount(resourceId)).isZero();
  }

  @Test
  @DisplayName("无 resource:assign 的角色不能指派")
  void roleWithoutPermissionIsForbidden() throws Exception {
    long resourceId = firstResourceId();
    String token = login("expert");
    MvcResult result =
        mockMvc
            .perform(
                post("/api/resources/assign")
                    .header("Authorization", "Bearer " + token)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        objectMapper.writeValueAsString(
                            Map.of("resourceId", resourceId, "hazardCode", "GS-006"))))
            .andReturn();
    // 权限不足由 Spring Security 拒绝（403），不进入控制器
    assertThat(result.getResponse().getStatus())
        .as("expert 无 resource:assign，应被拒绝；实际 body="
            + result.getResponse().getContentAsString(StandardCharsets.UTF_8))
        .isEqualTo(403);
    assertThat(activeAssignmentCount(resourceId)).isZero();
  }
}
