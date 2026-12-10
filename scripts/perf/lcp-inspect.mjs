// 读取构建产物里的 LCP 诊断：window.__DG_LCP__ + largest-contentful-paint 条目
// 用法: node scripts/perf/lcp-inspect.mjs <distDir> [route]
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const dir = process.argv[2] || '.'
const route = process.argv[3] || '/'
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
const root = path.resolve(dir)
const PORT = 5411
const server = http.createServer((req, res) => {
  const p = decodeURIComponent((req.url || '/').split('?')[0])
  let f = path.join(root, p)
  if (!f.startsWith(root)) {
    res.writeHead(403)
    return res.end()
  }
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html')
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' })
  fs.createReadStream(f).pipe(res)
})
await new Promise((r) => server.listen(PORT, '127.0.0.1', r))

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-lcp-'))
const dp = PORT + 1000
const child = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`, `--remote-debugging-port=${dp}`, 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let info = null
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${dp}/json/version`)
    if (r.ok) {
      info = await r.json()
      break
    }
  } catch {
    /* retry */
  }
  await sleep(200)
}
const ws = new WebSocket(info.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
})
const send = (method, params = {}, sessionId) =>
  new Promise((resolve) => {
    const i = ++id
    pending.set(i, resolve)
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
await new Promise((r) => ws.addEventListener('open', r))
const { result: t } = await send('Target.createTarget', { url: 'about:blank' })
const { result: a } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })
const s = a.sessionId
await send('Page.enable', {}, s)
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, s)
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}${route}` }, s)
await sleep(4000)
const out = await send(
  'Runtime.evaluate',
  {
    expression: `JSON.stringify({
      dg: window.__DG_LCP__ || null,
      entries: (() => { try { return performance.getEntriesByType('largest-contentful-paint').map(e => ({ t: Math.round(e.startTime), size: e.size, url: e.url || '', el: e.element ? (e.element.tagName + '.' + (e.element.className||'')) : '' })) } catch (_) { return [] } })(),
      paints: performance.getEntriesByType('paint').map(e => ({ name: e.name, t: Math.round(e.startTime) })),
      nav: (() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) } : null })()
    })`,
    returnByValue: true,
  },
  s
)
console.log(out.result?.result?.value)
ws.close()
try { child.kill('SIGKILL') } catch { /* ignore */ }
server.close()
setTimeout(() => {
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(0)
}, 400)
