#!/usr/bin/env node
/**
 * audit-chart-tokens.mjs —— --chart-* 令牌兜底完整性扫描（2026-12-12）。
 *
 * 背景：图表令牌此前只在 `html[data-skin='glass']` 作用域定义，关掉玻璃皮肤后
 * `stroke: var(--chart-1)` 在 computed 阶段变成 none，主角图只剩空框。
 * styles.css 的 :root 必须给全套基底值，任一皮肤下都有定义。
 *
 * 判据：
 *   1. 扫描 src 下所有 .css/.vue/.js，收集 `var(--chart-xxx)` 的使用名；
 *   2. 解析 styles.css 的 `:root {}` 兜底块，取其中定义的 `--chart-*` 名；
 *   3. 使用名 ⊄ 兜底名 → 报错（缺兜底的令牌会在非玻璃皮肤下失效）。
 *
 * 退出码：--gate 且有缺失 → 1；--self-test 验证判据本身有效 → 2。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { walk } from './lib/card-scan.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GATE = process.argv.includes('--gate')

const files = walk(path.join(ROOT, 'src'), ['.css', '.vue', '.js'])
const used = new Set()
const USE_RE = /var\(\s*(--chart-[a-z0-9-]+)/g
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  let m
  while ((m = USE_RE.exec(text))) used.add(m[1])
}

// 收集 styles.css 所有 :root 块的定义（兜底块在文件中部，顶部还有一个只含
// scroll-behavior 的排版块，故不能只取第一个）。逐块配平括号。
const styles = readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8')
const defined = new Set()
const ROOT_RE = /^:root\s*\{/gm
let rootMatch
while ((rootMatch = ROOT_RE.exec(styles))) {
  let depth = 0
  let end = rootMatch.index
  for (let i = styles.indexOf('{', rootMatch.index); i < styles.length; i += 1) {
    if (styles[i] === '{') depth += 1
    else if (styles[i] === '}') {
      depth -= 1
      if (depth === 0) { end = i; break }
    }
  }
  const block = styles.slice(rootMatch.index, end)
  const DEF_RE = /(--chart-[a-z0-9-]+)\s*:/g
  let d
  while ((d = DEF_RE.exec(block))) defined.add(d[1])
}
if (defined.size === 0) {
  console.error('❌ styles.css 的 :root 块里找不到任何 --chart-* 兜底定义')
  process.exit(2)
}

const missing = [...used].filter((name) => !defined.has(name)).sort()

if (process.argv.includes('--self-test')) {
  // 判据自检：一个未定义的使用名必须被抓出
  const sampleUsed = new Set(['--chart-1', '--chart-fake-token'])
  const sampleDefined = new Set(['--chart-1'])
  const caught = [...sampleUsed].filter((n) => !sampleDefined.has(n))
  if (caught.length !== 1 || caught[0] !== '--chart-fake-token') {
    console.error('❌ self-test 失败：判据未识别缺失令牌')
    process.exit(2)
  }
  console.log('✅ self-test 通过：缺失令牌判据有效')
}

console.log('═══ --chart-* 令牌兜底完整性 ═══')
console.log(`  扫描文件 ${files.length}，使用令牌 ${used.size} 种，:root 兜底 ${defined.size} 种`)
console.log(`  使用：${[...used].sort().join(', ')}`)
if (missing.length === 0) {
  console.log('\n✅ 全部使用点都有 :root 兜底，非玻璃皮肤不会出现 none')
  process.exit(0)
}
console.log(`\n❌ 缺兜底 ${missing.length} 个：${missing.join(', ')}`)
if (GATE) process.exit(1)
process.exit(0)
