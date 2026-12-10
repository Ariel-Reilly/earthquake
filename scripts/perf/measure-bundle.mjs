#!/usr/bin/env node
/**
 * scripts/perf/measure-bundle.mjs — DisasterGuard 前端构建产物度量（纯 node，无需构建）
 *
 * 用法：
 *   单次快照（默认分析仓库根 .tmp-build-baseline）
 *     node scripts/perf/measure-bundle.mjs --dir .tmp-build-baseline
 *     node scripts/perf/measure-bundle.mjs --dir .tmp-build-baseline --out docs/audit/frontend/perf/bundle-head.md
 *
 *   before/after 对比（两种写法等价）
 *     node scripts/perf/measure-bundle.mjs --compare .tmp-build-baseline .tmp-build-after
 *     node scripts/perf/measure-bundle.mjs --baseline .tmp-build-baseline --after .tmp-build-after
 *
 * 其它参数：
 *   --src <dir>    前端源码目录，默认 frontend/src（用于路由映射与主包源码归因）
 *   --top <n>      路由 chunk 表行数上限，默认 25
 *   --no-gzip      跳过 gzip（调试用，正式数据不要跳过）
 *
 * 输出：markdown 到 stdout；--out 时同时写文件。
 *
 * 度量口径（固定，便于跨轮次比较）：
 *   · raw = 文件字节数（fs.stat）；gzip = zlib.gzipSync(buf) 现算（默认级别 6，
 *     与 vite build 输出里的 gzip 列逐字节一致，可直接对账；vite 的 kB 为十进制）
 *   · 首屏 = index.html 里被 <script type=module> / <link rel=modulepreload> /
 *     <link rel=stylesheet> 直接引用的资源去重集合。
 *     注意 index.html 里由 vite-plugin-cesium 注入的 /cesium/Widgets/widgets.css
 *     是 public/ 静态资源（无 hash），同样算首屏阻塞 CSS。
 *   · 主包 = index-*.js（entry，含 router payload）。因为 router/index.js 第 11/12 行
 *     是 eager import，WelcomePage/MainLayout 及其依赖全部落在 entry chunk 内。
 *   · 页面 chunk = assets 文件名前缀以 Page 结尾的 chunk（views/ 下组件统一 xxxPage.vue）。
 *   · 源码归因 = 从 main.js 沿相对 import 递归解析（只用于解释主包构成，
 *     不含 node_modules 依赖；node_modules 由 manualChunks 拆到 vue/icons/map 等 chunk）。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..')
const DEFAULT_BUILD_DIR = path.join(REPO_ROOT, '.tmp-build-baseline')
const DEFAULT_SRC_DIR = path.join(REPO_ROOT, 'frontend/src')

// Vite 产物文件名：<name>-<8 位 base64url hash>.<js|css>
// 注意 hash 字符集含 '-'，所以必须用「贪婪前缀 + 恰好 8 位」的方式切分。
const HASHED_ASSET_RE = /^(.+)-([A-Za-z0-9_-]{8})\.(js|css)$/

// ───────────────────────────── 参数 ─────────────────────────────

function parseArgs(argv) {
  const opts = {
    dir: null,
    baseline: null,
    after: null,
    srcDir: DEFAULT_SRC_DIR,
    out: null,
    top: 25,
    gzip: true,
  }
  const rest = argv.slice(2)
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--dir' || a === '-d') opts.dir = rest[++i]
    else if (a === '--compare') {
      opts.baseline = rest[++i]
      opts.after = rest[++i]
    } else if (a === '--baseline') opts.baseline = rest[++i]
    else if (a === '--after') opts.after = rest[++i]
    else if (a === '--src') opts.srcDir = path.resolve(rest[++i])
    else if (a === '--out' || a === '-o') opts.out = rest[++i]
    else if (a === '--top') opts.top = Number(rest[++i]) || 25
    else if (a === '--no-gzip') opts.gzip = false
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    } else {
      console.warn(`[warn] 忽略未知参数：${a}`)
    }
  }
  if (!opts.dir && !opts.baseline) opts.dir = DEFAULT_BUILD_DIR
  return opts
}

// ───────────────────────────── 基础度量 ─────────────────────────────

/** gzip 实算（zlib 默认压缩级别 6，与 vite build 输出里的 gzip 列完全一致，可直接对账） */
function gzipLen(buf) {
  return zlib.gzipSync(buf).length
}

/** 递归列出目录下所有文件（返回绝对路径） */
function walkFiles(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkFiles(p))
    else if (ent.isFile()) out.push(p)
  }
  return out
}

/** 读文件并按需计算 gzip，返回 { rel, abs, raw, gzip } */
function measureFile(absPath, buildDir, withGzip) {
  const buf = fs.readFileSync(absPath)
  return {
    abs: absPath,
    rel: path.relative(buildDir, absPath).split(path.sep).join('/'),
    name: path.basename(absPath),
    raw: buf.length,
    gzip: withGzip ? gzipLen(buf) : 0,
  }
}

// ───────────────────────────── index.html 解析 ─────────────────────────────

function readIndexHtml(buildDir) {
  const abs = path.join(buildDir, 'index.html')
  if (!fs.existsSync(abs)) throw new Error(`找不到构建产物 index.html：${abs}`)
  const html = fs.readFileSync(abs, 'utf8')
  const scripts = []
  const modulepreloads = []
  const stylesheets = []

  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1]
    const src = /\bsrc\s*=\s*"([^"]+)"/i.exec(attrs)
    if (!src) continue
    const isModule = /\btype\s*=\s*"module"/i.test(attrs)
    scripts.push({ href: src[1], module: isModule })
  }
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1]
    const rel = (/\brel\s*=\s*"([^"]+)"/i.exec(attrs) || [])[1]
    const href = (/\bhref\s*=\s*"([^"]+)"/i.exec(attrs) || [])[1]
    if (!href || !rel) continue
    if (rel.split(/\s+/).includes('modulepreload')) modulepreloads.push({ href })
    if (rel.split(/\s+/).includes('stylesheet')) stylesheets.push({ href })
  }
  return { abs, html, scripts, modulepreloads, stylesheets }
}

/** 形如 /assets/x.js 的 href → 构建目录内的绝对路径（public 资源也走同一套） */
function resolveHref(buildDir, href) {
  const clean = href.split('?')[0].split('#')[0]
  const abs = path.resolve(buildDir, '.' + (clean.startsWith('/') ? clean : '/' + clean))
  return abs
}

/**
 * entry chunk 的静态 import（ESM `from"./xxx.js"`）。
 * index.html 的 modulepreload 通常已经覆盖它们，这里做交叉校验：
 * 如果 entry 静态依赖不在 modulepreload 里，说明首屏会多一次「发现后请求」的串行往返。
 */
function readEntryStaticDeps(entryAbs) {
  if (!fs.existsSync(entryAbs)) return []
  const code = fs.readFileSync(entryAbs, 'utf8')
  const deps = new Set()
  for (const m of code.matchAll(/from"\.\/([^"]+\.js)"/g)) deps.add(m[1])
  return [...deps]
}

// ───────────────────────────── 源码侧：路由 & import 闭包 ─────────────────────────────

/**
 * 只去掉注释、保留字符串原样（保留换行与位置）。
 * 解析 import 必须用这一份：模块说明符本身是字符串，被 maskCode 抹掉就匹配不到了。
 */
function removeComments(src) {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' '
        i++
      }
    } else if (c === '/' && next === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' '
        i++
      }
      out += '  '
      i += 2
    } else if (c === '"' || c === "'" || c === '`') {
      const quote = c
      out += c
      i++
      while (i < n) {
        if (src[i] === '\\') {
          out += src[i]
          i++
          if (i < n) {
            out += src[i]
            i++
          }
          continue
        }
        if (src[i] === quote) {
          out += src[i]
          i++
          break
        }
        out += src[i]
        i++
      }
    } else {
      out += c
      i++
    }
  }
  return out
}

/** 去掉注释/字符串，得到一个「保留换行与位置」的掩码副本，便于正则扫描 */
function maskCode(src) {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' '
        i++
      }
    } else if (c === '/' && next === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' '
        i++
      }
      out += '  '
      i += 2
    } else if (c === '"' || c === "'" || c === '`') {
      const quote = c
      out += ' '
      i++
      while (i < n) {
        if (src[i] === '\\') {
          out += ' '
          i++
          if (i < n) {
            out += src[i] === '\n' ? '\n' : ' '
            i++
          }
          continue
        }
        if (src[i] === quote) {
          out += ' '
          i++
          break
        }
        out += src[i] === '\n' ? '\n' : ' '
        i++
      }
    } else {
      out += c
      i++
    }
  }
  return out
}

/** 从 .vue 里取 <script> 内容（多个 script 块拼接），忽略 template/style */
function vueScriptOnly(source) {
  const parts = []
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi
  for (const m of source.matchAll(re)) parts.push(m[1])
  return parts.join('\n')
}

/** 递归解析相对 import 得到源码闭包（JS/Vue 与 CSS 分开） */
function resolveSourceClosure(srcDir, entryRel = 'main.js', maxDepth = 4) {
  const jsFiles = new Map() // abs -> { raw, depth }
  const cssFiles = new Map()
  const visited = new Set()

  function resolveSpecifier(fromAbs, spec) {
    if (!spec.startsWith('.')) return null
    const base = path.resolve(path.dirname(fromAbs), spec)
    const candidates = [
      base,
      base + '.js',
      base + '.vue',
      base + '.css',
      path.join(base, 'index.js'),
      path.join(base, 'index.vue'),
    ]
    for (const c of candidates) {
      try {
        if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
      } catch {
        /* ignore */
      }
    }
    return null
  }

  function scriptTextOf(abs) {
    const raw = fs.readFileSync(abs, 'utf8')
    return abs.endsWith('.vue') ? vueScriptOnly(raw) : raw
  }

  function visit(abs, depth) {
    if (depth > maxDepth || visited.has(abs)) return
    visited.add(abs)
    const ext = path.extname(abs)
    if (ext === '.css') {
      cssFiles.set(abs, { raw: fs.statSync(abs).size, depth })
      return
    }
    jsFiles.set(abs, { raw: fs.statSync(abs).size, depth })
    const script = scriptTextOf(abs)
    const noComments = removeComments(script)
    const specs = []
    // import x from './y' / import './y' / export {x} from './y'
    for (const m of noComments.matchAll(/\b(?:import|export)\b[\s\S]{0,200}?\bfrom\s*(["'])([^"']+)\1/g)) {
      specs.push(m[2])
    }
    for (const m of noComments.matchAll(/\bimport\s*(["'])([^"']+)\1/g)) specs.push(m[2])
    for (const spec of specs) {
      const target = resolveSpecifier(abs, spec)
      if (target) visit(target, depth + 1)
    }
  }

  visit(path.join(srcDir, entryRel), 0)
  return { jsFiles, cssFiles }
}

/** 解析 router/index.js：eager import、懒加载 import、路由 name ↔ component 标识 */
function parseRouter(srcDir) {
  const routerAbs = path.join(srcDir, 'router/index.js')
  const result = { eager: [], lazy: [], routeComponentNames: new Map(), componentFiles: new Map() }
  if (!fs.existsSync(routerAbs)) return result
  const raw = fs.readFileSync(routerAbs, 'utf8')
  const noComments = removeComments(raw)
  const masked = maskCode(raw)

  // import X from '../views/Y.vue'
  for (const m of noComments.matchAll(/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*(["'])(\.[^"']+)\2/g)) {
    result.eager.push({ ident: m[1], spec: m[3] })
    result.componentFiles.set(m[1], normalizeViewPath(m[3]))
  }
  // const X = () => import('../views/Y.vue')
  for (const m of noComments.matchAll(
    /const\s+([A-Za-z_$][\w$]*)\s*=\s*\(\)\s*=>\s*import\(\s*(["'])([^"']+)\2\s*\)/g,
  )) {
    result.lazy.push({ ident: m[1], spec: m[3] })
    result.componentFiles.set(m[1], normalizeViewPath(m[3]))
  }
  // 路由对象里的 name 与 component：{ path: 'x', name: 'y', component: Ident }
  // 用「name 之后紧跟 component」的窗口匹配，窗口内不允许出现 '}'（避免跨对象）。
  // 这里用 removeComments（保留字符串）：name 本身是字符串字面量。
  for (const m of noComments.matchAll(/\bname:\s*(["'])([^"']+)\1\s*,?\s*([^{}]{0,200}?)component:\s*([A-Za-z_$][\w$]*)/g)) {
    const name = m[2]
    const ident = m[4]
    if (!result.routeComponentNames.has(ident)) result.routeComponentNames.set(ident, [])
    result.routeComponentNames.get(ident).push(name)
  }
  // component 写在 name 前面：{ path: 'x', component: Ident, props: true, meta: {…} }（少见，兜底窗口）
  for (const m of noComments.matchAll(/\bcomponent:\s*([A-Za-z_$][\w$]*)\s*,([^{}]{0,200}?)\bname:\s*(["'])([^"']+)\3/g)) {
    const ident = m[1]
    const name = m[4]
    if (!result.routeComponentNames.has(ident)) result.routeComponentNames.set(ident, [])
    if (!result.routeComponentNames.get(ident).includes(name)) {
      result.routeComponentNames.get(ident).push(name)
    }
  }
  return result
}

function normalizeViewPath(spec) {
  // '../views/ai/ModelManagePage.vue' → 'views/ai/ModelManagePage.vue'
  return path.posix.normalize(spec.replace(/^\.\//, '').replace(/^\.\.\//, '')).replace(/^src\//, '')
}

/** 按 basename 在源码里定位 view 文件（用于把 chunk 前缀映射到源码相对路径） */
function buildViewIndex(srcDir) {
  const root = path.join(srcDir, 'views')
  const byBasename = new Map()
  for (const abs of walkFiles(root)) {
    if (!abs.endsWith('.vue')) continue
    const base = path.basename(abs, '.vue')
    const rel = path.relative(srcDir, abs).split(path.sep).join('/')
    byBasename.set(base, rel)
  }
  return byBasename
}

// ───────────────────────────── 单次快照测量 ─────────────────────────────

function measureBuild(buildDir, srcDir, withGzip) {
  const absBuild = path.resolve(buildDir)
  if (!fs.existsSync(absBuild)) throw new Error(`构建目录不存在：${absBuild}`)

  const htmlInfo = readIndexHtml(absBuild)
  const assetsDir = path.join(absBuild, 'assets')
  const assetFiles = walkFiles(assetsDir).map((p) => measureFile(p, absBuild, withGzip))
  const byName = new Map(assetFiles.map((f) => [f.name, f]))

  // ── 首屏资源集合（去重，保持 index.html 顺序） ──
  const firstScreen = []
  const seen = new Set()
  const pushFirstScreen = (href, role) => {
    const abs = resolveHref(absBuild, href)
    const exists = fs.existsSync(abs) && fs.statSync(abs).isFile()
    if (!exists) {
      firstScreen.push({ role, href, missing: true, raw: 0, gzip: 0, name: path.basename(href) })
      return
    }
    const absKey = path.resolve(abs)
    if (seen.has(absKey)) return
    seen.add(absKey)
    const m = measureFile(abs, absBuild, withGzip)
    firstScreen.push({ role, href, missing: false, ...m })
  }
  for (const s of htmlInfo.scripts) pushFirstScreen(s.href, s.module ? 'entry-module' : 'script')
  for (const l of htmlInfo.modulepreloads) pushFirstScreen(l.href, 'modulepreload')
  for (const l of htmlInfo.stylesheets) pushFirstScreen(l.href, 'stylesheet')

  const entry = htmlInfo.scripts.find((s) => s.module)
  const entryAbs = entry ? resolveHref(absBuild, entry.href) : null
  const entryStaticDeps = entryAbs ? readEntryStaticDeps(entryAbs) : []
  const preloadNames = new Set(htmlInfo.modulepreloads.map((l) => path.basename(resolveHref(absBuild, l.href))))
  const staticDepsNotPreloaded = entryStaticDeps.filter((d) => !preloadNames.has(d))

  const sumFirst = (arr, key) => arr.reduce((s, x) => s + (x[key] || 0), 0)
  const jsFirst = firstScreen.filter((f) => f.name.endsWith('.js'))
  const cssFirst = firstScreen.filter((f) => f.name.endsWith('.css'))

  // ── 源码归因（主包） ──
  const closure = resolveSourceClosure(srcDir, 'main.js', 4)
  const eagerJs = [...closure.jsFiles.entries()]
    .map(([abs, v]) => ({
      rel: path.relative(srcDir, abs).split(path.sep).join('/'),
      raw: v.raw,
      depth: v.depth,
    }))
    .sort((a, b) => b.raw - a.raw)
  const eagerCss = [...closure.cssFiles.entries()]
    .map(([abs, v]) => ({
      rel: path.relative(srcDir, abs).split(path.sep).join('/'),
      raw: v.raw,
      depth: v.depth,
    }))
    .sort((a, b) => b.raw - a.raw)

  // entry chunk 内可见的组件标记（证明某源码文件确实被打进主包）
  let entryMarkers = []
  if (entryAbs && fs.existsSync(entryAbs)) {
    const code = fs.readFileSync(entryAbs, 'utf8')
    const names = new Set()
    for (const m of code.matchAll(/__name:"([^"]+)"/g)) names.add(m[1])
    entryMarkers = [...names]
  }

  // ── 路由与 chunk 归属 ──
  const routerInfo = parseRouter(srcDir)
  const viewIndex = buildViewIndex(srcDir)
  const pageChunks = []
  const sharedChunks = []
  for (const f of assetFiles) {
    const m = HASHED_ASSET_RE.exec(f.name)
    const prefix = m ? m[1] : f.name.replace(/\.(js|css)$/, '')
    const hashed = Boolean(m)
    const isPage = /Page$/.test(prefix) && viewIndex.has(prefix)
    const item = {
      prefix,
      ext: path.extname(f.name).slice(1),
      hashed,
      raw: f.raw,
      gzip: f.gzip,
      name: f.name,
      source: viewIndex.get(prefix) || null,
    }
    if (isPage) pageChunks.push(item)
    else sharedChunks.push(item)
  }
  const pageMap = new Map()
  for (const c of pageChunks) {
    if (!pageMap.has(c.prefix)) {
      pageMap.set(c.prefix, { prefix: c.prefix, source: c.source, js: null, css: null, routes: [] })
    }
    const entryItem = pageMap.get(c.prefix)
    if (c.ext === 'js') entryItem.js = c
    else entryItem.css = c
  }
  for (const [prefix, item] of pageMap) {
    item.routes = routerInfo.routeComponentNames.get(prefix) || []
    // 兜底：componentFiles 里能按 basename 对上（防止 routeComponentNames 解析漏）
    if (item.routes.length === 0) {
      for (const [ident, file] of routerInfo.componentFiles) {
        if (path.posix.basename(file, '.vue') === prefix) {
          item.routes = routerInfo.routeComponentNames.get(ident) || []
          break
        }
      }
    }
  }
  const pages = [...pageMap.values()].sort((a, b) => (b.js?.raw || 0) - (a.js?.raw || 0))
  const shared = sharedChunks
    .filter((c) => !/^index$/.test(c.prefix))
    .sort((a, b) => b.raw - a.raw)
  // 入口与全局样式必须取 index.html 的实测对象：assets 里可能存在同前缀的普通 chunk
  // （P8 拆出的 mock 层就是 `index-BtRNB0HO.js`），按 prefix 猜会拿错文件。
  const entryItemFs = firstScreen.find((f) => f.role === 'entry-module' && !f.missing)
  const cssItemFs = firstScreen.find(
    (f) => f.role === 'stylesheet' && /^index-.*\.css$/.test(f.name) && !f.missing,
  )
  const indexCss = cssItemFs ? { raw: cssItemFs.raw, gzip: cssItemFs.gzip } : null
  const entryJs = entryItemFs ? { raw: entryItemFs.raw, gzip: entryItemFs.gzip } : null

  // ── 总量 ──
  const totals = {
    files: assetFiles.length,
    raw: assetFiles.reduce((s, f) => s + f.raw, 0),
    gzip: assetFiles.reduce((s, f) => s + f.gzip, 0),
    jsRaw: assetFiles.filter((f) => f.name.endsWith('.js')).reduce((s, f) => s + f.raw, 0),
    jsGzip: assetFiles.filter((f) => f.name.endsWith('.js')).reduce((s, f) => s + f.gzip, 0),
    cssRaw: assetFiles.filter((f) => f.name.endsWith('.css')).reduce((s, f) => s + f.raw, 0),
    cssGzip: assetFiles.filter((f) => f.name.endsWith('.css')).reduce((s, f) => s + f.gzip, 0),
  }

  return {
    buildDir: absBuild,
    srcDir,
    generatedAt: new Date().toISOString(),
    firstScreen: {
      requests: firstScreen.filter((f) => !f.missing).length,
      items: firstScreen,
      jsRaw: sumFirst(jsFirst, 'raw'),
      jsGzip: sumFirst(jsFirst, 'gzip'),
      cssRaw: sumFirst(cssFirst, 'raw'),
      cssGzip: sumFirst(cssFirst, 'gzip'),
      raw: sumFirst(firstScreen, 'raw'),
      gzip: sumFirst(firstScreen, 'gzip'),
      staticDepsNotPreloaded,
      entryStaticDeps,
    },
    entryMarkers,
    eager: { js: eagerJs, css: eagerCss },
    entryJs: entryJs ? { raw: entryJs.raw, gzip: entryJs.gzip } : null,
    indexCss: indexCss ? { raw: indexCss.raw, gzip: indexCss.gzip } : null,
    pages,
    shared,
    totals,
    router: { eager: routerInfo.eager, lazyCount: routerInfo.lazy.length },
    byName,
  }
}

// ───────────────────────────── markdown 渲染 ─────────────────────────────

const fmt = (n) => (n == null ? '—' : n.toLocaleString('en-US'))
// Vite 用十进制 kB（1 kB = 1000 bytes），这里保持一致，方便和 vite build 输出对账。
const kb = (n) => (n == null ? '—' : (n / 1000).toFixed(2) + ' kB')

function renderFirstScreen(m) {
  const lines = []
  lines.push('## 一、首屏资源（index.html 直接引用，去重）')
  lines.push('')
  lines.push('| # | 角色 | 文件 | raw | gzip | 备注 |')
  lines.push('|---|------|------|-----:|-----:|------|')
  m.firstScreen.items.forEach((f, i) => {
    let note = ''
    if (f.role === 'entry-module') note = '应用入口（含 router payload）'
    else if (f.role === 'stylesheet' && f.name === 'widgets.css')
      note = 'vite-plugin-cesium 注入的 public 静态 CSS，render-blocking'
    else if (f.role === 'modulepreload') note = 'entry 静态依赖，已预加载'
    else if (f.role === 'stylesheet') note = '全局 CSS 产物'
    if (f.missing) note = '⚠ index.html 引用但构建目录内不存在'
    lines.push(
      `| ${i + 1} | ${f.role} | \`${f.rel || f.href}\` | ${fmt(f.raw)} | ${fmt(f.gzip)} | ${note} |`,
    )
  })
  const jsItems = m.firstScreen.items.filter((f) => f.name.endsWith('.js'))
  const cssItems = m.firstScreen.items.filter((f) => f.name.endsWith('.css'))
  lines.push(
    `| — | **首屏 JS 小计** | ${jsItems.length} 个 | **${fmt(m.firstScreen.jsRaw)}** | **${fmt(m.firstScreen.jsGzip)}** | ${kb(m.firstScreen.jsRaw)} / gzip ${kb(m.firstScreen.jsGzip)} |`,
  )
  lines.push(
    `| — | **首屏 CSS 小计** | ${cssItems.length} 个 | **${fmt(m.firstScreen.cssRaw)}** | **${fmt(m.firstScreen.cssGzip)}** | ${kb(m.firstScreen.cssRaw)} / gzip ${kb(m.firstScreen.cssGzip)} |`,
  )
  lines.push(
    `| — | **首屏合计** | **${m.firstScreen.requests} 个请求** | **${fmt(m.firstScreen.raw)}** | **${fmt(m.firstScreen.gzip)}** | raw ${kb(m.firstScreen.raw)} / gzip ${kb(m.firstScreen.gzip)} |`,
  )
  lines.push('')
  if (m.firstScreen.staticDepsNotPreloaded.length) {
    lines.push(
      `> ⚠ entry chunk 有静态依赖未被 modulepreload 预加载：${m.firstScreen.staticDepsNotPreloaded
        .map((d) => '`' + d + '`')
        .join(', ')} —— 首屏会多一次串行往返。`,
    )
    lines.push('')
  } else {
    lines.push(
      `> entry chunk 的静态依赖（${m.firstScreen.entryStaticDeps.length} 个：${m.firstScreen.entryStaticDeps
        .map((d) => '`' + d + '`')
        .join(', ')}）均已被 index.html 的 modulepreload 覆盖，无「发现依赖」串行往返。`,
    )
    lines.push('')
  }
  return lines.join('\n')
}

function renderEntryComposition(m) {
  const lines = []
  lines.push('## 二、首屏 chunk 构成')
  lines.push('')
  if (m.entryJs) {
    lines.push(
      `- **入口 chunk** \`index-*.js\`：raw ${fmt(m.entryJs.raw)} / gzip ${fmt(m.entryJs.gzip)}（${kb(m.entryJs.raw)}）`,
    )
  }
  if (m.indexCss) {
    lines.push(
      `- **全局样式 chunk** \`index-*.css\`：raw ${fmt(m.indexCss.raw)} / gzip ${fmt(m.indexCss.gzip)}（${kb(m.indexCss.raw)}）`,
    )
  }
  const vueChunk = m.shared.find((s) => s.prefix === 'vue' && s.ext === 'js')
  const iconsChunk = m.shared.find((s) => s.prefix === 'icons' && s.ext === 'js')
  if (vueChunk) lines.push(`- **vue/vue-router chunk**：raw ${fmt(vueChunk.raw)} / gzip ${fmt(vueChunk.gzip)}`)
  if (iconsChunk) lines.push(`- **lucide 图标 chunk**：raw ${fmt(iconsChunk.raw)} / gzip ${fmt(iconsChunk.gzip)}`)
  lines.push('')
  lines.push('### 2.1 主包（index chunk）源码归因 — 从 main.js 递归解析相对 import')
  lines.push('')
  lines.push('| 源码文件 | raw | 备注 |')
  lines.push('|----------|----:|------|')
  let sumJs = 0
  for (const f of m.eager.js.slice(0, 15)) {
    sumJs += f.raw
    const note = f.depth === 0 ? 'entry 本身' : `import 深度 ${f.depth}`
    lines.push(`| \`${f.rel}\` | ${fmt(f.raw)} | ${note} |`)
  }
  const allJsSum = m.eager.js.reduce((s, f) => s + f.raw, 0)
  lines.push(
    `| **闭包合计（${m.eager.js.length} 个文件）** | **${fmt(allJsSum)}** | 与 entry chunk raw ${
      m.entryJs ? fmt(m.entryJs.raw) : '—'
    } 对比：源码含注释/空行且未压缩，压缩后变小属正常 |`,
  )
  lines.push('')
  lines.push('### 2.2 全局 CSS 源码归因 — main.js 顶部 CSS import 闭包')
  lines.push('')
  lines.push('| 源码文件 | raw |')
  lines.push('|----------|----:|')
  let sumCss = 0
  for (const f of m.eager.css) {
    sumCss += f.raw
    lines.push(`| \`${f.rel}\` | ${fmt(f.raw)} |`)
  }
  lines.push(`| **闭包合计（${m.eager.css.length} 个文件）** | **${fmt(sumCss)}** |`)
  lines.push('')
  lines.push(
    `> 说明：index.css 产物 ${m.indexCss ? fmt(m.indexCss.raw) : '—'} 字节，除上面 ${
      m.eager.css.length
    } 个全局 CSS 外，还包含 App.vue / MainLayout.vue / WelcomePage.vue 等 eager 组件的 <style> 块。`,
  )
  lines.push('')
  if (m.entryMarkers.length) {
    lines.push(
      `### 2.3 entry chunk 内可见组件（\`__name\` 标记，证明 eager 打进了主包）`,
    )
    lines.push('')
    lines.push(
      m.entryMarkers.map((n) => '`' + n + '`').join('、') +
        '。',
    )
    lines.push('')
  }
  return lines.join('\n')
}

function renderPageTable(m, topN) {
  const lines = []
  lines.push(`## 三、各路由页面 chunk（按 JS raw 降序，前 ${topN}）`)
  lines.push('')
  lines.push('| 页面 | 路由 name | 源码 | JS raw | JS gzip | CSS raw | CSS gzip | 合计 gzip |')
  lines.push('|------|-----------|------|-------:|--------:|--------:|---------:|----------:|')
  for (const p of m.pages.slice(0, topN)) {
    const jsRaw = p.js?.raw || 0
    const jsGz = p.js?.gzip || 0
    const cssRaw = p.css?.raw || 0
    const cssGz = p.css?.gzip || 0
    lines.push(
      `| ${p.prefix} | ${p.routes.length ? p.routes.join(', ') : '—'} | \`${p.source || '—'}\` | ${fmt(jsRaw)} | ${fmt(
        jsGz,
      )} | ${fmt(cssRaw)} | ${fmt(cssGz)} | ${fmt(jsGz + cssGz)} |`,
    )
  }
  const rest = m.pages.slice(topN)
  if (rest.length) {
    const rGz = rest.reduce((s, p) => s + (p.js?.gzip || 0) + (p.css?.gzip || 0), 0)
    const rRaw = rest.reduce((s, p) => s + (p.js?.raw || 0) + (p.css?.raw || 0), 0)
    lines.push(
      `| …其余 ${rest.length} 个页面 | — | — | ${fmt(rRaw)} | — | — | — | ${fmt(rGz)} |`,
    )
  }
  const pageTotalGz = m.pages.reduce((s, p) => s + (p.js?.gzip || 0) + (p.css?.gzip || 0), 0)
  lines.push('')
  lines.push(
    `- 路由页面 chunk 共 **${m.pages.length}** 个（JS+CSS 合计 gzip **${fmt(pageTotalGz)}**）。` +
      `所有页面均为懒加载，只有路由命中才下载；首屏不包含任何页面 chunk。` +
      `（若 WelcomePage 仍为 eager import，它会被打进入口 chunk、不出现在这张表里。）`,
  )
  lines.push('')
  return lines.join('\n')
}

function renderSharedTable(m) {
  const lines = []
  lines.push('## 四、非页面共享 chunk（前 20，按 raw 降序）')
  lines.push('')
  lines.push('| chunk | 类型 | raw | gzip |')
  lines.push('|-------|------|----:|-----:|')
  for (const s of m.shared.slice(0, 20)) {
    lines.push(`| \`${s.name}\` | ${s.ext} | ${fmt(s.raw)} | ${fmt(s.gzip)} |`)
  }
  const lazyBig = m.shared.filter((s) => s.raw > 100 * 1024)
  if (lazyBig.length) {
    lines.push('')
    lines.push(
      `> 大体积共享 chunk（>100KB）：${lazyBig
        .map((s) => `\`${s.prefix}\` ${kb(s.raw)}`)
        .join('、')}。Cesium 已独立懒加载（仅 3D 地图页触发），不在首屏。`,
    )
  }
  lines.push('')
  return lines.join('\n')
}

function renderTotals(m) {
  const lines = []
  lines.push('## 五、总量')
  lines.push('')
  lines.push('| 口径 | 文件数 | raw | gzip |')
  lines.push('|------|-------:|----:|-----:|')
  lines.push(`| 全部 assets | ${m.totals.files} | ${fmt(m.totals.raw)} | ${fmt(m.totals.gzip)} |`)
  lines.push(`| JS 合计 | — | ${fmt(m.totals.jsRaw)} | ${fmt(m.totals.jsGzip)} |`)
  lines.push(`| CSS 合计 | — | ${fmt(m.totals.cssRaw)} | ${fmt(m.totals.cssGzip)} |`)
  lines.push('')
  return lines.join('\n')
}

function renderSingle(m, opts) {
  const lines = []
  lines.push('# 前端构建产物度量（单次快照）')
  lines.push('')
  lines.push(`- 构建目录：\`${path.relative(REPO_ROOT, m.buildDir).split(path.sep).join('/') || m.buildDir}\``)
  lines.push(`- 源码目录：\`${path.relative(REPO_ROOT, m.srcDir).split(path.sep).join('/')}\``)
  lines.push(`- 生成时间：${m.generatedAt}`)
  lines.push('- gzip 口径：`zlib.gzipSync(buf)` 现算（默认级别 6，与 vite build 的 gzip 列一致）')
  lines.push(
    '- 源码归因基于**当前工作区**源码：若构建后有未提交改动，归因数字会与产物轻微漂移（chunk 体积本身不受影响）',
  )
  lines.push('')
  lines.push(renderFirstScreen(m))
  lines.push(renderEntryComposition(m))
  lines.push(renderPageTable(m, opts.top))
  lines.push(renderSharedTable(m))
  lines.push(renderTotals(m))
  return lines.join('\n')
}

// ───────────────────────────── before/after 对比 ─────────────────────────────

function pageKeyMap(m) {
  const map = new Map()
  for (const p of m.pages) map.set(p.prefix, p)
  return map
}

function delta(before, after) {
  if (before == null || after == null) return { before, after, diff: null, pct: null }
  const diff = after - before
  return { before, after, diff, pct: before === 0 ? null : (diff / before) * 100 }
}

function renderDeltaCell(d, { gzip = false } = {}) {
  if (d.diff == null) return '—'
  const sign = d.diff > 0 ? '+' : ''
  const pct = d.pct == null ? '' : ` (${d.pct >= 0 ? '+' : ''}${d.pct.toFixed(1)}%)`
  return `${sign}${fmt(d.diff)}${pct}`
}

function renderCompare(mBefore, mAfter) {
  const lines = []
  lines.push('# 前端构建产物度量（before / after 对比）')
  lines.push('')
  lines.push(`- before：\`${path.relative(REPO_ROOT, mBefore.buildDir).split(path.sep).join('/')}\``)
  lines.push(`- after：\`${path.relative(REPO_ROOT, mAfter.buildDir).split(path.sep).join('/')}\``)
  lines.push(`- 生成时间：${mAfter.generatedAt}`)
  lines.push('- gzip 口径：`zlib.gzipSync(buf)` 现算；负数 = 变小 = 改进')
  lines.push('')

  // 1. 首屏
  lines.push('## 一、首屏对比')
  lines.push('')
  lines.push('| 指标 | before | after | 变化 |')
  lines.push('|------|-------:|------:|-----:|')
  const fsB = mBefore.firstScreen
  const fsA = mAfter.firstScreen
  const rows = [
    ['首屏请求数', fsB.requests, fsA.requests, false],
    ['首屏 JS raw', fsB.jsRaw, fsA.jsRaw],
    ['首屏 JS gzip', fsB.jsGzip, fsA.jsGzip],
    ['首屏 CSS raw', fsB.cssRaw, fsA.cssRaw],
    ['首屏 CSS gzip', fsB.cssGzip, fsA.cssGzip],
    ['首屏合计 raw', fsB.raw, fsA.raw],
    ['首屏合计 gzip', fsB.gzip, fsA.gzip],
  ]
  for (const [label, b, a] of rows) {
    const d = delta(b, a)
    lines.push(`| ${label} | ${fmt(b)} | ${fmt(a)} | ${renderDeltaCell(d)} |`)
  }
  lines.push('')
  // 首屏文件级差异
  const keyOf = (f) => f.name
  const bMap = new Map(fsB.items.map((f) => [keyOf(f), f]))
  const aMap = new Map(fsA.items.map((f) => [keyOf(f), f]))
  const allKeys = [...new Set([...bMap.keys(), ...aMap.keys()])]
  lines.push('### 1.1 首屏文件级差异')
  lines.push('')
  lines.push('| 文件 | before raw/gzip | after raw/gzip | gzip 变化 |')
  lines.push('|------|-----------------|----------------|----------:|')
  for (const k of allKeys) {
    const b = bMap.get(k)
    const a = aMap.get(k)
    const d = delta(b?.gzip, a?.gzip)
    if (d.diff === 0) continue
    lines.push(
      `| \`${k}\` | ${b ? `${fmt(b.raw)} / ${fmt(b.gzip)}` : '—'} | ${a ? `${fmt(a.raw)} / ${fmt(a.gzip)}` : '—'} | ${renderDeltaCell(d)} |`,
    )
  }
  lines.push('')

  // 2. 页面 chunk 对比
  const pb = pageKeyMap(mBefore)
  const pa = pageKeyMap(mAfter)
  const prefixes = [...new Set([...pb.keys(), ...pa.keys()])]
  const pageRows = prefixes.map((k) => {
    const b = pb.get(k)
    const a = pa.get(k)
    const bGz = (b?.js?.gzip || 0) + (b?.css?.gzip || 0)
    const aGz = (a?.js?.gzip || 0) + (a?.css?.gzip || 0)
    return { k, b, a, bGz, aGz, d: delta(bGz || null, aGz || null) }
  })
  const changed = pageRows.filter((r) => r.d.diff !== 0)
  lines.push('## 二、页面 chunk 变化（只列有变化的）')
  lines.push('')
  if (changed.length === 0) {
    lines.push('（无变化）')
    lines.push('')
  } else {
    lines.push('| 页面 | 源码 | before gzip | after gzip | 变化 |')
    lines.push('|------|------|------------:|-----------:|-----:|')
    for (const r of changed.sort((a, b) => b.d.diff - a.d.diff)) {
      lines.push(
        `| ${r.k} | \`${r.b?.source || r.a?.source || '—'}\` | ${fmt(r.bGz)} | ${fmt(r.aGz)} | ${renderDeltaCell(r.d)} |`,
      )
    }
    lines.push('')
  }
  // 3. 总量
  const tb = mBefore.totals
  const ta = mAfter.totals
  lines.push('## 三、总量对比')
  lines.push('')
  lines.push('| 口径 | before raw | after raw | raw 变化 | before gzip | after gzip | gzip 变化 |')
  lines.push('|------|-----------:|----------:|---------:|------------:|-----------:|----------:|')
  for (const [label, bR, aR, bG, aG] of [
    ['全部 assets', tb.raw, ta.raw, tb.gzip, ta.gzip],
    ['JS 合计', tb.jsRaw, ta.jsRaw, tb.jsGzip, ta.jsGzip],
    ['CSS 合计', tb.cssRaw, ta.cssRaw, tb.cssGzip, ta.cssGzip],
  ]) {
    lines.push(
      `| ${label} | ${fmt(bR)} | ${fmt(aR)} | ${renderDeltaCell(delta(bR, aR))} | ${fmt(bG)} | ${fmt(aG)} | ${renderDeltaCell(
        delta(bG, aG),
      )} |`,
    )
  }
  lines.push('')
  return lines.join('\n')
}

// ───────────────────────────── main ─────────────────────────────

function main() {
  const opts = parseArgs(process.argv)
  const srcDir = path.resolve(opts.srcDir)

  let md
  if (opts.baseline && opts.after) {
    const before = measureBuild(opts.baseline, srcDir, opts.gzip)
    const after = measureBuild(opts.after, srcDir, opts.gzip)
    md = renderCompare(before, after)
  } else {
    const m = measureBuild(opts.dir, srcDir, opts.gzip)
    md = renderSingle(m, opts)
  }

  console.log(md)
  if (opts.out) {
    const outAbs = path.resolve(REPO_ROOT, opts.out)
    fs.mkdirSync(path.dirname(outAbs), { recursive: true })
    fs.writeFileSync(outAbs, md + '\n', 'utf8')
    console.error(`[ok] 已写入 ${outAbs}`)
  }
}

main()
