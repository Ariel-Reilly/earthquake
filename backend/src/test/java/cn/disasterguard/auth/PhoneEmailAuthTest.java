package cn.disasterguard.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import cn.disasterguard.auth.entity.SysUser;
import cn.disasterguard.auth.register.dto.RegisterRequest;
import cn.disasterguard.auth.register.dto.RegisterStatusView;
import cn.disasterguard.auth.register.entity.SysUserApplication;
import cn.disasterguard.auth.register.repository.SysUserApplicationRepository;
import cn.disasterguard.auth.register.service.CaptchaService;
import cn.disasterguard.auth.register.service.InviteCodeService;
import cn.disasterguard.auth.register.service.RegisterService;
import cn.disasterguard.auth.register.service.SensitiveDataCipher;
import cn.disasterguard.auth.register.service.VerificationCodeService;
import cn.disasterguard.auth.repository.SysUserRepository;
import cn.disasterguard.auth.repository.UserProfileRepository;
import cn.disasterguard.auth.security.DbUserDetailsService;
import cn.disasterguard.common.exception.AppException;
import java.time.Instant;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.crypto.password.PasswordEncoder;

/** 手机号 / 邮箱注册与登录标识的单元测试。 */
class PhoneEmailAuthTest {

  private SysUserRepository userRepository;
  private DbUserDetailsService detailsService;

  @BeforeEach
  void setUp() {
    userRepository = mock(SysUserRepository.class);
    PasswordEncoder encoder = mock(PasswordEncoder.class);
    lenient().when(encoder.encode(anyString())).thenReturn("$2a$hash");
    detailsService = new DbUserDetailsService(userRepository, encoder, false);
  }

  private SysUser user(String username, String phone, String email) {
    SysUser u = new SysUser();
    u.setUsername(username);
    u.setPasswordHash("$2a$hash");
    u.setRoleCode("attendant");
    u.setStatus("启用");
    u.setPhone(phone);
    u.setEmail(email);
    return u;
  }

  @Test
  void loginResolvesPhoneToCanonicalUsername() {
    SysUser u = user("chenzy", "13800001111", "c@x.com");
    when(userRepository.findByUsername("13800001111")).thenReturn(Optional.empty());
    when(userRepository.findFirstByPhone("13800001111")).thenReturn(Optional.of(u));

    UserDetails d = detailsService.loadUserByUsername("13800001111");
    assertEquals("chenzy", d.getUsername());
  }

  @Test
  void loginResolvesEmailCaseInsensitively() {
    SysUser u = user("chenzy", "13800001111", "C@X.com");
    when(userRepository.findByUsername("c@x.com")).thenReturn(Optional.empty());
    when(userRepository.findFirstByEmailIgnoreCase("c@x.com")).thenReturn(Optional.of(u));

    assertEquals("chenzy", detailsService.loadUserByUsername(" c@x.com ").getUsername());
  }

  @Test
  void loginUsernameStillWorks() {
    when(userRepository.findByUsername("admin")).thenReturn(Optional.of(user("admin", null, null)));
    assertEquals("admin", detailsService.loadUserByUsername("admin").getUsername());
  }

  @Test
  void loginUnknownThrows() {
    when(userRepository.findByUsername("nobody")).thenReturn(Optional.empty());
    assertThrows(Exception.class, () -> detailsService.loadUserByUsername("nobody"));
  }

  // ---------- RegisterService ----------

  private RegisterService registerService(SysUserApplicationRepository appRepo) {
    return new RegisterService(
        appRepo, userRepository, mock(UserProfileRepository.class),
        mock(PasswordEncoder.class), mock(CaptchaService.class),
        mock(VerificationCodeService.class), mock(InviteCodeService.class),
        mock(SensitiveDataCipher.class));
  }

  private RegisterRequest req(String username, String phone, String email, String phoneCode, String emailCode) {
    return new RegisterRequest(username, "Passw0rd!", "Passw0rd!", "张三", phone, email,
        "110101199001011234", "值班部", "值班员", "attendant", "500103", "申请人岗位需要填写较长的理由说明", "",
        "cid", "cce", phoneCode, emailCode, true);
  }

  @Test
  void registerWithPhoneOnlyGeneratesUsernameAndSkipsEmailCode() {
    SysUserApplicationRepository appRepo = mock(SysUserApplicationRepository.class);
    CaptchaService captcha = mock(CaptchaService.class);
    VerificationCodeService codes = mock(VerificationCodeService.class);
    RegisterService svc = new RegisterService(appRepo, userRepository, mock(UserProfileRepository.class),
        mock(PasswordEncoder.class), captcha, codes, mock(InviteCodeService.class), mock(SensitiveDataCipher.class));
    lenient().when(appRepo.existsByUsernameAndStatus(anyString(), anyString())).thenReturn(false);
    when(captcha.verify("cid", "cce")).thenReturn(true);
    when(codes.verify("phone", "13900002222", "123456")).thenReturn(true);

    svc.register(req("", "13900002222", "", "123456", ""), "127.0.0.1", "ua");

    ArgumentCaptor<SysUserApplication> cap = ArgumentCaptor.forClass(SysUserApplication.class);
    verify(appRepo).save(cap.capture());
    assertEquals("u13900002222", cap.getValue().getUsername());
    assertEquals("13900002222", cap.getValue().getPhone());
    assertEquals("", cap.getValue().getEmail());
    verify(codes, never()).verify(eq("email"), anyString(), anyString());
  }

  @Test
  void registerWithEmailOnlyGeneratesUsernameFromLocalPart() {
    SysUserApplicationRepository appRepo = mock(SysUserApplicationRepository.class);
    CaptchaService captcha = mock(CaptchaService.class);
    VerificationCodeService codes = mock(VerificationCodeService.class);
    RegisterService svc = new RegisterService(appRepo, userRepository, mock(UserProfileRepository.class),
        mock(PasswordEncoder.class), captcha, codes, mock(InviteCodeService.class), mock(SensitiveDataCipher.class));
    lenient().when(appRepo.existsByUsernameAndStatus(anyString(), anyString())).thenReturn(false);
    when(captcha.verify("cid", "cce")).thenReturn(true);
    when(codes.verify("email", "zhang.san@example.com", "654321")).thenReturn(true);

    svc.register(req("", "", "zhang.san@example.com", "", "654321"), "127.0.0.1", "ua");

    ArgumentCaptor<SysUserApplication> cap = ArgumentCaptor.forClass(SysUserApplication.class);
    verify(appRepo).save(cap.capture());
    assertEquals("zhang_san", cap.getValue().getUsername());
    assertEquals("", cap.getValue().getPhone());
    assertEquals("zhang.san@example.com", cap.getValue().getEmail());
    verify(codes, never()).verify(eq("phone"), anyString(), anyString());
  }

  @Test
  void registerWithoutPhoneAndEmailIsRejected() {
    RegisterService svc = registerService(mock(SysUserApplicationRepository.class));
    AppException ex = assertThrows(AppException.class,
        () -> svc.register(req("", "", "", "", ""), "127.0.0.1", "ua"));
    assertEquals(400, ex.getCode());
    assertTrue(ex.getMessage().contains("至少填写一项"));
  }

  @Test
  void registerWithInvalidPhoneFormatIsRejected() {
    RegisterService svc = registerService(mock(SysUserApplicationRepository.class));
    AppException ex = assertThrows(AppException.class,
        () -> svc.register(req("", "12345", "", "111111", ""), "127.0.0.1", "ua"));
    assertEquals(400, ex.getCode());
  }

  @Test
  void registerRejectsDuplicatePhone() {
    SysUserApplicationRepository appRepo = mock(SysUserApplicationRepository.class);
    when(userRepository.findFirstByPhone("13900002222"))
        .thenReturn(Optional.of(user("u13900002222", "13900002222", null)));
    RegisterService svc = registerService(appRepo);
    AppException ex = assertThrows(AppException.class,
        () -> svc.register(req("", "13900002222", "", "123456", ""), "127.0.0.1", "ua"));
    assertEquals(40003, ex.getCode());
  }

  @Test
  void queryStatusFindsApplicationByPhoneOrEmailOrUsername() {
    SysUserApplicationRepository appRepo = mock(SysUserApplicationRepository.class);
    SysUserApplication app = new SysUserApplication();
    app.setStatus("待审核");
    app.setCreatedAt(Instant.now());
    when(appRepo.findFirstByUsernameOrderByCreatedAtDesc("13900002222")).thenReturn(Optional.empty());
    when(appRepo.findFirstByPhoneOrderByCreatedAtDesc("13900002222")).thenReturn(Optional.of(app));
    when(appRepo.findFirstByUsernameOrderByCreatedAtDesc("a@b.com")).thenReturn(Optional.empty());
    when(appRepo.findFirstByUsernameOrderByCreatedAtDesc("zhang_san")).thenReturn(Optional.of(app));
    when(appRepo.findFirstByEmailOrderByCreatedAtDesc("a@b.com")).thenReturn(Optional.of(app));

    RegisterService svc = registerService(appRepo);
    RegisterStatusView p = svc.queryStatus("13900002222");
    RegisterStatusView e = svc.queryStatus("a@b.com");
    RegisterStatusView u = svc.queryStatus("zhang_san");
    assertEquals("待审核", p.status());
    assertEquals("待审核", e.status());
    assertEquals("待审核", u.status());
  }
}