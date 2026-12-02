package cn.disasterguard.common.observability;

import static org.assertj.core.api.Assertions.assertThat;

import cn.disasterguard.common.api.ApiResponse;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

/**
 * 前端错误聚合单元测试。
 *
 * <p>聚合是"运营视角"的数据来源，出错方式比较隐蔽（计数不准、排序不对、
 * 长期运行内存涨），所以单独锁住这几条。
 */
@DisplayName("ClientErrorController — 错误聚合")
class ClientErrorAggregationTest {

  private final ClientErrorController controller = new ClientErrorController();

  /** 用不同 IP 规避每分钟 20 条的上报限流。 */
  private void report(String source, String message, String requestId, int ipSuffix) {
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.setRemoteAddr("10.0." + (ipSuffix / 250) + "." + (ipSuffix % 250 + 1));
    var body = new java.util.HashMap<String, Object>();
    body.put("source", source);
    body.put("message", message);
    if (requestId != null) {
      body.put("requestId", requestId);
    }
    controller.report(body, request);
  }

  @SuppressWarnings("unchecked")
  private List<Map<String, Object>> items() {
    ApiResponse<Map<String, Object>> response = controller.summary(50);
    return (List<Map<String, Object>>) response.data().get("items");
  }

  @Test
  @DisplayName("同一错误多次上报累加计数")
  void accumulatesSameError() {
    for (int i = 0; i < 5; i++) {
      report("vue:render", "Cannot read properties of undefined", "web-1", i);
    }
    List<Map<String, Object>> items = items();
    assertThat(items).hasSize(1);
    assertThat(items.get(0).get("count")).isEqualTo(5L);
    assertThat(items.get(0).get("message")).isEqualTo("Cannot read properties of undefined");
  }

  @Test
  @DisplayName("来源不同视为不同错误")
  void separatesBySource() {
    report("vue:render", "same text", null, 1);
    report("unhandledrejection", "same text", null, 2);

    List<Map<String, Object>> items = items();
    assertThat(items).hasSize(2);
    assertThat(items).allSatisfy(item -> assertThat(item.get("count")).isEqualTo(1L));
  }

  @Test
  @DisplayName("汇总按出现次数降序")
  void sortsByCountDesc() {
    report("vue:api", "rare", null, 1);
    for (int i = 0; i < 6; i++) {
      report("vue:api", "frequent", null, 10 + i);
    }

    List<Map<String, Object>> items = items();
    assertThat(items.get(0).get("message")).isEqualTo("frequent");
    assertThat(items.get(0).get("count")).isEqualTo(6L);
    assertThat(items.get(1).get("message")).isEqualTo("rare");
  }

  @Test
  @DisplayName("limit 生效且不越界")
  void respectsLimit() {
    for (int i = 0; i < 5; i++) {
      report("vue:render", "err-" + i, null, i);
    }
    assertThat(controller.summary(2).data().get("items")).asList().hasSize(2);
    // 超大 limit 不应抛错
    assertThat(controller.summary(9999).data().get("items")).asList().isNotEmpty();
  }

  @Test
  @DisplayName("保留最近一次 requestId，便于反查后端日志")
  void keepsLatestRequestId() {
    report("vue:api", "接口 500", "web-old", 1);
    report("vue:api", "接口 500", "web-new", 2);

    assertThat(items().get(0).get("requestId")).isEqualTo("web-new");
  }

  @Test
  @DisplayName("聚合表有上限，超出后淘汰最久未出现的条目")
  void evictsWhenOverLimit() {
    // 201 个不同错误，超过 MAX_TRACKED(200)
    for (int i = 0; i < 201; i++) {
      report("vue:render", "err-" + i, null, i);
    }
    Map<String, Object> data = controller.summary(500).data();
    int distinct = (int) data.get("distinct");
    assertThat(distinct).as("聚合表不应无限增长").isLessThanOrEqualTo(200);
  }

  @Test
  @DisplayName("限流命中时不计数（避免被刷爆聚合表）")
  void throttledRequestsAreNotCounted() {
    // 同一 IP 连续 25 次：前 20 次计入，之后被限流
    for (int i = 0; i < 25; i++) {
      report("vue:loop", "循环报错", null, 0);
    }
    long count = (long) items().get(0).get("count");
    assertThat(count).as("同 IP 超过每分钟配额后不再累加").isEqualTo(20L);
  }
}
