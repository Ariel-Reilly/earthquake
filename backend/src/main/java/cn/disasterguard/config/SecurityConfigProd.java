package cn.disasterguard.config;

import cn.disasterguard.common.security.DeviceAuthFilter;
import cn.disasterguard.common.security.JwtAuthenticationFilter;
import cn.disasterguard.common.security.RateLimitFilter;
import cn.disasterguard.device.repository.MonitoringDeviceRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

/**
 * 生产环境 SecurityFilterChain（prod profile）。
 *
 * 与默认 SecurityConfig 的主要区别：
 * - Swagger UI / API Docs 不再 permitAll，生产环境应关闭或限内部 IP 访问
 * - 如需在生产开启 Swagger，请通过环境变量 SWAGGER_ENABLED=true 显式启用
 *
 * @see SecurityConfig 默认配置（非 prod 环境）
 */
@Profile("prod")
@Configuration
@EnableMethodSecurity
public class SecurityConfigProd {

  @Value("${disasterguard.device.auth-strict-mode:true}")
  private boolean deviceAuthStrictMode;

  @Value("${disasterguard.security.dev-users-enabled:false}")
  private boolean devUsersEnabled;

  @Value("${swagger.enabled:false}")
  private boolean swaggerEnabled;

  /** 管理端口：独立端口上的 actuator 允许匿名（部署上仅绑回环/内网），设为 0 则不生效。 */
  @Value("${management.server.port:0}")
  private int managementPort;

  @Bean
  public SecurityFilterChain securityFilterChainProd(HttpSecurity http, JwtAuthenticationFilter jwtAuthenticationFilter,
      MonitoringDeviceRepository deviceRepository, RateLimitFilter rateLimitFilter) throws Exception {
    DeviceAuthFilter deviceAuthFilter = new DeviceAuthFilter(deviceRepository, deviceAuthStrictMode);
    return http
        .csrf(AbstractHttpConfigurer::disable)
        .cors(Customizer.withDefaults())
        .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(auth -> {
          // 管理端口（默认 9091）只承载 actuator 且仅绑回环/内网，整体匿名放行，
          // 便于 Prometheus 无 JWT 抓取；业务端口上的 /actuator/** 仍需管理员。
          if (managementPort > 0) {
            auth.requestMatchers(request -> request.getLocalPort() == managementPort).permitAll();
          }
          // Swagger：默认禁用（生产不应暴露接口文档）；设置 swagger.enabled=true 可临时开启
          if (swaggerEnabled) {
            auth.requestMatchers("/swagger-ui/**", "/v3/api-docs/**", "/swagger-ui.html").permitAll();
          }
          // 与 SecurityConfig 保持一致：logout 被 JwtAuthenticationFilter 跳过，
          // 必须 permitAll 才能走到控制器里由 Authorization 头自行验签吊销。
          auth
              .requestMatchers("/actuator/health", "/actuator/health/**").permitAll()
              // 前端崩溃上报：可能发生在登录页（未认证），故匿名放行；
              // 服务端有按 IP 的每分钟配额与字段截断，不会被打满日志。
              .requestMatchers(HttpMethod.POST, "/api/client-errors").permitAll()
              .requestMatchers("/actuator/**").hasAnyRole("ADMIN", "SYSTEM_ADMIN")
              .requestMatchers("/api/system/health", "/api/auth/login",
                  "/api/auth/logout").permitAll()
              // 注册申请链路：与 SecurityConfig 保持一致（prod 也必须放行，
              // 否则 prod 下匿名用户连图形验证码都取不到，功能直接不可用）。
              .requestMatchers(HttpMethod.GET, "/api/auth/captcha",
                  "/api/auth/register/status").permitAll()
              .requestMatchers(HttpMethod.POST, "/api/auth/register",
                  "/api/auth/register/send-code").permitAll()
              .requestMatchers("/ws").permitAll()
              // R5 P1-4：prod 回归修复。非 prod 的 SecurityConfig 早已限制为 GET-only，
              // 这里却对整个前缀 permitAll，导致 WeatherController 的
              // POST /api/weather/products/refresh 在生产可被匿名触发回源拉取外部资源。
              .requestMatchers(HttpMethod.GET, "/api/weather/**").permitAll()
              .requestMatchers(HttpMethod.GET, "/api/sentinel/**").permitAll()
              // R10：设备数据上报放宽为「已认证」——设备走 X-Device-Key（ROLE_DEVICE/device:report），
              // 后台补录走 JWT + devices:edit。精确权限由 @PreAuthorize 判定，
              // 写死 hasRole("DEVICE") 会让后台补录一律 403。
              .requestMatchers("/api/devices/{deviceCode}/data").authenticated()
              .anyRequest().authenticated();
        })
        .addFilterBefore(rateLimitFilter, UsernamePasswordAuthenticationFilter.class)
        .addFilterBefore(deviceAuthFilter, UsernamePasswordAuthenticationFilter.class)
        .addFilterAfter(jwtAuthenticationFilter, DeviceAuthFilter.class)
        .httpBasic(AbstractHttpConfigurer::disable)
        .formLogin(AbstractHttpConfigurer::disable)
        .build();
  }

  @Bean
  public PasswordEncoder passwordEncoderProd() {
    return new BCryptPasswordEncoder();
  }
}
