package cn.disasterguard.emergency.repository;

import cn.disasterguard.emergency.entity.ResourceAssignment;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** 资源指派记录数据访问。 */
@Repository
public interface ResourceAssignmentRepository extends JpaRepository<ResourceAssignment, Long> {

  /** 某资源当前的未释放指派（正常最多一条）。 */
  Optional<ResourceAssignment> findFirstByResourceIdAndStatusOrderByAssignedAtDesc(
      Long resourceId, String status);

  /** 全部仍在生效的指派，用于列表批量回填当前任务。 */
  List<ResourceAssignment> findByStatus(String status);
}
