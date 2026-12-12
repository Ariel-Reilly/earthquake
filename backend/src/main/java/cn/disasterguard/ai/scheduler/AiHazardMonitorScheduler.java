package cn.disasterguard.ai.scheduler;

import cn.disasterguard.ai.AiServiceClient;
import cn.disasterguard.device.entity.DeviceMetric;
import cn.disasterguard.device.repository.DeviceMetricRepository;
import cn.disasterguard.hazard.entity.HazardPoint;
import cn.disasterguard.hazard.repository.HazardPointRepository;
import cn.disasterguard.hazard.dto.HazardDto;
import cn.disasterguard.hazard.service.HazardService;
import cn.disasterguard.realtime.RealtimeBroadcastService;
import cn.disasterguard.region.entity.Region;
import cn.disasterguard.region.repository.RegionRepository;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * AI 实时灾害监测调度器（v1.7.0 全国版）。
 *
 * <p>每 N 秒（默认 90s）跑一次：
 * <ol>
 *   <li>从 region 表动态加载"可监控"区域（town/village 级别且 geo_type 非 PLAIN）；</li>
 *   <li>按 geo_type 决定网格步长：MOUNTAIN=0.01° / HILL=0.02° / COASTAL=0.015° / 默认=0.02°；</li>
 *   <li>对每个 region 中心生成 3×3 网格点（中心 + 八方位），批量发给 Python AI 服务；</li>
 *   <li>Python 端返回 risk_level ≥ HIGH 的高风险点，Java 端调 HazardService.createFromAiDetection 落库；</li>
 *   <li>新创建的灾害通过 WebSocket 推送给前端。</li>
 * </ol>
 *
 * <p>可配置项（application.yml / 环境变量）：
 * <ul>
 *   <li>{@code disasterguard.ai.hazard-monitor-enabled} — 是否启用（默认 true）</li>
 *   <li>{@code disasterguard.ai.hazard-monitor-interval-ms} — 调度间隔（默认 90000ms）</li>
 *   <li>{@code disasterguard.ai.hazard-monitor-initial-delay-ms} — 启动后首次执行延迟（默认 8000ms）</li>
 *   <li>{@code disasterguard.ai.hazard-monitor-max-regions-per-tick} — 每次最多扫描 region 数（默认 200，防超载）</li>
 *   <li>{@code disasterguard.ai.hazard-monitor-include-plain} — 是否包含 PLAIN 区域（默认 false）</li>
 *   <li>{@code disasterguard.ai.hazard-monitor-min-level} — 最小行政级别过滤（默认 town）</li>
 *   <li>{@code disasterguard.ai.hazard-monitor-min-risk-level} — AI 检测阈值（默认 HIGH）</li>
 * </ul>
 */
@Component
public class AiHazardMonitorScheduler {

  private static final Logger log = LoggerFactory.getLogger(AiHazardMonitorScheduler.class);

  /** geo_type → 网格步长（度）。值越小扫描越密但计算量越大。 */
  private static final Map<String, Double> GRID_STEP_BY_GEOTYPE = Map.of(
      "MOUNTAIN", 0.01,   // ~1.1 km
      "HILL",     0.02,   // ~2.2 km
      "COASTAL",  0.015   // ~1.6 km
  );
  private static final double DEFAULT_GRID_STEP = 0.02;

  private final AiServiceClient aiClient;
  private final HazardService hazardService;
  private final RealtimeBroadcastService broadcaster;
  private final RegionRepository regionRepository;
  private final HazardPointRepository hazardRepository;
  private final DeviceMetricRepository metricRepository;

  private final boolean enabled;
  private final int maxRegionsPerTick;
  private final boolean includePlain;
  private final boolean includeDataBacked;
  private final String minLevel;
  private final String minRiskLevel;
  private final int freshMinutes;
  private final double waterLevelWarningM;
  private final boolean requireMeasured;

  public AiHazardMonitorScheduler(
      AiServiceClient aiClient,
      HazardService hazardService,
      RealtimeBroadcastService broadcaster,
      RegionRepository regionRepository,
      HazardPointRepository hazardRepository,
      DeviceMetricRepository metricRepository,
      @Value("${disasterguard.ai.hazard-monitor-enabled:true}") boolean enabled,
      @Value("${disasterguard.ai.hazard-monitor-max-regions-per-tick:200}") int maxRegionsPerTick,
      @Value("${disasterguard.ai.hazard-monitor-include-plain:false}") boolean includePlain,
      @Value("${disasterguard.ai.hazard-monitor-include-data-backed:true}") boolean includeDataBacked,
      @Value("${disasterguard.ai.hazard-monitor-min-level:town}") String minLevel,
      @Value("${disasterguard.ai.hazard-monitor-min-risk-level:HIGH}") String minRiskLevel,
      @Value("${disasterguard.ai.hazard-monitor-fresh-minutes:30}") int freshMinutes,
      @Value("${disasterguard.ai.water-level-warning-m:175.0}") double waterLevelWarningM,
      @Value("${disasterguard.ai.hazard-monitor-require-measured:true}") boolean requireMeasured
  ) {
    this.aiClient = aiClient;
    this.hazardService = hazardService;
    this.broadcaster = broadcaster;
    this.regionRepository = regionRepository;
    this.hazardRepository = hazardRepository;
    this.metricRepository = metricRepository;
    this.enabled = enabled;
    this.maxRegionsPerTick = maxRegionsPerTick;
    this.includePlain = includePlain;
    this.includeDataBacked = includeDataBacked;
    this.minLevel = minLevel;
    this.minRiskLevel = minRiskLevel;
    this.freshMinutes = Math.max(1, freshMinutes);
    this.waterLevelWarningM = waterLevelWarningM > 0 ? waterLevelWarningM : 175.0;
    this.requireMeasured = requireMeasured;
  }

  /** 主调度：每 N 秒跑一次，覆盖 region 监控点 + AI 评估 + 落库 + WS 推送。 */
  @Scheduled(fixedDelayString = "${disasterguard.ai.hazard-monitor-interval-ms:90000}",
             initialDelayString = "${disasterguard.ai.hazard-monitor-initial-delay-ms:8000}")
  public void monitor() {
    if (!enabled) {
      log.debug("AI 灾害监测调度已禁用（hazard-monitor-enabled=false）");
      return;
    }
    if (!aiClient.isEnabled()) {
      log.debug("AI 服务不可用，跳过灾害监测调度");
      return;
    }
    try {
      tick();
    } catch (Exception ex) {
      log.warn("AI 灾害监测 tick 异常: {}", ex.getMessage());
    }
  }

  /**
   * 实际跑一次（暴露为 public，方便 AiStartupWarmup 在启动时调用一次"冷启动出首批点"）。
   *
   * @return 本次执行结果统计 Map
   */
  public Map<String, Object> tick() {
    long t0 = System.currentTimeMillis();

    // Step 1: 先取"有实测支撑"的区域快照，再决定本轮扫哪些区域。
    // 此前这里只用季节模拟天气，AI 实际是在"没有数据"的状态下空转（冬季雨量恒 0 → 永远 0 结果）。
    List<HazardPoint> hazards = hazardRepository.findAll();
    Map<String, Map<String, Double>> snapshots = buildRegionSnapshots(hazards);
    Map<String, Double> globalSnapshot = mergeSnapshots(snapshots.values());

    List<Region> regions = loadMonitorableRegions(snapshots.keySet());
    if (regions.isEmpty()) {
      log.info("AI 灾害监测 tick：无有效监控区域（region 表为空或无符合条件记录）");
      return Map.of("ok", 0, "regions", 0, "reason", "no_regions");
    }

    // Step 2: 构造监控网格点（按 geo_type 决定步长，带上区域实测快照）
    Map<String, Object> weather = resolveWeather(globalSnapshot);
    List<Map<String, Object>> points = buildGridPoints(regions, snapshots, weather);
    if (points.isEmpty()) {
      return Map.of("ok", 0, "regions", regions.size(), "reason", "no_points");
    }

    // Step 4: 调用 AI 批量检测
    Map<String, Object> aiResp;
    try {
      aiResp = aiClient.detectHazardsBatch(points, minRiskLevel);
    } catch (Exception ex) {
      log.warn("AI 批量灾害检测调用失败: {}", ex.getMessage());
      return Map.of("ok", 0, "regions", regions.size(), "points", points.size(), "reason", ex.getMessage());
    }

    if (aiResp == null) {
      return Map.of("ok", 0, "regions", regions.size(), "points", points.size(), "reason", "ai_null");
    }

    @SuppressWarnings("unchecked")
    List<Map<String, Object>> detections = (List<Map<String, Object>>) aiResp.getOrDefault("detections", List.of());

    int created = 0;
    int deduped = 0;
    int skippedUnmeasured = 0;
    List<HazardDto> broadcastQueue = new ArrayList<>();

    for (Map<String, Object> det : detections) {
      try {
        String regionCode = str(det.get("region_code"));
        // 无实测的区域不出预警：季节模拟天气只能用于"扫一遍看看"，不能拿来上报灾害。
        // 否则寒潮期的合成降雨会把 MOUNTAIN/HILL 区凭空算成"高风险塌陷"，属于无数据支撑的假阳性。
        if (requireMeasured && !snapshots.containsKey(regionCode)) {
          skippedUnmeasured++;
          continue;
        }
        String disasterType = str(det.get("hazard_type"));
        Double lon = num(det.get("lon"));
        Double lat = num(det.get("lat"));
        String riskLevel = translateAiRiskLevel(str(det.get("risk_level")));
        Double confidence = num(det.get("confidence"));
        if (confidence == null) confidence = num(det.get("detection_confidence"));

        HazardDto hazard = hazardService.createFromAiDetection(
            regionCode, disasterType, lon, lat, riskLevel, confidence
        );
        if (hazard == null) {
          deduped++;
          continue;
        }
        created++;
        broadcastQueue.add(hazard);
      } catch (Exception ex) {
        log.warn("AI 监测点入库失败 region={} type={}: {}",
            det.get("region_code"), det.get("hazard_type"), ex.getMessage());
      }
    }

    // Step 5: WebSocket 推送新建的灾害
    for (HazardDto h : broadcastQueue) {
      try {
        broadcaster.broadcastHazard(h);
      } catch (Exception ex) {
        log.warn("WebSocket 广播 AI 灾害失败 hazardCode={}: {}", h.hazardCode(), ex.getMessage());
      }
    }

    long elapsed = System.currentTimeMillis() - t0;
    log.info("AI 灾害监测 tick 完成: 监控 {} 个区域（其中 {} 个有实测）/ {} 网格点 / 天气源={} / "
            + "发现 {} 高风险 / 入库 {} / 去重 {} / 无实测跳过 {} / 耗时 {}ms",
        regions.size(), snapshots.size(), points.size(), weather.get("_source"),
        detections.size(), created, deduped, skippedUnmeasured, elapsed);

    Map<String, Object> result = new HashMap<>();
    result.put("ok", created);
    result.put("deduped", deduped);
    result.put("skipped_unmeasured", skippedUnmeasured);
    result.put("monitored_regions", regions.size());
    result.put("data_backed_regions", snapshots.size());
    result.put("weather_source", weather.get("_source"));
    result.put("grid_points", points.size());
    result.put("ai_detections", detections.size());
    result.put("elapsed_ms", elapsed);
    return result;
  }

  // ======================================================================== //
  // 私有辅助方法
  // ======================================================================== //

  /**
   * 从 region 表动态加载"可监控"区域。
   *
   * <p>过滤逻辑：
   * <ul>
   *   <li>行政级别 ≥ minLevel（默认 town，即 town/village）</li>
   *   <li>geo_type 非 PLAIN（除非 includePlain=true）</li>
   *   <li>最多取 maxRegionsPerTick 条（避免单次请求点数爆炸）</li>
   * </ul>
   */
  private List<Region> loadMonitorableRegions(Set<String> dataBackedRegions) {
    // 行政级别排序优先级：village > town > district > city > county > province
    List<String> levels;
    switch (minLevel) {
      case "village" -> levels = List.of("village");
      case "town"    -> levels = List.of("town", "village");
      case "district" -> levels = List.of("district", "town", "village");
      case "city"    -> levels = List.of("city", "district", "town", "village");
      default        -> levels = List.of("town", "village");
    }

    List<Region> all = regionRepository.findAll();

    // 常规口径：级别够 + 非平原（沙盘所在的渝中区是 PLAIN，会在这里被排除）
    List<Region> candidates = all.stream()
        .filter(r -> levels.contains(r.getRegionLevel()))
        .filter(r -> includePlain || !"PLAIN".equals(r.getGeoType()))
        .toList();

    // 实测口径：只要该区域有"新鲜的设备实测"，就纳入监测范围——
    // 数据能支撑评估的地方才值得跑 AI，哪怕它是平原城区（内涝/洪涝同样需要监测）。
    Set<String> backed = includeDataBacked ? dataBackedRegions : Set.of();
    List<Region> dataBacked = all.stream()
        .filter(r -> backed.contains(r.getRegionCode()))
        .toList();

    List<Region> merged = new ArrayList<>(candidates);
    Set<String> seen = merged.stream().map(Region::getRegionCode).collect(Collectors.toCollection(HashSet::new));
    for (Region r : dataBacked) {
      if (seen.add(r.getRegionCode())) merged.add(r);
    }
    if (merged.size() > maxRegionsPerTick) merged = merged.subList(0, maxRegionsPerTick);

    log.debug("加载监控区域: level={} includePlain={} includeDataBacked={} → 常规 {} + 实测 {} = {} 个",
        minLevel, includePlain, includeDataBacked, candidates.size(), dataBacked.size(), merged.size());
    return merged;
  }

  /**
   * 按 region 中心坐标生成 3×3 网格点列表。
   *
   * <p>每个 region 生成 9 个点（中心 + 八方位），步长由 geo_type 决定。
   * 输出格式与 Python detect-batch 端点对齐：lon / lat / region_code / weather，
   * 有实测的区域再带上 displacement_rate / crack_width / tilt_angle。
   */
  private List<Map<String, Object>> buildGridPoints(
      List<Region> regions,
      Map<String, Map<String, Double>> snapshots,
      Map<String, Object> globalWeather) {
    List<Map<String, Object>> points = new ArrayList<>();

    for (Region r : regions) {
      double step = GRID_STEP_BY_GEOTYPE.getOrDefault(r.getGeoType(), DEFAULT_GRID_STEP);
      double cx = r.getCenterLon() != null ? r.getCenterLon() : 105.0;
      double cy = r.getCenterLat() != null ? r.getCenterLat() : 35.0;
      String code = r.getRegionCode();
      Map<String, Double> snap = snapshots.get(code);
      Map<String, Object> weather = weatherForRegion(globalWeather, snap);
      weather.remove("_source");   // Python 端 weather 是 Dict[str, float]，字符串标记会被 422 拒收

      for (double dx : List.of(-step, 0.0, step)) {
        for (double dy : List.of(-step, 0.0, step)) {
          Map<String, Object> p = new HashMap<>();
          p.put("lon", round6(cx + dx));
          p.put("lat", round6(cy + dy));
          p.put("region_code", code);
          p.put("region_name", r.getRegionName());
          p.put("geo_type", r.getGeoType());
          p.put("grid_step_deg", step);
          p.put("weather", weather);
          if (snap != null) {
            // 传感器维度（模型 has_device_factors 只认这几项，不带则走纯天气回退）
            if (snap.containsKey("displacement_rate")) p.put("displacement_rate", snap.get("displacement_rate"));
            if (snap.containsKey("crack_width")) p.put("crack_width", snap.get("crack_width"));
            if (snap.containsKey("tilt_angle")) p.put("tilt_angle", snap.get("tilt_angle"));
            if (snap.containsKey("elevation_m")) p.put("elevation_m", snap.get("elevation_m"));
            if (snap.containsKey("slope_deg")) p.put("slope_deg", snap.get("slope_deg"));
          }
          points.add(p);
        }
      }
    }
    return points;
  }

  /**
   * 按区域聚合"新鲜的设备实测"。
   *
   * <p>同一区域内可能有多台设备/多个隐患点，取最不利值（max）作为区域快照——
   * 宁可高估风险让人去核，也不要因为取平均而漏报。
   *
   * <p>仅采用 freshMinutes 内的数据；过期数据（比如几天前的模拟值）一律不参与，
   * 避免 AI 拿着"历史残留"当成"当前实况"。
   *
   * @return regionCode → 规范化的实测字段（rainfall_24h / soil_moisture /
   *         water_level / displacement_rate / crack_width / tilt_angle / temperature / humidity）
   */
  private Map<String, Map<String, Double>> buildRegionSnapshots(List<HazardPoint> hazards) {
    Map<String, Map<String, Double>> out = new LinkedHashMap<>();
    if (hazards == null || hazards.isEmpty()) return out;

    OffsetDateTime cutoff = OffsetDateTime.now().minusMinutes(freshMinutes);
    for (HazardPoint h : hazards) {
      if (h == null || h.getHazardCode() == null || h.getRegionCode() == null) continue;
      List<DeviceMetric> latest = metricRepository.findLatestByHazardCode(h.getHazardCode());
      if (latest == null || latest.isEmpty()) continue;

      Map<String, Double> one = new HashMap<>();
      for (DeviceMetric m : latest) {
        if (m == null || m.getMetricCode() == null || m.getValue() == null) continue;
        if (m.getRecordedAt() == null || m.getRecordedAt().isBefore(cutoff)) continue;
        String key = canonicalMetric(m.getMetricCode());
        if (key == null) continue;
        double v = m.getValue();
        if ("rain_1h".equals(m.getMetricCode())) v = v * 24;  // 1h 雨量折算 24h
        v = normalizeMetricValue(key, v);
        one.merge(key, v, Math::max);
      }
      if (one.isEmpty()) continue;

      Map<String, Double> region = out.computeIfAbsent(h.getRegionCode(), k -> new HashMap<>());
      one.forEach((k, v) -> region.merge(k, v, Math::max));
    }

    if (!out.isEmpty()) {
      log.info("实测快照: {} 个区域有 {} 分钟内的真实设备数据 ({})",
          out.size(), freshMinutes, out.keySet());
    }
    return out;
  }

  /** 设备指标 → 模型可消费的规范字段；不认识的指标直接丢弃（不塞噪声进模型）。 */
  private static String canonicalMetric(String metricCode) {
    return switch (metricCode) {
      case "rainfall_24h" -> "rainfall_24h";
      case "rain_1h" -> "rainfall_24h";          // 1h 雨量按 ×24 折算成 24h
      case "soil_moisture" -> "soil_moisture";
      case "water_level" -> "water_level";
      case "displacement_rate" -> "displacement_rate";
      case "crack_width" -> "crack_width";
      case "tilt_angle" -> "tilt_angle";
      // 地形地质同样有真实来源（GNSS 上报的海拔/坡角），带上才能激活 terrain 维度
      case "elevation_m" -> "elevation_m";
      case "slope" -> "slope_deg";
      case "temperature" -> "temperature";
      case "humidity" -> "humidity";
      default -> null;
    };
  }

  /** 单位归一：土壤含水率 45/92（百分数）→ 0.45/0.92；雨量 1h → 24h。 */
  private static double normalizeMetricValue(String canonicalKey, double v) {
    if ("soil_moisture".equals(canonicalKey) && v > 1.0) return v / 100.0;
    if ("rainfall_24h".equals(canonicalKey)) return v;
    return v;
  }

  private static Map<String, Double> mergeSnapshots(java.util.Collection<Map<String, Double>> all) {
    Map<String, Double> merged = new HashMap<>();
    for (Map<String, Double> s : all) {
      s.forEach((k, v) -> merged.merge(k, v, Math::max));
    }
    return merged;
  }

  /**
   * 区域天气：实测优先（该区域有就用该区域，否则沿用全局）。
   *
   * <p>注意：返回值会原样进入 {@code weather} 字典，而 Python 端把它声明成
   * {@code Dict[str, float]}，所以这里绝不能塞字符串字段（如数据来源标记），
   * 否则 Pydantic 直接 422。来源标记只在 tick 内部用于日志与返回值。
   */
  private Map<String, Object> weatherForRegion(Map<String, Object> globalWeather, Map<String, Double> snap) {
    Map<String, Object> w = new HashMap<>(globalWeather);
    if (snap == null) return w;
    for (String k : List.of("rainfall_24h", "soil_moisture", "water_level", "temperature", "humidity")) {
      if (snap.containsKey(k)) w.put(k, snap.get(k));
    }
    return w;
  }

  /**
   * 当前天气快照：**实测优先**。
   *
   * <p>早先版本纯用季节模拟（sin 曲线 + 随机扰动），冬季雨量恒 0，
   * 导致 AI 拿着"没下雨的假天气"永远算不出风险——这是"AI 能力没有数据支撑"的直接原因之一。
   *
   * <p>现在：有 freshMinutes 内的真实雨量/土壤含水率就用真实值（标注 _source=measured）；
   * 一个实测都没有才回退季节模拟，并在 _source 里如实标成 synthetic，
   * 前端和日志都能看出这次评估到底有没有数据托底。
   */
  private Map<String, Object> resolveWeather(Map<String, Double> globalSnapshot) {
    Map<String, Object> w = new HashMap<>();
    // 水位量纲是绝对高程（如 176.2m），必须带上警戒水位做分母，模型才能算出真实超警比例
    w.put("water_level_warning", waterLevelWarningM);
    boolean hasMeasured = globalSnapshot.containsKey("rainfall_24h")
        || globalSnapshot.containsKey("soil_moisture")
        || globalSnapshot.containsKey("water_level");

    if (hasMeasured) {
      double rain24 = globalSnapshot.getOrDefault("rainfall_24h", 0.0);
      w.put("rainfall_24h", rain24);
      w.put("rainfall_7d", rain24 * 3.5);   // 无 7d 实测时按 24h 量级外推，仅作量级参考
      w.put("temperature", globalSnapshot.getOrDefault("temperature", 22.0));
      w.put("humidity", globalSnapshot.getOrDefault("humidity", 0.65));
      if (globalSnapshot.containsKey("soil_moisture")) w.put("soil_moisture", globalSnapshot.get("soil_moisture"));
      if (globalSnapshot.containsKey("water_level")) w.put("water_level", globalSnapshot.get("water_level"));
      w.put("_source", "measured");
      return w;
    }

    long dayOfYear = OffsetDateTime.now().getDayOfYear();
    // 春夏季（4-9 月）多雨，冬季干燥
    double seasonal = Math.sin((dayOfYear - 80) / 365.0 * 2 * Math.PI);
    double rain24h = seasonal > 0 ? 25.0 + seasonal * 80 : seasonal * 15;
    double rain7d = seasonal > 0 ? 80.0 + seasonal * 220 : seasonal * 50;
    w.put("rainfall_24h", Math.max(0.0, rain24h));
    w.put("rainfall_7d", Math.max(0.0, rain7d));
    w.put("temperature", 22.0 + seasonal * 8);
    w.put("humidity", 0.65 + seasonal * 0.15);
    w.put("_source", "synthetic");
    return w;
  }

  /** 把 AI 端 LOW/MEDIUM/HIGH/CRITICAL 翻译成业务显示的"高风险 / 关注 / 正常"。 */
  private static String translateAiRiskLevel(String aiLevel) {
    if (aiLevel == null) return "关注";
    return switch (aiLevel.toUpperCase()) {
      case "CRITICAL", "HIGH" -> "高风险";
      case "MEDIUM" -> "关注";
      case "LOW" -> "正常";
      default -> aiLevel;
    };
  }

  private static String str(Object v) {
    return v == null ? null : String.valueOf(v);
  }

  private static Double num(Object v) {
    if (v == null) return null;
    if (v instanceof Number n) return n.doubleValue();
    try {
      return Double.parseDouble(String.valueOf(v));
    } catch (Exception ignore) {
      return null;
    }
  }

  private static double round6(double v) {
    return Math.round(v * 1_000_000.0) / 1_000_000.0;
  }
}
