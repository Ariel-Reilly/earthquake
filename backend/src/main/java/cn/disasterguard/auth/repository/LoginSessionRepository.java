package cn.disasterguard.auth.repository;

import cn.disasterguard.auth.entity.LoginSession;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** 活跃会话数据访问。主键为会话 token 字符串。 */
@Repository
public interface LoginSessionRepository extends JpaRepository<LoginSession, String> {

  /** 某用户的会话（按最近活跃倒序）。user_id 为 NULL 的存量演示数据不会命中。 */
  List<LoginSession> findByUserIdOrderByCreatedAtDesc(Long userId);

  /** 全部用户的会话（仅系统管理员视角使用），排除无归属存量数据。 */
  List<LoginSession> findByUserIdIsNotNullOrderByCreatedAtDesc();

  long countByUserIdIsNotNull();
}
