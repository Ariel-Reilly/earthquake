package cn.disasterguard.auth.repository;

import cn.disasterguard.auth.entity.AccountAuditEntry;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

/** 账户审计日志数据访问。主键为应用侧分配的自增 id。 */
@Repository
public interface AccountAuditEntryRepository extends JpaRepository<AccountAuditEntry, Long> {

  @Query("select coalesce(max(e.id), 0) from AccountAuditEntry e")
  long findMaxId();

  /** 某用户的审计日志，按发生时间倒序。 */
  List<AccountAuditEntry> findByUserIdOrderByCreatedAtDesc(Long userId);

  /** 全部用户的审计日志（仅系统管理员视角），排除无归属存量数据。 */
  List<AccountAuditEntry> findByUserIdIsNotNullOrderByCreatedAtDesc();

  long countByUserIdIsNotNull();
}
