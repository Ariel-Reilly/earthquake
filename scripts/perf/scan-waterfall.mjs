#!/usr/bin/env node
/**
 * scripts/perf/scan-waterfall.mjs — DisasterGuard 页面「数据加载瀑布」静态扫描
 *
 * 目的：找出哪些页面在进入时串行等到多轮 API，从而拖慢首屏可用时间。
 * 结论只用于排优先级，不是运行时实测（真实数字要靠 Puppeteer/Performance 面板）。
 *
 * 用法：
 *   node scripts/perf/scan-waterfall.mjs                 # 默认：从纯净 HEAD 重新解包后扫描
 *   node scripts/perf/scan-waterfall.mjs --no-refresh    # 复用 .tmp-perf/head/（快，适合反复调参）
 *   node scripts/perf/scan-waterfall.mjs --out docs/audit/frontend/perf/waterfall-head.md
 *   node scripts/perf/scan-waterfall.mjs --explain OverviewPage   # 打印单页解析细节，便于人工核对
 *
 * 为什么必须用纯净 HEAD 副本：
 *   工作区可能正被其他队友修改，直接扫 frontend/src 会让「基线」被污染。
 *   脚本用 `git archive HEAD -o .tmp-perf/head.zip` + `Expand-Archive` 解出
 *   .tmp-perf/head/，所有扫描只读这个副本；提取失败时回退到 `tar -xf`，
 *   再失败则明确报错（不会静默扫描工作区）。
 *
 * 统计口径（写死，跨轮次可比）：
 *   · 页面范围：router/index.js 里被路由引用的 *Page.vue（eager 的 WelcomePage 也纳入；
 *     layouts/MainLayout.vue 是布局不是页面，排除）。
 *   · 入口 hook：onMounted / onActivated。参数可以是内联 async 箭头函数，也可以是
 *     `onMounted(loadData)` 这种函数引用——后者会解析到文件内 `function loadData` /
 *     `const loadData = async …` 的定义再分析。
 *   · 串行深度 chainDepth：hook 自身线性区的 await 次数 + 被 await 的本地加载函数内部的
 *     线性 await 次数（递归展开，最大 4 层）。Promise.all([...]) 整体只算 1 次等待。
 *     「线性区」= 排除嵌套回调（setInterval(() => {...})、.map(x => {...}) 等）后的代码，
 *     因为回调里的 await 不阻塞首屏。
 *   · API 调用数 apiCalls：展开后所有「数据加载型 await 调用」计数，Promise.all 组内
 *     每个子调用各算 1。判定依据：被 await 的调用是否来自本文件 import 的服务函数 /
 *     xxxApi.xxx() / 名称以 load|fetch|get|query|list|refresh|sync|… 开头（排除
 *     nextTick/waitForSkeleton/setTimeout 等工具函数与本地非数据函数）。
 *   · parallel：链路中是否出现 Promise.all / Promise.allSettled。
 *
 * 已知局限：纯静态正则分析，不做类型推断/控制流分析。若某页把加载逻辑藏在
 * composable 或 store action 里（本文件之外），只会体现为一次 await 调用。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..')
const HEAD_DIR = path.join(REPO_ROOT, '.tmp-perf/head')
const HEAD_ZIP = path.join(REPO_ROOT, '.tmp-perf/head.zip')

// ───────────────────────────── 参数 ─────────────────────────────

function parseArgs(argv) {
  const opts = { refresh: true, out: null, explain: null, top: 15, srcRel: 'frontend/src', srcRoot: null }
  const rest = argv.slice(2)
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--no-refresh') opts.refresh = false
    else if (a === '--refresh') opts.refresh = true
    else if (a === '--out' || a === '-o') opts.out = rest[++i]
    else if (a === '--explain') opts.explain = rest[++i]
    else if (a === '--top') opts.top = Number(rest[++i]) || 15
    else if (a === '--src') opts.srcRel = rest[++i]
    // --src-root：直接扫描指定源码目录（改后工作区对比用，跳过 git archive）
    else if (a === '--src-root') opts.srcRoot = rest[++i]
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    } else {
      console.warn(`[warn] 忽略未知参数：${a}`)
    }
  }
  return opts
}

// ───────────────────────────── 子进程（沙箱安全） ─────────────────────────────
// 本环境下 node 用默认 stdio:'pipe' 捕获子进程输出会 EPERM（沙箱禁止匿名/命名管道）。
// 所以这里只允许：stdio:'ignore'，或把 stdout 直接写到 node 打开的文件描述符。

function runQuiet(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'ignore', windowsHide: true })
  return r.status === 0
}

/** 通过「stdout 直接写文件 fd」获取命令输出（不经过管道） */
function captureViaFile(cmd, args, cwd) {
  const tmp = path.join(REPO_ROOT, '.tmp-perf', `.capture-${process.pid}.txt`)
  fs.mkdirSync(path.dirname(tmp), { recursive: true })
  let fd
  try {
    fd = fs.openSync(tmp, 'w')
    const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', fd, 'ignore'], windowsHide: true })
    fs.closeSync(fd)
    fd = undefined
    if (r.status !== 0) return null
    return fs.readFileSync(tmp, 'utf8').trim()
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd)
      } catch {
        /* ignore */
      }
    }
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* ignore */
    }
  }
}

// ───────────────────────────── 纯净 HEAD 提取 ─────────────────────────────

function prepareHeadCopy(refresh) {
  fs.mkdirSync(path.join(REPO_ROOT, '.tmp-perf'), { recursive: true })
  const marker = path.join(HEAD_DIR, 'frontend/src/main.js')

  if (!refresh && fs.existsSync(marker)) {
    return { extracted: false, reason: '--no-refresh 复用已有副本' }
  }

  // 1) git archive HEAD → zip（git 自己写文件，不经过管道）
  if (fs.existsSync(HEAD_ZIP)) {
    try {
      fs.unlinkSync(HEAD_ZIP)
    } catch {
      /* ignore */
    }
  }
  const archived = runQuiet('git', ['archive', 'HEAD', '-o', HEAD_ZIP], REPO_ROOT)
  if (!archived || !fs.existsSync(HEAD_ZIP)) {
    throw new Error(
      'git archive HEAD 失败。请确认当前目录是 git 仓库且 HEAD 可解析；' +
        '也可以先手动解包到 .tmp-perf/head/ 再用 --no-refresh 运行。',
    )
  }

  // 2) 清空旧副本
  fs.rmSync(HEAD_DIR, { recursive: true, force: true })
  fs.mkdirSync(HEAD_DIR, { recursive: true })

  // 3) 解包：优先 Expand-Archive（任务要求），失败回退 tar（Windows 10+ 自带 bsdtar 也能解 zip）
  const zipAbs = HEAD_ZIP
  const destAbs = HEAD_DIR
  const psCmd =
    `Expand-Archive -LiteralPath '${zipAbs.replace(/'/g, "''")}' ` +
    `-DestinationPath '${destAbs.replace(/'/g, "''")}' -Force`
  let ok = false
  let method = 'Expand-Archive'
  ok = runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], REPO_ROOT)
  if (!ok || !fs.existsSync(path.join(HEAD_DIR, 'frontend/src/main.js'))) {
    ok = runQuiet('tar', ['-xf', HEAD_ZIP, '-C', HEAD_DIR], REPO_ROOT)
    method = 'tar -xf'
  }
  if (!fs.existsSync(path.join(HEAD_DIR, 'frontend/src/main.js'))) {
    throw new Error(
      `解包失败（Expand-Archive 与 tar 都不可用）。zip 已就绪：${HEAD_ZIP}；` +
        `请手动解到 ${HEAD_DIR} 后加 --no-refresh。`,
    )
  }
  // 体积很大的 zip 留着也没用，删掉省磁盘
  try {
    fs.unlinkSync(HEAD_ZIP)
  } catch {
    /* ignore */
  }
  return { extracted: true, method }
}

// ───────────────────────────── 代码掩码 / 结构工具 ─────────────────────────────

/** 去掉注释、把字符串/模板字面量替换为空格（保留长度与换行），用于正则扫描 */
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

/** 只去注释，保留字符串（解析 import 用） */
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

function vueScriptOnly(source) {
  const parts = []
  for (const m of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) parts.push(m[1])
  return parts.join('\n')
}

/** 从 openIdx（指向开括号）找到匹配的闭括号下标；找不到返回 -1 */
function matchBracket(text, openIdx, open = '{', close = '}') {
  let depth = 0
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i]
    if (c === open) depth++
    else if (c === close) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** 把 text 中 [start,end] 区间替换为等长空格（保留换行） */
function blankRange(text, start, end) {
  let out = text.slice(0, start)
  for (let i = start; i < end; i++) out += text[i] === '\n' ? '\n' : ' '
  return out + text.slice(end)
}

// ───────────────────────────── 路由解析 ─────────────────────────────

function parseRouter(script) {
  const noComments = removeComments(script)
  const masked = maskCode(script)
  const info = { eager: [], lazy: [], componentFiles: new Map(), routeNames: new Map() }

  // import X from '../views/Y.vue'（eager：直接进首屏）
  for (const m of noComments.matchAll(/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*(["'])(\.[^"']+)\2/g)) {
    const ident = m[1]
    const file = normalizeViewPath(m[3])
    info.eager.push({ ident, file })
    info.componentFiles.set(ident, file)
  }
  // const X = () => import('../views/Y.vue')
  for (const m of noComments.matchAll(
    /const\s+([A-Za-z_$][\w$]*)\s*=\s*\(\)\s*=>\s*import\(\s*(["'])([^"']+)\2\s*\)/g,
  )) {
    const ident = m[1]
    const file = normalizeViewPath(m[3])
    info.lazy.push({ ident, file })
    info.componentFiles.set(ident, file)
  }
  // name + component 配对（窗口内不允许出现 '}'，避免跨对象）
  for (const m of noComments.matchAll(
    /\bname:\s*(["'])([^"']+)\1\s*,?\s*([^{}]{0,200}?)component:\s*([A-Za-z_$][\w$]*)/g,
  )) {
    const name = m[2]
    const ident = m[4]
    if (!info.routeNames.has(ident)) info.routeNames.set(ident, [])
    info.routeNames.get(ident).push(name)
  }
  for (const m of noComments.matchAll(
    /\bcomponent:\s*([A-Za-z_$][\w$]*)\s*,([^{}]{0,200}?)\bname:\s*(["'])([^"']+)\3/g,
  )) {
    const ident = m[1]
    const name = m[4]
    if (!info.routeNames.has(ident)) info.routeNames.set(ident, [])
    if (!info.routeNames.get(ident).includes(name)) info.routeNames.get(ident).push(name)
  }
  // masked 仅用于兜底判断（不参与配对），保持引用避免 lint 抱怨
  void masked
  return info
}

function normalizeViewPath(spec) {
  return path.posix
    .normalize(spec.replace(/^\.\//, '').replace(/^\.\.\//, ''))
    .replace(/^src\//, '')
}

// ───────────────────────────── 函数定义解析 ─────────────────────────────

/** 在掩码代码里定位函数定义的函数体区间 {start,end}（start 指向 '{'） */
function findFunctionBody(masked, name) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 1) async function NAME(...) {...}
  let re = new RegExp(`(?:async\\s+)?function\\s+${esc}\\s*\\(`, 'g')
  let m = re.exec(masked)
  if (m) {
    const parenOpen = masked.indexOf('(', m.index)
    const parenClose = matchBracket(masked, parenOpen, '(', ')')
    if (parenClose < 0) return null
    const braceOpen = masked.indexOf('{', parenClose)
    if (braceOpen < 0) return null
    const braceClose = matchBracket(masked, braceOpen, '{', '}')
    if (braceClose < 0) return null
    return { start: braceOpen + 1, end: braceClose, kind: 'function' }
  }
  // 2) const NAME = async (...) => { ... } / const NAME = (...) => { ... }
  re = new RegExp(
    `(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s+)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>`,
    'g',
  )
  m = re.exec(masked)
  if (m) return bodyAfterArrow(masked, m.index + m[0].length)
  // 3) const NAME = async function (...) {...}
  re = new RegExp(`(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s+)?function\\s*\\(`, 'g')
  m = re.exec(masked)
  if (m) {
    const parenOpen = masked.indexOf('(', m.index)
    const parenClose = matchBracket(masked, parenOpen, '(', ')')
    const braceOpen = masked.indexOf('{', parenClose)
    const braceClose = matchBracket(masked, braceOpen, '{', '}')
    if (braceOpen < 0 || braceClose < 0) return null
    return { start: braceOpen + 1, end: braceClose, kind: 'function-expression' }
  }
  // 4) NAME = async (...) => { ... } / NAME = (...) => { ... }（先定义后赋值）
  re = new RegExp(`${esc}\\s*=\\s*(?:async\\s+)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>`, 'g')
  m = re.exec(masked)
  if (m) return bodyAfterArrow(masked, m.index + m[0].length)
  // 5) 方法简写 async NAME(...) {...}（在对象里）
  re = new RegExp(`(?:async\\s+)?${esc}\\s*\\([^)]*\\)\\s*\\{`, 'g')
  m = re.exec(masked)
  if (m) {
    const braceOpen = masked.indexOf('{', m.index)
    const braceClose = matchBracket(masked, braceOpen, '{', '}')
    if (braceClose < 0) return null
    return { start: braceOpen + 1, end: braceClose, kind: 'method' }
  }
  return null
}

/** '=>' 之后的函数体：{...} 或表达式 */
function bodyAfterArrow(masked, idx) {
  let i = idx
  while (i < masked.length && /\s/.test(masked[i])) i++
  if (masked[i] === '{') {
    const close = matchBracket(masked, i, '{', '}')
    if (close < 0) return null
    return { start: i + 1, end: close, kind: 'arrow-block' }
  }
  // 表达式体：直到同层的 ';' 或换行
  let j = i
  let depth = 0
  while (j < masked.length) {
    const c = masked[j]
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) {
      if (depth === 0) break
      depth--
    } else if ((c === ';' || c === '\n') && depth === 0) break
    j++
  }
  return { start: i, end: j, kind: 'arrow-expression' }
}

/** 收集 body 内所有「嵌套函数体」的区间（这些不参与串行计数） */
function collectNestedFunctionRanges(masked, bodyStart, bodyEnd) {
  const ranges = []
  const body = masked.slice(bodyStart, bodyEnd)
  // 箭头函数
  const arrowRe = /=>\s*\{/g
  let m
  while ((m = arrowRe.exec(body))) {
    const braceOpen = bodyStart + m.index + m[0].length - 1
    const braceClose = matchBracket(masked, braceOpen, '{', '}')
    if (braceClose > 0 && braceClose <= bodyEnd) ranges.push([braceOpen, braceClose + 1])
  }
  // function 表达式 / 嵌套 function 声明
  const fnRe = /\bfunction\b[^(]*\(/g
  while ((m = fnRe.exec(body))) {
    const argOpen = bodyStart + m.index + m[0].length - 1
    const argClose = matchBracket(masked, argOpen, '(', ')')
    if (argClose < 0 || argClose > bodyEnd) continue
    const braceOpen = masked.indexOf('{', argClose)
    if (braceOpen < 0 || braceOpen > bodyEnd) continue
    const braceClose = matchBracket(masked, braceOpen, '{', '}')
    if (braceClose > 0 && braceClose <= bodyEnd) ranges.push([braceOpen, braceClose + 1])
  }
  // 合并重叠区间
  ranges.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([...r])
  }
  return merged
}

/** 收集 Promise.all/allSettled/race 的区间与组内子调用数 */
function collectPromiseAllGroups(masked, bodyStart, bodyEnd) {
  const groups = []
  const body = masked.slice(bodyStart, bodyEnd)
  const re = /Promise\s*\.\s*(all|allSettled|race)\s*\(\s*\[/g
  let m
  while ((m = re.exec(body))) {
    const arrOpen = bodyStart + m.index + m[0].length - 1 // '[' 的位置
    const arrClose = matchBracket(masked, arrOpen, '[', ']')
    if (arrClose < 0 || arrClose > bodyEnd) continue
    const inner = masked.slice(arrOpen + 1, arrClose)
    // 顶层逗号数 + 1 = 子调用数（忽略空项）
    let depth = 0
    let count = 0
    let hasItem = false
    for (const ch of inner) {
      if ('([{'.includes(ch)) depth++
      else if (')]}'.includes(ch)) depth--
      else if (ch === ',' && depth === 0) {
        if (hasItem) count++
        hasItem = false
        continue
      }
      if (!/\s/.test(ch)) hasItem = true
    }
    if (hasItem) count++
    const callOpen = masked.indexOf('(', arrClose) // Promise.all(...) 的闭括号
    const callClose = callOpen >= 0 ? matchBracket(masked, callOpen, '(', ')') : -1
    groups.push({
      start: bodyStart + m.index,
      end: callClose > 0 ? callClose + 1 : arrClose + 1,
      kind: m[1],
      items: count,
    })
  }
  return groups
}

// ───────────────────────────── 单页分析 ─────────────────────────────

const UTIL_DENYLIST = new Set([
  'nextTick',
  'waitForSkeleton',
  'sleep',
  'delay',
  'wait',
  'requestAnimationFrame',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'getBoundingClientRect',
  'getComputedStyle',
  'getElementById',
  'getContext',
  'getCurrentInstance',
  'getAuthToken',
  'getAuthRole',
  'getHomePathByRole',
  'getImageData',
  'querySelector',
  'querySelectorAll',
  'addEventListener',
  'removeEventListener',
  'scrollTo',
  'scrollIntoView',
  'dispatchEvent',
  'createElement',
  'appendChild',
])
const DATA_VERB_RE = /^(load|fetch|get|query|list|search|read|refresh|sync|reload|resolve|save|submit|draw|render|init|initialize|bootstrap|preload|update|create|delete|remove|export|download|upload|apply|close|dismiss|toggle|set|open)/

/**
 * 分析一个 view 文件。
 * @returns 页面级聚合结果
 */
function analyzeView(fileAbs, relFile, routeNames) {
  const raw = fs.readFileSync(fileAbs, 'utf8')
  const scriptSrc = vueScriptOnly(raw)
  const masked = maskCode(scriptSrc)
  const noComments = removeComments(scriptSrc)

  // 本文件 import 进来的服务函数名（用于判定「数据加载型调用」）
  const importedNames = new Set()
  for (const m of noComments.matchAll(/\bimport\s*\{([^}]+)\}\s*from\s*(["'])([^"']+)\2/g)) {
    for (const piece of m[1].split(',')) {
      const name = piece.trim().split(/\s+as\s+/).pop().trim()
      if (name) importedNames.add(name)
    }
  }
  // import xxxApi from ...
  const importedObjects = new Set()
  for (const m of noComments.matchAll(/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*(["'])([^"']+)\2/g)) {
    importedObjects.add(m[1])
    importedNames.add(m[1])
  }

  // 收集 onMounted / onActivated 入口
  const hooks = []
  for (const m of masked.matchAll(/\bon(Mounted|Activated)\s*\(/g)) {
    const parenOpen = m.index + m[0].length - 1
    const parenClose = matchBracket(masked, parenOpen, '(', ')')
    if (parenClose < 0) continue
    const rawArg = masked.slice(parenOpen + 1, parenClose)
    const lead = rawArg.length - rawArg.trimStart().length
    const arg = rawArg.trim()
    const argStartAbs = parenOpen + 1 + lead
    const body = resolveHookBody(masked, arg, argStartAbs)
    hooks.push({
      kind: `on${m[1]}`,
      arg: arg.slice(0, 80),
      body,
      argIsRef: /^[A-Za-z_$][\w$]*$/.test(arg),
    })
  }

  // 递归展开（stack = 已展开的本地函数名，防环）
  // 数据加载型调用的判定要保守：只看「本文件 import 进来的服务/API」和「明确 XxxApi/XxxService/fetch」，
  // 不能按 get*/set* 动词泛匹配——地图对象上的 getCenter()/getSize() 会被误判成接口调用。
  const STRONG_DATA_VERB_RE = /^(load|fetch|query|refresh|reload|sync|request|search|list)[A-Z_]?/
  const looksLikeDataCall = (calleePath) => {
    const base = calleePath.split('.')[0]
    const method = calleePath.split('.').pop()
    if (UTIL_DENYLIST.has(base) || UTIL_DENYLIST.has(method)) return false
    // 直连 HTTP
    if (base === 'fetch' || base === 'axios' || base === '$fetch') return true
    // xxxApi / xxxService / xxxStore 上的调用（无论方法名）
    if (/(api|service)$/i.test(base)) return true
    // import 进来的服务函数 / 对象
    if (importedNames.has(base) || importedObjects.has(base)) {
      // 对象上的数据方法：只认强动词，避免 api.getFoo 以外的东西被算进来（这里对象本身是服务，放宽）
      if (/(api|service)$/i.test(base)) return true
      if (/(store)$/i.test(base)) return STRONG_DATA_VERB_RE.test(method) || method === 'refresh'
      // 具名函数导入：只看强动词（getAllWeatherProductsLatest 这类是服务函数，允许 get 开头）
      return STRONG_DATA_VERB_RE.test(method) || /^get[A-Z]/.test(method)
    }
    return false
  }

  const KEYWORD_CALLS = new Set([
    'if',
    'for',
    'while',
    'switch',
    'catch',
    'function',
    'return',
    'typeof',
    'new',
    'await',
    'else',
    'do',
    'delete',
    'void',
    'in',
    'of',
    'with',
    'yield',
    'throw',
    'case',
    'default',
    'try',
    'finally',
    'class',
    'super',
    'this',
    'constructor',
  ])

  const expand = (bodyStart, bodyEnd, stack) => {
    const out = { chain: 0, apiCalls: 0, usedParallel: false, serialHooks: 0, detachedChain: 0 }
    if (bodyStart == null || bodyEnd <= bodyStart) return out

    // 1) 挖掉嵌套函数体（回调里的 await 不阻塞首屏）与 Promise.all 组（整体只算 1 次等待）
    let region = masked
    for (const [s, e] of collectNestedFunctionRanges(masked, bodyStart, bodyEnd)) {
      region = blankRange(region, s, e)
    }
    const groups = collectPromiseAllGroups(masked, bodyStart, bodyEnd)
    for (const g of groups) {
      out.usedParallel = true
      region = blankRange(region, g.start, g.end)
      out.apiCalls += g.items
      // 等待次数由线性区里残留的 `await Promise.all(...)` 关键字计入，这里不重复加
    }

    // 2) 线性区的串行 await
    const linear = region.slice(bodyStart, bodyEnd)
    const awaitCalls = []
    for (const am of linear.matchAll(
      /await\s+([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\(/g,
    )) {
      awaitCalls.push(am[1].replace(/\s+/g, ''))
    }
    const awaitCount = (linear.match(/\bawait\b/g) || []).length
    out.chain += awaitCount
    out.serialHooks += awaitCount

    for (const calleePath of awaitCalls) {
      const base = calleePath.split('.')[0]
      if (UTIL_DENYLIST.has(base)) continue
      const def = findFunctionBody(masked, base)
      if (def) {
        if (!stack.includes(base) && stack.length < 4) {
          const sub = expand(def.start, def.end, [...stack, base])
          out.chain += sub.chain
          out.apiCalls += sub.apiCalls
          out.usedParallel = out.usedParallel || sub.usedParallel
          out.detachedChain = Math.max(out.detachedChain, sub.detachedChain)
        }
        continue
      }
      if (looksLikeDataCall(calleePath)) out.apiCalls += 1
    }

    // 3) 非 await 启动的数据加载（fire-and-forget）：不拉长串行链，但会增加并发请求数，
    //    且页面通常仍在等它的结果渲染，所以单独记一条「非阻塞启动链」。
    const callRe = /([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\(/g
    let cm
    while ((cm = callRe.exec(linear))) {
      const calleePath = cm[1].replace(/\s+/g, '')
      const base = calleePath.split('.')[0]
      if (KEYWORD_CALLS.has(base) || UTIL_DENYLIST.has(base)) continue
      const idx = cm.index
      const before = linear.slice(Math.max(0, idx - 12), idx)
      if (/\.\s*$/.test(before)) continue // 成员链的一部分，不是调用起点
      if (/await\s*$/.test(before)) continue // 串行区已计数
      if (/function\s+$/.test(before)) continue // 函数声明
      const def = findFunctionBody(masked, base)
      if (def) {
        if (!stack.includes(base) && stack.length < 4) {
          const sub = expand(def.start, def.end, [...stack, base])
          out.apiCalls += sub.apiCalls
          out.detachedChain = Math.max(out.detachedChain, sub.chain, sub.detachedChain)
          out.usedParallel = out.usedParallel || sub.usedParallel
        }
        continue
      }
      if (looksLikeDataCall(calleePath)) {
        out.apiCalls += 1
        out.detachedChain = Math.max(out.detachedChain, 1)
      }
    }
    return out
  }

  let totalChain = 0
  let totalApi = 0
  let anyParallel = false
  let detachedMax = 0
  const hookDetails = []
  for (const h of hooks) {
    if (!h.body) continue
    const r = expand(h.body.start, h.body.end, [])
    totalChain += r.chain
    totalApi += r.apiCalls
    anyParallel = anyParallel || r.usedParallel
    detachedMax = Math.max(detachedMax, r.detachedChain)
    hookDetails.push({
      kind: h.kind,
      arg: h.arg,
      argIsRef: h.argIsRef,
      awaitCount: r.serialHooks,
      chain: r.chain,
      detachedChain: r.detachedChain,
      apiCalls: r.apiCalls,
      parallel: r.usedParallel,
    })
  }

  return {
    file: relFile,
    component: path.basename(relFile, '.vue'),
    routeNames,
    hooks: hookDetails,
    chainDepth: totalChain,
    detachedChain: detachedMax,
    // 有效深度：串行链与非阻塞启动链取较大者（fire-and-forget 的加载同样拖慢数据可用时间）
    effectiveDepth: Math.max(totalChain, detachedMax),
    apiCalls: totalApi,
    parallel: anyParallel,
    hasHook: hooks.length > 0,
  }
}

/** 解析 hook 参数对应的函数体��间（绝对下标） */
function resolveHookBody(masked, argClean, argStart) {
  if (!argClean) return null
  // 形如 loadData / loadAll（函数引用）
  if (/^[A-Za-z_$][\w$]*$/.test(argClean)) {
    return findFunctionBody(masked, argClean)
  }
  // 内联：async () => {...} / () => {...} / async function () {...}
  const arrowIdx = argClean.indexOf('=>')
  if (arrowIdx >= 0) {
    const absArrow = argStart + arrowIdx + 2
    // 注意 arg 里可能有嵌套括号，这里直接在整段代码里从 absArrow 往后找函数体
    const def = bodyAfterArrow(masked, absArrow)
    return def
  }
  const fnIdx = argClean.indexOf('function')
  if (fnIdx >= 0) {
    const absFn = argStart + fnIdx
    const argOpen = masked.indexOf('(', absFn)
    const argClose = matchBracket(masked, argOpen, '(', ')')
    if (argClose < 0) return null
    const braceOpen = masked.indexOf('{', argClose)
    const braceClose = matchBracket(masked, braceOpen, '{', '}')
    if (braceOpen < 0 || braceClose < 0) return null
    return { start: braceOpen + 1, end: braceClose, kind: 'inline-function' }
  }
  return null
}

// ───────────────────────────── 主流程 ─────────────────────────────

function main() {
  const opts = parseArgs(process.argv)
  let srcDir
  let extract
  if (opts.srcRoot) {
    // 改后对比：直接扫描工作区源码（不碰 git archive，不用纯净副本）
    srcDir = path.resolve(REPO_ROOT, opts.srcRoot)
    extract = { extracted: false, reason: `--src-root ${opts.srcRoot}（改后工作区源码，非 HEAD 副本）` }
  } else {
    extract = prepareHeadCopy(opts.refresh)
    srcDir = path.join(HEAD_DIR, opts.srcRel)
    if (!fs.existsSync(srcDir)) throw new Error(`纯净 HEAD 副本里找不到 ${opts.srcRel}`)
  }
  if (!fs.existsSync(srcDir)) throw new Error(`源码目录不存在：${srcDir}`)

  // HEAD 版本号（尽力而为，用于报告里标注基线）
  const rev = captureViaFile('git', ['rev-parse', '--short', 'HEAD'], REPO_ROOT)
  const revSubject = captureViaFile('git', ['log', '-1', '--pretty=%h %s'], REPO_ROOT)

  const routerSrc = fs.readFileSync(path.join(srcDir, 'router/index.js'), 'utf8')
  const routerInfo = parseRouter(routerSrc)

  // 页面范围：路由引用的组件；排除 layouts/
  const pages = []
  for (const [ident, file] of routerInfo.componentFiles) {
    if (file.startsWith('layouts/')) continue
    const abs = path.join(srcDir, file)
    if (!fs.existsSync(abs)) {
      console.warn(`[warn] 路由组件文件不存在：${file}（ident=${ident}）`)
      continue
    }
    const routeNames = routerInfo.routeNames.get(ident) || []
    pages.push(analyzeView(abs, file, routeNames))
  }

  const sorted = [...pages].sort(
    (a, b) =>
      b.effectiveDepth - a.effectiveDepth ||
      b.chainDepth - a.chainDepth ||
      b.apiCalls - a.apiCalls,
  )

  // --explain：打印单页细节
  if (opts.explain) {
    const target = sorted.find(
      (p) => p.component.toLowerCase() === String(opts.explain).toLowerCase(),
    )
    if (!target) {
      console.error(`[x] 找不到页面：${opts.explain}；可选：${sorted.map((p) => p.component).join(', ')}`)
      process.exit(1)
    }
    console.log(JSON.stringify(target, null, 2))
    return
  }

  const md = renderMarkdown({
    rev,
    revSubject,
    extract,
    pages: sorted,
    top: opts.top,
    routerInfo,
    srcRel: opts.srcRel,
  })
  console.log(md)
  if (opts.out) {
    const outAbs = path.resolve(REPO_ROOT, opts.out)
    fs.mkdirSync(path.dirname(outAbs), { recursive: true })
    fs.writeFileSync(outAbs, md + '\n', 'utf8')
    console.error(`[ok] 已写入 ${outAbs}`)
  }
}

// ───────────────────────────── 报告 ─────────────────────────────

function renderMarkdown({ rev, revSubject, extract, pages, top, routerInfo, srcRel }) {
  const lines = []
  const stat = (arr, f) => arr.reduce((s, x) => s + f(x), 0)
  const avg = (arr, f) => (arr.length ? stat(arr, f) / arr.length : 0)
  const isAfter = String(extract.reason || '').includes('--src-root')

  lines.push(`# 页面数据加载瀑布静态扫描（${isAfter ? '改后工作区' : '纯净 HEAD 基线'}）`)
  lines.push('')
  lines.push(
    isAfter
      ? `- 源码：\`--src-root ${extract.reason.split('（')[0].replace('--src-root ', '')}\` 直接扫描工作区源码`
      : `- 源码：\`git archive HEAD\` → \`.tmp-perf/head/\`（${extract.extracted ? '本次重新解包' : extract.reason}）`,
  )
  lines.push(`- HEAD：${revSubject || rev || '（未能读取，可能非 git 仓库）'}`)
  lines.push(`- 扫描范围：\`${srcRel}/\` 中 router 引用的 *Page.vue，共 ${pages.length} 个页面`)
  lines.push(
    `- 口径：串行深度 = onMounted/onActivated 线性区 await 数 + 被 await 的本地加载函数内部 await 数（递归 ≤4 层）；Promise.all 整体算 1 次。` +
      `非阻塞启动链 = 不 await 的 fire-and-forget 加载函数内部串行深度。API 调用数 = 数据加载型调用（串行 + Promise.all 组内 + fire-and-forget）。静态分析，非运行时实测。`,
  )
  lines.push('')

  const topN = pages.slice(0, top)
  lines.push(`## Top ${Math.min(top, pages.length)} — 有效深度最大（最该先修）`)
  lines.push('')
  lines.push(
    '> 有效深度 = max(串行深度, 非阻塞启动链)。非阻塞启动链指 `onMounted(() => { loadData() })` 这类',
  )
  lines.push(
    '> 不 await 的 fire-and-forget 加载：它不拉长 await 链，但页面照样在等数据渲染，不能当成「0 等待」漏掉。',
  )
  lines.push('')
  lines.push(
    '| # | 页面 | 路由 name | 源码 | 有效深度 | 串行深度 | 非阻塞启动链 | API 调用数 | Promise.all |',
  )
  lines.push(
    '|---|------|-----------|------|---------:|---------:|-------------:|-----------:|:-----------:|',
  )
  topN.forEach((p, i) => {
    lines.push(
      `| ${i + 1} | ${p.component} | ${p.routeNames.length ? p.routeNames.join(', ') : '—'} | \`${p.file}\` | ${p.effectiveDepth} | ${p.chainDepth} | ${p.detachedChain} | ${p.apiCalls} | ${p.parallel ? '✅' : '—'} |`,
    )
  })
  lines.push('')

  // 全量附录
  lines.push(`## 附录 — 全部 ${pages.length} 个页面`)
  lines.push('')
  lines.push(
    '| 页面 | 路由 name | 有效深度 | 串行深度 | 非阻塞启动链 | API 调用数 | Promise.all |',
  )
  lines.push('|------|-----------|---------:|---------:|-------------:|-----------:|:-----------:|')
  for (const p of pages) {
    lines.push(
      `| ${p.component} | ${p.routeNames.length ? p.routeNames.join(', ') : '—'} | ${p.effectiveDepth} | ${p.chainDepth} | ${p.detachedChain} | ${p.apiCalls} | ${p.parallel ? '✅' : '—'} |`,
    )
  }
  lines.push('')

  const deep = pages.filter((p) => p.effectiveDepth >= 5)
  const serialDeep = pages.filter((p) => p.chainDepth >= 5)
  lines.push('## 统计与结论')
  lines.push('')
  lines.push(
    `- 平均有效深度 **${avg(pages, (p) => p.effectiveDepth).toFixed(2)}**，中位数 ${median(pages.map((p) => p.effectiveDepth))}；最大 **${pages[0]?.effectiveDepth ?? 0}**（${pages[0]?.component ?? '—'}）。`,
  )
  lines.push(
    `- 平均串行深度 **${avg(pages, (p) => p.chainDepth).toFixed(2)}**，中位数 ${median(pages.map((p) => p.chainDepth))}；最大 **${Math.max(0, ...pages.map((p) => p.chainDepth))}**。`,
  )
  lines.push(
    `- 有效深度 ≥ 5 的页面 **${deep.length}** 个：${deep.map((p) => `${p.component}(${p.effectiveDepth})`).join('、') || '无'}。`,
  )
  lines.push(
    `- 串行深度 ≥ 5 的页面 **${serialDeep.length}** 个：${serialDeep.map((p) => `${p.component}(${p.chainDepth})`).join('、') || '无'}。`,
  )
  lines.push(
    `- 已用 Promise.all 并行的页面 **${pages.filter((p) => p.parallel).length}** 个：${
      pages.filter((p) => p.parallel).map((p) => p.component).join('、') || '无'
    }。`,
  )
  const rtt = 120
  lines.push(
    `- 串行等待轮次合计 **${stat(pages, (p) => p.chainDepth)}** 次；按 RTT≈${rtt}ms 粗估，Top ${Math.min(
      top,
      pages.length,
    )} 页面平均首屏数据等待约 **${Math.round((avg(topN, (p) => p.effectiveDepth) * rtt) / 50) * 50}ms**（数量级参考，不含接口自身耗时）。`,
  )
  lines.push('')
  lines.push(
    '> 判读提醒：本表是静态结构分析，不代表实测耗时——接口耗时、缓存(SWR/骨架屏)、后端聚合都会改变真实体验。',
  )
  lines.push(
    '> 修复优先级：先处理有效深度高且调用数多的页面（把独立请求并入 Promise.all，或让后端提供首屏聚合接口）。',
  )
  lines.push('')
  void routerInfo
  return lines.join('\n')
}

function median(arr) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : ((s[mid - 1] + s[mid]) / 2).toFixed(1)
}

main()
