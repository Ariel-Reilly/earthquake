/**
 * 主角形态对照截图（真库 vs demo 数据，同一页面同一视口）。
 *
 * 目的：证明「同一份代码、同一页面」在数据量级变化时由 HeroChart 自动换形态，
 * 而不是页面里写死了某种图。
 *
 * 前置：真后端 :8080（带 X-DG-Backend）+ 前端 dev :5199（本脚本会自起）。
 * 用法：SHOT_SET=demo|real node scripts/dev/shot-hero-forms.mjs
 *       SHOT_W=1366 SHOT_H=768            # 换视口（默认 1440×900）
 *       SHOT_PAGES=overview              # 只拍指定页（逗号分隔）
 * 输出：docs/screenshots/2026-12-12-hero-adaptive/{overview,devices}-<set>.<W>x<H>.png + .json
 *
 * 为什么视口要能换：二维降级表的可读性判定必须在实际视口下人工看一眼，
 * 1440 只能证明「不破版」，证明不了「1366 下主角还读得懂」。截图文件名带视口，
 * 避免不同视口互相覆盖后拿错证据。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.VP_BASE || 'http://127.0.0.1:5199'
const BACKEND = process.env.DG_BACKEND || 'http://127.0.0.1:8080'
const SET = process.env.SHOT_SET || 'demo'
const OUT = process.env.SHOT_OUT || 'E:/Projects/DisasterGuard/docs/screenshots/2026-12-12-hero-adaptive'
const CDP_PORT = Number(process.env.CDP_PORT || 9343)
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
/** 视口：默认 1440×900（历史证据口径），`SHOT_W/SHOT_H` 可切 1366×768 等。 */
const VIEW_W = Number(process.env.SHOT_W || 1440)
const VIEW_H = Number(process.env.SHOT_H || 900)
const VIEW_TAG = `${VIEW_W}x${VIEW_H}`
/**
 * 皮肤：默认跟随应用（玻璃）。SHOT_SKIN=plain 时截图前移除 data-skin，
 * 用于验证 --chart-* 的 :root 兜底生效——非玻璃皮肤下主角图曲线仍可见。
 */
const SKIN = process.env.SHOT_SKIN || ''
const SKIN_TAG = SKIN ? `.${SKIN}` : ''
const ONLY = (process.env.SHOT_PAGES || '').split(',').map((s) => s.trim()).filter(Boolean)
const ALL_PAGES = [
  ['overview', '/dashboard'],
  ['devices', '/dashboard/devices'],
  ['warnings', '/dashboard/warnings'],
]
const PAGES = ONLY.length ? ALL_PAGES.filter(([name]) => ONLY.includes(name)) : ALL_PAGES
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

// 身份断言：fixture / 陌生进程一律拒绝
const health = await fetch(`${BACKEND}/api/system/health`).catch(() => null)
if (!health || health.headers.get('x-dg-backend') !== 'disasterguard-backend') {
  console.error('[拒绝运行] 需要真后端（X-DG-Backend 头缺失）')
  await cleanup()
  process.exit(2)
}
const healthBody = await health.json().catch(() => ({}))
const backendDemo = healthBody?.data?.demo === true
if (SET === 'demo' && !backendDemo) {
  console.error('[拒绝运行] SHOT_SET=demo，但后端报告 demo=false —— 先跑 npm run seed:demo 并重启后端')
  await cleanup()
  process.exit(2)
}
if (SET === 'real' && backendDemo) {
  console.error('[拒绝运行] SHOT_SET=real，但后端报告 demo=true —— 先 npm run seed:demo:purge 并重启后端')
  await cleanup()
  process.exit(2)
}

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
  `--user-data-dir=${path.join(process.env.TEMP || '/tmp', 'dg-hero-' + process.pid)}`,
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
await c.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false })

const evaluate = async (expression) =>
  (await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.value

await c.send('Page.navigate', { url: `${BASE}/` })
await sleep(1200)
await evaluate(`localStorage.setItem('disasterguard_token', ${JSON.stringify(session.token)});
  localStorage.setItem('disasterguard_user', JSON.stringify(${JSON.stringify(session.user)}));`)

const report = { set: SET, backendDemo, viewport: VIEW_TAG, pages: {} }

// KPI 自洽断言：先拉全量统计接口（设备在线/离线、预警未闭环），
// 页面指标带显示的数字必须与之相等，否则 fail 并打印两侧。
async function fetchApiStats() {
  const headers = { Authorization: `Bearer ${session.token}` }
  const device = await fetch(`${BACKEND}/api/devices/stats`, { headers }).then((r) => r.json()).catch(() => null)
  const warning = await fetch(`${BACKEND}/api/warnings/stats`, { headers }).then((r) => r.json()).catch(() => null)
  return {
    devices: device?.data ?? null,
    warnings: warning?.data ?? null,
  }
}
const apiStats = await fetchApiStats()
let kpiFailures = 0

/**
 * 从页面指标带里读出「在线设备 / 离线设备」等 KPI 数字。
 * 返回 { label -> number }；label 用「在线设备」这类标题精确匹配，避免误抓。
 */
const kpiProbeExpr = `(() => {
  const out = {};
  // 数字解析一律取「第一段数字」：Overview 的「65/104 台」要读 65（分子），
  // 整串去非数字会得到 65104，之前就是这样误报的。
  const firstNumber = (text) => {
    const m = String(text).match(/\\d+(?:\\.\\d+)?/);
    return m ? Number(m[0]) : NaN;
  };
  // Devices/Warnings 结构：.stat-cell-head + .stat-value
  for (const cell of document.querySelectorAll('.stat-cell, .stat-strip .stat-cell')) {
    const head = cell.querySelector('.stat-cell-head')?.innerText?.trim() || '';
    const value = cell.querySelector('.stat-value')?.innerText?.trim() || '';
    if (!head) continue;
    const num = firstNumber(value);
    if (Number.isFinite(num)) out[head] = num;
    out[head + '#raw'] = value;
  }
  // Overview 结构：.stat-card .stat-copy span(label) + strong(value)
  for (const card of document.querySelectorAll('.stat-card')) {
    const label = card.querySelector('.stat-copy span')?.innerText?.trim() || '';
    const raw = card.querySelector('.stat-copy strong')?.innerText?.trim() || '';
    if (!label) continue;
    const num = firstNumber(raw);
    if (Number.isFinite(num)) out[label] = num;
    // 原始文案留一份：Overview 的「65/104 台」要同时核对分子与分母
    out[label + '#raw'] = raw;
  }
  return out;
})()`

for (const [name, route] of PAGES) {
  await c.send('Page.navigate', { url: `${BASE}${route}` })
  await sleep(3600)
  // 非玻璃皮肤：用 MutationObserver 持续移除 data-skin，防止 useGlassSkin 在路由切换后重写
  if (SKIN === 'plain') {
    await evaluate(`(() => {
      document.documentElement.removeAttribute('data-skin');
      if (!window.__skinGuard) {
        window.__skinGuard = new MutationObserver(() => {
          if (document.documentElement.hasAttribute('data-skin')) {
            document.documentElement.removeAttribute('data-skin');
          }
        });
        window.__skinGuard.observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin'] });
      }
    })()`)
  }
  // 预警会弹全局告警层，挡住主角图；只隐藏浮层，不改数据与页面状态
  await evaluate(`document.querySelectorAll('.alarm-overlay, .alarm-modal').forEach((el) => { el.style.display = 'none' })`)
  await sleep(400)

  const probe = await evaluate(`(() => {
    const hero = document.querySelector('.hero-chart');
    const heat = document.querySelector('.hero-heat');
    const bars = document.querySelectorAll('.hero-bars li');
    const firstCell = document.querySelector('.hero-heat-cell');
    const polyline = document.querySelector('.hero-chart-svg polyline');
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
    };
    return {
      form: hero?.dataset?.heroForm || '',
      skin: document.documentElement.getAttribute('data-skin') || '(none)',
      head: document.querySelector('.hero-chart-head')?.innerText?.trim() || '',
      note: document.querySelector('.hero-chart-note')?.innerText?.trim() || '',
      heroBox: rect(hero),
      cellBox: rect(firstCell),
      stroke: polyline ? getComputedStyle(polyline).stroke : '',
      heatRows: heat ? heat.querySelectorAll('.hero-heat-row').length : 0,
      heatCells: heat ? heat.querySelectorAll('.hero-heat-cell').length : 0,
      bars: bars.length,
      svgPoints: (document.querySelector('.hero-chart-svg polyline')?.getAttribute('points') || '').trim().split(/\\s+/).filter(Boolean).length,
      badge: document.querySelector('.runtime-mode-badge .mode-text')?.innerText?.trim() || '',
      overflowX: document.scrollingElement.scrollWidth > document.scrollingElement.clientWidth,
    };
  })()`)

  const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const file = path.join(OUT, `${name}-${SET}.${VIEW_TAG}${SKIN_TAG}.png`)
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
  fs.writeFileSync(file.replace(/\.png$/, '.json'), JSON.stringify(probe, null, 2))
  report.pages[name] = { ...probe, file }

  // KPI 自洽断言：页面指标带数字 == 全量统计接口返回值（对三页分别生效）
  const kpi = await evaluate(kpiProbeExpr)
  const expectList = []
  if (name === 'devices' && apiStats.devices) {
    expectList.push(['在线设备', apiStats.devices.online])
    expectList.push(['离线设备', apiStats.devices.offline])
  }
  if (name === 'overview' && apiStats.devices) {
    // Overview 的「在线监测设备」文案是「45/104 台」：分子与分母都要等于全量统计接口，
    // 只对分子会让「总数仍是截断数组长度」这种问题漏过。
    expectList.push(['在线监测设备', apiStats.devices.online])
    const raw = String(kpi['在线监测设备#raw'] || '')
    const shownTotal = Number(raw.split('/')[1]?.replace(/[^0-9]/g, '') || 0)
    if (shownTotal && shownTotal !== apiStats.devices.total) {
      kpiFailures += 1
      console.error(
        `  ✗ KPI 分母失败 [overview/在线监测设备]：页面总数 ${shownTotal}，接口 total ${apiStats.devices.total}`,
      )
    }
  }
  if (name === 'overview' && apiStats.warnings) {
    // Overview「当前预警事件」= warningStats.pending（活动预警，去掉终态）
    expectList.push(['当前预警事件', Number(apiStats.warnings.pending)])
  }
  if (name === 'warnings' && apiStats.warnings) {
    // Warnings「未闭环预警」= warningStats.pending
    expectList.push(['未闭环预警', Number(apiStats.warnings.pending)])
  }
  for (const [label, want] of expectList) {
    const got = kpi[label]
    if (got !== want) {
      kpiFailures += 1
      console.error(`  ✗ KPI 自洽失败 [${name}/${label}]：页面显示 ${got}，接口返回 ${want}`)
    } else {
      console.log(`  ✓ KPI 自洽 [${name}/${label}]：页面 ${got} == 接口 ${want}`)
    }
  }

  console.log(`${name} [${SET}] form=${probe.form} badge=${probe.badge} heat=${probe.heatRows}x${probe.heatCells} bars=${probe.bars} pts=${probe.svgPoints}`)
}

if (kpiFailures > 0) {
  console.error(`\n[shot-hero-forms] KPI 自洽断言失败 ${kpiFailures} 处，禁止把截图当证据。`)
  await cleanup()
  process.exit(1)
}

const reportFile = path.join(OUT, `report-${SET}${VIEW_TAG === '1440x900' ? '' : `-${VIEW_TAG}`}.json`)
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
await cleanup()
await sleep(400)
process.exit(0)
