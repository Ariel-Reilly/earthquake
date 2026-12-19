// 临时验收脚本：逐角色检查工作台/工作区无 4xx 请求、无越权待办入口、关键页面可达
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const out = 'E:/Projects/DisasterGuard/output/role-check'
fs.mkdirSync(out, { recursive: true })
const accounts = {
  admin: 'admin',
  'system-admin': 'sysadmin',
  'emergency-commander': 'commander',
  attendant: 'duty',
  expert: 'expert',
  'ai-engineer': 'aiengineer',
  maintenance: 'fieldops',
}
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const report = {}

async function openSession(username) {
  const res = await fetch(backend + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'admin123' }),
  })
  const payload = await res.json()
  if (!res.ok || !payload?.data?.token) throw new Error(`login failed ${username}: ${JSON.stringify(payload)}`)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('response', (r) => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/api/') && r.status() >= 400) errors.push(`${r.status()} ${r.request().method()} ${u.pathname}${u.search}`)
  })
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text().slice(0, 200)) })
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('disasterguard_token', token)
    localStorage.setItem('disasterguard_user', JSON.stringify(user))
    localStorage.setItem('disasterguard_theme', 'dark')
  }, { token: payload.data.token, user: payload.data.user })
  return { ctx, page, errors }
}

async function gotoCheck(page, path, wait = 2200) {
  await page.goto(base + path, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(wait)
  return new URL(page.url()).pathname
}

try {
  for (const [role, username] of Object.entries(accounts)) {
    const { ctx, page, errors } = await openSession(username)
    const item = {}
    item.dashboardPath = await gotoCheck(page, '/dashboard')
    item.dashboardText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 700)
    await page.screenshot({ path: `${out}/${role}-check.png` })
    const beforeDashErrors = [...errors]; errors.length = 0
    item.dashboardErrors = beforeDashErrors

    if (role === 'emergency-commander') {
      item.hasWorkbenchButton = await page.locator('[aria-label="我的工作台"]').count()
      item.hasConfirmTodo = /核验事件 ·/.test(item.dashboardText)
      item.hasTaskTodo = /巡检任务 ·/.test(item.dashboardText)
      item.workbenchPath = await gotoCheck(page, '/dashboard/workbench', 1200)
    } else {
      item.workbenchPath = await gotoCheck(page, '/dashboard/workbench', 2200)
      item.workbenchErrors = [...errors]; errors.length = 0
      item.workbenchText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 900)
    }
    if (role === 'maintenance') {
      item.fieldInspectionPath = await gotoCheck(page, '/dashboard/field-inspection', 1800)
      item.fieldInspectionErrors = [...errors]; errors.length = 0
    }
    if (role === 'ai-engineer' || role === 'expert') {
      item.ruleEnginePath = await gotoCheck(page, '/dashboard/rule-engine', 1400)
      item.ruleEngineErrors = [...errors]; errors.length = 0
    }
    if (role === 'system-admin') {
      item.dataSyncPath = await gotoCheck(page, '/dashboard/data-sync', 1400)
      item.dataSyncErrors = [...errors]; errors.length = 0
    }
    if (role === 'emergency-commander') {
      item.aiTasksPath = await gotoCheck(page, '/dashboard/ai-tasks', 1400)
      item.aiTasksErrors = [...errors]; errors.length = 0
      item.analyticsPath = await gotoCheck(page, '/dashboard/analytics', 1400)
      item.analyticsErrors = [...errors]; errors.length = 0
    }
    report[role] = item
    await ctx.close()
  }
} finally {
  await browser.close()
}
fs.writeFileSync(out + '/verify-report.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))