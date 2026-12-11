#!/usr/bin/env node
/**
 * audit-computed-material.mjs —— 「实际生效材质」计算式审计（Phase 3 口径澄清 1/2/3）
 *
 * 为什么需要它：§9 要求保留 .panel 等语义类名，若按类名数材质，所有保留元素都会被算成 M2，
 * 与“默认容器是无材质组”直接冲突。本脚本用**浏览器计算样式**判定：
 *   实际生效材质 = computed background-color 非 transparent
 *                  且 border-radius 非 0
 *                  且未被自身/祖先的 .is-bare / .is-group 扣除。
 *
 * 同时抓：点阵"实际渲染"实例数（口径 3）、指标带数值字号（必修 1）、
 *         skin on/off 四项对照（口径 2）。
 *
 * 前置：`npm run dev -- --port 5199` 正在运行；本机有 Chrome。
 * 用法：node scripts/audit-computed-material.mjs [--routes=/dashboard/devices,/dashboard/warnings]
 * 退出码恒 0（报告模式）。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const BASE = process.env.AUDIT_BASE || 'http://127.0.0.1:5199'
const PORT = Number(process.env.AUDIT_CDP_PORT || 9333)
const argRoutes = process.argv.find((a) => a.startsWith('--routes=')) ?? process.env.AUDIT_ROUTES
const ALL = process.argv.includes('--all')
const ROUTES = (argRoutes
  ? String(argRoutes).replace(/^--routes=/, '').split(',').filter(Boolean)
  : ALL
    ? loadAdminRoutes()
    : ['/dashboard/devices', '/dashboard', '/dashboard/warnings'])
  // Git Bash 会把以 / 开头的参数改写成 Windows 路径；允许传无前导斜杠的简写。
  .map((r) => (r.startsWith('/') ? r : '/' + r))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 全站路由：取 auth.js 的 admin 菜单（与真人可见入口一致）；带参路由仅用于导航时填 1，报告保留模板原文。 */
function loadAdminRoutes() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const src = readFileSync(path.resolve(here, '../src/stores/auth.js'), 'utf8')
  const block = /admin:\s*\[([\s\S]*?)\]/.exec(src)?.[1] ?? ''
  const routes = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((p) => p.startsWith('/'))
  return [...new Set(routes)]
}

/** DEV 审计专用 token：仅过前端 JWT 形状 + exp 校验；VITE_USE_BACKEND=false 时页面走 mock 数据。 */
function devToken() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'audit', role: 'admin', exp: now + 86400 })}.dev`
}

async function seedAuth() {
  const token = devToken()
  const created = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' }).then((r) => r.json())
  try {
    await evalInTarget(
      created.webSocketDebuggerUrl,
      `localStorage.setItem('disasterguard_token', '${token}');localStorage.setItem('disasterguard_user', JSON.stringify({id:'u-admin',username:'admin',name:'审计',role:'admin'}));'ok'`,
    )
  } finally {
    await fetch(`http://127.0.0.1:${PORT}/json/close/${created.id}`).catch(() => {})
  }
}

async function ensureChrome() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
    if (r.ok) return null
  } catch {
    /* not running */
  }
  const profile = mkdtempSync(path.join(tmpdir(), 'dg-audit-'))
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--remote-allow-origins=*',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore', detached: false },
  )
  for (let i = 0; i < 60; i += 1) {
    await sleep(250)
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (r.ok) return child
    } catch {
      /* retry */
    }
  }
  throw new Error('Chrome 调试端口未就绪')
}

async function evalInTarget(wsUrl, expression, timeoutMs = 15000) {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('WS 连接失败'))
  })
  const result = await new Promise((resolve, reject) => {
    const id = 1
    const timer = setTimeout(() => reject(new Error('evaluate 超时')), timeoutMs)
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id === id) {
        clearTimeout(timer)
        resolve(msg.result?.result?.value)
      }
    }
    ws.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true },
      }),
    )
  })
  ws.close()
  return result
}

async function auditRoute(route) {
  const navRoute = route.replace(/:([^/]+)/g, '1')
  const target = `${BASE}/__dev/material-audit?target=${encodeURIComponent(navRoute)}`
  const created = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(target)}`, {
    method: 'PUT',
  }).then((r) => r.json())

  const expr = `(function(){
    var el = document.querySelector('#audit-out');
    return el ? el.textContent : '{"status":"pending"}';
  })()`

  let parsed = null
  let lastRaw = ''
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    await sleep(800)
    const raw = await evalInTarget(created.webSocketDebuggerUrl, expr)
    lastRaw = typeof raw === 'string' ? raw : JSON.stringify(raw)
    if (lastRaw.includes('"status": "done"')) {
      try {
        parsed = JSON.parse(lastRaw)
      } catch (error) {
        lastRaw += `\nPARSE_ERROR ${error.message}`
      }
      break
    }
  }
  await fetch(`http://127.0.0.1:${PORT}/json/close/${created.id}`).catch(() => {})
  if (!parsed) throw new Error(`${route} 审计超时（tab=${created.url}；last=${lastRaw.slice(0, 400)}）`)
  return parsed
}

const chrome = await ensureChrome()
const results = []
try {
  await seedAuth()
  for (const route of ROUTES) {
    try {
      const r = await auditRoute(route)
      results.push(r)
      const dv = r.stripValues?.[0]
      const tc = r.tierCounts ?? {}
      console.log(
        `✅ ${route} → ${r.page ?? '?'}  M2=${r.materialCount}（标记 ${tc.m2 ?? 0} / 未标记 ${tc.unmarked ?? 0}；` +
          `M1=${tc.m1 ?? 0} M4=${tc.m4 ?? 0} M5=${tc.m5 ?? 0}；候选 ${r.totalCandidates} / 扣除 ${r.excludedCount}）` +
          `  点阵渲染=${r.dotMatrixRendered} 文本回落=${r.matrixTextFallback}` +
          (dv ? `  KPI数值=${dv.fontSize}/${dv.height}px` : '') +
          (r.markerMismatch?.length ? `  ⚠ 标记不符 ${r.markerMismatch.length}` : ''),
      )
      const on = r.revertTable?.skinOn
      const off = r.revertTable?.skinOff
      if (on && off) {
        console.log('   skin ON :', JSON.stringify(on))
        console.log('   skin OFF:', JSON.stringify(off))
      }
      for (const row of r.materialRows ?? []) {
        console.log(`   · ${row.tag}.${String(row.cls).split(' ').slice(0, 3).join('.')}  bg=${row.bg} r=${row.radius}px`)
      }
    } catch (error) {
      console.log(`❌ ${route}  ${error.message}`)
    }
  }
  const total = results.reduce((s, r) => s + (r.materialCount ?? 0), 0)
  const tiers = results.reduce(
    (a, r) => {
      for (const k of ['m2', 'm1', 'm4', 'm5', 'unmarked']) a[k] += r.tierCounts?.[k] ?? 0
      return a
    },
    { m2: 0, m1: 0, m4: 0, m5: 0, unmarked: 0 },
  )
  console.log(
    `\n汇总：${results.length} 页，实际生效 M2 合计 ${total} 个（标记 ${tiers.m2} / 未标记 ${tiers.unmarked}）；` +
      `M1=${tiers.m1} M4=${tiers.m4} M5=${tiers.m5}`,
  )
  if (ALL) {
    const outFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reports/material-audit-global.json')
    mkdirSync(path.dirname(outFile), { recursive: true })
    writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), routes: ROUTES, tiers, results }, null, 2))
    console.log(`报告已写入 ${path.relative(process.cwd(), outFile)}`)
  }
} finally {
  if (chrome) chrome.kill()
}
