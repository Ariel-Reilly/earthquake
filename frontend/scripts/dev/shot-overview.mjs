/**
 * Overview 单页标杆截图（1440×900，glass-on）。
 *
 * 前置：后端真库跑在 :8080，前端 dev 在 :5199（VITE_USE_BACKEND=true，/api 走 vite proxy）。
 * 与 shot-stack-budget 的差异：这里用**真实登录**取 token（后端校验签名，假 token 无效）。
 *
 * 输出：<OUT>/overview.1440x900.glass-on.png + 控制台打印固定层 / 列表可视 / 主角图高度。
 * 用法：SHOT_OUT=... node scripts/dev/shot-overview.mjs
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.VP_BASE || 'http://127.0.0.1:5199'
const OUT = process.env.SHOT_OUT || 'E:/Projects/DisasterGuard/docs/screenshots/2026-12-11-overview-benchmark'
const CDP_PORT = Number(process.env.CDP_PORT || 9337)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
}).then((r) => r.json())
const token = login?.data?.token
if (!token) {
  console.error('登录失败：', JSON.stringify(login).slice(0, 200))
  process.exit(1)
}

fs.mkdirSync(OUT, { recursive: true })

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const child = spawn(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(process.env.TEMP || '/tmp', 'dg-overview-' + process.pid)}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
)

let cdpReady = false
for (let i = 0; i < 80; i += 1) {
  await sleep(250)
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)
    if (r.ok) {
      cdpReady = true
      break
    }
  } catch {
    /* 等待浏览器起来 */
  }
}
if (!cdpReady) {
  console.error('CDP 未就绪')
  child.kill()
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

await c.send('Page.navigate', { url: `${BASE}/` })
await sleep(1200)
await c.send('Runtime.evaluate', {
  expression: `localStorage.setItem('disasterguard_token', ${JSON.stringify(token)});
    localStorage.setItem('disasterguard_user', JSON.stringify({ id: 'u-admin', username: 'admin', name: '管理员', role: 'admin' }));`,
})
await c.send('Page.navigate', { url: `${BASE}/dashboard` })
await sleep(3500)
await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass')` })
await sleep(800)

const probe = await c.send('Runtime.evaluate', {
  expression: `(() => {
    const main = document.querySelector('[data-scroll="main"]');
    const hero = document.querySelector('.hero-chart');
    const doc = document.scrollingElement;
    return JSON.stringify({
      fixed: main ? Math.round(main.getBoundingClientRect().top) : null,
      listHeight: main ? main.clientHeight : null,
      hero: hero ? Math.round(hero.getBoundingClientRect().height) : null,
      scrollMarkers: document.querySelectorAll('[data-scroll="main"]').length,
      outer: [doc.scrollHeight, doc.clientHeight],
      error: document.body.innerText.includes('态势数据加载失败'),
    });
  })()`,
  returnByValue: true,
})
const info = JSON.parse(probe.result.value)

const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
const file = path.join(OUT, 'overview.1440x900.glass-on.png')
fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
fs.writeFileSync(path.join(OUT, 'overview.1440x900.json'), JSON.stringify(info, null, 2))

console.log('overview 1440x900', JSON.stringify(info))
console.log('saved', file)

c.ws.close()
child.kill()
