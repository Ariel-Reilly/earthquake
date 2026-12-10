/**
 * 请求级 SWR 缓存：in-flight 去重 + 短 TTL + stale-while-revalidate。
 *
 * 目标：路由切换 / 分页回退到已看过的筛选条件时，**先出已看过的数据**，
 * 不再让用户等一串串行接口；同时用"后台静默刷新"保证数据不被冻住。
 *
 * 设计要点：
 *   - 键 = 方法 + 规范化 URL（query 参数排序）+ 规范化 body（JSON 键排序）
 *   - 命中：TTL 内直接回旧值；超过 TTL 但未超过 staleMax 时**先回旧值**，
 *     并 kick 一次后台刷新（stale-while-revalidate），下一次读就是新数据
 *   - 超过 staleMax（默认 2 分钟）视为未命中，宁可等一次网络也不展示过期数据
 *   - in-flight 去重：同键并发只真正发一次请求，共享同一个 Promise
 *   - 容量：LRU 上限 100 条，超出后淘汰最久未使用
 *   - 失效：写操作按"资源 + 关联资源"失效；身份变化（登出 / 切用户 / token 变更）
 *     和运行模式切换（backend ↔ mock）清空全部缓存
 *   - 错误不缓存：只有成功结果才会写入（调用方只在 fetch 成功后 storeCache）
 *
 * 本模块不依赖 Vue / fetch / window，纯内存 + 纯函数键构造，可在 node 下直接单测。
 */

/** 默认 TTL：30s 内命中直接回缓存，不产生任何网络往返。 */
const DEFAULT_TTL_MS = 30_000
/** 过期后仍可作为"先出旧值"的宽限上限；超过则视为未命中，避免展示陈旧数据。 */
const DEFAULT_STALE_MAX_MS = 120_000
/** LRU 容量上限，防止长时间挂机把内存吃光。 */
const DEFAULT_MAX_ENTRIES = 100

const now = () => Date.now()

/** 缓存条目：key -> { value, storedAt, expiresAt, staleUntil, path, basePath, method } */
const entries = new Map()
/** 正在飞行中的请求：key -> Promise（同键并发共享） */
const inFlight = new Map()

const maxEntries = DEFAULT_MAX_ENTRIES
/** 当前缓存归属身份（auth token 快照，仅用于判断是否切换用户；不落盘、不外泄）。 */
let owner = null

/**
 * 确定性序列化：对象键排序、数组保序。同一份语义等价的数据必须得到同一个键，
 * 否则 body 对象键顺序不同就会击穿去重与缓存。
 */
function stableStringify(value) {
  if (value === undefined) {
    return 'undefined'
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`
  }
  const keys = Object.keys(value).sort()
  const body = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')
  return `{${body}}`
}

/**
 * 规范化 URL：拆出 query 后按 key/value 排序再拼回。
 * `/hazards?b=2&a=1` 与 `/hazards?a=1&b=2` 必须同键。
 */
function canonicalizeUrl(path) {
  const raw = String(path ?? '')
  const queryIndex = raw.indexOf('?')
  if (queryIndex === -1) {
    return raw
  }
  const base = raw.slice(0, queryIndex)
  let params
  try {
    params = new URLSearchParams(raw.slice(queryIndex + 1))
  } catch (_e) {
    return raw
  }
  const pairs = [...params.entries()]
  pairs.sort((a, b) => {
    if (a[0] !== b[0]) {
      return a[0] < b[0] ? -1 : 1
    }
    if (a[1] !== b[1]) {
      return a[1] < b[1] ? -1 : 1
    }
    return 0
  })
  const sorted = new URLSearchParams()
  pairs.forEach(([key, value]) => sorted.append(key, value))
  const query = sorted.toString()
  return query ? `${base}?${query}` : base
}

/** 规范化 body：字符串按 JSON 解析后排序；解析失败退化为 trim 后的原文。 */
function canonicalizeBody(body) {
  if (body === undefined || body === null) {
    return ''
  }
  if (typeof body === 'string') {
    const text = body.trim()
    if (!text) {
      return ''
    }
    try {
      return stableStringify(JSON.parse(text))
    } catch (_e) {
      return text
    }
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // FormData 的键值无法稳定序列化（File 内容不参与），不进入缓存键。
    return '[formdata]'
  }
  return stableStringify(body)
}

/**
 * 构造缓存键。
 * @param {string} method HTTP 方法
 * @param {string} path 请求路径（可含 query）
 * @param {*} [body] 请求体
 * @returns {string}
 */
export function buildCacheKey(method, path, body) {
  const verb = String(method || 'GET').toUpperCase()
  return `${verb} ${canonicalizeUrl(path)} ${canonicalizeBody(body)}`.trim()
}

/**
 * 查询缓存。
 * @returns {{state: 'fresh'|'stale'|'miss', value?: *}}
 *   fresh: TTL 内，可直接返回；stale: 已过期但可先回旧值；miss: 没有可用条目
 */
export function lookupCache(key) {
  const entry = entries.get(key)
  if (!entry) {
    return { state: 'miss' }
  }
  const ts = now()
  // LRU 提升：读过的条目移到队尾，淘汰时先淘汰队首（最久未使用）。
  entries.delete(key)
  entries.set(key, entry)
  if (ts < entry.expiresAt) {
    return { state: 'fresh', value: entry.value }
  }
  if (ts < entry.staleUntil) {
    return { state: 'stale', value: entry.value }
  }
  entries.delete(key)
  return { state: 'miss' }
}

/**
 * 写入缓存（仅成功结果）。
 * @param {string} key
 * @param {*} value 已解包的成功数据
 * @param {{path?: string, method?: string, ttlMs?: number, staleMaxMs?: number}} [meta]
 */
export function storeCache(key, value, meta = {}) {
  const ts = now()
  const ttlMs =
    Number.isFinite(meta.ttlMs) && meta.ttlMs > 0 ? meta.ttlMs : DEFAULT_TTL_MS
  const staleMaxMs =
    Number.isFinite(meta.staleMaxMs) && meta.staleMaxMs >= 0
      ? meta.staleMaxMs
      : DEFAULT_STALE_MAX_MS
  const path = String(meta.path ?? '')
  entries.delete(key)
  entries.set(key, {
    value,
    storedAt: ts,
    expiresAt: ts + ttlMs,
    staleUntil: ts + ttlMs + staleMaxMs,
    path,
    basePath: path.split('?')[0],
    method: String(meta.method ?? 'GET').toUpperCase(),
  })
  while (entries.size > maxEntries) {
    const oldestKey = entries.keys().next().value
    entries.delete(oldestKey)
  }
}

/**
 * 同键 in-flight 去重：已有飞行中的请求直接复用，不再发第二次。
 * @param {string} key
 * @param {() => Promise<*>} loader 真正发请求的工厂
 * @returns {Promise<*>}
 */
export function dedupeInFlight(key, loader) {
  const existing = inFlight.get(key)
  if (existing) {
    return existing
  }
  // finally 回调是异步执行的：此处引用自身绑定是安全的（初始化已完成），
  // 只用来判断"当前飞行中条目是否还是自己这一次"，避免误删后来者的条目。
  const promise = Promise.resolve()
    .then(loader)
    .finally(() => {
      // 只清理自己这一次，避免误删后来者的飞行中条目。
      if (inFlight.get(key) === promise) {
        inFlight.delete(key)
      }
    })
  inFlight.set(key, promise)
  return promise
}

/**
 * 按 URL 前缀失效缓存（页面"强制刷新"用）。
 * `invalidateCachePath('/warnings')` 会同时失效 `/warnings`、`/warnings/1`、
 * `/warnings/1/delivery/summary` 等条目。
 * @param {string} pathPrefix
 * @returns {number} 被移除的条目数
 */
export function invalidateCachePath(pathPrefix) {
  const raw = String(pathPrefix ?? '').trim()
  if (!raw) {
    return 0
  }
  const normalized = raw.endsWith('/') ? raw.slice(0, -1) : raw
  let removed = 0
  for (const [key, entry] of entries) {
    if (entry.basePath === normalized || entry.basePath.startsWith(`${normalized}/`)) {
      entries.delete(key)
      removed += 1
    }
  }
  return removed
}

/**
 * 写操作成功后失效相关 GET 缓存。
 *
 * 规则：写哪个资源，就失效该资源的所有 GET 缓存；再按业务关联表失效
 * 那些"聚合了该资源"的接口（例如改了灾害点，要失效灾害列表、确认队列里
 * 已聚合的 AI 评分、地图/态势里的统计）。
 *
 * @param {string} method HTTP 方法（GET/HEAD/OPTIONS 直接忽略）
 * @param {string} path 请求路径
 * @returns {number} 被移除的条目数
 */
export function invalidateCacheForWrite(method, path) {
  const verb = String(method ?? '').toUpperCase()
  if (!verb || verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') {
    return 0
  }
  const basePath = String(path ?? '').split('?')[0]
  const resource = basePath.split('/').filter(Boolean)[0] ?? ''
  if (!resource) {
    return 0
  }
  const prefixes = new Set([`/${resource}`, ...(RELATED_RESOURCES[resource] ?? [])])
  let removed = 0
  for (const [key, entry] of entries) {
    const hit = [...prefixes].some(
      (prefix) => entry.basePath === prefix || entry.basePath.startsWith(`${prefix}/`)
    )
    if (hit) {
      entries.delete(key)
      removed += 1
    }
  }
  return removed
}

/**
 * 写操作 → 需要连带失效的其它资源前缀。
 * 只列真实存在聚合关系的组合，避免失效面过大把缓存收益吃掉。
 */
const RELATED_RESOURCES = {
  hazards: ['/warnings', '/confirmation', '/emergency', '/ai/comprehensive-analysis', '/dashboard'],
  warnings: ['/emergency', '/confirmation', '/ai/comprehensive-analysis', '/dashboard'],
  devices: ['/hazards', '/ai/device-health', '/dashboard'],
  tasks: ['/dashboard'],
  confirmation: ['/hazards', '/warnings', '/dashboard'],
  ai: ['/dashboard'],
  emergency: ['/warnings', '/dashboard'],
  personnel: ['/dashboard'],
  users: ['/personnel', '/dashboard'],
  settings: ['/profile', '/account'],
  profile: ['/account'],
  account: ['/profile'],
  resources: ['/dashboard', '/emergency'],
  events: ['/event', '/confirmation', '/warnings'],
}

/**
 * 设置缓存归属身份。身份变化（登出 / 切用户 / token 刷新）必须清空全部缓存，
 * 否则新账号可能读到上一个账号的权限数据（越权 + 数据泄露）。
 * @param {string|null|undefined} nextOwner 当前 auth token（或 null）
 * @returns {boolean} 是否发生了身份切换
 */
export function setCacheOwner(nextOwner) {
  const normalized = typeof nextOwner === 'string' && nextOwner ? nextOwner : null
  if (normalized === owner) {
    return false
  }
  owner = normalized
  clearRequestCache()
  return true
}

/**
 * 清空全部缓存与飞行中登记。
 *
 * 注意：清空飞行中登记不会取消已发出的 fetch —— 调用方在回写缓存前必须再校验
 * 身份没变（httpClient 会在 store 前比对 token），避免旧身份的响应污染新身份缓存。
 */
export function clearRequestCache() {
  entries.clear()
  inFlight.clear()
}
