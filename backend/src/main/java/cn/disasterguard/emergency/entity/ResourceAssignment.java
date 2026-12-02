package cn.disasterguard.emergency.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;

/**
 * 资源指派记录，对应 {@code resource_assignment} 表。
 *
 * <p>一条记录 = 一次「把某资源派往某灾害点」的调度动作。释放或改派时把旧记录
 * 置为 {@code RELEASED} 并写 {@code releasedAt}，不物理删除，保留调度审计链。
 */
@Entity
@Table(name = "resource_assignment")
public class ResourceAssignment {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "resource_id", nullable = false)
  private Long resourceId;

  @Column(name = "hazard_code", length = 64)
  private String hazardCode;

  @Column(name = "priority", length = 8)
  private String priority;

  @Column(name = "note", length = 255)
  private String note;

  @Column(name = "operator", length = 64)
  private String operator;

  @Column(name = "assigned_at", nullable = false)
  private OffsetDateTime assignedAt = OffsetDateTime.now();

  /** ASSIGNED / RELEASED。 */
  @Column(name = "status", nullable = false, length = 16)
  private String status = "ASSIGNED";

  @Column(name = "released_at")
  private OffsetDateTime releasedAt;

  public ResourceAssignment() {
  }

  public Long getId() { return id; }
  public void setId(Long id) { this.id = id; }

  public Long getResourceId() { return resourceId; }
  public void setResourceId(Long resourceId) { this.resourceId = resourceId; }

  public String getHazardCode() { return hazardCode; }
  public void setHazardCode(String hazardCode) { this.hazardCode = hazardCode; }

  public String getPriority() { return priority; }
  public void setPriority(String priority) { this.priority = priority; }

  public String getNote() { return note; }
  public void setNote(String note) { this.note = note; }

  public String getOperator() { return operator; }
  public void setOperator(String operator) { this.operator = operator; }

  public OffsetDateTime getAssignedAt() { return assignedAt; }
  public void setAssignedAt(OffsetDateTime assignedAt) { this.assignedAt = assignedAt; }

  public String getStatus() { return status; }
  public void setStatus(String status) { this.status = status; }

  public OffsetDateTime getReleasedAt() { return releasedAt; }
  public void setReleasedAt(OffsetDateTime releasedAt) { this.releasedAt = releasedAt; }
}
