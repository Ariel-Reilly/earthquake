// 视觉回归对照：对同一路由在两个构建产物上抓全页截图，输出 PNG 与尺寸差异
// 用法: node scripts/perf/screenshot.mjs <dirA> <dirB> <route> <outPrefix>
//   例: node scripts/perf/screenshot.mjs .tmp-build-baseline .tmp-build-final / shot
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const [dirA, dirB, route = '/', outPrefix = 'shot'] = process.argv.slice(2)
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function startServer(dir, port) {
  const root = path.resolve(dir)
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
    let file = path.join(root, urlPath)
    if (!file.startsWith(root)) {
      res.writeHead(403)
      return res.end()
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(root, 'index.html')
    }
    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

async function capture(dir, port, tag) {
  const server = await startServer(dir, port)
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-shot-'))
  const debugPort = port + 1000
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${debugPort}`,
      '--window-size=1280,800',
      'about:blank',
    ],
    { stdio: 'ignore' }
  )

  let info = null
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`)
      if (r.ok) {
        info = await r.json()
        break
      }
    } catch {
      /* retry */
    }
    await sleep(200)
  }
  if (!info) throw new Error('DevTools 未就绪')

  const ws = new WebSocket(info.webSocketDebuggerUrl)
  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  })
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve) => {
      const id = ++nextId
      pending.set(id, resolve)
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  await new Promise((r) => ws.addEventListener('open', r))

  const { result: t } = await send('Target.createTarget', { url: 'about:blank' })
  const { result: a } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })
  const s = a.sessionId
  await send('Page.enable', {}, s)
  // 冻结动画/过渡/光标闪烁，否则同一构建两次截图也会有巨大差异（欢迎页有入场动画与轮播）
  await send(
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source: `(() => {
        const freeze = () => {
          const style = document.createElement('style')
          style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;}'
          document.documentElement.appendChild(style)
          // 强制所有 reveal 类进入终态
          document.querySelectorAll('.reveal,[class*="reveal"]').forEach((el) => {
            el.style.opacity = '1'
            el.style.transform = 'none'
          })
        }
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', freeze)
        else freeze()
      })()`,
    },
    s
  )
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, s)
  await send('Page.navigate', { url: `http://127.0.0.1:${port}${route}` }, s)
  await sleep(3500)
  await send(
    'Runtime.evaluate',
    {
      expression: `document.querySelectorAll('.reveal,[class*="reveal"]').forEach(el => { el.style.opacity='1'; el.style.transform='none'; el.style.animation='none'; el.style.transition='none' })`,
    },
    s
  )
  await sleep(400)

  // 整页截图
  const metrics = await send('Page.getLayoutMetrics', {}, s)
  const h = Math.ceil(metrics.result?.cssContentSize?.height ?? 800)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: Math.min(h, 12000), deviceScaleFactor: 1, mobile: false }, s)
  await sleep(600)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, s)
  const buf = Buffer.from(shot.result.data, 'base64')
  fs.writeFileSync(`${outPrefix}-${tag}.png`, buf)
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)

  ws.close()
  try {
    child.kill('SIGKILL')
  } catch {
    /* ignore */
  }
  server.close()
  await sleep(300)
  try {
    fs.rmSync(profile, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
  return { tag, bytes: buf.length, hash, height: h }
}

const a = await capture(dirA, 5311, 'A')
const b = await capture(dirB, 5312, 'B')
console.log(JSON.stringify({ a, b, sameBytes: a.hash === b.hash }, null, 2))
