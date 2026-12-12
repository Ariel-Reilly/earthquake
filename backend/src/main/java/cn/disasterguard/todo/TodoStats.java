package cn.disasterguard.todo;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 待办统计（按状态 + 按类型，两个维度同源同口径）。
 *
 * <p>为什么要把「状态」和「类型」放在同一个对象里：Workbench 的主角图按状态画分布，
 * 左栏与队列按类型分四类，两者相加必须都等于 {@code total}——
 * 分成两个接口、两次查询，页面就会出现「状态合计 40、类型合计 38」这种自相矛盾。
 *
 * <p>{@code scope} 明确标注统计范围：{@code mine} = 当前登录用户，
 * {@code all} = 全员排队。**前端不得把 all 的数字放进「我的」清单**。
 */
public record TodoStats(
    String scope,
    long total,
    long open,
    Map<String, Long> byStatus,
    Map<String, Long> byType) {

  /** 未闭环状态：只有这两个算「还要我处理」，其余都是终态。 */
  private static final List<String> OPEN_STATUSES = List.of("PENDING", "OVERDUE");

  public static TodoStats from(String scope, long total, List<Object[]> statusRows, List<Object[]> typeRows) {
    Map<String, Long> byStatus = new LinkedHashMap<>();
    Map<String, Long> byType = new LinkedHashMap<>();
    long open = 0;
    long statusSum = 0;
    if (statusRows != null) {
      for (Object[] row : statusRows) {
        if (row == null || row.length < 2) {
          continue;
        }
        String status = row[0] == null ? "UNKNOWN" : String.valueOf(row[0]);
        long count = row[1] instanceof Number number ? number.longValue() : 0;
        if (count <= 0) {
          continue; // 零计数不入表：前端不该为 0 类画一根柱子
        }
        byStatus.put(status, count);
        statusSum += count;
        if (OPEN_STATUSES.contains(status.toUpperCase())) {
          open += count;
        }
      }
    }
    if (typeRows != null) {
      for (Object[] row : typeRows) {
        if (row == null || row.length < 2) {
          continue;
        }
        String type = row[0] == null ? "UNKNOWN" : String.valueOf(row[0]);
        long count = row[1] instanceof Number number ? number.longValue() : 0;
        if (count <= 0) {
          continue;
        }
        byType.put(type, count);
      }
    }
    // total 以状态维度为准（两个维度对同一批行做 GROUP BY，行数必然相等）；
    // 调用方传入的 total 只作为空表时的兜底。
    long effectiveTotal = statusSum > 0 ? statusSum : Math.max(0, total);
    return new TodoStats(
        scope,
        effectiveTotal,
        open,
        Collections.unmodifiableMap(byStatus),
        Collections.unmodifiableMap(byType));
  }

  public static TodoStats empty(String scope) {
    return new TodoStats(scope, 0, 0, Collections.emptyMap(), Collections.emptyMap());
  }
}
