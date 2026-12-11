package cn.disasterguard.dashboard.dto;

import java.util.List;
import java.util.Map;

public final class DashboardDtos {
  private DashboardDtos() {
  }

  public record OverviewCard(String label, String value, String suffix, String change, String color) {}

  public record LoginProfile(String name, String role, String username) {}

  public record LoginResult(String token, LoginProfile user) {}

  public record RegionRisk(String region, int intensity, String risk) {}

  public record RiskZone(String name, String level, int count, int x, int y, int width, int height, String color) {}

  /**
   * 设备在线率趋势的单个小时点。
   *
   * @param at         整点时间戳（ISO-8601，带时区偏移）
   * @param hour       小时（0–23），前端刻度直接使用
   * @param onlineCount 该小时内有过上报的设备数
   * @param totalDevices 设备总数（分母，保持与概览页口径一致）
   * @param onlineRate  onlineCount / totalDevices × 100，保留一位小数
   */
  public record OnlineTrendPoint(String at, int hour, long onlineCount, long totalDevices, double onlineRate) {}

  /**
   * 设备在线率趋势。
   *
   * @param hours  窗口小时数
   * @param source 数据来源：metrics = 按上报历史聚合；snapshot = 无历史时用当前在线数兜底
   * @param points 按时间升序的整点序列
   */
  public record OnlineTrend(int hours, String source, List<OnlineTrendPoint> points) {}

  public record ChartData(
      List<Integer> riskTrend,
      List<Integer> monthlyInspection,
      List<Map<String, Object>> warningType,
      List<Integer> deviceTrend,
      List<RegionRisk> heatmap,
      List<RiskZone> riskZones
  ) {}
}
