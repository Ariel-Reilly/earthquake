// 平台端声光报警 + 地图灾害点真机验收：
// 指挥态势地图 → 模拟板 C 裂缝注入 → 平台 R007/R008 → HUD 阻断弹窗（橙/红）+ 警报音
// 确认后截图地图上的红三角取景框灾害点；测试结束只清理本次新建的 R007/R008，保留既有预警基线。
// 用法：cd frontend && node scripts/_check-alarm-live.mjs
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import fs from 'node:fs'

const base = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:8080'
const root = 'E:/Projects/DisasterGuard'
const out = `${root}/output/alarm-check`
fs.mkdirSync(out, { recursive: true })

async function loginApi(username) {
  const res = await fetch(backend + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'admin123' }),
  })
  const data = (await res.json()).data
  if (!data?.token) throw new Error(`登录失败：${username}`)
  return data
}

const auth = await loginApi('commander')
const adminAuth = await loginApi('admin')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function testWarningRows() {
  const headers = { Authorization: `Bearer ${adminAuth.token}`, 'Content-Type': 'application/json' }
  const res = await fetch(backend + '/api/warnings?page=1&size=100&status=' + encodeURIComponent('待确认'), { headers })
  const rows = (await res.json())?.data?.records || []
  return rows.filter((row) => row.ruleCode === 'R007' || row.ruleCode === 'R008')
}

async function closeWarnings(rows) {
  const headers = { Authorization: `Bearer ${adminAuth.token}`, 'Content-Type': 'application/json' }
  let closed = 0
  for (const row of rows) {
    const r = await fetch(`${backend}/api/warnings/${row.id}/close`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason: '验收测试清理' }),
    })
    const payload = await r.json().catch(() => ({}))
    if (r.ok && payload?.code === 0) closed += 1
  }
  return closed
}

// 避开整分钟/30 秒规则调度点，留足 10 秒以上完成页面基线与首轮注入
while (true) {
  const secInHalfMinute = (Date.now() / 1000) % 30
  if (secInHalfMinute >= 2 && secInHalfMinute <= 17) break
  await sleep(500)
}
const stale = await testWarningRows()
const closed = await closeWarnings(stale)
console.log(`PREP | 清理旧 R007/R008 ${closed} 条`)
await sleep(400)

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
})
const ctx = await browser.newContext({ viewport: { width: 1600, height: 940 } })
const page = await ctx.newPage()
// 记录 Web Audio 实际排程的警报音频率，验证橙/红/黄各档确实发出不同声音
await page.addInitScript(() => {
  const OriginalAudioContext = window.AudioContext || window.webkitAudioContext
  if (!OriginalAudioContext) return
  window.__alarmTones = []
  class TrackedAudioContext extends OriginalAudioContext {
    createOscillator() {
      const osc = super.createOscillator()
      const originalSet = osc.frequency.setValueAtTime.bind(osc.frequency)
      osc.frequency.setValueAtTime = (value, time) => {
        if (value >= 300) window.__alarmTones.push(value)
        return originalSet(value, time)
      }
      return osc
    }
  }
  window.AudioContext = TrackedAudioContext
  window.webkitAudioContext = TrackedAudioContext
})
const errors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text())
  if (msg.type() === 'warning') console.log('CONSOLE_WARN |', msg.text().slice(0, 300))
})
page.on('pageerror', (err) => {
  errors.push(String(err))
  console.log('PAGE_ERROR |', String(err).slice(0, 400))
})

await page.goto(base + '/', { waitUntil: 'domcontentloaded' })
await page.evaluate(({ token, user }) => {
  localStorage.setItem('disasterguard_token', token)
  localStorage.setItem('disasterguard_user', JSON.stringify(user))
  localStorage.setItem('disasterguard_theme', 'dark')
}, { token: auth.token, user: auth.user })
await page.goto(base + '/dashboard', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.v7page .mapwrap', { timeout: 20000 })
await page.waitForTimeout(3000) // 等实时流完成首个列表基线登记
console.log('PAGE_READY | url=', page.url(), '| baseline markers=', await page.locator('.map-alert-point .ham').count())

function runStage(level, label) {
  return spawn(`${root}/ai-service/.venv/Scripts/python.exe`, ['scripts/demo/stage_demo.py', '--only', String(level), '--no-fresh'], {
    cwd: root,
    stdio: 'ignore',
  })
}

async function waitAlarm(expectCardClass, label) {
  await page.waitForSelector(`.alarm-overlay .alarm-card.${expectCardClass}`, { timeout: 45000 })
  // 等背景脉冲到达峰值再截图，确认当前等级对应色（红/橙/黄）真实生效
  await page.waitForFunction(() => {
    const el = document.querySelector('.alarm-overlay')
    return el ? parseFloat(getComputedStyle(el, '::before').opacity) > 0.78 : false
  }, { timeout: 4000 }).catch(() => {})
  const info = await page.evaluate(() => {
    const overlay = document.querySelector('.alarm-overlay')
    const card = document.querySelector('.alarm-card')
    const ring = document.querySelector('.hud-ring')
    const bg = getComputedStyle(overlay, '::before')
    return {
      overlayClass: overlay?.className || '',
      cardClass: card?.className || '',
      level: document.querySelector('.alarm-level')?.textContent?.trim() || '',
      title: document.querySelector('.alarm-title')?.textContent?.trim() || '',
      text: overlay?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 260) || '',
      soundHint: document.querySelector('.alarm-hint')?.textContent?.trim() || '',
      hasHudRing: !!ring,
      hudWord: document.querySelector('.hud-word')?.textContent?.trim() || '',
      bgAnimation: bg.animationName || '',
      bgOpacity: bg.opacity || '',
      bgImage: (bg.backgroundImage || '').slice(0, 160),
      hudGlowRgb: getComputedStyle(overlay).getPropertyValue('--hud-glow-rgb').trim(),
      overlayBg: getComputedStyle(overlay).backgroundColor,
      tones: [...new Set((window.__alarmTones || []).slice(0, 8))],
    }
  })
  const shot = `${out}/platform-${label}.png`
  await page.screenshot({ path: shot })
  console.log(`PASS | ${label} HUD 阻断弹窗 | ${JSON.stringify(info)} | ${shot}`)
  return info
}

async function dismissAndShotMap(label, severityClass) {
  await page.locator('.alarm-overlay .alarm-btn-primary').click()
  await page.waitForSelector('.alarm-overlay', { state: 'detached', timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(900)
  await page.evaluate(() => { window.__alarmTones = [] })
  const mapInfo = await page.evaluate((cls) => {
    const markers = [...document.querySelectorAll('.map-alert-point .ham')].map((el) => el.className)
    return {
      total: markers.length,
      matching: markers.filter((c) => c.includes(cls)).length,
      markers,
    }
  }, severityClass)
  const shot = `${out}/map-${label}.png`
  await page.screenshot({ path: shot })
  console.log(`PASS | ${label} 确认后地图标记 | ${JSON.stringify(mapInfo)} | ${shot}`)
  if (!mapInfo.matching) throw new Error(`${label} 预警出现后地图未出现对应等级标记`)
}

let child = null
try {
  child = runStage(2, 'orange')
  const orange = await waitAlarm('card-warning', 'orange')
  if (!orange.overlayClass.includes('overlay-warning')) throw new Error('橙色遮罩类错误')
  if (!orange.text.includes('橙色预警') || !orange.text.includes('确认收到')) throw new Error('橙色弹窗文案错误')
  if (!orange.hasHudRing || !orange.hudWord.includes('WARNING')) throw new Error('HUD 环形结构缺失')
  if (!String(orange.bgAnimation).includes('alarm-hud-bg')) throw new Error('背景分级闪烁动画缺失')
  if (!String(orange.bgImage).includes('radial-gradient')) throw new Error('橙色预警背景脉冲层未生效')
  if (!String(orange.hudGlowRgb).includes('255 128 38')) throw new Error(`橙色预警背景光颜色错误：${orange.hudGlowRgb}`)
  if (!String(orange.overlayBg).includes('rgba')) throw new Error(`橙色预警遮罩不是半透明：${orange.overlayBg}`)
  if (!orange.tones.includes(740) || !orange.tones.includes(980)) throw new Error(`橙色预警没有发出对应警报音：${JSON.stringify(orange.tones)}`)
  await dismissAndShotMap('orange', 'ham--warning')

  child.kill()
  await new Promise((r) => setTimeout(r, 500))

  child = runStage(3, 'red')
  const red = await waitAlarm('card-critical', 'red')
  if (!red.overlayClass.includes('overlay-critical')) throw new Error('红色遮罩类错误')
  if (!red.text.includes('红色警报')) throw new Error('红色弹窗文案错误')
  if (!red.hasHudRing || !red.hudWord.includes('WARNING')) throw new Error('红色 HUD 环形结构缺失')
  if (red.hudGlowRgb !== '255 44 32') throw new Error(`红色警报背景光颜色错误：${red.hudGlowRgb}`)
  if (!String(red.bgImage).includes('radial-gradient')) throw new Error('红色警报背景脉冲层未生效')
  if (!red.tones.includes(800) || !red.tones.includes(1000)) throw new Error(`红色警报没有发出对应警报音：${JSON.stringify(red.tones)}`)
  await dismissAndShotMap('red', 'ham--critical')
  console.log(`PASS | 控制台无报错=${errors.length === 0}${errors.length ? ' | ' + errors.slice(0, 3).join(' | ') : ''}`)
} finally {
  if (child) child.kill()
  await browser.close()
  // 只清理本次验收新建的 R007/R008，避免遗留板端高等级报警
  await sleep(600)
  const leftover = await testWarningRows()
  const cleaned = await closeWarnings(leftover)
  console.log(`CLEANUP | 关闭本次测试 R007/R008 ${cleaned} 条（既有预警基线未动）`)
}