package cn.disasterguard.warning.service;

import cn.disasterguard.warning.dto.WarningHourlyStats;
import cn.disasterguard.warning.dto.WarningHourlyStats.WarningHourlyBucket;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 预警小时桶装配：把「按 (小时, 等级) 分组的原始行」补齐成连续整点序列。
 *
 * <p>纯函数，不依赖 Spring / 数据库，便于单测锁定「不截断」这条硬约束：
 * 无论窗口内有多少条预警，各桶 count 之和必须等于传入的行总和——前端固定 size
 * 截断的老 bug 就是在这里被挡住的（见 WarningHourlyStatsAssemblerTest）。
 *
 * <p>计数序列缺小时补 0（没有「沿用上一值」语义，0 就是这一小时无新增），
 * 与设备在线率的补洞策略不同。
 */
public final class WarningHourlyStatsAssembler {

  private static final int MAX_HOURS = 168;

  private WarningHourlyStatsAssembler() {
  }

  /**
   * @param rows  [(bucket 时间, 等级, 计数), ...]，等级可为空
   * @param hours 窗口小时数（1–168，超界收敛）
   * @param now   当前时刻（用于对齐整点窗口）
   * @param zone  分桶时区
   */
  public static WarningHourlyStats assemble(List<Object[]> rows,
                                            int hours,
                                            Instant now,
                                            ZoneId zone) {
    int window = Math.min(MAX_HOURS, Math.max(1, hours));
    ZonedDateTime end = now.atZone(zone).truncatedTo(ChronoUnit.HOURS);
    ZonedDateTime start = end.minusHours(window - 1L);

    // bucket → (level → count)
    Map<LocalDateTime, Map<String, Long>> byHour = new LinkedHashMap<>();
    if (rows != null) {
      for (Object[] row : rows) {
        if (row == null || row.length < 3 || row[0] == null) continue;
        Instant bucket = toInstant(row[0], zone);
        if (bucket == null) continue;
        LocalDateTime hour = LocalDateTime.ofInstant(bucket, zone).truncatedTo(ChronoUnit.HOURS);
        String level = row[1] == null ? "未分级" : String.valueOf(row[1]);
        long count = toLong(row[2]);
        byHour.computeIfAbsent(hour, k -> new LinkedHashMap<>())
            .merge(level, count, Long::sum);
      }
    }

    List<WarningHourlyBucket> buckets = new ArrayList<>(window);
    long total = 0;
    long peak = 0;
    for (ZonedDateTime slot = start; !slot.isAfter(end); slot = slot.plusHours(1)) {
      Map<String, Long> levels = byHour.getOrDefault(slot.toLocalDateTime(), Map.of());
      long count = 0;
      for (long v : levels.values()) count += v;
      total += count;
      peak = Math.max(peak, count);
      String label = String.format("%02d:00", slot.getHour());
      buckets.add(new WarningHourlyBucket(
          label,
          slot.toInstant().toString(),
          slot.getHour(),
          count,
          new LinkedHashMap<>(levels)));
    }
    return new WarningHourlyStats(window, total, peak, buckets);
  }

  private static Instant toInstant(Object value, ZoneId zone) {
    if (value instanceof Instant i) return i;
    if (value instanceof java.sql.Timestamp ts) return ts.toInstant();
    if (value instanceof java.util.Date d) return d.toInstant();
    if (value instanceof OffsetDateTime odt) return odt.toInstant();
    if (value instanceof LocalDateTime ldt) return ldt.atZone(zone).toInstant();
    return null;
  }

  private static long toLong(Object value) {
    if (value instanceof Number n) return n.longValue();
    try {
      return Long.parseLong(String.valueOf(value));
    } catch (NumberFormatException e) {
      return 0L;
    }
  }
}
