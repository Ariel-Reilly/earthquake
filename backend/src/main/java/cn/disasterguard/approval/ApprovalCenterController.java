package cn.disasterguard.approval;

import cn.disasterguard.common.api.Pagination;
import cn.disasterguard.common.api.ApiResponse;
import cn.disasterguard.warning.repository.WarningEventRepository;
import cn.disasterguard.warning.service.WarningService;
import cn.disasterguard.warning.WarningStatus;
import java.util.ArrayList;
import java.util.LinkedHashMap;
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
 * 审批中心（v1.7.0+ P2-1）。
 *
 * <p>前端 dashboardApi.listApprovals / getApprovalStats / decideApproval 依赖本端点。
 *
 * <p>当前实现以 warning_event 表作为审批数据源（待确认 / 处理中 视为"待审批"，
 * 已确认 / 已发布 / 已解除 / 已关闭 / 已忽略 视为"已审批"）：
 *
 * <ul>
 *   <li>{@code pending} — 待审批数</li>
 *   <li>{@code approved} — 已通过数</li>
 *   <li>{@code rejected} — 已驳回数</li>
 *   <li>{@code approvalRate} — 通过率（百分比 0-100）</li>
 *   <li>{@code avgDurationMin} — 平均审批耗时（分钟；当前用 closedAt - triggeredAt 简化估算）</li>
 *   <li>{@code trend} — 14 天每日审批量</li>
 * </ul>
 *
 * <p>后续接入独立审批工作流后，替换数据源即可，接口契约不变。
 */
@RestController
@RequestMapping("/api/approvals")
public class ApprovalCenterController {

  private final WarningEventRepository warningRepository;
  private final WarningService warningService;

  public ApprovalCenterController(WarningEventRepository warningRepository, WarningService warningService) {
    this.warningRepository = warningRepository;
    this.warningService = warningService;
  }

  /** 审批统计（顶栏红点 + 审批中心顶部 4 个数字 + 14 天每日审批量）。 */
  @GetMapping("/stats")
  @PreAuthorize("hasAuthority('approval:view')")
  public ApiResponse<Map<String, Object>> stats() {
    var all = warningRepository.findAll();
    long pending = all.stream().filter(w -> {
      String s = w.getStatus();
      return WarningStatus.PENDING.equals(s) || WarningStatus.PROCESSING.equals(s);
    }).count();
    long approved = all.stream().filter(w -> {
      String s = w.getStatus();
      // 「已发布」是历史遗留口径（系统内无写入路径），保留兼容判断但不并入 WarningStatus
      return WarningStatus.CONFIRMED.equals(s) || "已发布".equals(s);
    }).count();
    long rejected = all.stream().filter(w -> WarningStatus.IGNORED.equals(w.getStatus())).count();
    long closed = all.stream().filter(w -> WarningStatus.TERMINAL.contains(w.getStatus())).count();
    long decided = approved + rejected + closed;
    double approvalRate = decided == 0 ? 0.0 : Math.round((approved * 10000.0) / decided) / 100.0;
    double avgDurationMin = all.stream()
        .filter(w -> w.getClosedAt() != null && w.getTriggeredAt() != null)
        .mapToLong(w -> java.time.Duration.between(w.getTriggeredAt(), w.getClosedAt()).toMinutes())
        .average()
        .orElse(0.0);

    Map<String, Object> result = new LinkedHashMap<>();
    result.put("pending", pending);
    result.put("approved", approved);
    result.put("rejected", rejected);
    result.put("closed", closed);
    result.put("approvalRate", approvalRate);
    result.put("avgDurationMin", Math.round(avgDurationMin * 10) / 10.0);

    // 14 天每日审批量：把 decided 事件按 closedAt 日期分组；空缺日期补 0
    java.time.LocalDate today = java.time.LocalDate.now();
    Map<java.time.LocalDate, Long> perDay = new java.util.HashMap<>();
    all.stream()
        .filter(w -> w.getClosedAt() != null)
        .forEach(w -> {
          java.time.LocalDate d = w.getClosedAt().toLocalDate();
          perDay.merge(d, 1L, Long::sum);
        });
    List<Map<String, Object>> trend = new ArrayList<>();
    for (int i = 13; i >= 0; i--) {
      java.time.LocalDate d = today.minusDays(i);
      Map<String, Object> row = new LinkedHashMap<>();
      row.put("day", d.toString());
      row.put("count", perDay.getOrDefault(d, 0L));
      trend.add(row);
    }
    result.put("trend", trend);

    // 饼图分布
    Map<String, Object> pie = new LinkedHashMap<>();
    pie.put("pending", pending);
    pie.put("approved", approved);
    pie.put("rejected", rejected);
    result.put("pie", pie);

    return ApiResponse.success(result);
  }

  /** 审批列表（支持按状态 / 级别 / 关键字过滤）。 */
  @GetMapping
  @PreAuthorize("hasAuthority('approval:view')")
  public ApiResponse<Map<String, Object>> list(
      @RequestParam(required = false) String status,
      @RequestParam(required = false) String level,
      @RequestParam(required = false) String keyword,
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "20") int size) {
    var all = warningRepository.findAll();
    // R11 P1-F1：前端的筛选值是 pending/approved/rejected，库里存的是中文状态。
    // 旧实现直接 status.equals(w.getStatus())，任何英文筛选都恒为空。
    String dbStatus = toDbStatus(status);
    var filtered = all.stream()
        .filter(w -> dbStatus == null || dbStatus.equals(w.getStatus()))
        .filter(w -> level == null || level.isBlank()
            || (w.getWarningLevel() != null && w.getWarningLevel().contains(level)))
        .filter(w -> {
          if (keyword == null || keyword.isBlank()) return true;
          String k = keyword.toLowerCase();
          String title = w.getTitle() == null ? "" : w.getTitle().toLowerCase();
          String code = w.getWarningCode() == null ? "" : w.getWarningCode().toLowerCase();
          return title.contains(k) || code.contains(k);
        })
        .sorted((a, b) -> {
          var ta = a.getTriggeredAt() == null ? java.time.OffsetDateTime.MIN : a.getTriggeredAt();
          var tb = b.getTriggeredAt() == null ? java.time.OffsetDateTime.MIN : b.getTriggeredAt();
          return tb.compareTo(ta);
        })
        .toList();
    int safeSize = Pagination.safeSize(size);
    int safePage = Pagination.safePage(page);
    int fromIndex = Pagination.fromIndex(page, size, filtered.size());
    int toIndex = Pagination.toIndex(page, size, filtered.size());
    List<Map<String, Object>> items = new ArrayList<>();
    for (var w : filtered.subList(fromIndex, toIndex)) {
      Map<String, Object> row = new LinkedHashMap<>();
      row.put("id", w.getId());
      row.put("no", w.getWarningCode());
      row.put("category", "warning");
      row.put("title", w.getTitle());
      row.put("applicant", w.getClosedBy() == null ? "—" : w.getClosedBy());
      row.put("level", w.getWarningLevel());
      row.put("submittedAt", w.getTriggeredAt());
      row.put("status", toUiStatus(w.getStatus()));
      row.put("rawStatus", w.getStatus());
      items.add(row);
    }
    Map<String, Object> pageResult = new LinkedHashMap<>();
    pageResult.put("items", items);
    pageResult.put("total", filtered.size());
    pageResult.put("page", safePage);
    pageResult.put("size", safeSize);
    pageResult.put("pages", Math.max(1, (int) Math.ceil(filtered.size() / (double) safeSize)));
    return ApiResponse.success(pageResult);
  }

  /**
   * 审批决策：当前仅做状态流转占位。
   * decision=approve → "已确认"；decision=reject → "已忽略"。
   * 真实工作流会写入独立审批表 + 审计日志，本接口保留作向后兼容骨架。
   *
   * <p><b>安全约束（R3 P0-1 修复）</b>：审批人一律取自当前登录用户，
   * <b>不接受</b>请求体中的 {@code operator} 字段——否则审批记录可被任意伪造，
   * 审计日志失去追责意义。审批意见 {@code comment} 仍由调用方填写（属业务内容）。
   */
  @PostMapping("/{id}/decide")
  @PreAuthorize("hasAuthority('approval:approve')")
  public ApiResponse<Map<String, Object>> decide(
      @PathVariable Long id,
      @RequestBody java.util.Map<String, Object> body) {
    String decision = String.valueOf(body.getOrDefault("decision", "approve"));
    var warning = warningRepository.findById(id).orElse(null);
    if (warning == null) {
      return ApiResponse.fail(404, "未找到预警 id=" + id);
    }
    boolean approve = "approve".equals(decision);
    String comment = String.valueOf(body.getOrDefault("comment", ""));
    // R12 P1-4：走状态机 + 终态校验（Service 内对终态抛 409），不再直接 setStatus + save。
    String finalStatus = warningService.approveDecision(id, approve, comment, currentUsername());
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("id", id);
    result.put("decision", decision);
    result.put("status", toUiStatus(finalStatus));
    result.put("rawStatus", finalStatus);
    return ApiResponse.success(result);
  }

  /** 库内中文状态 → 前端契约状态（pending / approved / rejected）。 */
  private static String toUiStatus(String dbStatus) {
    if (dbStatus == null) return "pending";
    return switch (dbStatus) {
      case WarningStatus.PENDING -> "pending";
      case WarningStatus.CONFIRMED -> "approved";
      case WarningStatus.IGNORED -> "rejected";
      default -> dbStatus;
    };
  }

  /** 前端契约状态 → 库内中文状态；直接传中文时原样返回。 */
  private static String toDbStatus(String uiStatus) {
    if (uiStatus == null || uiStatus.isBlank()) return null;
    return switch (uiStatus) {
      case "pending" -> WarningStatus.PENDING;
      case "approved" -> WarningStatus.CONFIRMED;
      case "rejected" -> WarningStatus.IGNORED;
      default -> uiStatus;
    };
  }

  /**
   * 当前登录用户名。取不到时回退 {@code "unknown"}，
   * 绝不回退到请求体传入的值（否则审批人可伪造）。
   */
  private String currentUsername() {
    var auth = org.springframework.security.core.context.SecurityContextHolder.getContext()
        .getAuthentication();
    if (auth == null || auth.getName() == null || auth.getName().isBlank()) {
      return "unknown";
    }
    return auth.getName();
  }
}
