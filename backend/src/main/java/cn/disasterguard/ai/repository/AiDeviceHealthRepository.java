package cn.disasterguard.ai.repository;

import cn.disasterguard.ai.entity.AiDeviceHealth;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AiDeviceHealthRepository extends JpaRepository<AiDeviceHealth, Long> {
  Optional<AiDeviceHealth> findByDeviceCode(String deviceCode);

  /** 按健康分升序（异常在前），给设备列表/排行用。 */
  List<AiDeviceHealth> findAllByOrderByHealthScoreAsc();

  /** 取所有 health_level 在白名单的设备，给概览/统计用。 */
  List<AiDeviceHealth> findByHealthLevelIn(List<String> healthLevels);

  long countByHealthLevel(String healthLevel);

  /**
   * 全表按健康等级分组计数（指标带专用）。
   * 设备页的「AI 严重 / 需关注」两格过去是数当前页的 devices 数组，
   * 分页一变数字就变；这里一次分组拿全量。
   */
  @org.springframework.data.jpa.repository.Query(
      "SELECT h.healthLevel, COUNT(h) FROM AiDeviceHealth h GROUP BY h.healthLevel")
  List<Object[]> countGroupByHealthLevel();
}
