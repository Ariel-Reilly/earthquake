/**
 * HTTP 客户端: 封装 fetch + JWT 注入 + 错误归一化 + 请求级 SWR 缓存。
 *
 * 用法:
 *   import { request, downloadFile } from '../_architecture/core/httpClient.js';
 *   const data = await request('/hazards');
 *   const fresh = await request('/hazards', { cache: false }); // 绕过缓存
 *
 * 行为约定:
 *   - 自动从 stores/auth 注入 Authorization header（options.auth=false 时跳过）
 *   - 自动解析 JSON 响应 (payload 期望 { code: 0, data, message })
 *   - 401 状态码自动重定向到登录页 (排除 /auth/* 自身)
 *   - 业务错误统一抛出 createApiError, 由 error.code 判定
 *   - 超时不强制(交给浏览器默认)
 *
 * 缓存约定（见 requestCache.js）:
 *   - 仅 GET 默认启用；`cache: false` / `cache: 'no-store'` 可逐条关闭，关闭后
 *     既不走缓存也不做 in-flight 去重（保证"强制刷新"语义）
 *   - 实时/轮询类端点（/dashboard、/system、viewport、confirmation/queue 等）在
 *     NEVER_CACHE 里默认关闭：这些接口被定时器周期调用，缓存会让轮询永远落后一拍
 *   - 带 AbortSignal 的请求不缓存（保持调用方原有的取消语义）
 *   - 写操作成功后按资源失效相关 GET 缓存；登出/切用户（token 变化）清空全部缓存
 *   - 错误响应绝不缓存；requestId/traceId 语义与缓存开启前完全一致
 */

import { getAuthToken, redirectToLogin } from '../../../stores/auth.js'
import { API_BASE, getUseBackend, subscribeRuntime } from './runtime.js'
import { createApiError } from './errors.js'
import {
  buildCacheKey,
  clearRequestCache,
  dedupeInFlight,
  invalidateCacheForWrite,
  lookupCache,
  setCacheOwner,
  storeCache,
} from './requestCache.js'

/**
 * 默认不缓存的端点前缀：被定时器/实时通道周期性驱动的接口。
 * 这些接口缓存后会出现"轮询永远比后端慢一个 TTL"的假死，因此宁可多一次往返。
 */
const NEVER_CACHE_PREFIXES = [
  '/auth',
  '/system',
  '/dashboard',
  '/realtime',
  '/sentinel',
  '/event',
  '/emergency',
  '/personnel',
  '/confirmation/queue',
  '/messages',
  '/notifications',
]

/**
 * 默认不缓存的路径片段（按路径段精确匹配，不用 includes —— 否则 '/design'
 * 会被 '/sign' 这类子串误伤）。
 */
const NEVER_CACHE_SEGMENTS = new Set([
  'viewport',
  'preview',
  'runtime',
  'execution-log',
  'sign',
])

function isBackendCompatibleToken(token) {
  return typeof token === 'string' && token.split('.').length === 3
}

function isCacheablePath(path) {
  const basePath = String(path ?? '').split('?')[0]
  const excluded = NEVER_CACHE_PREFIXES.some(
    (prefix) => basePath === prefix || basePath.startsWith(`${prefix}/`)
  )
  if (excluded) {
    return false
  }
  const segments = basePath.split('/').filter(Boolean)
  return !segments.some((segment) => NEVER_CACHE_SEGMENTS.has(segment))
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

/** 读取当前身份令牌；读取失败（例如无 active pinia）时按匿名处理。 */
function currentToken() {
  try {
    return getAuthToken() ?? null
  } catch (_e) {
    return null
  }
}

/**
 * 深拷贝一份响应数据再交给调用方。
 *
 * 缓存条目会被多个页面/多次读取共享；如果某个页面就地 sort / 改字段，
 * 会污染缓存（历史实现每次 fetch 都解析出全新对象，不存在这个共享问题）。
 * 这里读缓存和读 in-flight 结果时各发一份拷贝，保持与"每次都是新对象"一致。
 */
function cloneValue(value) {
  if (value === null || typeof value !== 'object') {
    return value
  }
  try {
    return typeof structuredClone === 'function'
      ? structuredClone(value)
      : JSON.parse(JSON.stringify(value))
  } catch (_e) {
    return value
  }
}

function isFormDataBody(body) {
  return typeof FormData !== 'undefined' && body instanceof FormData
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
 * 真正发出一次请求并归一化结果（不含任何缓存逻辑）。
 * @param {string} path - 以 / 开头的相对路径 (例: "/hazards")
 * @param {{body?: *, extraHeaders?: object, auth?: boolean, rest?: object}} requestOptions
 * @returns {Promise<any>} 后端 payload.data
 */
async function performRequest(path, requestOptions) {
  const { body, extraHeaders, auth = true, rest = {} } = requestOptions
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
    // 凭据已失效：缓存里可能还是上一个会话的数据，必须整体作废后再回登录页。
    clearRequestCache()
    redirectToLogin()
    throw failWith(payload?.message || '登录已过期,请重新登录', '401', traceId)
  }

  // 403 的两种成因必须区分，否则用户会卡在「请求失败:403」上无法自救：
  //   a) 未携带凭据 / 凭据格式不被后端接受 → 应清凭据并回登录页；
  //   b) 已认证但权限不足（角色不含该 permission）→ 属业务拒绝，不应踢出登录。
  // 判据：本地是否存在后端可用的 JWT。存在则说明是 (b)，保留会话。
  if (response.status === 403 && !path.startsWith('/auth/')) {
    if (!hasBackendCompatibleToken()) {
      clearRequestCache()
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
 * 发请求并把成功结果写入缓存。
 * 身份在请求飞行期间若发生变化（登出/切用户），丢弃这次回写，避免旧账号数据
 * 进入新账号的缓存。
 */
async function fetchAndCache(key, path, requestOptions, ownerToken, ttlMs) {
  const data = await performRequest(path, requestOptions)
  if (currentToken() === ownerToken) {
    storeCache(key, data, { path, method: 'GET', ttlMs })
  }
  return data
}

/**
 * 后台静默刷新（stale-while-revalidate 的 revalidate 半程）。
 * 失败不向上抛：旧值已经返回给页面，下一次显式请求会暴露真实错误。
 */
function revalidate(key, path, requestOptions, ownerToken, ttlMs) {
  dedupeInFlight(key, () => fetchAndCache(key, path, requestOptions, ownerToken, ttlMs)).catch(
    () => {
      /* 静默刷新失败：保留旧值 */
    }
  )
}

/**
 * 通用 JSON 请求。
 * @param {string} path - 以 / 开头的相对路径 (例: "/hazards")
 * @param {object} options - fetch 选项; body 会被 JSON.stringify,
 *        额外支持:
 *          auth:false   表示匿名调用（不注入 Authorization 头）
 *          cache:false  或 cache:'no-store' 表示该请求不走缓存（也不做并发去重）
 *          cacheTtl:ms  单条请求的缓存 TTL 覆盖
 * @returns {Promise<any>} 后端 payload.data
 */
export async function request(path, options = {}) {
  const {
    body,
    headers: extraHeaders,
    auth = true,
    cache: cacheOption,
    cacheTtl,
    ...rest
  } = options
  const method = String(rest.method ?? 'GET').toUpperCase()
  const ownerToken = currentToken()

  // 身份隔离：登出 / 切换用户后 token 变化 → 立刻清空全部缓存，
  // 保证下一个账号不会读到上一个账号的列表/详情/权限数据。
  setCacheOwner(ownerToken)

  const isGet = method === 'GET'
  const cacheOptOut = cacheOption === false || cacheOption === 'no-store' || cacheOption === 'no-cache'
  const cacheEnabled =
    isGet &&
    !cacheOptOut &&
    rest.signal === undefined &&
    !isFormDataBody(body) &&
    isCacheablePath(path)

  if (!cacheEnabled) {
    const data = await performRequest(path, { body, extraHeaders, auth, rest })
    // 写操作成功：失效相关 GET 缓存（失败已在上面抛错，不会走到这里）
    if (!isGet) {
      invalidateCacheForWrite(method, path)
    }
    return data
  }

  const key = buildCacheKey(method, path, body)
  const cached = lookupCache(key)

  if (cached.state === 'fresh') {
    // TTL 内：直接回缓存，零网络往返（切页/回退筛选条件"秒出"的来源）
    return cloneValue(cached.value)
  }

  if (cached.state === 'stale') {
    // 已过期但仍有旧值：先出旧值让页面立即可交互，后台静默刷新。
    revalidate(key, path, { body, extraHeaders, auth, rest }, ownerToken, cacheTtl)
    return cloneValue(cached.value)
  }

  // 未命中：同键并发只发一次，所有调用方共享同一个 Promise
  const shared = dedupeInFlight(key, () =>
    fetchAndCache(key, path, { body, extraHeaders, auth, rest }, ownerToken, cacheTtl)
  )
  return cloneValue(await shared)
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
    clearRequestCache()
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

// 运行模式切换（backend ↔ mock）：两种模式下的数据来源不同，缓存必须整体作废，
// 否则切回后端后 30s 内还会继续展示 mock 数据。
subscribeRuntime(() => {
  clearRequestCache()
})

// 多标签页场景：另一个标签页登出/换号会改写 localStorage 里的 token/user，
// 本标签页收到 storage 事件后清空缓存（本标签页自身身份的切换由 setCacheOwner 兜底）。
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    const key = event?.key
    if (key && key !== 'disasterguard_token' && key !== 'disasterguard_user') {
      return
    }
    clearRequestCache()
  })
}
