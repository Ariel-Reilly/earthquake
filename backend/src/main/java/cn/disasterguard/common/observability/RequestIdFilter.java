package cn.disasterguard.common.observability;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 为每个请求建立 traceId，写入 MDC 并回传响应头。
 *
 * <p><b>解决什么问题</b>：一次请求会打出多行日志（鉴权、SQL、业务、异常），
 * 没有关联标识时只能靠时间戳猜哪几行属于同一次调用。
 *
 * <p><b>为什么沿用前端传来的 id</b>：前端 API 客户端会自己生成 {@code X-Request-Id}
 * 并在失败时把它附到 Error 上，最终随 {@code /api/client-errors} 上报。后端沿用同一个值，
 * 就能从"用户看到的报错"直接 grep 到"那次请求的全部后端日志"。
 * 只有缺失或格式非法时才由服务端生成。
 *
 * <p><b>为什么校验格式</b>：这个值会进日志。若原样接受换行符，攻击者可以伪造日志条目
 * （日志注入）。只接受 {@code [A-Za-z0-9._-]} 且长度不超过 64。
 *
 * <p>顺序设为最高优先级：必须早于 Spring Security，否则 401/403 这类
 * 在过滤器链中断的请求拿不到 traceId。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestIdFilter extends OncePerRequestFilter {

  public static final String HEADER = "X-Request-Id";
  public static final String MDC_KEY = "traceId";

  /** 只允许安全字符，避免日志注入；长度上限防止超长头污染日志。 */
  private static final Pattern VALID = Pattern.compile("[A-Za-z0-9._-]{1,64}");

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                  FilterChain chain) throws ServletException, IOException {
    String incoming = request.getHeader(HEADER);
    String traceId = (incoming != null && VALID.matcher(incoming).matches())
        ? incoming
        : generate();
    MDC.put(MDC_KEY, traceId);
    // 回传响应头：前端据此把报错和这次请求对上
    response.setHeader(HEADER, traceId);
    try {
      chain.doFilter(request, response);
    } finally {
      // 线程池复用，必须清理，否则下一个请求会串到上一个 traceId
      MDC.remove(MDC_KEY);
    }
  }

  /**
   * 异步派发时也要保留 traceId。
   *
   * <p>默认实现会在 async dispatch 上跳过本过滤器，导致 DeferredResult / SSE 的后续日志
   * 丢掉 traceId。返回 false 表示「异步派发也执行」。
   */
  @Override
  protected boolean shouldNotFilterAsyncDispatch() {
    return false;
  }

  private static String generate() {
    return UUID.randomUUID().toString().replace("-", "").substring(0, 16);
  }
}
