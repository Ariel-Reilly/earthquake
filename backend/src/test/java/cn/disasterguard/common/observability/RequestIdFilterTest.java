package cn.disasterguard.common.observability;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

/**
 * {@link RequestIdFilter} 单元测试。
 *
 * <p>这层逻辑有三个容易出错的地方，都值得锁住：
 * 1. 合法 id 必须原样透传（否则前端上报的 id 对不上后端日志）；
 * 2. 非法 id（含注入字符 / 超长）必须被替换（否则可伪造日志条目）；
 * 3. MDC 必须在请求结束后清理（Tomcat 复用线程，不清理会串到下一个请求）。
 */
@DisplayName("RequestIdFilter — 请求关联 id")
class RequestIdFilterTest {

  private final RequestIdFilter filter = new RequestIdFilter();

  private MockHttpServletResponse run(MockHttpServletRequest request, FilterChain chain)
      throws Exception {
    MockHttpServletResponse response = new MockHttpServletResponse();
    filter.doFilter(request, response, chain);
    return response;
  }

  @Test
  @DisplayName("合法 id 原样透传，并在链路执行期间写入 MDC")
  void passesThroughValidId() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader(RequestIdFilter.HEADER, "web-abc-123");

    final String[] seenInMdc = new String[1];
    FilterChain chain = (req, res) -> seenInMdc[0] = MDC.get(RequestIdFilter.MDC_KEY);

    MockHttpServletResponse response = run(request, chain);

    assertThat(seenInMdc[0]).as("链路内应能读到 traceId").isEqualTo("web-abc-123");
    assertThat(response.getHeader(RequestIdFilter.HEADER)).isEqualTo("web-abc-123");
  }

  @Test
  @DisplayName("未传 id 时服务端生成 16 位十六进制")
  void generatesWhenMissing() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest();
    MockHttpServletResponse response = run(request, (req, res) -> { });

    String id = response.getHeader(RequestIdFilter.HEADER);
    assertThat(id).isNotNull();
    assertThat(id).hasSize(16);
    assertThat(id).matches("[0-9a-f]{16}");
  }

  @Test
  @DisplayName("含非法字符的 id 被替换（防日志注入）")
  void rejectsIllegalCharacters() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader(RequestIdFilter.HEADER, "bad@value");

    MockHttpServletResponse response = run(request, (req, res) -> { });

    String id = response.getHeader(RequestIdFilter.HEADER);
    assertThat(id).isNotEqualTo("bad@value");
    assertThat(id).matches("[0-9a-f]{16}");
  }

  @Test
  @DisplayName("超长 id 被替换（防止污染日志）")
  void rejectsTooLongId() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader(RequestIdFilter.HEADER, "a".repeat(100));

    MockHttpServletResponse response = run(request, (req, res) -> { });

    String id = response.getHeader(RequestIdFilter.HEADER);
    assertThat(id).hasSize(16);
    assertThat(id).matches("[0-9a-f]{16}");
  }

  @Test
  @DisplayName("请求结束后清理 MDC（线程复用时不串号）")
  void clearsMdcAfterRequest() throws Exception {
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader(RequestIdFilter.HEADER, "web-cleanup");

    run(request, (req, res) -> { });

    assertThat(MDC.get(RequestIdFilter.MDC_KEY)).as("线程归还前必须清空").isNull();
  }

  @Test
  @DisplayName("链路抛异常时也要清理 MDC")
  void clearsMdcEvenOnFailure() {
    MockHttpServletRequest request = new MockHttpServletRequest();
    request.addHeader(RequestIdFilter.HEADER, "web-boom");

    try {
      run(request, (req, res) -> {
        throw new IllegalStateException("boom");
      });
    } catch (Exception expected) {
      // 过滤器不应吞掉业务异常
    }

    assertThat(MDC.get(RequestIdFilter.MDC_KEY)).isNull();
  }
}
