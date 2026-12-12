package cn.disasterguard.todo;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 待办统计的两个维度必须自洽（不需要数据库）。
 *
 * <p>Workbench 一屏只允许出现一个「待办总数」：摘要条、主角图标题、左栏分类都必须落在
 * 同一个 {@code total} 上。因此这里钉死三件事：
 * <ol>
 *   <li>状态合计 == 类型合计 == total（两个 GROUP BY 对同一批行）；</li>
 *   <li>零计数不入表（前端不该为 0 类画柱子）；</li>
 *   <li>open 只数 PENDING / OVERDUE，已完成与已取消不算「还要我干的活」。</li>
 * </ol>
 */
class TodoStatsTest {

  @Test
  @DisplayName("真库口径：只有 PENDING 一类，total/open 相等")
  void singlePendingBucket() {
    TodoStats stats = TodoStats.from(
        "mine", 0,
        List.<Object[]>of(new Object[] {"PENDING", 4L}),
        List.<Object[]>of(new Object[] {"CONFIRMATION", 4L}));

    assertThat(stats.scope()).isEqualTo("mine");
    assertThat(stats.total()).isEqualTo(4);
    assertThat(stats.open()).isEqualTo(4);
    assertThat(stats.byStatus()).containsOnlyKeys("PENDING");
    assertThat(stats.byType()).containsOnlyKeys("CONFIRMATION");
  }

  @Test
  @DisplayName("demo 口径：四状态合计 == 总数，open 只数未闭环")
  void fourStatusesSumToTotal() {
    TodoStats stats = TodoStats.from(
        "mine", 0,
        List.of(
            new Object[] {"CANCELLED", 2L},
            new Object[] {"COMPLETED", 8L},
            new Object[] {"OVERDUE", 12L},
            new Object[] {"PENDING", 18L}),
        List.of(
            new Object[] {"APPROVAL", 8L},
            new Object[] {"CONFIRMATION", 18L},
            new Object[] {"EMERGENCY_UPDATE", 4L},
            new Object[] {"WARNING_DRAFT", 10L}));

    assertThat(stats.total()).isEqualTo(40);
    assertThat(stats.byStatus().values().stream().mapToLong(Long::longValue).sum()).isEqualTo(40);
    assertThat(stats.byType().values().stream().mapToLong(Long::longValue).sum()).isEqualTo(40);
    assertThat(stats.open()).isEqualTo(30); // PENDING 18 + OVERDUE 12
    assertThat(stats.byStatus().keySet())
        .containsExactly("CANCELLED", "COMPLETED", "OVERDUE", "PENDING");
  }

  @Test
  @DisplayName("零计数不入表，空表返回全零而不是抛异常")
  void zeroCountsAndEmptyAreSafe() {
    TodoStats withZero = TodoStats.from(
        "all", 0,
        List.<Object[]>of(new Object[] {"PENDING", 3L}, new Object[] {"OVERDUE", 0L}),
        List.<Object[]>of(new Object[] {"CONFIRMATION", 3L}));
    assertThat(withZero.byStatus()).containsOnlyKeys("PENDING");
    assertThat(withZero.total()).isEqualTo(3);

    TodoStats empty = TodoStats.empty("mine");
    assertThat(empty.total()).isZero();
    assertThat(empty.open()).isZero();
    assertThat(empty.byStatus()).isEmpty();
    assertThat(empty.byType()).isEmpty();
    assertThat(TodoStats.from("mine", 0, null, null).byStatus()).isEmpty();
  }
}
