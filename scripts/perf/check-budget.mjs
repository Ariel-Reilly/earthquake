#!/usr/bin/env node
/**
 * scripts/perf/check-budget.mjs — 前端性能预算门禁（可接 CI / npm run check:perf）
 *
 * 预算来源（第四轮收紧，2026-12，最终构建 `.tmp-build-final2` 实测 + 5% 余量）。
 * final2 实测 = 入口 93,123 B / 首屏 CSS 193,159 B（index.css 192,328 + welcome-shared.css 831）/
 * index.html 1,102 B / 首屏静态请求 6 个（运行时网络 8 个）/ 最大页面 chunk 74,182 B（OverviewPage）。
 *   · 入口 chunk raw            ≤ 97,800 B
 *   · 首屏全局 CSS raw          ≤ 202,000 B（index.html 里所有 stylesheet 之和，保持不变）
 *   · index.html raw            ≤ 2,000 B（首屏预取注释/链接增长后仍要精简）
 *   · 首屏请求数               ≤ 8（index.html 静态 6 个；运行时含路由 chunk 共 8 个网络请求；
 *                                  `/` 与 `/dashboard` 直链共用同一份 index.html）
 *   · 任一路由页面 chunk raw     ≤ 78,000 B（*Page 命名；Cesium/map 等共享 chunk 不计）
 *
 * 历史：第一轮（after）161,000 / 214,000 / 5 / 260,000；第三轮（P8）101,000 / 202,000 / 3 / 80,000；
 * 最终轮因首屏改为预取欢迎页 chunk + CSS（请求数 3→6），请求数预算按运行时口径放宽到 8。
 *
 * 用法：
 *   node scripts/perf/check-budget.mjs                       # 自动选最新产物目录
 *   node scripts/perf/check-budget.mjs --dir .tmp-build-final2
 *   node scripts/perf/check-budget.mjs --entry-max 97800 --css-max 202000 --html-max 2000 --requests-max 8 --page-max 78000
 *
 * 退出码：0 = 全部达标；1 = 有超预算项（打印 实际值 / 预算值 / 超出字节）。
 * 只读：不构建、不改产物。
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..')
const HASHED_ASSET_RE = /^(.+)-([A-Za-z0-9_-]{8})\.(js|css)$/

const BUDGET = {
  entryRawMax: 97_800,
  firstScreenCssRawMax: 202_000,
  firstScreenRequestsMax: 8,
  pageChunkRawMax: 78_000,
  indexHtmlRawMax: 2_000,
}

function parseArgs(argv) {
  const opts = { dir: null, ...BUDGET }
  const rest = argv.slice(2)
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--dir' || a === '-d') opts.dir = rest[++i]
    else if (a === '--entry-max') opts.entryRawMax = Number(rest[++i])
    else if (a === '--css-max') opts.firstScreenCssRawMax = Number(rest[++i])
    else if (a === '--requests-max') opts.firstScreenRequestsMax = Number(rest[++i])
    else if (a === '--page-max') opts.pageChunkRawMax = Number(rest[++i])
    else if (a === '--html-max') opts.indexHtmlRawMax = Number(rest[++i])
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    } else {
      console.warn(`[warn] 忽略未知参数：${a}`)
    }
  }
  return opts
}

/** 默认产物目录：在候选里挑最新的（构建后自动生效，避免误测旧 dist） */
function pickBuildDir(explicit) {
  if (explicit) {
    const abs = path.resolve(REPO_ROOT, explicit)
    if (!fs.existsSync(path.join(abs, 'index.html'))) {
      console.error(`[x] 指定目录不是构建产物（缺 index.html）：${abs}`)
      process.exit(2)
    }
    return { dir: abs, how: '--dir 显式指定' }
  }
  // 候选 = frontend/dist + 仓库根所有 .tmp-build-* 产物目录（自动发现，避免忘了把新产物名加进来）
  const tmpBuilds = fs
    .readdirSync(REPO_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\.tmp-build-/.test(e.name))
    .map((e) => path.join(REPO_ROOT, e.name))
  const candidates = [path.join(REPO_ROOT, 'frontend/dist'), ...tmpBuilds].filter((p) =>
    fs.existsSync(path.join(p, 'index.html')),
  )
  if (!candidates.length) {
    console.error('[x] 找不到构建产物：frontend/dist 与 .tmp-build-* 都不存在，请先构建。')
    process.exit(2)
  }
  candidates.sort(
    (a, b) =>
      fs.statSync(path.join(b, 'index.html')).mtimeMs - fs.statSync(path.join(a, 'index.html')).mtimeMs,
  )
  return { dir: candidates[0], how: '自动选择最新产物目录（frontend/dist + .tmp-build-*）' }
}

function gzipLen(buf) {
  return zlib.gzipSync(buf).length
}

function readIndexHtml(buildDir) {
  const html = fs.readFileSync(path.join(buildDir, 'index.html'), 'utf8')
  const scripts = []
  const modulepreloads = []
  const stylesheets = []
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const src = /\bsrc\s*=\s*"([^"]+)"/i.exec(m[1])
    if (!src) continue
    scripts.push({ href: src[1], module: /\btype\s*=\s*"module"/i.test(m[1]) })
  }
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1]
    const rel = (/\brel\s*=\s*"([^"]+)"/i.exec(attrs) || [])[1]
    const href = (/\bhref\s*=\s*"([^"]+)"/i.exec(attrs) || [])[1]
    if (!href || !rel) continue
    if (rel.split(/\s+/).includes('modulepreload')) modulepreloads.push(href)
    if (rel.split(/\s+/).includes('stylesheet')) stylesheets.push(href)
  }
  return { html, scripts, modulepreloads, stylesheets }
}

function resolveHref(buildDir, href) {
  const clean = href.split('?')[0].split('#')[0]
  return path.resolve(buildDir, '.' + (clean.startsWith('/') ? clean : '/' + clean))
}

function measure(buildDir, href) {
  const abs = resolveHref(buildDir, href)
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return { href, name: path.basename(href), missing: true, raw: 0, gzip: 0 }
  }
  const buf = fs.readFileSync(abs)
  return { href, name: path.basename(abs), missing: false, raw: buf.length, gzip: gzipLen(buf) }
}

function listAssets(buildDir) {
  const dir = path.join(buildDir, 'assets')
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!ent.isFile()) continue
    const abs = path.join(dir, ent.name)
    const st = fs.statSync(abs)
    const m = HASHED_ASSET_RE.exec(ent.name)
    out.push({
      name: ent.name,
      prefix: m ? m[1] : ent.name.replace(/\.(js|css)$/, ''),
      ext: path.extname(ent.name).slice(1),
      raw: st.size,
    })
  }
  return out
}

const fmt = (n) => (n == null ? '—' : n.toLocaleString('en-US'))

function main() {
  const opts = parseArgs(process.argv)
  const { dir: buildDir, how } = pickBuildDir(opts.dir)
  const rel = path.relative(REPO_ROOT, buildDir).split(path.sep).join('/') || buildDir
  const htmlInfo = readIndexHtml(buildDir)

  // ── 收集实测 ──
  const entryScript = htmlInfo.scripts.find((s) => s.module)
  const entry = entryScript ? measure(buildDir, entryScript.href) : { raw: 0, gzip: 0, name: '（缺失）' }
  const sheets = htmlInfo.stylesheets.map((h) => measure(buildDir, h))
  const cssRaw = sheets.reduce((s, f) => s + f.raw, 0)
  const cssGzip = sheets.reduce((s, f) => s + f.gzip, 0)
  const seen = new Set()
  for (const s of htmlInfo.scripts) seen.add(s.href)
  for (const h of htmlInfo.modulepreloads) seen.add(h)
  for (const h of htmlInfo.stylesheets) seen.add(h)
  const requestCount = seen.size

  // ── 页面 chunk（*Page 命名；共享 chunk 不计）──
  const assets = listAssets(buildDir)
  const pageChunks = assets
    .filter((a) => /Page$/.test(a.prefix) && a.ext === 'js')
    .sort((a, b) => b.raw - a.raw)
  const largestPage = pageChunks[0] || null

  // ── 路由闭包参考值（不计入门禁）──
  const findPair = (prefix) => {
    const js = assets.find((a) => a.prefix === prefix && a.ext === 'js')
    const css = assets.find((a) => a.prefix === prefix && a.ext === 'css')
    return { js: js?.raw || 0, css: css?.raw || 0, files: (js ? 1 : 0) + (css ? 1 : 0) }
  }
  const welcome = findPair('WelcomePage')
  const layout = findPair('MainLayout')
  const overview = findPair('OverviewPage')
  const slashRequests = requestCount + welcome.files
  const dashboardRequests = requestCount + layout.files + overview.files
  // index.html 自身大小：最终构建通过 vite 插件注入首屏预取，HTML 从 569 B 涨到 1,102 B，
  // 需要单独设上限防止注释/预取链继续膨胀。
  const indexHtmlRaw = fs.statSync(path.join(buildDir, 'index.html')).size

  const checks = [
    {
      name: '入口 chunk raw',
      actual: entry.raw,
      budget: opts.entryRawMax,
      detail: `${entry.name}（gzip ${fmt(entry.gzip)}）`,
    },
    {
      name: '首屏全局 CSS raw',
      actual: cssRaw,
      budget: opts.firstScreenCssRawMax,
      detail: `${sheets.length} 个 stylesheet（gzip ${fmt(cssGzip)}）`,
    },
    {
      name: 'index.html raw',
      actual: indexHtmlRaw,
      budget: opts.indexHtmlRawMax,
      detail: '首屏预取链接/注释的增长上限',
    },
    {
      name: '首屏请求数',
      actual: requestCount,
      budget: opts.firstScreenRequestsMax,
      detail: `index.html：${htmlInfo.scripts.length} script + ${htmlInfo.modulepreloads.length} modulepreload + ${htmlInfo.stylesheets.length} stylesheet（运行时含路由 chunk 共 +2）`,
    },
    {
      name: '最大路由页面 chunk raw',
      actual: largestPage?.raw || 0,
      budget: opts.pageChunkRawMax,
      detail: largestPage ? `${largestPage.name}（共 ${pageChunks.length} 个页面 chunk）` : '无页面 chunk',
    },
  ]
  for (const c of checks) {
    c.pass = c.actual <= c.budget
    c.over = c.actual - c.budget
  }

  // ── 附带提示（不计入门禁，仅预警回归）──
  const notices = []
  if (htmlInfo.html.includes('/cesium/Widgets/widgets.css')) {
    notices.push('index.html 里再次出现 `cesium/Widgets/widgets.css`（render-blocking，非 3D 页也下载）')
  }
  if (requestCount > 1 && htmlInfo.modulepreloads.length > 0) {
    notices.push(`modulepreload：${htmlInfo.modulepreloads.map((h) => path.basename(h)).join(', ')}`)
  }
  if (slashRequests > opts.firstScreenRequestsMax || dashboardRequests > opts.firstScreenRequestsMax) {
    notices.push(
      `路由闭包请求（参考）：'/' = ${slashRequests}，dashboard 直链 = ${dashboardRequests}；` +
        `该口径会把路由组件 chunk 也计入（HEAD 基线：'/' = 5、dashboard = 7），故只作参考、不作门禁`,
    )
  }

  // ── 输出 ──
  const lines = []
  lines.push('# 前端性能预算门禁（check:perf）')
  lines.push('')
  lines.push(`- 构建目录：\`${rel}\`（${how}）`)
  lines.push(`- 预算口径：最终构建（final2）实测 + 5% 余量（第四轮收紧）；页面 chunk 按 \`*Page\` 命名识别，Cesium/map 共享 chunk 不计。`)
  lines.push('')
  lines.push('| 检查项 | 实际 | 预算 | 结论 | 说明 |')
  lines.push('|--------|-----:|-----:|:----:|------|')
  for (const c of checks) {
    lines.push(
      `| ${c.name} | ${fmt(c.actual)} | ${fmt(c.budget)} | ${c.pass ? '✅ 通过' : '❌ 超预算'}${
        c.pass ? '' : `（+${fmt(c.over)}）`
      } | ${c.detail} |`,
    )
  }
  lines.push('')
  lines.push(`页面 chunk Top5：${pageChunks.slice(0, 5).map((a) => `\`${a.name}\` ${fmt(a.raw)}`).join('、') || '无'}`)
  lines.push('')
  if (notices.length) {
    lines.push('## 提示（不计入门禁）')
    lines.push('')
    for (const n of notices) lines.push(`- ${n}`)
    lines.push('')
  }

  const failed = checks.filter((c) => !c.pass)
  if (failed.length) {
    lines.push(`## 结果：FAIL（${failed.length} 项超预算）`)
    lines.push('')
    for (const c of failed) {
      const unit = c.name.includes('请求数') ? ' 个' : ' B'
      lines.push(`- **${c.name}**：实际 ${fmt(c.actual)}${unit}，预算 ${fmt(c.budget)}${unit}，超出 **${fmt(c.over)}${unit}**`)
    }
  } else {
    lines.push('## 结果：PASS（全部预算达标）')
  }
  lines.push('')

  const md = lines.join('\n')
  console.log(md)
  process.exit(failed.length ? 1 : 0)
}

main()
