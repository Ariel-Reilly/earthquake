#!/usr/bin/env node
/**
 * verify-token-integrity.mjs —— 设计令牌完整性校验（防「自引用 / 依赖环 / 未定义」）
 *
 * 为什么需要它：
 *   批量把 `#hex` 替换成 `var(--token)` 时，如果脚本没有排除「令牌定义行」，
 *   就会把 `--c-surface: #ffffff;` 改写成 `--c-surface: var(--c-surface);`。
 *   按 CSS 规范，自定义属性的自引用构成依赖环，该属性在 computed-value 阶段
 *   变成 guaranteed-invalid —— 于是浅色主题下 background 变透明、color 变继承，
 *   全站掉色，而构建与 lint 都不会报错。必须在 CI 里挡住。
 *
 * 校验项：
 *   1 自引用      --x: ... var(--x) ...          （直接依赖环）
 *   2 依赖环      A→B→…→A                        （间接依赖环）
 *   3 未定义引用  var(--y) 但全文没有 --y 定义   （除非该处提供了 fallback）
 *   4 注释污染    注释里出现 var(--…)            （多为替换脚本误伤）
 *   5 环境层未命中  ambient-glass.css 的 var() 必须命中 tokens.css ∪ 本文件自身定义
 *   6 环境层越界    ambient-glass.css 的 !important 只允许出现在 html[data-skin 前缀选择器内
 *   7 深色对比度    四组深色算例（HUD 正文 / 深色次级 / 阈值线 / 焦点环）必须达 4.5·4.5·3.0·3.0
 *
 * 用法：
 *   node scripts/verify-token-integrity.mjs [--mode=report|gate] [--json]
 * 模式：report（默认）只打印、exit 0；gate 同统计、有问题 exit 1。
 * 退出码：gate 模式下 0 通过 / 1 发现问题；report 模式恒 0（Phase 1 普查用）。
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const AS_JSON = process.argv.includes('--json')
const MODE = (process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'report') === 'gate' ? 'gate' : 'report'

function walk(dir, exts, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(full, exts, out)
    } else if (exts.some((x) => e.name.endsWith(x))) out.push(full)
  }
  return out
}

/* 令牌定义已收敛到 design-system/disasterguard/tokens.css（2026-11 双源合并）：
   它必须一起参与扫描，否则 tokens.css 里定义的 --c-* / --sp-* 等会被判成「未定义引用」。
   环境玻璃层（ambient-glass.css）自带皮肤作用域令牌，也必须加入清单：
   它消费 tokens.css 的通用令牌 + 自己定义的 --amb-* / --mat-* / --chart-*。 */
const AMBIENT = path.join(ROOT, 'src/styles/ambient-glass.css')
const TOKENS_FILE = path.join(ROOT, 'design-system/disasterguard/tokens.css')
const files = [
  TOKENS_FILE,
  path.join(ROOT, 'src/styles.css'),
  AMBIENT,
  ...walk(path.join(ROOT, 'src'), ['.vue']),
].filter((f) => {
  try {
    readFileSync(f)
    return true
  } catch {
    return false
  }
})

/* 汇总所有「定义」：--name 出现在声明位置（行首或分号/大括号之后） */
const defined = new Map() // name -> [ {file, line} ]
const definitions = [] // { name, value, file, line }

for (const file of files) {
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    // 去掉行内注释后再判断，避免注释里的 --x: 被当成定义
    const noComment = line.replace(/\/\*[\s\S]*?\*\//g, '')
    const re = /(^|[;{]\s*|\s)(--[a-z0-9-]+)\s*:\s*([^;]*)/gi
    let m
    while ((m = re.exec(noComment))) {
      const name = m[2]
      const value = m[3].trim()
      definitions.push({ name, value, file: path.relative(ROOT, file), line: i + 1 })
      if (!defined.has(name)) defined.set(name, [])
      defined.get(name).push({ file: path.relative(ROOT, file), line: i + 1 })
    }
  })
}

const problems = {
  selfRef: [],
  cycle: [],
  undefinedRef: [],
  commentPollution: [],
  ambientUndefinedRef: [],
  ambientImportantScope: [],
  contrastGate: [],
}

/* 1) 自引用 */
for (const d of definitions) {
  const re = new RegExp(`var\\(\\s*${d.name.replace(/[-]/g, '\\-')}\\s*[,)]`)
  if (re.test(d.value)) problems.selfRef.push(d)
}

/* 2) 依赖环（在「定义图」上做 DFS） */
const graph = new Map()
for (const d of definitions) {
  const refs = [...d.value.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1])
  if (!graph.has(d.name)) graph.set(d.name, new Set())
  for (const r of refs) graph.get(d.name).add(r)
}
const WHITE = 0, GREY = 1, BLACK = 2
const color = new Map()
const stack = []
function dfs(node) {
  color.set(node, GREY)
  stack.push(node)
  for (const next of graph.get(node) ?? []) {
    if (!graph.has(next)) continue
    const c = color.get(next) ?? WHITE
    if (c === GREY) {
      const at = stack.indexOf(next)
      const cyc = stack.slice(at).concat(next)
      problems.cycle.push({ chain: cyc.join(' → '), start: defined.get(next)?.[0] })
    } else if (c === WHITE) {
      dfs(next)
    }
  }
  stack.pop()
  color.set(node, BLACK)
}
for (const node of graph.keys()) if ((color.get(node) ?? WHITE) === WHITE) dfs(node)

/* 3) 未定义引用（无 fallback 才算问题）
   ⚠ 只对全局样式表 styles.css 判定：业务页里 `var(--risk)` 这类是
   「实例级自定义属性」，由模板 :style / style 在运行时注入（如
   `:style="{ '--risk': riskColor(...) }"`），不是缺失的令牌，不能报错。 */
const instanceVars = new Set()
for (const file of files) {
  if (file.endsWith('.css')) continue
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(/['"]?(--[a-zA-Z0-9-]+)['"]?\s*:/g)) instanceVars.add(m[1])
}
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/var\(\s*(--[a-z0-9-]+)\s*([,)])/g)) {
      const name = m[1]
      const hasFallback = m[2] === ','
      if (defined.has(name) || hasFallback || instanceVars.has(name)) continue
      // 只看全局样式表；Vue 文件里的未定义自定义属性交由浏览器按实例注入处理
      if (!file.endsWith('.css')) continue
      problems.undefinedRef.push({ name, file: path.relative(ROOT, file), line: i + 1 })
    }
  })
}

/* 4) 注释位置异常
   两种要区分开：
     · 合法：声明「之后」的行尾说明注释，如
         color: var(--c-warning-ink); /* = 原 #bda06a *\/
       —— 这是刻意保留的「原值对照」，便于回滚与评审，不算问题。
     · 可疑：注释出现在「值内部」，即冒号之后、分号之前，例如
         background: linear-gradient(135deg, var(--c-brand) /* 说明 *\/, var(--c-brand));
         border-bottom: 1px solid color-mix(...) /* 说明 *\/;
       这类写法虽然 CSS 合法，但把说明塞进了函数参数/值中间，
       可读性与可回滚性都差，统一要求挪到分号之后。 */
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    const comment = /\/\*.*?\*\//.exec(line)
    if (!comment) return
    const before = line.slice(0, comment.index)
    const colon = before.lastIndexOf(':')
    const semi = before.lastIndexOf(';')
    // 冒号在分号之后 → 说明该注释落在「某条声明的值内部」
    const insideValue = colon > semi && colon >= 0
    if (!insideValue) return
    // 纯注释行（如 /* 说明 var(--x) */）不算
    if (/^\s*\/\*/.test(line)) return
    problems.commentPollution.push({ file: path.relative(ROOT, file), line: i + 1, text: line.trim().slice(0, 110) })
  })
}

/* ── 环境玻璃层专用规则（只对 src/styles/ambient-glass.css 生效）──────
   该文件是本项目唯一「带 !important 的视觉层」，且自带皮肤作用域令牌，
   需要比全局规则更严的口径。两个新规则都先剥离注释再扫描：
   文件头注释里有说明性的 `!important` 字样（方案 A+ 的依据），
   若把注释放进来会被误判成真实声明。 */

/* 5) var() 必须命中「tokens.css 全集 ∪ 本文件自身定义」
   口径比规则 3 更严：不接受 styles.css 里的同名定义、不接受 Vue 实例级
   变量、也不接受 fallback 兜底 —— 本层是纯样式层，引用不到就是拼写错误
   或越界消费。剥离注释时用等量换行占位，保证报出的行号与源文件一致。 */
const stripCssComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
const hasAmbient = files.includes(AMBIENT)
const AMBIENT_REL = path.relative(ROOT, AMBIENT)
const TOKENS_REL = path.relative(ROOT, TOKENS_FILE)

if (hasAmbient) {
  const ambientText = stripCssComments(readFileSync(AMBIENT, 'utf8'))
  // 命中集合：tokens.css 的全部定义 + 本文件自身的定义（:root 与皮肤块）
  const ambientTokens = new Set()
  for (const d of definitions) {
    if (d.file === TOKENS_REL || d.file === AMBIENT_REL) ambientTokens.add(d.name)
  }
  ambientText.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) {
      if (ambientTokens.has(m[1])) continue
      problems.ambientUndefinedRef.push({ name: m[1], file: AMBIENT_REL, line: i + 1 })
    }
  })
}

/* 6) !important 只允许出现在以 html[data-skin 开头的选择器内
   只扫描本文件；其余样式表合法使用 !important，不得误报。
   逐个「选择器 { 声明块 }」解析，选择器列表里只要有一条不在皮肤作用域
   前缀内，就记一条问题（含文件、行号、越界选择器、越界声明）。 */
if (hasAmbient) {
  const ambientText = stripCssComments(readFileSync(AMBIENT, 'utf8'))
  const lineAt = (index) => ambientText.slice(0, index).split('\n').length
  for (const rule of ambientText.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = rule[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const outside = selectors.filter((s) => !s.startsWith('html[data-skin'))
    if (!outside.length) continue
    const bodyStart = rule.index + rule[1].length + 1
    let cursor = 0
    for (const rawDecl of rule[2].split(';')) {
      const decl = rawDecl.trim()
      const offset = rule[2].indexOf(rawDecl, cursor)
      cursor = offset + rawDecl.length
      if (!decl || !/!\s*important/i.test(decl)) continue
      problems.ambientImportantScope.push({
        file: AMBIENT_REL,
        line: lineAt(bodyStart + offset + rawDecl.indexOf(decl)),
        selector: outside.join(', '),
        declaration: decl,
      })
    }
  }
}

/* 7) 深色对比度闸门（裁定 1b）——四组算例，失败即阻断，不设警告级/豁免/放宽。
   口径：从令牌文件解析实际值（tokens.css 深色块 + ambient-glass.css 皮肤深色块），
   再做 alpha 合成后计算；解析失败也算失败，不得用硬编码常量兜底。
   基底取**最不利色斑** --amb-mist（深色 #123020，最亮深色斑）：避免只看 --amb-base 时，
   一旦把色斑调亮，深色面板 / 文字的实际对比度下降而闸门静默放行。
     · HUD 正文   --mat-hud-ink-2 合成于 M4 背景（每端先合成于 --amb-mist）→ ≥ 4.5
     · 深色次级   --color-muted-foreground 于 M2 深色玻璃（合成于 --amb-mist）→ ≥ 4.5
     · 阈值线     --chart-threshold 于深色面板            → ≥ 3.0
     · 焦点环     --mat-focus-ring 于深色面板             → ≥ 3.0
   计算：CSS 合成按 sRGB 通道 alpha 混合；对比度用 WCAG 2.x 相对亮度公式。 */

function splitScopes(text) {
  const base = new Map()
  const dark = new Map()
  const clean = stripCssComments(text)
  const scopeStack = []
  let buf = ''
  for (const ch of clean) {
    if (ch === '{') {
      scopeStack.push(buf.trim())
      buf = ''
    } else if (ch === '}') {
      const selector = scopeStack.pop()
      const body = buf.trim()
      buf = ''
      if (selector === undefined) continue
      // @media 内的降级值不参与基准计算（只认无条件的皮肤作用域值）
      if (scopeStack.some((s) => s.startsWith('@'))) continue
      const isDark = /data-theme\s*=\s*['"]?dark|\.theme-dark/.test(selector)
      const target = isDark ? dark : base
      for (const decl of body.split(';')) {
        const idx = decl.indexOf(':')
        if (idx < 0) continue
        const name = decl.slice(0, idx).trim()
        if (!name.startsWith('--')) continue
        target.set(name, decl.slice(idx + 1).trim())
      }
    } else {
      buf += ch
    }
  }
  return { base, dark }
}

const tokenScopes = splitScopes(readFileSync(TOKENS_FILE, 'utf8'))
const ambientScopes = splitScopes(readFileSync(AMBIENT, 'utf8'))
const baseVars = new Map([...tokenScopes.base, ...ambientScopes.base])
const darkVars = new Map([...tokenScopes.dark, ...ambientScopes.dark])

function resolveToken(name, depth = 0) {
  if (depth > 10) throw new Error(`令牌依赖过深或存在环：${name}`)
  const raw = darkVars.get(name) ?? baseVars.get(name)
  if (raw == null) throw new Error(`令牌未定义：${name}`)
  return raw.replace(/var\(\s*(--[a-z0-9-]+)\s*\)/gi, (_, ref) => resolveToken(ref, depth + 1))
}

function parseCssColor(input) {
  const value = String(input).trim().toLowerCase()
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  const hex = value.match(/^#([0-9a-f]{3,8})$/)
  if (hex) {
    let h = hex[1]
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('')
    if (h.length !== 6 && h.length !== 8) throw new Error(`无法解析颜色：${input}`)
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    }
  }
  const fn = value.match(/^rgba?\((.*)\)$/)
  if (!fn) throw new Error(`无法解析颜色：${input}`)
  const parts = fn[1].replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean)
  if (parts.length < 3) throw new Error(`无法解析颜色：${input}`)
  const toChannel = (p) => (p.endsWith('%') ? Math.round(parseFloat(p) * 2.55) : parseFloat(p))
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])
  return { r: toChannel(parts[0]), g: toChannel(parts[1]), b: toChannel(parts[2]), a: alpha }
}

/** 从 linear-gradient 值里取出所有色标（M4 取两端分别算，取最差一组） */
function colorsInValue(value) {
  const colors = []
  for (const m of value.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)/g)) {
    colors.push(parseCssColor(m[0]))
  }
  if (!colors.length) throw new Error(`未解析到颜色：${value.slice(0, 80)}`)
  return colors
}

const blend = (fg, bg) => ({
  r: fg.r * fg.a + bg.r * (1 - fg.a),
  g: fg.g * fg.a + bg.g * (1 - fg.a),
  b: fg.b * fg.a + bg.b * (1 - fg.a),
  a: 1,
})
const channelLuminance = (c) => {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const luminance = (c) => 0.2126 * channelLuminance(c.r) + 0.7152 * channelLuminance(c.g) + 0.0722 * channelLuminance(c.b)
const contrastRatio = (a, b) => {
  const l1 = luminance(a)
  const l2 = luminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const gateResults = []
const runGate = (group, fg, bg, required) => {
  const ratio = Number(contrastRatio(fg, bg).toFixed(2))
  const result = { group, ratio, required, pass: ratio >= required }
  gateResults.push(result)
  if (!result.pass) problems.contrastGate.push(result)
}

try {
  // 基底：最不利色斑（最亮深色斑 --amb-mist #123020），见本节注释
  const worstBackdrop = parseCssColor(resolveToken('--amb-mist'))
  // 深色面板 = M2 深色玻璃填充合成于最不利色斑
  const darkPanel = blend(parseCssColor(resolveToken('--mat-2-fill')), worstBackdrop)

  // 1) HUD 正文：--mat-hud-ink-2 合成于 M4 渐变两端（每端先合成于最不利色斑），取最差
  const hudInk = parseCssColor(resolveToken('--mat-hud-ink-2'))
  const m4Backgrounds = colorsInValue(resolveToken('--mat-4-fill')).map((stop) =>
    blend(stop, worstBackdrop),
  )
  const hudWorst = Math.min(...m4Backgrounds.map((bg) => contrastRatio(blend(hudInk, bg), bg)))
  const hudResult = {
    group: 'HUD 正文 --mat-hud-ink-2 / M4',
    ratio: Number(hudWorst.toFixed(2)),
    required: 4.5,
  }
  hudResult.pass = hudResult.ratio >= hudResult.required
  gateResults.push(hudResult)
  if (!hudResult.pass) problems.contrastGate.push(hudResult)

  // 2) 深色次级 / 3) 阈值线 / 4) 焦点环，均以 M2 深色面板为背景
  runGate('深色次级 --color-muted-foreground / M2', parseCssColor(resolveToken('--color-muted-foreground')), darkPanel, 4.5)
  runGate('阈值线 --chart-threshold / M2', parseCssColor(resolveToken('--chart-threshold')), darkPanel, 3)
  runGate('焦点环 --mat-focus-ring / M2', parseCssColor(resolveToken('--mat-focus-ring')), darkPanel, 3)
} catch (error) {
  problems.contrastGate.push({
    group: '规则 7 令牌解析失败（不得用硬编码兜底）',
    ratio: 0,
    required: 0,
    pass: false,
    reason: error instanceof Error ? error.message : String(error),
  })
}

/* 阻断项：只有这几类会让主题真正失效，必须为 0。
   「注释位置」是可读性建议，不计入阻断（见下方说明）。 */
const total =
  problems.selfRef.length +
  problems.cycle.length +
  problems.undefinedRef.length +
  problems.ambientUndefinedRef.length +
  problems.ambientImportantScope.length +
  problems.contrastGate.length

/* 环可能被重复记录，去重 */
const uniqCycle = [...new Map(problems.cycle.map((c) => [c.chain, c])).values()]

if (AS_JSON) {
  console.log(JSON.stringify({ total, blocking: total, defined: defined.size, problems: { ...problems, cycle: uniqCycle } }, null, 2))
} else {
  console.log('═══ 令牌完整性校验 ═══')
  console.log(`  扫描文件 ${files.length} 个，令牌定义 ${defined.size} 个`)
  console.log(`  自引用            ${problems.selfRef.length}`)
  console.log(`  依赖环            ${uniqCycle.length}`)
  console.log(`  未定义引用(无兜底) ${problems.undefinedRef.length}`)
  console.log(`  环境层未命中令牌  ${problems.ambientUndefinedRef.length}`)
  console.log(`  环境层越界!important ${problems.ambientImportantScope.length}`)
  console.log(`  深色对比度闸门    ${problems.contrastGate.length} 组失败 / 共 ${gateResults.length} 组`)
  for (const g of gateResults) {
    console.log(`    ${g.pass ? '✓' : '✗'} ${g.group}  ${g.ratio}:1 ≥ ${g.required}:1`)
  }
  for (const g of problems.contrastGate) {
    if (g.reason) console.log(`    ✗ ${g.group}：${g.reason}`)
  }
  console.log(`  注释位置提醒      ${problems.commentPollution.length}  （不计入阻断，仅建议）`)

  const show = (title, arr, fmt) => {
    if (!arr.length) return
    console.log(`\n── ${title} ──`)
    for (const x of arr.slice(0, 20)) console.log('  ' + fmt(x))
    if (arr.length > 20) console.log(`  … 其余 ${arr.length - 20} 条`)
  }
  show('自引用', problems.selfRef, (d) => `${d.file}:${d.line}  ${d.name}: ${d.value.slice(0, 60)}`)
  show('依赖环', uniqCycle, (c) => `${c.start?.file}:${c.start?.line}  ${c.chain}`)
  show('未定义引用', problems.undefinedRef, (u) => `${u.file}:${u.line}  var(${u.name})`)
  show('环境层未命中令牌', problems.ambientUndefinedRef, (u) => `${u.file}:${u.line}  var(${u.name})`)
  show(
    '环境层越界 !important',
    problems.ambientImportantScope,
    (i) => `${i.file}:${i.line}  ${i.selector}  { ${i.declaration} }`,
  )

  if (problems.commentPollution.length) {
    console.log(
      `\nℹ 注释位置提醒 ${problems.commentPollution.length} 处（不阻断）：说明注释写在声明「值内部」而非分号之后。\n` +
        '  CSS 合法、且已被 vite 正确编译（见 dist 产物），仅影响可读性与回滚对照，可后续统一挪位。',
    )
    for (const c of problems.commentPollution.slice(0, 5)) console.log(`    ${c.file}:${c.line}`)
    if (problems.commentPollution.length > 5) console.log(`    … 其余 ${problems.commentPollution.length - 5} 处`)
  }

  console.log(total === 0 ? '\n✅ 通过：令牌定义完整、无自引用、无依赖环、无未定义引用、深色对比度四组达标' : `\n❌ 发现 ${total} 处阻断问题`)
  console.log(`统计：阻断 ${total} 处；模式 ${MODE}（report 不阻断，gate 阻断）`)
}

process.exit(total === 0 ? 0 : MODE === 'gate' ? 1 : 0)
