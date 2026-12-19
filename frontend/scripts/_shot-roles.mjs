import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const accounts = {
  admin: 'admin',
  'system-admin': 'sysadmin',
  'emergency-commander': 'commander',
  attendant: 'duty',
  expert: 'expert',
  'ai-engineer': 'aiengineer',
  maintenance: 'fieldops',
}
const out = 'E:/Projects/DisasterGuard/output/role-check'
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const [role, username] of Object.entries(accounts)) {
  const res = await fetch(backend + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'admin123' }),
  })
  const payload = await res.json()
  const token = payload.data.token
  const user = payload.data.user
  for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
    await page.evaluate(({ token, user, theme }) => {
      localStorage.setItem('disasterguard_token', token)
      localStorage.setItem('disasterguard_user', JSON.stringify(user))
      localStorage.setItem('disasterguard_theme', theme)
    }, { token, user, theme })
    await page.goto(base + '/dashboard', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(1800)
    await page.screenshot({ path: `${out}/${role}-${theme}.png` })
    await ctx.close()
  }
}
await browser.close()
console.log('done')