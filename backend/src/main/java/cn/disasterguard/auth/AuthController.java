package cn.disasterguard.auth;

import cn.disasterguard.auth.entity.LoginHistoryEntry;
import cn.disasterguard.auth.entity.LoginSession;
import cn.disasterguard.auth.entity.SysUser;
import cn.disasterguard.auth.jwt.JwtService;
import cn.disasterguard.auth.repository.LoginHistoryEntryRepository;
import cn.disasterguard.auth.repository.LoginSessionRepository;
import cn.disasterguard.auth.security.CurrentUser;
import cn.disasterguard.auth.security.DbUserDetailsService;
import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.common.security.JwtAuthenticationFilter;
import cn.disasterguard.realtime.WsTicketStore;
import io.jsonwebtoken.Claims;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import cn.disasterguard.auth.dto.LoginRequest;
import cn.disasterguard.auth.dto.LoginResponse;
import cn.disasterguard.auth.dto.ChangePasswordRequest;
import cn.disasterguard.auth.dto.ChangePasswordResponse;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

  private static final Logger log = LoggerFactory.getLogger(AuthController.class);

  /** 每个账号保留的活跃会话上限（滑动窗口），超出即删除最旧的。 */
  private static final int MAX_SESSIONS_PER_USER = 5;

  private final JwtService jwtService;
  private final DbUserDetailsService userDetailsService;
  private final PasswordEncoder passwordEncoder;
  private final cn.disasterguard.auth.repository.SysUserRepository userRepository;
  private final WsTicketStore ticketRepository;
  /** 登录历史/会话落库：让「账号安全」页展示真实数据，而不是只有种子。 */
  private final LoginHistoryEntryRepository loginHistoryRepository;
  private final LoginSessionRepository sessionRepository;

  public AuthController(JwtService jwtService,
                        DbUserDetailsService userDetailsService,
                        PasswordEncoder passwordEncoder,
                        cn.disasterguard.auth.repository.SysUserRepository userRepository,
                        WsTicketStore ticketRepository,
                        LoginHistoryEntryRepository loginHistoryRepository,
                        LoginSessionRepository sessionRepository) {
    this.jwtService = jwtService;
    this.userDetailsService = userDetailsService;
    this.passwordEncoder = passwordEncoder;
    this.userRepository = userRepository;
    this.ticketRepository = ticketRepository;
    this.loginHistoryRepository = loginHistoryRepository;
    this.sessionRepository = sessionRepository;
  }

  @PostMapping("/login")
  public ApiResponse<LoginResponse> login(@Valid @RequestBody LoginRequest loginRequest,
                                          HttpServletRequest httpRequest) {
    // 支持用户名 / 手机号 / 邮箱登录：DbUserDetailsService 解析后返回规范用户名
    var userDetails = userDetailsService.loadUserByUsername(loginRequest.username());
    String canonicalUsername = userDetails.getUsername();

    // 无论 DB 用户还是内存 fallback，都必须校验 BCrypt 密码。
    // 旧逻辑对 fallback 用户接受任意非空密码，构成"任意账号任意密码可登录"的后门；
    // 这里统一用 PasswordEncoder 校验 DbUserDetailsService 返回的 hash。
    if (!passwordEncoder.matches(loginRequest.password(), userDetails.getPassword())) {
      log.warn("登录失败：密码错误 user={}", loginRequest.username());
      // 失败也留痕（无 user_id 归属时不写，避免污染别人的记录表）
      recordLoginHistory(loginRequest.username(), null, "FAILED", httpRequest, null);
      return ApiResponse.fail(401, "用户名或密码错误");
    }
    boolean dbUser = userDetails.getPassword().startsWith("$2b$") || userDetails.getPassword().startsWith("$2a$");
    SysUser sysUser = null;
    if (dbUser) {
      var found = userRepository.findByUsername(canonicalUsername);
      if (found.isPresent()) {
        sysUser = found.get();
        sysUser.setLastLoginAt(OffsetDateTime.now());
        userRepository.save(sysUser);
      }
    } else {
      log.info("登录成功（dev fallback 用户）user={}", canonicalUsername);
    }

    // 从 authorities 提取角色
    String role = "USER";
    for (var auth : userDetails.getAuthorities()) {
      if (auth.getAuthority().startsWith("ROLE_")) {
        role = auth.getAuthority().substring(5).toLowerCase();
        break;
      }
    }

    String token = jwtService.generateToken(canonicalUsername, role);
    // 真实登录留痕：历史 + 会话（失败不影响登录本身）
    String sessionId = CurrentUser.sessionIdOf(token);
    recordLoginHistory(canonicalUsername, sysUser, "SUCCESS", httpRequest, sessionId);
    recordSession(canonicalUsername, sysUser, sessionId, httpRequest);

    LoginResponse response = new LoginResponse(
        token,
        new LoginResponse.UserProfile(canonicalUsername, role, canonicalUsername)
    );
    log.info("登录成功 user={}, role={}, dbUser={}", canonicalUsername, role, dbUser);
    return ApiResponse.success("登录成功", response);
  }

  /**
   * 登出：把当前请求携带的 JWT 加入黑名单，使其在剩余 TTL 内立即失效。
   *
   * <p>JwtAuthenticationFilter 对 /api/auth/logout 免过滤（见 shouldNotFilter），
   * 所以这里不能依赖 SecurityContext，必须从 Authorization 头自行取 token 验签。
   * 验签失败或 token 已过期时不阻断登出，只记 debug —— 客户端本来也会丢弃该 token。
   */
  @PostMapping("/logout")
  public ApiResponse<Void> logout(HttpServletRequest request) {
    String header = request.getHeader(HttpHeaders.AUTHORIZATION);
    if (header != null && header.startsWith("Bearer ")) {
      try {
        String token = header.substring(7).trim();
        Claims claims = jwtService.parseToken(token);
        jwtService.revoke(claims);
        removeSessionOfToken(token);
        log.info("登出已吊销 JWT user={}", claims.getSubject());
      } catch (Exception e) {
        log.debug("登出时 JWT 无法吊销（可能已过期或已失效）: {}", e.getMessage());
      }
    }
    return ApiResponse.success("退出成功", null);
  }

  /**
   * 已登录用户修改自己的密码。
   *
   * <p>成功后立即把当前请求所使用的 JWT 加入黑名单，使旧 token 在剩余 TTL 内
   * 失效。客户端必须重新登录获取新 token，否则下一次调用将返回 401。
   * 即便客户端继续用旧 token 访问，黑名单会在 {@code JwtAuthenticationFilter}
   * 调用 {@code JwtService.parseToken} 时拦截。
   */
  @PostMapping("/change-password")
  public ApiResponse<ChangePasswordResponse> changePassword(
      HttpServletRequest request,
      @AuthenticationPrincipal UserDetails userDetails,
      @Valid @RequestBody ChangePasswordRequest requestBody) {
    String username = userDetails.getUsername();
    var sysUserOpt = userRepository.findByUsername(username);
    if (sysUserOpt.isEmpty()) {
      return ApiResponse.fail(404, "用户不存在");
    }
    SysUser sysUser = sysUserOpt.get();

    // 参数名用 requestBody：避免与 HttpServletRequest 重名（同名时 Spring 会解析错类型）。
    // 旧版注释声称"兼容旧参数命名 request"，但这里没有任何兼容分支，已按实测订正（R10 P2-10）。
    ChangePasswordRequest req = requestBody;
    if (req == null) {
      return ApiResponse.fail(400, "请求体为空");
    }

    // 校验当前密码（内存 fallback 用户跳过，只校验新密码）
    boolean dbUser = sysUser.getPasswordHash() != null
        && (sysUser.getPasswordHash().startsWith("$2b$")
            || sysUser.getPasswordHash().startsWith("$2a$"));
    if (dbUser && !passwordEncoder.matches(req.oldPassword(), sysUser.getPasswordHash())) {
      log.warn("修改密码失败：当前密码错误 user={}", username);
      return ApiResponse.fail(401, "当前密码错误");
    }

    // 校验新密码强度（≥ 8 字符，包含字母和数字）
    String newPwd = req.newPassword();
    if (newPwd == null || newPwd.length() < 8) {
      return ApiResponse.fail(400, "新密码至少 8 个字符");
    }
    if (!newPwd.matches(".*[A-Za-z].*") || !newPwd.matches(".*\\d.*")) {
      return ApiResponse.fail(400, "新密码必须同时包含字母和数字");
    }
    if (newPwd.equals(req.oldPassword())) {
      return ApiResponse.fail(400, "新密码不能与当前密码相同");
    }

    sysUser.setPasswordHash(passwordEncoder.encode(newPwd));
    sysUser.setUpdatedAt(java.time.OffsetDateTime.now());
    userRepository.save(sysUser);

    // 吊销当前 token：从 JwtAuthenticationFilter 写入的 request attribute 取出原 token，
    // 解析后丢给 JwtService.revoke()。若属性缺失（极少见，可能是直接拿 secret 伪造场景），
    // 也允许改密成功但仅跳过吊销，避免因 attribute 缺失导致改密接口失败。
    String currentToken = (String) request.getAttribute(JwtAuthenticationFilter.CURRENT_JWT_ATTR);
    if (currentToken != null && !currentToken.isBlank()) {
      try {
        Claims claims = jwtService.parseToken(currentToken);
        jwtService.revoke(claims);
      } catch (Exception ex) {
        // 这里捕获异常而不是继续抛出：token 解析失败已经说明它无效，无需再吊销；
        // 但改密本身已落库成功，不能因为这一步失败而让用户困惑。
        log.warn("改密后吊销当前 token 失败 user={}, cause={}", username, ex.getMessage());
      }
    } else {
      log.warn("改密后未能取得当前 JWT 属性 user={}，跳过吊销", username);
    }

    log.info("用户修改密码成功 user={}", username);
    return ApiResponse.success("密码修改成功，请重新登录",
        new ChangePasswordResponse(username, true));
  }

  /**
   * 为已认证用户签发 WebSocket 一次性 ticket。
   *
   * <p>建议客户端优先使用 ticket 连接 WebSocket（{@code ws://host/ws?ticket=xxx}），
   * 避免把长期 JWT 放入反向代理/服务器日志。
   * ticket 有效期 60s，一次性使用，握手后失效。
   */
  @GetMapping("/ws-ticket")
  public ApiResponse<Map<String, Object>> wsTicket(@AuthenticationPrincipal UserDetails userDetails) {
    String username = userDetails.getUsername();
    String role = "USER";
    for (var auth : userDetails.getAuthorities()) {
      if (auth.getAuthority().startsWith("ROLE_")) {
        role = auth.getAuthority().substring(5).toLowerCase();
        break;
      }
    }
    String ticket = ticketRepository.issue(username, role);
    log.info("签发 WS ticket user={}", username);
    return ApiResponse.success("ok", Map.of(
        "ticket", ticket,
        "username", username,
        "role", role,
        "expires_in", 60
    ));
  }

  // ===== 登录留痕（账号安全数据来源） =====

  /**
   * 写一条登录历史。失败只记 warn，绝不让审计写库问题阻断登录。
   *
   * @param user 数据库用户；DEV fallback 或用户不存在时为 null（记录无归属，前台不展示）
   */
  private void recordLoginHistory(String username, SysUser user, String status,
                                  HttpServletRequest request, String sessionId) {
    try {
      long id = loginHistoryRepository.findMaxId() + 1;
      Map<String, Object> payload = new LinkedHashMap<>();
      payload.put("id", id);
      payload.put("username", username);
      payload.put("ip", clientIp(request));
      payload.put("device", deviceOf(request));
      payload.put("location", "本地登录");
      payload.put("loggedInAt", OffsetDateTime.now().toString());
      payload.put("loggedOutAt", null);
      payload.put("status", status);
      // 让前端「踢出」按钮能定位到会话（仅成功登录有）
      payload.put("sessionId", sessionId);
      LoginHistoryEntry entry = new LoginHistoryEntry();
      entry.setId(id);
      entry.setUserId(user == null ? null : user.getId());
      entry.setPayload(payload);
      loginHistoryRepository.save(entry);
    } catch (Exception ex) {
      log.warn("写登录历史失败（不影响登录）user={}: {}", username, ex.getMessage());
    }
  }

  /** 登录成功后登记会话；id 由 token 哈希派生，登出时可用同一 token 定位并删除。 */
  private void recordSession(String username, SysUser user, String sessionId,
                             HttpServletRequest request) {
    try {
      if (sessionId == null || sessionRepository.existsById(sessionId)) {
        return;
      }
      Map<String, Object> payload = new LinkedHashMap<>();
      payload.put("sessionId", sessionId);
      payload.put("username", username);
      payload.put("device", deviceOf(request));
      payload.put("ip", clientIp(request));
      payload.put("location", "本地登录");
      payload.put("loggedInAt", OffsetDateTime.now().toString());
      payload.put("lastActive", OffsetDateTime.now().toString());
      LoginSession entity = new LoginSession();
      entity.setId(sessionId);
      entity.setUserId(user == null ? null : user.getId());
      entity.setPayload(payload);
      sessionRepository.save(entity);

      // 滑动窗口：只保留最近 N 条会话，避免同账号长期登录后无限膨胀
      if (user != null && user.getId() != null) {
        int removed = sessionRepository.deleteAllButLatest(user.getId(), MAX_SESSIONS_PER_USER);
        if (removed > 0) {
          log.debug("会话窗口清理 user={} 移除 {} 条旧会话", username, removed);
        }
      }
    } catch (Exception ex) {
      log.warn("写登录会话失败（不影响登录）user={}: {}", username, ex.getMessage());
    }
  }

  private void removeSessionOfToken(String token) {
    try {
      sessionRepository.findById(CurrentUser.sessionIdOf(token)).ifPresent(sessionRepository::delete);
    } catch (Exception ex) {
      log.debug("登出删除会话记录失败: {}", ex.getMessage());
    }
  }

  private static String clientIp(HttpServletRequest request) {
    if (request == null) {
      return "unknown";
    }
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }

  /** 把 User-Agent 归一成「浏览器/系统」，与种子数据的展示格式一致。 */
  private static String deviceOf(HttpServletRequest request) {
    String ua = request == null ? null : request.getHeader("User-Agent");
    if (ua == null || ua.isBlank()) {
      return "未知设备";
    }
    String browser = ua.contains("Edg") ? "Edge"
        : ua.contains("Chrome") ? "Chrome"
        : ua.contains("Safari") ? "Safari"
        : ua.contains("Firefox") ? "Firefox" : "浏览器";
    String os = ua.contains("Windows") ? "Windows"
        : ua.contains("Android") ? "Android"
        : (ua.contains("iPhone") || ua.contains("iPad")) ? "iOS"
        : ua.contains("Mac") ? "macOS"
        : ua.contains("Linux") ? "Linux" : "未知系统";
    return browser + "/" + os;
  }
}
