package cn.disasterguard.dashboard.service;

import cn.disasterguard.dashboard.dto.DashboardDtos.OnlineTrend;
import cn.disasterguard.dashboard.dto.DashboardDtos.OnlineTrendPoint;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 设备在线率趋势装配：把「按小时的有上报设备数」补齐成连续整点序列。
 *
 * <p>为什么不直接返回数据库行：图表要的是 24 个连续整点，缺的小时如果直接丢掉，
 * 折线会把「13 点」和「15 点」连成一条直线，视觉上等于凭空补了 14 点。
 * 这里的补洞策略是「沿用上一个已知值」，窗口开头缺失的部分回填第一个已知值，
 * 全程无历史数据时才退化为当前在线数的水平线，并用 {@code source} 标注出来，
 * 让调用方与截图证据都能区分「真实聚合」和「快照兜底」。
 *
 * <p>纯函数：不依赖 Spring、不碰数据库，便于单测锁定补洞与取整行为。
 */
public final class DeviceOnlineTrendAssembler {

  /** 有历史上报数据，按小时真实聚合。 */
  public static final String SOURCE_METRICS = "metrics";
  /** 窗口内完全没有上报数据，用当前在线数兜底（前端可据此提示）。 */
  public static final String SOURCE_SNAPSHOT = "snapshot";

  private static final int MAX_HOURS = 168;

  private DeviceOnlineTrendAssembler() {
  }

  /**
   * @param buckets       数据库聚合行：[bucket(时间), count(设备数)]
   * @param totalDevices  设备总数（分母）
   * @param currentOnline 当前在线设备数（无历史时的兜底值）
   * @param hours         窗口小时数（1–168，超界自动收敛）
   * @param now           当前时刻
   * @param zone          小时分桶所用时区（与数据库 {@code date_trunc} 的整点对齐）
   */
  public static OnlineTrend assemble(List<Object[]> buckets,
                                     long totalDevices,
                                     long currentOnline,
                                     int hours,
                                     Instant now,
                                     ZoneId zone) {
    int window = Math.min(MAX_HOURS, Math.max(1, hours));
    ZonedDateTime end = now.atZone(zone).truncatedTo(ChronoUnit.HOURS);
    ZonedDateTime start = end.minusHours(window - 1L);

    Map<LocalDateTime, Long> byHour = new HashMap<>();
    if (buckets != null) {
      for (Object[] row : buckets) {
        if (row == null || row.length < 2) {
          continue;
        }
        Instant bucket = toInstant(row[0], zone);
        if (bucket == null) {
          continue;
        }
        byHour.put(LocalDateTime.ofInstant(bucket, zone).truncatedTo(ChronoUnit.HOURS), toLong(row[1]));
      }
    }

    boolean hasHistory = !byHour.isEmpty();
    String source = hasHistory ? SOURCE_METRICS : SOURCE_SNAPSHOT;

    // 窗口开头缺失的小时回填「第一个已知值」，而不是 0：
    // 0 会画出「设备全掉线又瞬间恢复」的假尖峰，比留白更误导。
    long carry = currentOnline;
    if (hasHistory) {
      for (ZonedDateTime slot = start; !slot.isAfter(end); slot = slot.plusHours(1)) {
        Long known = byHour.get(slot.toLocalDateTime());
        if (known != null) {
          carry = known;
          break;
        }
      }
    }

    List<OnlineTrendPoint> points = new ArrayList<>(window);
    for (ZonedDateTime slot = start; !slot.isAfter(end); slot = slot.plusHours(1)) {
      Long known = byHour.get(slot.toLocalDateTime());
      if (known != null) {
        carry = known;
      }
      points.add(new OnlineTrendPoint(
          slot.toOffsetDateTime().toString(),
          slot.getHour(),
          carry,
          totalDevices,
          rate(carry, totalDevices)));
    }
    return new OnlineTrend(window, source, points);
  }

  /** 百分比保留一位小数；分母为 0 时返回 0，不做除零兜底以外的臆测。 */
  static double rate(long online, long total) {
    if (total <= 0) {
      return 0.0;
    }
    double value = Math.round(online * 1000.0 / total) / 10.0;
    return Math.min(100.0, Math.max(0.0, value));
  }

  /** PostgreSQL 对 timestamptz 可能返回 Instant / OffsetDateTime / Timestamp，逐个兼容。 */
  static Instant toInstant(Object value, ZoneId zone) {
    if (value instanceof Instant instant) {
      return instant;
    }
    if (value instanceof OffsetDateTime offsetDateTime) {
      return offsetDateTime.toInstant();
    }
    if (value instanceof java.sql.Timestamp timestamp) {
      return timestamp.toInstant();
    }
    if (value instanceof LocalDateTime localDateTime) {
      return localDateTime.atZone(zone).toInstant();
    }
    if (value instanceof java.util.Date date) {
      return date.toInstant();
    }
    return null;
  }

  static long toLong(Object value) {
    return value instanceof Number number ? number.longValue() : 0L;
  }
}
