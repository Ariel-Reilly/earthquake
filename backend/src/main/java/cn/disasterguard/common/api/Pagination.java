package cn.disasterguard.common.api;

/**
 * 分页参数统一钳制（R12 P1-6）。
 *
 * <p>此前 ≥12 处 Controller 各自写 {@code int fromIndex = (max(page,1)-1) * safeSize}，
 * 当 {@code page=2147483647, size=20} 时 int 乘法溢出为负数，{@code subList(-40, …)}
 * 抛 {@code IndexOutOfBoundsException} → 500；另有 {@code PageRequest.of(page-1,size)}
 * 未校验，{@code page=0}/{@code size=0} 抛 {@code IllegalArgumentException} → 500。
 *
 * <p>本项目统一口径：page 从 1 起，钳到 [1, MAX_PAGE]；size 钳到 [1, MAX_SIZE=200]。
 */
public final class Pagination {

  public static final int MAX_SIZE = 200;
  /** 钳制上界：即使钳到该值，配合 size≤200 也不会在 long 域溢出。 */
  public static final int MAX_PAGE = 1_000_000;

  private Pagination() {}

  /** 钳制后的页码，从 1 起，永远 ∈ [1, MAX_PAGE]。 */
  public static int safePage(int page) {
    return Math.min(Math.max(page, 1), MAX_PAGE);
  }

  /** 钳制后的每页条数，永远 ∈ [1, MAX_SIZE]。 */
  public static int safeSize(int size) {
    return Math.min(Math.max(size, 1), MAX_SIZE);
  }

  /**
   * 内存分页起始下标。先算 long 再钳制，避免 int 溢出。
   *
   * @return ∈ [0, total]，调用方可安全地做 {@code list.subList(from, to)}
   */
  public static int fromIndex(int page, int size, int total) {
    if (total <= 0) return 0;
    long from = (long) (safePage(page) - 1) * safeSize(size);
    return (int) Math.min(from, total);
  }

  /** 内存分页结束下标，天然不会越界。 */
  public static int toIndex(int page, int size, int total) {
    return Math.min(fromIndex(page, size, total) + safeSize(size), total);
  }
}
