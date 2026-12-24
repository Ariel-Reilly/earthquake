package cn.disasterguard.warning.engine;

import cn.disasterguard.device.entity.DeviceMetric;
import cn.disasterguard.device.repository.DeviceMetricRepository;
import cn.disasterguard.device.repository.MonitoringDeviceRepository;
import cn.disasterguard.warning.entity.WarningEvent;
import cn.disasterguard.warning.entity.WarningRule;
import cn.disasterguard.warning.repository.WarningEventRepository;
import cn.disasterguard.warning.repository.WarningRuleRepository;
import cn.disasterguard.warning.WarningStatus;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 预警规则引擎：定时拉取最新设备指标，对启用的规则求值，命中且未重复触发时生成预警事件。
 *
 * <p>预警创建逻辑委托给独立的 {@link WarningCreateService}（保证 @Transactional 通过代理生效）。
 * 生成的预警初始状态为 <b>待确认</b>，由人工复核后手动确认/派发——AI 输出不能直接推送给用户。
 */
@Component
public class RuleEngineScheduler {

  private static final Logger log = LoggerFactory.getLogger(RuleEngineScheduler.class);

  private final WarningRuleRepository ruleRepository;
  private final WarningEventRepository warningRepository;
  private final DeviceMetricRepository metricRepository;
  private final MonitoringDeviceRepository deviceRepository;
  private final WarningCreateService warningCreateService;
  private final boolean enabled;
  /** 指标新鲜度窗口（分钟）：超过该时长未上报的指标不参与研判，<=0 表示不限制。 */
  private final int metricStaleMinutes;

  public RuleEngineScheduler(WarningRuleRepository ruleRepository,
                             WarningEventRepository warningRepository,
                             DeviceMetricRepository metricRepository,
                             MonitoringDeviceRepository deviceRepository,
                             WarningCreateService warningCreateService,
                             @Value("${disasterguard.warning.rule-engine-enabled:true}") boolean enabled,
                             @Value("${disasterguard.warning.metric-stale-minutes:60}") int metricStaleMinutes) {
    this.ruleRepository = ruleRepository;
    this.warningRepository = warningRepository;
    this.metricRepository = metricRepository;
    this.deviceRepository = deviceRepository;
    this.warningCreateService = warningCreateService;
    this.enabled = enabled;
    this.metricStaleMinutes = metricStaleMinutes;
  }

  /**
   * 重入保护（R3 P1-11）：cron 默认每 30 秒触发，而一轮求值涉及规则遍历
   * + 指标查询 + 预警落库，耗时可能超过间隔。修复前没有任何并发保护，
   * 上一轮未结束时下一轮会并发进入，导致重复求值、重复计数与重复写库。
   */
  private final java.util.concurrent.atomic.AtomicBoolean running =
      new java.util.concurrent.atomic.AtomicBoolean(false);

  @Scheduled(cron = "${disasterguard.warning.rule-engine-cron:*/30 * * * * *}")
  public void evaluate() {
    if (!enabled) {
      return;
    }
    if (!running.compareAndSet(false, true)) {
      log.warn("规则引擎上一轮尚未结束，本轮跳过（cron 间隔可能小于单轮耗时）");
      return;
    }
    try {
      doEvaluate();
    } catch (Exception ex) {
      // 调度器顶层兜底：任何未捕获异常都不应终止下一轮调度
      log.error("规则引擎调度异常，本轮跳过: {}", ex.getMessage(), ex);
    } finally {
      running.set(false);
    }
  }

  private void doEvaluate() {
    List<WarningRule> rules = ruleRepository.findByEnabledTrue();
    if (rules.isEmpty()) {
      return;
    }
    // 只评估在线设备：离线设备的陈旧读数不能重建刚关闭的预警（正常断电/未通电需保持绿色基线）
    // 使用轻量投影查询代替 findAll()，避免全量实体加载
    List<Object[]> devicePairs = deviceRepository.findOnlineDeviceCodeHazardCodePairs();
    if (devicePairs.isEmpty()) {
      return;
    }

    // 构建 deviceCode -> hazardCode 映射
    Map<String, String> deviceHazard = new HashMap<>();
    List<String> deviceCodes = new ArrayList<>(devicePairs.size());
    for (Object[] pair : devicePairs) {
      String deviceCode = (String) pair[0];
      String hazardCode = (String) pair[1];
      deviceCodes.add(deviceCode);
      if (hazardCode != null) {
        deviceHazard.put(deviceCode, hazardCode);
      }
    }

    List<DeviceMetric> latest = metricStaleMinutes > 0
        ? metricRepository.findLatestByDeviceCodesSince(deviceCodes, metricStaleMinutes)
        : metricRepository.findLatestByDeviceCodes(deviceCodes);
    // hazard_code -> { metric_code -> value }
    Map<String, Map<String, Double>> hazardMetrics = new HashMap<>();
    for (DeviceMetric m : latest) {
      String hazard = m.getHazardCode() != null ? m.getHazardCode() : deviceHazard.get(m.getDeviceCode());
      if (hazard != null) {
        hazardMetrics.computeIfAbsent(hazard, k -> new HashMap<>()).put(m.getMetricCode(), m.getValue());
      }
    }

    // 预取所有未关闭预警，构建 ruleCode|hazardCode -> 预警主键 映射（O(1) 判断，避免循环内 N×M 次 exists 查询）
    // R10 P1-4：旧版只记 key 集合，命中后直接跳过，既不计次也不刷新时间，
    // 一旦某条预警长期没人处理，该规则对该点就永久哑火。现在改存主键，命中时累加复现次数。
    List<String> ruleCodes = rules.stream().map(WarningRule::getRuleCode).toList();
    List<String> hazardCodes = new ArrayList<>(hazardMetrics.keySet());
    Map<String, Long> openWarningIds = new HashMap<>();
    if (!ruleCodes.isEmpty() && !hazardCodes.isEmpty()) {
      List<WarningEvent> openWarnings = warningRepository.findOpenWarnings(
          ruleCodes, hazardCodes, WarningStatus.TERMINAL);
      for (WarningEvent w : openWarnings) {
        openWarningIds.putIfAbsent(w.getRuleCode() + "|" + w.getHazardCode(), w.getId());
      }
    }

    for (WarningRule rule : rules) {
      for (Map.Entry<String, Map<String, Double>> entry : hazardMetrics.entrySet()) {
        String hazardCode = entry.getKey();
        Map<String, Double> metrics = entry.getValue();
        // v2.0：删除「rule.metric_code 必须命中 metrics 键」的前置门禁。
        // 历史种子规则把 metric_code 写成复合标签（rainfall_24h_slope 等），真实指标表里
        // 根本没有这个码，导致 6 条规则每轮都被 continue 跳过、预警链路形同虚设。
        // 现在是否命中统一交给求值器按表达式里的真实指标名判定（缺指标返回 empty，不会误报）。
        Optional<Double> hit = WarningRuleEvaluator.evaluate(rule.getExpression(), metrics);
        if (hit.isEmpty()) {
          continue;
        }
        String warningKey = rule.getRuleCode() + "|" + hazardCode;
        Long openId = openWarningIds.get(warningKey);
        if (openId != null) {
          // 已有未关闭预警：累计复现次数 + 刷新最近命中时间，不重复建单
          if (openId > 0) {
            try {
              warningRepository.bumpOccurrence(openId, OffsetDateTime.now());
              log.debug("预警仍在持续 rule={} hazard={} warningId={} value={}",
                  rule.getRuleCode(), hazardCode, openId, hit.get());
            } catch (Exception ex) {
              log.debug("累加预警复现次数失败 warningId={}: {}", openId, ex.getMessage());
            }
          }
          continue;
        }
        // 委托给独立 Service，通过代理保证 @Transactional 生效
        try {
          warningCreateService.createWarning(
              rule.getRuleCode(), rule.getRuleName(), hazardCode,
              rule.getWarningLevel(), rule.getMetricCode(), hit.get(), metrics);
          // -1 作占位：本轮已建单，同轮不再重复创建（下一轮会查到真实主键）
          openWarningIds.put(warningKey, -1L);
          log.info("规则命中并生成预警 rule={} hazard={} metric={} value={}",
              rule.getRuleCode(), hazardCode, rule.getMetricCode(), hit.get());
        } catch (Exception ex) {
          // 单条预警创建失败不应中断整个调度周期
          log.warn("规则 [{}] 创建预警失败 hazard={}: {}", rule.getRuleCode(), hazardCode, ex.getMessage());
        }
      }
    }
  }
}
