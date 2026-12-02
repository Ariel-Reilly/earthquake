package cn.disasterguard.event.controller;

import cn.disasterguard.common.api.Pagination;
import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.event.EventState;
import cn.disasterguard.event.EventTrigger;
import cn.disasterguard.event.entity.UnifiedEventEntity;
import cn.disasterguard.event.service.EventStateService;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.security.access.prepost.PreAuthorize;

/**
 * 统一事件状态查询 / 驱动 API（v1.7.0+ P3-4）。
 *
 * 端点：
 *   GET  /api/event/{code}           - 查询单个事件（含当前状态）
 *   POST /api/event/{code}/transition - 触发状态流转
 *   GET  /api/event/active           - 当前活动事件列表
 *   GET  /api/event/stats            - 各状态计数
 *   GET  /api/event/list             - 通用列表（type=HAZARD/WARNING/EMERGENCY 过滤）
 *
 * 安全约束：当前未强制鉴权（保留给后续接入 PermissionRegistry 统一注册）；
 * 在生产环境应通过 SecurityConfig 限制到 warnings:dispatch / emergency:dispatch
 * 等具体权限码。
 */
@RestController
@RequestMapping("/api/event")
public class EventStateController {

  private final EventStateService service;

  public EventStateController(EventStateService service) {
    this.service = service;
  }

  @GetMapping("/stats")
  @PreAuthorize("hasAuthority('events:view')")
  public ApiResponse<Map<EventState, Long>> stats() {
    return ApiResponse.success(service.countByState());
  }

  @GetMapping("/active")
  @PreAuthorize("hasAuthority('events:view')")
  public List<UnifiedEventEntity> active() {
    return service.listActive();
  }

  /**
   * v1.7.0+ P3-4：通用列表端点，按 type / keyword / state 过滤。
   * type ∈ {HAZARD, WARNING, EMERGENCY}；不传则全量。
   *
   * @return items + total + page + size + pages
   */
  @GetMapping("/list")
  @PreAuthorize("hasAuthority('events:view')")
  public ApiResponse<Map<String, Object>> list(
      @RequestParam(required = false) String type,
      @RequestParam(required = false) String keyword,
      @RequestParam(required = false) EventState state,
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size
  ) {
    int safeSize = Pagination.safeSize(size);
    int safePage = Pagination.safePage(page);
    java.util.List<UnifiedEventEntity> all = service.listByType(type, keyword, state);
    int total = all.size();
    int pages = (int) Math.max(1, Math.ceil(total / (double) safeSize));
    int fromIndex = Pagination.fromIndex(page, size, total);
    int toIndex = Pagination.toIndex(page, size, total);
    java.util.LinkedHashMap<String, Object> result = new java.util.LinkedHashMap<>();
    result.put("items", all.subList(fromIndex, toIndex));
    result.put("total", total);
    result.put("page", safePage);
    result.put("size", safeSize);
    result.put("pages", pages);
    return ApiResponse.success(result);
  }

  @GetMapping("/{code}")
  @PreAuthorize("hasAuthority('events:view')")
  public ApiResponse<UnifiedEventEntity> detail(@PathVariable String code) {
    return ApiResponse.success(service.findByEventCode(code));
  }

  /**
   * 触发状态流转。请求体：
   * <pre>
   *   { "trigger": "CONFIRM", "operator": "张三", "reason": "现场核实确认" }
   * </pre>
   */
  @PostMapping("/{code}/transition")
  // R3 P1-16：写操作必须用写权限。修复前与只读端点共用 events:view，
  // 导致"能看事件就能改状态"。events:transition 已在 PermissionRegistry 注册。
  @PreAuthorize("hasAuthority('events:transition')")
  public ApiResponse<Map<String, Object>> transition(
      @PathVariable String code,
      @RequestBody TransitionRequest body
  ) {
    EventTrigger trigger = EventTrigger.valueOf(body.trigger);
    boolean ok = service.transition(code, trigger, body.operator, body.reason);
    Map<String, Object> result = new java.util.LinkedHashMap<>();
    result.put("ok", ok);
    result.put("currentState", service.getCurrentState(code));
    return ApiResponse.success(result);
  }

  /** 兼容旧用法：通过 query 触发，便于快速调试 */
  @PostMapping("/{code}/transition/query")
  // R3 P1-16：同上，写操作用写权限。
  // 注：本端点同时是"operator 由调用方传入"的调试入口，审计可追溯性弱于
  // /{code}/transition，建议后续下线或强制改用当前登录用户（与 P0-1 同类问题）。
  @PreAuthorize("hasAuthority('events:transition')")
  public Map<String, Object> transitionQuery(
      @PathVariable String code,
      @RequestParam String trigger,
      @RequestParam(required = false, defaultValue = "system") String operator,
      @RequestParam(required = false) String reason
  ) {
    EventTrigger t = EventTrigger.valueOf(trigger);
    boolean ok = service.transition(code, t, operator, reason);
    return Map.of(
      "ok", ok,
      "currentState", service.getCurrentState(code)
    );
  }

  public static class TransitionRequest {
    public String trigger;
    public String operator;
    public String reason;
  }
}
