package cn.disasterguard.task.repository;

import cn.disasterguard.task.entity.InspectionTask;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;

public interface InspectionTaskRepository extends JpaRepository<InspectionTask, Long>, JpaSpecificationExecutor<InspectionTask> {
  boolean existsByTaskCode(String taskCode);
  InspectionTask findByTaskCode(String taskCode);

  /** 按状态计数，避免 findAll + stream count。 */
  long countByStatus(String status);

  /**
   * 全表按状态分组计数，给指标带用（非分页口径）。
   *
   * <p>为什么不用 {@link #countByStatus} 逐状态查：状态取值在中文/英文之间漂移过
   * （"已完成" vs "DONE"），逐状态枚举必然漏；分组一次拿全，分类规则放在服务层，
   * 规则变了只改一处。
   */
  @Query("SELECT t.status, COUNT(t) FROM InspectionTask t GROUP BY t.status")
  List<Object[]> countGroupByStatus();

  /** 按月统计已完成巡检任务数：返回 [yyyy-mm, count]。 */
  @Query(value = "SELECT TO_CHAR(start_time, 'YYYY-MM') AS ym, COUNT(*) AS cnt "
      + "FROM inspection_task WHERE status = '已完成' AND start_time IS NOT NULL GROUP BY 1 ORDER BY 1", nativeQuery = true)
  List<Object[]> countDoneByMonth();
}
