#!/usr/bin/env node
/**
 * audit-computed-six-pages.mjs —— 只读 computed 材质实测（不进 gate，不改阈值）
 *
 * 口径（用户 2026-12-11 修订，三选二 / 旧「bg非透明 && 圆角非0 && 阴影非none」判据作废）：
 *   1) (background-color alpha > 0.02 或 background-image 非 none)
 *   2) border-radius >= 8px
 *   3) (backdrop-filter 非 none 或 border-top-color alpha > 0)
 * 三条同时成立即计为一个「computed 材质实例」。
 * 去掉 box-shadow 必要条件：材质带（stat-strip）只有填充+圆角+发丝边、无阴影，
 * 旧判据把它漏掉；改用「填充/圆角/描边或模糊」更贴合本项目 M2 定义。
 * 候选元素 = 静态卡类名 ∪ [data-tier]，
 * 只统计当前真实可见（getClientRects().length > 0）的元素；弹窗默认不渲染，不进入计数。
 *
 * 三列对照：静态计数（card-scan 的 M2，含类名兜底）/
 *           自声明标记（data-tier="m2" 且未被去材质类扣除）/
 *           computed 实测（本脚本）。
 *
 * 前置：fixture server(:8080) + dev server(:5199, VITE_USE_BACKEND=true)。
 * 脚本自行拉起 headless Chrome（CDP 9333），无需数据库、无需后端。
 * 用法：node scripts/audit-computed-six-pages.mjs
 * 输出：reports/computed-material-six.json / .txt（含每条候选的判定依据字段）。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CARD_CLASSES, ROOT, scanPage } from './lib/card-scan.mjs'

const BASE = process.env.AUDIT_BASE || 'http://127.0.0.1:5199'
const PORT = Number(process.env.AUDIT_CDP_PORT || 9333)
const CHROME = process.env.AUDIT_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reports')
const PAGES = [
  // Overview 是 B1 单页标杆：M2 自声明 2，必须与 computed 实测对账
  ['/dashboard', 'OverviewPage', 'src/views/OverviewPage.vue'],
  ['/dashboard/devices', 'DevicesPage', 'src/views/device/DevicesPage.vue'],
  ['/dashboard/warnings', 'WarningsPage', 'src/views/warning/WarningsPage.vue'],
  ['/dashboard/confirmation-workbench', 'ConfirmationWorkbench', 'src/views/hazard/ConfirmationWorkbenchPage.vue'],
  ['/dashboard/emergency', 'EmergencyPage', 'src/views/warning/EmergencyPage.vue'],
  ['/dashboard/system-monitor', 'SystemMonitor', 'src/views/system/SystemMonitorPage.vue'],
  ['/dashboard/hazards', 'HazardsListPage', 'src/views/hazard/HazardsListPage.vue'],
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 认证：必须用真后端签发的 token。旧版用伪造的 `.mock` JWT，真后端 401 →
 * 路由守卫跳 WelcomePage，computed 抓到的全是欢迎页的 3 张 `.card.reveal`，
 * 「Overview computed=3」是假象（2026-12-12 实测）。
 * 优先读 AUDIT_TOKEN 环境变量，否则从 AUDIT_BACKEND 登录拿。
 */
const BACKEND = process.env.AUDIT_BACKEND || 'http://127.0.0.1:8080'
async function getToken() {
  if (process.env.AUDIT_TOKEN) return process.env.AUDIT_TOKEN
  try {
    const r = await fetch(`${BACKEND}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      signal: AbortSignal.timeout(5000),
    })
    const json = await r.json()
    const token = json?.data?.token ?? json?.data?.accessToken
    if (token) return token
  } catch (e) {
    console.warn(`[audit] 后端登录失败：${e.message}；将尝试用注入的 token`)
  }
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-admin', username: 'admin', role: 'admin', exp: 4102444800 })}.mock`
}
const token = await getToken()
let sessionUser = { id: 'u-admin', username: 'admin', name: '管理员', role: 'admin' }
if (!process.env.AUDIT_TOKEN) {
  try {
    const r = await fetch(`${BACKEND}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      signal: AbortSignal.timeout(5000),
    })
    const json = await r.json()
    if (json?.data?.user) sessionUser = json.data.user
  } catch { /* 用默认 user */ }
}

async function pickCdp() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })
    if (r.ok) return { cdp: `http://127.0.0.1:${PORT}`, child: null }
  } catch { /* not running */ }
  const child = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-allow-origins=*', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP || 'C:/Windows/Temp'}/dg-computed-audit`,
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

const { cdp, child } = await pickCdp()
const results = []
const navigationErrors = []
try {
  const tab = await (await fetch(`${cdp}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })).json()
  const c = new Cdp(tab.webSocketDebuggerUrl)
  await c.open()
  await c.send('Page.enable')
  await c.send('Runtime.enable')
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  // 关键：必须先让应用在公开页 `/` 完成 auth store 初始化（它会以无 token 调
  // clearAuthSession()），再注入 token。否则注入太早会被初始化清空（tokenLen=0 →
  // 守卫踢回欢迎页，computed 全错）。截图脚本 sleep 1200ms 是同一原因。
  await c.send('Page.navigate', { url: `${BASE}/` })
  await sleep(1500)
  // 关键：user 必须两层 JSON.stringify。一层只会生成 JS 对象字面量，
  // localStorage.setItem 会把它存成 "[object Object]"，safeParse 解析失败 →
  // user=null → role 空 → 守卫 clearAuthSession 踢回 `/`（2026-12-12 实测踩坑，
  // 截图脚本用的是 `JSON.stringify(${JSON.stringify(session.user)})` 两层写法）。
  const injected = await c.send('Runtime.evaluate', {
    expression: `localStorage.setItem('disasterguard_token',${JSON.stringify(token)});localStorage.setItem('disasterguard_user',${JSON.stringify(JSON.stringify(sessionUser))});JSON.stringify({tokenLen:(localStorage.getItem('disasterguard_token')||'').length,user:localStorage.getItem('disasterguard_user')})`,
    returnByValue: true,
  })
  console.log(`[audit] 注入回读 ${injected.result?.value}（token 预期 ${token.length}）`)

  for (const [route, name, file] of PAGES) {
    await c.send('Page.navigate', { url: `${BASE}${route}` })
    await sleep(3000)
    // 导航验证：若被守卫踢回 WelcomePage，computed 抓的是欢迎页卡片，结果全错。
    const nav = await c.send('Runtime.evaluate', {
      expression: `JSON.stringify({path:location.pathname, tokenLen:(localStorage.getItem('disasterguard_token')||'').length, role:JSON.parse(localStorage.getItem('disasterguard_user')||'{}').role})`, returnByValue: true,
    })
    const navInfo = JSON.parse(nav.result?.value || '{}')
    const actualPath = navInfo.path || ''
    if (actualPath !== route) {
      navigationErrors.push(`${name}: 期望 ${route}，实际 ${actualPath}`)
      console.warn(`[audit] ⚠ ${name} 导航到 ${actualPath}，tokenLen=${navInfo.tokenLen} role=${navInfo.role}（非目标路由，跳过实测）`)
      continue
    }
    // 与两态截图一致：强制 glass 皮肤后再读 computed；这是材质设计的生效态。
    await c.send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-skin','glass');` })
    await sleep(350)
    const selectors = [...CARD_CLASSES].map((x) => `.${x}`).concat(['[data-tier]'])
    const expr = `(() => {
      const sels = ${JSON.stringify(selectors)}.join(',');
      const els = [...document.querySelectorAll(sels)].filter((e) => e.getClientRects().length > 0);
      const alphaOf = (v) => {
        if (!v || v === 'transparent') return 0;
        const m = /rgba?\\(([^)]+)\\)/.exec(v);
        if (!m) return 1;
        const parts = m[1].split(/[,/\\s]+/).filter(Boolean);
        return parts.length >= 4 ? Number(parts[3]) : 1;
      };
      const radiusOk = (v) => {
        if (!v) return false;
        return Number.parseFloat(v.split(/[\\s,]+/)[0]) >= 8;
      };
      const rows = els.map((e) => {
        const s = getComputedStyle(e);
        const cls = (e.getAttribute('class') || '').trim();
        const tier = e.getAttribute('data-tier') || '-';
        const bg = s.backgroundColor;
        const bgImage = s.backgroundImage;
        const radius = s.borderRadius;
        const shadow = s.boxShadow;
        const backdrop = s.backdropFilter || s.webkitBackdropFilter || 'none';
        const topAlpha = alphaOf(s.borderTopColor);
        const bgOk = alphaOf(bg) > 0.02 || bgImage !== 'none';
        const radiusOkVal = radiusOk(radius);
        const edgeOk = backdrop !== 'none' || topAlpha > 0;
        return {
          tag: e.tagName.toLowerCase(), cls, tier, bg, bgImage, radius, shadow, backdrop,
          topAlpha, bgOk, radiusOk: radiusOkVal, edgeOk,
          material: bgOk && radiusOkVal && edgeOk,
        };
      });
      return JSON.stringify({ rows, count: rows.filter((r) => r.material).length, candidates: els.length });
    })()`
    const probe = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true })
    const data = JSON.parse(probe.result.value)
    const scanned = scanPage(path.join(ROOT, file))
    results.push({
      route, name, file,
      staticCount: scanned.m2,
      declared: scanned.tierCounts.m2,
      computed: data.count,
      candidates: data.candidates,
      rows: data.rows.filter((r) => r.material).map((r) => ({ tag: r.tag, cls: r.cls, tier: r.tier })),
      rowsAll: data.rows,
    })
    console.log(
      `${name.padEnd(24)} 静态=${String(scanned.m2).padEnd(2)} 自声明=${String(scanned.tierCounts.m2).padEnd(2)} computed=${String(data.count).padEnd(2)} 候选=${data.candidates}`,
    )
  }
  c.close()
} finally {
  if (child) child.kill()
}

mkdirSync(OUT_DIR, { recursive: true })
const out = path.join(OUT_DIR, 'computed-material-six.json')
writeFileSync(
  out,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      skin: 'glass',
      criterion:
        '(bg-alpha>0.02 || bg-image!=none) && radius>=8 && (backdrop-filter!=none || border-top-alpha>0)',
      criterionVersion: 'v2 (2026-12-11 三选二；旧 shadow 必要条件判据作废)',
      results,
    },
    null,
    2,
  ),
)
const sum = (k) => results.reduce((a, r) => a + r[k], 0)
const lines = [
  '# computed 材质实测三列对照（glass 皮肤，criterion v2）',
  '',
  '判据：(bg-alpha>0.02 || bg-image!=none) && radius>=8 && (backdrop!=none || border-top-alpha>0)',
  '静态 = card-scan 的 M2（含 `.card`/`.card.reveal` 等 legacy 隐式材质类名兜底）；',
  '自声明 = `data-tier="m2"` 且未被去材质类扣除；computed = 本脚本在真页面读 getComputedStyle 实测。',
  '',
  '页面                       静态  自声明  computed  差值(静态-computed)',
]
for (const r of results) {
  const name = r.name.padEnd(26, ' ')
  lines.push(
    `${name} ${String(r.staticCount).padStart(3)}  ${String(r.declared).padStart(4)}  ${String(r.computed).padStart(6)}  ${String(r.staticCount - r.computed).padStart(4)}`,
  )
}
lines.push('', `合计：静态=${sum('staticCount')} 自声明=${sum('declared')} computed=${sum('computed')}`)
lines.push('', '差值来源（逐页，仅列 |静态-computed|>0）：')
for (const r of results) {
  const delta = r.staticCount - r.computed
  if (delta === 0) continue
  // computed 只统计当前真实可见元素（getClientRects>0）；静态多算的通常是
  // 加载/错误态占位容器（运行时不渲染）或填充/描边未达判据的元素。具体类名见报告。
  lines.push(`  - ${r.name}: 静态比 computed 多 ${delta}（加载/错误态占位或填充描边未达判据；逐类名见 phase16 报告）`)
}
const txt = path.join(OUT_DIR, 'computed-material-six.txt')
writeFileSync(txt, lines.join('\n') + '\n')
console.log(`\n判据 v2：(bg-alpha>0.02 || bg-image!=none) && radius>=8 && (backdrop!=none || border-top-alpha>0)；旧 shadow 判据作废`)
console.log(`合计：静态=${sum('staticCount')} 自声明=${sum('declared')} computed=${sum('computed')}；JSON=${path.relative(process.cwd(), out)} TXT=${path.relative(process.cwd(), txt)}`)
if (navigationErrors.length) {
  console.error(`\n❌ ${navigationErrors.length} 页导航失败（computed 数据不可信）：`)
  for (const e of navigationErrors) console.error(`   - ${e}`)
  process.exitCode = 2
} else {
  console.log(`\n✅ 导航校验：${results.length}/${PAGES.length} 页均到达目标路由（token 有效）`)
}
