package cn.disasterguard.auth.register.service;

import cn.disasterguard.auth.entity.SysUser;
import cn.disasterguard.auth.entity.UserProfile;
import cn.disasterguard.auth.register.dto.ApplicationQuery;
import cn.disasterguard.auth.register.dto.ApplicationView;
import cn.disasterguard.auth.register.dto.RegisterRequest;
import cn.disasterguard.auth.register.dto.RegisterStatusView;
import cn.disasterguard.auth.register.entity.SysUserApplication;
import cn.disasterguard.auth.register.repository.SysUserApplicationRepository;
import cn.disasterguard.auth.repository.SysUserRepository;
import cn.disasterguard.auth.repository.UserProfileRepository;
import cn.disasterguard.common.api.PageResponse;
import cn.disasterguard.common.exception.AppException;
import jakarta.persistence.criteria.Predicate;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 注册申请服务：提交申请 → 落库待审核 → 管理员审核 → 通过后创建系统用户。
 *
 * <p>业务码约定（统一由 {@code GlobalExceptionHandler} 转为 HTTP 400）：
 * <ul>
 *   <li>40001 两次密码不一致</li>
 *   <li>40002 邀请码无效或已使用</li>
 *   <li>40003 用户名已存在</li>
 *   <li>40004 该用户名已有待审核申请</li>
 *   <li>40005 图形验证码错误或已过期</li>
 *   <li>40006 短信验证码错误或已过期</li>
 *   <li>40007 邮箱验证码错误或已过期</li>
 *   <li>40008 申请已被处理（审核通过时）</li>
 *   <li>40009 申请已被处理（审核拒绝时）</li>
 *   <li>40401 申请不存在</li>
 *   <li>50301 验证码服务未配置</li>
 *   <li>50302 验证码服务暂不可用</li>
 * </ul>
 */
@Service
public class RegisterService {

  private static final Logger log = LoggerFactory.getLogger(RegisterService.class);

  /** 申请 admin 角色时必须提供邀请码。 */
  private static final String ROLE_ADMIN = "admin";
  private static final int USER_AGENT_MAX = 500;
  private static final int IP_MAX = 64;

  private final SysUserApplicationRepository applicationRepository;
  private final SysUserRepository userRepository;
  private final UserProfileRepository profileRepository;
  private final PasswordEncoder passwordEncoder;
  private final CaptchaService captchaService;
  private final VerificationCodeService verificationCodeService;
  private final InviteCodeService inviteCodeService;
  private final SensitiveDataCipher cipher;

  private static final Pattern PHONE_PATTERN = Pattern.compile("^1[3-9]\\d{9}$");
  private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");

  public RegisterService(SysUserApplicationRepository applicationRepository,
                         SysUserRepository userRepository,
                         UserProfileRepository profileRepository,
                         PasswordEncoder passwordEncoder,
                         CaptchaService captchaService,
                         VerificationCodeService verificationCodeService,
                         InviteCodeService inviteCodeService,
                         SensitiveDataCipher cipher) {
    this.applicationRepository = applicationRepository;
    this.userRepository = userRepository;
    this.profileRepository = profileRepository;
    this.passwordEncoder = passwordEncoder;
    this.captchaService = captchaService;
    this.verificationCodeService = verificationCodeService;
    this.inviteCodeService = inviteCodeService;
    this.cipher = cipher;
  }

  /**
   * 提交注册申请。
   *
   * @param req       申请表单
   * @param ip        提交来源 IP
   * @param userAgent 提交来源 User-Agent
   */
  @Transactional
  public void register(RegisterRequest req, String ip, String userAgent) {
    if (!req.password().equals(req.confirmPassword())) {
      throw new AppException(40001, "两次密码不一致");
    }

    // 管理员账号必须凭邀请码申请，避免任何人都能自助提权为 admin。
    // 注意：邀请码的消费放在所有其它校验之后 —— 邀请码是一次性资源，
    // 若先消费再校验验证码，用户仅因图形验证码打错就会永久损失一个邀请码。
    boolean needsInviteCode = ROLE_ADMIN.equals(req.roleCode());

    // 手机号 / 邮箱至少一项：作为注册与登录标识，填哪项就校验哪项验证码
    String phone = req.phone() == null ? "" : req.phone().trim();
    String email = req.email() == null ? "" : req.email().trim();
    if (phone.isEmpty() && email.isEmpty()) {
      throw new AppException(400, "手机号与邮箱至少填写一项，用于注册和登录");
    }
    if (!phone.isEmpty() && !PHONE_PATTERN.matcher(phone).matches()) {
      throw new AppException(400, "手机号格式不正确");
    }
    if (!email.isEmpty() && !EMAIL_PATTERN.matcher(email).matches()) {
      throw new AppException(400, "邮箱格式不正确");
    }

    // 用户名可不填，后端按手机号/邮箱自动生成内部登录用户名
    String username = req.username() == null ? "" : req.username().trim();
    if (username.isEmpty()) {
      username = generateUsername(phone, email);
    }

    if (userRepository.existsByUsername(username)) {
      throw new AppException(40003, "用户名已存在");
    }
    if (!phone.isEmpty() && userRepository.findFirstByPhone(phone).isPresent()) {
      throw new AppException(40003, "该手机号已注册，请直接登录");
    }
    if (!email.isEmpty() && userRepository.findFirstByEmailIgnoreCase(email).isPresent()) {
      throw new AppException(40003, "该邮箱已注册，请直接登录");
    }
    if (applicationRepository.existsByUsernameAndStatus(username, SysUserApplication.STATUS_PENDING)) {
      throw new AppException(40004, "该用户名已有待审核的申请，请等待审核结果");
    }
    if (!phone.isEmpty() && applicationRepository.existsByPhoneAndStatus(phone, SysUserApplication.STATUS_PENDING)) {
      throw new AppException(40004, "该手机号已有待审核的申请，请等待审核结果");
    }
    if (!email.isEmpty() && applicationRepository.existsByEmailAndStatus(email, SysUserApplication.STATUS_PENDING)) {
      throw new AppException(40004, "该邮箱已有待审核的申请，请等待审核结果");
    }

    if (!captchaService.verify(req.captchaId(), req.captchaCode())) {
      throw new AppException(40005, "图形验证码错误或已过期");
    }
    if (!phone.isEmpty() && !verificationCodeService.verify("phone", phone, req.phoneCode())) {
      throw new AppException(40006, "短信验证码错误或已过期");
    }
    if (!email.isEmpty() && !verificationCodeService.verify("email", email, req.emailCode())) {
      throw new AppException(40007, "邮箱验证码错误或已过期");
    }

    if (needsInviteCode && !inviteCodeService.consume(req.inviteCode())) {
      throw new AppException(40002, "邀请码无效或已使用");
    }

    SysUserApplication application = new SysUserApplication();
    application.setUsername(username);
    application.setPasswordHash(passwordEncoder.encode(req.password()));
    application.setRealName(req.realName());
    // 表结构 phone/email 为 NOT NULL：未填写的通道存空串
    application.setPhone(phone);
    application.setEmail(email);
    application.setIdCardEnc(cipher.encrypt(req.idCard()));
    application.setIdCardMask(SensitiveDataCipher.mask(req.idCard()));
    application.setDepartment(req.department());
    application.setPosition(req.position());
    application.setRoleCode(req.roleCode());
    application.setRegionCode(req.regionCode());
    application.setApplyReason(req.applyReason());
    application.setInviteCode(req.inviteCode());
    application.setStatus(SysUserApplication.STATUS_PENDING);
    // register_ip 在表结构里是 NOT NULL，代理链异常导致 IP 为空时用占位值兜底，
    // 否则整条申请会因约束冲突插入失败，用户看不到任何提示。
    application.setRegisterIp(normalizeIp(ip));
    application.setUserAgent(truncate(userAgent, USER_AGENT_MAX));
    application.setPhoneVerified(!phone.isEmpty());
    application.setEmailVerified(!email.isEmpty());
    application.setCreatedAt(Instant.now());

    // 唯一索引 idx_application_pending_username 兜底「同一 username 只允许一条待审核」。
    // 上面的 existsByUsernameAndStatus 是应用层预检，两个并发请求可能同时通过预检；
    // 此时由数据库唯一索引拦截。这里把约束冲突翻译成与预检一致的 40004，
    // 避免用户看到 500 与 "duplicate key" 这类内部信息。
    try {
      applicationRepository.save(application);
    } catch (DataIntegrityViolationException ex) {
      log.warn("注册申请写入冲突 username={}: {}", username, ex.getMostSpecificCause().getMessage());
      throw new AppException(40004, "该账号已有待审核的申请，请等待审核结果");
    }
    log.info("收到注册申请 username={} phone={} email={} role={} ip={}", username,
        maskContact(phone), maskContact(email), req.roleCode(), application.getRegisterIp());
  }

  /** 按手机号/邮箱自动生成内部登录用户名（唯一、符合 4-32 位字母数字下划线规则）。 */
  private String generateUsername(String phone, String email) {
    String base;
    if (!phone.isEmpty()) {
      base = "u" + phone;
    } else {
      String local = email.substring(0, email.indexOf('@')).replaceAll("[^a-zA-Z0-9_]", "_");
      if (local.length() < 4) {
        local = "user_" + local;
      }
      base = local;
    }
    if (base.length() > 28) {
      base = base.substring(0, 28);
    }
    String candidate = base;
    int i = 1;
    while (userRepository.existsByUsername(candidate)
        || applicationRepository.existsByUsernameAndStatus(candidate, SysUserApplication.STATUS_PENDING)) {
      candidate = base + "_" + i++;
    }
    return candidate;
  }

  private static String maskContact(String value) {
    if (value == null || value.length() <= 4) return value == null ? "" : "****";
    return value.substring(0, 2) + "****" + value.substring(value.length() - 2);
  }

  /**
   * 审核通过：幂等创建系统用户并把申请置为已通过。
   *
   * @param id       申请 ID
   * @param reviewer 审核人用户名
   */
  @Transactional
  public void approve(Long id, String reviewer) {
    SysUserApplication application = applicationRepository.findById(id)
        .orElseThrow(() -> new AppException(40401, "申请不存在"));
    if (!SysUserApplication.STATUS_PENDING.equals(application.getStatus())) {
      throw new AppException(40008, "该申请已处理，无法重复审核");
    }

    // 幂等：用户名已存在（例如上一轮审核已建号）则跳过建号
    if (!userRepository.existsByUsername(application.getUsername())) {
      SysUser user = new SysUser();
      user.setUsername(application.getUsername());
      // 复用申请中已加密的密码哈希，不做二次编码
      user.setPasswordHash(application.getPasswordHash());
      user.setRealName(application.getRealName());
      user.setPhone(application.getPhone());
      // 申请单里的邮箱已经过验证码校验，建号时一并带入（sys_user.email 列早已存在）
      user.setEmail(application.getEmail());
      user.setRoleCode(application.getRoleCode());
      user.setRegionCode(application.getRegionCode());
      user.setStatus("启用");
      OffsetDateTime now = OffsetDateTime.now();
      user.setCreatedAt(now);
      user.setUpdatedAt(now);
      userRepository.save(user);
    }

    // 申请单中的部门写入 user_profile.department，审核通过后个人中心/用户管理立即可见
    UserProfile profile = profileRepository.findByUsername(application.getUsername()).orElseGet(() -> {
      UserProfile np = new UserProfile();
      np.setUsername(application.getUsername());
      np.setCreatedAt(OffsetDateTime.now());
      return np;
    });
    if (application.getDepartment() != null && !application.getDepartment().isBlank()) {
      profile.setDepartment(application.getDepartment().trim());
    }
    if (profile.getEmail() == null && application.getEmail() != null && !application.getEmail().isBlank()) {
      profile.setEmail(application.getEmail().trim());
    }
    profile.setUpdatedAt(OffsetDateTime.now());
    profileRepository.save(profile);

    application.setStatus(SysUserApplication.STATUS_APPROVED);
    application.setReviewer(reviewer);
    application.setReviewedAt(Instant.now());
    applicationRepository.save(application);
    log.info("注册申请审核通过 id={} username={} reviewer={}", id, application.getUsername(), reviewer);
  }

  /**
   * 审核拒绝。
   *
   * @param id       申请 ID
   * @param reason   拒绝原因
   * @param reviewer 审核人用户名
   */
  @Transactional
  public void reject(Long id, String reason, String reviewer) {
    SysUserApplication application = applicationRepository.findById(id)
        .orElseThrow(() -> new AppException(40401, "申请不存在"));
    if (!SysUserApplication.STATUS_PENDING.equals(application.getStatus())) {
      throw new AppException(40009, "该申请已处理，无法重复审核");
    }

    application.setStatus(SysUserApplication.STATUS_REJECTED);
    application.setRejectReason(truncate(reason, 255));
    application.setReviewer(reviewer);
    application.setReviewedAt(Instant.now());
    applicationRepository.save(application);
    log.info("注册申请审核拒绝 id={} username={} reviewer={}", id, application.getUsername(), reviewer);
  }

  /**
   * 查询某用户名最新一条申请的状态。
   *
   * @param username 用户名
   * @return 最新申请状态，不存在返回 null
   */
  @Transactional(readOnly = true)
  public RegisterStatusView queryStatus(String identifier) {
    if (identifier == null || identifier.isBlank()) {
      return null;
    }
    String key = identifier.trim();
    var found = applicationRepository.findFirstByUsernameOrderByCreatedAtDesc(key);
    if (found.isEmpty() && PHONE_PATTERN.matcher(key).matches()) {
      found = applicationRepository.findFirstByPhoneOrderByCreatedAtDesc(key);
    }
    if (found.isEmpty() && key.contains("@")) {
      found = applicationRepository.findFirstByEmailOrderByCreatedAtDesc(key);
    }
    return found
        .map(app -> new RegisterStatusView(app.getStatus(), app.getRejectReason(), app.getCreatedAt()))
        .orElse(null);
  }

  /**
   * 管理端分页查询申请列表。
   *
   * @param query 查询条件
   * @return 分页结果
   */
  @Transactional(readOnly = true)
  public PageResponse<ApplicationView> page(ApplicationQuery query) {
    Specification<SysUserApplication> spec = (root, queryRoot, cb) -> {
      List<Predicate> predicates = new ArrayList<>();
      if (query.status() != null && !query.status().isBlank()) {
        predicates.add(cb.equal(root.get("status"), query.status().trim()));
      }
      if (query.keyword() != null && !query.keyword().isBlank()) {
        String like = "%" + query.keyword().trim().toLowerCase() + "%";
        predicates.add(cb.or(
            cb.like(cb.lower(root.get("username")), like),
            cb.like(cb.lower(root.get("realName")), like),
            cb.like(root.get("phone"), like)
        ));
      }
      return cb.and(predicates.toArray(new Predicate[0]));
    };

    Pageable pageable = PageRequest.of(
        query.safePage() - 1,
        query.safeSize(),
        Sort.by(Sort.Direction.DESC, "createdAt"));

    Page<SysUserApplication> result = applicationRepository.findAll(spec, pageable);
    return PageResponse.of(result.map(this::toView));
  }

  private ApplicationView toView(SysUserApplication app) {
    return new ApplicationView(
        app.getId(),
        app.getUsername(),
        app.getRealName(),
        app.getPhone(),
        app.getEmail(),
        app.getIdCardMask(),
        app.getDepartment(),
        app.getPosition(),
        app.getRoleCode(),
        app.getRegionCode(),
        app.getApplyReason(),
        app.getInviteCode(),
        app.getStatus(),
        app.getRejectReason(),
        app.getRegisterIp(),
        app.getUserAgent(),
        app.isPhoneVerified(),
        app.isEmailVerified(),
        app.getReviewer(),
        app.getReviewedAt(),
        app.getCreatedAt()
    );
  }

  private static String truncate(String value, int max) {
    if (value == null) {
      return null;
    }
    return value.length() <= max ? value : value.substring(0, max);
  }

  /**
   * 规整注册来源 IP：空值用占位符兜底，长度截断到字段上限。
   *
   * @param ip 原始 IP
   * @return 可安全入库的 register_ip
   */
  private static String normalizeIp(String ip) {
    if (ip == null || ip.isBlank()) {
      return "unknown";
    }
    return truncate(ip.trim(), IP_MAX);
  }
}
