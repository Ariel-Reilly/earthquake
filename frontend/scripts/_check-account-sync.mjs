import { chromium } from 'playwright-core'
const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const out = 'E:/Projects/DisasterGuard/output/profile-check'

const r = await fetch(backend + '/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'aiengineer', password: 'admin123' }),
})
const payload = await r.json()
if (payload.code !== 0) { console.log('login failed', payload.message); process.exit(1) }
const { token, user } = payload.data
console.log('login user payload:', JSON.stringify(user))

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
for (const theme of ['dark', 'light']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('response', (res) => {
    if (res.status() >= 400 && res.url().includes('/api/')) errors.push(`${res.status()} ${res.url()}`)
  })
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(({ token, user, theme }) => {
    localStorage.setItem('disasterguard_token', token)
    localStorage.setItem('disasterguard_user', JSON.stringify(user))
    localStorage.setItem('disasterguard_theme', theme)
  }, { token, user, theme })
  await page.goto(base + '/dashboard/profile', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  if (theme === 'dark') {
    const info = await page.evaluate(() => {
      const txt = (sel) => document.querySelector(sel)?.innerText?.replace(/\s+/g, ' ').trim() || ''
      const inputs = [...document.querySelectorAll('.profile-info .field')].map((f) => ({
        label: f.querySelector('span')?.innerText?.replace(/\s+/g, ' ').trim(),
        value: f.querySelector('input')?.value,
        disabled: f.querySelector('input')?.disabled,
      }))
      return {
        sidebarMe: txt('.me'),
        profileHeader: txt('.ph'),
        profileUser: txt('.pf-user'),
        fields: inputs,
        lsUser: localStorage.getItem('disasterguard_user'),
      }
    })
    console.log(JSON.stringify(info, null, 2))
  }
  await page.screenshot({ path: `${out}/profile-v3-${theme}-profile.png` })
  console.log(theme, 'errors:', JSON.stringify(errors))
  await ctx.close()
}
await browser.close()