// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { formatClockText, formatDateText, formatDateTimeText } from '../utils/dateText'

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

  it('完整日期时间与原生 toLocaleString(hour12:false) 完全一致', () => {
    const samples = [
      '2026-12-09T12:20:00.009723Z',
      '2026-01-01T00:00:00Z',
      '2025-06-30T23:59:59Z',
    ]
    for (const iso of samples) {
      expect(formatDateTimeText(iso)).toBe(new Date(iso).toLocaleString('zh-CN', { hour12: false }))
    }
    // 形状兜底：2026/12/9 20:20:00
    expect(formatDateTimeText(samples[0])).toMatch(/^\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}$/)
  })

  it('时刻支持带秒，且不丢分钟', () => {
    const text = formatClockText('2026-12-09T12:20:30Z', { second: '2-digit' })
    expect(text).toMatch(/^\d{1,2}:\d{2}:\d{2}$/)
  })

  it('完整日期时间的非法值同样回退，不产出 Invalid Date', () => {
    expect(formatDateTimeText(undefined)).toBe('—')
    expect(formatDateTimeText('not-a-date', undefined, '无')).toBe('无')
    expect(formatDateTimeText('Invalid Date')).toBe('—')
  })

  it('自定义 options 保留 2-digit 前导零（个位数小时不会变成 8:05）', () => {
    // 本地时间 2026-03-05 08:05:07，覆盖「白天测不出来」的个位数小时
    const local = new Date(2026, 2, 5, 8, 5, 7)
    const text = formatDateTimeText(local, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    expect(text).toBe(
      local.toLocaleString('zh-CN', {
        hour12: false,
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    )
    expect(text).toContain('08:05')

    expect(formatClockText(local, { second: '2-digit' })).toMatch(/^08:05:07$/)
  })
})
