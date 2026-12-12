import { describe, expect, it } from 'vitest'
import { HERO_FORM, profileSeries, selectHeroForm } from '../utils/heroForm.js'
import {
  toCoverageSeries,
  toNormalizedBars,
  toRiskTrendSeries,
  toTodoStatusSeries,
  toWarningTypeBars,
} from '../utils/b1HeroSeries.js'

const NOW = new Date(2026, 11, 12)

describe('B1 前两页主角数据归一化', () => {
  it('Analytics 7 个月计数带月份标签，全零由 HeroChart 判空态', () => {
    const series = toRiskTrendSeries([0, 1, 2, 3, 4, 5, 6], NOW)
    expect(series.map((s) => s.label)).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ])
    expect(selectHeroForm(profileSeries(series))).toBe(HERO_FORM.TREND)
    expect(selectHeroForm(profileSeries(toRiskTrendSeries([0, 0, 0, 0, 0, 0, 0], NOW)))).toBe(
      HERO_FORM.EMPTY
    )
  })

  it('覆盖率序列保持百分比值，不补首尾点', () => {
    expect(toCoverageSeries([88, 92])).toEqual([
      { label: '第1期', value: 88 },
      { label: '第2期', value: 92 },
    ])
    expect(toCoverageSeries(null)).toEqual([])
  })

  it('Workbench 真库 PENDING 单类 → single，demo 四类 → bar', () => {
    const real = toTodoStatusSeries({ PENDING: 4 })
    expect(real).toEqual([{ label: '待处理', category: '待处理', value: 4, status: 'PENDING' }])
    expect(selectHeroForm(profileSeries(real))).toBe(HERO_FORM.SINGLE)

    const demo = toTodoStatusSeries({ PENDING: 12, COMPLETED: 12, CANCELLED: 8, OVERDUE: 8 })
    expect(demo).toHaveLength(4)
    expect(selectHeroForm(profileSeries(demo))).toBe(HERO_FORM.BAR)
  })

  it('未知状态不并进「其他」，计数为 0 的状态不画', () => {
    expect(toTodoStatusSeries({ PENDING: 3, MYSTERY: 0, CANCELLED: 1 })).toEqual([
      { label: '待处理', category: '待处理', value: 3, status: 'PENDING' },
      { label: '已取消', category: '已取消', value: 1, status: 'CANCELLED' },
    ])
  })

  it('条数不得当百分比：8–17 条归一后最高为 100，原值不丢', () => {
    const bars = toNormalizedBars([8, 10, 17], ['8月', '9月', '10月'])
    expect(bars.map((b) => b.pct)).toEqual([47, 59, 100])
    expect(bars.map((b) => b.value)).toEqual([8, 10, 17])
    expect(bars[2].label).toBe('10月')
  })

  it('全 0 序列归一为 0 高，不画假柱', () => {
    expect(toNormalizedBars([0, 0, 0]).map((b) => b.pct)).toEqual([0, 0, 0])
    expect(toNormalizedBars(null)).toEqual([])
  })

  it('预警类型保留后端颜色，空数组不造占位类', () => {
    const bars = toWarningTypeBars([
      { label: '红色预警', value: 3, color: '#e27d5b' },
      { label: '橙色预警', value: 6, color: '#d7a546' },
    ])
    expect(bars).toEqual([
      { label: '红色预警', value: 3, pct: 50, color: '#e27d5b' },
      { label: '橙色预警', value: 6, pct: 100, color: '#d7a546' },
    ])
    expect(toWarningTypeBars([])).toEqual([])
  })
})
