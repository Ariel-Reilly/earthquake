#!/usr/bin/env node
/**
 * b1-two-pages.mjs —— B1 前两页（Analytics / Workbench）四视口闸门 + 三态截图
 *
 * 前置：
 *   1) fixture：`DG_FIXTURE=data|demo|empty node scripts/dev/warning-fixture-server.mjs`（:8080）
 *   2) dev：    `npx vite --host 127.0.0.1 --port 5199`（.env.local 已锁 VITE_USE_BACKEND=true）
 *   3) 浏览器：脚本自拉 headless Chrome（CDP 9338），无需手工开
 *
 * 每个视口（1920×1080 / 1440×900 / 1366×768 / 1024×768）逐页断言：
 *   a) 外层无横向溢出       document.scrollingElement.scrollWidth ≤ clientWidth + 1
 *   b) 可见 M2 材质块 ≤ 3    `[data-tier="m2"]` 且 getClientRects()>0
 *   c) 恰好 1 个可见滚动层   `[data-scroll="main"]`
 *   d) 固定层 ≤ 视口高−240   main.top（指标带+主角之上的一切）
 *   e) 滚动层可视 ≥ 240px
 *   f) 主角图存在且 form 明确（不是空字符串）
 *
 * 截图（写 docs/screenshots/<YYYY-MM-DD>-b1-two-pages/）：
 *   analytics.1440.glass.png / analytics.1440.ios.png / analytics.1366.glass.png
 *   workbench.1440.glass.png / workbench.1440.ios.png / workbench.1366.glass.png
 *   另加空态证据：analytics.1440.glass.empty.png / workbench.1440.glass.empty.png
 *   ——空态图需要在 DG_FIXTURE=empty 下单独跑一次 `--only=empty`。
 *
 * 用法：
 *   node scripts/dev/b1-two-pages.mjs            # 闸门 + 正常数据截图
 *   node scripts/dev/b1-two-pages.mjs --only=empty  # 只补空态截图（fixture 需切 empty）
 *   node scripts/dev/b1-two-pages.mjs --mode=report # 只报告不起闸门（退出码 0）
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.B1_BASE || 'http://127.0.0.1:5199'
const PORT = Number(process.env.B1_CDP_PORT || 9338)
const CHROME = process.env.B1_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const MODE = process.argv.includes('--mode=report') ? 'report' : 'gate'
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] ?? 'main'
// 仓库根（脚本位于 frontend/scripts/dev/，上三级才是仓库根）；
// 截图与其它交付脚本一致落在 <repo>/docs/screenshots/，报告落在 frontend/reports/。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const OUT_DIR = path.join(ROOT, 'docs/screenshots/2026-12-12-b1-two-pages')
const REPORTS = path.join(ROOT, 'frontend/reports')

const PAGES = [
  ['/dashboard/analytics', 'analytics', 'AnalyticsPage'],
  ['/dashboard/workbench', 'workbench', 'WorkbenchPage'],
  ['/dashboard/ai-results', 'ai-results', 'AiResultsPage'],
  ['/dashboard/real-time-map', 'map', 'RealTimeMapPage'],
]
const VIEWPORTS = [
  { w: 1920, h: 1080 },
  { w: 1440, h: 900 },
  { w: 1366, h: 768 },
  { w: 1024, h: 768 },
]
const SHOTS = [
  { name: 'analytics.1440.glass', route: '/dashboard/analytics', w: 1440, h: 900, glass: true },
  { name: 'analytics.1440.ios', route: '/dashboard/analytics', w: 1440, h: 900, glass: false },
  { name: 'analytics.1366.glass', route: '/dashboard/analytics', w: 1366, h: 768, glass: true },
  // 第二个 Tab（AI 巡检报告）单独留一张：它也吃 M2 预算（指标带 #3），必须被看见
  { name: 'analytics-report.1440.glass', route: '/dashboard/analytics', w: 1440, h: 900, glass: true, clickTab: 1 },
  { name: 'workbench.1440.glass', route: '/dashboard/workbench', w: 1440, h: 900, glass: true },
  { name: 'workbench.1440.ios', route: '/dashboard/workbench', w: 1440, h: 900, glass: false },
  { name: 'workbench.1366.glass', route: '/dashboard/workbench', w: 1366, h: 768, glass: true },
  { name: 'ai-results.1440.glass', route: '/dashboard/ai-results', w: 1440, h: 900, glass: true },
  { name: 'ai-results.1440.ios', route: '/dashboard/ai-results', w: 1440, h: 900, glass: false },
  { name: 'ai-results.1366.glass', route: '/dashboard/ai-results', w: 1366, h: 768, glass: true },
  { name: 'map.1440.glass', route: '/dashboard/real-time-map', w: 1440, h: 900, glass: true },
  { name: 'map.1440.ios', route: '/dashboard/real-time-map', w: 1440, h: 900, glass: false },
  { name: 'map.1366.glass', route: '/dashboard/real-time-map', w: 1366, h: 768, glass: true },
  { name: 'map.1440.glass.devices', route: '/dashboard/real-time-map', w: 1440, h: 900, glass: true, clickTab: 1 },
  { name: 'map.1440.glass.track', route: '/dashboard/real-time-map', w: 1440, h: 900, glass: true, clickTab: 2 },
]
// 空态证据（fixture DG_FIXTURE=empty）与 demo 态证据（DG_FIXTURE=demo，待办四类 → 分类条）
const ALT_SHOTS = {
  empty: [
    { name: 'analytics.1440.glass.empty', route: '/dashboard/analytics', w: 1440, h: 900, glass: true },
    { name: 'workbench.1440.glass.empty', route: '/dashboard/workbench', w: 1440, h: 900, glass: true },
  ],
  demo: [
    { name: 'workbench.1440.glass.demo', route: '/dashboard/workbench', w: 1440, h: 900, glass: true },
    { name: 'workbench.1366.glass.demo', route: '/dashboard/workbench', w: 1366, h: 768, glass: true },
  ],
  mask: [
    { name: 'analytics.1440.glass.masked', route: '/dashboard/analytics', w: 1440, h: 900, glass: true, maskTitles: true },
  ],
  annotate: [
    { name: 'analytics.1366.hero-annotated', route: '/dashboard/analytics', w: 1366, h: 768, glass: true, annotateHero: true },
  ],
}

/** 遮住所有标题/标签，只留数字与图形：判断「第一眼落在趋势线还是 92 分」。 */
const MASK_TITLES = `
  (() => {
    const css = \`
      .hero-chart-head strong, .panel-header h2, .mini-chart-header strong,
      .stat-cell-head, .stat-cell-note, .analytics-tab-bar,
      .ai-rank-code, .ai-rank-label, .pie-item > span, .heatmap-row > strong:first-child,
      .heatmap-row__risk, .warning-title, .warning-body p { visibility: hidden !important; }
    \`
    const style = document.createElement('style')
    style.id = '__mask-titles'
    style.textContent = css
    document.head.appendChild(style)
    return 'masked'
  })()
`

/** 给主角区画红框 + 标实测高度（1366×768 用来钉死「命中 48px 档」这件事）。 */
const ANNOTATE_HERO = `
  (() => {
    const heroChart = document.querySelector('.hero-chart')
    const mapHero = document.querySelector('[data-map-hero]')
    const hero = heroChart || mapHero
    if (!hero) return 'NO HERO'
    const r = hero.getBoundingClientRect()
    const box = document.createElement('div')
    box.id = '__hero-annot'
    Object.assign(box.style, {
      position: 'fixed', left: r.left + 'px', top: r.top + 'px',
      width: r.width + 'px', height: r.height + 'px',
      border: '2px solid #d2453f', borderRadius: '4px', zIndex: 9999, pointerEvents: 'none',
    })
    const tag = document.createElement('span')
    tag.textContent = '主角区 ' + Math.round(r.height) + 'px  (@container page height<700px 命中)'
    Object.assign(tag.style, {
      position: 'absolute', left: '0', top: '-22px', padding: '2px 8px',
      background: '#d2453f', color: '#fff', fontSize: '12px', lineHeight: '18px',
      borderRadius: '4px', whiteSpace: 'nowrap',
    })
    box.appendChild(tag)
    document.body.appendChild(box)
    return String(Math.round(r.height))
  })()
`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const FAKE_TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-admin', username: 'admin', role: 'admin', exp: 4102444800 })}.mock`
const BACKEND = process.env.B1_BACKEND || 'http://127.0.0.1:8080'

/**
 * 登录态：优先真后端签发（本轮有用户态 PG，验的是真实数据）；
 * 后端不可用时退回 mock token（fixture 场景，守卫不校验签名）。
 * 两种模式都不改判据阈值 —— 只换凭据来源，和 check-viewport-lock 同一套口径。
 */
async function acquireSession() {
  try {
    const res = await fetch(`${BACKEND}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      signal: AbortSignal.timeout(5000),
    })
    const payload = await res.json()
    const token = payload?.data?.token
    if (token) {
      return {
        token,
        user: payload.data.user ?? { id: 'u-admin', username: 'admin', name: '管理员', role: 'admin' },
        mode: 'real-login',
      }
    }
  } catch {
    /* 后端不可用 → 走 fixture 的 mock token */
  }
  return {
    token: FAKE_TOKEN,
    user: { id: 'u-admin', username: 'admin', name: '管理员', role: 'admin' },
    mode: 'mock-token',
  }
}

async function pickCdp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })
    if (r.ok) return { cdp: `http://127.0.0.1:${PORT}`, child: null }
  } catch {
    /* 未启动，自己拉一个 */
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
      `--user-data-dir=${path.join(os.tmpdir(), `dg-b1-${process.pid}`)}`,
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
  close() {
    this.ws.close()
  }
}

const PROBE = `
  (() => {
    const pathOf = (el) => {
      if (!(el instanceof Element)) return String(el)
      const parts = []
      let cur = el
      while (cur && cur !== document.documentElement && parts.length < 6) {
        let s = cur.tagName.toLowerCase()
        const cls = (cur.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 2)
        if (cls.length) s += '.' + cls.join('.')
        parts.unshift(s)
        cur = cur.parentElement
      }
      return parts.join(' > ')
    }
    const alphaOf = (v) => {
      if (!v || v === 'transparent') return 0
      const m = /rgba?\\(([^)]+)\\)/.exec(v)
      if (!m) return 1
      const parts = m[1].split(/[,/\\s]+/).filter(Boolean)
      return parts.length >= 4 ? Number(parts[3]) : 1
    }
    const radiusOk = (v) => {
      if (!v) return false
      return Number.parseFloat(v.split(/[\\s,]+/)[0]) >= 8
    }
    const sc = document.scrollingElement
    const vh = innerHeight

    const m2 = [...document.querySelectorAll('[data-tier="m2"]')].filter((e) => e.getClientRects().length > 0)
    const mains = [...document.querySelectorAll('[data-scroll="main"]')].filter((e) => e.getClientRects().length > 0)
    const main = mains[0] || null
    const mainRect = main ? main.getBoundingClientRect() : null

    const candidates = [...document.querySelectorAll('[data-tier], .panel, .stat-card, .stat-strip, .chart-card, .ref-panel, .ref-rail, .insp-chart-card, .heatmap-card')]
      .filter((e) => e.getClientRects().length > 0)
    const computed = candidates.filter((e) => {
      const s = getComputedStyle(e)
      const bgOk = alphaOf(s.backgroundColor) > 0.02 || s.backgroundImage !== 'none'
      const edgeOk = (s.backdropFilter || 'none') !== 'none' || alphaOf(s.borderTopColor) > 0
      return bgOk && radiusOk(s.borderRadius) && edgeOk
    })

    // 裁切嫌疑：overflow:hidden 且内容高于自身（排除滚动层本身、覆盖层与 sr-only 无障碍文本）
    const clipped = [...document.querySelectorAll('body *')].filter((e) => {
      if (!(e instanceof Element)) return false
      if (e.closest('.dg-overlay')) return false
      if (e.classList.contains('sr-only')) return false
      const s = getComputedStyle(e)
      if (s.overflowY !== 'hidden') return false
      return e.clientHeight > 0 && e.scrollHeight > e.clientHeight + 2
    }).map((e) => ({ path: pathOf(e), scrollHeight: e.scrollHeight, clientHeight: e.clientHeight }))

    const heroChart = document.querySelector('.hero-chart')
    const mapHero = document.querySelector('[data-map-hero]')
    const hero = heroChart || mapHero
    return JSON.stringify({
      viewport: { w: innerWidth, h: vh },
      outer: { scrollWidth: sc.scrollWidth, clientWidth: sc.clientWidth, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight },
      m2Visible: m2.length,
      m2Paths: m2.map(pathOf),
      computedMaterials: computed.length,
      computedPaths: computed.map(pathOf),
      mainCount: mains.length,
      main: main ? {
        path: pathOf(main),
        top: Math.round(mainRect.top),
        clientHeight: main.clientHeight,
        scrollHeight: main.scrollHeight,
        overflowing: main.scrollHeight > main.clientHeight + 1,
      } : null,
      hero: hero ? {
        form: heroChart ? hero.getAttribute('data-hero-form') : 'map',
        height: Math.round(hero.getBoundingClientRect().height),
        text: heroChart ? (hero.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80) : '',
      } : null,
      clipped,
      path: location.pathname,
    })
  })()
`

const session = await acquireSession()
console.log(`  登录态：${session.mode}`)
const { cdp, child } = await pickCdp()
mkdirSync(OUT_DIR, { recursive: true })
const results = []
const shots = []
try {
  const tab = await (await fetch(`${cdp}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })).json()
  const c = new Cdp(tab.webSocketDebuggerUrl)
  await c.open()
  await c.send('Page.enable')
  await c.send('Runtime.enable')
  await c.send('Page.navigate', { url: `${BASE}/` })
  await sleep(1500)
  // 双层 stringify：一层只会把 "[object Object]" 存进 localStorage（历史踩坑）
  await c.send('Runtime.evaluate', {
    expression: `localStorage.setItem('disasterguard_token',${JSON.stringify(session.token)});localStorage.setItem('disasterguard_user',${JSON.stringify(
      JSON.stringify(session.user),
    )});localStorage.setItem('disasterguard_skin','glass');`,
  })

  if (ONLY === 'main') {
    // ── 四视口闸门 ──
    for (const vp of VIEWPORTS) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: false })
      for (const [route, key, name] of PAGES) {
        await c.send('Page.navigate', { url: `${BASE}${route}` })
        await sleep(2600)
        await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass')` })
        await sleep(300)
        const probe = await c.send('Runtime.evaluate', { expression: PROBE, returnByValue: true })
        if (probe.exceptionDetails) throw new Error(`${name}: ${probe.exceptionDetails.text}`)
        const d = JSON.parse(probe.result.value)
        const budget = d.viewport.h - 240
        const checks = {
          a: d.outer.scrollWidth <= d.outer.clientWidth + 1,
          b: d.m2Visible <= 3,
          c: d.mainCount === 1,
          d: d.main ? d.main.top <= budget : false,
          e: d.main ? d.main.clientHeight >= 240 : false,
          f: Boolean(d.hero && d.hero.form && d.hero.height > 0),
        }
        results.push({
          ...d,
          key,
          name,
          route,
          viewportLabel: `${vp.w}x${vp.h}`,
          budget,
          checks,
          pass: Object.values(checks).every(Boolean) && d.clipped.length === 0,
        })
        console.log(
          `${vp.w}x${vp.h} ${name.padEnd(14)} ${Object.values(checks).every(Boolean) && !d.clipped.length ? 'PASS' : 'FAIL'}` +
            `  M2=${d.m2Visible} computed=${d.computedMaterials} hero=${d.hero?.form ?? '—'}@${d.hero?.height ?? 0}px` +
            `  mainTop=${d.main?.top ?? '—'}≤${budget} mainH=${d.main?.clientHeight ?? '—'} clip=${d.clipped.length}`,
        )
        if (d.clipped.length) console.log(`   ⚠ 裁切：${JSON.stringify(d.clipped.slice(0, 3))}`)
      }
    }

    // ── 三张图 / 页 ──
    for (const shot of SHOTS) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: shot.w, height: shot.h, deviceScaleFactor: 1, mobile: false })
      await c.send('Page.navigate', { url: `${BASE}${shot.route}` })
      await sleep(2800)
      await c.send('Runtime.evaluate', {
        expression: shot.glass
          ? `document.documentElement.setAttribute('data-skin','glass')`
          : `document.documentElement.removeAttribute('data-skin')`,
      })
      await sleep(450)
      if (shot.maskTitles) {
        await c.send('Runtime.evaluate', { expression: MASK_TITLES, returnByValue: true })
        await sleep(400)
      }
      if (shot.annotateHero) {
        const h = await c.send('Runtime.evaluate', { expression: ANNOTATE_HERO, returnByValue: true })
        console.log(`   hero 实测高度 = ${h.result?.value}px`)
        await sleep(600)
        const chk = await c.send('Runtime.evaluate', {
          expression: `(() => { const b = document.getElementById('__hero-annot'); if (!b) return 'MISSING'; const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return JSON.stringify({ top: Math.round(r.top), h: Math.round(r.height), border: cs.borderTopWidth, z: cs.zIndex }) })()`,
          returnByValue: true,
        })
        console.log(`   标注框：${chk.result?.value}`)
      }
      if (shot.clickTab != null) {
        await c.send('Runtime.evaluate', {
          expression: `(document.querySelectorAll('.analytics-tab-btn')[${shot.clickTab}] || document.querySelectorAll('.inline-tab')[${shot.clickTab}])?.click()`,
        })
        await sleep(2600)
      }
      const png = await c.send('Page.captureScreenshot', { format: 'png' })
      const file = path.join(OUT_DIR, `${shot.name}.png`)
      writeFileSync(file, Buffer.from(png.data, 'base64'))
      shots.push({ ...shot, file })
      console.log(`📸 ${shot.name} → ${path.relative(ROOT, file)}`)
    }
  } else {
    // ── 空态 / demo 态证据（fixture 需 DG_FIXTURE=empty | demo）──
    for (const shot of ALT_SHOTS[ONLY] ?? []) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: shot.w, height: shot.h, deviceScaleFactor: 1, mobile: false })
      await c.send('Page.navigate', { url: `${BASE}${shot.route}` })
      await sleep(2800)
      await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass')` })
      await sleep(450)
      if (shot.maskTitles) {
        await c.send('Runtime.evaluate', { expression: MASK_TITLES, returnByValue: true })
        await sleep(400)
      }
      if (shot.annotateHero) {
        const h = await c.send('Runtime.evaluate', { expression: ANNOTATE_HERO, returnByValue: true })
        console.log(`   hero 实测高度 = ${h.result?.value}px`)
        await sleep(600)
      }
      const probe = await c.send('Runtime.evaluate', { expression: PROBE, returnByValue: true })
      const d = JSON.parse(probe.result.value)
      const png = await c.send('Page.captureScreenshot', { format: 'png' })
      const file = path.join(OUT_DIR, `${shot.name}.png`)
      writeFileSync(file, Buffer.from(png.data, 'base64'))
      shots.push({ ...shot, file })
      console.log(`📸 ${shot.name}   hero=${d.hero?.form}  "${d.hero?.text ?? ''}"  M2=${d.m2Visible}`)
    }
  }
  c.close()
} finally {
  if (child) child.kill()
}

const failed = results.filter((r) => !r.pass)
mkdirSync(REPORTS, { recursive: true })
if (results.length) {
  writeFileSync(
    path.join(REPORTS, 'b1-two-pages.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), viewports: VIEWPORTS.map((v) => `${v.w}x${v.h}`), results, shots }, null, 2),
  )
  const lines = [
    '# B1 前两页 · 四视口闸门（glass）',
    '',
    '判据：a 无横向溢出 / b 可见 M2 ≤ 3 / c 唯一滚动层 / d 固定层 ≤ 视口高−240 / e 滚动层 ≥ 240px / f 主角图有形态 / 0 裁切',
    '',
    '| 视口 | 页面 | M2 | computed | 主角 | 固定层 | 上限 | 滚动层高 | 裁切 | 结论 |',
    '|---|---|---:|---:|---|---:|---:|---:|---:|---|',
  ]
  for (const r of results) {
    lines.push(
      `| ${r.viewportLabel} | ${r.name} | ${r.m2Visible} | ${r.computedMaterials} | ${r.hero?.form ?? '—'} ${r.hero?.height ?? 0}px | ${r.main?.top ?? '—'} | ${r.budget} | ${r.main?.clientHeight ?? '—'} | ${r.clipped.length} | ${r.pass ? 'PASS' : 'FAIL'} |`,
    )
  }
  writeFileSync(path.join(REPORTS, 'b1-two-pages.txt'), lines.join('\n') + '\n')
  console.log(`\n${MODE === 'gate' ? (failed.length ? '❌ GATE FAIL' : '✅ GATE PASS') : 'ℹ REPORT'}：${results.length - failed.length}/${results.length}`)
}
process.exit(MODE === 'gate' && failed.length ? 1 : 0)
