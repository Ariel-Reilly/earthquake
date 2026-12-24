package cn.disasterguard.device.repository;

import cn.disasterguard.device.entity.MonitoringDevice;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;

public interface MonitoringDeviceRepository extends JpaRepository<MonitoringDevice, Long>, JpaSpecificationExecutor<MonitoringDevice> {
  boolean existsByDeviceCode(String deviceCode);
  MonitoringDevice findByDeviceCode(String deviceCode);
  /** 按灾害点查关联设备列表（用于 AI 融合因子聚合）。 */
  List<MonitoringDevice> findByHazardCode(String hazardCode);
  /**
   * 查找所有当前标记为在线但最后上报时间早于给定阈值或从未上报的设备（支持分页分批）。
   *
   * <p>2026-12-12：**排除 source='demo'**。演示设备的在线状态由 seed 决定，
   * 定时任务不得改写——否则 seed 之后过了 5 分钟，65 台在线会被逐个打回离线，
   * 演示现场看到「在线 0」会误判成功能没接数据。
   */
  @Query("SELECT d FROM MonitoringDevice d WHERE d.onlineStatus = :onlineStatus "
      + "AND (d.source IS NULL OR d.source <> 'demo') "
      + "AND (d.lastReportAt IS NULL OR d.lastReportAt < :cutoff)")
  List<MonitoringDevice> findOfflineCandidates(@org.springframework.data.repository.query.Param("onlineStatus") String onlineStatus,
                                                @org.springframework.data.repository.query.Param("cutoff") OffsetDateTime cutoff,
                                                Pageable pageable);

  /** 演示设备的在线数（seed 基准校验用：口径必须与 seed 一致）。 */
  @Query("SELECT COUNT(d) FROM MonitoringDevice d WHERE d.source = 'demo' AND d.onlineStatus = :onlineStatus")
  long countDemoByOnlineStatus(@org.springframework.data.repository.query.Param("onlineStatus") String onlineStatus);

  /**
   * 轻量查询：只投影在线设备的 deviceCode 和 hazardCode 两列，避免全量实体加载。
   *
   * <p>离线设备保留的历史指标不再参与新一轮规则求值：否则已关闭的旧预警会在
   * metric-stale-minutes（60 分钟）窗口内被陈旧读数反复重建，设备正常断电或未通电时
   * 平台无法保持绿色基线。
   */
  @Query("SELECT d.deviceCode, d.hazardCode FROM MonitoringDevice d WHERE d.onlineStatus = '在线'")
  List<Object[]> findOnlineDeviceCodeHazardCodePairs();

  /** 统计指定在线状态的设备数（避免 findAll + stream count）。 */
  long countByOnlineStatus(String onlineStatus);

  /** 按在线状态查设备（演示在线保鲜用：只刷新已在线设备的上报时间）。 */
  List<MonitoringDevice> findByOnlineStatus(String onlineStatus);
}
