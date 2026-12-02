package cn.disasterguard.config;

import java.util.Map;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 既有数据卷外键补丁。
 *
 * <p>schema.sql 受 spring.sql.init（ScriptUtils 按分号切分、不识别 PL/pgSQL $$ 块）
 * 限制，只负责建表/索引；CREATE TABLE 中的外键仅对全新库生效。本组件在每次启动时
 * 以 JDBC 单条语句方式补齐缺失的外键约束，幂等安全。
 *
 * <p>v2.1.0 schema 升级后：{@code hazard_point} 物理表已被替换为基于
 * {@code unified_event} 的自动可写视图，因此所有以
 * {@code hazard_point(hazard_code)} 为目标的外键需要改成
 * {@code unified_event(hazard_key)}，并使用 schema.sql 中一致的约束命名。
 *
 * <p><b>3 处语义去重（2026-12-02）</b>：{@code warning_event.rule_code}、
 * {@code emergency_event.warning_code}、{@code inspection_record.task_code} 三处外键
 * 在建表时由 PostgreSQL 自动生成内联约束名（如 {@code warning_event_rule_code_fkey}），
 * 而本组件用的是另一套自定义名（如 {@code fk_warning_rule}）。旧逻辑只按名字判重，
 * 导致每次启动都在已有等价约束的情况下再建一条。这 3 处改为按
 * 「源表+源列+目标表+目标列」判重，并在启动时清理历史遗留的自定义名冗余约束，
 * 保留 schema.sql 的内联约束；其余 5 个 hazard 外键与 schema.sql 同名，沿用按名判重即可。
 */
@Component
public class DatabaseForeignKeyInitializer implements ApplicationRunner {

  /**
   * 顺序很重要：先建立被引用端的可写基础（hazard 表先出现），再建立引用端的外键。
   * 注意约束名与 schema.sql 一致，避免重复创建时撞名。
   */
  private static final Map<String, String> CONSTRAINTS = Map.ofEntries(
      Map.entry("fk_inspection_task_hazard",
          "ALTER TABLE inspection_task ADD CONSTRAINT fk_inspection_task_hazard "
          + "FOREIGN KEY (hazard_code) REFERENCES unified_event(hazard_key) ON DELETE SET NULL"),
      Map.entry("fk_inspection_record_task",
          "ALTER TABLE inspection_record ADD CONSTRAINT fk_inspection_record_task "
          + "FOREIGN KEY (task_code) REFERENCES inspection_task(task_code) ON DELETE CASCADE"),
      Map.entry("fk_inspection_record_hazard",
          "ALTER TABLE inspection_record ADD CONSTRAINT fk_inspection_record_hazard "
          + "FOREIGN KEY (hazard_code) REFERENCES unified_event(hazard_key) ON DELETE SET NULL"),
      Map.entry("fk_monitoring_device_hazard",
          "ALTER TABLE monitoring_device ADD CONSTRAINT fk_monitoring_device_hazard "
          + "FOREIGN KEY (hazard_code) REFERENCES unified_event(hazard_key) ON DELETE SET NULL"),
      Map.entry("fk_warning_rule",
          "ALTER TABLE warning_event ADD CONSTRAINT fk_warning_rule "
          + "FOREIGN KEY (rule_code) REFERENCES warning_rule(rule_code) ON DELETE SET NULL"),
      Map.entry("fk_warning_event_hazard",
          "ALTER TABLE warning_event ADD CONSTRAINT fk_warning_event_hazard "
          + "FOREIGN KEY (hazard_code) REFERENCES unified_event(hazard_key) ON DELETE SET NULL"),
      Map.entry("fk_emergency_warning",
          "ALTER TABLE emergency_event ADD CONSTRAINT fk_emergency_warning "
          + "FOREIGN KEY (warning_code) REFERENCES warning_event(warning_code) ON DELETE SET NULL"),
      Map.entry("fk_risk_score_log_hazard",
          "ALTER TABLE risk_score_log ADD CONSTRAINT fk_risk_score_log_hazard "
          + "FOREIGN KEY (hazard_code) REFERENCES unified_event(hazard_key) ON DELETE CASCADE")
  );

  /** 语义外键身份：源表 + 源列 + 目标表 + 目标列。 */
  private record FkSemantic(String table, String column, String refTable, String refColumn) {}

  /**
   * 与 schema.sql 建表内联 FK 语义重复、必须按语义判重的 3 处约束。
   *
   * <p>这 3 张被引用表（warning_rule / warning_event / inspection_task）在 v2.1.0
   * 的 hazard_point DROP CASCADE 中未被卸下，因此建表内联 FK 一直存在；
   * 另外 5 个 hazard 外键的内联版本已在 DROP CASCADE 时卸下、由 schema.sql
   * 用同名 ALTER 挂回，故不在本集合内。
   */
  private static final Map<String, FkSemantic> SEMANTIC_DEDUP = Map.of(
      "fk_inspection_record_task",
      new FkSemantic("inspection_record", "task_code", "inspection_task", "task_code"),
      "fk_warning_rule",
      new FkSemantic("warning_event", "rule_code", "warning_rule", "rule_code"),
      "fk_emergency_warning",
      new FkSemantic("emergency_event", "warning_code", "warning_event", "warning_code"));

  private final JdbcTemplate jdbcTemplate;

  public DatabaseForeignKeyInitializer(JdbcTemplate jdbcTemplate) {
    this.jdbcTemplate = jdbcTemplate;
  }

  @Override
  public void run(ApplicationArguments args) {
    CONSTRAINTS.forEach((name, ddl) -> {
      FkSemantic semantic = SEMANTIC_DEDUP.get(name);
      if (semantic == null) {
        if (countByName(name) == 0) {
          jdbcTemplate.execute(ddl);
        }
        return;
      }

      int equivalent = countBySemantic(semantic);
      if (equivalent > 1 && countByName(name) > 0) {
        // 历史库上同时存在 schema.sql 内联约束与本组件补的自定义名约束，
        // 二者 ON DELETE 行为一致（SET NULL / CASCADE），只保留内联那条。
        jdbcTemplate.execute("ALTER TABLE " + semantic.table()
            + " DROP CONSTRAINT IF EXISTS " + name);
        equivalent--;
      }
      if (equivalent == 0) {
        jdbcTemplate.execute(ddl);
      }
    });
  }

  private int countByName(String name) {
    Integer count = jdbcTemplate.queryForObject(
        "SELECT COUNT(*) FROM pg_constraint WHERE conname = ?", Integer.class, name);
    return count == null ? 0 : count;
  }

  private int countBySemantic(FkSemantic semantic) {
    Integer count = jdbcTemplate.queryForObject(
        "SELECT COUNT(*) FROM pg_constraint c "
            + "JOIN pg_class src ON src.oid = c.conrelid "
            + "JOIN pg_class dst ON dst.oid = c.confrelid "
            + "JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey) "
            + "JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = ANY(c.confkey) "
            + "WHERE c.contype = 'f' "
            + "  AND array_length(c.conkey, 1) = 1 "
            + "  AND src.relname = ? AND a.attname = ? "
            + "  AND dst.relname = ? AND b.attname = ?",
        Integer.class, semantic.table(), semantic.column(),
        semantic.refTable(), semantic.refColumn());
    return count == null ? 0 : count;
  }
}
