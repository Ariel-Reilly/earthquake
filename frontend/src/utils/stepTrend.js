/**
 * 趋势图的「按小时取峰值 + 阶梯线」几何工具。
 *
 * 为什么需要（2026-12-11，规范 §13.8）：
 * 整点快照类序列在样本稀疏时，平滑折线会做线性插值，把「这一小时没有观测」
 * 画成「设备掉线又恢复」——明明是采样不连续，看起来像故障。
 * 阶梯线（step-after）表达的是「该小时取值保持到下一个整点」，语义更诚实；
 * 配合「同小时取峰值」，可避免一条小时桶里多次上报被平均掉。
 *
 * 纯函数，无副作用，便于单测。
 */

/**
 * 按小时取峰值：同一 `YYYY-MM-DD HH` 桶内取 onlineCount 最大的一条。
 *
 * 后端 `GET /dashboard/devices/online-trend` 已按小时聚合，这里做防御性处理：
 * 接口若被改回更细粒度（如 15 分钟），仍能收敛到小时，不会把抖动画成趋势。
 *
 * @param {Array<{hour?: number, at?: string, onlineCount?: number, totalDevices?: number, onlineRate?: number}>} points
 * @returns {Array<object>} 按时间升序、每小时一条的新数组（不修改入参）
 */
export function hourlyPeak(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return []
  }
  const byHour = new Map()
  for (const point of points) {
    const key = bucketKey(point)
    const prev = byHour.get(key)
    if (!prev || Number(point.onlineCount ?? 0) >= Number(prev.onlineCount ?? 0)) {
      byHour.set(key, point)
    }
  }
  return [...byHour.values()].sort((a, b) => bucketTime(a) - bucketTime(b))
}

/** 小时桶键：优先用 ISO 的日期+小时，缺失时退回 hour 字段。 */
function bucketKey(point) {
  const at = typeof point?.at === 'string' ? point.at : ''
  if (at) {
    // 2026-12-11T09:00:00+08:00 → 2026-12-11 09（保留本地时区偏移，不做 UTC 转换）
    return `${at.slice(0, 10)} ${at.slice(11, 13)}`
  }
  return `h${String(point?.hour ?? '').padStart(2, '0')}`
}

/** 排序用时间戳：有 at 用 at，否则用 hour（跨天场景由调用方保证顺序）。 */
function bucketTime(point) {
  const at = typeof point?.at === 'string' ? Date.parse(point.at) : NaN
  if (Number.isFinite(at)) {
    return at
  }
  return Number(point?.hour ?? 0)
}

/**
 * 阶梯折线坐标（step-after）：每个点先水平延伸到下一个 x，再垂直变化。
 *
 * 例：[(0,10),(10,20)] → [(0,10),(10,10),(10,20)]
 *
 * @param {Array<{x: number, y: number}>} pts 已投影好的坐标（升序）
 * @returns {string} 可直接给 `<polyline points>` 的串
 */
export function toStepPolyline(pts) {
  if (!Array.isArray(pts) || pts.length === 0) {
    return ''
  }
  const out = []
  for (let i = 0; i < pts.length; i += 1) {
    const cur = pts[i]
    if (i === 0) {
      out.push(cur)
      continue
    }
    const prev = pts[i - 1]
    // 先到「本段起点的高度」，再走到当前点：水平段属于上一小时
    out.push({ x: cur.x, y: prev.y })
    out.push(cur)
  }
  return out.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
}

/**
 * 阶梯面积路径：沿阶梯折线走一遍，再落到基线闭合。
 *
 * @param {Array<{x: number, y: number}>} pts 已投影坐标（升序）
 * @param {number} baseline 基线 y（图表底部）
 * @returns {string} SVG path d
 */
export function toStepArea(pts, baseline) {
  if (!Array.isArray(pts) || pts.length === 0) {
    return ''
  }
  const first = pts[0]
  const last = pts[pts.length - 1]
  const segments = []
  for (let i = 0; i < pts.length; i += 1) {
    const cur = pts[i]
    if (i === 0) {
      segments.push(
        `M ${cur.x.toFixed(1)} ${baseline.toFixed(1)} L ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`
      )
      continue
    }
    const prev = pts[i - 1]
    segments.push(
      `L ${cur.x.toFixed(1)} ${prev.y.toFixed(1)} L ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`
    )
  }
  segments.push(
    `L ${last.x.toFixed(1)} ${baseline.toFixed(1)} L ${first.x.toFixed(1)} ${baseline.toFixed(1)} Z`
  )
  return segments.join(' ')
}

/**
 * 是否有可画观测：至少一个小时桶的在线数 > 0。
 *
 * 全 0 有两种成因：设备真的全部离线（应显示"0/8"），或窗口内压根没有上报
 * （`source=snapshot`，此时画 0 线等于编造"一直离线"）。后者一律走空态。
 *
 * @param {Array<object>} points
 * @param {string} source 后端来源标记：metrics / snapshot
 */
export function hasObservation(points, source) {
  if (!Array.isArray(points) || points.length === 0) {
    return false
  }
  if (points.some((p) => Number(p.onlineCount ?? 0) > 0)) {
    return true
  }
  // 全 0：`source=metrics` 说明窗口内确有上报（真实全离线，承认这个 0）；
  // `snapshot` 说明完全没有上报，0 线是编造的，必须走空态。
  return source === 'metrics'
}
