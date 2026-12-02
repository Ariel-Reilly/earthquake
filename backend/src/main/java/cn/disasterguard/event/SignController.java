package cn.disasterguard.event;

import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.event.entity.EventSign;
import cn.disasterguard.event.service.SignService;
import java.util.List;
import java.util.Map;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * P0-4：会签与转派接口。
 */
@RestController
@RequestMapping("/api/events/{eventId}")
public class SignController {

  private final SignService signService;

  public SignController(SignService signService) {
    this.signService = signService;
  }

  /** 发起会签。 */
  @PostMapping("/sign")
  @PreAuthorize("hasAuthority('sign:create')")
  public ApiResponse<Map<String, Object>> create(@PathVariable String eventId,
                                                @RequestBody Map<String, Object> body,
                                                Authentication auth) {
    @SuppressWarnings("unchecked")
    List<Map<String, String>> signers = (List<Map<String, String>>) body.getOrDefault("signers", List.of());
    String mode = (String) body.getOrDefault("mode", "PARALLEL");
    Integer timeout = (Integer) body.getOrDefault("timeout", 24);
    String timeoutAction = (String) body.getOrDefault("timeoutAction", "ESCALATE");
    String comment = (String) body.getOrDefault("comment", "");
    return ApiResponse.success(signService.createSign(eventId, signers, mode, timeout, timeoutAction, comment, auth));
  }

  /** 列出该事件的所有会签。 */
  @GetMapping("/sign")
  @PreAuthorize("hasAuthority('confirmation:view')")
  public ApiResponse<List<EventSign>> list(@PathVariable String eventId) {
    return ApiResponse.success(signService.listByEvent(eventId));
  }

  /**
   * 会签人确认。
   *
   * <p>安全说明：请求体里的 {@code signerId} 只作为「要确认哪一条会签行」的声明，
   * 不再被信任为身份凭证——{@link SignService#confirm} 会校验它必须属于当前登录用户
   * （auth.getName()，兼容 username / sys_user.id 两种历史写法），否则返回 403。
   * 管理员代签需持有显式权限码 {@code sign:proxy}。
   */
  @PutMapping("/sign/{signId}/confirm")
  @PreAuthorize("hasAuthority('sign:confirm')")
  public ApiResponse<Map<String, Object>> confirm(@PathVariable String eventId,
                                                  @PathVariable String signId,
                                                  @RequestBody Map<String, String> body,
                                                  Authentication auth) {
    String signerId = body.getOrDefault("signerId", "");
    String opinion = body.get("opinion");
    return ApiResponse.success(signService.confirm(signId, signerId, opinion, auth));
  }

  /**
   * 会签人驳回。
   *
   * <p>安全说明：同 confirm，signerId 必须属于当前登录用户，否则 403；
   * 管理员代签需 {@code sign:proxy}。
   */
  @PutMapping("/sign/{signId}/reject")
  @PreAuthorize("hasAuthority('sign:confirm')")
  public ApiResponse<Map<String, Object>> reject(@PathVariable String eventId,
                                                 @PathVariable String signId,
                                                 @RequestBody Map<String, String> body,
                                                 Authentication auth) {
    String signerId = body.getOrDefault("signerId", "");
    String opinion = body.get("opinion");
    return ApiResponse.success(signService.reject(signId, signerId, opinion, auth));
  }

  /** 转派。 */
  @PostMapping("/transfer")
  @PreAuthorize("hasAuthority('confirmation:transfer')")
  public ApiResponse<Map<String, Object>> transfer(@PathVariable String eventId,
                                                   @RequestBody Map<String, String> body,
                                                   Authentication auth) {
    String toUser = body.getOrDefault("toUser", "");
    String reason = body.getOrDefault("reason", "");
    return ApiResponse.success(signService.transfer(eventId, toUser, reason, auth));
  }
}
