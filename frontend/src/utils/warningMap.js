/**
 * 预警 → 地图灾害点标记 的共享聚合逻辑。
 *
 * 三处地图（指挥态势 / 应急处置 / 预警影响范围）共用同一套等级与状态口径：
 *   - 只有仍然活跃的预警才出现在地图上（关闭/解除后标记同步消失）
 *   - 同一灾害点存在多条预警时，按最高等级着色并显示条数
 *   - 兼容 REST WarningDto（level / lon / lat）与 WS WarningEvent（warningLevel）
 */
import { ALARM_SEVERITY, severityFromLevel, severityLabelOf } from './alarmWarning'

const SEVERITY_RANK = {
  [ALARM_SEVERITY.CRITICAL]: 3,
  [ALARM_SEVERITY.WARNING]: 2,
  [ALARM_SEVERITY.CAUTION]: 1,
  [ALARM_SEVERITY.INFO]: 0,
}

/** 已结束的预警不再占用地图标记 */
const CLOSED_STATUS = /已关闭|已解除|已忽略|已驳回|已撤销|已取消|CLOSED|RESOLVED|DISMISSED/i

function toCoord(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function timeOf(warning) {
  const t = Date.parse(warning?.triggeredAt || warning?.updatedAt || '')
  return Number.isFinite(t) ? t : 0
}

export function isActiveMapWarning(warning) {
  if (!warning || typeof warning !== 'object') return false
  return !CLOSED_STATUS.test(String(warning.status ?? ''))
}

/** 收敛 REST / WS 两种预警字段，保证地图侧能拿到等级、隐患编号与坐标 */
export function normalizeMapWarning(raw) {
  const w = raw || {}
  const level = w.level ?? w.warningLevel ?? w.warning_level ?? w.riskLevel ?? ''
  return {
    ...w,
    id: w.id,
    warningCode: w.warningCode ?? w.warningNo ?? w.bizNo ?? '',
    level,
    title: w.title ?? w.name ?? w.warningTitle ?? w.ruleName ?? '灾害预警',
    desc: w.desc ?? w.message ?? '',
    status: w.status ?? '待确认',
    hazardCode: w.hazardCode ?? w.hazard_code ?? '',
    ruleCode: w.ruleCode ?? '',
    triggerValue: w.triggerValue ?? '',
    triggeredAt: w.triggeredAt ?? w.time ?? null,
    lon: toCoord(w.lon ?? w.longitude),
    lat: toCoord(w.lat ?? w.latitude),
  }
}

/**
 * 把活跃预警按灾害点聚合。
 *
 * @param {Array<object>} rows REST 或 WS 预警
 * @returns {Map<string, {key:string,severity:string,count:number,warning:object,warnings:object[]}>}
 */
export function buildWarningAlerts(rows) {
  const alerts = new Map()
  for (const raw of rows || []) {
    const warning = normalizeMapWarning(raw)
    if (!isActiveMapWarning(warning)) continue
    const key = warning.hazardCode || (warning.id != null ? `W:${warning.id}` : '')
    if (!key) continue
    const severity = severityFromLevel(warning.level) || ALARM_SEVERITY.INFO
    const prev = alerts.get(key)
    if (!prev) {
      alerts.set(key, { key, severity, count: 1, warning, warnings: [warning] })
      continue
    }
    prev.count += 1
    prev.warnings.push(warning)
    const stronger = SEVERITY_RANK[severity] > SEVERITY_RANK[prev.severity]
    const sameButNewer = SEVERITY_RANK[severity] === SEVERITY_RANK[prev.severity] && timeOf(warning) > timeOf(prev.warning)
    if (stronger || sameButNewer) {
      prev.severity = severity
      prev.warning = warning
    }
  }
  return alerts
}

/**
 * 沙盘点（SBOX）或相邻隐患在 27%–68% 的窄带里可能投影到同一像素，
 * 直接叠放会互相遮挡。这里把距离过近的预警标记沿小椭圆扇出，
 * 同时保留真实锚点（anchorLeft/anchorTop）供地图画定位点。
 *
 * @param {Array<object>} points 已带 left/top 百分比与 alert 字段的点位
 * @returns {Array<object>} 调整后的新数组
 */
export function spreadAlertMarkers(points) {
  const list = (points || []).map((p) => ({ ...p }))
  const groups = []
  for (const p of list) {
    if (!p.alert) continue
    const x = Number.parseFloat(p.left)
    const y = Number.parseFloat(p.top)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    let group = groups.find((g) => Math.abs(g.x - x) <= 3.4 && Math.abs(g.y - y) <= 6)
    if (!group) {
      group = { x, y, left: p.left, top: p.top, items: [] }
      groups.push(group)
    }
    group.items.push(p)
  }
  const fixedOffsets = {
    2: [
      [-3.2, 0],
      [3.2, 0],
    ],
    3: [
      [0, -5.4],
      [2.9, 2.7],
      [-2.9, 2.7],
    ],
  }
  for (const group of groups) {
    if (group.items.length < 2) continue
    group.items.sort((a, b) => SEVERITY_RANK[b.alert.severity] - SEVERITY_RANK[a.alert.severity])
    const n = group.items.length
    const offsets =
      fixedOffsets[n] ||
      Array.from({ length: n }, (_, i) => {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
        return [Math.cos(angle) * 3.2, Math.sin(angle) * 5.4]
      })
    group.items.forEach((p, i) => {
      const [dx, dy] = offsets[i]
      p.left = (group.x + dx).toFixed(1) + '%'
      p.top = (group.y + dy).toFixed(1) + '%'
      p.anchorLeft = group.left
      p.anchorTop = group.top
    })
  }
  return list
}

/** 地图标记副标题：最高等级 + 多条计数 + 触发值 */
export function warningAlertSub(alert) {
  if (!alert) return ''
  const count = alert.count > 1 ? ` ×${alert.count}` : ''
  const value = alert.warning?.triggerValue ? ` · ${alert.warning.triggerValue}` : ''
  return `${severityLabelOf(alert.severity)}${count}${value}`
}

/**
 * 在实时事件中更新一份预警列表（就地替换数组引用，保证 computed 触发）。
 * 返回新数组；没有相关事件时返回原数组。
 */
export function mergeWarningEvent(current, payload) {
  if (!payload || typeof payload !== 'object') return current
  if (Array.isArray(payload.warnings)) {
    return payload.warnings
  }
  if (payload.type === 'warning' && payload.data) {
    const row = normalizeMapWarning(payload.data)
    const idKey = row.id != null ? `id:${row.id}` : row.warningCode ? `code:${row.warningCode}` : ''
    if (!idKey) return current
    const idx = (current || []).findIndex((item) => {
      const w = normalizeMapWarning(item)
      return (w.id != null && String(w.id) === String(row.id)) || (row.warningCode && w.warningCode === row.warningCode)
    })
    if (!isActiveMapWarning(row)) {
      return idx >= 0 ? current.filter((_, i) => i !== idx) : current
    }
    if (idx >= 0) {
      const next = current.slice()
      next[idx] = { ...current[idx], ...row }
      return next
    }
    return [row, ...(current || [])]
  }
  return current
}