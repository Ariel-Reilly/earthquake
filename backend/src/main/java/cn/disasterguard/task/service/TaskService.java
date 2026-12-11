package cn.disasterguard.task.service;

import cn.disasterguard.common.api.PageResponse;
import cn.disasterguard.common.exception.AppException;
import cn.disasterguard.common.export.TaskExportRow;
import cn.disasterguard.task.dto.TaskDto;
import cn.disasterguard.task.dto.TaskUpsertRequest;
import cn.disasterguard.task.entity.InspectionTask;
import cn.disasterguard.task.repository.InspectionTaskRepository;
import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import jakarta.persistence.criteria.Predicate;

@Service
public class TaskService {

  private final InspectionTaskRepository repository;

  public TaskService(InspectionTaskRepository repository) {
    this.repository = repository;
  }

  /** 供 Controller 直接获取 JPA Repository（用于实体级操作） */
  public InspectionTaskRepository getRepository() {
    return repository;
  }

  /**
   * 巡检任务状态分布（指标带专用，非分页口径）。
   *
   * <p>分页列表 size=100 时用 {@code tasks.filter(...).length} 统计，任务一多就会把
   * 「待处理 3」显示成当前页里的 3 条——这是典型的把分页数据当全量 KPI 用。
   * 这里对全表 GROUP BY 一次，分类规则与前端字段语义保持一致：
   * pending = PENDING / 含「待」；inProgress = 含「进行」/ IN_PROGRESS；done = 含「完成」/ DONE。
   */
  public java.util.Map<String, Object> statusStats() {
    java.util.Map<String, Long> byStatus = new java.util.LinkedHashMap<>();
    long total = 0;
    long pending = 0;
    long inProgress = 0;
    long done = 0;
    for (Object[] row : repository.countGroupByStatus()) {
      String status = row[0] == null ? "未知" : String.valueOf(row[0]);
      long count = ((Number) row[1]).longValue();
      byStatus.put(status, count);
      total += count;
      String s = status.trim();
      if ("PENDING".equalsIgnoreCase(s) || s.contains("待")) {
        pending += count;
      } else if (s.contains("进行") || s.contains("执行") || "IN_PROGRESS".equalsIgnoreCase(s)) {
        inProgress += count;
      } else if (s.contains("完成") || "DONE".equalsIgnoreCase(s)) {
        done += count;
      }
    }
    java.util.Map<String, Object> result = new java.util.LinkedHashMap<>();
    result.put("total", total);
    result.put("pending", pending);
    result.put("inProgress", inProgress);
    result.put("done", done);
    result.put("byStatus", byStatus);
    return result;
  }

  /** 根据 ID 查询实体（供 Controller 使用） */
  public InspectionTask findEntityById(Long id) {
    return repository.findById(id).orElse(null);
  }

  public PageResponse<TaskDto> page(int page, int size, String keyword, String status) {
    Pageable pageable = PageRequest.of(Math.max(page - 1, 0), Math.min(Math.max(size, 1), 200),
        Sort.by(Sort.Direction.DESC, "id"));
    Specification<InspectionTask> spec = (root, query, cb) -> {
      Predicate predicate = cb.conjunction();
      if (keyword != null && !keyword.isBlank()) {
        String like = "%" + keyword.trim().toLowerCase() + "%";
        predicate = cb.and(predicate, cb.or(
            cb.like(cb.lower(root.get("name")), like),
            cb.like(cb.lower(root.get("taskType")), like),
            cb.like(cb.lower(root.get("executor")), like),
            cb.like(cb.lower(root.get("status")), like)
        ));
      }
      if (status != null && !status.isBlank()) {
        predicate = cb.and(predicate, cb.equal(root.get("status"), status));
      }
      return predicate;
    };

    var result = repository.findAll(spec, pageable);
    List<TaskDto> records = result.getContent().stream().map(this::toDto).toList();
    return new PageResponse<>(records, result.getTotalElements(), page, size, result.getTotalPages());
  }

  public TaskDto getById(Long id) {
    return repository.findById(id).map(this::toDto).orElseThrow(() -> new AppException(404, "未找到任务"));
  }

  /** 导出用：返回巡检任务导出行。 */
  public List<TaskExportRow> exportRows() {
    return repository.findAll().stream()
        .sorted(Comparator.comparing(InspectionTask::getId))
        .map(t -> new TaskExportRow(t.getTaskCode(), t.getName(), t.getTaskType(), t.getExecutor(), t.getRegionCode(),
            t.getStatus(), t.getProgress(), t.getStartTime(), t.getDueTime()))
        .toList();
  }

  @Transactional
  public TaskDto create(TaskUpsertRequest request) {
    InspectionTask task = new InspectionTask();
    task.setTaskCode("TK-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase());
    apply(task, request);
    task.setStartTime(OffsetDateTime.now());
    task.setDueTime(OffsetDateTime.now().plusHours(8));
    return toDto(repository.save(task));
  }

  @Transactional
  public TaskDto update(Long id, TaskUpsertRequest request) {
    InspectionTask task = repository.findById(id).orElseThrow(() -> new AppException(404, "未找到任务"));
    apply(task, request);
    return toDto(repository.save(task));
  }

  @Transactional
  public TaskDto updateStatus(Long id, String status) {
    InspectionTask task = repository.findById(id).orElseThrow(() -> new AppException(404, "未找到任务"));
    task.setStatus(status);
    if (Objects.equals(status, "已完成")) {
      task.setProgress(100);
    }
    return toDto(repository.save(task));
  }

  @Transactional
  public void delete(Long id) {
    if (!repository.existsById(id)) {
      throw new AppException(404, "未找到任务");
    }
    repository.deleteById(id);
  }

  private void apply(InspectionTask task, TaskUpsertRequest request) {
    task.setName(request.name());
    task.setTaskType(request.type());
    task.setExecutor(request.owner());
    task.setRegionCode(request.regionCode());
    task.setStatus(request.status());
    task.setProgress(request.progress());
  }

  /** 将实体转换为 DTO（供 Controller 复用） */
  public TaskDto toDto(InspectionTask task) {
    return new TaskDto(task.getId(), task.getTaskCode(), task.getName(), task.getTaskType(), task.getExecutor(), task.getRegionCode(), task.getStatus(), task.getProgress(), task.getStartTime(), task.getDueTime());
  }
}
