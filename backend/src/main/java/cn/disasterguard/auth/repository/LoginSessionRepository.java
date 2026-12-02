package cn.disasterguard.auth.repository;

import cn.disasterguard.auth.entity.LoginSession;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** 活跃会话数据访问。主键为会话 token 字符串。 */
@Repository
public interface LoginSessionRepository extends JpaRepository<LoginSession, String> {

  /** 某用户的会话（按最近活跃倒序）。user_id 为 NULL 的存量演示数据不会命中。 */
  List<LoginSession> findByUserIdOrderByCreatedAtDesc(Long userId);

  /** 全部用户的会话（仅系统管理员视角使用），排除无归属存量数据。 */
  List<LoginSession> findByUserIdIsNotNullOrderByCreatedAtDesc();

  long countByUserIdIsNotNull();

  /**
   * 只保留某用户最近 {@code keep} 条会话，更早的物理删除。
   *
   * <p>为什么需要：每次登录都会登记一条会话（登出才删），长期运行后同一账号会累积
   * 成百上千条，既拖慢「活跃会话」查询，也让安全页出现早已不存在的设备。
   * 保留最近 N 条是常规做法 —— 用户需要看到的「其它设备」本来就只有最近几次。
   *
   * <p>排序带 {@code id DESC}：同一微秒内多次登录时顺序仍然确定，不会误删刚建立的会话。
   */
  @Modifying
  @Transactional
  @Query(
      value =
          """
          DELETE FROM login_session
           WHERE user_id = :userId
             AND id NOT IN (
               SELECT id FROM login_session
                WHERE user_id = :userId
                ORDER BY created_at DESC, id DESC
                LIMIT :keep
             )
          """,
      nativeQuery = true)
  int deleteAllButLatest(@Param("userId") Long userId, @Param("keep") int keep);
}
