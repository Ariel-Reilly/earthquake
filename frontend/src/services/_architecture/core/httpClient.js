/**
 * HTTP 客户端: 封装 fetch + JWT 注入 + 错误归一化。
 *
 * 用法:
 *   import { request, downloadFile } from '../_architecture/core/httpClient.js';
 *   const data = await request('/hazards');
 *
 * 行为约定:
 *   - 自动从 stores/auth 注入 Authorization header（options.auth=false 时跳过）
 *   - 自动解析 JSON 响应 (payload 期望 { code: 0, data, message })
 *   - 401 状态码自动重定向到登录页 (排除 /auth/* 自身)
 *   - 业务错误统一抛出 createApiError, 由 error.code 判定
 *   - 超时不强制(交给浏览器默认)
 */

import { getAuthToken, redirectToLogin } from '../../../stores/auth.js'
import { API_BASE, getUseBackend } from './runtime.js'
import { createApiError } from './errors.js'

function isBackendCompatibleToken(token) {
  return typeof token === 'string' && token.split('.').length === 3
}

/**
 * 生成请求关联 id。
 *
 * 不用 Math.random：项目有 check:random 门禁（禁止业务代码里的随机兜底），
 * 且 crypto.randomUUID 在浏览器与 jsdom 下都可用。
 */
function newRequestId() {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) {
    return `web-${uuid.replace(/-/g, '').slice(0, 16)}`
  }
  return `web-${Date.now().toString(36)}`
}

/**
 * 构造带 requestId 的 API 错误。
 *
 * requestId 有两个来源：优先用后端回传的响应头（说明后端日志里就是这个值），
 * 没有则用前端自己生成并随请求发出的那个 —— 两者正常情况下相同。
 */
function failWith(message, code, requestId) {
  const error = createApiError(message, code)
  error.requestId = requestId
  return error
}

function authHeader() {
  const token = getAuthToken()
  return isBackendCompatibleToken(token) ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * 本地是否存在「后端可用」的凭据。
 * 若 localStorage 里残留的是 mock 时代的非 JWT token，
 * 它会被 authHeader() 静默丢弃，导致请求裸奔 → 后端返回 403。
 */
function hasBackendCompatibleToken() {
  return isBackendCompatibleToken(getAuthToken())
}

/**
 * 通用 JSON 请求。
 * @param {string} path - 以 / 开头的相对路径 (例: "/hazards")
 * @param {object} options - fetch 选项; body 会被 JSON.stringify,
 *        额外支持 auth:false 表示匿名调用（不注入 Authorization 头）
 * @returns {Promise<any>} 后端 payload.data
 */
export async function request(path, options = {}) {
  const { body, headers: extraHeaders, auth = true, ...rest } = options
  // 每次请求一个关联 id：后端 RequestIdFilter 会沿用它写入日志与响应头，
  // 失败时前端把同一个值报给 /api/client-errors，形成"用户报错 ↔ 后端日志"的对账。
  const requestId = newRequestId()
  const headers = {
    'Content-Type': 'application/json',
    'X-Request-Id': requestId,
    // 匿名接口（注册申请 / 图形验证码）显式传 auth:false，避免把一个可能已过期
    // 或无效的 token 送到后端。后端对这些端点是 permitAll，带不带头都能过，
    // 但不带更干净，也不会因为坏 token 触发一次无意义的鉴权失败。
    ...(auth ? authHeader() : {}),
    ...(extraHeaders ?? {}),
  }
  const init = {
    // 统一禁用浏览器/HTTP 缓存,确保每次进入页面或参数变化时拿到最新数据。
    // 否则用户在各页面间跳转时,会因为 fetch 默认缓存导致"需要手动刷新"。
    cache: 'no-store',
    headers,
    credentials: 'include',
    ...rest,
  }
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }
  const response = await fetch(`${API_BASE}${path}`, init)
  const payload = await response.json().catch(() => null)
  const traceId = response.headers.get('X-Request-Id') || requestId

  if (response.status === 401 && !path.startsWith('/auth/')) {
    redirectToLogin()
    throw failWith(payload?.message || '登录已过期,请重新登录', '401', traceId)
  }

  // 403 的两种成因必须区分，否则用户会卡在「请求失败:403」上无法自救：
  //   a) 未携带凭据 / 凭据格式不被后端接受 → 应清凭据并回登录页；
  //   b) 已认证但权限不足（角色不含该 permission）→ 属业务拒绝，不应踢出登录。
  // 判据：本地是否存在后端可用的 JWT。存在则说明是 (b)，保留会话。
  if (response.status === 403 && !path.startsWith('/auth/')) {
    if (!hasBackendCompatibleToken()) {
      redirectToLogin()
      throw failWith('登录凭据已失效,请重新登录', '403', traceId)
    }
    throw failWith(payload?.message || '当前账号无权访问该资源', '403', traceId)
  }

  if (!response.ok || payload?.code !== 0) {
    throw failWith(
      payload?.message || `请求失败:${response.status}`,
      String(response.status),
      traceId
    )
  }
  return payload?.data
}

/**
 * 触发浏览器下载后端生成的二进制文件 (xlsx 等)。
 * 后端导出接口返回附件流 (ExcelExportService), 不能走 request() 的 JSON 解析。
 *
 * @param {string} path - 以 / 开头的相对路径
 * @param {string} fileName - 下载文件名
 */
export async function downloadFile(path, fileName) {
  if (!getUseBackend()) {
    throw createApiError('导出需要后端服务。请启动后端后重试。', 'BACKEND_REQUIRED')
  }
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: authHeader(),
    credentials: 'include',
  })
  if (response.status === 401) {
    redirectToLogin()
    throw createApiError('登录已过期,请重新登录', '401')
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw createApiError(payload?.message || `导出失败:${response.status}`, String(response.status))
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  return { downloaded: true, fileName }
}
