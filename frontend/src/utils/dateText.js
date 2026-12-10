/**
 * 时间/日期文本格式化。
 *
 * 存在意义：项目里多处直接写 `new Date(x).toLocaleDateString()`，
 * 一旦后端字段名对不上（例如审批返回 submittedAt、界面读 createdAt），
 * `new Date(undefined)` 会**静默**渲染成 "Invalid Date" —— 既不报错也不进监控，
 * 只有人工看见才发现。这类失败必须在格式化层拦住。
 *
 * 行为：
 *  - 合法时间值（Date / ISO 串 / 时间戳）→ 按本地时区格式化
 *  - 非空且不是合法时间的文本（如后端算好的 "8分钟前"、"刚刚"）→ 原样返回
 *  - 其余（null / undefined / 空串 / NaN）→ 返回 fallback（默认 "—"）
 */

const INVALID_DATE_TEXT = /^invalid date$/i

/**
 * 可以直接透出的文本型时间：后端算好的相对时间，或中文口语日期。
 * 判据取「白名单 + 必须含数字」——只放行看起来真的是时间的字符串，
 * 避免把 `not-a-date`、`abc` 这类脏数据当成可展示文案。
 */
const PASS_THROUGH_TEXT = /^(刚刚|刚刚更新|今天|昨天|前天)$/

function toValidDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === 'number') {
    const fromNumber = new Date(value)
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) {
      return null
    }
    const parsed = new Date(text)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return null
}

function format(value, kind, options, fallback) {
  const date = toValidDate(value)
  if (date) {
    if (kind === 'date') {
      return date.toLocaleDateString('zh-CN', options)
    }
    if (kind === 'time') {
      return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', ...options })
    }
    // 24 小时制与项目里原有的 `toLocaleString('zh-CN', { hour12: false })` 保持一致
    return date.toLocaleString('zh-CN', { hour12: false, ...options })
  }
  // 后端已按人话算好的相对时间（"8分钟前" / "刚刚"）原样透出，不当成错误；
  // 不含数字且不在白名单里的字符串视为脏数据，回退 fallback。
  if (typeof value === 'string') {
    const text = value.trim()
    if (text && !INVALID_DATE_TEXT.test(text) && (PASS_THROUGH_TEXT.test(text) || /\d/.test(text))) {
      return text
    }
  }
  return fallback
}

/** 日期：2026/12/9（或传 options 覆盖，如 { month: 'short', day: 'numeric' }） */
export function formatDateText(value, options, fallback = '—') {
  return format(value, 'date', options, fallback)
}

/** 时刻：20:20（传 { second: '2-digit' } 可带秒） */
export function formatClockText(value, options, fallback = '—') {
  return format(value, 'time', options, fallback)
}

/** 日期 + 时刻：2026/12/9 20:20:30（24 小时制，等同原 toLocaleString + hour12:false） */
export function formatDateTimeText(value, options, fallback = '—') {
  return format(value, 'datetime', options, fallback)
}
