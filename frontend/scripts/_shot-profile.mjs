import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const out = 'E:/Projects/DisasterGuard/output/profile-check'
fs.mkdirSync(out, { recursive: true })

const res = await fetch(backend + '/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'aiengineer', password: 'admin123' }),
})
const payload = await res.json()
const token = payload.data.token
const user = payload.data.user

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})

const tabs = [
  ['profile', '基本资料'],
  ['security', '账号安全'],
  ['notifications', '通知偏好'],
  ['display', '显示设置'],
  ['help', '帮助反馈'],
  ['service', '服务状态'],
]

for (const theme of ['dark', 'light']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/api/')) errors.push(`${r.status()} ${r.url()}`)
  })
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user, theme }) => {
    localStorage.setItem('disasterguard_token', token)
    localStorage.setItem('disasterguard_user', JSON.stringify(user))
    localStorage.setItem('disasterguard_theme', theme)
  }, { token, user, theme })
  await page.goto(base + '/dashboard/profile', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1800)

  for (const [key, label] of tabs) {
    if (theme === 'light' && key !== 'profile' && key !== 'notifications') continue
    await page.locator('.pf-nav').getByRole('button', { name: label }).click()
    await page.waitForTimeout(key === 'service' ? 1200 : 400)
    await page.screenshot({ path: `${out}/profile-${theme}-${key}.png` })
  }
  console.log(theme, 'errors:', JSON.stringify(errors), 'url:', page.url())
  await ctx.close()
}

await browser.close()
console.log('done')