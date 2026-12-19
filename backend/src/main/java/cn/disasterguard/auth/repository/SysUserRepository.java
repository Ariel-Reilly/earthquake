package cn.disasterguard.auth.repository;

import cn.disasterguard.auth.entity.SysUser;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SysUserRepository extends JpaRepository<SysUser, Long> {
  Optional<SysUser> findByUsername(String username);
  boolean existsByUsername(String username);
  Optional<SysUser> findFirstByPhone(String phone);
  Optional<SysUser> findFirstByEmailIgnoreCase(String email);
}
