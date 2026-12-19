/** v7 页面共用的展示格式化：时间、区域、灾种、设备类型、等级。 */

const pad = (n) => String(n).padStart(2, '0')

function toDate(v) {
  if (!v) return null
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v
  const d = new Date(v)
  return isNaN(d.getTime()) ? null : d
}

/** HH:mm */
export function fmtHm(v) {
  const d = toDate(v)
  return d ? pad(d.getHours()) + ':' + pad(d.getMinutes()) : '—'
}

/** HH:mm:ss */
export function fmtHms(v) {
  const d = toDate(v)
  return d ? pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) : '—'
}

/** MM-DD HH:mm */
export function fmtMd(v) {
  const d = toDate(v)
  return d ? pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '—'
}

/** MM-DD HH:mm:ss */
export function fmtMdHms(v) {
  const d = toDate(v)
  return d
    ? pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    : '—'
}

/** YYYY-MM-DD HH:mm */
export function fmtFull(v) {
  const d = toDate(v)
  if (!d) return '—'
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

/** 相对时间：N 分钟前 / N 小时前 / N 天前 */
export function fmtAgo(v, now = Date.now()) {
  const d = toDate(v)
  if (!d) return '—'
  const diff = Math.max(0, now - d.getTime())
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return min + ' 分钟前'
  const h = Math.floor(min / 60)
  if (h < 24) return h + ' 小时前'
  const day = Math.floor(h / 24)
  if (day < 30) return day + ' 天前'
  return Math.floor(day / 30) + ' 个月前'
}

/** 两点间小时数（保留 1 位） */
export function hoursBetween(a, b) {
  const d1 = toDate(a)
  const d2 = toDate(b) || new Date()
  if (!d1) return null
  return Math.max(0, (d2.getTime() - d1.getTime()) / 3600000)
}

export const REGION_NAMES = {
  '500000': '重庆市',
  '500103': '渝中区',
  '500105': '江北区',
  '500106': '沙坪坝区',
  '500108': '南岸区',
  '500109': '北碚区',
  '500110': '万盛经开区',
  '500112': '两江新区',
  '500113': '巴南区',
  '500237': '巫山县',
}

export function regionName(code, fallback = '—') {
  if (!code) return fallback
  return REGION_NAMES[String(code)] || String(code)
}

export const HAZARD_TYPES = {
  landslide: '滑坡',
  collapse: '崩塌',
  flood: '洪涝',
  waterlogging: '内涝',
  debris_flow: '泥石流',
}

export function hazardTypeName(t, fallback = '其他') {
  return t ? HAZARD_TYPES[t] || t : fallback
}

export const DEVICE_TYPES = {
  camera: '视频监控',
  water_level: '水位计',
  crack_meter: '裂缝计',
  inclinometer: '倾角计',
  gnss: 'GNSS 位移站',
  soil_moisture: '土壤含水率仪',
  rain_gauge: '雨量计',
  weather_station: '气象站',
}

export function deviceTypeName(t, fallback = '其他') {
  return t ? DEVICE_TYPES[t] || t : fallback
}

/** 预警等级（中文）→ 一/二/三/四级 + 色调 */
export function warnGrade(level) {
  const l = String(level || '')
  if (l.includes('红')) return { grade: '一级', tone: 'r' }
  if (l.includes('橙')) return { grade: '二级', tone: 'r' }
  if (l.includes('黄')) return { grade: '三级', tone: 'y' }
  if (l.includes('蓝')) return { grade: '四级', tone: 'k' }
  return { grade: l || '—', tone: 'k' }
}

/** 风险等级（中文）→ 色调 */
export function riskTone(level) {
  const l = String(level || '')
  if (l.includes('高') || l.includes('红')) return 'r'
  if (l.includes('中') || l.includes('黄') || l.includes('橙')) return 'y'
  if (l.includes('低') || l.includes('绿')) return 'g'
  return 'k'
}

/** 统一事件状态 → 中文 + 色调 */
export const EVENT_STATE = {
  DETECTED: { label: '待确认', tone: 'y', dot: 'y' },
  CONFIRMING: { label: '确认中', tone: 'i', dot: 'y' },
  CONFIRMED: { label: '已确认', tone: 'g', dot: 'g' },
  WARNING_ISSUED: { label: '已发预警', tone: 'y', dot: 'y' },
  EMERGENCY_ACTIVE: { label: '应急中', tone: 'r', dot: 'r' },
  CLOSED: { label: '已闭环', tone: 'g', dot: 'g' },
  REJECTED: { label: '已驳回', tone: 'k', dot: '' },
}

export function eventStateInfo(state) {
  return EVENT_STATE[state] || { label: state || '—', tone: 'k', dot: '' }
}

/** 设备状态 → 色调 */
export function deviceStateTone(state) {
  if (state === '在线') return 'g'
  if (state === '告警') return 'r'
  if (state === '低电量') return 'y'
  return ''
}

/** 数字千分位 */
export function fmtNum(n, digits = 0) {
  const num = Number(n)
  if (!isFinite(num)) return '—'
  return num.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}