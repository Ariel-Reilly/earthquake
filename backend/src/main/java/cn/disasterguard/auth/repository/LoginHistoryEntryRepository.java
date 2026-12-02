package cn.disasterguard.auth.repository;

import cn.disasterguard.auth.entity.LoginHistoryEntry;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

/** 登录历史数据访问。主键为应用侧分配的自增 id。 */
@Repository
public interface LoginHistoryEntryRepository extends JpaRepository<LoginHistoryEntry, Long> {

  @Query("select coalesce(max(e.id), 0) from LoginHistoryEntry e")
  long findMaxId();

  /** 某用户的登录历史，按发生时间倒序。 */
  List<LoginHistoryEntry> findByUserIdOrderByCreatedAtDesc(Long userId);

  /** 全部用户的登录历史（仅系统管理员视角），排除无归属存量数据。 */
  List<LoginHistoryEntry> findByUserIdIsNotNullOrderByCreatedAtDesc();

  long countByUserIdIsNotNull();
}
