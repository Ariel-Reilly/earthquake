package cn.disasterguard.dashboard.service;

import static org.assertj.core.api.Assertions.assertThat;

import cn.disasterguard.dashboard.dto.DashboardDtos.OnlineTrend;
import cn.disasterguard.dashboard.dto.DashboardDtos.OnlineTrendPoint;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 锁定设备在线率趋势的补洞、取整与类型兼容。
 *
 * <p>这些行为一旦漂移，画面上就是「设备集体掉线又秒恢复」的假尖峰，
 * 或者折线在缺小时处直接连成直线 —— 两者都比缺数据更误导，所以用单测钉住。
 */
@DisplayName("DeviceOnlineTrendAssembler — 整点补洞与取整")
class DeviceOnlineTrendAssemblerTest {

  private static final ZoneId ZONE = ZoneOffset.ofHours(8);
  /** 2026-12-11 18:20 (+08:00) → 窗口末端整点为 18:00 */
  private static final Instant NOW = OffsetDateTime.parse("2026-12-11T18:20:00+08:00").toInstant();

  @Test
  @DisplayName("24 点连续：缺小时沿用上一个已知值，不丢点也不插 0")
  void gapsCarryForward() {
    List<Object[]> buckets = List.<Object[]>of(
        row(OffsetDateTime.parse("2026-12-10T19:00:00+08:00"), 10L),
        row(OffsetDateTime.parse("2026-12-10T22:00:00+08:00"), 12L));

    OnlineTrend trend = DeviceOnlineTrendAssembler.assemble(buckets, 100, 8, 24, NOW, ZONE);

    assertThat(trend.points()).hasSize(24);
    assertThat(trend.source()).isEqualTo(DeviceOnlineTrendAssembler.SOURCE_METRICS);
    assertThat(trend.points().get(0).at()).isEqualTo("2026-12-10T19:00+08:00");
    assertThat(trend.points().get(23).at()).isEqualTo("2026-12-11T18:00+08:00");
    // 19:00–21:00 用 10，22:00 之后一路 12
    assertThat(trend.points().subList(0, 3))
        .allSatisfy(p -> assertThat(p.onlineCount()).isEqualTo(10L));
    assertThat(trend.points().subList(3, 24))
        .allSatisfy(p -> assertThat(p.onlineCount()).isEqualTo(12L));
    assertThat(trend.points().get(0).onlineRate()).isEqualTo(10.0);
    assertThat(trend.points().get(23).onlineRate()).isEqualTo(12.0);
  }

  @Test
  @DisplayName("窗口开头缺失：回填第一个已知值，而不是 0")
  void leadingGapBackfillsFirstKnown() {
    List<Object[]> buckets = List.<Object[]>of(
        row(OffsetDateTime.parse("2026-12-10T23:00:00+08:00"), 7L));

    OnlineTrend trend = DeviceOnlineTrendAssembler.assemble(buckets, 10, 0, 24, NOW, ZONE);

    // 19:00–22:00 都应为 7（不是 0）
    assertThat(trend.points().subList(0, 5))
        .allSatisfy(p -> assertThat(p.onlineCount()).isEqualTo(7L));
    assertThat(trend.points()).allSatisfy(p -> assertThat(p.onlineRate()).isEqualTo(70.0));
  }

  @Test
  @DisplayName("完全没有历史：退化为当前在线数的水平线，并标注 snapshot")
  void emptyBucketsFallBackToSnapshot() {
    OnlineTrend trend = DeviceOnlineTrendAssembler.assemble(List.<Object[]>of(), 16, 12, 24, NOW, ZONE);

    assertThat(trend.points()).hasSize(24);
    assertThat(trend.source()).isEqualTo(DeviceOnlineTrendAssembler.SOURCE_SNAPSHOT);
    assertThat(trend.points()).allSatisfy(p -> {
      assertThat(p.onlineCount()).isEqualTo(12L);
      assertThat(p.totalDevices()).isEqualTo(16L);
      assertThat(p.onlineRate()).isEqualTo(75.0);
    });
  }

  @Test
  @DisplayName("小时标签按窗口递增跨零点回绕")
  void hourLabelsWrapAroundMidnight() {
    OnlineTrend trend = DeviceOnlineTrendAssembler.assemble(List.<Object[]>of(), 1, 1, 24, NOW, ZONE);

    assertThat(trend.points()).extracting(OnlineTrendPoint::hour)
        .containsExactly(19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18);
  }

  @Test
  @DisplayName("分母为 0 时比率为 0，不做臆测")
  void zeroTotalYieldsZeroRate() {
    assertThat(DeviceOnlineTrendAssembler.rate(3, 0)).isEqualTo(0.0);
    assertThat(DeviceOnlineTrendAssembler.rate(0, 8)).isEqualTo(0.0);
  }

  @Test
  @DisplayName("比率保留一位小数并夹在 0–100")
  void rateRoundingAndClamp() {
    assertThat(DeviceOnlineTrendAssembler.rate(1, 3)).isEqualTo(33.3);
    assertThat(DeviceOnlineTrendAssembler.rate(2, 3)).isEqualTo(66.7);
    assertThat(DeviceOnlineTrendAssembler.rate(5, 4)).isEqualTo(100.0);
  }

  @Test
  @DisplayName("窗口小时数收敛到 1–168")
  void windowIsClamped() {
    assertThat(DeviceOnlineTrendAssembler.assemble(List.<Object[]>of(), 1, 1, 0, NOW, ZONE).points()).hasSize(1);
    assertThat(DeviceOnlineTrendAssembler.assemble(List.<Object[]>of(), 1, 1, 500, NOW, ZONE).points()).hasSize(168);
  }

  @Test
  @DisplayName("时间列三种返回类型都兼容（Instant / OffsetDateTime / Timestamp）")
  void bucketTypesAreCompatible() {
    OffsetDateTime odt = OffsetDateTime.parse("2026-12-11T18:00:00+08:00");
    List<Object[]> buckets = new ArrayList<>();
    buckets.add(row(odt.toInstant(), 5L));
    buckets.add(row(odt, 5L));
    buckets.add(row(java.sql.Timestamp.from(odt.toInstant()), 5L));

    OnlineTrend trend = DeviceOnlineTrendAssembler.assemble(buckets, 10, 0, 24, NOW, ZONE);

    assertThat(trend.points().get(23).onlineCount()).isEqualTo(5L);
    assertThat(trend.points().get(23).onlineRate()).isEqualTo(50.0);
  }

  private static Object[] row(Object bucket, long count) {
    return new Object[] {bucket, count};
  }
}
