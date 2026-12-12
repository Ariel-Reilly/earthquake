package cn.disasterguard.ruleengine;

import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.common.api.PageResponse;
import cn.disasterguard.ruleengine.dto.*;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import org.springframework.security.access.prepost.PreAuthorize;

@RestController
@RequestMapping("/api/rules")
public class RuleEngineController {

  private final RuleEngineService service;
  private final RuleCompiler compiler;

  public RuleEngineController(RuleEngineService service, RuleCompiler compiler) {
    this.service = service;
    this.compiler = compiler;
  }

  /**
   * 规则列表
   */
  @GetMapping
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<PageResponse<RuleDto>> list(
      @RequestParam(required = false) String disasterType,
      @RequestParam(required = false) String level,
      @RequestParam(required = false) Boolean enabled,
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size) {

    PageResponse<RuleDto> result = service.list(disasterType, level, enabled, page, size);
    return ApiResponse.success(result);
  }

  /**
   * 规则详情
   */
  @GetMapping("/{id}")
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<RuleDto> detail(@PathVariable Long id) {
    RuleDto result = service.getById(id);
    return ApiResponse.success(result);
  }

  /**
   * 创建规则
   */
  @PostMapping
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<RuleDto> create(@Valid @RequestBody RuleCreateRequest request) {
    String operator = currentOperator();
    RuleDto result = service.create(request, operator);
    return ApiResponse.success(result);
  }

  /**
   * 更新规则
   */
  @PutMapping("/{id}")
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<RuleDto> update(@PathVariable Long id, @Valid @RequestBody RuleCreateRequest request) {
    RuleDto result = service.update(id, request);
    return ApiResponse.success(result);
  }

  /**
   * 删除规则
   */
  @DeleteMapping("/{id}")
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<Void> delete(@PathVariable Long id) {
    service.delete(id);
    return ApiResponse.success("删除成功", null);
  }

  /**
   * 启用/停用
   */
  @PutMapping("/{id}/toggle")
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<RuleDto> toggle(@PathVariable Long id) {
    RuleDto result = service.toggle(id);
    return ApiResponse.success(result);
  }

  /**
   * 测试规则。
   *
   * <p>inputData 来自请求体 {@link RuleTestRequest#inputData()}。此前签名同时声明
   * {@code @RequestBody RuleTestRequest} 和 {@code @RequestParam Map inputData}，
   * 而前端把 inputData 放在 body 里，导致后端永远拿到空 Map —— 规则试算恒为
   * "条件不满足"，属于前后端参数契约错位。
   */
  @PostMapping("/test")
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<RuleTestResponse> test(@RequestBody RuleTestRequest request) {
    Map<String, Object> inputData = request.inputData() == null ? Map.of() : request.inputData();
    RuleTestResponse result = service.test(request, inputData);
    return ApiResponse.success(result);
  }

  /**
   * 执行日志
   */
  @GetMapping("/{id}/logs")
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<PageResponse<RuleExecutionLogDto>> logs(
      @PathVariable Long id,
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size) {

    PageResponse<RuleExecutionLogDto> result = service.logs(id, page, size);
    return ApiResponse.success(result);
  }

  /**
   * 所有执行日志
   */
  @GetMapping("/logs")
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<PageResponse<RuleExecutionLogDto>> allLogs(
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size) {

    PageResponse<RuleExecutionLogDto> result = service.logs(null, page, size);
    return ApiResponse.success(result);
  }

  /**
   * 版本历史（v1.8.0）：页面据此决定可回滚到哪个版本。
   */
  @GetMapping("/{id}/versions")
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<List<RuleVersionDto>> versions(@PathVariable Long id) {
    return ApiResponse.success(service.versions(id));
  }

  /**
   * 版本回滚
   */
  @PostMapping("/{id}/rollback")
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<RuleDto> rollback(
      @PathVariable Long id,
      @RequestParam Integer version) {

    RuleDto result = service.rollback(id, version);
    return ApiResponse.success(result);
  }

  /**
   * 字段字典
   */
  @GetMapping("/fields")
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<List<FieldDictDto>> fields() {
    List<FieldDictDto> result = service.getFieldDicts();
    return ApiResponse.success(result);
  }

  /**
   * 可用操作符
   */
  @GetMapping("/operators")
  @PreAuthorize("hasAuthority('rules:view')")
  public ApiResponse<List<Map<String, String>>> operators() {
    return ApiResponse.success(compiler.getAvailableOperators());
  }

  /**
   * 刷新规则缓存
   */
  @PostMapping("/reload")
  @PreAuthorize("hasAuthority('rules:edit')")
  public ApiResponse<Void> reload() {
    service.reloadRules();
    return ApiResponse.success("规则缓存已刷新", null);
  }

  private String currentOperator() {
    try {
      var ctx = org.springframework.security.core.context.SecurityContextHolder.getContext();
      var auth = ctx.getAuthentication();
      if (auth != null && auth.getName() != null && !auth.getName().isBlank()) {
        return auth.getName();
      }
    } catch (Exception ignored) {}
    return "system";
  }
}
