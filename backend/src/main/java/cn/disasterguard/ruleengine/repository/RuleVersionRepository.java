package cn.disasterguard.ruleengine.repository;

import cn.disasterguard.ruleengine.entity.RuleVersion;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface RuleVersionRepository extends JpaRepository<RuleVersion, Long> {

  /** 取某版本的最新一条快照（同一版本可能因补写而有多行）。 */
  Optional<RuleVersion> findFirstByRuleIdAndVersionOrderByIdDesc(Long ruleId, Integer version);

  List<RuleVersion> findByRuleIdOrderByVersionDescIdDesc(Long ruleId);

  boolean existsByRuleIdAndVersion(Long ruleId, Integer version);
}