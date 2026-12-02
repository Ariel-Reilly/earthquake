package cn.disasterguard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

/**
 * R11 DB 变更的真实 PostgreSQL 回归护栏。
 *
 * <p>既有 {@code SeedIdempotencyContractTest} / {@code AiWarningSeedContractTest} 只做
 * data.sql 的<b>静态文本扫描</b>，无法验证「schema.sql 实际建出的列」「启动后真实行数」
 * 「重跑种子是否真不累积」。本类继承 {@link PostgresTestBase}（Testcontainers 一次性
 * PostGIS 空库），启动完整 Spring context，让 schema.sql + data.sql 真实执行，再用
 * JdbcTemplate 断言落地结果。
 *
 * <p>覆盖 R11 四类核心 DB 变更：
 * <ol>
 *   <li>{@code notification_record.read_at} 新列（P1-C1 已读与投递状态分列）；</li>
 *   <li>seed 幂等：重跑 data.sql 后行数不变（D1）；</li>
 *   <li>{@code AI_COMPREHENSIVE} 伪规则存在且 enabled=false（P0-1 FK 目标）；</li>
 *   <li>{@code sys_dict} 灾种码值域干净、无重复键（E4 + D1 字典去重）。</li>
 * </ol>
 *
 * <p>用例按 {@link Order} 执行：幂等测试放最后，因为它会重跑种子（虽然幂等，
 * 但仍改变执行次数，避免影响其他断言的可读性）。
 */
@SpringBootTest
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
@DisplayName("R11 DB 契约 — 真实 PostgreSQL 回归")
class DbContractIntegrationTest extends PostgresTestBase {

  @Autowired
  private JdbcTemplate jdbcTemplate;

  @Test
  @Order(1)
  @DisplayName("notification_record.read_at 列存在，已读与投递状态分列")
  void notificationRecordHasReadAtColumn() {
    Integer count = jdbcTemplate.queryForObject(
        "SELECT COUNT(*) FROM information_schema.columns "
            + "WHERE table_name = 'notification_record' AND column_name = 'read_at'",
        Integer.class);
    assertEquals(1, count,
        "notification_record.read_at 缺失：P1-C1 把「已读」从 status 拆到独立列，"
            + "schema.sql 的 ADD COLUMN IF NOT EXISTS 未生效");
  }

  @Test
  @Order(2)
  @DisplayName("AI_COMPREHENSIVE 伪规则存在且 enabled=false（FK 目标）")
  void aiComprehensiveRuleSeededAndDisabled() {
    Integer count = jdbcTemplate.queryForObject(
        "SELECT COUNT(*) FROM warning_rule WHERE rule_code = 'AI_COMPREHENSIVE'",
        Integer.class);
    assertEquals(1, count,
        "warning_rule 缺少 AI_COMPREHENSIVE：AiWarningScheduler 写 rule_code 会外键违约");

    Boolean enabled = jdbcTemplate.queryForObject(
        "SELECT enabled FROM warning_rule WHERE rule_code = 'AI_COMPREHENSIVE'",
        Boolean.class);
    assertNotNull(enabled);
    assertTrue(!enabled,
        "AI_COMPREHENSIVE 不应启用：它不是可求值的设备指标规则，启用会污染规则引擎");
  }

  @Test
  @Order(3)
  @DisplayName("3 处内联 FK 未被 initializer 重复创建（P0-1 + 冗余去重）")
  void noDuplicateForeignKeys() {
    // 这 3 处被引用表未在 v2.1.0 的 hazard_point DROP CASCADE 中卸下内联 FK，
    // DatabaseForeignKeyInitializer 曾按不同名字重复创建等价约束。修复后应各恰好 1 条。
    List<String[]> pairs = List.of(
        new String[] {"warning_event", "rule_code", "warning_rule", "rule_code"},
        new String[] {"emergency_event", "warning_code", "warning_event", "warning_code"},
        new String[] {"inspection_record", "task_code", "inspection_task", "task_code"});
    for (String[] pair : pairs) {
      Integer count = jdbcTemplate.queryForObject(
          "SELECT COUNT(*) FROM pg_constraint c "
              + "JOIN pg_class src ON src.oid = c.conrelid "
              + "JOIN pg_class dst ON dst.oid = c.confrelid "
              + "JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey) "
              + "JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = ANY(c.confkey) "
              + "WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 "
              + "  AND src.relname = ? AND a.attname = ? "
              + "  AND dst.relname = ? AND b.attname = ?",
          Integer.class, pair[0], pair[1], pair[2], pair[3]);
      assertEquals(1, count,
          pair[0] + "." + pair[1] + " -> " + pair[2] + " 等价外键 " + count
              + " 条（应为 1），DatabaseForeignKeyInitializer 语义去重失效或 P0-1 外键缺失");
    }
  }

  @Test
  @Order(4)
  @DisplayName("sys_dict 灾种码值域干净：每键唯一、无中文残留")
  void sysDictDisasterTypesAreClean() {
    Integer dup = jdbcTemplate.queryForObject(
        "SELECT COUNT(*) FROM ("
            + "  SELECT type, value FROM sys_dict GROUP BY type, value HAVING COUNT(*) > 1"
            + ") d",
        Integer.class);
    assertEquals(0, dup, "sys_dict 存在重复 (type,value) 键，D1 幂等种子回退");

    List<String> values = jdbcTemplate.queryForList(
        "SELECT DISTINCT value FROM sys_dict WHERE type = 'disaster_type' ORDER BY value",
        String.class);
    assertTrue(values.size() >= 10,
        "灾种字典不足 10 类，实际 " + values.size() + "：" + values);
    for (String value : values) {
      assertTrue(value.matches("[a-z_]+"),
          "灾种码含非英文字符（中文残留）：" + value);
    }
  }

  @Test
  @Order(5)
  @DisplayName("重跑 data.sql 后种子行数不变（真正的幂等验证）")
  void rerunningDataSeedDoesNotAccumulateRows() {
    List<String> trackedTables = List.of(
        "sys_dict", "warning_rule", "unified_event", "ai_comprehensive_score");

    for (String table : trackedTables) {
      long before = count(table);
      rerunDataSql();
      long after = count(table);
      assertEquals(before, after,
          table + " 重跑 data.sql 后从 " + before + " 涨到 " + after
              + "，种子不幂等（mode=always 下每次重启都会累积）");
    }
  }

  private long count(String table) {
    Long n = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM " + table, Long.class);
    return n == null ? 0L : n;
  }

  private void rerunDataSql() {
    ResourceDatabasePopulator populator = new ResourceDatabasePopulator(
        new ClassPathResource("data.sql"));
    populator.setContinueOnError(false);
    populator.execute(jdbcTemplate.getDataSource());
  }
}
