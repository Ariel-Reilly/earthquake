package cn.disasterguard.common.exception;

import cn.disasterguard.ai.AiUnavailableException;
import cn.disasterguard.common.api.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

@RestControllerAdvice
public class GlobalExceptionHandler {

  private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

  /** AppException 业务码 → HTTP 状态码映射。未命中的回退到 400。 */
  private static final Map<Integer, HttpStatus> CODE_TO_STATUS = Map.of(
      401, HttpStatus.UNAUTHORIZED,
      403, HttpStatus.FORBIDDEN,
      404, HttpStatus.NOT_FOUND,
      409, HttpStatus.CONFLICT,
      413, HttpStatus.PAYLOAD_TOO_LARGE,
      422, HttpStatus.UNPROCESSABLE_ENTITY
  );

  @ExceptionHandler(AiUnavailableException.class)
  public ResponseEntity<ApiResponse<Void>> handleAiUnavailable(AiUnavailableException ex) {
    log.warn("AI 服务不可用: {}", ex.getMessage());
    return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
        .body(ApiResponse.fail(ex.getCode(), ex.getMessage()));
  }

  @ExceptionHandler(AppException.class)
  public ResponseEntity<ApiResponse<Void>> handleAppException(AppException ex) {
    // 业务码就是 HTTP 状态码（约定），但兜底做范围校验，防止非 HTTP 码误入
    int code = ex.getCode();
    HttpStatus status;
    if (code >= 400 && code < 600) {
      status = CODE_TO_STATUS.getOrDefault(code, HttpStatus.valueOf(code));
    } else {
      status = HttpStatus.BAD_REQUEST;
    }
    log.warn("业务异常 code={}: {}", code, ex.getMessage());
    return ResponseEntity.status(status).body(ApiResponse.fail(code, ex.getMessage()));
  }

  @ExceptionHandler(MethodArgumentNotValidException.class)
  public ResponseEntity<ApiResponse<Void>> handleValidationException(MethodArgumentNotValidException ex) {
    String message = ex.getBindingResult().getFieldErrors().stream()
        .findFirst()
        .map(FieldError::getDefaultMessage)
        .orElse("参数校验失败");
    log.warn("参数校验失败: {}", message);
    return ResponseEntity.badRequest().body(ApiResponse.fail(400, message));
  }

  /** 处理 @Validated 注解加在 @RequestParam/@PathVariable 上时的约束违反（如 @Min/@Max/@Pattern）。 */
  @ExceptionHandler(ConstraintViolationException.class)
  public ResponseEntity<ApiResponse<Void>> handleConstraintViolation(ConstraintViolationException ex) {
    String message = ex.getConstraintViolations().stream()
        .findFirst()
        .map(v -> v.getMessage() != null ? v.getMessage() : v.getPropertyPath() + " 校验失败")
        .orElse("参数校验失败");
    log.warn("约束校验失败: {}", message);
    return ResponseEntity.badRequest().body(ApiResponse.fail(400, message));
  }

  /** 处理必填 @RequestParam 缺失（如 /warning?keyword= 需要 page 参数）。 */
  @ExceptionHandler(MissingServletRequestParameterException.class)
  public ResponseEntity<ApiResponse<Void>> handleMissingParam(MissingServletRequestParameterException ex) {
    return ResponseEntity.badRequest().body(ApiResponse.fail(400, "缺少必填参数: " + ex.getParameterName()));
  }

  /** 处理参数类型不匹配（如 /warning/abc 期望 Long 但传了字符串）。 */
  @ExceptionHandler(MethodArgumentTypeMismatchException.class)
  public ResponseEntity<ApiResponse<Void>> handleTypeMismatch(MethodArgumentTypeMismatchException ex) {
    String name = ex.getName();
    String value = ex.getValue() == null ? "null" : ex.getValue().toString();
    return ResponseEntity.badRequest().body(ApiResponse.fail(400, "参数 '" + name + "' 类型错误，值: " + value));
  }

  /**
   * 上传体积超过 spring.servlet.multipart 上限时，Spring 在进入 Controller 之前就抛该异常。
   * 不加这条会被兜底处理器转成 500，调用方无法区分"服务出错"与"文件太大"。
   */
  @ExceptionHandler(MaxUploadSizeExceededException.class)
  public ResponseEntity<ApiResponse<Void>> handleMaxUploadSize(MaxUploadSizeExceededException ex) {
    log.warn("上传文件超过体积上限: {}", ex.getMessage());
    return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
        .body(ApiResponse.fail(413, "文件过大，超出服务端上传上限"));
  }

  /**
   * 方法级鉴权失败（{@code @PreAuthorize} 拒绝）应返回 403，而不是被兜底成 500。
   *
   * <p>R10 实测：设备带合法 X-Device-Key 上报数据时，控制器要求的是
   * {@code devices:edit} 而过滤器注入的是 {@code device:report}，抛出的
   * {@code AuthorizationDeniedException} 一路落到 {@link #handleUnexpectedException}，
   * 调用方看到的是「500 系统繁忙」，既误导排障也掩盖了权限配置错误。
   */
  @ExceptionHandler({
      org.springframework.security.access.AccessDeniedException.class,
      org.springframework.security.authorization.AuthorizationDeniedException.class
  })
  public ResponseEntity<ApiResponse<Void>> handleAccessDenied(Exception ex) {
    log.warn("鉴权拒绝: {}", ex.getMessage());
    return ResponseEntity.status(HttpStatus.FORBIDDEN)
        .body(ApiResponse.fail(403, "无权访问该资源"));
  }

  /**
   * 登录时未知/禁用用户抛出的 {@code UsernameNotFoundException} 与密码错误统一返回 401，
   * 避免落到兜底处理器变成 500（既误导排障，又用状态码差异暴露账号是否存在）。
   */
  @ExceptionHandler(UsernameNotFoundException.class)
  public ResponseEntity<ApiResponse<Void>> handleUsernameNotFound(UsernameNotFoundException ex) {
    log.warn("登录失败：用户不存在或已禁用");
    return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
        .body(ApiResponse.fail(401, "用户名或密码错误"));
  }

  @ExceptionHandler(Exception.class)
  public ResponseEntity<ApiResponse<Void>> handleUnexpectedException(Exception ex, HttpServletRequest request) {
    // 未捕获异常：记录完整堆栈，便于生产排查
    log.error("未捕获异常 uri={}, method={}: ", request.getRequestURI(), request.getMethod(), ex);
    return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
        .body(ApiResponse.fail(500, "系统繁忙，请稍后重试"));
  }
}
