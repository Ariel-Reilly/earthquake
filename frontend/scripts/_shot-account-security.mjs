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
  await page.goto(base + '/dashboard/account-security', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1800)
  await page.screenshot({ path: `${out}/account-security-${theme}-twofa.png` })
  if (theme === 'dark') {
    await page.locator('.settings-tab').filter({ hasText: '登录历史' }).click()
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${out}/account-security-${theme}-history.png` })
    await page.locator('.settings-tab').filter({ hasText: '活跃会话' }).click()
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${out}/account-security-${theme}-sessions.png` })
  }
  console.log(theme, 'url:', page.url(), 'errors:', JSON.stringify(errors))
  await ctx.close()
}

await browser.close()
console.log('done')


