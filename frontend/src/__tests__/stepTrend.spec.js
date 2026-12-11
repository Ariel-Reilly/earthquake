import { describe, expect, it } from 'vitest'
import { hasObservation, hourlyPeak, toStepArea, toStepPolyline } from '../utils/stepTrend.js'

describe('hourlyPeak：同小时取峰值', () => {
  it('同一小时多条上报取 onlineCount 最大的一条', () => {
    const rows = [
      { at: '2026-12-11T09:10:00+08:00', hour: 9, onlineCount: 3, onlineRate: 37.5 },
      { at: '2026-12-11T09:40:00+08:00', hour: 9, onlineCount: 6, onlineRate: 75 },
      { at: '2026-12-11T10:05:00+08:00', hour: 10, onlineCount: 4, onlineRate: 50 },
    ]
    const peak = hourlyPeak(rows)
    expect(peak).toHaveLength(2)
    expect(peak[0].onlineCount).toBe(6)
    expect(peak[1].onlineCount).toBe(4)
  })

  it('按时间升序输出，且不修改入参', () => {
    const rows = [
      { at: '2026-12-11T10:00:00+08:00', hour: 10, onlineCount: 1 },
      { at: '2026-12-11T09:00:00+08:00', hour: 9, onlineCount: 2 },
    ]
    const snapshot = JSON.stringify(rows)
    const peak = hourlyPeak(rows)
    expect(peak.map((r) => r.hour)).toEqual([9, 10])
    expect(JSON.stringify(rows)).toBe(snapshot)
  })

  it('空输入返回空数组', () => {
    expect(hourlyPeak([])).toEqual([])
    expect(hourlyPeak(null)).toEqual([])
  })
})

describe('阶梯几何', () => {
  it('step-after：相邻点先水平延伸到下一 x，再垂直变化', () => {
    const line = toStepPolyline([
      { x: 0, y: 10 },
      { x: 10, y: 20 },
    ])
    // 0,10 → 10,10（保持上一小时）→ 10,20
    expect(line).toBe('0.0,10.0 10.0,10.0 10.0,20.0')
  })

  it('单点也返回合法坐标（不产生空串）', () => {
    expect(toStepPolyline([{ x: 5, y: 7 }])).toBe('5.0,7.0')
  })

  it('面积路径从基线起、回基线闭合，且包含阶梯折点', () => {
    const area = toStepArea(
      [
        { x: 0, y: 10 },
        { x: 10, y: 20 },
      ],
      100
    )
    expect(area.startsWith('M 0.0 100.0 L 0.0 10.0')).toBe(true)
    expect(area).toContain('L 10.0 10.0 L 10.0 20.0')
    expect(area.endsWith('L 10.0 100.0 L 0.0 100.0 Z')).toBe(true)
  })
})

describe('hasObservation：全 0 的两种含义', () => {
  it('有非零桶即视为有观测', () => {
    expect(hasObservation([{ onlineCount: 0 }, { onlineCount: 2 }], 'snapshot')).toBe(true)
  })

  it('全 0 且 source=snapshot → 无观测（不许画 0 线）', () => {
    expect(hasObservation([{ onlineCount: 0 }, { onlineCount: 0 }], 'snapshot')).toBe(false)
  })

  it('全 0 但 source=metrics → 真实全离线，允许画 0', () => {
    expect(hasObservation([{ onlineCount: 0 }], 'metrics')).toBe(true)
  })

  it('空序列一律无观测', () => {
    expect(hasObservation([], 'metrics')).toBe(false)
  })
})
