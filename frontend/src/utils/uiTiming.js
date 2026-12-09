/**
 * 骨架屏最短展示时间。
 *
 * 接口返回过快时，如果立刻撤掉骨架，会出现「闪一下」的视觉抖动；
 * 保留 120ms 最短展示时间，配合骨架的延迟挂载（styles.css 的 skeleton-reveal），
 * 让快请求根本看不到骨架、慢请求骨架也不会只闪一瞬。
 *
 * 关键：这是「最短展示时间」，不是「每次都等 120ms」。
 * 数据请求本身耗时应从等待中扣除，不让人为等待拖慢切页。
 */
const SKELETON_MIN_MS = 120

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/**
 * 记录骨架开始时刻。放在 loading = true 之前调用。
 * @returns {number} 开始时刻
 */
export function markSkeletonStart() {
  return now()
}

/**
 * 等待到骨架最短展示时间结束。
 *
 * @param {number} startedAt - markSkeletonStart() 的返回值。未传时不等待，
 *   避免漏改的调用点退化成「固定等 280ms」。
 * @param {number} [ms=SKELETON_MIN_MS] 最短展示毫秒数
 * @returns {Promise<void>}
 */
export async function waitForSkeleton(startedAt, ms = SKELETON_MIN_MS) {
  if (!Number.isFinite(startedAt)) {
    return
  }
  const rest = ms - (now() - startedAt)
  if (rest > 0) {
    await new Promise((resolve) => setTimeout(resolve, rest))
  }
}
