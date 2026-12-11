package cn.disasterguard.config;

import jakarta.annotation.PostConstruct;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 演示数据隔离守卫（2026-12-12）。
 *
 * <p>背景：演示环境需要 96 台设备 / 588 条预警 / 7×24 完整指标，这些行带
 * {@code source='demo'}，由 {@code scripts/demo/seed-demo.mjs} 写入。
 * 真库只有 5 个灾害点，二者混在一起时「演示数据」会被当成真实灾情上报，
 * 属于最严重的一类事故 —— 因此把检查放在启动期，而不是等页面显示才发现。
 *
 * <p>行为：
 * <ul>
 *   <li>prod（或任何非 demo 的正式 profile）：查到 demo 行 → <b>抛异常阻断启动</b>；</li>
 *   <li>demo / dev / 未指定 profile：查到 demo 行 → 只告警（本地开发需要它）。</li>
 * </ul>
 *
 * <p>只统计已存在 {@code source} 列的表：老库未执行 schema.sql 时列可能不存在，
 * 此时跳过而不是让启动失败（列不存在等价于「没有 demo 数据」）。
 */
@Component
public class DemoDataGuard {

  private static final Logger log = LoggerFactory.getLogger(DemoDataGuard.class);

  /** 允许出现 {@code source='demo'} 的表。 */
  static final List<String> DEMO_TABLES = List.of(
      "monitoring_device",
      "warning_event",
      "device_metric",
      "user_todo",
      "ai_analysis_result",
      "retrain_record"
  );

  private final JdbcTemplate jdbc;
  private final Environment environment;

  /** 各表 demo 行数；启动时算一次，避免每个请求查库。 */
  private final Map<String, Long> demoRows = new LinkedHashMap<>();

  @Autowired
  public DemoDataGuard(DataSource dataSource, Environment environment) {
    this.jdbc = new JdbcTemplate(dataSource);
    this.environment = environment;
  }

  /**
   * 测试专用构造：直接注入 JdbcTemplate（不起 DataSource）。
   */
  DemoDataGuard(JdbcTemplate jdbc, Environment environment) {
    this.jdbc = jdbc;
    this.environment = environment;
  }

  @PostConstruct
  void verify() {
    demoRows.clear();
    for (String table : DEMO_TABLES) {
      long count = countDemoRows(table);
      if (count > 0) {
        demoRows.put(table, count);
      }
    }
    if (demoRows.isEmpty()) {
      log.info("演示数据检查：未发现 source='demo' 的行");
      return;
    }

    String detail = demoRows.entrySet().stream()
        .map((e) -> e.getKey() + "=" + e.getValue())
        .reduce((a, b) -> a + ", " + b)
        .orElse("");

    if (isStrictProfile()) {
      throw new IllegalStateException(
          "检测到 source='demo' 的演示数据（" + detail + "）。生产环境不得加载演示数据："
              + "请先执行 `node scripts/demo/seed-demo.mjs --purge` 清除，再启动。");
    }
    log.warn("检测到演示数据（{}）。仅允许在 demo/dev 使用；prod 启动会被拒绝。", detail);
  }

  /**
   * 严格模式 = prod，且不是 demo profile。
   * 其它 profile（dev / test / 未指定）只告警，本地开发需要演示数据。
   */
  boolean isStrictProfile() {
    if (environment.acceptsProfiles(Profiles.of("demo"))) {
      return false;
    }
    return environment.acceptsProfiles(Profiles.of("prod"));
  }

  /** 是否检测到演示数据（供 /api/system/health 暴露给前端角标）。 */
  public boolean isDemoDataPresent() {
    return !demoRows.isEmpty();
  }

  /** 各表 demo 行数快照（只读）。 */
  public Map<String, Long> demoRowCounts() {
    return Map.copyOf(demoRows);
  }

  private long countDemoRows(String table) {
    try {
      Integer hasColumn = jdbc.queryForObject(
          "SELECT count(*) FROM information_schema.columns WHERE table_name = ? AND column_name = 'source'",
          Integer.class,
          table);
      if (hasColumn == null || hasColumn == 0) {
        return 0L;
      }
      Long count = jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE source = 'demo'", Long.class);
      return count == null ? 0L : count;
    } catch (DataAccessException ex) {
      // 库连不上时不要在这里阻断启动：健康检查会给出 503，配置校验负责其它项
      log.debug("演示数据检查跳过 {}：{}", table, ex.getMostSpecificCause().getMessage());
      return 0L;
    }
  }
}
