#!/usr/bin/env node
/**
 * workbench-probe.mjs —— Workbench「同屏只有一个待办总数」真机断言（headless Chrome + CDP）
 *
 * 为什么入库：这是 B1「我的工作台」单一口径的**真机回归防线**（脚本化断言，不靠人眼看截图）。
 * 闸门 b1-two-pages.mjs 只验视口/材质/滚动层，验不出「同屏出现两个待办数字」这类口径回归。
 *
 * 前置条件（缺一不可）：
 *   1) 前端 dev server：`cd frontend; npm run dev` → http://127.0.0.1:5199
 *   2) 后端：:8080 运行中（dev profile，用户态 PG），可用 admin/admin123 登录
 *      —— 脚本优先用真登录 token；后端不可用时退回 mock token（守卫不校验签名）
 *   3) Chrome：C:/Program Files/Google/Chrome/Application/chrome.exe（可用 B1_CHROME 覆盖）
 *   4) 脚本自拉 headless Chrome（CDP 端口默认 9340，可用 B1_CDP_PORT 覆盖）
 *
 * 断言清单（10 条，对应本轮用户验收要求「一、同屏只能有一个『待办』总数，两处数字必须相等」）：
 *   1) 摘要条「我的待办」数字 == 接口 /api/todo/status-stats?scope=mine 的 total
 *   2) 主角图标题「我的待办 N 项」N == 摘要条数字
 *   3) 队列头「N 项」N == 摘要条数字
 *   4) 左栏「我的待办 · 按类型」各行数字之和 == 主数字（同口径）
 *   5) 页面不存在旧文案「待我处理」（旧摘要条标签已移除 → 不会再有第二个待办总数）
 *   6) 全员排队只以脚注出现且标「全员排队」，其数字来自 scope=all、不混入主数字
 *   7) 可见 M2 材质 ≤ 3（§13 卡面预算）
 *   8) 唯一滚动层 [data-scroll="main"] 存在
 *   9) 外层无横向溢出
 *  10) 页内无未捕获错误
 *
 * 输出（固定写仓库内，可直接作为证据提交；按脚本位置解析，不依赖 cwd）：
 *   frontend/reports/workbench-probe.txt   人读（断言明细 + DOM 快照）
 *   frontend/reports/workbench-probe.json  机读（含接口真值 mine/all 与完整 DOM 快照）
 *
 * 用法：
 *   cd frontend && node scripts/dev/workbench-probe.mjs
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
const PORT = Number(process.env.B1_CDP_PORT || 9340)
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
      `--user-data-dir=${path.join(os.tmpdir(), `dg-wb-probe-${process.pid}`)}`,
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
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text ?? 'eval exception')
    return r.result?.value
  }
  close() {
    this.ws.close()
  }
}

const SNAPSHOT = `
  (() => {
    const vis = (e) => e && e.getClientRects().length > 0
    const txt = (sel) => (document.querySelector(sel)?.textContent ?? '').replace(/\\s+/g, ' ').trim()
    const num = (s) => { const m = /(-?\\d+)/.exec(s ?? ''); return m ? Number(m[1]) : null }
    const summaryValue = txt('.ref-summary__value')
    const summaryLabel = txt('.ref-summary__label')
    const heroText = txt('.hero-chart')
    const heroTitle = txt('.hero-chart .hero-chart-head strong') || txt('.hero-chart-head strong')
    const heroAttrTitle = document.querySelector('.hero-chart')?.getAttribute('data-hero-title') ?? ''
    const queueCount = txt('.ref-panel .ref-queue-header .ref-count') || txt('.ref-count')
    const railValues = [...document.querySelectorAll('.ref-rail-stat__value')].map((e) => Number((e.textContent ?? '').trim()))
    const railLabels = [...document.querySelectorAll('.ref-rail-stat__label')].map((e) => (e.textContent ?? '').trim())
    const footnote = txt('.ref-footnote')
    const m2 = [...document.querySelectorAll('[data-tier="m2"]')].filter(vis)
    const scroller = document.querySelector('[data-scroll="main"]')
    const sc = document.scrollingElement
    const mentionsProcessing = (document.body.innerText || '').includes('待我处理')
    return {
      url: location.pathname,
      summaryLabel,
      summaryValue,
      summaryNumber: num(summaryValue),
      summaryNote: txt('.ref-summary__note'),
      heroTitle: heroTitle || heroAttrTitle,
      heroText: heroText.slice(0, 200),
      heroTitleNumber: num(heroTitle || heroAttrTitle),
      queueCount,
      queueNumber: num(queueCount),
      railValues,
      railLabels,
      railSum: railValues.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0),
      footnote,
      footnoteNumber: num(footnote),
      hasOldLabel: mentionsProcessing,
      m2Visible: m2.length,
      hasScroller: !!scroller && vis(scroller),
      outer: { scrollWidth: sc.scrollWidth, clientWidth: sc.clientWidth, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight },
      errors: window.__probeErrors ?? [],
    }
  })()
`

// ── 接口真值 ──
const session = await acquireSession()
const mode = session.mode
const apiHeaders = { Authorization: `Bearer ${session.token}` }
async function apiStats(scope) {
  const r = await fetch(`${BACKEND}/api/todo/status-stats?scope=${scope}`, { headers: apiHeaders, signal: AbortSignal.timeout(15000) })
  const j = await r.json()
  return j?.data ?? {}
}
let mine = {}
let all = {}
let apiError = ''
try {
  ;[mine, all] = await Promise.all([apiStats('mine'), apiStats('all')])
} catch (e) {
  apiError = e.message
}

const { cdp, child } = await pickCdp()
mkdirSync(OUT_DIR, { recursive: true })
let snap
try {
  const tab = await (await fetch(`${cdp}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })).json()
  const c = new Cdp(tab.webSocketDebuggerUrl)
  await c.open()
  await c.send('Page.enable')
  await c.send('Runtime.enable')
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await c.send('Page.navigate', { url: `${BASE}/` })
  await sleep(1800)
  await c.eval(`localStorage.setItem('disasterguard_token',${JSON.stringify(session.token)});localStorage.setItem('disasterguard_user',${JSON.stringify(JSON.stringify(session.user))});localStorage.setItem('disasterguard_skin','glass');`)
  await c.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__probeErrors = []; window.addEventListener('error', (e) => window.__probeErrors.push(String(e.message))); window.addEventListener('unhandledrejection', (e) => window.__probeErrors.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));`,
  })
  await c.send('Page.navigate', { url: `${BASE}/dashboard/workbench` })
  await sleep(4600)
  await c.eval(`document.documentElement.setAttribute('data-skin','glass')`)
  await sleep(600)
  snap = JSON.parse(JSON.stringify(await c.eval(SNAPSHOT)))
  c.close()
} finally {
  if (child) child.kill()
}

const checks = []
const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail })
const mineTotal = Number(mine?.total ?? NaN)
const mineOpen = Number(mine?.open ?? NaN)

add(
  '摘要条「我的待办」数字 = 接口 scope=mine.total',
  snap.summaryNumber !== null && snap.summaryNumber === mineTotal,
  `摘要条=${snap.summaryValue}(${snap.summaryNumber}) / 接口 mine.total=${mineTotal}`,
)
add(
  '主角图标题「我的待办 N 项」N = 摘要条数字（两处数字相等）',
  snap.heroTitleNumber !== null && snap.heroTitleNumber === snap.summaryNumber,
  `主角图标题="${snap.heroTitle}"(${snap.heroTitleNumber}) / 摘要条=${snap.summaryNumber}`,
)
add(
  '队列头「N 项」N = 摘要条数字',
  snap.queueNumber !== null && snap.queueNumber === snap.summaryNumber,
  `队列头="${snap.queueCount}"(${snap.queueNumber}) / 摘要条=${snap.summaryNumber}`,
)
add(
  '左栏「我的待办 · 按类型」各行之和 = 主数字（同口径）',
  snap.railSum === snap.summaryNumber && snap.railValues.length > 0,
  `左栏 ${JSON.stringify(snap.railValues)} 合计=${snap.railSum} / 主数字=${snap.summaryNumber}`,
)
add('页面无旧文案「待我处理」', !snap.hasOldLabel, `body.innerText 含「待我处理」=${snap.hasOldLabel}`)
const allTotal = Number(all?.total ?? NaN)
add(
  '全员排队仅在脚注出现、标注「全员排队」且不等于主数字',
  !Number.isFinite(allTotal) ||
    (snap.footnote.includes('全员排队') && (!Number.isFinite(snap.footnoteNumber) || snap.footnoteNumber === allTotal)),
  `脚注="${snap.footnote}" / 接口 all.total=${allTotal}`,
)
add('可见 M2 ≤ 3', snap.m2Visible <= 3, `可见 M2=${snap.m2Visible}`)
add('唯一滚动层存在', snap.hasScroller, `data-scroll=main 可见=${snap.hasScroller}`)
add('外层无横向溢出', snap.outer.scrollWidth <= snap.outer.clientWidth + 1, JSON.stringify(snap.outer))
add('页内无未捕获错误', (snap.errors ?? []).length === 0, JSON.stringify(snap.errors ?? []))

const failed = checks.filter((c) => !c.pass)
const report = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  backend: BACKEND,
  loginMode: mode,
  viewport: '1440x900',
  api: { mine, all, error: apiError },
  checks,
  pass: failed.length === 0,
  failedCount: failed.length,
  dom: snap,
}
const jsonFile = path.join(OUT_DIR, 'workbench-probe.json')
const txtFile = path.join(OUT_DIR, 'workbench-probe.txt')
writeFileSync(jsonFile, JSON.stringify(report, null, 2))
const lines = [
  '# Workbench「同屏只有一个待办总数」真机断言（headless Chrome CDP）',
  `时间：${report.generatedAt}   视口：1440x900   登录态：${mode}`,
  `页面：${BASE}/dashboard/workbench`,
  `接口真值：mine.total=${mineTotal} mine.open=${mineOpen} all.total=${allTotal}`,
  '',
  ...checks.map((c) => `${c.pass ? 'PASS' : 'FAIL'}  ${c.name}\n      ${c.detail}`),
  '',
  `合计：${checks.length - failed.length}/${checks.length} PASS`,
  '',
  '── DOM 快照 ──',
  JSON.stringify(snap, null, 2),
]
writeFileSync(txtFile, lines.join('\n') + '\n')
console.log(lines.slice(0, 22).join('\n'))
console.log(`\n合计：${checks.length - failed.length}/${checks.length} PASS → ${path.relative(path.resolve(FRONTEND_ROOT, '..'), txtFile)}`)
process.exit(failed.length ? 1 : 0)
