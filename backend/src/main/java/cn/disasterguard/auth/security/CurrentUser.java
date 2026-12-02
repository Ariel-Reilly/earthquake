package cn.disasterguard.auth.security;

import cn.disasterguard.auth.entity.SysUser;
import cn.disasterguard.auth.repository.SysUserRepository;
import java.util.Set;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

/**
 * 当前登录身份解析 + 账号安全数据的可见范围裁决。
 *
 * <p><b>为什么需要这个类</b>：账号安全三张表（login_session / login_history_entry /
 * account_audit_entry）原先只有 {@code id + payload(jsonb)}，没有用户维度，
 * 任何拿到 {@code profile:view} 的角色都能读到全部人的 IP、设备、登录时间。
 * 加 {@code user_id} 之后，读取接口必须知道「我是谁」才能过滤。
 *
 * <p><b>上帝视角归属</b>：仅 {@code admin}（平台超管）与 {@code system_admin}（系统管理员，
 * 职责即系统运维与日志审计）。其余角色一律只能看自己 —— 含 expert / commander 等
 * 业务高权角色，它们不需要也不应该看到别人的登录轨迹。
 */
@Component
public class CurrentUser {

  /** 可查看全局账号安全数据的角色码（与 sys_role.role_code 一致）。 */
  private static final Set<String> GLOBAL_SECURITY_ROLES = Set.of("admin", "system_admin");

  private final SysUserRepository userRepository;

  public CurrentUser(SysUserRepository userRepository) {
    this.userRepository = userRepository;
  }

  /** 当前登录用户名；未认证或匿名时返回 null。 */
  public String username() {
    Authentication auth = SecurityContextHolder.getContext().getAuthentication();
    if (auth == null || !auth.isAuthenticated()) {
      return null;
    }
    String name = auth.getName();
    if (name == null || name.isBlank() || "anonymousUser".equals(name)) {
      return null;
    }
    return name;
  }

  /**
   * 当前用户的 {@code sys_user.id}。
   *
   * <p>返回 null 有两种情况：未认证，或登录的是 DEV 内存 fallback 账号（库里没有记录）。
   * 调用方拿到 null 时对个人数据必须返回空，不能退化成「不过滤」。
   */
  public Long userId() {
    String username = username();
    if (username == null) {
      return null;
    }
    return userRepository.findByUsername(username).map(SysUser::getId).orElse(null);
  }

  /** 当前用户的 role_code（小写，如 admin / system_admin），从 ROLE_ 前缀 authority 提取。 */
  public String roleCode() {
    Authentication auth = SecurityContextHolder.getContext().getAuthentication();
    if (auth == null) {
      return null;
    }
    for (GrantedAuthority authority : auth.getAuthorities()) {
      String code = authority.getAuthority();
      if (code != null && code.startsWith("ROLE_")) {
        return code.substring(5).toLowerCase();
      }
    }
    return null;
  }

  /** 是否拥有账号安全数据的全局视角。 */
  public boolean isGlobalSecurityViewer() {
    String role = roleCode();
    return role != null && GLOBAL_SECURITY_ROLES.contains(role);
  }

  /**
   * 会话 id = {@code sess_} + token 的 SHA-256 前 24 位。
   *
   * <p>登录登记会话、请求中标记「当前会话」、登出删除会话都用同一算法，
   * 保证三处能对上；同时原始 token 不落库。
   */
  public static String sessionIdOf(String token) {
    if (token == null || token.isBlank()) {
      return null;
    }
    return "sess_" + sha256Hex(token).substring(0, 24);
  }

  private static String sha256Hex(String value) {
    try {
      var digest = java.security.MessageDigest.getInstance("SHA-256");
      byte[] bytes = digest.digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
      StringBuilder sb = new StringBuilder(bytes.length * 2);
      for (byte b : bytes) {
        sb.append(Character.forDigit((b >> 4) & 0xF, 16));
        sb.append(Character.forDigit(b & 0xF, 16));
      }
      return sb.toString();
    } catch (Exception ex) {
      return Integer.toHexString(value.hashCode());
    }
  }
}
