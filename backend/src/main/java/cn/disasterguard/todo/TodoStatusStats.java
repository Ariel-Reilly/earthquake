package cn.disasterguard.todo;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 待办状态分布（全量口径）。
 *
 * <p>Workbench 主角图不能从分页任务列表里数状态——那样只是当前页的分布。
 * 这里由数据库 GROUP BY 一次给出全表状态计数；前端只做中文标签映射，
 * 不补 0、不造状态，保证真库只有 PENDING 时落单值、demo 库四种状态时自动升级分类条。
 */
public record TodoStatusStats(long total, Map<String, Long> byStatus) {

  public static TodoStatusStats fromRows(List<Object[]> rows) {
    Map<String, Long> byStatus = new LinkedHashMap<>();
    long total = 0;
    if (rows != null) {
      for (Object[] row : rows) {
        if (row == null || row.length < 2) {
          continue;
        }
        String status = row[0] == null ? "未知" : String.valueOf(row[0]);
        long count = row[1] instanceof Number number ? number.longValue() : 0;
        if (count <= 0) {
          continue;
        }
        byStatus.put(status, byStatus.getOrDefault(status, 0L) + count);
        total += count;
      }
    }
    return new TodoStatusStats(total, java.util.Collections.unmodifiableMap(byStatus));
  }

  public static TodoStatusStats empty() {
    return new TodoStatusStats(0, java.util.Collections.emptyMap());
  }
}
