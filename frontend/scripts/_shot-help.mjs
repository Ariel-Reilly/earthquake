import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const out = 'E:/Projects/DisasterGuard/output/help-check'
fs.mkdirSync(out, { recursive: true })

const res = await fetch(backend + '/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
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
  await page.goto(base + '/dashboard/help', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2200)
  await page.screenshot({ path: `${out}/help-${theme}.png` })
  if (theme === 'dark') {
    // 点击切换到“值班员手册”，验证页签交互
    await page.getByRole('tab', { name: /值班员手册/ }).click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}/help-${theme}-manual.png` })
    // 滚动到下半部分（反馈表单）
    await page.locator('.hc-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight })
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${out}/help-${theme}-bottom.png` })
  }
  console.log(theme, 'errors:', JSON.stringify(errors))
  await ctx.close()
}

await browser.close()
console.log('done')