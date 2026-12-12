/**
 * 主角图形的「运行时自适应」规则（规范 §13.8，2026-12-12）。
 *
 * 为什么从「设计期否决」改为「运行时选择」：
 * 设计期只能拿某一天的库里数据做判断，而库是会变的 —— 演示环境要 60+ 设备、
 * 生产初期只有 5 个灾害点。把「不用热力图」写死在页面里，等于让同一份代码
 * 只在一个数据量级下正确。这里把判定抽成纯函数 + 常量表：
 * 页面只给数据，形态由数据量级决定。
 *
 * 规则顺序（自上而下，先命中先用）：
 *   1. 总量 0                    → empty  空态，不画 0 线
 *   2. 时间桶 ≥12 且非零桶 <12   → step   稀疏序列用阶梯，禁止平滑插值
 *   3. 分类 ≥3 且桶 ≥12 且格够大 → heat   二维分布（像素判据见 HERO_HEAT_LIMITS）
 *   4. 分类 ≥3                  → bar    多分类但样本少，条形可读
 *   5. 时间桶 ≥3                 → trend  密集单序列，平滑趋势
 *   6. 其余                      → single 只有一两个数，画图不如写数
 *
 * 规则 2 排在规则 3 前面是刻意的：24 小时里只有 2 小时有事件时，
 * 热力图会得到一张 95% 空白的格子图，比阶梯线更难读。
 *
 * 高度归外壳（2026-12-12 钉死）：--hero-h = clamp(160px, 100dvh - 700px, 240px)
 * 只由视口预算决定，JS 不再按点数/格数分档。形态判定用固定高度预算
 * （HERO_FULL_HEIGHT_BUDGET），与当前容器实测高度无关；唯一例外是矮屏
 * 48px 档（selectHeroForm 的 options.compact），那一级只放 sparkline / bar。
 */

import { toStepArea, toStepPolyline } from './stepTrend.js'

/** 阈值集中一处，测试直接引用，避免文档与代码各写一份数字。 */
export const HERO_THRESHOLDS = Object.freeze({
  /** 规则 A：点位（时间桶 / 空间点）达到这个量级才考虑分布类图形。 */
  densePoints: 20,
  /** 规则 B：分类数达到这个量级才考虑占比 / 分布。 */
  minCategories: 3,
  /** 规则 C：非零桶少于这个数，时序一律阶梯（或柱），禁止平滑插值。 */
  minObservedBuckets: 12,
  /** heat 的最少时间桶：12 桶（24h 窗口按小时）才谈得上「分布」。 */
  heatMinBuckets: 12,
  /** 少于这个桶数，折线本身没有形状，退化为单值。 */
  minTrendPoints: 3,
})

/**
 * 热力格子的可读性下限（像素）。低于这个尺寸，格子只是一片色块，
 * 读数靠猜——所以宁可聚合时间轴，也不许把格子压小。
 */
export const HERO_HEAT_LIMITS = Object.freeze({
  minCellPx: 8,
  minRowPx: 8,
  /** 聚合档位（小时）：先 6h，不够再 12h；再不够也不截断，继续按 12h 聚合 */
  aggregateSteps: Object.freeze([6, 12]),
})

/**
 * 满高预算（px）：形态判定里的「行高 ≥8px」用这个固定值算，不用实测容器高度。
 * 1440×900 下 --hero-h=200px，扣标题 30px 后图形区 ~170px；4 行 heat 每行 ~40px，
 * 远高于 8px 下限——所以形态不受「当前窗口多高」影响，只由数据决定。
 */
export const HERO_FULL_HEIGHT_BUDGET = 170

/** 按可用宽度给出热力列数上限：一个格子至少 8px。 */
export function maxHeatColumns(availableWidthPx) {
  const width = Number(availableWidthPx)
  if (!Number.isFinite(width) || width <= 0) {
    return 0
  }
  return Math.max(1, Math.floor(width / HERO_HEAT_LIMITS.minCellPx))
}

/**
 * 决定热力要多粗的时间聚合。
 *
 * `columnCount` 是原始时间桶数，`availableWidthPx` 是给格子用的可用宽度。
 * 返回值里 `stepHours` 为 null 表示不需要聚合；`columns` 是聚合后的列数。
 * **任何情况下都不截断**——时间轴只能变粗，不能少一段。
 *
 * @returns {{ stepHours: number|null, columns: number, cap: number }}
 */
export function resolveHeatAggregation(columnCount, availableWidthPx) {
  const n = Math.max(0, Math.floor(Number(columnCount) || 0))
  const cap = maxHeatColumns(availableWidthPx)
  if (!cap || n <= cap) {
    return { stepHours: null, columns: n, cap }
  }
  for (const step of HERO_HEAT_LIMITS.aggregateSteps) {
    const columns = Math.ceil(n / step)
    if (columns <= cap) {
      return { stepHours: step, columns, cap }
    }
  }
  // 12h 仍然超限：继续用最粗档聚合（列数不再增长），绝不舍弃时间桶
  const last = HERO_HEAT_LIMITS.aggregateSteps[HERO_HEAT_LIMITS.aggregateSteps.length - 1]
  return { stepHours: last, columns: Math.ceil(n / last), cap }
}

/**
 * 按固定步长把相邻时间桶合并（求和），label 取区间起点。
 *
 * 与 `profileSeries` 同一套入参形状：`{label, value, category?}`。
 * 合并后每个分组保留 `range`（`起–止`），供 tooltip 说明聚合口径。
 */
export function aggregateSeries(series, step) {
  const stepSize = Math.max(1, Math.floor(Number(step) || 1))
  const list = Array.isArray(series) ? series : []
  if (stepSize <= 1) {
    return list
  }

  const order = []
  const seen = new Set()
  for (const item of list) {
    const label = String(item?.label ?? '')
    if (!seen.has(label)) {
      seen.add(label)
      order.push(label)
    }
  }
  const groups = new Map()
  order.forEach((label, index) => {
    const group = Math.floor(index / stepSize)
    if (!groups.has(group)) {
      groups.set(group, [])
    }
    groups.get(group).push(label)
  })
  const labelOf = new Map()
  for (const [, labels] of groups) {
    const start = labels[0]
    const end = labels[labels.length - 1]
    for (const label of labels) {
      labelOf.set(label, { start, range: start === end ? start : `${start}–${end}` })
    }
  }

  const out = []
  const agg = new Map()
  for (const item of list) {
    if (!item) {
      continue
    }
    const value = Number(item.value)
    if (!Number.isFinite(value)) {
      continue
    }
    const mapped = labelOf.get(String(item.label ?? ''))
    if (!mapped) {
      continue
    }
    const category = String(item.category ?? '')
    const key = `${mapped.start}\u0000${category}`
    if (!agg.has(key)) {
      agg.set(key, { label: mapped.start, range: mapped.range, category, value: 0 })
    }
    agg.get(key).value += value
  }
  for (const entry of agg.values()) {
    out.push({ ...entry })
  }
  return out
}

/**
 * 量一下「4 行 × N 列」在当前画布上还读不读得懂。
 *
 * @param {object} profile `profileSeries` 的返回
 * @param {{width?: number, height?: number}} layout 主角区可用像素
 * @returns {{columns: number, rows: number, cellWidth: number, rowHeight: number, fits: boolean}}
 */
export function measureHeatGrid(profile, layout = {}) {
  const columns = Math.max(0, profile.pointCount)
  const rows = Math.max(0, profile.categoryCount)
  const width = Number(layout.width)
  const height = Number(layout.height)
  if (
    !columns ||
    !rows ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { columns, rows, cellWidth: 0, rowHeight: 0, fits: false }
  }
  // 行标签固定 76px，格子之间 2px 间隙
  const usableWidth = Math.max(0, width - 76)
  const usableHeight = Math.max(0, height)
  const cellWidth = usableWidth / columns - 2
  const rowHeight = usableHeight / rows - 3
  return {
    columns,
    rows,
    cellWidth: Number(cellWidth.toFixed(1)),
    rowHeight: Number(rowHeight.toFixed(1)),
    fits: cellWidth >= HERO_HEAT_LIMITS.minCellPx && rowHeight >= HERO_HEAT_LIMITS.minRowPx,
  }
}

export const HERO_FORM = Object.freeze({
  EMPTY: 'empty',
  SINGLE: 'single',
  BAR: 'bar',
  STEP: 'step',
  TREND: 'trend',
  HEAT: 'heat',
})

/**
 * 判定表：`test` 是唯一实现，`condition` 是给人看的同一条规则。
 * 单测遍历 `HERO_RULES` 的顺序断言，规则改了测试就会提醒。
 *
 * 注意 heat 的第四条：2026-12-12 起 heat 不再看「点位 ≥20」，改为
 * 「分类 ≥3 且 时间桶 ≥12 且 单元格够大」（见 HERO_HEAT_LIMITS）。
 * 旧的 20 点阈值把 24h × 4 分类这种**本来画得下**的数据判成热力之外，
 * 于是永远落到条形图——热力成了 8 天以上窗口才有的形态，与「按量级选图」的初衷相反。
 */
export const HERO_RULES = Object.freeze([
  {
    form: HERO_FORM.EMPTY,
    condition: '总量 = 0',
    test: (p) => p.total === 0,
  },
  {
    form: HERO_FORM.STEP,
    condition: '时间桶 ≥ 12 且非零桶 < 12',
    test: (p) =>
      p.pointCount >= HERO_THRESHOLDS.minObservedBuckets &&
      p.nonZeroBuckets < HERO_THRESHOLDS.minObservedBuckets,
  },
  {
    form: HERO_FORM.HEAT,
    condition: '分类 ≥ 3 且 时间桶 ≥ 12 且 单元格宽/高 ≥ 8px',
    test: (p, metrics) =>
      p.categoryCount >= HERO_THRESHOLDS.minCategories &&
      p.pointCount >= HERO_THRESHOLDS.heatMinBuckets &&
      (metrics ? metrics.fits === true : true),
  },
  {
    form: HERO_FORM.BAR,
    condition: '分类 ≥ 3',
    test: (p) => p.categoryCount >= HERO_THRESHOLDS.minCategories,
  },
  {
    form: HERO_FORM.TREND,
    condition: '时间桶 ≥ 3',
    test: (p) => p.pointCount >= HERO_THRESHOLDS.minTrendPoints,
  },
  {
    form: HERO_FORM.SINGLE,
    condition: '兜底：单值 + 文字',
    test: () => true,
  },
])

/**
 * 把原始序列压成判定需要的统计量。
 *
 * 入参 `series` 的每一项：`{ label, value, category? }`
 *   - `label`：横轴位置（`09:00` / `2026-12-11` / 地区名）。**按首次出现顺序**保留，
 *     调用方负责按时间顺序 push（这样跨天也不会被字典序打乱）。
 *   - `category`：可选的第二维（预警等级 / 设备类型）。缺省视为单序列。
 *
 * @param {Array<{label?: string, value?: number, category?: string}>} series
 * @returns {{
 *   labels: string[], categories: string[], totals: number[],
 *   matrix: Map<string, number>, total: number, peak: number,
 *   pointCount: number, categoryCount: number, nonZeroBuckets: number,
 *   minValue: number, maxValue: number
 * }}
 */
export function profileSeries(series) {
  const labels = []
  const categories = []
  const labelIndex = new Map()
  const categoryIndex = new Map()
  const buckets = new Map()

  for (const item of Array.isArray(series) ? series : []) {
    if (!item) {
      continue
    }
    const value = Number(item.value)
    if (!Number.isFinite(value)) {
      continue
    }
    const label = String(item.label ?? '')
    const category = String(item.category ?? '')
    if (!labelIndex.has(label)) {
      labelIndex.set(label, labels.length)
      labels.push(label)
    }
    if (category && !categoryIndex.has(category)) {
      categoryIndex.set(category, categories.length)
      categories.push(category)
    }
    const key = `${label}\u0000${category}`
    buckets.set(key, (buckets.get(key) ?? 0) + value)
  }

  const totals = labels.map(() => 0)
  let total = 0
  let nonZeroBuckets = 0
  let minValue = Number.POSITIVE_INFINITY
  let maxValue = 0
  for (const [key, value] of buckets) {
    const label = key.slice(0, key.indexOf('\u0000'))
    const index = labelIndex.get(label)
    totals[index] += value
    total += value
    if (value > maxValue) {
      maxValue = value
    }
    if (value < minValue) {
      minValue = value
    }
  }
  for (const sum of totals) {
    if (sum > 0) {
      nonZeroBuckets += 1
    }
  }
  // 全 0 时 minValue 仍是 +Infinity，对外的下界交给 0
  const safeMin = Number.isFinite(minValue) ? minValue : 0

  return {
    labels,
    categories,
    totals,
    matrix: buckets,
    total,
    peak: totals.length ? Math.max(...totals) : 0,
    pointCount: labels.length,
    categoryCount: Math.max(1, categories.length),
    nonZeroBuckets,
    minValue: safeMin,
    maxValue,
  }
}

/**
 * 高度归外壳（2026-12-12 钉死口径）。
 *
 * `--hero-h = clamp(160px, 100dvh - 700px, 240px)`，只由视口预算决定；
 * 矮屏（容器高 < 700px）统一 48px 条。JS **不再**按点数/格数给高度分档
 * （旧 full/compact/sparkline 分类已删除），形态与排布只由数据量级决定。
 *
 * 唯一例外就是矮屏 48px 档：那一级只放得下 sparkline（单序列）或 bar（多分类），
 * `selectHeroForm` 传入 `compact: true` 时把 heat 降级为 bar——
 * 这是「画布放不下」而非「数据点少」，与容器高度有关仅此一处，且被明确限定。
 *
 * @param {object} profile `profileSeries` 的返回
 * @param {{fits?: boolean}|null} metrics 像素可读性；heat 用
 * @param {{compact?: boolean}} options `compact` = 矮屏 48px 档
 * @returns {string} HERO_FORM.*
 */
export function selectHeroForm(profile, metrics, options = {}) {
  for (const rule of HERO_RULES) {
    if (!rule.test(profile, metrics)) {
      continue
    }
    const form = rule.form
    // 48px 档只允许 sparkline / bar：热力在矮屏降级为分类条
    if (options.compact && form === HERO_FORM.HEAT) {
      return HERO_FORM.BAR
    }
    return form
  }
  return HERO_FORM.SINGLE
}

/** 斜线（平滑）折线的坐标串与面积路径。 */
function smoothGeometry(points, baseline) {
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const area = `M ${points[0].x.toFixed(1)} ${baseline.toFixed(1)} L ${points
    .map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' L ')} L ${points[points.length - 1].x.toFixed(1)} ${baseline.toFixed(1)} Z`
  return { line, area }
}

/**
 * 时间趋势几何（viewBox 1200×220 与全站主角图一致）。
 *
 * 纵轴取 `domain`：百分比序列给下沿到 100（避免 92%→89% 被 0–100 压平），
 * 计数序列给 0 到峰值。
 *
 * @param {object} profile `profileSeries` 的返回
 * @param {{step?: boolean, domain?: {min?: number, max?: number}}} options
 */
export function buildTrendGeometry(profile, options = {}) {
  const { step = false, domain = {} } = options
  const left = 46
  const right = 18
  const top = 16
  const bottom = 178
  const values = profile.totals
  if (!values.length) {
    return { points: [], line: '', area: '', yTicks: [], xTicks: [], latest: null }
  }
  const lo = Number.isFinite(domain.min) ? Number(domain.min) : 0
  const hi = Number.isFinite(domain.max) ? Number(domain.max) : Math.max(1, profile.peak)
  const span = Math.max(1, hi - lo)
  const gap = values.length > 1 ? (1200 - left - right) / (values.length - 1) : 0
  const points = values.map((value, i) => ({
    x: values.length > 1 ? left + i * gap : (left + 1200 - right) / 2,
    y: bottom - ((value - lo) / span) * (bottom - top),
  }))
  const geometry = step
    ? { line: toStepPolyline(points), area: toStepArea(points, bottom) }
    : smoothGeometry(points, bottom)
  const tickValues = [lo, lo + (hi - lo) / 2, hi]
  const tickEvery = Math.max(1, Math.ceil(values.length / 6))

  return {
    points,
    line: geometry.line,
    area: geometry.area,
    latest: Number(values[values.length - 1].toFixed(1)),
    yTicks: tickValues.map((v) => ({
      label: Number.isInteger(v) ? v : Number(v.toFixed(1)),
      y: bottom - ((v - lo) / span) * (bottom - top),
    })),
    xTicks: profile.labels
      .map((label, i) => ({ label, x: points[i].x, i }))
      .filter((tick) => tick.i % tickEvery === 0 || tick.i === values.length - 1),
  }
}

/** 分类条：按分类汇总（多序列时相加），按最大值归一成百分比。 */
export function buildCategoryBars(profile) {
  const rows = profile.categories.map((category) => {
    let value = 0
    for (const [key, cell] of profile.matrix) {
      if (key.endsWith(`\u0000${category}`)) {
        value += cell
      }
    }
    return { label: category, value }
  })
  if (!rows.length) {
    rows.push({ label: '合计', value: profile.total })
  }
  const max = Math.max(1, ...rows.map((r) => r.value))
  return rows
    .map((r) => ({ ...r, pct: Math.round((r.value / max) * 100) }))
    .sort((a, b) => b.value - a.value)
}

/**
 * 热力矩阵：行 = 分类，列 = 时间桶，值 = 计数。
 * 返回的 `alpha` 已按 0–1 归一，渲染层只管上色。
 */
export function buildHeatMatrix(profile) {
  const max = Math.max(1, profile.maxValue)
  const rows = profile.categories.map((category) => ({
    label: category,
    cells: profile.labels.map((label) => {
      const value = profile.matrix.get(`${label}\u0000${category}`) ?? 0
      return { label, category, value, alpha: Number((value / max).toFixed(2)) }
    }),
  }))
  return { columns: profile.labels, rows, max }
}
