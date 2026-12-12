package cn.disasterguard.warning.dto;

import java.util.List;
import java.util.Map;

/**
 * 预警按小时聚合统计（近 N 小时窗口，含等级分组）。
 *
 * <p>存在的原因：主角趋势图以前靠前端取固定 size=200 再自行按小时分桶，
 * 一旦窗口内预警超过 200 条就被截断，图上总和远小于库里的真实总数。
 * 这里由后端一次 GROUP BY 出全量桶，前端不再持有窗口数据，从根上消除截断。
 *
 * @param hours   窗口小时数（默认 24）
 * @param total   窗口内预警总数（用于与趋势桶总和做自洽断言）
 * @param peak    单小时峰值
 * @param buckets 按时间升序的整点桶，长度恒等于 hours（缺小时 count=0）
 */
public record WarningHourlyStats(
    int hours,
    long total,
    long peak,
    List<WarningHourlyBucket> buckets) {

  /** 单个整点桶。byLevel 的 key 是「红色预警」这类等级中文名。 */
  public record WarningHourlyBucket(
      String label,
      String at,
      int hour,
      long count,
      Map<String, Long> byLevel) {}
}
