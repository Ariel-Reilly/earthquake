package cn.disasterguard.common.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 后端身份标记过滤器。
 *
 * <p>起因（2026-12-11）：截图脚本用 `GET /api/system/health` 判断「后端是否在跑」，
 * 而本地 fixture 替身也实现了该端点，于是后端因端口占用启动失败时，脚本把替身数据
 * 当成真库数据出图（详见 frontend/reports/phase12-role-guard.md）。健康检查只能证明
 * 「有东西在回答」，不能证明「回答的是本项目后端」。
 *
 * <p>本过滤器给每个响应加 {@code X-DG-Backend: disasterguard-backend}，作为不可含糊的
 * 身份标记；核验脚本必须命中该头，否则拒绝在替身上产出结论。头名与值刻意不写进
 * fixture（fixture 只发 {@code X-DG-Fixture: 1}），避免替身「顺手支持」后又变成可冒充。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class BackendIdentityFilter extends OncePerRequestFilter {

  /** 响应头名：核验脚本按此判断响应是否来自真后端。 */
  public static final String HEADER = "X-DG-Backend";

  /** 响应头值：固定标识，不含版本号，避免每次发版都要改脚本。 */
  public static final String VALUE = "disasterguard-backend";

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                  FilterChain filterChain) throws ServletException, IOException {
    response.setHeader(HEADER, VALUE);
    filterChain.doFilter(request, response);
  }
}
