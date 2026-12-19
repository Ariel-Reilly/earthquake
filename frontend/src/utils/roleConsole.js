/** 角色控制台共享的数据整理工具（全部基于真实接口返回，不造假数据）。 */

export function rowsOf(data) {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.records)) return data.records
  if (Array.isArray(data?.items)) return data.items
  if (Array.isArray(data?.list)) return data.list
  if (data && typeof data === 'object' && (data.title || data.taskCode || data.warningCode)) return [data]
  return []
}

export function safeLoad(promise, fallback) {
  return Promise.resolve(promise).catch(() => fallback)
}

export function textOf(value, fallback = '—') {
  if (value === null || value === undefined || value === '') return fallback
  return String(value)
}

export function fmtDate(value, withTime = true) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const pad = (n) => String(n).padStart(2, '0')
  const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return withTime ? `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}` : date
}

export function fmtUptime(seconds) {
  const n = Number(seconds) || 0
  if (n < 60) return `${n}s`
  if (n < 3600) return `${Math.floor(n / 60)}m`
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  return `${h}h ${m}m`
}

export function normalizedRole(value) {
  return String(value || '').trim().toLowerCase().replace(/_/g, '-')
}

export function statusTone(text) {
  const s = String(text || '')
  if (/待|未|离线|异常|失败|草稿|拒绝|悬挂|阻塞/.test(s)) return 'amber'
  if (/关闭|已|在线|正常|成功|完成|启用|连接|CONNECTED|ONLINE/.test(s)) return 'green'
  if (/紧急|严重|红|危险|故障/.test(s)) return 'red'
  if (/蓝|信息|提示/.test(s)) return 'blue'
  return 'dim'
}

export function stateLabel(state) {
  const map = {
    DETECTED: '已发现',
    CONFIRMING: '确认中',
    CONFIRMED: '已确认',
    REJECTED: '已驳回',
    TRANSFERRED: '已转派',
  }
  return map[state] || textOf(state)
}