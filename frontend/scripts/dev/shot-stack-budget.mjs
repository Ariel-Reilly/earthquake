#!/usr/bin/env node
/**
 * shot-stack-budget.mjs —— §13.4 固定栈预算取证截图（非生产代码）
 *
 * 对 Devices / Warnings 在 1440×900 与 1366×768 各截一张，并把
 * 「固定层实测高度」与「列表可视高度」直接标注在图上：
 *   · 左侧 6px 竖条：上段=固定层（顶栏+标题行+指标带+主角图），下段=列表可视区；
 *   · 列表卡上沿画虚线，两侧贴数值 chip。
 * 另在 1440×900 点开 Devices 的「查看全部」覆盖层，验证 20 条长数据不撑开固定层、不裁切。
 *
 * 前置：fixture(:8080) + dev(:5199, VITE_USE_BACKEND=true)。
 * 用法：node scripts/dev/shot-stack-budget.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = process.env.VP_BASE || 'http://127.0.0.1:5199'
const PORT = Number(process.env.VP_CDP_PORT || 9338)
const CHROME = process.env.VP_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT = process.env.SHOT_OUT || 'E:/Projects/DisasterGuard/docs/screenshots/2026-12-11-stack-budget'
const VIEWPORTS = [
  { w: 1440, h: 900 },
  { w: 1366, h: 768 },
]
const PAGES = [
  ['/dashboard/devices', 'devices'],
  ['/dashboard/warnings', 'warnings'],
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-admin', username: 'admin', role: 'admin', exp: 4102444800 })}.mock`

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

async function pickCdp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })
    if (r.ok) return { cdp: `http://127.0.0.1:${PORT}`, child: null }
  } catch { /* not running */ }
  const child = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-allow-origins=*', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), `dg-shot-stack-${process.pid}`)}`,
    'about:blank',
  ], { stdio: 'ignore' })
  for (let i = 0; i < 60; i += 1) {
    await sleep(250)
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (r.ok) return { cdp: `http://127.0.0.1:${PORT}`, child }
    } catch { /* retry */ }
  }
  throw new Error('Chrome CDP 未就绪')
}

const METRICS = `
  (() => {
    const main = document.querySelector('[data-scroll="main"]');
    if (!main) return JSON.stringify({ error: 'no [data-scroll=main]' });
    const r = main.getBoundingClientRect();
    const hero = document.querySelector('.hero-chart');
    return JSON.stringify({
      fixed: Math.round(r.top),
      list: main.clientHeight,
      content: main.scrollHeight,
      hero: hero ? Math.round(hero.getBoundingClientRect().height) : null,
      vw: innerWidth, vh: innerHeight,
      detailClip: (() => {
        const d = document.querySelector('.system-panel');
        if (!d) return null;
        return { clientHeight: d.clientHeight, scrollHeight: d.scrollHeight };
      })(),
    });
  })()
`

/** 把固定层 / 列表可视区直接画到页面上（截图时可见）
 *  竖条与虚线画在内容区左沿（x=240，避开侧栏）；
 *  数值 chip 落在侧栏下部空白区（left 14 / bottom 60~96），不压任何列表或详情内容。 */
const annotate = (fixed, list) => `
  (() => {
    const main = document.querySelector('[data-scroll="main"]');
    const r = main.getBoundingClientRect();
    const chip = (text, bottom, color) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;z-index:99999;pointer-events:none;left:14px;bottom:' + bottom +
        'px;padding:4px 8px;border-radius:6px;font:600 12px/1.2 ui-sans-serif,system-ui;' +
        'color:#fff;background:' + color + ';box-shadow:0 2px 6px rgb(0 0 0 / 28%)';
      d.textContent = text;
      document.body.appendChild(d);
    };
    const rail = (top, height, color) => {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;z-index:99998;pointer-events:none;left:240px;width:6px;top:' + top +
        'px;height:' + height + 'px;background:' + color;
      document.body.appendChild(d);
    };
    const line = document.createElement('div');
    line.style.cssText = 'position:fixed;z-index:99998;pointer-events:none;left:240px;right:0;top:' + r.top +
      'px;border-top:1px dashed #b45309';
    document.body.appendChild(line);
    rail(0, r.top, '#c2410c');
    rail(r.top, window.innerHeight - r.top, '#166534');
    chip('固定层 ${fixed}px', 96, '#c2410c');
    chip('列表可视 ${list}px', 60, '#166534');
    return 'ok';
  })()
`

const { cdp, child } = await pickCdp()
const shots = []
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
  mkdirSync(OUT, { recursive: true })
  for (const vp of VIEWPORTS) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: false })
    for (const [route, name] of PAGES) {
      await c.send('Page.navigate', { url: `${BASE}${route}` })
      await sleep(1800)
      await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass')` })
      await sleep(250)
      const m = JSON.parse((await c.send('Runtime.evaluate', { expression: METRICS, returnByValue: true })).result.value)
      await c.send('Runtime.evaluate', { expression: annotate(m.fixed, m.list) })
      await sleep(200)
      const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      const file = path.join(OUT, `${name}.${vp.w}x${vp.h}.png`)
      const { writeFileSync } = await import('node:fs')
      writeFileSync(file, Buffer.from(shot.data, 'base64'))
      shots.push({ file, vp: `${vp.w}x${vp.h}`, name, ...m })
      console.log(`${name} ${vp.w}x${vp.h}  固定层=${m.fixed}px 列表可视=${m.list}px 主角图=${m.hero ?? '—'} 详情区=${m.detailClip ? m.detailClip.clientHeight + '/' + m.detailClip.scrollHeight : '—'}`)
    }
  }

  // 长数据验证：1440×900 打开 Devices 的「查看全部」覆盖层
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await c.send('Page.navigate', { url: `${BASE}/dashboard/devices` })
  await sleep(1800)
  await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass')` })
  await sleep(200)
  const openInfo = await c.send('Runtime.evaluate', {
    expression: `(() => {
      const btn = [...document.querySelectorAll('.system-head-more')][0];
      if (!btn) return JSON.stringify({ error: 'no 全部字段 入口' });
      const label = btn.textContent.trim();
      const before = JSON.parse(((${METRICS}))).fixed;
      btn.click();
      return JSON.stringify({ label, before });
    })()`,
    returnByValue: true,
  })
  await sleep(400)
  const after = await c.send('Runtime.evaluate', {
    expression: `(() => {
      const panel = document.querySelector('.dg-overlay-panel');
      const rows = document.querySelectorAll('.dg-overlay-fields li').length;
      const main = document.querySelector('[data-scroll="main"]').getBoundingClientRect();
      return JSON.stringify({ open: !!panel, rows, fixed: Math.round(main.top), panelH: panel ? panel.clientHeight : null, panelScroll: panel ? panel.querySelector('.dg-overlay-fields').scrollHeight : null });
    })()`,
    returnByValue: true,
  })
  await sleep(200)
  const shot2 = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const { writeFileSync } = await import('node:fs')
  const overlayFile = path.join(OUT, 'devices.overlay.1440x900.png')
  writeFileSync(overlayFile, Buffer.from(shot2.data, 'base64'))
  console.log(`overlay: 入口=${JSON.parse(openInfo.result.value).label}  打开前固定层=${JSON.parse(openInfo.result.value).before}px  ${after.result.value}`)
  shots.push({ file: overlayFile, vp: '1440x900', name: 'devices.overlay', ...JSON.parse(after.result.value), entry: JSON.parse(openInfo.result.value).label })
  c.close()
} finally {
  if (child) child.kill()
}

const { writeFileSync } = await import('node:fs')
writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ generatedAt: new Date().toISOString(), shots }, null, 2))
console.log(`\n共 ${shots.length} 张 → ${OUT}`)
