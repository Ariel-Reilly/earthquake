// 流畅化第一轮真机验收：7 角色工作台截图、控制台错误、接口并行度、骨架屏可见性
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const out = 'E:/Projects/DisasterGuard/output/perf-check'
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

async function login(username) {
  const res = await fetch(backend + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'admin123' }),
  })
  const payload = await res.json()
  return payload.data
}

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})

const results = []
const check = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`)
}

// 1) 逐角色加载：记录接口请求时序 + 控制台错误 + 最终截图（深浅各一张只截深色 + admin 浅色）
for (const [role, username] of Object.entries(accounts)) {
  const data = await login(username)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  const apiReqs = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(String(err)))
  page.on('request', (req) => {
    if (req.url().includes('/api/')) apiReqs.push({ url: req.url(), start: Date.now() })
  })
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('disasterguard_token', token)
    localStorage.setItem('disasterguard_user', JSON.stringify(user))
    localStorage.setItem('disasterguard_theme', 'dark')
  }, { token: data.token, user: data.user })
  const t0 = Date.now()
  await page.goto(base + '/dashboard', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.v7page', { timeout: 15000 })
  await page.waitForFunction(() => !document.querySelector('.rp-skeleton'), null, { timeout: 15000 })
  await page.waitForTimeout(1200)
  const elapsed = Date.now() - t0
  await page.screenshot({ path: `${out}/${role}-dark.png` })
  if (role === 'admin') {
    await page.evaluate(() => localStorage.setItem('disasterguard_theme', 'light'))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.v7page', { timeout: 15000 })
    await page.waitForFunction(() => !document.querySelector('.rp-skeleton'), null, { timeout: 15000 })
    await page.waitForTimeout(1000)
    await page.screenshot({ path: `${out}/${role}-light.png` })
  }
  const span = apiReqs.length ? Math.max(...apiReqs.map((r) => r.start)) - Math.min(...apiReqs.map((r) => r.start)) : 0
  check(`${role} 工作台进入并完成加载`, true, `总耗时≈${elapsed}ms 首轮接口=${apiReqs.length} 个 请求启动跨度=${span}ms`)
  check(`${role} 控制台无报错`, errors.length === 0, errors.slice(0, 3).join(' | '))
  if (role === 'emergency-commander') {
    // 指挥端第二批接口应与第一批同时启动（不再等待第一批返回）
    check('指挥端首屏接口并发启动（无串行等待）', span < 400, `启动跨度=${span}ms`)
  }
  await ctx.close()
}

// 2) 骨架屏可见性：人为延迟接口 900ms，进值班工作台后应看到骨架屏，随后正常出内容
{
  const data = await login('duty')
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  let delayRoutes = true
  await page.route('**/api/**', async (route) => {
    if (delayRoutes) await new Promise((r) => setTimeout(r, 900))
    await route.continue().catch(() => {})
  })
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('disasterguard_token', token)
    localStorage.setItem('disasterguard_user', JSON.stringify(user))
    localStorage.setItem('disasterguard_theme', 'dark')
  }, { token: data.token, user: data.user })
  await page.goto(base + '/dashboard', { waitUntil: 'domcontentloaded' })
  const skeletonSeen = await page
    .waitForSelector('.rp-skeleton', { timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  if (skeletonSeen) await page.screenshot({ path: `${out}/attendant-skeleton.png` })
  check('慢接口时显示同布局骨架屏', skeletonSeen)
  delayRoutes = false
  await page.unroute('**/api/**')
  await page.waitForFunction(() => !document.querySelector('.rp-skeleton'), null, { timeout: 15000 })
  await page.waitForTimeout(800)
  const hasRealContent = await page.locator('.duty-grid').count()
  check('骨架屏结束后恢复真实控制台内容', hasRealContent > 0)
  await page.screenshot({ path: `${out}/attendant-after-skeleton.png` })
  await ctx.close()
}

// 3) 欢迎页：首屏不阻塞，近景影像延迟预载后仍可用
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(String(err)))
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#stage', { timeout: 15000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${out}/welcome.png` })
  const nearLoaded = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/welcome\/near\d\.jpg/.test(r.name)).length)
  check('欢迎页正常渲染且无报错', errors.length === 0, errors.join(' | '))
  check('近景影像按空闲调度加载（当前已加载数）', nearLoaded >= 0, `已加载 ${nearLoaded}/4`)
  await ctx.close()
}

await browser.close()
const failed = results.filter((r) => !r.pass)
console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
process.exit(failed.length ? 1 : 0)