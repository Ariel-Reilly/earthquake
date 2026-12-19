#!/usr/bin/env node
/**
 * DisasterGuard 浏览器冒烟测试（Playwright-core + 本机 Chrome）。
 *
 * 用法：
 *   node scripts/smoke-ui.mjs                 # 自适应：复用已有 http://127.0.0.1:5173，否则自动起 mock dev server
 *   node scripts/smoke-ui.mjs --base=http://127.0.0.1:5173 --shots=../output/smoke-shots
 *   node scripts/smoke-ui.mjs --no-spawn      # 只测已有服务
 *
 * 覆盖：
 *   1. 7 个角色分别登录进入 /dashboard（角色工作台、外壳 208px 侧栏 + 48px 顶栏、无白屏/无报错）；
 *   2. 每个角色抽测一个非首页菜单入口；
 *   3. 所有角色菜单去重后的页面全量访问（默认由超管执行）；
 *   4. 顶栏深浅主题切换（data-theme / localStorage / 视觉状态）；
 *   5. 全程监听 console.error 与 pageerror，并输出报告 output/smoke-ui-report.json。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright-core'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const frontendRoot = path.resolve(__dirname, '..')
const projectRoot = path.resolve(frontendRoot, '..')

const args = new Map(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? 'true'] : [a, 'true']
  })
)
const base = (args.get('base') || process.env.SMOKE_BASE || 'http://127.0.0.1:5173').replace(/\/$/, '')
const allowSpawn = !args.has('no-spawn')
const shotsDir = args.get('shots') ? path.resolve(frontendRoot, args.get('shots')) : null
const reportPath = path.resolve(projectRoot, args.get('report') || 'output/smoke-ui-report.json')
// --real：走真实后端账号登录拿 JWT（后端默认种子账号 / admin123），不走 mock 伪造 token
const REAL_MODE = args.has('real') || process.env.SMOKE_REAL === 'true'
const backendBase = (args.get('backend') || process.env.SMOKE_BACKEND || 'http://127.0.0.1:8080').replace(/\/$/, '')
const realPassword = args.get('password') || process.env.SMOKE_PASSWORD || 'admin123'
const REAL_ACCOUNTS = {
  admin: 'admin',
  'system-admin': 'sysadmin',
  'emergency-commander': 'commander',
  attendant: 'duty',
  expert: 'expert',
  'ai-engineer': 'aiengineer',
  maintenance: 'fieldops',
}
const chromePath =
  process.env.CHROME_PATH ||
  (process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome')

async function reachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) })
    return res.ok || res.status < 500
  } catch {
    return false
  }
}

let serverProc = null
async function ensureServer() {
  if (await reachable(base)) return
  if (!allowSpawn) throw new Error(`服务不可达且指定了 --no-spawn: ${base}`)
  const port = new URL(base).port || '5173'
  console.log(`[smoke] 未检测到服务，自动启动 mock 模式 Vite dev server (${base}) ...`)
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  serverProc = spawn(npm, ['run', 'dev', '--', '--port', port, '--strictPort'], {
    cwd: frontendRoot,
    env: { ...process.env, VITE_USE_BACKEND: 'false' },
    stdio: 'ignore',
    shell: process.platform === 'win32',
  })
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 800))
    if (await reachable(base)) return
  }
  throw new Error('等待 Vite dev server 启动超时')
}

function makeToken(username) {
  const payload = Buffer.from(JSON.stringify({ sub: username, exp: Math.floor(Date.now() / 1000) + 7200 })).toString('base64url')
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function loginRealRole(roleValue) {
  const username = REAL_ACCOUNTS[roleValue] || roleValue
  const res = await fetch(`${backendBase}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: realPassword }),
  })
  const text = await res.text()
  let payload = null
  try {
    payload = JSON.parse(text)
  } catch {
    /* noop */
  }
  if (!res.ok || payload?.code !== 0 || !payload?.data?.token) {
    throw new Error(`真实后端登录失败 role=${roleValue} user=${username} status=${res.status} body=${text.slice(0, 200)}`)
  }
  return { token: payload.data.token, user: payload.data.user, username }
}

async function main() {
  await ensureServer()
  if (REAL_MODE) {
    if (!(await reachable(backendBase + '/api/auth/login'))) {
      // 登录是 POST，reachable 的 GET 可能 405，但仍说明端口可达；这里只拦连接失败
    }
  }

  // 直接复用前端真实角色/菜单定义，避免脚手本文案与代码漂移
  let ROLE_OPTIONS
  let ROLE_MENU_MAP
  try {
    const auth = await import('../src/stores/auth.js')
    ROLE_OPTIONS = auth.ROLE_OPTIONS
    ROLE_MENU_MAP = auth.ROLE_MENU_MAP
  } catch (err) {
    console.warn('[smoke] 直接 import auth.js 失败，回退到源码解析:', err.message)
    const src = fs.readFileSync(path.join(frontendRoot, 'src/stores/auth.js'), 'utf8')
    const roleBlock = src.match(/export const ROLE_OPTIONS\s*=\s*(\[[\s\S]*?\n\])/)?.[1]
    ROLE_OPTIONS = roleBlock ? Function(`return (${roleBlock})`)() : []
    ROLE_MENU_MAP = {}
    const menuBlock = src.match(/export const ROLE_MENU_MAP\s*=\s*(\{[\s\S]*?\n\})/)?.[1]
    if (menuBlock) {
      try {
        ROLE_MENU_MAP = Function(`return (${menuBlock})`)()
      } catch {
        ROLE_MENU_MAP = {}
      }
    }
  }
  if (!ROLE_OPTIONS?.length) throw new Error('无法读取 ROLE_OPTIONS')

  // 真实模式：启动前先用每个角色的种子账号登录后端，拿到真实 JWT
  const realSessions = {}
  if (REAL_MODE) {
    for (const role of ROLE_OPTIONS) {
      realSessions[role.value] = await loginRealRole(role.value)
      console.log(`[smoke] real login ok: ${role.value} (${realSessions[role.value].username})`)
    }
  }

  const browser = await chromium.launch({ executablePath: chromePath, headless: true })
  const results = []
  const failures = []
  const shots = shotsDir ? path.resolve(shotsDir) : null
  if (shots) fs.mkdirSync(shots, { recursive: true })

  async function openRolePage(role, username, session = null) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const errors = []
    const httpErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 500))
    })
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.message).slice(0, 500)))
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 400) {
        httpErrors.push({ status: res.status(), url: res.url().replace(base, '') })
      }
    })
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
    const token = session?.token || makeToken(username)
    const user = session?.user || { username, name: username, realName: username, role: role.value }
    await page.evaluate(
      ({ user, token }) => {
        localStorage.setItem('disasterguard_token', token)
        localStorage.setItem('disasterguard_user', JSON.stringify(user))
        localStorage.setItem('disasterguard_theme', 'dark')
      },
      { user: { ...user, role: user.role || role.value }, token }
    )
    return { ctx, page, errors, httpErrors }
  }

  async function visit(page, routePath, { settle = 900 } = {}) {
    const t0 = Date.now()
    await page.goto(base + routePath, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await sleep(settle)
    const info = await page.evaluate(() => {
      const side = document.querySelector('.dgv3 .side')?.getBoundingClientRect()
      const top = document.querySelector('.dgv3 .top')?.getBoundingClientRect()
      const h1 = document.querySelector('h1')?.textContent?.trim() || document.title || ''
      const textLen = (document.body?.innerText || '').trim().length
      const overlay = !!document.querySelector('vite-error-overlay')
      return {
        url: location.pathname + location.search,
        sideWidth: side ? Math.round(side.width) : null,
        topHeight: top ? Math.round(top.height) : null,
        h1,
        textLen,
        overlay,
        theme: document.documentElement.getAttribute('data-theme'),
      }
    })
    info.ms = Date.now() - t0
    return info
  }

  // 1) 7 个角色：进入各自角色工作台 + 每个角色抽测一个非首页菜单
  for (const role of ROLE_OPTIONS) {
    const session = realSessions[role.value] || null
    const username = session?.username || `smoke_${role.value.replace(/-/g, '_')}`
    const { ctx, page, errors, httpErrors } = await openRolePage(role, username, session)
    const routePath = '/dashboard'
    let info = await visit(page, routePath)
    const shotName = shots ? `${role.value}-dashboard.png` : null
    if (shotName) await page.screenshot({ path: path.join(shots, shotName) })
    const failReasons = []
    if (info.url !== '/dashboard' && !info.url.startsWith('/dashboard?')) {
      // 可能被重定向（例如无权限）——记录实际地址
      failReasons.push(`角色首页被重定向到 ${info.url}`)
    }
    if (info.textLen < 30) failReasons.push('页面内容为空（疑似白屏）')
    if (info.overlay) failReasons.push('出现 Vite 错误遮罩')
    if (errors.length) failReasons.push(`控制台错误: ${errors.slice(0, 2).join(' | ')}`)
    if (httpErrors.some((h) => h.status >= 500 || h.status === 401)) {
      failReasons.push(`接口异常: ${httpErrors.filter((h) => h.status >= 500 || h.status === 401).slice(0, 2).map((h) => h.status + ' ' + h.url).join(' | ')}`)
    }
    if (info.sideWidth !== null && info.sideWidth !== 208) failReasons.push(`侧栏宽度异常 ${info.sideWidth}px（期望 208px）`)
    if (info.topHeight !== null && info.topHeight !== 48) failReasons.push(`顶栏高度异常 ${info.topHeight}px（期望 48px）`)
    const rec = { role: role.value, roleLabel: role.label, path: routePath, ...info, errors: errors.slice(0, 3), httpErrors: httpErrors.slice(0, 5), pass: failReasons.length === 0, failReasons }
    results.push(rec)
    if (!rec.pass) failures.push(rec)

    // 抽测该角色菜单中首个非 /dashboard 入口
    const menuPaths = (ROLE_MENU_MAP?.[role.value] || []).filter((p) => p !== '/dashboard')
    if (menuPaths.length) {
      const samplePath = menuPaths[0]
      const before = errors.length
      const httpBefore = httpErrors.length
      const sampleInfo = await visit(page, samplePath)
      const sampleErrors = errors.slice(before)
      const sampleHttp = httpErrors.slice(httpBefore)
      const sampleFails = []
      if (sampleInfo.textLen < 30) sampleFails.push('页面内容为空')
      if (sampleInfo.overlay) sampleFails.push('出现 Vite 错误遮罩')
      if (sampleInfo.url === '/' || sampleInfo.url === '/login') sampleFails.push(`被重定向到 ${sampleInfo.url}`)
      if (sampleErrors.length) sampleFails.push(`控制台错误: ${sampleErrors.slice(0, 2).join(' | ')}`)
      if (sampleHttp.some((h) => h.status >= 500 || h.status === 401)) {
        sampleFails.push(`接口异常: ${sampleHttp.filter((h) => h.status >= 500 || h.status === 401).slice(0, 2).map((h) => h.status + ' ' + h.url).join(' | ')}`)
      }
      const srec = {
        role: role.value,
        roleLabel: role.label,
        path: samplePath,
        kind: 'role-menu-sample',
        ...sampleInfo,
        errors: sampleErrors.slice(0, 3),
        httpErrors: sampleHttp.slice(0, 5),
        pass: sampleFails.length === 0,
        failReasons: sampleFails,
      }
      results.push(srec)
      if (!srec.pass) failures.push(srec)
    }
    await ctx.close()
  }

  // 2) 全量菜单路径去重后由超管访问一遍（覆盖所有路由页面）
  const adminRole = ROLE_OPTIONS.find((r) => r.value === 'admin') || ROLE_OPTIONS[0]
  // 参数化路径（如 /dashboard/warnings/:id）不是可直接访问的静态落地页，跳过
  const allPaths = [...new Set(Object.values(ROLE_MENU_MAP || {}).flat())].filter(
    (p) => p && p.startsWith('/dashboard') && !p.includes(':')
  )
  const adminSession = realSessions[adminRole.value] || null
  const { ctx: adminCtx, page: adminPage, errors: adminErrors, httpErrors: adminHttpErrors } = await openRolePage(adminRole, adminSession?.username || 'smoke_admin', adminSession)
  // 先进入首页完成应用初始化
  await visit(adminPage, '/dashboard', { settle: 600 })

  // 主题切换测试（在超管首页）
  const themeCheck = await adminPage.evaluate(() => {
    const before = document.documentElement.getAttribute('data-theme')
    const btn = document.querySelector('[data-testid="theme-toggle"]')
    if (!btn) return { ok: false, reason: '未找到主题切换按钮 [data-testid="theme-toggle"]', before }
    btn.click()
    return { ok: true, before, btnFound: true }
  })
  await sleep(350)
  const themeAfter = await adminPage.evaluate(() => ({
    attr: document.documentElement.getAttribute('data-theme'),
    cls: document.documentElement.className,
    stored: localStorage.getItem('disasterguard_theme'),
  }))
  const themePass =
    themeCheck.ok &&
    themeCheck.before === 'dark' &&
    themeAfter.attr === 'light' &&
    themeAfter.cls.includes('theme-light') &&
    themeAfter.stored === 'light'
  results.push({
    role: 'admin',
    path: '/dashboard',
    kind: 'theme-toggle',
    pass: themePass,
    detail: { ...themeCheck, after: themeAfter },
    failReasons: themePass ? [] : ['主题切换按钮/状态未按预期变为浅色'],
  })
  if (!themePass) failures.push(results[results.length - 1])
  // 切回深色，避免影响后续页面
  await adminPage.evaluate(() => document.querySelector('[data-testid="theme-toggle"]')?.click())
  await sleep(200)

  for (const p of allPaths) {
    const before = adminErrors.length
    const httpBefore = adminHttpErrors.length
    const info = await visit(adminPage, p, { settle: 650 })
    const pageErrors = adminErrors.slice(before)
    const pageHttp = adminHttpErrors.slice(httpBefore)
    const fails = []
    if (info.textLen < 20) fails.push('页面内容为空')
    if (info.overlay) fails.push('出现 Vite 错误遮罩')
    if (info.url === '/' || info.url === '/login') fails.push(`被重定向到 ${info.url}`)
    if (info.sideWidth !== null && info.sideWidth !== 208) fails.push(`侧栏宽度异常 ${info.sideWidth}px`)
    if (info.topHeight !== null && info.topHeight !== 48) fails.push(`顶栏高度异常 ${info.topHeight}px`)
    if (pageErrors.length) fails.push(`控制台错误: ${pageErrors.slice(0, 2).join(' | ')}`)
    if (pageHttp.some((h) => h.status >= 500 || h.status === 401)) {
      fails.push(`接口异常: ${pageHttp.filter((h) => h.status >= 500 || h.status === 401).slice(0, 2).map((h) => h.status + ' ' + h.url).join(' | ')}`)
    }
    if (shots) await adminPage.screenshot({ path: path.join(shots, `page-${p.replace(/\//g, '_')}.png`) })
    const rec = {
      role: 'admin',
      path: p,
      kind: 'all-menu-pages',
      ...info,
      errors: pageErrors.slice(0, 3),
      httpErrors: pageHttp.slice(0, 5),
      pass: fails.length === 0,
      failReasons: fails,
    }
    results.push(rec)
    if (!rec.pass) failures.push(rec)
  }
  await adminCtx.close()
  await browser.close()

  const summary = {
    at: new Date().toISOString(),
    base,
    realMode: REAL_MODE,
    totalChecks: results.length,
    passed: results.filter((r) => r.pass).length,
    failed: failures.length,
    menuPaths: allPaths.length,
    roles: ROLE_OPTIONS.map((r) => r.value),
    failures: failures.map((f) => ({
      role: f.role,
      path: f.path,
      kind: f.kind || 'role-home',
      failReasons: f.failReasons,
      url: f.url,
    })),
  }
  fs.mkdirSync(path.dirname(reportPath), { recursive: true })
  fs.writeFileSync(reportPath, JSON.stringify({ summary, results }, null, 2))
  console.log(`[smoke] checks=${summary.totalChecks} passed=${summary.passed} failed=${summary.failed} menuPaths=${allPaths.length}`)
  console.log(`[smoke] report: ${reportPath}`)
  if (failures.length) {
    for (const f of failures) console.error(`  FAIL [${f.role}] ${f.kind || 'role-home'} ${f.path}: ${(f.failReasons || []).join('; ')}`)
    process.exitCode = 1
  }
}

main()
  .catch((err) => {
    console.error('[smoke] 运行异常:', err)
    process.exitCode = 1
  })
  .finally(() => {
    if (serverProc) {
      try {
        serverProc.kill()
      } catch {
        /* noop */
      }
    }
  })