#!/usr/bin/env node
/**
 * check-viewport-lock.mjs —— §13「视口锁定 + 滚动分层 + 固定栈预算」闸门（无需后端 / 数据库）
 *
 * 前置：fixture server(:8080) + dev server(:5199, VITE_USE_BACKEND=true)。
 * 复用 audit-computed-six-pages.mjs 的 CDP 通道（自拉 headless Chrome，端口 9337）。
 *
 * 每条断言（1920×1080 / 1440×900 / 1366×768 三视口，glass skin，仅已改造页）：
 *   a) document.scrollingElement.scrollHeight <= clientHeight —— 外壳不滚；
 *   b) 恰好 1 个 [data-scroll="main"] 容器 —— 滚动契约由标记声明，不再靠"谁在溢出"猜。
 *      数据未触发溢出时仍 PASS，只提示「当前数据未触发溢出」；
 *      data-scroll=main 之外若还有实际溢出的 overflow-y:auto 容器，判 FAIL；
 *   c) 该容器内有 position:sticky 的表头 / 筛选条；
 *   d) 固定层（顶栏 + 标题行 + 指标带 + 主角图，实测为列表卡上沿到视口顶的距离）
 *      ≤ 视口高 − 240px，且列表可视高度 ≥ 240px；超出则输出实测值与差值。
 * 任一失败输出元素选择器路径并 exit=1。
 *
 * 用法：node scripts/check-viewport-lock.mjs [--mode=gate|report]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.VP_BASE || 'http://127.0.0.1:5199'
const PORT = Number(process.env.VP_CDP_PORT || 9337)
const CHROME = process.env.VP_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const MODE = process.argv.includes('--mode=report') ? 'report' : 'gate'
const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reports')
const PAGES = [
  ['/dashboard/devices', 'DevicesPage'],
  ['/dashboard/warnings', 'WarningsPage'],
  // Overview 是 B1 的单页标杆：先纳入契约，后续页面照此验收
  ['/dashboard', 'OverviewPage'],
]
/** §13.4 列表可视区下限（≈4–5 行） */
const STACK_GUTTER = 240
const VIEWPORTS = [
  { w: 1920, h: 1080 },
  { w: 1440, h: 900 },
  { w: 1366, h: 768 },
  { w: 1024, h: 768 },
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const FAKE_TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-admin', username: 'admin', role: 'admin', exp: 4102444800 })}.mock`

/**
 * 取登录态：真实后端会校验签名，假 token 直接 401。
 * 先尝试真实登录（dev + 真后端场景），拿不到再退回 mock token（fixture 场景）。
 * 两种模式都不改阈值，只换凭据来源。
 */
async function acquireToken() {
  try {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
    const payload = await res.json()
    const real = payload?.data?.token
    if (real) return { token: real, mode: 'real-login' }
  } catch {
    /* fixture 模式没有登录端点，走 mock token */
  }
  return { token: FAKE_TOKEN, mode: 'mock-token' }
}

async function pickCdp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })
    if (r.ok) return cdpUrl()
  } catch { /* not running */ }
  const child = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-allow-origins=*', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), `dg-viewport-lock-${process.pid}`)}`,
    'about:blank',
  ], { stdio: 'ignore' })
  for (let i = 0; i < 60; i += 1) {
    await sleep(250)
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (r.ok) return { ...cdpUrl(), child }
    } catch { /* retry */ }
  }
  throw new Error('Chrome CDP 未就绪')
}
const cdpUrl = () => ({ cdp: `http://127.0.0.1:${PORT}`, child: null })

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
  close() { this.ws.close() }
}

/** DOM 元素 → 可读选择器路径（失败时定位用） */
const SELECTOR_FN = `
  const pathOf = (el) => {
    if (!(el instanceof Element)) return String(el);
    const parts = [];
    let cur = el;
    while (cur && cur !== document.documentElement && parts.length < 8) {
      let s = cur.tagName.toLowerCase();
      if (cur.id) s += '#' + cur.id;
      const cls = (cur.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 3);
      if (cls.length) s += '.' + cls.join('.');
      parts.unshift(s);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  };
`

const PROBE = `
  (() => {
    ${SELECTOR_FN}
    const sc = document.scrollingElement;
    const vh = innerHeight;
    const outer = { scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight, path: pathOf(sc) };

    const mains = [...document.querySelectorAll('[data-scroll="main"]')];
    const main = mains[0] || null;
    const rect = main ? main.getBoundingClientRect() : null;

    // data-scroll=main 之外仍在溢出的 overflow-y:auto 容器（覆盖层 .dg-overlay 除外）
    const strays = [...document.querySelectorAll('body *')].filter((e) => {
      if (!main || !(e instanceof Element)) return false;
      if (e === main || main.contains(e) || e.contains(main)) return false;
      if (e.closest('.dg-overlay')) return false;
      const cs = getComputedStyle(e);
      return cs.overflowY === 'auto' && e.clientHeight > 0 && e.scrollHeight > e.clientHeight + 1;
    }).map((e) => ({ path: pathOf(e), scrollHeight: e.scrollHeight, clientHeight: e.clientHeight }));

    const sticky = main ? [...main.querySelectorAll('*')].filter((d) => {
      const cs = getComputedStyle(d);
      const cls = d.getAttribute('class') || '';
      return cs.position === 'sticky' && (/header|filter|tab/i.test(cls) || d.tagName === 'THEAD');
    }).map((d) => ({ path: pathOf(d), cls: d.getAttribute('class') || d.tagName })) : [];

    return JSON.stringify({
      outer, viewport: { w: innerWidth, h: vh },
      mainCount: mains.length,
      main: main ? {
        path: pathOf(main),
        top: Math.round(rect.top),
        clientHeight: main.clientHeight,
        scrollHeight: main.scrollHeight,
        overflowing: main.scrollHeight > main.clientHeight + 1,
        scrollbarWidth: getComputedStyle(main).scrollbarWidth,
        scrollbarGutter: getComputedStyle(main).scrollbarGutter,
      } : null,
      strays,
      sticky,
      // 固定层实测 = 列表卡上沿到视口顶的距离（顶栏 + 标题行 + 指标带 + 主角图）
      fixedStack: main ? Math.round(rect.top) : null,
      heroHeight: document.querySelector('.hero-chart')?.getBoundingClientRect().height ?? null,
      // 详情区不裁切：详情面板的 scrollHeight 不得超过 clientHeight（overflow:hidden 会裁切）
      detail: (() => {
        const d = document.querySelector('.system-panel');
        if (!d) return null;
        return {
          path: pathOf(d),
          clientHeight: d.clientHeight,
          scrollHeight: d.scrollHeight,
          clientWidth: d.clientWidth,
          scrollWidth: d.scrollWidth,
        };
      })(),
      rows: {
        device: document.querySelectorAll('.device-row').length,
        warning: document.querySelectorAll('.warning-item').length,
      },
    });
  })()
`

const { cdp, child } = await pickCdp()
const { token, mode: authMode } = await acquireToken()
console.log(`  登录态：${authMode}`)
const results = []
try {
  const tab = await (await fetch(`${cdp}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })).json()
  const c = new Cdp(tab.webSocketDebuggerUrl)
  await c.open()
  await c.send('Page.enable')
  await c.send('Runtime.enable')
  await c.send('Page.navigate', { url: `${BASE}/` })
  await sleep(1200)
  await c.send('Runtime.evaluate', {
    expression: `localStorage.setItem('disasterguard_token','${token}');localStorage.setItem('disasterguard_user',JSON.stringify({id:'u-admin',username:'admin',name:'管理员',role:'admin'}));`,
  })
  for (const vp of VIEWPORTS) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: false })
    for (const [route, name] of PAGES) {
      await c.send('Page.navigate', { url: `${BASE}${route}` })
      await sleep(1800)
      await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass')` })
      await sleep(250)
      const probe = await c.send('Runtime.evaluate', { expression: PROBE, returnByValue: true })
      if (probe.exceptionDetails) throw new Error(`${name}: ${probe.exceptionDetails.text}`)
      const data = JSON.parse(probe.result.value)
      const vh = data.viewport.h
      const budget = vh - STACK_GUTTER
      const a = data.outer.scrollHeight <= data.outer.clientHeight + 1
      const b = data.mainCount === 1 && data.strays.length === 0
      const cr = data.main ? data.sticky.length > 0 : false
      const fixedOk = data.fixedStack != null && data.fixedStack <= budget
      const listOk = data.main != null && data.main.clientHeight >= STACK_GUTTER
      const detailOk = data.detail != null && data.detail.scrollHeight <= data.detail.clientHeight + 1
      // 横向溢出：1024×768 起内容区会降为单列，详情面板不得横向溢出
      const wideOk = data.detail != null && data.detail.scrollWidth <= data.detail.clientWidth + 1
      results.push({
        ...data,
        viewport: `${vp.w}x${vp.h}`,
        name,
        route,
        budget,
        delta: data.fixedStack != null ? data.fixedStack - budget : null,
        checks: { a, b, c: cr, d: fixedOk && listOk, e: detailOk, f: wideOk },
        pass: a && b && cr && fixedOk && listOk && detailOk && wideOk,
      })
    }
  }
  c.close()
} finally {
  if (child) child.kill()
}

mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(
  path.join(OUT_DIR, 'viewport-lock.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), viewports: VIEWPORTS.map((v) => `${v.w}x${v.h}`), stackGutter: STACK_GUTTER, results }, null, 2),
)

console.log(`═══ §13 视口锁定 / 滚动分层 / 固定栈预算（${VIEWPORTS.map((v) => `${v.w}×${v.h}`).join(' · ')}，glass）═══`)
for (const r of results) {
  console.log(`\n${r.viewport}  ${r.name}  ${r.pass ? '✅ PASS' : '❌ FAIL'}`)
  console.log(`  a) 外层不滚        ${r.checks.a ? 'PASS' : 'FAIL'}  scrollHeight=${r.outer.scrollHeight} clientHeight=${r.outer.clientHeight}`)
  console.log(`  b) 唯一 data-scroll=main  ${r.checks.b ? 'PASS' : 'FAIL'}  标记数=${r.mainCount}  外部溢出容器=${r.strays.length}`)
  if (r.main) {
    console.log(`     · ${r.main.path}`)
    console.log(`       可视 ${r.main.clientHeight}px / 内容 ${r.main.scrollHeight}px  ${r.main.overflowing ? '（已溢出，正常）' : '（当前数据未触发溢出）'}`)
    console.log(`       scrollbar-width=${r.main.scrollbarWidth} gutter=${r.main.scrollbarGutter}`)
  } else {
    console.log('     · 未找到 [data-scroll="main"]')
  }
  for (const s of r.strays) console.log(`     ✗ 外部溢出容器 ${s.path}  ${s.scrollHeight}>${s.clientHeight}`)
  console.log(`  c) sticky 表头/筛选 ${r.checks.c ? 'PASS' : 'FAIL'}  ${r.sticky.map((s) => s.cls).join(' | ') || '（无）'}`)
  console.log(
    `  d) 固定栈预算      ${r.checks.d ? 'PASS' : 'FAIL'}  固定层=${r.fixedStack}px ≤ ${r.budget}px（视口 ${r.viewport} − 240）` +
      `  差=${r.delta}px  列表可视=${r.main?.clientHeight ?? '—'}px（下限 240）` +
      `  主角图=${r.heroHeight != null ? Math.round(r.heroHeight) + 'px' : '—'}`,
  )
  console.log(
    `  e) 详情区不裁切    ${r.checks.e ? 'PASS' : 'FAIL'}  clientHeight=${r.detail?.clientHeight ?? '—'} scrollHeight=${r.detail?.scrollHeight ?? '—'}`,
  )
  console.log(
    `  f) 详情无横向溢出  ${r.checks.f ? 'PASS' : 'FAIL'}  clientWidth=${r.detail?.clientWidth ?? '—'} scrollWidth=${r.detail?.scrollWidth ?? '—'}` +
      (r.checks.f ? '' : `  溢出=${(r.detail?.scrollWidth ?? 0) - (r.detail?.clientWidth ?? 0)}px`),
  )
  if (r.rows.device || r.rows.warning) console.log(`     列表行：${r.rows.device} device / ${r.rows.warning} warning`)
}

const failed = results.filter((r) => !r.pass)
console.log(`\n${MODE === 'gate' ? (failed.length ? '❌ GATE FAIL' : '✅ GATE PASS') : 'ℹ REPORT'}：${results.length - failed.length}/${results.length}`)
process.exit(MODE === 'gate' && failed.length ? 1 : 0)
