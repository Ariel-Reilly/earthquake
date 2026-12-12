package cn.disasterguard.warning.service;

import static org.assertj.core.api.Assertions.assertThat;

import cn.disasterguard.warning.dto.WarningHourlyStats;
import cn.disasterguard.warning.dto.WarningHourlyStats.WarningHourlyBucket;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 锁定「预警趋势不截断」这条硬约束。
 *
 * <p>回归场景：前端原先取 size=200 再自行按小时分桶，窗口内有 500 条预警时
 * 只统计到 200 条，图上的柱高总和与指标带的「共 N 起」对不上。改成后端
 * GROUP BY 出全量桶后，这里用 500 条钉住：各桶 count 之和必须 = total = 500。
 */
@DisplayName("WarningHourlyStatsAssembler — 24h 全量不截断")
class WarningHourlyStatsAssemblerTest {

  private static final java.time.ZoneId ZONE = ZoneOffset.ofHours(8);
  private static final Instant NOW = OffsetDateTime.parse("2026-12-12T10:00:00+08:00").toInstant();
  private static final List<String> LEVELS = List.of("红色预警", "橙色预警", "黄色预警", "蓝色预警");

  @Test
  @DisplayName("24h 内 500 条预警：趋势桶总和 == 接口 total == 500")
  void fiveHundredRowsNoTruncation() {
    // 500 条铺在 24 个整点 × 4 个等级上：前 20 小时每小时 20 条，最后 4 小时每小时 25 条
    List<Object[]> rows = new ArrayList<>();
    for (int h = 0; h < 24; h++) {
      Instant bucket = NOW.minusSeconds((23L - h) * 3600);
      int perHour = h < 20 ? 20 : 25;
      for (int level = 0; level < 4; level++) {
        rows.add(new Object[] {bucket, LEVELS.get(level), (long) (perHour / 4)});
      }
      // 用最后一个等级补齐该小时余数，保证每桶恰好 perHour 条（合计 500）
      long assigned = (long) (perHour / 4) * 4;
      rows.add(new Object[] {bucket, LEVELS.get(0), (long) perHour - assigned});
    }
    long rawSum = rows.stream().mapToLong(r -> ((Number) r[2]).longValue()).sum();
    assertThat(rawSum).isEqualTo(500);

    WarningHourlyStats stats = WarningHourlyStatsAssembler.assemble(rows, 24, NOW, ZONE);

    assertThat(stats.hours()).isEqualTo(24);
    assertThat(stats.buckets()).hasSize(24);
    assertThat(stats.total()).isEqualTo(500);
    long bucketSum = stats.buckets().stream().mapToLong(WarningHourlyBucket::count).sum();
    assertThat(bucketSum).isEqualTo(stats.total());
    assertThat(bucketSum).isEqualTo(500);
    // 峰值 = 最后 4 小时的 25 条
    assertThat(stats.peak()).isEqualTo(25);
  }

  @Test
  @DisplayName("空窗口补 24 个 0 桶：total=0、peak=0，不返回空数组让折线断掉")
  void emptyWindowFillsZeroBuckets() {
    WarningHourlyStats stats = WarningHourlyStatsAssembler.assemble(List.of(), 24, NOW, ZONE);
    assertThat(stats.buckets()).hasSize(24);
    assertThat(stats.buckets()).allSatisfy(b -> assertThat(b.count()).isZero());
    assertThat(stats.total()).isZero();
    assertThat(stats.peak()).isZero();
  }

  @Test
  @DisplayName("窗口参数收敛：7d=168 桶，非法 hours 收敛到 [1,168]")
  void windowClamp() {
    assertThat(WarningHourlyStatsAssembler.assemble(List.of(), 168, NOW, ZONE).buckets()).hasSize(168);
    assertThat(WarningHourlyStatsAssembler.assemble(List.of(), 9999, NOW, ZONE).hours()).isEqualTo(168);
    assertThat(WarningHourlyStatsAssembler.assemble(List.of(), 0, NOW, ZONE).hours()).isEqualTo(1);
  }
}
