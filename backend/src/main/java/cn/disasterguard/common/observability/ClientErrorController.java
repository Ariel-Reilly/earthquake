package cn.disasterguard.common.observability;

import cn.disasterguard.common.api.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 前端运行时错误收集端点。
 *
 * <p><b>为什么自建而不是接 Sentry</b>：项目没有 Sentry DSN，且演示/内网环境不一定能
 * 访问外网。这里把错误写进后端结构化日志（WARN 级），既能被日志采集带走，
 * 也不引入外部依赖与账号。接入 Sentry 时只需在前端 reporter 里替换上报实现。
 *
 * <p><b>为什么只写日志、不落库</b>：前端错误可能成批爆发（循环报错、死循环渲染），
 * 落库会瞬间打满磁盘。日志有采集与轮转，代价可控。
 *
 * <p><b>防滥用</b>：匿名可访问（崩溃可能发生在登录页），因此做两层保护 ——
 * 按 IP 的每分钟配额 + 字段长度截断（也顺带防日志注入）。
 */
@RestController
@RequestMapping("/api/client-errors")
public class ClientErrorController {

  private static final Logger log = LoggerFactory.getLogger(ClientErrorController.class);

  /** 单 IP 每分钟最多接收条数。超出直接静默丢弃，避免被刷日志。 */
  private static final int MAX_PER_MINUTE = 20;

  /** 各字段最大长度，防止超长 payload 撑爆日志。 */
  private static final int MAX_MESSAGE = 500;
  private static final int MAX_STACK = 4000;
  private static final int MAX_URL = 500;

  private static final long WINDOW_MILLIS = 60_000L;

  /** IP → 最近一分钟内的上报时间戳。 */
  private final ConcurrentHashMap<String, Deque<Long>> buckets = new ConcurrentHashMap<>();

  @PostMapping
  public ApiResponse<Void> report(@RequestBody(required = false) Map<String, Object> body,
                                  HttpServletRequest request) {
    String ip = clientIp(request);
    if (!allow(ip)) {
      // 静默丢弃：不告诉调用方"被限流"，避免成为探测信号
      return ApiResponse.success(null, null);
    }

    String message = truncate(text(body, "message"), MAX_MESSAGE);
    String stack = truncate(text(body, "stack"), MAX_STACK);
    String url = truncate(text(body, "url"), MAX_URL);
    String source = truncate(text(body, "source"), 40);
    String userAgent = truncate(request.getHeader("User-Agent"), 200);
    String username = currentUsername();
    // 出错那次业务请求的 X-Request-Id（与本次上报请求的 traceId 不同）：
    // 用 `grep \[<requestId>\]` 即可定位到那一次调用的全部后端日志。
    String requestId = truncate(text(body, "requestId"), 64);

    // 单行化，防止日志注入（伪造换行制造假日志条目）
    log.warn("前端错误 source={} user={} ip={} url={} requestId={} message={} ua={} stack={}",
        oneLine(source), oneLine(username), oneLine(ip), oneLine(url),
        oneLine(requestId), oneLine(message), oneLine(userAgent), oneLine(stack));
    return ApiResponse.success(null, null);
  }

  /** 滑动窗口限流：清理过期戳后判断配额。 */
  private boolean allow(String ip) {
    long now = Instant.now().toEpochMilli();
    Deque<Long> timestamps = buckets.computeIfAbsent(ip, k -> new ArrayDeque<>());
    synchronized (timestamps) {
      while (!timestamps.isEmpty() && now - timestamps.peekFirst() > WINDOW_MILLIS) {
        timestamps.pollFirst();
      }
      if (timestamps.size() >= MAX_PER_MINUTE) {
        return false;
      }
      timestamps.addLast(now);
      return true;
    }
  }

  private static String currentUsername() {
    Authentication auth = SecurityContextHolder.getContext().getAuthentication();
    if (auth == null || !auth.isAuthenticated()) {
      return null;
    }
    String name = auth.getName();
    return (name == null || "anonymousUser".equals(name)) ? null : name;
  }

  private static String clientIp(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }

  private static String text(Map<String, Object> body, String key) {
    if (body == null) {
      return null;
    }
    Object value = body.get(key);
    return value == null ? null : String.valueOf(value);
  }

  private static String truncate(String value, int max) {
    if (value == null) {
      return null;
    }
    return value.length() <= max ? value : value.substring(0, max) + "…(truncated)";
  }

  private static String oneLine(String value) {
    if (value == null) {
      return "-";
    }
    return value.replace("\r", " ").replace("\n", " ");
  }
}
