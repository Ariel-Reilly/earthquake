package cn.disasterguard.config;

import java.util.Arrays;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class CorsConfig implements WebMvcConfigurer {

  @Value("${disasterguard.frontend-origin:http://localhost:5173,http://127.0.0.1:5173}")
  private String frontendOrigin;

  @Override
  public void addCorsMappings(CorsRegistry registry) {
    // 支持逗号分隔多域：配置 "http://a.com,http://b.com" 时会正确拆开
    String[] origins = Arrays.stream(frontendOrigin.split(","))
        .map(String::trim)
        .filter(s -> !s.isBlank())
        .toArray(String[]::new);
    if (origins.length == 0) {
      origins = new String[]{"http://localhost:5173"};
    }
    // 仅允许必要的请求头，避免敏感信息通过 CORS 泄露。
    // X-Request-Id 由前端 httpClient 每次请求自动生成；RequestIdFilter 会沿用它写入
    // 日志与响应头，前端报错时再带上同一个 id 上报，形成「报错 ↔ 后端日志」对账链路。
    // 之前漏配该头，导致从 127.0.0.1:5173 直连 localhost:8080 时预检失败
    // （Request header field x-request-id is not allowed by Access-Control-Allow-Headers）。
    // 同时暴露响应头，前端才能读到后端回传的 traceId。
    registry.addMapping("/**")
        .allowedOrigins(origins)
        .allowedMethods("GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS")
        .allowedHeaders(
            "Accept",
            "Accept-Language",
            "Authorization",
            "Content-Type",
            "X-Requested-With",
            "X-Request-Id",
            "X-User",
            "X-Device-Key"
        )
        .exposedHeaders("Authorization", "Content-Disposition", "X-Request-Id")
        .allowCredentials(true)
        .maxAge(3600);  // 预检缓存 1h
  }
}
