// 地图活跃预警标记真机验收：指挥态势 / 应急处置 / 预警影响范围三处地图
// 用法：cd frontend && node scripts/_check-map-alert.mjs
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const root = 'E:/Projects/DisasterGuard'
const out = `${root}/output/alarm-check`
fs.mkdirSync(out, { recursive: true })

async function login(username) {
  const res = await fetch(backend + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'admin123' }),
  })
  const json = await res.json()
  if (!json?.data?.token) throw new Error(`登录失败：${username}`)
  return json.data
}

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})
const errors = []

async function shotAs(username, path, file, waitMs = 2200) {
  const auth = await login(username)
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 } })
  const page = await ctx.newPage()
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`${username}:${path} | ${msg.text().slice(0, 240)}`)
  })
  page.on('pageerror', (err) => errors.push(`${username}:${path} | ${String(err).slice(0, 240)}`))
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('disasterguard_token', token)
    localStorage.setItem('disasterguard_user', JSON.stringify(user))
    localStorage.setItem('disasterguard_theme', 'dark')
  }, { token: auth.token, user: auth.user })
  await page.goto(base + path, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.v7page', { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('.map-alert-point .ham').length > 0, null, { timeout: 20000 })
  await page.waitForTimeout(waitMs)
  const info = await page.evaluate(() => {
    const markers = [...document.querySelectorAll('.map-alert-point .ham')].map((el) => ({
      cls: el.className,
      text: el.textContent.replace(/\s+/g, ' ').trim(),
      title: el.getAttribute('title') || '',
    }))
    return { url: location.pathname, count: markers.length, markers: markers.slice(0, 8) }
  })
  const shot = `${out}/${file}`
  await page.screenshot({ path: shot })
  console.log(`PASS | ${username} ${path} | ${JSON.stringify(info)} | ${shot}`)
  await ctx.close()
  return info
}

try {
  const commanderMap = await shotAs('commander', '/dashboard', 'map-alert-commander.png')
  if (!commanderMap.count) throw new Error('指挥态势地图未出现预警标记')
  const adminEmergency = await shotAs('admin', '/dashboard/emergency', 'map-alert-emergency.png')
  if (!adminEmergency.count) throw new Error('应急处置地图未出现预警标记')
  const warnings = await shotAs('admin', '/dashboard/warnings', 'map-alert-warning-detail.png')
  if (!warnings.count) throw new Error('预警影响范围地图未出现预警标记')
  console.log(`PASS | console errors=${errors.length}${errors.length ? ' | ' + errors.slice(0, 3).join(' | ') : ''}`)
  if (errors.length) process.exitCode = 2
} finally {
  await browser.close()
}