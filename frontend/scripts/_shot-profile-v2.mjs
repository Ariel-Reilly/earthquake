import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const out = 'E:/Projects/DisasterGuard/output/profile-check'
fs.mkdirSync(out, { recursive: true })

async function login(username, password = 'admin123') {
  const r = await fetch(backend + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  return (await r.json()).data
}

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})

async function shot(userInfo, theme, path, file, after) {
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
  }, { token: userInfo.token, user: userInfo.user, theme })
  await page.goto(base + path, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1800)
  if (after) await after(page)
  await page.screenshot({ path: `${out}/${file}` })
  console.log(file, 'url:', page.url(), 'errors:', JSON.stringify(errors))
  await ctx.close()
}

const ai = await login('aiengineer')
await shot(ai, 'dark', '/dashboard/profile', 'profile-v2-dark-profile.png', async (page) => {
  const st = await page.evaluate(() => ({
    nameDisabled: document.querySelectorAll('.profile-info input')[1]?.disabled,
    usernameDisabled: document.querySelectorAll('.profile-info input')[0]?.disabled,
    saveDisabled: document.querySelector('.profile-info .primary')?.disabled,
  }))
  console.log('profile field state:', JSON.stringify(st))
})
await shot(ai, 'light', '/dashboard/profile', 'profile-v2-light-profile.png')

const admin = await login('admin')
await shot(admin, 'dark', '/dashboard/user-management', 'user-manage-v2-dark-list.png')
await shot(admin, 'dark', '/dashboard/user-management', 'user-manage-v2-dark-modal.png', async (page) => {
  await page.locator('.lnk').filter({ hasText: '编辑' }).first().click()
  await page.waitForTimeout(500)
})

await browser.close()
console.log('done')