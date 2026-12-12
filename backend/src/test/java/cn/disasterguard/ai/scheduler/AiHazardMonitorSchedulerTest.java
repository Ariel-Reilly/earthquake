package cn.disasterguard.ai.scheduler;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import cn.disasterguard.ai.AiServiceClient;
import cn.disasterguard.device.entity.DeviceMetric;
import cn.disasterguard.device.repository.DeviceMetricRepository;
import cn.disasterguard.hazard.entity.HazardPoint;
import cn.disasterguard.hazard.repository.HazardPointRepository;
import cn.disasterguard.hazard.service.HazardService;
import cn.disasterguard.realtime.RealtimeBroadcastService;
import cn.disasterguard.region.entity.Region;
import cn.disasterguard.region.repository.RegionRepository;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * AI 监测调度的"数据支撑"口径。
 *
 * <p>此前调度器只喂季节模拟天气（冬季 rain24h 恒 0），且只看 town/village + 非 PLAIN 区域，
 * 结果 AI 永远算不出风险、{@code hazard_point.source='AI_MONITOR'} 长期 0 行。
 *
 * <p>这里钉死三件事：
 * <ol>
 *   <li>有实测的区域（哪怕是 PLAIN 的渝中区）必须进入监测范围；</li>
 *   <li>实测值必须真的进了请求体：rain/soil/displacement 都要带，且 soil 45/92 归一成 0.45/0.92；</li>
 *   <li>过期数据（超出 fresh-minutes）不得冒充实况，此时如实回退 synthetic。</li>
 * </ol>
 */
class AiHazardMonitorSchedulerTest {

  private static final String REGION = "500103";

  private static Region region(String code, String level, String geoType) {
    Region r = new Region();
    r.setRegionCode(code);
    r.setRegionName("测试区" + code);
    r.setRegionLevel(level);
    r.setGeoType(geoType);
    r.setCenterLon(106.55);
    r.setCenterLat(29.56);
    return r;
  }

  private static HazardPoint hazard(String code, String regionCode) {
    HazardPoint h = new HazardPoint();
    h.setHazardCode(code);
    h.setRegionCode(regionCode);
    return h;
  }

  private static DeviceMetric metric(String code, double value, OffsetDateTime at) {
    DeviceMetric m = new DeviceMetric();
    m.setHazardCode("HZ-SBOX-01");
    m.setMetricCode(code);
    m.setValue(value);
    m.setRecordedAt(at);
    return m;
  }

  private static AiHazardMonitorScheduler scheduler(
      RegionRepository regionRepo,
      HazardPointRepository hazardRepo,
      DeviceMetricRepository metricRepo,
      AiServiceClient aiClient,
      boolean includePlain) {
    HazardService hazardService = mock(HazardService.class);
    return new AiHazardMonitorScheduler(
        aiClient, hazardService, mock(RealtimeBroadcastService.class),
        regionRepo, hazardRepo, metricRepo,
        true, 200, includePlain, true, "town", "HIGH", 30, 175.0, true);
  }

  @Test
  @DisplayName("PLAIN 区域有新鲜实测 → 纳入监测，且实测值进了请求体（土壤归一 0.92）")
  void dataBackedPlainRegionIsMonitoredWithMeasuredValues() {
    RegionRepository regionRepo = mock(RegionRepository.class);
    HazardPointRepository hazardRepo = mock(HazardPointRepository.class);
    DeviceMetricRepository metricRepo = mock(DeviceMetricRepository.class);
    AiServiceClient aiClient = mock(AiServiceClient.class);

    when(regionRepo.findAll()).thenReturn(List.of(region(REGION, "district", "PLAIN")));
    when(hazardRepo.findAll()).thenReturn(List.of(hazard("HZ-SBOX-01", REGION)));
    when(metricRepo.findLatestByHazardCode("HZ-SBOX-01")).thenReturn(List.of(
        metric("rainfall_24h", 124.0, OffsetDateTime.now().minusMinutes(2)),
        metric("soil_moisture", 92.0, OffsetDateTime.now().minusMinutes(2)),
        metric("displacement_rate", 12.0, OffsetDateTime.now().minusMinutes(3)),
        metric("crack_width", 4.0, OffsetDateTime.now().minusMinutes(3)),
        metric("water_level", 176.2, OffsetDateTime.now().minusMinutes(1))
    ));
    when(aiClient.detectHazardsBatch(anyList(), anyString())).thenReturn(Map.of("detections", List.of()));

    Map<String, Object> result = scheduler(regionRepo, hazardRepo, metricRepo, aiClient, false).tick();

    assertThat(result.get("monitored_regions")).isEqualTo(1);
    assertThat(result.get("data_backed_regions")).isEqualTo(1);
    assertThat(result.get("weather_source")).isEqualTo("measured");

    @SuppressWarnings("unchecked")
    ArgumentCaptor<List<Map<String, Object>>> captor = ArgumentCaptor.forClass(List.class);
    org.mockito.Mockito.verify(aiClient).detectHazardsBatch(captor.capture(), anyString());

    List<Map<String, Object>> points = captor.getValue();
    assertThat(points).hasSize(9);
    @SuppressWarnings("unchecked")
    Map<String, Object> weather = (Map<String, Object>) points.get(0).get("weather");
    assertThat(weather.get("rainfall_24h")).isEqualTo(124.0);
    assertThat(weather.get("soil_moisture")).isEqualTo(0.92);
    assertThat(weather.get("water_level")).isEqualTo(176.2);
    assertThat(weather.get("water_level_warning")).isEqualTo(175.0);
    // 回归护栏：Python 端 weather 声明为 Dict[str, float]，混入字符串会直接 422
    assertThat(weather.values()).allMatch(v -> v instanceof Number);
    assertThat(points.get(0).get("displacement_rate")).isEqualTo(12.0);
    assertThat(points.get(0).get("crack_width")).isEqualTo(4.0);
  }

  @Test
  @DisplayName("只有过期实测 → 不冒充实况，天气源如实标 synthetic")
  void staleMetricsFallBackToSynthetic() {
    RegionRepository regionRepo = mock(RegionRepository.class);
    HazardPointRepository hazardRepo = mock(HazardPointRepository.class);
    DeviceMetricRepository metricRepo = mock(DeviceMetricRepository.class);
    AiServiceClient aiClient = mock(AiServiceClient.class);

    // includePlain=true，保证区域本身仍会被扫到（级别取 town 以落在默认扫描口径内），
    // 验证的是"天气源"而不是"区域筛选"
    when(regionRepo.findAll()).thenReturn(List.of(region(REGION, "town", "PLAIN")));
    when(hazardRepo.findAll()).thenReturn(List.of(hazard("HZ-SBOX-01", REGION)));
    when(metricRepo.findLatestByHazardCode("HZ-SBOX-01")).thenReturn(List.of(
        metric("rainfall_24h", 124.0, OffsetDateTime.now().minusDays(3))
    ));
    when(aiClient.detectHazardsBatch(anyList(), anyString())).thenReturn(Map.of("detections", List.of()));

    Map<String, Object> result = scheduler(regionRepo, hazardRepo, metricRepo, aiClient, true).tick();

    assertThat(result.get("weather_source")).isEqualTo("synthetic");
    assertThat(result.get("data_backed_regions")).isEqualTo(0);

    @SuppressWarnings("unchecked")
    ArgumentCaptor<List<Map<String, Object>>> captor = ArgumentCaptor.forClass(List.class);
    org.mockito.Mockito.verify(aiClient).detectHazardsBatch(captor.capture(), any());

    @SuppressWarnings("unchecked")
    Map<String, Object> weather = (Map<String, Object>) new ArrayList<>(captor.getValue()).get(0).get("weather");
    // 请求体里不携带来源标记（Python 端 weather 是 Dict[str, float]），但过期雨量绝不能出现在里面
    assertThat(weather).doesNotContainKey("_source");
    assertThat(weather.get("rainfall_24h")).isNotEqualTo(124.0);
  }

  @Test
  @DisplayName("无实测区域即使 AI 报 HIGH 也不落库（不许凭空造灾）")
  void detectionWithoutMeasuredDataIsSkipped() {
    RegionRepository regionRepo = mock(RegionRepository.class);
    HazardPointRepository hazardRepo = mock(HazardPointRepository.class);
    DeviceMetricRepository metricRepo = mock(DeviceMetricRepository.class);
    AiServiceClient aiClient = mock(AiServiceClient.class);
    HazardService hazardService = mock(HazardService.class);

    when(regionRepo.findAll()).thenReturn(List.of(region(REGION, "town", "MOUNTAIN")));
    when(hazardRepo.findAll()).thenReturn(List.of());   // 该区没有任何隐患点/设备 → 无实测
    when(aiClient.detectHazardsBatch(anyList(), anyString())).thenReturn(Map.of("detections", List.of(
        Map.of("region_code", REGION, "hazard_type", "collapse", "lon", 106.55, "lat", 29.56,
            "risk_level", "HIGH", "confidence", 0.76)
    )));

    AiHazardMonitorScheduler scheduler = new AiHazardMonitorScheduler(
        aiClient, hazardService, mock(RealtimeBroadcastService.class),
        regionRepo, hazardRepo, metricRepo,
        true, 200, false, true, "town", "HIGH", 30, 175.0, true);

    Map<String, Object> result = scheduler.tick();

    assertThat(result.get("skipped_unmeasured")).isEqualTo(1);
    assertThat(result.get("ok")).isEqualTo(0);
    org.mockito.Mockito.verify(hazardService, org.mockito.Mockito.never())
        .createFromAiDetection(anyString(), any(), any(), any(), anyString(), any());
  }
}