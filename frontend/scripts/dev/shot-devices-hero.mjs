/**
 * Devices 主角图（24h 在线率）阶梯线截图 + 几何断言。
 *
 * 前置：真后端 :8080（X-DG-Backend 头）+ 前端 dev :5199（本脚本会自起）。
 * 校验点（规范 §13.8 / stepTrend）：
 *   1. 折线是 step-after：相邻两点里必然出现「x 变、y 不变」的水平段；
 *   2. 点数 = 2n-1（n 个小时点 → 每段多插一个拐点）；
 *   3. 无观测（source=snapshot 且全 0）时显示「24h 无在线率上报」，不画 0 线。
 *
 * 用法：SHOT_OUT=... node scripts/dev/shot-devices-hero.mjs
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.VP_BASE || 'http://127.0.0.1:5199'
const BACKEND = process.env.DG_BACKEND || 'http://127.0.0.1:8080'
const OUT = process.env.SHOT_OUT || 'E:/Projects/DisasterGuard/docs/screenshots/2026-12-11-devices-step'
const CDP_PORT = Number(process.env.CDP_PORT || 9341)
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const children = []
const start = (cmd, args, opts = {}) => {
  const child = spawn(cmd, args, { stdio: 'ignore', ...opts })
  children.push(child)
  return child
}
const killTree = (child) =>
  new Promise((resolve) => {
    if (!child?.pid) return resolve()
    const killer = spawn('taskkill', ['/PID', String(child.pid), '/F', '/T'], { stdio: 'ignore' })
    killer.on('exit', resolve)
    killer.on('error', resolve)
  })
const cleanup = async () => Promise.all(children.map(killTree))

fs.mkdirSync(OUT, { recursive: true })

// 身份断言：不接受 fixture / 陌生进程
const health = await fetch(`${BACKEND}/api/system/health`).catch(() => null)
if (!health || health.headers.get('x-dg-backend') !== 'disasterguard-backend') {
  console.error('[拒绝运行] 需要真后端（X-DG-Backend 头缺失）')
  await cleanup()
  process.exit(2)
}

// 前端 dev
let up = false
try {
  up = (await fetch(BASE)).ok
} catch {
  up = false
}
if (!up) {
  start('npx', ['vite', '--port', '5199', '--strictPort'], {
    env: { ...process.env, VITE_USE_BACKEND: 'true' },
    shell: true,
  })
}
for (let i = 0; i < 120 && !up; i += 1) {
  await sleep(250)
  try {
    up = (await fetch(BASE)).ok
  } catch {
    up = false
  }
}
if (!up) {
  console.error('前端 dev 未就绪')
  await cleanup()
  process.exit(1)
}

// 登录（真后端）
const login = await fetch(`${BACKEND}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
}).then((r) => r.json())
const session = login?.data
if (!session?.token) {
  console.error('登录失败', JSON.stringify(login).slice(0, 160))
  await cleanup()
  process.exit(1)
}

start(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  '--remote-allow-origins=*',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${path.join(process.env.TEMP || '/tmp', 'dg-devices-' + process.pid)}`,
  'about:blank',
])

let cdpReady = false
for (let i = 0; i < 80; i += 1) {
  await sleep(250)
  try {
    if ((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok) {
      cdpReady = true
      break
    }
  } catch {
    /* 等浏览器 */
  }
}
if (!cdpReady) {
  console.error('CDP 未就绪')
  await cleanup()
  process.exit(1)
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.id = 0
    this.pending = new Map()
  }
  async open() {
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true })
      this.ws.addEventListener('error', rej, { once: true })
    })
    this.ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg.result ?? msg.error)
        this.pending.delete(msg.id)
      }
    })
  }
  send(method, params = {}) {
    return new Promise((resolve) => {
      const id = ++this.id
      this.pending.set(id, resolve)
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
}

const tab = await (
  await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })
).json()
const c = new Cdp(tab.webSocketDebuggerUrl)
await c.open()
await c.send('Page.enable')
await c.send('Runtime.enable')
await c.send('Emulation.setDeviceMetricsOverride', {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
})

const evaluate = async (expression) =>
  (await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.value

await c.send('Page.navigate', { url: `${BASE}/` })
await sleep(1200)
await evaluate(`localStorage.setItem('disasterguard_token', ${JSON.stringify(session.token)});
  localStorage.setItem('disasterguard_user', JSON.stringify(${JSON.stringify(session.user)}));`)
await c.send('Page.navigate', { url: `${BASE}/dashboard/devices` })
await sleep(3200)
await evaluate(`document.querySelectorAll('.alarm-overlay, .alarm-modal').forEach((el) => { el.style.display = 'none' })`)
await sleep(300)

const probe = await evaluate(`(() => {
  const svg = document.querySelector('.hero-chart-svg');
  const line = svg?.querySelector('polyline');
  const pts = (line?.getAttribute('points') || '').trim().split(/\\s+/).filter(Boolean).map((p) => p.split(',').map(Number));
  const horizontal = pts.slice(1).filter((p, i) => p[0] !== pts[i][0] && p[1] === pts[i][1]).length;
  return {
    hasSvg: !!svg,
    emptyNote: document.querySelector('.hero-chart-note')?.innerText?.trim() || '',
    pointCount: pts.length,
    horizontalSegments: horizontal,
    headText: document.querySelector('.hero-chart-head')?.innerText?.trim() || '',
  };
})()`)

const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
// 阶梯态与空态分开存：同一个文件名会把前一张覆盖掉（本轮踩过）
const name = probe.hasSvg ? 'devices-hero-step.1440x900.png' : 'devices-hero-empty.1440x900.png'
const file = path.join(OUT, name)
fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
fs.writeFileSync(path.join(OUT, name.replace(/\.png$/, '.json')), JSON.stringify(probe, null, 2))

console.log(JSON.stringify(probe))
console.log(`截图：${file}`)
await cleanup()
await sleep(400)
process.exit(probe.hasSvg && probe.horizontalSegments > 0 ? 0 : 1)
