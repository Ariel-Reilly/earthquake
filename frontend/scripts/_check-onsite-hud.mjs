// 御灾智巡 · 现场五阶段 HUD 真机验收 + 截图
// 用法：cd E:\Projects\DisasterGuard\frontend && node scripts/_check-onsite-hud.mjs
import { chromium } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const root = 'E:/Projects/DisasterGuard'
const out = 'C:/Users/27118/Desktop/御灾智巡/平台截图'
fs.mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function loginApi(username) {
  const res = await fetch(backend + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'admin123' }),
  })
  const data = (await res.json()).data
  if (!data?.token) throw new Error('登录失败：' + username)
  return data
}

const auth = await loginApi('commander')
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
})
const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 } })
const page = await ctx.newPage()
await page.addInitScript(() => {
  const Original = window.AudioContext || window.webkitAudioContext
  if (!Original) return
  window.__alarmTones = []
  class Tracked extends Original {
    createOscillator() {
      const osc = super.createOscillator()
      const orig = osc.frequency.setValueAtTime.bind(osc.frequency)
      osc.frequency.setValueAtTime = (v, t) => {
        if (v >= 300) window.__alarmTones.push(v)
        return orig(v, t)
      }
      return osc
    }
  }
  window.AudioContext = Tracked
  window.webkitAudioContext = Tracked
})
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
await page.evaluate(({ token, user }) => {
  localStorage.setItem('disasterguard_token', token)
  localStorage.setItem('disasterguard_user', JSON.stringify(user))
  localStorage.setItem('disasterguard_theme', 'dark')
}, { token: auth.token, user: auth.user })
await page.goto(base + '/dashboard', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.v7page .mapwrap', { timeout: 25000 })
await page.waitForTimeout(2500)
await page.mouse.click(760, 430)
await page.waitForTimeout(400)

function stage(state) {
  const r = spawnSync('E:/Projects/DisasterGuard/ai-service/.venv/Scripts/python.exe',
    ['-W', 'ignore', 'scripts/demo/onsite_demo.py', '--state', state],
    { cwd: root, encoding: 'utf8', timeout: 90000 })
  const line = (r.stdout || '').split('\n').find((x) => x.includes('命中')) || ''
  console.log(`STAGE ${state} | exit=${r.status} | ${line.trim()}`)
}

async function readOverlay() {
  return page.evaluate(() => {
    const ov = document.querySelector('.alarm-overlay')
    const pop = document.querySelector('.warn-overlay')
    const bg = ov ? getComputedStyle(ov, '::before') : null
    return {
      overlayClass: ov?.className || '',
      cardClass: document.querySelector('.alarm-card')?.className || '',
      popupClass: pop?.className || '',
      popupCardClass: document.querySelector('.warn-card')?.className || '',
      level: document.querySelector('.alarm-level')?.textContent?.trim() || document.querySelector('.warn-level')?.textContent?.trim() || '',
      title: document.querySelector('.alarm-title')?.textContent?.trim() || document.querySelector('.warn-title')?.textContent?.trim() || '',
      overlayBg: ov ? getComputedStyle(ov).backgroundColor : (pop ? getComputedStyle(pop).backgroundColor : ''),
      bgAnimation: bg ? bg.animationName : '',
      bgImage: bg ? (bg.backgroundImage || '').slice(0, 90) : '',
      tones: [...new Set(window.__alarmTones || [])].sort((a, b) => a - b),
    }
  })
}

async function dismissBlocking() {
  const btn = page.locator('.alarm-overlay .alarm-btn-primary')
  if (await btn.count()) await btn.click()
  await page.waitForSelector('.alarm-overlay', { state: 'detached', timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(500)
}

const results = []
let ok = true
try {
  // 蓝色：普通提示，不进阻断队列、不发出警报音
  await page.evaluate(() => { window.__alarmTones = [] })
  stage('blue')
  await page.waitForSelector('.warn-overlay .warn-card.severity-info', { timeout: 45000 })
  const blue = await readOverlay()
  await page.screenshot({ path: `${out}/02-蓝色关注.png` })
  const blueOk = blue.overlayClass === '' && blue.tones.length === 0
  console.log('BLUE |', JSON.stringify(blue), '| ok=', blueOk)
  results.push({ stage: 'blue', ok: blueOk, info: blue })
  ok = ok && blueOk
  const closeBtn = page.locator('.warn-overlay .warn-btn-ghost')
  if (await closeBtn.count()) await closeBtn.click().catch(() => {})
  await page.waitForTimeout(800)

  // 黄色：半透明阻断 HUD + 底色脉冲 + 620/780Hz 慢警报音
  await page.evaluate(() => { window.__alarmTones = [] })
  stage('yellow')
  await page.waitForSelector('.alarm-overlay .alarm-card.card-caution', { timeout: 45000 })
  await page.waitForTimeout(500)
  const yellow = await readOverlay()
  await page.screenshot({ path: `${out}/03-黄色预警.png` })
  const yellowOk = yellow.overlayClass.includes('overlay-caution') && yellow.overlayBg.includes('rgba')
    && String(yellow.bgAnimation).includes('alarm-hud-bg') && yellow.bgImage.includes('radial-gradient')
    && yellow.tones.includes(620) && yellow.tones.includes(780)
  console.log('YELLOW |', JSON.stringify(yellow), '| ok=', yellowOk)
  results.push({ stage: 'yellow', ok: yellowOk, info: yellow })
  ok = ok && yellowOk
  await dismissBlocking()

  // 橙色：半透明阻断 HUD + 底色脉冲 + 740/980Hz 中速警报音
  await page.evaluate(() => { window.__alarmTones = [] })
  stage('orange')
  await page.waitForSelector('.alarm-overlay .alarm-card.card-warning', { timeout: 45000 })
  await page.waitForTimeout(500)
  const orange = await readOverlay()
  await page.screenshot({ path: `${out}/04-橙色预警.png` })
  const orangeOk = orange.overlayClass.includes('overlay-warning') && orange.overlayBg.includes('rgba')
    && String(orange.bgAnimation).includes('alarm-hud-bg') && orange.bgImage.includes('radial-gradient')
    && orange.tones.includes(740) && orange.tones.includes(980)
  console.log('ORANGE |', JSON.stringify(orange), '| ok=', orangeOk)
  results.push({ stage: 'orange', ok: orangeOk, info: orange })
  ok = ok && orangeOk
  await dismissBlocking()

  // 红色：半透明阻断 HUD + 底色脉冲 + 800/1000Hz 急促警报音
  await page.evaluate(() => { window.__alarmTones = [] })
  stage('red')
  await page.waitForSelector('.alarm-overlay .alarm-card.card-critical', { timeout: 45000 })
  await page.waitForTimeout(500)
  const red = await readOverlay()
  await page.screenshot({ path: `${out}/05-红色预警.png` })
  const redOk = red.overlayClass.includes('overlay-critical') && red.overlayBg.includes('rgba')
    && String(red.bgAnimation).includes('alarm-hud-bg') && red.bgImage.includes('radial-gradient')
    && red.tones.includes(800) && red.tones.includes(1000)
  console.log('RED |', JSON.stringify(red), '| ok=', redOk)
  results.push({ stage: 'red', ok: redOk, info: red })
  ok = ok && redOk
} finally {
  await browser.close()
  spawnSync('E:/Projects/DisasterGuard/ai-service/.venv/Scripts/python.exe',
    ['-W', 'ignore', 'scripts/demo/onsite_demo.py', '--stop'], { cwd: root, encoding: 'utf8', timeout: 60000 })
}
const record = { verifiedAt: new Date().toISOString(), consoleErrors: errors, allOk: ok && errors.length === 0, results }
fs.writeFileSync(`${out}/验收记录.json`, JSON.stringify(record, null, 2), 'utf8')
console.log('RESULT |', JSON.stringify({ allOk: record.allOk, errors: errors.length, stages: results.map((r) => `${r.stage}:${r.ok}`) }))
if (!record.allOk) process.exit(1)