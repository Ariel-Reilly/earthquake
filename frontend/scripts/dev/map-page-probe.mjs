#!/usr/bin/env node
/**
 * map-page-probe.mjs —— 监测地图页真机断言（headless Chrome + CDP）
 *
 * 为什么入库：这是「地图即主角」这一页的**真机回归防线**。闸门 b1-two-pages.mjs 只验
 * 视口锁定/材质预算/滚动层/主角形态，验不出「设备类型图例为空」「点位没铺到地图」
 * 「tab 往返后地图白图/半幅」这类运行态问题——本轮 T6→T9 的阻断级 bug 全是靠它抓到的。
 *
 * 前置条件（缺一不可）：
 *   1) 前端 dev server：`cd frontend; npm run dev` → http://127.0.0.1:5199
 *   2) 后端：:8080 运行中（dev profile，用户态 PG），可用 admin/admin123 登录
 *      —— 图例/图层计数/点位会直接与接口真值（/api/devices|hazards|warnings/viewport）比对
 *   3) Chrome：C:/Program Files/Google/Chrome/Application/chrome.exe（可用 B1_CHROME 覆盖）
 *   4) 脚本自拉 headless Chrome（CDP 端口默认 9339，可用 B1_CDP_PORT 覆盖）
 *
 * 断言清单（19 条）：
 *   1) .legend-list--types li 恰好 6 行且每行可见
 *   2) 图例每行带正整数，且 6 行合计 = 接口 top6 合计（8 类取前 6：98，不等于设备总数 104）
 *   3) 无 .legend-empty（「当前视野没有设备」不应出现）
 *   4) 左栏图层计数与接口一致（灾害 5 / 设备 104 / 预警 593）
 *   5) [data-map-hero] 存在且可见（地图即主角）
 *   6) 点位已铺到地图：controller.getItems() ≥ 灾害+设备+预警（702）
 *   7) 页内无未捕获错误（window error + CDP exception 双通道）
 *   8) 三 tab 的 .map-layout 几何完全一致（布局不切换）
 *   9) 三 tab 的舞台几何完全一致
 *  10) 三 tab 的滚动层（左栏）几何完全一致
 *  11) 固定栈高度三 tab 一致（差 ≤1px）
 *  12) 三 tab 布局列一致（grid-template-columns）
 *  13) 三 tab 外层均无滚动
 *  14) 三 tab 唯一滚动层仍是左栏
 *  15) 三个 tab 按钮文案 = 态势总览/设备分布/轨迹回放
 *  16) T9 track tab 下地图舞台仍可见（地图常驻、永不 display:none）
 *  17) T9 轨迹回放是绝对定位覆盖层且与舞台同几何（不切布局）
 *  18) T6/T9 往返回切后地图不白图（canvas≥1、舞台可见、点位 702）
 *  19) T7 往返回切后画布尺寸满幅（OL map.getSize == 容器 CSS 尺寸 == 舞台尺寸）
 *
 * T6→T9 修复背景（本脚本正是其回归防线）：
 *   T6 地图 tab 回切白图（v-if 移除 DOM、OL 绑旧元素）→ v-show；
 *   T7 v-show 恢复后 OL 画布尺寸没同步 → ResizeObserver + syncMapSize；
 *   T8 updateSize 后异步 render 重绘不完整 → 补 renderSync；
 *   T9 干脆让地图常驻、轨迹回放改为覆盖层，从结构上消除 display:none 竞态。
 *   （另：图例曾经因 `Map` 图标遮蔽全局构造器抛错被 catch 吞掉，见 #2/#3 断言。）
 *
 * 输出（固定写仓库内，可直接作为证据提交；按脚本位置解析，不依赖 cwd）：
 *   frontend/reports/map-page-probe.txt   人读（19 条断言 + 诊断 + 初始态快照）
 *   frontend/reports/map-page-probe.json  机读（含诊断/API 真值/逐 tab 快照）
 *
 * 用法：
 *   cd frontend && node scripts/dev/map-page-probe.mjs
 *   环境变量：B1_BASE / B1_BACKEND / B1_CDP_PORT / B1_CHROME
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库内固定输出目录：frontend/reports（本文件位于 frontend/scripts/dev/ → '../..' 即 frontend/）
const FRONTEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const REPORTS = path.join(FRONTEND_ROOT, 'reports')
const OUT_DIR = REPORTS

const BASE = process.env.B1_BASE || 'http://127.0.0.1:5199'
const BACKEND = process.env.B1_BACKEND || 'http://127.0.0.1:8080'
const PORT = Number(process.env.B1_CDP_PORT || 9339)
const CHROME = process.env.B1_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const FAKE_TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-admin', username: 'admin', role: 'admin', exp: 4102444800 })}.mock`

async function acquireSession() {
  try {
    const res = await fetch(`${BACKEND}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      signal: AbortSignal.timeout(8000),
    })
    const payload = await res.json()
    const token = payload?.data?.token
    if (token) {
      return { token, user: payload.data.user ?? { username: 'admin', name: '管理员', role: 'admin' }, mode: 'real-login' }
    }
  } catch (e) {
    console.log(`  登录失败（将退回 mock token）：${e.message}`)
  }
  return { token: FAKE_TOKEN, user: { id: 'u-admin', username: 'admin', name: '管理员', role: 'admin' }, mode: 'mock-token' }
}

async function pickCdp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })
    if (r.ok) return { cdp: `http://127.0.0.1:${PORT}`, child: null }
  } catch {
    /* not up */
  }
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars=false',
      '--remote-allow-origins=*',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${path.join(os.tmpdir(), `dg-map-probe-${process.pid}`)}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  for (let i = 0; i < 60; i += 1) {
    await sleep(250)
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (r.ok) return { cdp: `http://127.0.0.1:${PORT}`, child }
    } catch {
      /* retry */
    }
  }
  throw new Error('Chrome CDP 未就绪')
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.id = 0
    this.pending = new Map()
    this.events = []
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
        return
      }
      // 收集控制台错误 / 未捕获异常 / 日志（Vue 渲染错误不一定冒泡到 window.onerror）
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails
        this.events.push({ kind: 'exception', text: d?.exception?.description ?? d?.text ?? '' })
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const type = msg.params?.type
        if (type === 'error' || type === 'warning') {
          const text = (msg.params?.args ?? []).map((a) => a?.value ?? a?.description ?? '').join(' ')
          this.events.push({ kind: `console.${type}`, text: String(text).slice(0, 400) })
        }
      } else if (msg.method === 'Log.entryAdded') {
        const en = msg.params?.entry
        if (en && (en.level === 'error' || en.level === 'warning')) {
          this.events.push({ kind: `log.${en.level}`, text: String(en.text ?? '').slice(0, 400) })
        }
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
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text ?? 'eval exception')
    return r.result?.value
  }
  close() {
    this.ws.close()
  }
}

/** 页内一次性采集：图例行、legend-empty、图层计数、data-map-hero、布局几何
 *  注：设备类型图例按 buildDeviceTypeRows 的 top-6 取（真实 8 类，取数量前 6 类），
 *      所以 6 行数字之和 = top6 合计，不等于设备总数 104（余下 weather_station 4 + soil_moisture 2）。
 */
const SNAPSHOT = `
  (() => {
    const vis = (e) => e && e.getClientRects().length > 0
    const rows = [...document.querySelectorAll('.legend-list--types li')].map((li) => ({
      label: (li.querySelector('.legend-label')?.textContent ?? '').trim(),
      countText: (li.querySelector('.legend-count')?.textContent ?? '').trim(),
      count: Number.parseInt((li.querySelector('.legend-count')?.textContent ?? '').trim(), 10),
      visible: vis(li),
    }))
    const layerRows = [...document.querySelectorAll('.layer-panel > ul > li')].map((li) => ({
      label: (li.querySelector('.lbl')?.textContent ?? '').trim(),
      countText: (li.querySelector('.count')?.textContent ?? '').trim(),
    }))
    const heroEl = document.querySelector('[data-map-hero]')
    const layout = document.querySelector('.map-layout')
    // T9：地图舞台常驻可见；兜底取「当前可见的那个舞台」做几何比对（防止未来结构变化拿到 0×0 假值）。
    const mapStage = document.querySelector('.map-stage')
    const trackStage = document.querySelector('.track-stage')
    const stage = (mapStage && vis(mapStage)) ? mapStage : ((trackStage && vis(trackStage)) ? trackStage : (mapStage || trackStage))
    const scroller = document.querySelector('[data-scroll="main"]')
    const sc = document.scrollingElement
    const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) } }
    const cs = layout ? getComputedStyle(layout) : null
    return {
      url: location.pathname,
      legendRows: rows,
      legendEmpty: { exists: !!document.querySelector('.legend-empty'), text: (document.querySelector('.legend-empty')?.textContent ?? '').trim() },
      layerRows,
      mapHero: { exists: !!heroEl, rect: rect(heroEl), visible: vis(heroEl) },
      mapStageVisible: vis(mapStage),
      canvasCount: document.querySelectorAll('.map-stage canvas').length,
      // T9：轨迹回放是地图舞台内的绝对定位覆盖层（地图本体常驻、不隐藏）
      trackOverlay: (() => {
        const t = document.querySelector('.track-stage')
        if (!t) return null
        return { visible: vis(t), rect: rect(t), position: getComputedStyle(t).position }
      })(),
      // T7 打点：syncMapSize() 写在 .ol-map 上的容器尺寸 / OL 画布尺寸
      mapSize: document.querySelector('.ol-map')?.dataset.mapSize ?? null,
      mapPixelSize: document.querySelector('.ol-map')?.dataset.mapPixelSize ?? null,
      activeTab: [...document.querySelectorAll('.inline-tab')].findIndex((b) => b.classList.contains('active')),
      tabLabels: [...document.querySelectorAll('.inline-tab')].map((b) => b.textContent.trim()),
      layout: rect(layout),
      layoutCols: cs ? cs.gridTemplateColumns : null,
      stage: rect(stage),
      stageClass: stage?.className ?? null,
      scroller: rect(scroller),
      outer: { scrollWidth: sc.scrollWidth, clientWidth: sc.clientWidth, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight },
      heroChartCount: document.querySelectorAll('.hero-chart').length,
      errors: window.__probeErrors ?? [],
    }
  })()
`

/** 点位是否真的铺到地图：读 controller.getItems()（setHazards/setDevices/setWarnings 的注册表）。 */
const POINTS_PROBE = `
  (() => {
    const el = document.querySelector('.real-time-map-shell') || document.querySelector('.map-stage')
    let c = el && el.__vueParentComponent
    for (let i = 0; c && i < 8; i += 1, c = c.parent) {
      const ss = c.setupState
      if (ss && Object.keys(ss).includes('deviceTypeRows')) {
        const ctrl = ss.mapController
        if (!ctrl || typeof ctrl.getItems !== 'function') return JSON.stringify({ ok: false, reason: 'mapController missing', controller: String(ctrl) })
        const items = ctrl.getItems()
        const byLayer = {}
        for (const it of items) {
          const k = it && (it.__layer || it.kind || it.source || it.layer) ? String(it.__layer || it.kind || it.source || it.layer) : 'unknown'
          byLayer[k] = (byLayer[k] ?? 0) + 1
        }
        const view = ctrl.map && ctrl.map.getView ? ctrl.map.getView() : null
        return JSON.stringify({ ok: true, count: items.length, byLayer, zoom: view && view.getZoom ? Math.round(view.getZoom() * 100) / 100 : null })
      }
    }
    return JSON.stringify({ ok: false, reason: 'component not found' })
  })()
`

const CLICK_TAB = (i) => `(document.querySelectorAll('.inline-tab')[${i}]?.click(), document.querySelectorAll('.inline-tab')[${i}]?.textContent.trim())`

/** 读 Vue 组件内部状态（dev 模式 DOM 上有 __vueParentComponent），用于失败时定位根因。 */
const VUE_STATE = `
  (() => {
    const el = document.querySelector('.real-time-map-shell')
    let comp = el && el.__vueParentComponent
    const out = { found: false, chain: [] }
    let c = comp
    for (let i = 0; c && i < 8; i += 1, c = c.parent) {
      const ss = c.setupState
      const names = ss ? Object.keys(ss) : []
      out.chain.push({ level: i, hasSetup: !!ss, hasRows: names.includes('deviceTypeRows'), name: c.type && (c.type.name || c.type.__name) || null })
      if (ss && names.includes('deviceTypeRows')) {
        out.found = true
        const rows = ss.deviceTypeRows
        const payload = ss.overlaysPayload
        out.deviceTypeRows = { isArray: Array.isArray(rows), len: rows && rows.length, sample: Array.isArray(rows) ? JSON.parse(JSON.stringify(rows.slice(0, 8))) : null }
        out.overlaysPayload = payload ? { hazards: payload.hazards && payload.hazards.length, devices: payload.devices && payload.devices.length, warnings: payload.warnings && payload.warnings.length, ai: payload.ai && payload.ai.length } : null
        out.mapController = ss.mapController ? 'present' : 'null'
        out.stats = JSON.parse(JSON.stringify(ss.stats || {}))
        out.olCanvas = document.querySelectorAll('.ol-map canvas').length
        break
      }
    }
    return JSON.stringify(out)
  })()
`

/** 诊断：若图例为空但 payload 有设备、地图已就绪，手工补调一次 applyOverlays() 看是否恢复。 */
const MANUAL_APPLY = `
  (() => {
    const el = document.querySelector('.real-time-map-shell')
    let c = el && el.__vueParentComponent
    for (let i = 0; c && i < 8; i += 1, c = c.parent) {
      const ss = c.setupState
      if (ss && ss.deviceTypeRows) {
        const before = ss.deviceTypeRows.length
        try { ss.applyOverlays() } catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message) }) }
        return JSON.stringify({ ok: true, before, after: ss.deviceTypeRows.length, payloadDevices: ss.overlaysPayload && ss.overlaysPayload.devices && ss.overlaysPayload.devices.length })
      }
    }
    return JSON.stringify({ ok: false, error: 'component not found' })
  })()
`

const session = await acquireSession()
const mode = session.mode
const { cdp, child } = await pickCdp()
mkdirSync(OUT_DIR, { recursive: true })
const snaps = []
let vueState = null
let manualApply = null
let lateSnapshot = null
let consoleEvents = []
let points = { ok: false, reason: 'not run' }
let roundtripFinal = null
let roundtripPoints = { ok: false, reason: 'not run' }
try {
  const tab = await (await fetch(`${cdp}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })).json()
  const c = new Cdp(tab.webSocketDebuggerUrl)
  await c.open()
  await c.send('Page.enable')
  await c.send('Runtime.enable')
  await c.send('Log.enable')
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await c.send('Page.navigate', { url: `${BASE}/` })
  await sleep(1800)
  await c.eval(`localStorage.setItem('disasterguard_token',${JSON.stringify(session.token)});localStorage.setItem('disasterguard_user',${JSON.stringify(JSON.stringify(session.user))});localStorage.setItem('disasterguard_skin','glass');`)
  // 收集页内未捕获错误（ReferenceError 之类会抛在渲染期）
  await c.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__probeErrors = []; window.addEventListener('error', (e) => window.__probeErrors.push(String(e.message))); window.addEventListener('unhandledrejection', (e) => window.__probeErrors.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));`,
  })
  await c.send('Page.navigate', { url: `${BASE}/dashboard/real-time-map` })
  await sleep(4200)
  await c.eval(`document.documentElement.setAttribute('data-skin','glass')`)
  await sleep(600)

  const base = JSON.parse(JSON.stringify(await c.eval(SNAPSHOT)))
  base.tabKey = 'overview(初始)'
  snaps.push(base)

  // 点位是否真的铺到地图（controller.getItems 注册表）
  try {
    points = JSON.parse(await c.eval(POINTS_PROBE))
  } catch (e) {
    points = { ok: false, reason: e.message }
  }

  // 诊断：图例为空的运行时真因（Vue 内部 state + 控制台错误 + 人工补调 applyOverlays）
  let lateSnapshotLocal = null
  let manualApplyLocal = null
  try {
    await sleep(2500)
    lateSnapshotLocal = JSON.parse(JSON.stringify(await c.eval(SNAPSHOT)))
    vueState = JSON.parse(await c.eval(VUE_STATE))
    manualApplyLocal = JSON.parse(await c.eval(MANUAL_APPLY))
    await sleep(600)
    manualApplyLocal.afterLegendRows = JSON.parse(JSON.stringify(await c.eval(SNAPSHOT))).legendRows
  } catch (e) {
    vueState = { error: e.message }
  }
  lateSnapshot = lateSnapshotLocal
  manualApply = manualApplyLocal
  consoleEvents = c.events.slice(0, 40)

  for (const [i, key] of [[0, 'overview'], [1, 'devices'], [2, 'track']]) {
    const clicked = await c.eval(CLICK_TAB(i))
    await sleep(3200)
    const s = JSON.parse(JSON.stringify(await c.eval(SNAPSHOT)))
    s.tabKey = `${key}(点击=${clicked})`
    snaps.push(s)
  }

  // T6/T9：往返回切（overview→devices→track→overview→devices→track→overview）
  // 旧 bug：v-if 移除 map-stage DOM → OL controller 绑旧元素 → 回切后 canvas=0 白图。
  for (const i of [0, 1, 2, 0, 1, 2, 0]) {
    await c.eval(CLICK_TAB(i))
    await sleep(900)
  }
  await sleep(1500)
  roundtripFinal = JSON.parse(JSON.stringify(await c.eval(SNAPSHOT)))
  roundtripFinal.tabKey = 'roundtrip-overview-final'
  try {
    roundtripPoints = JSON.parse(await c.eval(POINTS_PROBE))
  } catch (e) {
    roundtripPoints = { ok: false, reason: e.message }
  }
  c.close()
} finally {
  if (child) child.kill()
}

// ── 从接口取真值（图例 top-6 与左栏图层计数的期望值）──
const apiHeaders = { Authorization: `Bearer ${session.token}` }
async function apiList(pathname) {
  const r = await fetch(`${BACKEND}${pathname}`, { headers: apiHeaders, signal: AbortSignal.timeout(15000) })
  const j = await r.json()
  const d = j?.data
  return Array.isArray(d) ? d : (d?.records ?? d?.list ?? [])
}
let api = { devices: 0, hazards: 0, warnings: 0, top6: [], top6Sum: 0, error: '' }
try {
  const [devices, hazards, warnings] = await Promise.all([
    apiList('/api/devices/viewport'),
    apiList('/api/hazards/viewport'),
    apiList('/api/warnings/viewport'),
  ])
  api.devices = devices.length
  api.hazards = hazards.length
  api.warnings = warnings.length
  const counts = new Map()
  for (const dev of devices) {
    const k = dev?.type ?? 'unknown'
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  api.top6 = sorted
  api.top6Sum = sorted.reduce((a, [, n]) => a + n, 0)
} catch (e) {
  api.error = e.message
}

// ── 断言 ──
const initial = snaps[0]
const checks = []
const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail })

add(
  '图例 .legend-list--types li 恰好 6 行',
  initial.legendRows.length === 6 && initial.legendRows.every((r) => r.visible),
  `${initial.legendRows.length} 行：` + initial.legendRows.map((r) => `${r.label}=${r.countText}`).join(' / '),
)
const legendSum = initial.legendRows.reduce((a, r) => a + (r.count || 0), 0)
add(
  '图例每行都带数字（正整数）且 6 行合计 = 接口 top6 合计',
  initial.legendRows.every((r) => Number.isInteger(r.count) && r.count > 0) && !api.error && legendSum === api.top6Sum,
  `DOM 数字=${initial.legendRows.map((r) => r.count).join('+')}=${legendSum} / 接口 top6=${JSON.stringify(api.top6)} 合计=${api.top6Sum}（设备总数 ${api.devices}）`,
)
add('无 .legend-empty（“当前视野没有设备”不出现）', !initial.legendEmpty.exists, `legend-empty exists=${initial.legendEmpty.exists}`)
const layerMap = Object.fromEntries(initial.layerRows.map((r) => [r.label, r.countText]))
add(
  '左栏图层计数非 0 且与接口一致（灾害/设备/预警）',
  !api.error &&
    Number(layerMap['灾害点']) === api.hazards &&
    Number(layerMap['监测设备']) === api.devices &&
    Number(layerMap['预警事件']) === api.warnings &&
    api.hazards > 0 &&
    api.devices > 0 &&
    api.warnings > 0,
  `DOM=${JSON.stringify(layerMap)} / 接口 hazards=${api.hazards} devices=${api.devices} warnings=${api.warnings}${api.error ? ` / 接口错误:${api.error}` : ''}`,
)
add('[data-map-hero] 存在且可见', initial.mapHero.exists && initial.mapHero.visible && (initial.mapHero.rect?.height ?? 0) > 200, JSON.stringify(initial.mapHero))
add(
  '点位已铺到地图（controller.getItems 注册表 = 灾害+设备+预警）',
  points.ok && points.count >= (api.hazards || 5) + (api.devices || 104) + (api.warnings || 593),
  JSON.stringify(points) + ` / 接口合计 ${(api.hazards || 0) + (api.devices || 0) + (api.warnings || 0)}`,
)
add('页内无未捕获错误（TDZ ReferenceError 等）', (initial.errors ?? []).length === 0 && consoleEvents.filter((e) => e.kind === 'exception').length === 0, JSON.stringify({ windowErrors: initial.errors ?? [], cdpExceptions: consoleEvents.filter((e) => e.kind === 'exception') }))

// 布局不切换 + 固定栈高度一致
const geoKeys = ['layout', 'stage', 'scroller']
for (const k of geoKeys) {
  const ref = initial[k]
  const same = snaps.every((s) => s[k] && ref && JSON.stringify(s[k]) === JSON.stringify(ref))
  const details = snaps.map((s) => `${s.tabKey}:${JSON.stringify(s[k])}`).join(' | ')
  add(`三 tab 的 ${k} 几何完全一致（布局不切换）`, same, details)
}
const stageHeights = snaps.map((s) => s.stage?.height)
add('固定栈高度三 tab 一致（stage 高度差 ≤1px）', Math.max(...stageHeights) - Math.min(...stageHeights) <= 1, `stage 高度=${stageHeights.join(' / ')}`)
const layoutColsSame = snaps.every((s) => s.layoutCols === initial.layoutCols)
add('三 tab 布局列一致（grid-template-columns）', layoutColsSame, snaps.map((s) => `${s.tabKey}:${s.layoutCols}`).join(' | '))
add('三 tab 外层均无滚动（scrollHeight == clientHeight）', snaps.every((s) => Math.abs(s.outer.scrollHeight - s.outer.clientHeight) <= 1 && s.outer.scrollWidth <= s.outer.clientWidth + 1), snaps.map((s) => `${s.tabKey}:${s.outer.scrollHeight}/${s.outer.clientHeight}`).join(' | '))
add('三 tab 唯一滚动层仍是左栏（.layer-panel）', snaps.every((s) => s.scroller && s.scroller.height > 200), snaps.map((s) => `${s.tabKey}:${s.scroller?.height}px`).join(' | '))
add('三个 tab 按钮文案 = 态势总览/设备分布/轨迹回放', initial.tabLabels.join('/') === '态势总览/设备分布/轨迹回放', initial.tabLabels.join('/'))

// T9：地图常驻（track tab 下地图舞台仍可见、不 display:none）+ 轨迹覆盖层几何
const trackSnap = snaps.find((s) => (s.tabKey ?? '').startsWith('track'))
add(
  'T9 track tab 下地图舞台仍可见（地图常驻、永不 display:none）',
  Boolean(trackSnap) && trackSnap.mapStageVisible === true && (trackSnap.stage?.height ?? 0) >= 500,
  trackSnap ? JSON.stringify({ mapStageVisible: trackSnap.mapStageVisible, stage: trackSnap.stage }) : 'track 快照缺失',
)
add(
  'T9 轨迹回放是绝对定位覆盖层且与舞台同几何（不切布局）',
  Boolean(trackSnap?.trackOverlay) &&
    trackSnap.trackOverlay.visible === true &&
    trackSnap.trackOverlay.position === 'absolute' &&
    Math.abs((trackSnap.trackOverlay.rect?.width ?? 0) - (trackSnap.stage?.width ?? 0)) <= 1 &&
    Math.abs((trackSnap.trackOverlay.rect?.height ?? 0) - (trackSnap.stage?.height ?? 0)) <= 1,
  trackSnap ? JSON.stringify({ overlay: trackSnap.trackOverlay, stage: trackSnap.stage }) : 'track 快照缺失',
)

// T6/T7：往返回切不白图 + 画布尺寸恢复满幅（overview→devices→track→overview→devices→track→overview）
const rtStage = roundtripFinal?.stage ?? {}
const rtPixel = (roundtripFinal?.mapPixelSize ?? '').split('x').map((n) => Number.parseInt(n, 10))
add(
  'T6/T9 往返回切后地图不白图（canvas≥1、舞台可见且高≥500、点位 702 仍在）',
  Boolean(roundtripFinal) &&
    roundtripFinal.canvasCount >= 1 &&
    roundtripFinal.mapStageVisible &&
    (rtStage.height ?? 0) >= 500 &&
    roundtripPoints.ok &&
    roundtripPoints.count === 702,
  JSON.stringify({
    canvasCount: roundtripFinal?.canvasCount,
    mapStageVisible: roundtripFinal?.mapStageVisible,
    stage: rtStage,
    mapSize: roundtripFinal?.mapSize,
    mapPixelSize: roundtripFinal?.mapPixelSize,
    points: roundtripPoints,
  }),
)
add(
  'T7 往返回切后画布尺寸恢复满幅（OL map.getSize == 容器 CSS 尺寸 == stage 尺寸）',
  Boolean(roundtripFinal) &&
    Array.isArray(rtPixel) &&
    rtPixel.length === 2 &&
    Number.isFinite(rtPixel[0]) &&
    Number.isFinite(rtPixel[1]) &&
    Math.abs(rtPixel[0] - (rtStage.width ?? 0)) <= 2 &&
    Math.abs(rtPixel[1] - (rtStage.height ?? 0)) <= 2,
  `OL 画布=${roundtripFinal?.mapPixelSize} / 容器=${roundtripFinal?.mapSize} / stage=${rtStage.width}x${rtStage.height}`,
)

const failed = checks.filter((c) => !c.pass)
const report = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  backend: BACKEND,
  loginMode: mode,
  viewport: '1440x900',
  checks,
  pass: failed.length === 0,
  failedCount: failed.length,
  diagnostics: { vueState, manualApply, lateSnapshotLegend: lateSnapshot?.legendRows ?? null, consoleEvents, points, roundtrip: { final: roundtripFinal, points: roundtripPoints } },
  api,
  snapshots: snaps,
}
const jsonFile = path.join(OUT_DIR, 'map-page-probe.json')
const txtFile = path.join(OUT_DIR, 'map-page-probe.txt')
writeFileSync(jsonFile, JSON.stringify(report, null, 2))
const lines = [
  '# 监测地图页真机断言（headless Chrome CDP：图例 / 点位 / 三 tab 几何 / 回切）',
  `时间：${report.generatedAt}   视口：1440x900   登录态：${mode}`,
  `页面：${BASE}/dashboard/real-time-map`,
  '',
  ...checks.map((c) => `${c.pass ? 'PASS' : 'FAIL'}  ${c.name}\n      ${c.detail}`),
  '',
  `合计：${checks.length - failed.length}/${checks.length} PASS`,
  '',
  '── 诊断（Vue 运行态 / 控制台 / 点位注册表 / 往返回切）──',
  JSON.stringify({ vueState, manualApply, points, roundtrip: { final: roundtripFinal, points: roundtripPoints }, consoleEvents }, null, 2),
  '',
  '── 初始态快照 ──',
  JSON.stringify(initial, null, 2),
]
writeFileSync(txtFile, lines.join('\n') + '\n')
console.log(lines.slice(0, 26).join('\n'))
console.log(`\n合计：${checks.length - failed.length}/${checks.length} PASS → ${path.relative(path.resolve(FRONTEND_ROOT, '..'), txtFile)}`)
process.exit(failed.length ? 1 : 0)
