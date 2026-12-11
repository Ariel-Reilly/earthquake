package cn.disasterguard.config;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;

/**
 * 演示数据隔离的可验证断言（2026-12-12）。
 *
 * <p>要证明的不是「有这段代码」，而是：**prod profile 下注入 demo 数据必须启动失败**。
 * 这里用 Mockito 造 JdbcTemplate 的返回，直接驱动 {@link DemoDataGuard#verify()}，
 * 覆盖四种组合：prod+有、dev+有、prod+无、demo+有。
 */
class DemoDataGuardTest {

  private static final long DEMO_ROWS = 42L;

  /** `source` 列存在，且表内有 demo 行。 */
  private JdbcTemplate jdbcWithDemoRows(long rows) {
    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(1);
    when(jdbc.queryForObject(anyString(), eq(Long.class))).thenReturn(rows);
    return jdbc;
  }

  /** `source` 列不存在（老库未跑 schema.sql）：等价于没有 demo 数据。 */
  private JdbcTemplate jdbcWithoutSourceColumn() {
    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(0);
    return jdbc;
  }

  private MockEnvironment env(String... profiles) {
    MockEnvironment environment = new MockEnvironment();
    environment.setActiveProfiles(profiles);
    return environment;
  }

  @Test
  @DisplayName("prod profile 下存在 demo 数据 → 拒绝启动")
  void prodProfileRefusesDemoRows() {
    DemoDataGuard guard = new DemoDataGuard(jdbcWithDemoRows(DEMO_ROWS), env("prod"));

    IllegalStateException error = assertThrows(IllegalStateException.class, guard::verify);
    assertTrue(error.getMessage().contains("source='demo'"), "异常信息必须点明 source='demo'");
    assertTrue(error.getMessage().contains("--purge"), "必须告诉运维怎么清");
    assertTrue(error.getMessage().contains("monitoring_device=42"), "必须给出命中表与行数");
  }

  @Test
  @DisplayName("dev profile 下存在 demo 数据 → 只告警，不阻断")
  void devProfileOnlyWarns() {
    DemoDataGuard guard = new DemoDataGuard(jdbcWithDemoRows(DEMO_ROWS), env("dev"));

    assertDoesNotThrow(guard::verify);
    assertTrue(guard.isDemoDataPresent());
    assertEquals(DEMO_ROWS, guard.demoRowCounts().get("monitoring_device"));
  }

  @Test
  @DisplayName("demo profile 明确允许演示数据")
  void demoProfileAllowsDemoRows() {
    DemoDataGuard guard = new DemoDataGuard(jdbcWithDemoRows(DEMO_ROWS), env("demo"));

    assertDoesNotThrow(guard::verify);
    assertTrue(guard.isDemoDataPresent());
  }

  @Test
  @DisplayName("prod profile 且无 demo 数据 → 正常启动")
  void prodProfileWithoutDemoRowsStarts() {
    DemoDataGuard guard = new DemoDataGuard(jdbcWithoutSourceColumn(), env("prod"));

    assertDoesNotThrow(guard::verify);
    assertFalse(guard.isDemoDataPresent());
    assertTrue(guard.demoRowCounts().isEmpty());
  }
}
