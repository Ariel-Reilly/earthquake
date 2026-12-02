package cn.disasterguard.auth;

import cn.disasterguard.auth.entity.AccountAuditEntry;
import cn.disasterguard.auth.entity.LoginHistoryEntry;
import cn.disasterguard.auth.entity.LoginSession;
import cn.disasterguard.auth.entity.SysUser;
import cn.disasterguard.auth.repository.AccountAuditEntryRepository;
import cn.disasterguard.auth.repository.LoginHistoryEntryRepository;
import cn.disasterguard.auth.repository.LoginSessionRepository;
import cn.disasterguard.auth.repository.SysUserRepository;
import cn.disasterguard.auth.security.CurrentUser;
import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.common.api.Pagination;
import jakarta.annotation.PostConstruct;
import jakarta.servlet.http.HttpServletRequest;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * 账户安全（Account Security）REST API。
 *
 * <p>端点：
 * <ul>
 *   <li>{@code GET /api/account/security} — 当前账号的安全设置</li>
 *   <li>{@code POST /api/account/2fa} — 切换两步验证</li>
 *   <li>{@code GET /api/account/login-history} — 登录历史</li>
 *   <li>{@code GET /api/account/sessions} — 活跃会话</li>
 *   <li>{@code DELETE /api/account/sessions/{sessionId}} — 撤销会话</li>
 *   <li>{@code GET /api/account/audit} — 账户审计日志</li>
 * </ul>
 *
 * <p><b>数据隔离（v1.4.0）</b>：三张表均带 {@code user_id}。普通角色只能读到自己的记录；
 * {@code admin} / {@code system_admin} 拥有全局视角（可传 {@code userId} 只看某人）。
 * {@code user_id} 为 NULL 的存量演示数据一律不返回。
 */
@RestController
@RequestMapping("/api/account")
public class AccountSecurityController {

  /** 种子数据起始 id，与原内存版 AtomicLong(1000) + incrementAndGet 的首值一致。 */
  private static final long SEED_ID_BASE = 1000;

  private final LoginSessionRepository sessionRepository;
  private final LoginHistoryEntryRepository loginHistoryRepository;
  private final AccountAuditEntryRepository auditLogRepository;
  private final SysUserRepository userRepository;
  private final CurrentUser currentUser;

  private long historyIdGen;
  private long auditIdGen;

  public AccountSecurityController(
      LoginSessionRepository sessionRepository,
      LoginHistoryEntryRepository loginHistoryRepository,
      AccountAuditEntryRepository auditLogRepository,
      SysUserRepository userRepository,
      CurrentUser currentUser) {
    this.sessionRepository = sessionRepository;
    this.loginHistoryRepository = loginHistoryRepository;
    this.auditLogRepository = auditLogRepository;
    this.userRepository = userRepository;
    this.currentUser = currentUser;
  }

  /**
   * 按用户归属生成演示种子。
   *
   * <p>旧版是「整表为空才灌 5 条无主数据」，导致 7 个角色看到同一份记录。
   * 现在为每个真实用户各生成自己的登录历史 / 会话 / 审计：既保证演示页有内容，
   * 又让「谁登录只能看谁的」真实生效。
   *
   * <p>幂等：只要已存在带归属的数据就跳过；存量无主数据（user_id IS NULL）不计入，
   * 也不会被返回给任何用户。
   */
  @PostConstruct
  void init() {
    List<SysUser> users = userRepository.findAll();
    if (!users.isEmpty()) {
      if (loginHistoryRepository.countByUserIdIsNotNull() == 0) {
        seedLoginHistory(users);
      }
      if (sessionRepository.countByUserIdIsNotNull() == 0) {
        seedSessions(users);
      }
      if (auditLogRepository.countByUserIdIsNotNull() == 0) {
        seedAuditLog(users);
      }
    }
    historyIdGen = loginHistoryRepository.findMaxId();
    auditIdGen = auditLogRepository.findMaxId();
  }

  private void seedLoginHistory(List<SysUser> users) {
    String[] ips = {"192.168.1.100", "10.0.0.50", "172.16.0.25"};
    String[] devices = {"Chrome/Windows", "Safari/macOS", "Chrome/Android"};
    String[] locations = {"北京", "上海", "广州"};
    long id = Math.max(SEED_ID_BASE, loginHistoryRepository.findMaxId());
    OffsetDateTime now = OffsetDateTime.now();
    for (SysUser user : users) {
      int k = variant(user, 3);
      for (int i = 0; i < 2; i++) {
        id++;
        Map<String, Object> history = new LinkedHashMap<>();
        history.put("id", id);
        history.put("username", user.getUsername());
        history.put("ip", ips[(k + i) % 3]);
        history.put("device", devices[(k + i) % 3]);
        history.put("location", locations[(k + i) % 3]);
        history.put("loggedInAt", now.minusDays(i + 1L).minusHours(k).toString());
        history.put("loggedOutAt", now.minusDays(i + 1L).minusHours(k).plusHours(2).toString());
        history.put("status", "SUCCESS");
        LoginHistoryEntry entry = new LoginHistoryEntry();
        entry.setId(id);
        entry.setUserId(user.getId());
        entry.setPayload(history);
        loginHistoryRepository.save(entry);
      }
    }
  }

  private void seedSessions(List<SysUser> users) {
    String[] devices = {"Chrome/Windows", "Mobile App/iOS"};
    String[] ips = {"192.168.1.100", "10.0.0.25"};
    String[] locations = {"北京", "深圳"};
    OffsetDateTime now = OffsetDateTime.now();
    for (SysUser user : users) {
      int k = variant(user, 2);
      String sessionId = "sess_u" + user.getId();
      Map<String, Object> session = new LinkedHashMap<>();
      session.put("sessionId", sessionId);
      session.put("username", user.getUsername());
      session.put("device", devices[k]);
      session.put("ip", ips[k]);
      session.put("location", locations[k]);
      session.put("loggedInAt", now.minusHours(k + 1L).toString());
      session.put("lastActive", now.minusMinutes(k * 10L).toString());
      LoginSession entity = new LoginSession();
      entity.setId(sessionId);
      entity.setUserId(user.getId());
      entity.setPayload(session);
      sessionRepository.save(entity);
    }
  }

  private void seedAuditLog(List<SysUser> users) {
    String[] actions = {"修改密码", "启用两步验证", "登录", "退出登录", "修改手机号"};
    long id = Math.max(SEED_ID_BASE, auditLogRepository.findMaxId());
    OffsetDateTime now = OffsetDateTime.now();
    for (SysUser user : users) {
      int k = variant(user, actions.length);
      for (int i = 0; i < 2; i++) {
        id++;
        String action = actions[(k + i) % actions.length];
        Map<String, Object> audit = new LinkedHashMap<>();
        audit.put("id", id);
        audit.put("username", user.getUsername());
        audit.put("action", action);
        audit.put("detail", action + "操作完成");
        audit.put("ip", "192.168.1." + (100 + k + i));
        audit.put("timestamp", now.minusHours((k + i) * 3L).toString());
        audit.put("status", "SUCCESS");
        AccountAuditEntry entry = new AccountAuditEntry();
        entry.setId(id);
        entry.setUserId(user.getId());
        entry.setPayload(audit);
        auditLogRepository.save(entry);
      }
    }
  }

  /** 用用户 id 派生一个稳定的偏移量，让不同用户看到不同 IP/设备/地点组合。 */
  private static int variant(SysUser user, int modulo) {
    long base = user.getId() == null ? 0L : Math.abs(user.getId());
    return (int) (base % modulo);
  }

  @GetMapping("/security")
  @PreAuthorize("hasAuthority('profile:view')")
  public ApiResponse<Map<String, Object>> getSecuritySettings() {
    String username = currentUser.username();
    SysUser user = username == null ? null : userRepository.findByUsername(username).orElse(null);
    Map<String, Object> result = new LinkedHashMap<>();
    // 旧版硬编码返回 admin 的邮箱手机号，任何角色进来看到的都是同一个人。
    result.put("username", username);
    result.put("realName", user == null ? null : user.getRealName());
    result.put("roleCode", user == null ? currentUser.roleCode() : user.getRoleCode());
    result.put("email", user == null ? null : maskEmail(user.getEmail()));
    result.put("phone", user == null ? null : maskPhone(user.getPhone()));
    result.put("twoFactorEnabled", false);
    result.put("lastPasswordChange", null);
    result.put("securityLevel", "MEDIUM");
    result.put("globalView", currentUser.isGlobalSecurityViewer());
    return ApiResponse.success(result);
  }

  /** 邮箱脱敏：保留首字符与域名。 */
  private static String maskEmail(String email) {
    if (email == null || email.isBlank()) {
      return null;
    }
    int at = email.indexOf('@');
    if (at <= 1) {
      return email;
    }
    return email.charAt(0) + "***" + email.substring(at);
  }

  /** 手机号脱敏：保留前 3 后 4。 */
  private static String maskPhone(String phone) {
    if (phone == null || phone.length() < 7) {
      return phone;
    }
    return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
  }

  @PostMapping("/2fa")
  @PreAuthorize("hasAuthority('profile:edit')")
  public ApiResponse<Map<String, Object>> toggle2fa(@RequestBody Map<String, Object> body) {
    boolean enabled = Boolean.TRUE.equals(body.get("enabled"));
    String method = String.valueOf(body.getOrDefault("method", "APP"));

    Map<String, Object> result = new LinkedHashMap<>();
    result.put("enabled", enabled);
    result.put("method", enabled ? method : null);
    recordAudit(enabled ? "启用两步验证" : "关闭两步验证", "验证方式=" + (enabled ? method : "无"));
    return ApiResponse.success(result);
  }

  /** 别名：/security/2fa（前端 doc 路径兼容）。 */
  @PostMapping("/security/2fa")
  @PreAuthorize("hasAuthority('profile:edit')")
  public ApiResponse<Map<String, Object>> toggle2faAlias(@RequestBody Map<String, Object> body) {
    return toggle2fa(body);
  }

  /** 重新生成 2FA 备用恢复码。 */
  @PostMapping("/security/backup-codes/regenerate")
  @PreAuthorize("hasAuthority('profile:edit')")
  public ApiResponse<Map<String, Object>> regenerateBackupCodes() {
    java.util.List<String> codes = new java.util.ArrayList<>();
    for (int i = 0; i < 10; i++) {
      codes.add(java.util.UUID.randomUUID().toString().substring(0, 8).toUpperCase());
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("codes", codes);
    result.put("generatedAt", OffsetDateTime.now());
    result.put("count", codes.size());
    return ApiResponse.success("备用码已重新生成，请妥善保管", result);
  }

  @GetMapping("/login-history")
  @PreAuthorize("hasAuthority('profile:view')")
  public ApiResponse<Map<String, Object>> getLoginHistory(
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size,
      @RequestParam(required = false) String status,
      @RequestParam(required = false) Long userId) {
    // payload 中 loggedInAt 为 ISO 字符串，解析后按时间倒序（与原内存版一致）
    var all = resolveLoginHistoryRows(userId).stream()
        .map(LoginHistoryEntry::getPayload)
        .filter(p -> status == null || status.isBlank() || status.equals(String.valueOf(p.get("status"))))
        .sorted((a, b) -> {
          var ta = OffsetDateTime.parse(String.valueOf(b.get("loggedInAt")));
          var tb = OffsetDateTime.parse(String.valueOf(a.get("loggedInAt")));
          return ta.compareTo(tb);
        })
        .toList();

    int safeSize = Pagination.safeSize(size);
    int safePage = Pagination.safePage(page);
    int total = all.size();
    int fromIndex = Pagination.fromIndex(page, size, total);
    int toIndex = Pagination.toIndex(page, size, total);
    List<Map<String, Object>> items = all.subList(fromIndex, toIndex);

    Map<String, Object> result = new LinkedHashMap<>();
    result.put("items", items);
    result.put("total", total);
    return ApiResponse.success(result);
  }

  @GetMapping("/sessions")
  @PreAuthorize("hasAuthority('profile:view')")
  public ApiResponse<List<Map<String, Object>>> getSessions(
      @RequestParam(required = false) Long userId) {
    String currentSessionId = CurrentUser.sessionIdOf(bearerToken());
    List<Map<String, Object>> items = new ArrayList<>();
    for (LoginSession session : resolveSessionRows(userId)) {
      Map<String, Object> payload = new LinkedHashMap<>(session.getPayload());
      // 前端靠 current 标记判断「哪个是我」，并保护当前会话不被「一键登出其它」误删
      payload.put("sessionId", session.getId());
      payload.put("current",
          currentSessionId != null && currentSessionId.equals(session.getId()));
      items.add(payload);
    }
    return ApiResponse.success(items);
  }

  @DeleteMapping("/sessions/{sessionId}")
  @PreAuthorize("hasAuthority('profile:edit')")
  public ApiResponse<Map<String, Object>> revokeSession(@PathVariable String sessionId) {
    var existing = sessionRepository.findById(sessionId);
    if (existing.isEmpty()) {
      return ApiResponse.fail(404, "会话不存在: " + sessionId);
    }
    LoginSession session = existing.get();
    if (!currentUser.isGlobalSecurityViewer()) {
      Long ownId = currentUser.userId();
      // 归属不符时按 404 处理，不泄露「该会话存在但不属于你」
      if (ownId == null || session.getUserId() == null || !ownId.equals(session.getUserId())) {
        return ApiResponse.fail(404, "会话不存在: " + sessionId);
      }
    }
    sessionRepository.delete(session);
    recordAudit("撤销会话", "会话 " + sessionId + " 已被撤销");
    return ApiResponse.success(Map.of("revoked", sessionId));
  }

  @GetMapping("/audit")
  @PreAuthorize("hasAuthority('profile:view')")
  public ApiResponse<Map<String, Object>> getAuditLog(
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size,
      @RequestParam(required = false) String type,
      @RequestParam(required = false) Long userId) {
    // payload 中 timestamp 为 ISO 字符串，解析后按时间倒序（与原内存版一致）
    var all = resolveAuditRows(userId).stream()
        .map(AccountAuditEntry::getPayload)
        .filter(a -> type == null || type.isBlank()
            || type.equals(a.get("action")))
        .sorted(Comparator.comparing(
            (Map<String, Object> a) ->
                OffsetDateTime.parse(String.valueOf(a.get("timestamp")))).reversed())
        .toList();

    int safeSize = Pagination.safeSize(size);
    int safePage = Pagination.safePage(page);
    int total = all.size();
    int fromIndex = Pagination.fromIndex(page, size, total);
    int toIndex = Pagination.toIndex(page, size, total);
    List<Map<String, Object>> items = all.subList(fromIndex, toIndex);

    Map<String, Object> result = new LinkedHashMap<>();
    result.put("items", items);
    result.put("total", total);
    return ApiResponse.success(result);
  }

  // ===== 可见范围解析（账号安全数据按人隔离） =====

  /**
   * 解析可见的登录历史。
   *
   * <p>管理员：不传 userId 看全部（仅含已归属数据），传了只看该用户。
   * 普通角色：强制只取自己的；若当前账号在 sys_user 无记录（DEV fallback），返回空列表
   * —— 绝不能退化成「不过滤」，否则等于把所有人的记录暴露给一个未登记账号。
   */
  private List<LoginHistoryEntry> resolveLoginHistoryRows(Long requestedUserId) {
    if (currentUser.isGlobalSecurityViewer()) {
      return requestedUserId != null
          ? loginHistoryRepository.findByUserIdOrderByCreatedAtDesc(requestedUserId)
          : loginHistoryRepository.findByUserIdIsNotNullOrderByCreatedAtDesc();
    }
    Long ownId = currentUser.userId();
    return ownId == null ? List.of() : loginHistoryRepository.findByUserIdOrderByCreatedAtDesc(ownId);
  }

  private List<LoginSession> resolveSessionRows(Long requestedUserId) {
    if (currentUser.isGlobalSecurityViewer()) {
      return requestedUserId != null
          ? sessionRepository.findByUserIdOrderByCreatedAtDesc(requestedUserId)
          : sessionRepository.findByUserIdIsNotNullOrderByCreatedAtDesc();
    }
    Long ownId = currentUser.userId();
    return ownId == null ? List.of() : sessionRepository.findByUserIdOrderByCreatedAtDesc(ownId);
  }

  private List<AccountAuditEntry> resolveAuditRows(Long requestedUserId) {
    if (currentUser.isGlobalSecurityViewer()) {
      return requestedUserId != null
          ? auditLogRepository.findByUserIdOrderByCreatedAtDesc(requestedUserId)
          : auditLogRepository.findByUserIdIsNotNullOrderByCreatedAtDesc();
    }
    Long ownId = currentUser.userId();
    return ownId == null ? List.of() : auditLogRepository.findByUserIdOrderByCreatedAtDesc(ownId);
  }

  /** 记录一条当前用户的账号操作审计（带来源 IP）。 */
  private synchronized void recordAudit(String action, String detail) {
    long id = ++auditIdGen;
    Map<String, Object> audit = new LinkedHashMap<>();
    audit.put("id", id);
    audit.put("username", currentUser.username());
    audit.put("action", action);
    audit.put("detail", detail);
    audit.put("ip", clientIp());
    audit.put("timestamp", OffsetDateTime.now().toString());
    audit.put("status", "SUCCESS");
    AccountAuditEntry entry = new AccountAuditEntry();
    entry.setId(id);
    entry.setUserId(currentUser.userId());
    entry.setPayload(audit);
    auditLogRepository.save(entry);
  }

  /** 当前请求的 Bearer token（用于识别「当前会话」）。 */
  private static String bearerToken() {
    var attrs = RequestContextHolder.getRequestAttributes();
    if (attrs instanceof ServletRequestAttributes sra) {
      String header = sra.getRequest().getHeader("Authorization");
      if (header != null && header.startsWith("Bearer ")) {
        return header.substring(7).trim();
      }
    }
    return null;
  }

  /** 取请求来源 IP（优先 X-Forwarded-For 首个地址）。 */
  private static String clientIp() {
    var attrs = RequestContextHolder.getRequestAttributes();
    if (attrs instanceof ServletRequestAttributes sra) {
      HttpServletRequest request = sra.getRequest();
      String forwarded = request.getHeader("X-Forwarded-For");
      if (forwarded != null && !forwarded.isBlank()) {
        return forwarded.split(",")[0].trim();
      }
      return request.getRemoteAddr();
    }
    return "unknown";
  }
}
