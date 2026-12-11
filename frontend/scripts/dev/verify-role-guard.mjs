/**
 * 角色守卫行为核验（2026-12）——替换原「越权跳 403 整页」的验收方式。
 *
 * 核验四件事：
 *   A. duty（attendant）真实登录 → 预警中心正常渲染，无「无权访问」整页；
 *   B. duty 手输越权 URL（/dashboard/user-management）→ 回落角色首页 + 一次性提示，
 *      ?denied 被清理，页面不再出现 403；
 *   C. 脏 session（role='duty'，用户名当角色）→ 清 session 回欢迎页并说明原因；
 *   D. admin 登录 → /dashboard 正常渲染（对照组，确认守卫没误伤）。
 *
 * ⚠️ 数据来源：**只认真后端 + 真库**。脚本启动时先做三道身份断言
 *    （X-DG-Backend 响应头 / 不得带 X-DG-Fixture / JWT alg=HS384+iss+jti），
 *    任一不满足立即退出（exit 2），不再自动启动 fixture、也不接受 fixture 数据。
 *    背景见 reports/phase12-role-guard.md「环境辨识踩坑」。
 *
 * 用法：node scripts/dev/verify-role-guard.mjs
 * 输出：docs/screenshots/2026-12-11-role-guard/{a,b,c,d}.png + report.json
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.VP_BASE || 'http://127.0.0.1:5199'
const OUT =
  process.env.SHOT_OUT || 'E:/Projects/DisasterGuard/docs/screenshots/2026-12-11-role-guard'
const CDP_PORT = Number(process.env.CDP_PORT || 9339)
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail ? JSON.stringify(detail) : ''}`)
}

fs.mkdirSync(OUT, { recursive: true })

async function waitPort(url, tries = 120) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url)
      if (r.ok || r.status === 404) return true
    } catch {
      /* not up yet */
    }
    await sleep(250)
  }
  return false
}

/* ── 1) 起 fixture 与 dev server ─────────────────────────── */
const children = []
function startProc(cmd, args, opts = {}) {
  // shell 只给 npx 用：Chrome 路径带空格，走 shell 会被拆词
  const child = spawn(cmd, args, { stdio: 'ignore', ...opts })
  children.push(child)
  return child
}

/** 杀掉整个进程树：npx 走 shell 启动时，只 kill 外层会留下 node 子进程占端口。 */
function killTree(child) {
  return new Promise((resolve) => {
    if (!child?.pid) return resolve()
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/F', '/T'], { stdio: 'ignore' })
      killer.on('exit', resolve)
      killer.on('error', resolve)
      return
    }
    child.kill()
    resolve()
  })
}

async function cleanup() {
  await Promise.all(children.map(killTree))
}

/* ── 1.5) 后端身份断言（本项目强制）─────────────────────────
   2026-12-11 事故：fixture 也实现过 /api/system/health，后端因端口占用启动失败时，
   健康检查照样 200，脚本把替身数据当成真库出图。现在三道拦截，任一不满足直接退出：
     a. 响应头 X-DG-Backend === 'disasterguard-backend'（后端 BackendIdentityFilter 设置）
     b. 不得带 X-DG-Fixture（fixture 所有响应都带）
     c. 登录 JWT 必须是真后端签名特征：alg=HS384 + iss=disasterguard + jti 非空
   注意：本脚本**不再自动启动 fixture**，没有真后端就失败，绝不降级。 */
const BACKEND = process.env.DG_BACKEND || 'http://127.0.0.1:8080'

function jwtSegment(seg) {
  return JSON.parse(Buffer.from(seg.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
}

function reject(why) {
  console.error(`\n[拒绝运行] ${why}`)
  console.error('本脚本只做真库核验，需要真后端在前台就绪：')
  console.error('  1) 起库：postgres -D E:/PostgreSQL/18/data -p 5432   （后台任务持住）')
  console.error('  2) 起后端：POSTGRES_PORT=5432 POSTGRES_DB=disasterguard_verify \\')
  console.error('             POSTGRES_USER=postgres SERVER_PORT=8080 \\')
  console.error('             java -jar backend/target/disasterguard-backend-0.0.1-SNAPSHOT.jar')
  cleanup().finally(() => process.exit(2))
}

async function assertRealBackend() {
  let res
  try {
    res = await fetch(`${BACKEND}/api/system/health`)
  } catch {
    return reject(`${BACKEND} 无响应：真后端未启动`)
  }
  if (res.headers.get('x-dg-fixture')) return reject('响应带 X-DG-Fixture：这是本地替身，不能用于真库核验')
  if (res.headers.get('x-dg-backend') !== 'disasterguard-backend') {
    return reject('缺少 X-DG-Backend 身份头：无法证明是真后端（旧 jar 或不认识的进程）')
  }
  if (!res.ok) return reject(`健康检查返回 ${res.status}`)

  const login = await fetch(`${BACKEND}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  const payload = await login.json().catch(() => null)
  const token = payload?.data?.token
  if (!token || token.split('.').length !== 3) return reject('登录未返回 JWT：疑似替身或后端鉴权未就绪')

  let header
  let claims
  try {
    const parts = token.split('.')
    header = jwtSegment(parts[0])
    claims = jwtSegment(parts[1])
  } catch {
    return reject('JWT 段无法解码')
  }
  if (header.alg !== 'HS384') return reject(`JWT alg=${header.alg}，真后端固定 HS384`)
  if (claims.iss !== 'disasterguard' || !claims.jti) return reject('JWT 缺少 iss=disasterguard / jti')

  console.log(
    `后端身份确认：X-DG-Backend=ok · alg=${header.alg} · iss=${claims.iss} · role=${claims.role}`,
  )
}

await assertRealBackend()

let needVite = true
try {
  const v = await fetch(BASE)
  needVite = !v.ok
} catch {
  needVite = true
}
if (needVite) {
  startProc('npx', ['vite', '--port', '5199', '--strictPort'], {
    env: { ...process.env, VITE_USE_BACKEND: 'true' },
    shell: true,
  })
}

const viteUp = await waitPort(`${BASE}/`)
if (!viteUp) {
  console.error('前端 dev 未就绪：', BASE)
  await cleanup()
  await sleep(600)
  process.exit(1)
}

/* ── 2) headless Chrome + CDP ───────────────────────────── */
const chrome = startProc(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-sandbox',
  '--remote-allow-origins=*',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${path.join(process.env.TEMP || '/tmp', 'dg-roleguard-' + process.pid)}`,
  'about:blank',
])

let cdpReady = false
for (let i = 0; i < 80; i += 1) {
  await sleep(250)
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)
    if (r.ok) {
      cdpReady = true
      break
    }
  } catch {
    /* 等浏览器 */
  }
}
if (!cdpReady) {
  console.error('CDP 未就绪')
  await cleanup()
  await sleep(600)
  process.exit(1)
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.id = 0
    this.pending = new Map()
    /** 非应答类事件（如 Runtime.consoleAPICalled），用于抓审计日志 */
    this.events = []
  }
  async open() {
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true })
      this.ws.addEventListener('error', rej, { once: true })
    })
    this.ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg.result ?? msg.error)
        this.pending.delete(msg.id)
        return
      }
      if (msg.method) {
        this.events.push(msg)
        // 只留最近 200 条，避免长时间运行把内存撑大
        if (this.events.length > 200) this.events.shift()
      }
    })
  }
  send(method, params = {}) {
    return new Promise((resolve) => {
      const id = ++this.id
      this.pending.set(id, resolve)
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  /** 取出 console 里带指定前缀的文本（审计留痕证据）。 */
  consoleLines(prefix) {
    return this.events
      .filter((event) => event.method === 'Runtime.consoleAPICalled')
      .flatMap((event) => event.params.args ?? [])
      .map((arg) => (typeof arg.value === 'string' ? arg.value : ''))
      .filter((text) => text.includes(prefix))
  }
}

const tab = await (
  await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(BASE)}`, { method: 'PUT' })
).json()
const c = new Cdp(tab.webSocketDebuggerUrl)
await c.open()
await c.send('Page.enable')
await c.send('Runtime.enable')
await c.send('Emulation.setDeviceMetricsOverride', {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
})

async function evaluate(expression) {
  const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  return r?.result?.value
}

async function goto(url, settle = 2600) {
  await c.send('Page.navigate', { url })
  await sleep(settle)
}

async function shoot(name) {
  // fixture 里带 4 条红色/蓝色预警，进页面必然弹全局告警浮层。
  // 截图前只隐藏浮层，不改数据、不改页面状态：A/B/D 截的是被遮挡前的同一页面。
  await evaluate(`(() => {
    document.querySelectorAll('.alarm-overlay, .alarm-modal').forEach((el) => {
      el.style.display = 'none';
    });
  })()`)
  await sleep(120)
  const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const file = path.join(OUT, `${name}.png`)
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return file
}

const state = () =>
  evaluate(`(() => ({
    path: location.pathname,
    search: location.search,
    layout: !!document.querySelector('.main-layout'),
    toast: document.querySelector('.toast')?.innerText?.trim() || '',
    forbiddenPage: document.body.innerText.includes('无权访问此页面'),
    notFoundPage: document.body.innerText.includes('页面不存在'),
    roleHint: document.body.innerText.includes('未配置可访问模块'),
    storedUser: localStorage.getItem('disasterguard_user'),
  }))()`)

/* ── 3) A：duty 真实登录 + 预警中心 ─────────────────────── */
await goto(`${BASE}/`)
const dutyLogin = await evaluate(`(async () => {
  const r = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'duty', password: 'admin123' }),
  });
  const p = await r.json();
  if (!p || p.code !== 0) return { ok: false, payload: p };
  localStorage.setItem('disasterguard_token', p.data.token);
  localStorage.setItem('disasterguard_user', JSON.stringify(p.data.user));
  return { ok: true, role: p.data.user.role };
})()`)
check('duty 登录签发 role=attendant', dutyLogin?.ok && dutyLogin?.role === 'attendant', dutyLogin)

await goto(`${BASE}/dashboard/warnings`, 2200)
let s = await state()
check(
  'A. duty 正常进入预警中心（无 403 整页）',
  s.path === '/dashboard/warnings' && s.layout && !s.forbiddenPage,
  s,
)

await shoot('a-duty-warnings')

/* ── 3.5) A2：地址不存在 → 「页面不存在」，不得回落首页 ────── */
await goto(`${BASE}/dashboard/definitely-not-a-page`, 2000)
s = await state()
check(
  'A2. 不存在的地址显示「页面不存在」（不回落首页）',
  s.path === '/dashboard/definitely-not-a-page' && s.notFoundPage && !s.layout,
  s,
)
await shoot('a2-not-found')

/* ── 4) B：duty 越权直达 → 回落首页 + 提示 ───────────────── */
c.events.length = 0 // 只留本场景的 console，审计断言才干净
await goto(`${BASE}/dashboard/user-management`, 2000)
s = await state()
check(
  'B. 越权直达回落到角色首页',
  s.path === '/dashboard' && s.layout && !s.forbiddenPage,
  s,
)
check('B. 一次性提示可见且 ?denied 已清理', s.toast.includes('无权访问') && !s.search.includes('denied'), s)
// 审计留痕：console 里必须出现 [audit] 记录（角色/目标/回落/时间）
const auditLines = c.consoleLines('[audit] 越权访问已回落角色首页')
check('B. 越权写出前端审计记录', auditLines.length > 0, { lines: auditLines.slice(-2) })

await shoot('b-duty-denied-fallback')

/* ── 5) C：脏 session（role='duty'）→ 清 session 回欢迎页 ── */
await evaluate(`
  localStorage.setItem('disasterguard_token', localStorage.getItem('disasterguard_token'));
  localStorage.setItem('disasterguard_user', JSON.stringify({ id:'u-x', username:'duty', name:'周小雨', role:'duty' }));
`)
await goto(`${BASE}/dashboard`, 3200)
s = await state()
check(
  'C. 脏角色被清 session 并回到欢迎页',
  s.path === '/' && !s.layout && s.storedUser === null && !s.forbiddenPage,
  s,
)
check('C. 欢迎页说明「未配置可访问模块」', s.roleHint, s)
await shoot('c-stale-role-cleared')

/* ── 6) D：admin 对照 ───────────────────────────────────── */
const adminLogin = await evaluate(`(async () => {
  const r = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const p = await r.json();
  if (!p || p.code !== 0) return { ok: false };
  localStorage.setItem('disasterguard_token', p.data.token);
  localStorage.setItem('disasterguard_user', JSON.stringify(p.data.user));
  return { ok: true, role: p.data.user.role };
})()`)
await goto(`${BASE}/dashboard`, 2200)
s = await state()
check(
  'D. admin 正常进入综合态势（守卫未误伤）',
  adminLogin?.ok && s.path === '/dashboard' && s.layout && !s.forbiddenPage,
  s,
)

await shoot('d-admin-dashboard')

/* ── 7) 收尾 ────────────────────────────────────────────── */
const failed = results.filter((r) => !r.ok)
fs.writeFileSync(
  path.join(OUT, 'report.json'),
  JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2),
)
console.log(`\n${results.length - failed.length}/${results.length} PASS → ${OUT}`)
await cleanup()
// taskkill 是异步 spawn：等它真的把端口释放掉再退出，否则下次运行会撞 strictPort
await sleep(600)
process.exit(failed.length === 0 ? 0 : 1)
