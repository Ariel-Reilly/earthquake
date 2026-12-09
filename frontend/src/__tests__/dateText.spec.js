// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { formatClockText, formatDateText } from '../utils/dateText'

describe('dateText', () => {
  it('ISO 串按本地时区格式化成日期', () => {
    // 12:20Z 在东八区是当天 20:20，日期仍是 12-09
    expect(formatDateText('2026-12-09T12:20:00.009723Z')).toBe('2026/12/9')
  })

  it('ISO 串格式化成时刻', () => {
    const text = formatClockText('2026-12-09T12:20:00.009723Z')
    // 只断言形状，避免不同 ICU 版本下前导零/分隔符差异
    expect(text).toMatch(/^\d{1,2}:\d{2}$/)
    expect(text).not.toMatch(/invalid/i)
  })

  it('undefined / null / 空串一律回退为 —，不产出 Invalid Date', () => {
    for (const value of [undefined, null, '', '   ', Number.NaN]) {
      expect(formatDateText(value)).toBe('—')
      expect(formatClockText(value)).toBe('—')
    }
  })

  it('后端算好的相对时间原样透出', () => {
    expect(formatClockText('8分钟前')).toBe('8分钟前')
    expect(formatDateText('刚刚')).toBe('刚刚')
  })

  it('字面 Invalid Date 被拦住，回退为 —', () => {
    expect(formatDateText('Invalid Date')).toBe('—')
    expect(formatClockText('Invalid Date')).toBe('—')
  })

  it('支持自定义日期格式', () => {
    expect(formatDateText('2026-12-09T12:20:00Z', { month: 'short', day: 'numeric' })).toMatch(/12/)
  })

  it('支持 fallback 覆盖', () => {
    expect(formatDateText(undefined, undefined, '暂无')).toBe('暂无')
  })
})
