#!/usr/bin/env node
/**
 * scripts/perf/runtime-probe.mjs — 真实 Chrome 运行时流畅度探针（纯 node，无第三方依赖）
 *
 * 目标（T-J 运行时验收，"流畅度专项"的硬证据）：
 *   用 headless Chrome + CDP 在真实浏览器里采集 FCP / LCP / CLS / DOMContentLoaded / load /
 *   >50ms 长任务（数量与总时长）/ 资源请求数与传输字节 / 完整用户旅程（登录→dashboard→侧栏切页→详情页）
 *   每一步耗时 / 一次交互的 INP 口径 / 控制台与网络错误数。
 *
 * 设计要点：
 *   · 无 puppeteer/playwright：Node 24 全局 WebSocket 手写 CDP。
 *   · 自带静态服务器（node:http）服务构建产物 + SPA fallback；`--api-proxy` 把 `/api/*`
 *     原样反代到真实后端（方法/请求头/body/状态码透传），所以默认走「真实后端 + 真实登录」。
 *     后端不可达时：登录失败 → 降级注入假 JWT（只能验证路由渲染，接口全 404）并在报告标注。
 *   · 登录：优先真实 `POST /api/auth/login`（`admin` / `admin123`，README 开发账号），
 *     拿到 token/user 写入 localStorage['disasterguard_token'|'disasterguard_user']；
 *     假 JWT 仅作兜底（isTokenExpired 只解 payload.exp，不验签）。
 *   · 每场景跑 3 次取中位数，打印每次裸值；md + json 双落盘；异常也写已完成部分。
 *   · 进程/临时目录在 finally + 信号处理里清理（Chrome 进程树、http server、临时 profile）。
 *
 * 用法：
 *   node scripts/perf/runtime-probe.mjs --api-proxy http://127.0.0.1:8080 \
 *     --dir .tmp-build-p8 --out docs/audit/frontend/perf/runtime-p8
 *   node scripts/perf/runtime-probe.mjs --dir .tmp-build-baseline --api-proxy http://127.0.0.1:8080 \
 *     --out .tmp-perf/runtime-baseline
 *   node scripts/perf/runtime-probe.mjs --check --api-proxy http://127.0.0.1:8080   # 环境自检，不启动 Chrome
 *
 * 参数：
 *   --dir <构建目录>       含 index.html 的产物目录；默认自动在 .tmp-build-* 里挑最新的
 *   --api-proxy <url>      /api 反代目标，默认 http://127.0.0.1:8080；`none` 表示不反代（纯静态）
 *   --out <前缀>           输出前缀，生成 <前缀>.md 与 <前缀>.json；默认 .tmp-perf/runtime-probe
 *   --runs <n>             每场景次数，默认 3
 *   --user/--password      登录账号，默认 admin / admin123（README 开发账号）
 *   --chrome <exe>         指定浏览器；默认自动探测 Chrome/Edge
 *   --port <n>             静态服务器端口，默认随机空闲端口
 *   --debug-port <n>       Chrome 远程调试端口，默认随机空闲端口
 *   --keep-temp            保留临时 profile（排障）
 *   --timeout <ms>         单步超时，默认 20000
 *   --settle-timeout <ms>  切页「路由就绪」主口径超时，默认 5000（超时标 timedOut，不再静默 20s）
 *   --check                只做环境 + 静态服务器 + 反代自检（不启动 Chrome，可反复跑）
 *   --help
 *
 * 退出码：0 全部成功；3 部分降级（公开页 OK，登录/旅程失败）；1 采集失败；2 环境错误。
 */
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..')
const TMP_DIR = path.join(REPO_ROOT, '.tmp-perf')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ───────────────────────────── 参数 ─────────────────────────────

function parseArgs(argv) {
  const opts = {
    dir: null,
    apiProxy: process.env.RUNTIME_PROBE_API_PROXY || 'http://127.0.0.1:8080',
    out: null,
    runs: 3,
    user: 'admin',
    password: 'admin123',
    chrome: null,
    port: 0,
    debugPort: 0,
    keepTemp: false,
    timeout: 20000,
    settleTimeout: 5000,
    check: false,
  }
  const rest = argv.slice(2)
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--dir' || a === '-d') opts.dir = rest[++i]
    else if (a === '--api-proxy') opts.apiProxy = rest[++i]
    else if (a === '--out' || a === '-o') opts.out = rest[++i]
    else if (a === '--runs') opts.runs = Math.max(1, Number(rest[++i]) || 3)
    else if (a === '--user') opts.user = rest[++i]
    else if (a === '--password') opts.password = rest[++i]
    else if (a === '--chrome') opts.chrome = rest[++i]
    else if (a === '--port') opts.port = Number(rest[++i]) || 0
    else if (a === '--debug-port') opts.debugPort = Number(rest[++i]) || 0
    else if (a === '--keep-temp') opts.keepTemp = true
    else if (a === '--timeout') opts.timeout = Number(rest[++i]) || 20000
    else if (a === '--settle-timeout') opts.settleTimeout = Number(rest[++i]) || 5000
    else if (a === '--check') opts.check = true
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    } else {
      console.warn(`[warn] 忽略未知参数：${a}`)
    }
  }
  if (!opts.apiProxy || opts.apiProxy === 'none' || opts.apiProxy === 'off') opts.apiProxy = null
  if (opts.apiProxy) opts.apiProxy = opts.apiProxy.replace(/\/+$/, '')
  if (!opts.out) opts.out = path.join('.tmp-perf', 'runtime-probe')
  return opts
}

// ───────────────────────────── 环境探测 ─────────────────────────────

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
]

function detectChrome(explicit) {
  if (explicit) {
    const abs = path.resolve(explicit)
    return fs.existsSync(abs)
      ? { exe: abs, source: '--chrome 指定' }
      : { exe: null, source: '--chrome 指定的文件不存在', tried: [abs] }
  }
  const fromEnv = process.env.CHROME_PATH || process.env.EDGE_PATH
  if (fromEnv && fs.existsSync(fromEnv)) return { exe: fromEnv, source: '环境变量 CHROME_PATH/EDGE_PATH' }
  for (const c of CHROME_CANDIDATES) if (fs.existsSync(c)) return { exe: c, source: '常见安装路径' }
  return { exe: null, source: '未找到 Chrome/Edge', tried: CHROME_CANDIDATES }
}

function pickBuildDir(explicit) {
  if (explicit) {
    const abs = path.resolve(REPO_ROOT, explicit)
    if (!fs.existsSync(path.join(abs, 'index.html'))) {
      throw Object.assign(new Error(`--dir 不是构建产物（缺 index.html）：${abs}`), { code: 2 })
    }
    return { dir: abs, how: '--dir 指定' }
  }
  const tmpBuilds = fs
    .readdirSync(REPO_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\.tmp-build-/.test(e.name))
    .map((e) => path.join(REPO_ROOT, e.name))
  const candidates = [path.join(REPO_ROOT, 'frontend/dist'), ...tmpBuilds].filter((p) =>
    fs.existsSync(path.join(p, 'index.html')),
  )
  if (!candidates.length) throw Object.assign(new Error('找不到构建产物：请先构建，或用 --dir 指定。'), { code: 2 })
  candidates.sort(
    (a, b) =>
      fs.statSync(path.join(b, 'index.html')).mtimeMs - fs.statSync(path.join(a, 'index.html')).mtimeMs,
  )
  return { dir: candidates[0], how: '自动选择最新产物目录' }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

// ───────────────────────────── 静态服务器（含 /api 反代） ─────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
}
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'])

/**
 * 起静态服务器：服务 buildDir + SPA fallback；有 apiProxy 时把 /api/* 原样反代到后端
 * （方法、请求头（含 Authorization/Cookie）、body、状态码、响应头全部透传）。
 */
function startStaticServer(buildDir, port, apiProxy) {
  const indexFile = path.join(buildDir, 'index.html')
  const stats = {
    apiRequests: 0,
    apiFailures: 0,
    apiStatus: {},
    staticRequests: 0,
    proxyTarget: apiProxy || null,
    errorSamples: [],
    statusByPath: {},
    originRewrites: 0,
  }
  // 与项目 vite.config.js 的 dev proxy 完全一致：后端 CORS 白名单只认
  // http://localhost:5173 / http://127.0.0.1:5173；浏览器首页跑在随机端口上时，
  // 透传浏览器自带的 Origin 会被后端 CORS 拒绝（403）。所以统一改写 Origin/Referer。
  const ORIGIN_REWRITE = 'http://localhost:5173'

  function handleApiProxy(req, res) {
    stats.apiRequests++
    let target
    try {
      target = new URL(apiProxy)
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ code: 502, message: 'api-proxy URL 无法解析: ' + err.message }))
      return
    }
    const headers = { ...req.headers }
    headers.host = target.host
    delete headers['accept-encoding'] // 避免上游压缩，让页面按原始字节收（也让 Network 事件更直观）
    // CORS 关键：Origin/Referer 统一改写为后端白名单内的 localhost:5173
    if (headers.origin !== ORIGIN_REWRITE) stats.originRewrites++
    headers.origin = ORIGIN_REWRITE
    if (headers.referer) headers.referer = ORIGIN_REWRITE + '/'
    const upstream = http.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: target.pathname.replace(/\/$/, '') + req.url,
        headers,
        timeout: 30000,
      },
      (upRes) => {
        const status = upRes.statusCode || 502
        stats.apiStatus[status] = (stats.apiStatus[status] || 0) + 1
        const pathKey = (req.method || 'GET') + ' ' + (req.url || '').split('?')[0]
        stats.statusByPath[status] = stats.statusByPath[status] || {}
        stats.statusByPath[status][pathKey] = (stats.statusByPath[status][pathKey] || 0) + 1
        const outHeaders = {}
        for (const [k, v] of Object.entries(upRes.headers)) {
          if (!HOP_BY_HOP.has(k.toLowerCase())) outHeaders[k] = v
        }
        outHeaders['cache-control'] = 'no-store'
        res.writeHead(status, outHeaders)
        // 4xx/5xx：顺手记前 4KB 响应体，写进报告诊断段落（task-12 要求）
        if (status >= 400) {
          const chunks = []
          let captured = 0
          upRes.on('data', (c) => {
            if (captured < 4096) {
              chunks.push(c)
              captured += c.length
            }
          })
          upRes.on('end', () => {
            try {
              stats.errorSamples.push({
                status,
                method: req.method,
                path: req.url,
                body: Buffer.concat(chunks).toString('utf8').slice(0, 300),
              })
              if (stats.errorSamples.length > 20) stats.errorSamples.shift()
            } catch {
              /* ignore */
            }
          })
        }
        upRes.pipe(res)
      },
    )
    upstream.on('timeout', () => upstream.destroy(new Error('upstream timeout 30s')))
    upstream.on('error', (err) => {
      stats.apiFailures++
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ code: 502, message: 'api-proxy 失败: ' + err.message }))
      } else {
        try {
          res.end()
        } catch {
          /* ignore */
        }
      }
    })
    req.pipe(upstream)
  }

  const server = http.createServer((req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
      if (urlPath.startsWith('/api/') || urlPath === '/api') {
        if (apiProxy) {
          handleApiProxy(req, res)
        } else {
          // 没配反代：立刻回 JSON 404，避免页面无限挂起
          res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify({ code: 404, message: 'runtime-probe: --api-proxy 未配置' }))
        }
        return
      }
      stats.staticRequests++
      const filePath = path.resolve(buildDir, '.' + urlPath)
      if (!filePath.startsWith(buildDir)) {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      let target = filePath
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        if (path.extname(urlPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('not found')
          return
        }
        target = indexFile // SPA fallback
      }
      const ext = path.extname(target).toLowerCase()
      const buf = fs.readFileSync(target)
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      })
      res.end(buf)
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('server error: ' + (err && err.message))
    }
  })

  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port
      resolve({ server, port: p, base: `http://127.0.0.1:${p}`, stats })
    })
  })
}

/**
 * 关闭 http server：先销毁 keep-alive 连接再 close。
 * 直接 server.close() 在 Windows/Node 24 上若仍有 fetch 的 keep-alive socket，
 * 进程退出时可能触发 libuv async handle 断言（0xC0000409），这里统一兜底。
 */
async function closeHttpServer(server) {
  if (!server) return
  try {
    server.closeIdleConnections?.()
    server.closeAllConnections?.()
  } catch {
    /* ignore */
  }
  await new Promise((resolve) => {
    try {
      server.close(() => resolve())
    } catch {
      resolve()
    }
    setTimeout(resolve, 500)
  })
}

// ───────────────────────────── CDP 客户端（含错误采集） ─────────────────────────────

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    // sessionId -> {console:[], exceptions:[], network:[], navs:[], ctxDestroyed:0}
    this.sinks = new Map()
    // 已失效的 session（Target.detachedFromTarget / Inspector.detached / 导航把 target 干掉）
    this.deadSessions = new Set()
    this.detachReasons = new Map()
    ws.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      if (msg.id && this.pending.has(msg.id)) {
        const task = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? task.reject(new Error(`${msg.method || 'CDP'}: ${msg.error.message}`)) : task.resolve(msg.result)
        return
      }
      // target 级事件可能带 sessionId（flatten 模式下挂在子 session 上）
      if (msg.method === 'Target.detachedFromTarget') {
        const sid = msg.params?.sessionId
        const tid = msg.params?.targetId
        if (sid) {
          this.deadSessions.add(sid)
          this.detachReasons.set(sid, 'Target.detachedFromTarget')
        }
        if (tid) this.deadSessions.add(`target:${tid}`)
        return
      }
      if (msg.method === 'Inspector.detached') {
        const sid = msg.sessionId
        if (sid) {
          this.deadSessions.add(sid)
          this.detachReasons.set(sid, 'Inspector.detached: ' + (msg.params?.reason || ''))
        }
        return
      }
      const sink = msg.sessionId ? this.sink(msg.sessionId) : null
      if (!sink) return
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        sink.console.push(
          (msg.params.args || [])
            .map((a) => a.value ?? a.description ?? a.type)
            .join(' ')
            .slice(0, 300),
        )
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails
        sink.exceptions.push((d?.exception?.description || d?.text || 'unknown').slice(0, 300))
      } else if (msg.method === 'Network.loadingFailed') {
        sink.network.push({
          requestId: msg.params?.requestId,
          errorText: msg.params?.errorText || '',
          blockedReason: msg.params?.blockedReason || '',
        })
      } else if (msg.method === 'Runtime.executionContextDestroyed') {
        sink.ctxDestroyed += 1
      } else if (msg.method === 'Page.frameNavigated') {
        if (msg.params?.frame && !msg.params.frame.parentId) {
          sink.navs.push(msg.params.frame.url || '')
        }
      }
    })
  }

  isSessionAlive(sessionId) {
    return Boolean(sessionId) && !this.deadSessions.has(sessionId)
  }

  detachReason(sessionId) {
    return this.detachReasons.get(sessionId) || ''
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket 连接超时（5s）')), 5000)
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
      ws.addEventListener(
        'error',
        (e) => {
          clearTimeout(timer)
          reject(new Error('CDP WebSocket 连接失败: ' + (e?.message || 'error')))
        },
        { once: true },
      )
    })
    return new Cdp(ws)
  }

  sink(sessionId) {
    if (!this.sinks.has(sessionId)) {
      this.sinks.set(sessionId, { console: [], exceptions: [], network: [], navs: [], ctxDestroyed: 0 })
    }
    return this.sinks.get(sessionId)
  }

  takeErrors(sessionId) {
    const s = this.sink(sessionId)
    const copy = {
      console: [...s.console],
      exceptions: [...s.exceptions],
      network: [...s.network],
      navs: [...s.navs],
      ctxDestroyed: s.ctxDestroyed,
    }
    s.console.length = 0
    s.exceptions.length = 0
    s.network.length = 0
    s.navs.length = 0
    s.ctxDestroyed = 0
    return copy
  }

  send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      const payload = { id, method, params }
      if (sessionId) payload.sessionId = sessionId
      this.pending.set(id, { resolve, reject })
      try {
        this.ws.send(JSON.stringify(payload))
      } catch (err) {
        this.pending.delete(id)
        reject(err)
        return
      }
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP 超时: ${method}`))
        }
      }, 30000)
    })
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

async function waitForCdp(debugPort, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs
  let lastErr = null
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`)
      if (res.ok) return await res.json()
    } catch (err) {
      lastErr = err
    }
    await sleep(200)
  }
  throw new Error(
    `等待 Chrome DevTools 端口 ${debugPort} 超时（25s）。可能原因：浏览器未成功启动 / 端口被占用 / 企业策略禁用 headless。` +
      (lastErr ? ` 最后错误：${lastErr.message}` : ''),
  )
}

// ───────────────────────────── 页面内探针脚本 ─────────────────────────────

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url')
}

/** 兜底用三段式假 JWT（isTokenExpired 只解 payload.exp，不验签） */
function fakeJwt(role = 'admin') {
  const now = Math.floor(Date.now() / 1000)
  return [
    b64url({ alg: 'none', typ: 'JWT' }),
    b64url({ sub: 'runtime-probe', username: 'admin', role, iat: now, exp: now + 3600 }),
    'probe-signature',
  ].join('.')
}

/** 注入到每个新 document 的探针（只做采集，不碰登录态；登录由流程脚本负责） */
function buildProbeSource() {
  return `(() => {
  const p = {
    fcp: null, lcp: 0, lcpTs: null, cls: 0,
    longTasks: { count: 0, duration: 0, max: 0 },
    inp: { max: 0, count: 0 },
    errors: [], resources: { count: 0, transfer: 0 }, domNodes: 0,
    dcl: null, load: null, path: location.pathname, readyState: document.readyState,
  };
  window.__probe = p;

  const safeObserve = (type, handler, buffered) => {
    try { const o = new PerformanceObserver(handler); o.observe({ type, buffered: buffered !== false }); } catch (e) { p.errors.push(type + ': ' + String(e)); }
  };
  safeObserve('paint', (l) => { for (const e of l.getEntries()) { if (e.name === 'first-contentful-paint' && p.fcp == null) p.fcp = e.startTime; } });
  safeObserve('largest-contentful-paint', (l) => { const es = l.getEntries(); const e = es[es.length - 1]; if (e) { p.lcp = e.startTime; p.lcpTs = performance.now(); } });
  safeObserve('layout-shift', (l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) p.cls += e.value; });
  safeObserve('longtask', (l) => { for (const e of l.getEntries()) { p.longTasks.count++; p.longTasks.duration += e.duration; if (e.duration > p.longTasks.max) p.longTasks.max = e.duration; } });
  safeObserve('event', (l) => { for (const e of l.getEntries()) { if (e.interactionId) { p.inp.count++; if (e.duration > p.inp.max) p.inp.max = e.duration; } } });

  window.__probeFinish = () => {
    const nav = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource');
    p.dcl = nav ? nav.domContentLoadedEventEnd : null;
    p.load = nav ? nav.loadEventEnd : null;
    p.resources = { count: res.length, transfer: res.reduce((s, r) => s + (r.transferSize || 0), 0) };
    p.domNodes = document.getElementsByTagName('*').length;
    p.path = location.pathname;
    p.readyState = document.readyState;
    return p;
  };

  window.__probeWaitLoaded = (timeoutMs) => new Promise((resolve) => {
    const limit = timeoutMs || 8000;
    let done = false;
    const finish = () => { if (done) return; done = true; setTimeout(() => resolve(window.__probeFinish()), 400); };
    if (document.readyState === 'complete') finish();
    else window.addEventListener('load', finish, { once: true });
    setTimeout(finish, limit);
  });

  window.__probeState = () => {
    const text = document.body ? document.body.innerText : '';
    return {
      href: location.href,
      path: location.pathname,
      readyState: document.readyState,
      bodyLen: text.length,
      sample: text.slice(0, 140).replace(/\\s+/g, ' '),
      hasLayout: !!document.querySelector('.main-layout, .sidebar-nav, .top-toolbar, aside, nav'),
      hasErrorText: /(加载失败|请求失败|服务异常|网络错误|无权限|系统繁忙|服务不可用|页面不存在|找不到页面|错误码[ :：]*(403|404|500)|状态码[ :：]*(403|404|500)|HTTP[ ]*(403|404|500))/.test(text),
      isEmpty: text.trim().length < 40,
    };
  };

  window.__probePickNavLink = (href) => {
    const links = Array.from(document.querySelectorAll('a[href^="/dashboard/"]')).map((a) => a.getAttribute('href'));
    if (href) return links.indexOf(href) >= 0 ? href : null;
    const cur = location.pathname;
    const pick = links.filter((h) => h && h !== cur && h.indexOf('/error/') < 0);
    return pick.find((h) => h.indexOf('/warnings') >= 0) || pick[0] || null;
  };

  window.__probePickDetailLink = () => {
    const candidates = [
      /^\\/dashboard\\/warnings\\/[^/]+$/,
      /^\\/dashboard\\/hazards\\/[^/]+$/,
      /^\\/dashboard\\/devices\\/[^/]+$/,
      /^\\/dashboard\\/events\\/[^/]+$/,
    ];
    const links = Array.from(document.querySelectorAll('a[href^="/dashboard/"]')).map((a) => a.getAttribute('href'));
    for (const re of candidates) { const hit = links.find((h) => re.test(h || '')); if (hit) return hit; }
    return null;
  };

  // 详情入口第 2 策略：列表项是 <article class="warning-item" @click="openDetail(...)"> 这类
  // 「容器本身带 click」的元素，不是 <a> 也不是标准 table。
  // 候选按优先级排列（task-15 修复：先命中语义类名，card/row 只做兜底），返回多组供逐个尝试。
  window.__probeRowSelectors = [
    '[class*="warning-item"]',
    '[class*="hazard-item"]',
    'article[class*="item"]',
    'tbody tr',
    '[role="row"]',
    '[class*="card"]',
  ];
  window.__probeRowGroups = () => {
    const bodyText = document.body ? document.body.innerText || '' : '';
    const emptyRe = /(暂无数据|暂无记录|暂无内容|没有数据|无数据|空列表|还没有.*数据|数据为空)/;
    const isEmpty = emptyRe.test(bodyText);
    const visible = (el) => !!el && el.offsetParent !== null;
    const bad = /^(暂无|没有|无数据|加载中|正在加载)/;
    const groups = [];
    for (const sel of window.__probeRowSelectors) {
      const els = [];
      for (const el of document.querySelectorAll(sel)) {
        if (!visible(el)) continue;
        if (el.closest('thead') || el.querySelector('th')) continue; // 表头
        if (el.closest('nav, aside, header, form')) continue;
        const text = (el.innerText || '').trim();
        if (text.length < 4) continue;
        if (bad.test(text)) continue;
        els.push(el);
      }
      if (els.length) groups.push({ selector: sel, els: els, text: (els[0].innerText || '').trim().slice(0, 60) });
    }
    return { groups: groups, isEmpty: isEmpty };
  };
  window.__probeFindRowEl = () => {
    const r = window.__probeRowGroups();
    if (!r.groups.length) {
      return { ok: false, empty: r.isEmpty, reason: r.isEmpty ? 'empty' : 'no-row', count: 0 };
    }
    const g = r.groups[0];
    return { ok: true, empty: r.isEmpty, el: g.els[0], selector: g.selector, text: g.text, count: r.groups.length };
  };
  window.__probeFindRowTarget = () => {
    const r = window.__probeRowGroups();
    return {
      ok: r.groups.length > 0,
      empty: r.isEmpty,
      reason: r.groups.length ? '' : r.isEmpty ? 'empty' : 'no-row',
      groups: r.groups.map((g) => ({ selector: g.selector, count: g.els.length, text: g.text })),
    };
  };

  // 切页主口径（task-15 修正）：不再等 DOM 静默（仪表盘有轮询/动画，永远静默不了，
  // 旧实现必然吃满超时上限）。新口径 = URL 变化 + 目标路由首屏内容出现
  // （新页根节点有内容 / 骨架消失）+ 至少两帧绘制 → routeReady。
  // MutationObserver 只记录「首次 DOM 变化」作辅证，不参与判定、不阻塞。
  window.__probeFindContentRoot = () => {
    try {
      return (
        document.querySelector('.content-area, .main-content, main, [class*="page-root"], [class*="page-container"]') ||
        document.getElementById('app') ||
        document.body
      );
    } catch (e) {
      return document.body;
    }
  };
  window.__probeSkeletonCount = () => {
    try {
      return Array.from(document.querySelectorAll('[class*="skeleton" i]')).filter((el) => el.offsetParent !== null).length;
    } catch (e) {
      return 0;
    }
  };

  window.__probeClickAndMeasure = (href, timeoutMs) => new Promise((resolve) => {
    const limit = timeoutMs || 5000; // 主口径 5s；超时标 timedOut，不再静默 20s
    const t0 = performance.now();
    const startPath = location.pathname + location.search;
    let targetFull = null;
    try { targetFull = href ? new URL(href, location.origin).pathname + (new URL(href, location.origin).search || '') : startPath; } catch (e) { targetFull = startPath; }
    const rootBefore = window.__probeFindContentRoot();
    const textBefore = rootBefore ? String(rootBefore.innerText || '').trim().length : 0;
    const marks = {
      click: t0,
      firstFrame: null,
      pathChange: null,
      firstMutation: null,
      routeReady: null,
      settled: null, // 兼容旧字段：= routeReady
      contentReady: null,
      timedOut: false,
      timeout: false,
      href: href || '',
      targetPath: targetFull,
      path: location.pathname,
      textBefore: textBefore,
      textAfter: 0,
      skeletonSeen: false,
      skeletonCount: null,
      contentVia: null,
      alreadyThere: false,
    };
    let pathChangedAt = null;
    let contentReadyAt = null;
    let firstMut = null;
    let done = false;
    let rafId = null;
    const mo = new MutationObserver(() => {
      if (firstMut == null) firstMut = performance.now() - t0;
    });
    try { mo.observe(document.getElementById('app') || document.body, { subtree: true, childList: true, attributes: true, characterData: true }); } catch (e) {}

    const finish = (timedOut) => {
      if (done) return;
      done = true;
      if (rafId) { try { cancelAnimationFrame(rafId); } catch (e) {} }
      try { mo.disconnect(); } catch (e) {}
      marks.pathChange = pathChangedAt;
      marks.firstMutation = firstMut;
      marks.contentReady = contentReadyAt;
      marks.routeReady = contentReadyAt == null ? null : contentReadyAt;
      marks.settled = marks.routeReady;
      marks.timedOut = Boolean(timedOut);
      marks.timeout = Boolean(timedOut);
      marks.path = location.pathname;
      marks.textAfter = String((window.__probeFindContentRoot() || document.body).innerText || '').trim().length;
      marks.skeletonCount = window.__probeSkeletonCount();
      marks.inp = { max: window.__probe.inp.max, count: window.__probe.inp.count };
      marks.longTasks = { count: window.__probe.longTasks.count, duration: window.__probe.longTasks.duration };
      resolve(marks);
    };

    // 重试场景：evalPage 在整页导航后重放本函数时，目标路由可能已经在了——直接进入内容判定
    if (href && startPath === targetFull) {
      marks.alreadyThere = true;
      pathChangedAt = 0;
    } else {
      try {
        let el = null;
        if (href) el = Array.from(document.querySelectorAll('a[href]')).find((a) => a.getAttribute('href') === href);
        if (el) el.click();
        else if (href) { history.pushState({}, '', href); window.dispatchEvent(new PopStateEvent('popstate')); }
        else { try { mo.disconnect(); } catch (e) {} marks.error = 'no-nav-link'; resolve(marks); return; }
      } catch (e) { marks.error = String(e); }
    }

    requestAnimationFrame(() => { marks.firstFrame = performance.now() - t0; });

    const tick = () => {
      if (done) return;
      if (pathChangedAt == null && (location.pathname + location.search) !== startPath) {
        pathChangedAt = performance.now() - t0;
      }
      if (pathChangedAt != null && contentReadyAt == null) {
        const root = window.__probeFindContentRoot();
        const textLen = root ? String(root.innerText || '').trim().length : 0;
        const sk = window.__probeSkeletonCount();
        if (sk > 0) marks.skeletonSeen = true;
        const contentAppeared = textLen >= 40 || textLen - textBefore >= 20;
        const skeletonGone = sk === 0 && textLen >= 10;
        if (contentAppeared || skeletonGone) {
          marks.contentVia = contentAppeared ? 'content' : 'skeleton-gone';
          contentReadyAt = performance.now() - t0;
          // 再等两帧：确保内容真的画到了屏幕上
          requestAnimationFrame(() => requestAnimationFrame(() => {
            if (done) return;
            marks.routeReady = performance.now() - t0;
            finish(false);
          }));
        }
      }
      if (performance.now() - t0 >= limit) { finish(true); return; }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    // 兜底：rAF 被长时间节流时也能在 limit+50ms 收口
    setTimeout(() => { if (!done) finish(true); }, limit + 50);
  });

  // 第 2 策略：点击列表项（<article class="warning-item" @click> / <tr @click> / role=row / card 兜底）
  // → 等 URL 变化 + 首屏内容出现 + 两帧绘制。
  // task-15 修复：候选按优先级逐个尝试，点击后 300ms 内 URL 未变就换下一个（最多 3 个），
  // 避免「点错元素一次就整步超时」；URL 只要变了就计入（不再强依赖详情正则）。
  window.__probeClickRowAndMeasure = (timeoutMs) => new Promise((resolve) => {
    const limit = timeoutMs || 5000;
    const groupsInfo = window.__probeRowGroups();
    const groups = groupsInfo.groups || [];
    if (!groups.length) {
      resolve({ clicked: false, strategy: groupsInfo.isEmpty ? 'empty' : 'no-row', rowEmpty: groupsInfo.isEmpty, skipped: groupsInfo.isEmpty ? 'empty' : 'no-row', timedOut: false, firstFrame: null, routeReady: null, settled: null, candidateAttempts: [] });
      return;
    }
    const t0 = performance.now();
    const startPath = location.pathname + location.search;
    const rootBefore = window.__probeFindContentRoot();
    const textBefore = rootBefore ? String(rootBefore.innerText || '').trim().length : 0;
    const marks = {
      clicked: true,
      strategy: 'row-click',
      rowSelector: '',
      rowText: '',
      candidateAttempts: [],
      navigated: false,
      detailPathMatched: false,
      click: t0,
      firstFrame: null,
      pathChange: null,
      firstMutation: null,
      routeReady: null,
      settled: null,
      contentReady: null,
      timedOut: false,
      timeout: false,
      href: '',
      targetPath: '',
      path: location.pathname,
      textBefore: textBefore,
      textAfter: 0,
      skeletonSeen: false,
      contentVia: null,
      alreadyThere: false,
    };
    const maxAttempts = Math.min(3, groups.length);
    let attempts = 0;
    let lastClickAt = t0;
    let followTried = false;
    let pathChangedAt = null;
    let contentReadyAt = null;
    let firstMut = null;
    let done = false;
    let rafId = null;
    const mo = new MutationObserver(() => {
      if (firstMut == null) firstMut = performance.now() - t0;
    });
    try { mo.observe(document.getElementById('app') || document.body, { subtree: true, childList: true, attributes: true, characterData: true }); } catch (e) {}
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      if (rafId) { try { cancelAnimationFrame(rafId); } catch (e) {} }
      try { mo.disconnect(); } catch (e) {}
      marks.pathChange = pathChangedAt;
      marks.firstMutation = firstMut;
      marks.contentReady = contentReadyAt;
      marks.routeReady = contentReadyAt == null ? null : contentReadyAt;
      marks.settled = marks.routeReady;
      marks.timedOut = contentReadyAt == null;
      marks.timeout = marks.timedOut;
      marks.failedToNavigate = !marks.navigated;
      marks.path = location.pathname;
      marks.href = location.href;
      marks.targetPath = location.pathname;
      marks.textAfter = String((window.__probeFindContentRoot() || document.body).innerText || '').trim().length;
      marks.skeletonCount = window.__probeSkeletonCount();
      marks.inp = { max: window.__probe.inp.max, count: window.__probe.inp.count };
      marks.longTasks = { count: window.__probe.longTasks.count, duration: window.__probe.longTasks.duration };
      resolve(marks);
    };
    // 逐个候选尝试：点击后 300ms 内 URL 没变 → 换下一个（最多 3 个）
    const tryClickNext = () => {
      if (done) return;
      if (attempts >= maxAttempts) { finish(true); return; }
      const g = groups[attempts];
      attempts++;
      marks.candidateAttempts.push(g.selector + ' x' + g.els.length);
      marks.rowSelector = g.selector;
      marks.rowText = g.text;
      lastClickAt = performance.now();
      try { g.els[0].click(); } catch (e) { marks.lastClickError = String(e); }
      requestAnimationFrame(() => { marks.firstFrame = performance.now() - lastClickAt; });
      setTimeout(() => {
        if (done) return;
        if (location.pathname + location.search !== startPath) {
          if (pathChangedAt == null) pathChangedAt = performance.now() - lastClickAt;
          return;
        }
        // 有些列表行点击只负责“选中”，详情入口是选中后出现的「完整档案 →」按钮/链接
        // （如灾害列表）。先点这个随选中态出现的详情控件，再回退到尝试其它列表行。
        if (!followTried) {
          followTried = true;
          const follow = Array.from(document.querySelectorAll('button, a')).find((el) => {
            if (!el || el.offsetParent === null) return false;
            const text = (el.innerText || '').trim();
            return /^(完整档案|查看详情|详情)\\s*(→|>)?$/.test(text);
          });
          if (follow) {
            marks.strategy = 'row-click+detail-control';
            marks.followControl = (follow.innerText || '').trim();
            lastClickAt = performance.now();
            try { follow.click(); } catch (e) { marks.lastClickError = String(e); }
            setTimeout(() => {
              if (done) return;
              if (location.pathname + location.search !== startPath) {
                if (pathChangedAt == null) pathChangedAt = performance.now() - lastClickAt;
                return;
              }
              tryClickNext();
            }, 300);
            return;
          }
        }
        tryClickNext();
      }, 300);
    };
    tryClickNext();
    const tick = () => {
      if (done) return;
      const pathNow = location.pathname + location.search;
      if (pathChangedAt == null && pathNow !== startPath) {
        // URL 变了就算导航成功（正则只用于标注是否命中详情路由，不参与判定）
        pathChangedAt = performance.now() - lastClickAt;
        marks.navigated = true;
        marks.detailPathMatched = /\\/(warnings|hazards|devices|events)\\/[^/?#]+/.test(location.pathname);
      }
      if (pathChangedAt != null && contentReadyAt == null) {
        const root = window.__probeFindContentRoot();
        const textLen = root ? String(root.innerText || '').trim().length : 0;
        const sk = window.__probeSkeletonCount();
        if (sk > 0) marks.skeletonSeen = true;
        const contentAppeared = textLen >= 40 || textLen - textBefore >= 20;
        const skeletonGone = sk === 0 && textLen >= 10;
        if (contentAppeared || skeletonGone) {
          marks.contentVia = contentAppeared ? 'content' : 'skeleton-gone';
          contentReadyAt = performance.now() - lastClickAt;
          requestAnimationFrame(() => requestAnimationFrame(() => {
            if (done) return;
            marks.routeReady = performance.now() - lastClickAt;
            finish(false);
          }));
        }
      }
      if (performance.now() - t0 >= limit) { finish(true); return; }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    setTimeout(() => { if (!done) finish(true); }, limit + 50);
  });

  window.__probeInteraction = (timeoutMs) => new Promise((resolve) => {
    const limit = timeoutMs || 5000;
    // 只点"安全"按钮（刷新/展开/筛选等）。绝不点第一个任意按钮——详情页首按钮可能是
    // "关闭预警/删除"这类会改演示数据的动作，探针不能制造副作用。
    const safe = /(刷新|刷新全部|展开|收起|通知|筛选|全部|打印|导出|查看更多)/;
    const candidates = Array.from(document.querySelectorAll('button,[role="button"]'))
      .filter((el) => el.offsetParent !== null && !el.disabled && safe.test((el.textContent || '').trim()));
    const el = candidates[0];
    if (!el) { resolve({ clicked: false, reason: 'no-safe-button' }); return; }
    const inp0 = window.__probe.inp.max, cnt0 = window.__probe.inp.count;
    const lt0 = { count: window.__probe.longTasks.count, duration: window.__probe.longTasks.duration };
    const t0 = performance.now();
    try { el.click(); } catch (e) { resolve({ clicked: false, reason: 'click-failed: ' + String(e) }); return; }
    requestAnimationFrame(() => {
      const firstFrame = performance.now() - t0;
      setTimeout(() => {
        resolve({
          clicked: true,
          label: (el.textContent || '').trim().slice(0, 24),
          firstFrameMs: firstFrame,
          inpMax: window.__probe.inp.max,
          inpCountDelta: window.__probe.inp.count - cnt0,
          longTaskCountDelta: window.__probe.longTasks.count - lt0.count,
          longTaskMsDelta: window.__probe.longTasks.duration - lt0.duration,
          elapsedMs: performance.now() - t0,
          limit,
        });
      }, 500);
    });
  });

  // 真实登录：优先调用后端 /api/auth/login，成功后写 localStorage（键名与 stores/auth.js 一致）
  window.__probeRealLogin = (username, password) => new Promise((resolve) => {
    const t0 = performance.now();
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username, password: password }),
    }).then((res) => res.json().catch(() => null).then((payload) => ({ res, payload })))
      .then(({ res, payload }) => {
        if (!payload || payload.code !== 0 || !payload.data || !payload.data.token) {
          resolve({ ok: false, status: res.status, message: (payload && payload.message) || 'login rejected', ms: performance.now() - t0 });
          return;
        }
        localStorage.setItem('disasterguard_token', payload.data.token);
        localStorage.setItem('disasterguard_user', JSON.stringify(payload.data.user || {}));
        resolve({ ok: true, status: res.status, role: (payload.data.user || {}).role || '', ms: performance.now() - t0 });
      })
      .catch((err) => resolve({ ok: false, message: String(err), ms: performance.now() - t0 }));
  });

  // 兜底：接口不可达时注入假 JWT（只能测路由渲染；接口会全部失败）
  window.__probeFakeLogin = (token, user) => {
    try {
      localStorage.setItem('disasterguard_token', token);
      localStorage.setItem('disasterguard_user', JSON.stringify(user));
      return { ok: true, mode: 'fake' };
    } catch (e) { return { ok: false, message: String(e) }; }
  };
})();`
}

// ───────────────────────────── 采集工具 ─────────────────────────────

const fmt = (n, digits = 0) => (n == null || Number.isNaN(n) ? '—' : Number(n).toFixed(digits))

function median(values) {
  const nums = values.filter((v) => typeof v === 'number' && !Number.isNaN(v)).sort((a, b) => a - b)
  if (!nums.length) return null
  const mid = Math.floor(nums.length / 2)
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2
}

async function createPage(cdp, probeSource) {
  // 注意：不要给 Target.createTarget 传 width/height/left/top。
  // Chrome 157 会报 "Target position can only be set for new windows"（这些参数必须配合
  // newWindow:true 才合法）。headless 下窗口尺寸没有意义，视口统一由
  // Emulation.setDeviceMetricsOverride 设定（1280×800），保证两次产物同口径。
  const created = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const targetId = created.targetId
  const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  const sessionId = attached.sessionId
  try {
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Network.enable', {}, sessionId)
    await cdp.send('Log.enable', {}, sessionId)
    await cdp.send('Inspector.enable', {}, sessionId)
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId)
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: probeSource }, sessionId)
  } catch (err) {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {})
    throw err
  }
  return { targetId, sessionId }
}

const closePage = (cdp, targetId) => cdp.send('Target.closeTarget', { targetId }).catch(() => {})

// 导航/整页跳转期间 Runtime.evaluate 会返回这些错误：它们不是真失败，而是旧执行上下文
// 被导航销毁。策略：等待新文档建好上下文后重试，绝不复用旧 context 的 evaluate 句柄。
const TRANSIENT_NAV_RE =
  /Inspected target navigated or closed|Cannot find context|Execution context was destroyed|Cannot find default execution context|Session with given id not found|No target with given id|Target closed|Not attached to an active page|Could not find the default execution context/i

function isTransientNavError(err) {
  return TRANSIENT_NAV_RE.test(String(err && err.message ? err.message : err))
}

/** 等待指定 session 的页面执行上下文重建完成（导航后重新 Runtime.enable） */
async function waitForContext(cdp, sessionId, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!cdp.isSessionAlive(sessionId)) return false
    try {
      const r = await cdp.send('Runtime.evaluate', { expression: '1+1', returnByValue: true }, sessionId)
      if (r?.result?.value === 2) {
        // 导航后重新 enable：保证 console/exception 事件继续回流到 sink
        await cdp.send('Runtime.enable', {}, sessionId).catch(() => {})
        return true
      }
    } catch {
      /* 导航中上下文未建好，继续轮询 */
    }
    await sleep(100)
  }
  return false
}

/**
 * 带导航重试的 evaluate：命中 transient 错误时等待上下文重建并重试。
 * 这样整页跳转（例如登录后 location.href / 守卫 redirect）不会让旅程整段失败。
 */
async function evalPage(cdp, sessionId, expression, awaitPromise = true, { retries = 10, delay = 150 } = {}) {
  let lastErr = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (!cdp.isSessionAlive(sessionId)) {
      throw Object.assign(new Error('SESSION_DETACHED: ' + (cdp.detachReason(sessionId) || 'target/session 已失效')), {
        sessionDetached: true,
      })
    }
    try {
      const r = await cdp.send(
        'Runtime.evaluate',
        { expression, awaitPromise, returnByValue: true, userGesture: true },
        sessionId,
      )
      if (r.exceptionDetails) {
        // 页面内 JS 抛错（非导航问题）：不重试，直接冒泡
        throw Object.assign(
          new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || '页面执行异常'),
          { pageError: true },
        )
      }
      return r.result?.value
    } catch (err) {
      lastErr = err
      if (err.pageError || !isTransientNavError(err)) throw err
      // 等新文档/新上下文就绪后再试（导航重定向可能连续发生）
      await waitForContext(cdp, sessionId, 4000).catch(() => false)
      await sleep(delay * (attempt + 1))
    }
  }
  throw lastErr
}

/** 导航到页面并等 load：带导航 transient 重试；返回 { navigateMs, readyState, href } */
async function goto(cdp, sessionId, url) {
  const t0 = Date.now()
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await cdp.send('Page.navigate', { url }, sessionId)
      const ok = await waitForContext(cdp, sessionId, 15000)
      if (!ok) {
        lastErr = Object.assign(new Error('导航后未能建好执行上下文（15s）'), { sessionDetached: true })
        if (!cdp.isSessionAlive(sessionId)) throw lastErr
        continue
      }
      // 等 document.readyState === 'complete'（整页跳转时 load 事件的等价信号）
      const deadline = Date.now() + 15000
      let readyState = 'loading'
      while (Date.now() < deadline) {
        try {
          readyState = await evalPage(cdp, sessionId, `document.readyState`, false, { retries: 2, delay: 100 })
          if (readyState === 'complete') break
        } catch (err) {
          if (!isTransientNavError(err)) throw err
        }
        await sleep(120)
      }
      const href = await evalPage(cdp, sessionId, `location.href`, false, { retries: 2, delay: 100 })
      return { navigateMs: Date.now() - t0, readyState, href }
    } catch (err) {
      lastErr = err
      if (err.sessionDetached || !isTransientNavError(err)) throw err
      await sleep(400)
    }
  }
  throw lastErr
}

/** 等 load + 900ms 让 LCP/CLS 收敛后取一次指标 */
async function collectLoadMetrics(cdp, sessionId, timeoutMs) {
  await evalPage(cdp, sessionId, `window.__probeWaitLoaded(${timeoutMs})`)
  await sleep(900)
  return evalPage(cdp, sessionId, 'window.__probeFinish()', false)
}

const pageState = (cdp, sessionId) => evalPage(cdp, sessionId, 'window.__probeState()', false)

// ───────────────────────────── 主流程 ─────────────────────────────

const state = { meta: {}, scenarios: {}, notes: [], partial: false }

async function run() {
  const opts = parseArgs(process.argv)
  if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true })

  const { dir: buildDir, how: buildHow } = pickBuildDir(opts.dir)
  const chrome = detectChrome(opts.chrome)
  const outPrefix = path.resolve(REPO_ROOT, opts.out)
  const outMd = outPrefix + '.md'
  const outJson = outPrefix + '.json'
  fs.mkdirSync(path.dirname(outMd), { recursive: true })

  state.meta = {
    startedAt: new Date().toISOString(),
    buildDir: path.relative(REPO_ROOT, buildDir).split(path.sep).join('/'),
    buildHow,
    runsPerScenario: opts.runs,
    chromeExe: chrome.exe,
    chromeSource: chrome.source,
    node: process.version,
    nodeGlobalWebSocket: typeof WebSocket !== 'undefined',
    apiProxy: opts.apiProxy,
    loginUser: opts.user,
    settleTimeoutMs: opts.settleTimeout,
    viewport: '1280x800 (Emulation.setDeviceMetricsOverride, deviceScaleFactor=1，两次产物同口径)',
    originRewrite: 'Origin/Referer → http://localhost:5173（与 vite.config dev proxy 一致，绕过后端 CORS 白名单）',
    bridge: 'CDP (Node 24 global WebSocket)',
  }

  console.log(`[runtime-probe] 构建目录：${state.meta.buildDir}（${buildHow}）`)
  console.log(`[runtime-probe] 浏览器：${chrome.exe || '（未找到）'}（${chrome.source}）`)
  console.log(`[runtime-probe] /api 反代：${opts.apiProxy || '（未配置，纯静态 404）'}`)

  // 后端可达性（只探测，不阻塞）
  let backend = { up: false }
  if (opts.apiProxy) {
    try {
      const res = await fetch(opts.apiProxy + '/api/system/health', { signal: AbortSignal.timeout(3000) })
      const txt = await res.text()
      backend = { up: res.ok, status: res.status, sample: txt.slice(0, 160) }
    } catch (err) {
      backend = { up: false, error: err.message }
    }
  }
  state.meta.backend = backend
  console.log(`[runtime-probe] 后端健康检查：${backend.up ? 'UP' : 'UNAVAILABLE'}${backend.error ? '（' + backend.error + '）' : ''}`)

  // ── --check：环境 + 静态服务器 + 反代自检（不启动 Chrome） ──
  if (opts.check) {
    const port = await freePort()
    const { server, base, stats } = await startStaticServer(buildDir, port, opts.apiProxy)
    try {
      const home = await fetch(base + '/')
      const homeText = await home.text()
      const assetMatch = /src="([^"]+\.js)"/.exec(homeText) || /href="([^"]+\.css)"/.exec(homeText)
      const assetUrl = assetMatch ? base + assetMatch[1] : null
      const assetRes = assetUrl ? await fetch(assetUrl) : null
      const apiRes = await fetch(base + '/api/system/health')
      const spaRes = await fetch(base + '/dashboard')
      const spaText = await spaRes.text()
      // 真实登录链路自检（经反代）：用「浏览器同款 Origin/Referer」模拟真实页面请求，
      // 验证反代把 Origin 改写为 localhost:5173 后后端 CORS 不再 403。
      let loginProbe = null
      if (opts.apiProxy && backend.up) {
        try {
          const browserLikeOrigin = 'http://127.0.0.1:43210'
          const res = await fetch(base + '/api/auth/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: browserLikeOrigin,
              Referer: browserLikeOrigin + '/',
            },
            body: JSON.stringify({ username: opts.user, password: opts.password }),
          })
          const payload = await res.json().catch(() => null)
          loginProbe = {
            status: res.status,
            code: payload?.code,
            hasToken: Boolean(payload?.data?.token),
            role: payload?.data?.user?.role,
            simulatedOrigin: browserLikeOrigin,
            originRewritten: true,
            body: payload ? JSON.stringify(payload).slice(0, 200) : '',
          }
        } catch (err) {
          loginProbe = { error: err.message }
        }
      }
      // 诊断对照：同样带「浏览器 Origin」直连后端（不经反代），验证是否确实被 CORS 拒
      let directProbe = null
      if (opts.apiProxy && backend.up) {
        try {
          const res = await fetch(opts.apiProxy + '/api/auth/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: 'http://127.0.0.1:43210',
              Referer: 'http://127.0.0.1:43210/',
            },
            body: JSON.stringify({ username: opts.user, password: opts.password }),
          })
          directProbe = { status: res.status, body: (await res.text()).slice(0, 160) }
        } catch (err) {
          directProbe = { error: err.message }
        }
      }
      console.log('\n== --check 自检结果 ==')
      console.log(`构建目录 index.html：${fs.existsSync(path.join(buildDir, 'index.html')) ? 'OK' : 'MISSING'}`)
      console.log(`浏览器可执行文件：${chrome.exe || 'MISSING'}（${chrome.source}）`)
      console.log(`Node 全局 WebSocket：${typeof WebSocket !== 'undefined' ? 'OK' : 'MISSING'}`)
      console.log(`/api 反代：${opts.apiProxy || '（未配置）'}；后端健康：${backend.up ? 'UP' : 'UNAVAILABLE'}`)
      console.log(`静态服务器 ${base}：`)
      console.log(`   GET /                  → ${home.status} ${home.headers.get('content-type')}`)
      console.log(`   GET ${assetUrl ? assetUrl.replace(base, '') : '（无资源）'} → ${assetRes ? assetRes.status : '—'}`)
      console.log(`   GET /api/system/health → ${apiRes.status}${opts.apiProxy ? '（经反代）' : '（无后端，期望 404）'}，反代统计 ${JSON.stringify(stats.apiStatus)}`)
      console.log(`   POST /api/auth/login   → ${loginProbe ? JSON.stringify({ ...loginProbe, body: undefined }) : '（未测：无后端/无反代）'}`)
      if (loginProbe && !loginProbe.hasToken) {
        console.log(`     登录响应体（前 200 字）：${(loginProbe.body || '').slice(0, 200)}`)
      }
      console.log(`   Origin 改写：${stats.originRewrites} 次（模拟 Origin ${loginProbe?.simulatedOrigin || '—'} → http://localhost:5173）`)
      console.log(
        `   对照（直连后端、未改写 Origin）：${directProbe ? `HTTP ${directProbe.status}${directProbe.status >= 400 ? '（符合预期：原始 Origin 被 CORS 拒）' : '（后端未拒绝，可能白名单较宽）'}` : '（未测）'}`,
      )
      console.log(`   GET /dashboard（SPA fallback）→ ${spaRes.status}，含 #app=${spaText.includes('id="app"')}`)
      console.log(`   反代失败数：${stats.apiFailures}`)
      // 页面内探针脚本静态校验：语法合法 + 关键函数都在（避免"上机才发现注入脚本写错"）
      let probeMeta = { ok: false }
      try {
        const src = buildProbeSource()
        new Function(src) // 只编译不执行：语法错误会在这里抛
        probeMeta = {
          ok: true,
          bytes: Buffer.byteLength(src),
          hasRealLogin: src.includes('__probeRealLogin'),
          hasFakeLogin: src.includes('__probeFakeLogin'),
          hasClickMeasure: src.includes('__probeClickAndMeasure'),
          hasDetailPicker: src.includes('__probePickDetailLink'),
          hasRowClick: src.includes('__probeClickRowAndMeasure') && src.includes('__probeFindRowEl'),
          hasInteraction: src.includes('__probeInteraction'),
          hasRouteReady: src.includes('routeReady') && src.includes('timedOut'),
        }
      } catch (err) {
        probeMeta = { ok: false, error: err.message }
      }
      console.log(`   注入探针脚本：${probeMeta.ok ? `OK（${probeMeta.bytes} bytes，login/click/detail/row-click/interaction 齐全=${probeMeta.hasRealLogin && probeMeta.hasClickMeasure && probeMeta.hasDetailPicker && probeMeta.hasRowClick && probeMeta.hasInteraction}）` : 'FAIL ' + probeMeta.error}`)
      console.log(`   假 JWT 兜底：${fakeJwt('admin').split('.').length === 3 ? 'OK（三段式）' : 'FAIL'}`)
      const ok =
        home.status === 200 &&
        spaRes.status === 200 &&
        Boolean(chrome.exe) &&
        typeof WebSocket !== 'undefined' &&
        probeMeta.ok &&
        (opts.apiProxy
          ? backend.up &&
            stats.apiFailures === 0 &&
            apiRes.status !== 502 &&
            Boolean(loginProbe?.hasToken) &&
            stats.originRewrites >= 1
          : apiRes.status === 404)
      console.log(ok ? '\n[check] PASS：环境与静态服务器/反代就绪，可以正式跑。' : '\n[check] FAIL：见上面缺项（若后端未起，登录场景会降级）。')
      return ok ? 0 : 2
    } finally {
      await closeHttpServer(server)
    }
  }

  if (!chrome.exe) {
    throw Object.assign(new Error(`找不到浏览器。请用 --chrome <chrome.exe> 指定。已尝试：${(chrome.tried || []).join(' | ')}`), { code: 2 })
  }

  const { server, base, stats } = await startStaticServer(buildDir, opts.port, opts.apiProxy)
  state.meta.server = base

  const userDataDir = path.join(TMP_DIR, `chrome-profile-${process.pid}-${Date.now()}`)
  fs.mkdirSync(userDataDir, { recursive: true })
  const debugPort = opts.debugPort || (await freePort())
  const chromeLog = path.join(TMP_DIR, `chrome-${process.pid}.log`)
  const chromeArgs = [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--window-size=1280,800',
    'about:blank',
  ]
  let chromeProc = null
  let chromeExit = null
  try {
    chromeProc = spawn(chrome.exe, chromeArgs, { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true })
    chromeProc.on('exit', (code) => (chromeExit = code))
    chromeProc.on('error', (err) => (chromeExit = 'spawn-error: ' + err.message))
  } catch (err) {
    await closeHttpServer(server)
    throw Object.assign(new Error('启动 Chrome 失败：' + err.message), { code: 2 })
  }
  const cleanup = () => {
    try {
      if (chromeProc && chromeProc.exitCode == null) {
        spawnSync('taskkill', ['/PID', String(chromeProc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        try {
          chromeProc.kill()
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    try {
      void closeHttpServer(server)
    } catch {
      /* ignore */
    }
    if (!opts.keepTemp) {
      for (let i = 0; i < 5; i++) {
        try {
          fs.rmSync(userDataDir, { recursive: true, force: true })
          break
        } catch {
          /* Windows 上 Chrome 退出后文件可能短暂占用，重试 */
        }
      }
    }
  }
  process.once('SIGINT', () => {
    cleanup()
    process.exit(130)
  })
  process.once('SIGTERM', () => {
    cleanup()
    process.exit(143)
  })

  let cdp = null
  let exitCode = 0
  try {
    const version = await waitForCdp(debugPort)
    state.meta.chromeVersion = version.Browser
    console.log(`[runtime-probe] Chrome：${version.Browser}`)
    cdp = await Cdp.connect(version.webSocketDebuggerUrl)

    const probeSource = buildProbeSource()
    const fakeToken = fakeJwt('admin')
    const fakeUser = { id: 1, username: 'admin', name: '运行时探针', role: 'admin' }

    // 场景 1：公开页 / 首屏（不注入登录态，否则守卫会把 / 重定向到 dashboard）
    const publicLoad = { label: '公开页 / 首屏', runs: [] }
    for (let i = 0; i < opts.runs; i++) {
      const page = await createPage(cdp, probeSource)
      try {
        await goto(cdp, page.sessionId, base + '/')
        const raw = await collectLoadMetrics(cdp, page.sessionId, opts.timeout)
        raw.state = await pageState(cdp, page.sessionId)
        publicLoad.runs.push(raw)
      } catch (err) {
        publicLoad.runs.push({ error: err.message })
      } finally {
        await closePage(cdp, page.targetId)
      }
      await sleep(250)
    }
    console.log(`[1/2] 公开页首屏完成（${opts.runs} 次）`)

    // 场景 2：完整用户旅程（真实登录 → dashboard/overview → 侧栏切页 → 详情页 → 交互）
    // 关键健壮性设计（task-12）：
    //   · 每步独立 try/catch：某步失败只记「跳过原因」，不让整段旅程失败；
    //   · 导航/整页跳转后不复用旧 context：evalPage/goto 会等新文档上下文重建（Runtime.enable）
    //     再重试，命中 "Inspected target navigated or closed" 只当 transient；
    //   · session 真被 detach（Target.detachedFromTarget）→ 重建新 target 继续（记录 recoveredPages）；
    //   · 登录后记录真实落点 location.href 写进报告。
    const journey = { label: '用户旅程（登录→dashboard→切页→详情→交互）', runs: [] }
    for (let i = 0; i < opts.runs; i++) {
      let page
      try {
        page = await createPage(cdp, probeSource)
      } catch (err) {
        journey.runs.push({
          steps: [{ name: 'create-page', failed: true, reason: String(err.message || err).slice(0, 200) }],
          login: null,
          landing: null,
          consoleErrors: [],
          exceptions: [],
          networkFailures: [],
          error: '创建 target 失败：' + String(err.message || err),
        })
        state.notes.push(`第 ${i + 1} 次旅程：创建 target 失败（${err.message || err}）`)
        continue
      }
      let sessionId = page.sessionId
      const runLog = {
        steps: [],
        login: null,
        landing: null,
        consoleErrors: [],
        exceptions: [],
        networkFailures: [],
        navs: [],
        ctxDestroyed: 0,
        recoveredPages: 0,
      }

      const ensureAlive = async (label) => {
        if (cdp.isSessionAlive(sessionId)) return
        runLog.steps.push({
          name: label + ':recover',
          skipped: `target/session 失效（${cdp.detachReason(sessionId) || 'detached'}），重建新 target 继续`,
        })
        await closePage(cdp, page.targetId)
        page = await createPage(cdp, probeSource)
        sessionId = page.sessionId
        runLog.recoveredPages += 1
      }

      const step = async (name, fn) => {
        await ensureAlive(name)
        try {
          const r = (await fn()) || {}
          runLog.steps.push({ name, ...r })
          return { ok: true, ...r }
        } catch (err) {
          const reason = String(err && err.message ? err.message : err).slice(0, 220)
          runLog.steps.push({ name, failed: true, reason })
          state.notes.push(`第 ${i + 1} 次旅程 / ${name} 失败：${reason}`)
          return { ok: false, reason }
        }
      }

      // step0：欢迎页（公开页）
      await step('welcome', async () => {
        const nav = await goto(cdp, sessionId, base + '/')
        await evalPage(cdp, sessionId, `window.__probeWaitLoaded(${opts.timeout})`)
        return { navigateMs: nav.navigateMs, href: nav.href, state: await pageState(cdp, sessionId) }
      })

      // step1：真实登录（失败才降级假 JWT）
      await step('login', async () => {
        const login = await evalPage(
          cdp,
          sessionId,
          `window.__probeRealLogin(${JSON.stringify(opts.user)}, ${JSON.stringify(opts.password)})`,
        )
        if (!login.ok) {
          const fake = await evalPage(
            cdp,
            sessionId,
            `window.__probeFakeLogin(${JSON.stringify(fakeToken)}, ${JSON.stringify(fakeUser)})`,
          )
          login.fallback = fake.ok ? 'fake-jwt' : 'failed'
          state.notes.push(
            `第 ${i + 1} 次旅程：真实登录失败（${login.message || 'unknown'}），降级假 JWT（接口将全部不可用）`,
          )
        }
        runLog.login = login
        return { login }
      })

      // step2：dashboard/overview 首屏（导航后记录真实落点）
      let dashboardOk = false
      await step('dashboard-overview', async () => {
        const nav = await goto(cdp, sessionId, base + '/dashboard/overview')
        const metrics = await collectLoadMetrics(cdp, sessionId, opts.timeout)
        const st = await pageState(cdp, sessionId)
        runLog.landing = st.href || nav.href
        dashboardOk = Boolean(st.path && st.path.startsWith('/dashboard'))
        return { navigateMs: nav.navigateMs, metrics, state: st, landing: runLog.landing }
      })

      if (!dashboardOk) {
        // 登录守卫没放行（或接口 401 触发整页跳登录）：显式记跳过原因，不整段失败
        if (!runLog.landing) {
          runLog.landing = await evalPage(cdp, sessionId, 'location.href', false).catch(() => '')
        }
        runLog.steps.push({
          name: 'switch-nav',
          skipped: `登录后未落在 /dashboard（实际落点：${runLog.landing || '未知'}），切页跳过`,
        })
        runLog.steps.push({ name: 'switch-detail', skipped: '同上（未进入 dashboard）' })
        runLog.steps.push({ name: 'interaction', skipped: '同上（未进入 dashboard）' })
      } else {
        // step3：侧栏切到 warnings（或菜单里最靠前的另一个页面）
        await step('switch-nav', async () => {
          let href = await evalPage(cdp, sessionId, `window.__probePickNavLink()`)
          if (!href) href = '/dashboard/warnings'
          const marks = await evalPage(
            cdp,
            sessionId,
            `window.__probeClickAndMeasure(${JSON.stringify(href)}, ${opts.settleTimeout})`,
          )
          if (!marks || marks.error) return { href, skipped: `导航链接点击失败：${marks?.error || 'no marks'}` }
          await sleep(600)
          return { href, marks, state: await pageState(cdp, sessionId) }
        })

        // step4：再切一个详情页。双策略：①<a href> ②没有 <a> 就点列表行（<tr @click>）
        // WarningsPage 的详情入口是 <tr @click="openDetail(warning)">→router.push，没有 <a>。
        await step('switch-detail', async () => {
          // 策略 1：<a href> 详情链接
          const detailHref = await evalPage(cdp, sessionId, `window.__probePickDetailLink()`)
          if (detailHref) {
            const marks = await evalPage(
              cdp,
              sessionId,
              `window.__probeClickAndMeasure(${JSON.stringify(detailHref)}, ${opts.settleTimeout})`,
            )
            await sleep(600)
            return { href: detailHref, marks, strategy: 'a-tag', state: await pageState(cdp, sessionId) }
          }
          // 策略 2：点击列表行（warnings 页当前就在；不行再切 hazards 列表重试）
          let rowMarks = await evalPage(cdp, sessionId, `window.__probeClickRowAndMeasure(${opts.settleTimeout})`)
          if (rowMarks && rowMarks.skipped === 'empty') {
            return { skipped: '空列表（页面出现「暂无数据」类文案），无行可点', strategy: 'empty' }
          }
          if (!rowMarks || !rowMarks.clicked) {
            const hazardsHref =
              (await evalPage(cdp, sessionId, `window.__probePickNavLink('/dashboard/hazards')`)) || '/dashboard/hazards'
            await evalPage(
              cdp,
              sessionId,
              `window.__probeClickAndMeasure(${JSON.stringify(hazardsHref)}, ${opts.settleTimeout})`,
            )
            await sleep(1200)
            rowMarks = await evalPage(cdp, sessionId, `window.__probeClickRowAndMeasure(${opts.settleTimeout})`)
          }
          if (rowMarks && rowMarks.skipped === 'empty') {
            return { skipped: '空列表（warnings 与 hazards 均出现「暂无数据」类文案），无行可点', strategy: 'empty' }
          }
          if (!rowMarks || !rowMarks.clicked) {
            return {
              skipped: `无可点击行（${rowMarks?.skipped || 'no-row'}）：页面内既无 <a href> 详情链接，也无 tbody tr / role=row / 可点击卡片`,
              strategy: rowMarks?.strategy || 'no-row',
            }
          }
          await sleep(600)
          return {
            href: rowMarks.targetPath || rowMarks.path || '',
            marks: rowMarks,
            strategy: rowMarks.strategy || 'row-click',
            state: await pageState(cdp, sessionId),
          }
        })

        // step5：交互 INP（只点安全按钮，避免改动演示数据）
        await step('interaction', async () => {
          const interaction = await evalPage(cdp, sessionId, `window.__probeInteraction(${opts.timeout})`)
          if (interaction && interaction.clicked) {
            interaction.inpAfter = await evalPage(cdp, sessionId, 'window.__probe.inp', false)
          }
          return { interaction }
        })
      }

      const errs = cdp.takeErrors(sessionId)
      runLog.consoleErrors = errs.console
      runLog.exceptions = errs.exceptions
      runLog.networkFailures = errs.network
      runLog.navs = errs.navs
      runLog.ctxDestroyed = errs.ctxDestroyed
      journey.runs.push(runLog)
      await closePage(cdp, page.targetId)
      await sleep(400)
    }
    console.log(`[2/2] 用户旅程完成（${opts.runs} 次）`)

    state.scenarios = { publicLoad, journey }
    const anyLoginFailed = journey.runs.some((r) => r.login && !r.login.ok)
    state.partial = anyLoginFailed && !backend.up
    exitCode = state.partial ? 3 : 0
    if (state.partial) {
      state.notes.push(
        '后端不可达（' + (backend.error || ('status ' + backend.status)) + '）：旅程使用假 JWT 兜底，接口请求全部失败，仅供路由渲染/加载参考。',
      )
    }
  } catch (err) {
    state.error = err.message
    state.partial = true
    exitCode = err.code === 2 ? 2 : 1
    console.log(`[runtime-probe] 失败：${err.message}`)
    if (chromeExit != null) console.log(`[runtime-probe] Chrome 退出信息：${chromeExit}（日志：${chromeLog}）`)
  } finally {
    if (cdp) cdp.close()
    cleanup()
    state.meta.finishedAt = new Date().toISOString()
    state.meta.proxyStats = stats
    state.meta.chromeLog = opts.keepTemp ? chromeLog : null
    writeOutputs({ outMd, outJson, state, opts, backend })
    console.log(`\n[runtime-probe] 已写入：${path.relative(REPO_ROOT, outMd)} 、 ${path.relative(REPO_ROOT, outJson)}`)
  }
  return exitCode
}

// ───────────────────────────── 输出 ─────────────────────────────

function summarizeLoadRuns(runs) {
  const ok = runs.filter((r) => r && !r.error)
  const pick = (f) => median(ok.map(f).filter((v) => typeof v === 'number'))
  return {
    okRuns: ok.length,
    errorRuns: runs.length - ok.length,
    median: {
      fcp: pick((r) => r.fcp),
      lcp: pick((r) => r.lcp),
      cls: pick((r) => r.cls),
      dcl: pick((r) => r.dcl),
      load: pick((r) => r.load),
      longTaskCount: pick((r) => r.longTasks?.count),
      longTaskMs: pick((r) => r.longTasks?.duration),
      longTaskMax: pick((r) => r.longTasks?.max),
      requests: pick((r) => r.resources?.count),
      transferBytes: pick((r) => r.resources?.transfer),
      domNodes: pick((r) => r.domNodes),
    },
  }
}

function stepTableRows(runs) {
  const rows = []
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i]
    if (!r || r.error) {
      rows.push({ run: i + 1, step: '（整段失败）', failed: true, failedReason: r?.error || '—' })
      continue
    }
    for (const s of r.steps || []) {
      const marks = s.marks || {}
      const duration =
        s.name === 'welcome' || s.name === 'dashboard-overview'
          ? s.navigateMs
          : s.name === 'interaction'
            ? s.interaction?.elapsedMs
            : marks.settled
      rows.push({
        run: i + 1,
        step: s.name,
        href: s.href || '',
        landing: s.landing || '',
        durationMs: duration,
        pathChangeMs: marks.pathChange,
        routeReadyMs: marks.routeReady ?? marks.settled,
        firstFrameMs: marks.firstFrame ?? s.interaction?.firstFrameMs,
        timedOut: Boolean(marks.timedOut),
        contentVia: marks.contentVia || '',
        alreadyThere: Boolean(marks.alreadyThere),
        strategy: s.strategy || '',
        rowSelector: marks.rowSelector || '',
        candidateAttempts: marks.candidateAttempts || [],
        failedToNavigate: Boolean(marks.failedToNavigate),
        path: s.state?.path || marks.path,
        isEmpty: s.state?.isEmpty,
        hasErrorText: s.state?.hasErrorText,
        whiteScreen: s.state ? s.state.isEmpty && !s.state.hasLayout : undefined,
        skipped: s.skipped,
        failed: s.failed,
        failedReason: s.reason,
        interaction: s.interaction,
      })
    }
  }
  return rows
}

function writeOutputs({ outMd, outJson, state, opts, backend }) {
  const env = state.meta || {}
  const s = state.scenarios || {}
  const json = { ...state, meta: env }
  for (const key of ['publicLoad']) {
    if (s[key]?.runs) s[key].summary = summarizeLoadRuns(s[key].runs)
  }
  if (s.journey) {
    const okRuns = (s.journey.runs || []).filter((r) => r && !r.error)
    const pick = (f) => median(okRuns.map(f).filter((v) => typeof v === 'number'))
    s.journey.summary = {
      okRuns: okRuns.length,
      errorRuns: (s.journey.runs || []).length - okRuns.length,
      median: {
        loginMs: pick((r) => r.login?.ms),
        dashboardNavigateMs: pick((r) => (r.steps || []).find((x) => x.name === 'dashboard-overview')?.navigateMs),
        switchPathChangeMs: pick((r) => (r.steps || []).find((x) => x.name === 'switch-nav')?.marks?.pathChange),
        // routeReady（旧字段名 settled 保留兼容）：URL 变化 + 首屏内容出现 + 两帧绘制
        switchSettledMs: pick((r) => (r.steps || []).find((x) => x.name === 'switch-nav')?.marks?.settled),
        switchRouteReadyMs: pick((r) => (r.steps || []).find((x) => x.name === 'switch-nav')?.marks?.routeReady),
        detailPathChangeMs: pick((r) => (r.steps || []).find((x) => x.name === 'switch-detail')?.marks?.pathChange),
        detailSettledMs: pick((r) => (r.steps || []).find((x) => x.name === 'switch-detail')?.marks?.settled),
        detailRouteReadyMs: pick((r) => (r.steps || []).find((x) => x.name === 'switch-detail')?.marks?.routeReady),
        interactionFirstFrameMs: pick((r) => (r.steps || []).find((x) => x.name === 'interaction')?.interaction?.firstFrameMs),
        inpMax: pick((r) => (r.steps || []).find((x) => x.name === 'interaction')?.interaction?.inpAfter?.max ?? (r.steps || []).find((x) => x.name === 'interaction')?.interaction?.inpMax),
      },
      // 超时次数（主口径 5s 收口，超时不再当成耗时数字）
      switchTimedOut: okRuns.filter((r) => (r.steps || []).find((x) => x.name === 'switch-nav')?.marks?.timedOut).length,
      detailTimedOut: okRuns.filter((r) => (r.steps || []).find((x) => x.name === 'switch-detail')?.marks?.timedOut).length,
      settleTimeoutMs: opts.settleTimeout,
      // 详情页入口策略统计（task-15 修复：<a href> 优先，否则点列表行）：
      // a-tag / row-click / empty（空列表）/ no-row
      detailLinkStrategy: (() => {
        const counts = {}
        for (const r of okRuns) {
          const st = (r.steps || []).find((x) => x.name === 'switch-detail')
          const key = st?.strategy || (st?.skipped ? 'skipped' : 'none')
          counts[key] = (counts[key] || 0) + 1
        }
        return counts
      })(),
    }
  }
  fs.writeFileSync(outJson, JSON.stringify(json, null, 2), 'utf8')

  const L = []
  L.push('# 运行时流畅度探针（真实 Chrome + CDP）')
  L.push('')
  L.push(`- 构建产物：\`${env.buildDir || '—'}\`（${env.buildHow || '—'}）`)
  L.push(`- 浏览器：${env.chromeVersion || env.chromeExe || '—'}；采集方式：CDP（Node ${env.node} 内置 WebSocket，无 puppeteer）`)
  L.push(`- HTTP 反代（/api）：${env.apiProxy || '（未配置）'}；启动时后端健康：${backend?.up ? '**UP**' : '**UNAVAILABLE**'}${backend?.status ? `（HTTP ${backend.status}）` : ''}`)
  L.push(`- 登录账号：\`${env.loginUser}\`（真实 \`POST /api/auth/login\`，失败才降级假 JWT）`)
  L.push(`- 视口：${env.viewport || '1280x800'}（每个 page 用 Emulation.setDeviceMetricsOverride 固定，保证 baseline/p8 断点一致）`)
  L.push(`- CORS：${env.originRewrite || 'Origin/Referer → http://localhost:5173'}`)
  L.push(`- 场景：公开页首屏 ×${env.runsPerScenario} + 用户旅程（登录→overview→侧栏切页→详情页→交互）×${env.runsPerScenario}，各取中位数`)
  L.push(`- 静态服务器：${env.server || '—'}（禁缓存；/api 透传真实后端）`)
  L.push(`- 结果：${state.partial ? '⚠ 部分降级' : '✅ 全部完成'}${state.error ? `；错误：${state.error}` : ''}`)
  L.push('')

  // 一、公开页首屏
  const pl = s.publicLoad
  L.push('## 一、公开页 `/` 首屏')
  L.push('')
  if (pl?.runs?.length) {
    const runs = pl.runs
    const okRuns = runs.filter((r) => r && !r.error)
    if (okRuns.length) {
      L.push('| 运行 | FCP ms | LCP ms | CLS | DCL ms | load ms | 长任务数 | 长任务总时长 ms | 最长任务 ms | 请求数 | 传输 KB | DOM 节点 | 白屏 | 错误态 |')
      L.push('|------|-------:|-------:|----:|-------:|--------:|---------:|----------------:|------------:|-------:|--------:|---------:|:----:|:------:|')
      runs.forEach((r, i) => {
        if (!r || r.error) {
          L.push(`| #${i + 1} | — | — | — | — | — | — | — | — | — | — | — | — | — |`)
          return
        }
        const st = r.state || {}
        L.push(
          `| #${i + 1} | ${fmt(r.fcp)} | ${fmt(r.lcp)} | ${fmt(r.cls, 4)} | ${fmt(r.dcl)} | ${fmt(r.load)} | ${fmt(r.longTasks?.count)} | ${fmt(r.longTasks?.duration)} | ${fmt(r.longTasks?.max)} | ${fmt(r.resources?.count)} | ${fmt((r.resources?.transfer || 0) / 1024, 1)} | ${fmt(r.domNodes)} | ${st.isEmpty ? '⚠' : '—'} | ${st.hasErrorText ? '⚠' : '—'} |`,
        )
      })
      const m = pl.summary.median
      L.push(
        `| **中位** | **${fmt(m.fcp)}** | **${fmt(m.lcp)}** | **${fmt(m.cls, 4)}** | **${fmt(m.dcl)}** | **${fmt(m.load)}** | **${fmt(m.longTaskCount)}** | **${fmt(m.longTaskMs)}** | **${fmt(m.longTaskMax)}** | **${fmt(m.requests)}** | **${fmt((m.transferBytes || 0) / 1024, 1)}** | **${fmt(m.domNodes)}** | — | — |`,
      )
      if ((m.requests || 0) >= 20) {
        L.push('')
        L.push(
          `> ⚠ 首屏请求数偏多（中位 **${fmt(m.requests)}** 个）：P8 起 lucide 图标按需拆成大量 <2KB chunk（baseline 约 6 个请求）。` +
            `首屏传输字节仍小，但弱网/HTTP 复用不佳时 RTT 会放大；本轮不改构建，仅在报告中标注。`,
        )
      }
    } else {
      L.push(`- 无有效运行：${runs.map((r) => r?.error).filter(Boolean).join('; ')}`)
    }
  }
  L.push('')

  // 二、用户旅程
  const j = s.journey
  L.push('## 二、用户旅程（真实登录 → dashboard/overview → 侧栏切页 → 详情页 → 交互）')
  L.push('')
  if (j?.runs?.length) {
    const runs = j.runs
    const okRuns = runs.filter((r) => r && !r.error)
    if (okRuns.length) {
      L.push('| 运行 | 步骤 | 目标 | 落点 | 耗时 ms | 点击→下一帧 ms | 点击→路由就绪 ms | 路径 | 白屏 | 错误态 | 备注 |')
      L.push('|------|------|------|------|--------:|---------------:|-----------------:|------|:----:|:------:|------|')
      for (const row of stepTableRows(runs)) {
        let note = row.skipped
          ? `跳过：${row.skipped}`
          : row.failed
            ? `失败：${row.failedReason || '—'}`
            : ''
        if (row.timedOut) note = (note ? note + '；' : '') + `⏱ 路由就绪超时（>${fmt(j.summary.settleTimeoutMs)}ms）`
        else if (row.contentVia) note = (note ? note + '；' : '') + `内容出现=${row.contentVia}`
        if (row.alreadyThere) note = (note ? note + '；' : '') + '已到位（导航后重放）'
        if (row.strategy) {
          const attempts = (row.candidateAttempts || []).length
          note =
            (note ? note + '；' : '') +
            `策略=${row.strategy}${row.rowSelector ? '（' + row.rowSelector + '）' : ''}${attempts > 1 ? `（尝试 ${attempts} 个候选）` : ''}`
        }
        const landing = row.landing ? '`' + row.landing + '`' : '—'
        L.push(
          `| #${row.run} | ${row.step} | ${row.href ? '`' + row.href + '`' : '—'} | ${landing} | ${fmt(row.durationMs)} | ${fmt(row.firstFrameMs)} | ${fmt(row.routeReadyMs)} | ${row.path || '—'} | ${row.whiteScreen ? '⚠' : row.whiteScreen === false ? '—' : '-'} | ${row.hasErrorText ? '⚠' : '—'} | ${note} |`,
        )
      }
      const m = j.summary.median
      L.push('')
      L.push(
        `- 登录耗时中位 **${fmt(m.loginMs)} ms**；dashboard/overview 首屏导航中位 **${fmt(m.dashboardNavigateMs)} ms**。`,
      )
      L.push(
        `- 侧栏切页：路径变化 **${fmt(m.switchPathChangeMs)} ms** / **路由就绪（URL 变化+首屏内容出现+两帧绘制）${fmt(m.switchRouteReadyMs ?? m.switchSettledMs)} ms**；` +
          `详情页：路径变化 **${fmt(m.detailPathChangeMs)} ms** / 路由就绪 **${fmt(m.detailRouteReadyMs ?? m.detailSettledMs)} ms**；` +
          `交互 INP 中位 **${fmt(m.inpMax)} ms**。`,
      )
      L.push(
        `- 路由就绪超时：侧栏切页 **${j.summary.switchTimedOut ?? 0}/${okRuns.length}**、详情页 **${j.summary.detailTimedOut ?? 0}/${okRuns.length}**（主口径上限 ${fmt(j.summary.settleTimeoutMs)} ms，超时记为「超时」而非耗时）。`,
      )
      const strat = j.summary.detailLinkStrategy || {}
      L.push(
        `- 详情页入口策略：${Object.entries(strat).map(([k, v]) => `**${k}** ×${v}`).join(' / ') || '—'}` +
          `（a-tag = 页面内 <a href> 详情链接；row-click = 点击列表首行 <tr @click>；row-click+detail-control = 行点击仅选中、再点随选中态出现的「完整档案/查看详情」控件；empty = 列表空态；skipped = 其他跳过原因）。`,
      )
      // 登录后实际落点（task-12 要求写进报告）
      L.push('')
      L.push('### 登录后实际落点')
      L.push('')
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i]
        if (!r || r.error) {
          L.push(`- 第 ${i + 1} 次：旅程失败（${r?.error || '—'}）`)
          continue
        }
        L.push(
          `- 第 ${i + 1} 次：登录后落点 \`${r.landing || '（未记录）'}\`；整页导航 ${(r.navs || []).length} 次，context 销毁 ${r.ctxDestroyed ?? 0} 次，重建 target ${r.recoveredPages ?? 0} 次`,
        )
      }
    } else {
      L.push(`- 无有效旅程：${runs.map((r) => r.error).filter(Boolean).join('; ')}`)
    }
  }
  L.push('')

  // 三、错误汇总
  L.push('## 三、控制台与网络错误汇总（功能性旁证）')
  L.push('')
  const errRows = []
  for (const [name, sc] of Object.entries(s)) {
    for (const r of sc.runs || []) {
      if (!r || r.error) continue
      if (name === 'publicLoad') {
        const st = r.state || {}
        errRows.push({ scenario: name, console: 0, exceptions: 0, network: 0, white: st.isEmpty ? 1 : 0, errorState: st.hasErrorText ? 1 : 0 })
      } else {
        errRows.push({
          scenario: name,
          console: (r.consoleErrors || []).length,
          exceptions: (r.exceptions || []).length,
          network: (r.networkFailures || []).length,
          white: (r.steps || []).filter((x) => x.state && x.state.isEmpty).length,
          errorState: (r.steps || []).filter((x) => x.state && x.state.hasErrorText).length,
        })
      }
    }
  }
  const sumBy = (k) => errRows.reduce((a, r) => a + (r[k] || 0), 0)
  L.push('| 场景 | 轮次 | console.error | 未捕获异常 | 网络失败数 | 白屏步骤数 | 错误态步骤数 |')
  L.push('|------|-----:|--------------:|-----------:|-----------:|-----------:|-------------:|')
  const grouped = {}
  for (const r of errRows) {
    const g = (grouped[r.scenario] ||= { runs: 0, console: 0, exceptions: 0, network: 0, white: 0, errorState: 0 })
    g.runs++
    for (const k of ['console', 'exceptions', 'network', 'white', 'errorState']) g[k] += r[k] || 0
  }
  for (const [k, g] of Object.entries(grouped)) {
    L.push(`| ${k} | ${g.runs} | ${g.console} | ${g.exceptions} | ${g.network} | ${g.white} | ${g.errorState} |`)
  }
  L.push(
    `| **合计** | **${errRows.length}** | **${sumBy('console')}** | **${sumBy('exceptions')}** | **${sumBy('network')}** | **${sumBy('white')}** | **${sumBy('errorState')}** |`,
  )
  L.push('')
  if (env.proxyStats) {
    L.push(
      `- 静态服务器反代统计：/api 请求 **${env.proxyStats.apiRequests}** 次，失败 **${env.proxyStats.apiFailures}** 次，状态码分布 ${JSON.stringify(env.proxyStats.apiStatus)}；` +
        `Origin 改写 **${env.proxyStats.originRewrites ?? 0}** 次（浏览器 Origin → \`http://localhost:5173\`，与项目 vite dev proxy 行为一致）。`,
    )
    L.push('')
    // 4xx/5xx 诊断：401/403 时把后端响应体前 200 字写进报告，便于判断 CORS/鉴权/token 问题
    const samples = (env.proxyStats.errorSamples || []).filter((x) => x.status >= 400)
    if (samples.length) {
      L.push('### 后端 4xx/5xx 诊断（反代捕获的响应体前 200 字）')
      L.push('')
      L.push('| # | 状态 | 方法 | 路径 | 响应体（截断） |')
      L.push('|---|-----:|------|------|----------------|')
      samples.slice(-8).forEach((x, idx) => {
        L.push(
          `| ${idx + 1} | ${x.status} | ${x.method} | \`${(x.path || '').split('?')[0]}\` | ${String(x.body || '').replace(/\|/g, '\\|').slice(0, 200)} |`,
        )
      })
      L.push('')
      const byPath = env.proxyStats.statusByPath || {}
      const hot = Object.entries(byPath)
        .flatMap(([status, map]) => Object.entries(map).map(([path, count]) => ({ status, path, count })))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10)
      if (hot.length) {
        L.push('状态码 × 路径 Top10：')
        L.push('')
        L.push('| 状态 | 路径 | 次数 |')
        L.push('|-----:|------|-----:|')
        for (const h of hot) L.push(`| ${h.status} | \`${h.path}\` | ${h.count} |`)
        L.push('')
      }
    }
  }

  L.push('## 四、口径与注意事项')
  L.push('')
  L.push('- FCP/LCP/CLS 取 PerformanceObserver 原始值；LCP 在 load 后额外等 900ms 收敛。')
  L.push('- 「侧栏切页」两维度：`点击→下一帧`（响应性）与 **`点击→路由就绪`**（URL 变化 + 目标路由首屏内容出现 + 两帧绘制，上限 5s，超时标 `timedOut`；DOM 静默只作辅证、不阻塞）；INP 取 event timing 的 interactionId 条目最大值。')
  L.push('- 页面内探针自动统计：白屏（正文 <40 字且无布局）、错误态（正文命中 加载失败/403/500 等关键字）。')
  L.push('- 浏览器禁缓存 + 静态服务器 no-store：每次 run 都是真实网络请求。真实后端下 API 走反代透传（含 Authorization）。')
  L.push('- 假 JWT 只在真实登录失败时兜底：此时路由可渲染但接口全部 4xx，切页/加载数字仅供参考，报告已在「降级与诊断」标注。')
  L.push('')
  if ((state.notes || []).length) {
    L.push('## 降级与诊断')
    L.push('')
    for (const n of state.notes) L.push('- ' + n)
    L.push('')
  }
  L.push('## 复现')
  L.push('')
  L.push('```powershell')
  L.push(`node scripts/perf/runtime-probe.mjs --api-proxy ${env.apiProxy || 'none'} --dir ${env.buildDir || '.tmp-build-p8'} --out ${path.relative(REPO_ROOT, outMd).replace(/\\/g, '/').replace(/\.md$/, '')}`)
  L.push(`node scripts/perf/runtime-probe.mjs --check --api-proxy ${env.apiProxy || 'none'}   # 环境+静态服务器+反代自检，不启动 Chrome`)
  L.push('```')
  L.push('')
  fs.writeFileSync(outMd, L.join('\n') + '\n', 'utf8')
}

run()
  .then((code) => {
    // 延后 100ms 再 exit：让 closeAllConnections / 子进程回收完成，避免 Windows 上
    // libuv async handle 断言（0xC0000409）把正常退出变成崩溃。
    setTimeout(() => process.exit(code), 100)
  })
  .catch((err) => {
    console.error('[runtime-probe] 未捕获异常：', err)
    setTimeout(() => process.exit(err?.code === 2 ? 2 : 1), 100)
  })
