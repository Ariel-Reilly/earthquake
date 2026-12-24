import { describe, expect, it } from 'vitest'
import {
  buildWarningAlerts,
  isActiveMapWarning,
  mergeWarningEvent,
  normalizeMapWarning,
  spreadAlertMarkers,
  warningAlertSub,
} from '../src/utils/warningMap'

describe('warningMap 地图预警点', () => {
  it('收敛 REST/WS 两种字段并转换字符串坐标', () => {
    const row = normalizeMapWarning({
      id: 1,
      warningCode: 'WG-1',
      warningLevel: '橙色预警',
      hazardCode: 'HZ-1',
      triggeredAt: '2026-12-23T03:00:00Z',
      lon: '106.53',
      lat: '29.55',
      triggerValue: 'rainfall_24h=130',
    })
    expect(row.level).toBe('橙色预警')
    expect(row.lon).toBe(106.53)
    expect(row.lat).toBe(29.55)
    expect(row.warningCode).toBe('WG-1')
    expect(isActiveMapWarning(row)).toBe(true)
  })

  it('同一隐患多条预警取最高等级并累计条数，已关闭预警不占用地图', () => {
    const alerts = buildWarningAlerts([
      { id: 1, level: '橙色预警', status: '待确认', hazardCode: 'HZ-1' },
      { id: 2, level: '黄色预警', status: '待确认', hazardCode: 'HZ-1' },
      { id: 3, level: '红色预警', status: '待确认', hazardCode: 'HZ-1' },
      { id: 4, level: '红色预警', status: '已关闭', hazardCode: 'HZ-1' },
      { id: 5, level: '蓝色预警', status: '待确认', hazardCode: 'HZ-2' },
    ])
    expect(alerts.get('HZ-1')).toMatchObject({ severity: 'critical', count: 3 })
    expect(alerts.get('HZ-1').warning.id).toBe(3)
    expect(alerts.get('HZ-2')).toMatchObject({ severity: 'info', count: 1 })
    expect(warningAlertSub(alerts.get('HZ-1'))).toContain('红色警报 ×3')
  })

  it('实时事件按 ID 增量上点、更新等级，关闭后撤点', () => {
    const base = [{ id: 1, level: '黄色预警', status: '待确认', hazardCode: 'HZ-1' }]
    const added = mergeWarningEvent(base, {
      type: 'warning',
      data: { id: 2, level: '红色预警', status: '待确认', hazardCode: 'HZ-2', warningLevel: '红色预警' },
    })
    expect(added).toHaveLength(2)
    expect(added[0].id).toBe(2)

    const upgraded = mergeWarningEvent(added, {
      type: 'warning',
      data: { id: 2, warningLevel: '红色预警', status: '处理中', hazardCode: 'HZ-2' },
    })
    expect(upgraded.find((w) => w.id === 2).status).toBe('处理中')

    const removed = mergeWarningEvent(upgraded, {
      type: 'warning',
      data: { id: 2, warningLevel: '红色预警', status: '已关闭', hazardCode: 'HZ-2' },
    })
    expect(removed).toHaveLength(1)
    expect(removed[0].id).toBe(1)
  })

  it('快照事件直接替换当前预警列表', () => {
    const next = mergeWarningEvent([{ id: 1, level: '红色预警', status: '待确认' }], {
      type: 'snapshot',
      warnings: [{ id: 9, level: '蓝色预警', status: '待确认', hazardCode: 'HZ-9' }],
    })
    expect(next).toHaveLength(1)
    expect(next[0].id).toBe(9)
  })

  it('同一像素附近的预警标记会扇形错开并保留真实锚点', () => {
    const raw = [
      { key: 'a', left: '27.0%', top: '61.6%', alert: { severity: 'warning' } },
      { key: 'b', left: '27.1%', top: '61.4%', alert: { severity: 'critical' } },
      { key: 'c', left: '27.0%', top: '61.7%', alert: { severity: 'info' } },
      { key: 'd', left: '50.0%', top: '30.0%', alert: { severity: 'caution' } },
    ]
    const spread = spreadAlertMarkers(raw)
    const grouped = spread.filter((p) => ['a', 'b', 'c'].includes(p.key))
    const coords = new Set(grouped.map((p) => `${p.left}|${p.top}`))
    expect(coords.size).toBe(3)
    for (const p of grouped) {
      expect(Number.parseFloat(p.anchorLeft)).toBe(27)
      expect(Number.parseFloat(p.anchorTop)).toBe(61.6)
    }
    const critical = grouped.find((p) => p.key === 'b')
    expect(critical.top).toBe('56.2%')
    const untouched = spread.find((p) => p.key === 'd')
    expect(untouched.left).toBe('50.0%')
    expect(untouched.anchorLeft).toBeUndefined()
  })
})