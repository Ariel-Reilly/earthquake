package cn.disasterguard.ruleengine.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;

/**
 * 规则版本快照（v1.8.0）。
 *
 * <p>每次规则变更（新建 / 更新 / 启停 / 回滚）落一条不可变记录，支撑
 * {@code POST /api/rules/{id}/rollback?version=N} 把规则内容还原到历史版本。
 *
 * <p>为什么单独建表而不是只靠 {@code rule.version} 自增：自增号只能证明「变过」，
 * 无法回答「v3 长什么样」。回滚必须能读到旧内容，因此必须有快照。
 */
@Entity
@Table(name = "rule_version")
public class RuleVersion {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "rule_id", nullable = false)
  private Long ruleId;

  @Column(name = "rule_code", nullable = false)
  private String ruleCode;

  /** 快照对应的规则版本号。 */
  @Column(nullable = false)
  private Integer version;

  @Column
  private String name;

  @Column(name = "disaster_type", length = 50)
  private String disasterType;

  @Column(length = 20)
  private String level;

  @Column
  private Integer priority;

  @Column(columnDefinition = "JSON")
  @org.hibernate.annotations.JdbcTypeCode(org.hibernate.type.SqlTypes.JSON)
  private String conditions;

  @Column(columnDefinition = "JSON")
  @org.hibernate.annotations.JdbcTypeCode(org.hibernate.type.SqlTypes.JSON)
  private String actions;

  @Column(name = "dsl_text", columnDefinition = "TEXT")
  private String dslText;

  @Column
  private Boolean enabled;

  /** CREATED / UPDATED / TOGGLED / ROLLBACK / BACKFILL。 */
  @Column(name = "change_type", nullable = false, length = 32)
  private String changeType;

  /** 回滚时记录来源版本，便于审计「从哪个版本回滚来的」。 */
  @Column(name = "source_version")
  private Integer sourceVersion;

  @Column
  private String operator;

  @Column(name = "created_at")
  private OffsetDateTime createdAt;

  public RuleVersion() {
    this.createdAt = OffsetDateTime.now();
  }

  public Long getId() { return id; }
  public void setId(Long id) { this.id = id; }
  public Long getRuleId() { return ruleId; }
  public void setRuleId(Long ruleId) { this.ruleId = ruleId; }
  public String getRuleCode() { return ruleCode; }
  public void setRuleCode(String ruleCode) { this.ruleCode = ruleCode; }
  public Integer getVersion() { return version; }
  public void setVersion(Integer version) { this.version = version; }
  public String getName() { return name; }
  public void setName(String name) { this.name = name; }
  public String getDisasterType() { return disasterType; }
  public void setDisasterType(String disasterType) { this.disasterType = disasterType; }
  public String getLevel() { return level; }
  public void setLevel(String level) { this.level = level; }
  public Integer getPriority() { return priority; }
  public void setPriority(Integer priority) { this.priority = priority; }
  public String getConditions() { return conditions; }
  public void setConditions(String conditions) { this.conditions = conditions; }
  public String getActions() { return actions; }
  public void setActions(String actions) { this.actions = actions; }
  public String getDslText() { return dslText; }
  public void setDslText(String dslText) { this.dslText = dslText; }
  public Boolean getEnabled() { return enabled; }
  public void setEnabled(Boolean enabled) { this.enabled = enabled; }
  public String getChangeType() { return changeType; }
  public void setChangeType(String changeType) { this.changeType = changeType; }
  public Integer getSourceVersion() { return sourceVersion; }
  public void setSourceVersion(Integer sourceVersion) { this.sourceVersion = sourceVersion; }
  public String getOperator() { return operator; }
  public void setOperator(String operator) { this.operator = operator; }
  public OffsetDateTime getCreatedAt() { return createdAt; }
  public void setCreatedAt(OffsetDateTime createdAt) { this.createdAt = createdAt; }
}