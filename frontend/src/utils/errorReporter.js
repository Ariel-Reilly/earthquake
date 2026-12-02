/**
 * 前端运行时错误上报（轻量自建，零外部依赖）。
 *
 * 背景：项目没有 Sentry DSN，内网/演示环境也不一定能出外网。这里把崩溃信息
 * 打到后端结构化日志（`POST /api/client-errors`），日志采集侧即可告警。
 * 将来接 Sentry，只需替换 {@link send} 的实现，调用点不用改。
 *
 * 三条原则：
 * 1. **上报永不抛错** —— 错误上报自己崩掉会把原始错误信息一起吞掉；
 * 2. **去重** —— 渲染循环里同一错误每秒可触发数十次，5 分钟窗口内只报一次；
 * 3. **截断** —— stack 可能上百 KB，先截断再发，避免把日志管道打满。
 */

const ENDPOINT = '/api/client-errors'
const DEDUPE_WINDOW_MS = 5 * 60 * 1000
const MAX_MESSAGE = 500
const MAX_STACK = 4000

/** 上报开关：`VITE_ERROR_REPORT=off` 可关闭（例如本地调试不想看到网络噪音）。 */
const ENABLED = import.meta.env?.VITE_ERROR_REPORT !== 'off'

/** 去重表：key → 上次上报时间戳。 */
const reported = new Map()

function normalizeError(error) {
  if (error === null || error === undefined) {
    return { message: 'unknown error', stack: '' }
  }
  if (typeof error === 'string') {
    return { message: error, stack: '' }
  }
  const message = error.message ? String(error.message) : String(error)
  const stack = error.stack ? String(error.stack) : ''
  return { message, stack }
}

function truncate(value, max) {
  if (!value) {
    return ''
  }
  return value.length <= max ? value : `${value.slice(0, max)}…(truncated)`
}

function buildPayload(error, source, extra = {}) {
  const { message, stack } = normalizeError(error)
  return {
    source: truncate(source || 'unknown', 40),
    message: truncate(message, MAX_MESSAGE),
    stack: truncate(stack, MAX_STACK),
    url: truncate(typeof window === 'undefined' ? '' : window.location.href, 500),
    component: truncate(extra.component || '', 80),
    // 接口类错误会带 requestId（httpClient 从响应头取回）：
    // 后端据此能直接 grep 出那次请求的完整日志，不需要靠时间戳猜。
    requestId: truncate(extra.requestId || error?.requestId || '', 64),
    // 时间戳给日志侧排序用；服务端也会补自己的接收时间
    clientTime: new Date().toISOString(),
  }
}

function send(payload) {
  if (!ENABLED) {
    return
  }
  try {
    const body = JSON.stringify(payload)
    // 页面正在卸载时 fetch 可能被取消，优先 sendBeacon
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' })
      if (navigator.sendBeacon(ENDPOINT, blob)) {
        return
      }
    }
    if (typeof fetch !== 'function') {
      return
    }
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {
      // 后端不可达时静默：这本身就是"网络抖动"，不该再产生新错误
    })
  } catch {
    // 序列化失败等极端情况，放弃上报
  }
}

/**
 * 上报一个错误。
 *
 * @param {unknown} error 错误对象或字符串
 * @param {string} source 来源标记，如 `vue:render`、`unhandledrejection`、`window:error`
 * @param {{component?: string}} [extra] 附加信息
 * @returns {boolean} 是否真的发出（被去重/关闭时为 false，便于测试断言）
 */
export function reportError(error, source = 'unknown', extra = {}) {
  if (!ENABLED) {
    return false
  }
  const payload = buildPayload(error, source, extra)
  const key = `${payload.source}|${payload.message}|${payload.stack.slice(0, 200)}`
  const now = Date.now()
  const last = reported.get(key)
  if (last !== undefined && now - last < DEDUPE_WINDOW_MS) {
    return false
  }
  reported.set(key, now)
  // 去重表不能无限增长：超过 200 条时清理过期项
  if (reported.size > 200) {
    for (const [k, ts] of reported) {
      if (now - ts >= DEDUPE_WINDOW_MS) {
        reported.delete(k)
      }
    }
  }
  send(payload)
  return true
}

/** 仅供测试：重置去重状态。 */
export function __resetReportedForTest() {
  reported.clear()
}
