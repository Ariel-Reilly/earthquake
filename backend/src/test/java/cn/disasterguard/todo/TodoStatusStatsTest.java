package cn.disasterguard.todo;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 待办状态分布聚合的纯函数契约（不需要数据库）。
 *
 * <p>Workbench 主角图只消费这里的结果：真库只有 PENDING 一类时前端必须落单值，
 * demo 库四类时必须升分类条。因此「零计数不入表、未知状态原样保留、顺序稳定」
 * 三条必须先在这层钉死，否则前端要花逻辑去猜后端到底给了几类。
 */
class TodoStatusStatsTest {

  @Test
  @DisplayName("真库口径：只有 PENDING 一类，总数等于该类计数")
  void singlePendingBucket() {
    TodoStatusStats stats = TodoStatusStats.fromRows(List.<Object[]>of(new Object[] {"PENDING", 4L}));

    assertThat(stats.total()).isEqualTo(4);
    assertThat(stats.byStatus()).containsOnlyKeys("PENDING");
    assertThat(stats.byStatus().get("PENDING")).isEqualTo(4);
  }

  @Test
  @DisplayName("demo 口径：四类全保留，不合并成「其他」，顺序按 SQL 传入顺序")
  void fourBucketsKeepOrder() {
    TodoStatusStats stats = TodoStatusStats.fromRows(List.of(
        new Object[] {"CANCELLED", 8L},
        new Object[] {"COMPLETED", 12L},
        new Object[] {"OVERDUE", 8L},
        new Object[] {"PENDING", 12L}));

    assertThat(stats.total()).isEqualTo(40);
    assertThat(stats.byStatus().keySet())
        .containsExactly("CANCELLED", "COMPLETED", "OVERDUE", "PENDING");
  }

  @Test
  @DisplayName("零计数不入表：前端不该为一个 0 类画一根柱子")
  void zeroCountIsSkipped() {
    TodoStatusStats stats = TodoStatusStats.fromRows(List.of(
        new Object[] {"PENDING", 3L},
        new Object[] {"OVERDUE", 0L}));

    assertThat(stats.byStatus()).containsOnlyKeys("PENDING");
    assertThat(stats.total()).isEqualTo(3);
  }

  @Test
  @DisplayName("空表与 null 行安全：返回空分布而不是抛异常")
  void emptyIsSafe() {
    assertThat(TodoStatusStats.fromRows(List.of()).total()).isZero();
    assertThat(TodoStatusStats.fromRows(List.of()).byStatus()).isEmpty();
    assertThat(TodoStatusStats.fromRows(null).byStatus()).isEmpty();
    assertThat(TodoStatusStats.empty().total()).isZero();
    assertThat(TodoStatusStats.empty().byStatus()).isEqualTo(Map.of());
  }
}
