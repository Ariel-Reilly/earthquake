/**
 * 前端越权 / 不存在页面的客户端留痕。
 *
 * 背景（2026-12-11）：403 整页移除后，越权访问表现为「静默回落角色首页 + 一次提示」。
 * 这对用户友好，但会让越权行为在服务端无迹可寻（后端只记录到达 API 的请求，
 * 没到达的页面跳转它看不到）。本模块补上客户端侧记录，区分两种成因：
 *
 *   - `permission-denied`：路由存在、角色无权 → console.warn + 上报占位 + 自定义事件
 *   - `page-not-found`：路由本身不存在 → console.warn（前缀区分，不触发越权事件）
 *
 * 上报接口：后端当前没有客户端审计入口（`operation_log` 只记写操作），
 * 因此这里**只留占位不发请求**——宁可缺一条记录，也不伪造一个不存在的契约。
 * 接入时在 `send()` 里补 fetch，并保持「失败静默、绝不阻断导航」。
 */

/** 越权事件名：其它模块（如顶部审计面板）可订阅，不必轮询。 */
export const PERMISSION_DENIED_EVENT = 'dg:permission-denied'

/** 上报占位：后端契约就绪后在此发送；现在刻意空实现。 */
function send(record) {
  // 例：navigator.sendBeacon?.('/api/audit/client-denied', JSON.stringify(record))
  void record
}

function emit(name, record) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return
  }
  const EventCtor = typeof CustomEvent === 'function' ? CustomEvent : null
  if (!EventCtor) {
    return
  }
  window.dispatchEvent(new EventCtor(name, { detail: record }))
}

/**
 * 记录一次越权访问（路由存在、角色无权）。
 *
 * @param {{role?: string, target: string, fallback?: string, required?: string|null}} input
 * @returns {object} 记录本体（便于测试与调试复现）
 */
export function recordPermissionDenied({ role, target, fallback, required } = {}) {
  const record = {
    type: 'permission-denied',
    role: role || 'anonymous',
    target: target || '',
    fallback: fallback || '',
    required: required || null,
    at: new Date().toISOString(),
  }
  console.warn('[audit] 越权访问已回落角色首页', record)
  send(record)
  emit(PERMISSION_DENIED_EVENT, record)
  return record
}

/**
 * 记录一次「页面不存在」（与越权区分：这不是权限问题，是地址错了）。
 *
 * @param {{role?: string, target: string}} input
 * @returns {object}
 */
export function recordPageNotFound({ role, target } = {}) {
  const record = {
    type: 'page-not-found',
    role: role || 'anonymous',
    target: target || '',
    at: new Date().toISOString(),
  }
  // eslint 只允许 warn/error：404 也用 warn，但前缀与越权分开，日志里一眼可辨
  console.warn('[audit] 页面不存在', record)
  return record
}
