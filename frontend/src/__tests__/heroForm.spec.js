import { describe, expect, it } from 'vitest'
import {
  HERO_FORM,
  HERO_HEIGHT_TIER,
  HERO_RULES,
  HERO_SCALE_THRESHOLDS,
  HERO_THRESHOLDS,
  aggregateSeries,
  buildCategoryBars,
  buildHeatMatrix,
  buildTrendGeometry,
  measureHeatGrid,
  profileSeries,
  resolveHeatAggregation,
  resolveHeroScale,
  selectHeroForm,
} from '../utils/heroForm.js'

/** 生成 n 个整点标签，避免测试里手写 24 个字符串。 */
const hours = (n) => Array.from({ length: n }, (_, i) => `${String(i % 24).padStart(2, '0')}:00`)

/** 生成 n 个唯一标签（时间戳序列），用于测「点数分档」——避免 hours 的 i%24 去重。 */
const uniqueLabels = (n) => Array.from({ length: n }, (_, i) => `t${String(i).padStart(4, '0')}`)

/** 单序列：每个小时一个计数。 */
const counts = (values) => values.map((value, i) => ({ label: hours(values.length)[i], value }))

/** 双维序列：labels × categories 的叉积。 */
const grid = (labels, categories, fn) => {
  const out = []
  for (const label of labels) {
    for (const category of categories) {
      const value = fn(label, category)
      if (value > 0) {
        out.push({ label, category, value })
      }
    }
  }
  return out
}

describe('HeroChart 形态选择（§13.8 量级规则）', () => {
  it('规则表顺序固定：empty → step → heat → bar → trend → single', () => {
    expect(HERO_RULES.map((r) => r.form)).toEqual([
      HERO_FORM.EMPTY,
      HERO_FORM.STEP,
      HERO_FORM.HEAT,
      HERO_FORM.BAR,
      HERO_FORM.TREND,
      HERO_FORM.SINGLE,
    ])
    // 每条规则都必须带可读条件，避免以后只改 test 不改文档
    for (const rule of HERO_RULES) {
      expect(rule.condition.length).toBeGreaterThan(2)
    }
  })

  it('全零 → 空态（不画 0 线）', () => {
    const profile = profileSeries(counts(new Array(24).fill(0)))
    expect(profile.total).toBe(0)
    expect(profile.nonZeroBuckets).toBe(0)
    expect(selectHeroForm(profile)).toBe(HERO_FORM.EMPTY)
  })

  it('24 桶但只有 2 个非零 → 阶梯（禁止平滑插值）', () => {
    const values = new Array(24).fill(0)
    values[3] = 2
    values[17] = 1
    const profile = profileSeries(counts(values))
    expect(profile.pointCount).toBe(24)
    expect(profile.nonZeroBuckets).toBe(2)
    expect(selectHeroForm(profile)).toBe(HERO_FORM.STEP)

    const geometry = buildTrendGeometry(profile, { step: true })
    // 24 桶的 step-after：每个桶先水平再跳变 → 2×24-1 = 47 个顶点
    expect(geometry.line.split(' ')).toHaveLength(47)
  })

  it('24 桶 × 4 分类且格子够大 → 热力分布', () => {
    const labels = hours(24)
    const categories = ['红色预警', '橙色预警', '黄色预警', '蓝色预警']
    const profile = profileSeries(
      grid(
        labels,
        categories,
        (label, category) => ((Number(label.slice(0, 2)) + category.length) % 5) + 1
      )
    )
    expect(profile.pointCount).toBe(24)
    expect(profile.categoryCount).toBe(4)
    expect(profile.nonZeroBuckets).toBe(24)
    // 1440 视口主角区实测 ~1058×132：24 列 × 4 行，格子 ~40×30px，可读
    const metrics = measureHeatGrid(profile, { width: 1058, height: 80 })
    expect(metrics.fits).toBe(true)
    expect(selectHeroForm(profile, metrics)).toBe(HERO_FORM.HEAT)

    const heat = buildHeatMatrix(profile)
    expect(heat.rows).toHaveLength(4)
    expect(heat.rows[0].cells).toHaveLength(24)
    expect(Math.max(...heat.rows[0].cells.map((c) => c.alpha))).toBeLessThanOrEqual(1)
  })

  it('24 桶全非零但只有一个分类 → 平滑趋势（不是热力）', () => {
    const profile = profileSeries(counts(Array.from({ length: 24 }, (_, i) => 60 + (i % 7))))
    expect(profile.categoryCount).toBe(1)
    expect(profile.nonZeroBuckets).toBe(24)
    expect(selectHeroForm(profile)).toBe(HERO_FORM.TREND)

    const geometry = buildTrendGeometry(profile)
    // 平滑折线顶点数 = 桶数（与阶梯的 2n-1 区分开）
    expect(geometry.line.split(' ')).toHaveLength(24)
  })

  it('点位 <12 且分类 ≥3 → 分类条（时间桶太少，分布图没信息量）', () => {
    const labels = ['滑坡', '崩塌', '泥石流', '地裂缝', '地面塌陷']
    const profile = profileSeries(labels.map((label) => ({ label, value: 1, category: label })))
    expect(profile.pointCount).toBe(5)
    expect(selectHeroForm(profile)).toBe(HERO_FORM.BAR)

    const bars = buildCategoryBars(profile)
    expect(bars).toHaveLength(5)
    expect(bars[0].pct).toBe(100)
  })

  it('只有一个数 → 单值 + 文字（不硬画图）', () => {
    const profile = profileSeries([{ label: '待处理', value: 4 }])
    expect(selectHeroForm(profile)).toBe(HERO_FORM.SINGLE)
  })

  it('阈值与文档同源：20 / 3 / 12', () => {
    expect(HERO_THRESHOLDS.densePoints).toBe(20)
    expect(HERO_THRESHOLDS.minCategories).toBe(3)
    expect(HERO_THRESHOLDS.minObservedBuckets).toBe(12)
  })
})

describe('「形态 × 高度」二维降级（§13.8 扩展）', () => {
  it('trend/step：≥200 全量、80–200 全量、<80 转 48px sparkline', () => {
    const seq = (n) =>
      Array.from({ length: n }, (_, i) => ({ label: uniqueLabels(n)[i], value: 50 + (i % 10) }))
    // ≥200 全量
    const full = profileSeries(seq(200))
    const fullScale = resolveHeroScale(HERO_FORM.TREND, full)
    expect(fullScale.form).toBe(HERO_FORM.TREND)
    expect(fullScale.tier).toBe(HERO_HEIGHT_TIER.FULL)
    expect(fullScale.collapse).toBeNull()

    // 80–200 全量
    const mid = profileSeries(seq(100))
    const midScale = resolveHeroScale(HERO_FORM.TREND, mid)
    expect(midScale.tier).toBe(HERO_HEIGHT_TIER.FULL)
    expect(midScale.collapse).toBeNull()

    // <80 → sparkline
    const sparse = profileSeries(seq(24))
    const sparseScale = resolveHeroScale(HERO_FORM.TREND, sparse)
    expect(sparseScale.form).toBe(HERO_FORM.TREND)
    expect(sparseScale.tier).toBe(HERO_HEIGHT_TIER.SPARKLINE)
  })

  it('heat 的高度看格子总数：4×24=96 格 → compact，4×96=384 格 → full', () => {
    const cats = ['红', '橙', '黄', '蓝']
    const small = profileSeries(grid(hours(24), cats, () => 1))
    expect(small.pointCount * small.categoryCount).toBe(96)
    expect(resolveHeroScale(HERO_FORM.HEAT, small).tier).toBe(HERO_HEIGHT_TIER.COMPACT)
    expect(resolveHeroScale(HERO_FORM.HEAT, small).collapse).toBeNull()

    const large = profileSeries(grid(uniqueLabels(96), cats, () => 1))
    expect(large.pointCount * large.categoryCount).toBe(384)
    expect(resolveHeroScale(HERO_FORM.HEAT, large).tier).toBe(HERO_HEIGHT_TIER.FULL)
  })

  it('bar：≥200 全分类、80–200 全分类、<80 top3+其他', () => {
    // ≥200 全分类
    const many = profileSeries(
      Array.from({ length: 200 }, (_, i) => ({ label: `分类${i}`, value: 1, category: `分类${i}` }))
    )
    const fullScale = resolveHeroScale(HERO_FORM.BAR, many)
    expect(fullScale.tier).toBe(HERO_HEIGHT_TIER.FULL)
    expect(fullScale.collapse).toBeNull()

    // <80 → top3
    const few = profileSeries(
      ['滑坡', '崩塌', '泥石流', '地裂缝', '地面塌陷'].map((label) => ({
        label,
        value: 1,
        category: label,
      }))
    )
    const sparseScale = resolveHeroScale(HERO_FORM.BAR, few)
    expect(sparseScale.tier).toBe(HERO_HEIGHT_TIER.FULL)
    expect(sparseScale.collapse).toBe('top3')
    expect(sparseScale.foldCount).toBe(5)
  })

  it('empty / single 没有高度概念：恒为 full、不折叠', () => {
    const empty = profileSeries([{ label: 'a', value: 0 }])
    expect(resolveHeroScale(HERO_FORM.EMPTY, empty)).toEqual({
      form: HERO_FORM.EMPTY,
      tier: HERO_HEIGHT_TIER.FULL,
      collapse: null,
      foldCount: 1,
    })
    const single = profileSeries([{ label: '待处理', value: 4 }])
    expect(resolveHeroScale(HERO_FORM.SINGLE, single).tier).toBe(HERO_HEIGHT_TIER.FULL)
  })

  it('二维阈值同源：200 / 80', () => {
    expect(HERO_SCALE_THRESHOLDS.fullPoints).toBe(200)
    expect(HERO_SCALE_THRESHOLDS.sparsePoints).toBe(80)
  })
})

/**
 * 2026-12-12 改写：heat 的判据从「点位 ≥20」换成「分类 ≥3 + 时间桶 ≥12 + 格子 ≥8px」，
 * 列数超出画布容量时按 6h / 12h 聚合，**不截断**。
 * 这三条对应用户点名的验收用例：4×24 出 heat、4×168 触发聚合、4×8 不出 heat。
 */
describe('heat 像素判据与时间聚合', () => {
  const CATS = ['红色预警', '橙色预警', '黄色预警', '蓝色预警']
  /** 1440 视口下的实测主角区（1058×162，扣掉标题 30 与轴 22 后 ≈80 高） */
  const WIDE = { width: 1058, height: 80 }

  it('4×24（24 小时 × 4 等级）在宽屏出 heat，格子 40px 级', () => {
    const series = grid(hours(24), CATS, () => 1)
    const raw = profileSeries(series)
    const agg = resolveHeatAggregation(raw.pointCount, WIDE.width)
    expect(agg.stepHours).toBeNull()
    const profile = profileSeries(raw.stepHours ? aggregateSeries(series, raw.stepHours) : series)
    const metrics = measureHeatGrid(profile, WIDE)
    expect(metrics.cellWidth).toBeGreaterThan(30)
    expect(metrics.rowHeight).toBeGreaterThan(8)
    expect(metrics.fits).toBe(true)
    expect(selectHeroForm(profile, metrics)).toBe(HERO_FORM.HEAT)
    expect(buildHeatMatrix(profile).columns).toHaveLength(24)
  })

  it('4×168（7 天 × 4 等级）超列上限 → 按 6h 聚合成 28 列，时间不丢', () => {
    const labels = uniqueLabels(168)
    const raw = profileSeries(grid(labels, CATS, () => 2))
    expect(raw.pointCount).toBe(168)
    // 1058px / 8px = 132 列上限，168 > 132 → 聚合
    const agg = resolveHeatAggregation(raw.pointCount, WIDE.width)
    expect(agg.stepHours).toBe(6)
    expect(agg.columns).toBe(28)

    const aggregated = aggregateSeries(
      grid(labels, CATS, () => 2),
      6
    )
    const profile = profileSeries(aggregated)
    expect(profile.pointCount).toBe(28)
    // 聚合只改粒度，不改总量：168 × 4 × 2 = 1344
    expect(profile.total).toBe(raw.total)
    expect(profile.total).toBe(1344)
    const metrics = measureHeatGrid(profile, WIDE)
    expect(metrics.fits).toBe(true)
    expect(selectHeroForm(profile, metrics)).toBe(HERO_FORM.HEAT)
  })

  it('4×8（时间桶 <12）不出 heat，退回分类条', () => {
    const raw = profileSeries(grid(hours(8), CATS, () => 1))
    expect(raw.pointCount).toBe(8)
    const metrics = measureHeatGrid(raw, WIDE)
    // 8 列当然放得下，但 8 个时间桶谈不上分布 → 规则先卡时间桶数
    expect(metrics.fits).toBe(true)
    expect(selectHeroForm(raw, metrics)).toBe(HERO_FORM.BAR)
  })

  it('格子压到 8px 以下时同样不出 heat（窄画布 24 列）', () => {
    const profile = profileSeries(grid(hours(24), CATS, () => 1))
    const narrow = measureHeatGrid(profile, { width: 300, height: 80 })
    expect(narrow.cellWidth).toBeLessThan(8)
    expect(narrow.fits).toBe(false)
    expect(selectHeroForm(profile, narrow)).toBe(HERO_FORM.BAR)
  })
})
