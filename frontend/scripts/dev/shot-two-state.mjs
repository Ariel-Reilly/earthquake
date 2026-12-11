#!/usr/bin/env node
/**
 * shot-two-state.mjs —— §4 每页两态截图（data-skin=glass 开 / 关）
 * 依赖：warning-fixture-server(:5188) + dev server(:5199, VITE_USE_BACKEND=true) + CDP(:9336)
 * 用法：node scripts/dev/shot-two-state.mjs [pageName ...]
 * 不传参数则截全部 5 页。
 */
import { writeFileSync, mkdirSync } from 'node:fs'

const CDP = process.env.SHOT_CDP || 'http://127.0.0.1:9336'
const APP = process.env.SHOT_APP || 'http://127.0.0.1:5199'
const OUT = process.env.SHOT_OUT || 'E:/Projects/DisasterGuard/docs/screenshots/2026-12-11-phase5-visual'
mkdirSync(OUT, { recursive: true })

const ALL = [
  ['/dashboard/devices', 'devices'],
  ['/dashboard/warnings', 'warnings'],
  ['/dashboard/confirmation-workbench', 'confirmation-workbench'],
  ['/dashboard/emergency', 'emergency'],
  ['/dashboard/system-monitor', 'system-monitor'],
  ['/dashboard/hazards', 'hazards'],
]
const wanted = process.argv.slice(2)
const PAGES = wanted.length ? ALL.filter(([, n]) => wanted.includes(n)) : ALL

const targets = await (await fetch(`${CDP}/json/list`)).json()
let tab = targets.find((t) => t.type === 'page' && t.url.startsWith(APP))
if (!tab) tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent(APP)}`, { method: 'PUT' })).json()
const ws = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true })
  ws.addEventListener('error', rej, { once: true })
})
let id = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result ?? msg.error)
    pending.delete(msg.id)
  }
})
const send = (m, p = {}) =>
  new Promise((res) => {
    const mid = ++id
    pending.set(mid, res)
    ws.send(JSON.stringify({ id: mid, method: m, params: p }))
  })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await send('Page.enable')
await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

// 注入管理员会话（绕过登录弹窗）
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-admin', username: 'admin', role: 'admin', exp: 4102444800 })}.mock`
await send('Page.navigate', { url: APP })
await sleep(600)
await send('Runtime.evaluate', {
  expression: `localStorage.setItem('disasterguard_token','${token}');localStorage.setItem('disasterguard_user',JSON.stringify({id:'u-admin',username:'admin',name:'管理员',role:'admin'}));`,
})

const results = []
for (const [route, name] of PAGES) {
  for (const skin of ['glass-on', 'glass-off']) {
    // 先设置 html[data-skin]，再导航到目标页（应用初始化由 localStorage 读皮肤偏好）
    await send('Runtime.evaluate', {
      expression: `localStorage.setItem('disasterguard_skin','${skin === 'glass-on' ? 'glass' : 'ios'}');`,
    })
    await send('Page.navigate', { url: `${APP}${route}` })
    await sleep(3200)
    // 这些页路由无 meta.skin，应用默认不写属性；截图时强制切换以验证两态。
    // glass-off = 完全移除属性（回到默认回退态），glass-on = 设为 glass。
    await send('Runtime.evaluate', {
      expression:
        skin === 'glass-on'
          ? `document.documentElement.setAttribute('data-skin','glass');`
          : `document.documentElement.removeAttribute('data-skin');`,
    })
    await sleep(400)
    const probe = await send('Runtime.evaluate', {
      expression: `(() => {
        const err = document.querySelector('.warning-load-error,[class*=load-error]');
        const rows = document.querySelectorAll('.warning-item,.queue-row,.fip-row,.device-row,.kpi-cell,.stat-cell').length;
        // band 口径：统计 DOM 中全部可见的 [data-tier="m2"] 元素，不是只数 .stat-strip。
        // 指标带、列表卡、详情面板只要带 m2 都计入；弹窗 v-if=false 不渲染，故不计入。
        // DevicesPage 的 band=2 = .stats-grid.stat-strip[data-tier="m2"]（指标带）
        //                         + .panel.warning-panel[data-tier="m2"]（列表卡）。
        const band = document.querySelectorAll('[data-tier="m2"]').length;
        const skin = document.documentElement.getAttribute('data-skin');
        const login = document.body.innerText.includes('登录') && document.querySelector('input[type=password]');
        // 弹窗默认不渲染/不可见：证明它不构成页面同一时刻的第 4 个材质块。
        const dialog = document.querySelector('.modal-card[data-tier="m2"]');
        const dialogHidden = !dialog || dialog.getClientRects().length === 0;
        return JSON.stringify({ err: !!err, rows, band, skin, login: !!login, dialogHidden, title: document.title });
      })()`,
      returnByValue: true,
    })
    const d = JSON.parse(probe.result.value)
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    const file = `${OUT}/${name}.${skin}.png`
    writeFileSync(file, Buffer.from(shot.data, 'base64'))
    results.push({ route, name, skin, file, ...d })
    console.log(
      `${(name + '/' + skin).padEnd(38)} rows=${String(d.rows).padEnd(3)} band=${String(d.band).padEnd(2)} skin=${String(d.skin).padEnd(5)} err=${d.err} login=${d.login} dialogHidden=${d.dialogHidden}`,
    )
  }
}
writeFileSync(`${OUT}/index.json`, JSON.stringify(results, null, 2))
ws.close()
