#!/usr/bin/env node
/**
 * icon-size-audit.mjs —— 图标尺寸普查（Phase 2，只读，不改模板）
 *
 * 允许尺寸：16 / 20 / 24（AMBIENT-GLASS §10）。扫描 src/**.vue 模板中的数字尺寸：
 *   :size="N" / size="N" / :stroke-width? 不查。
 * 输出：文件 + 行号 + 旧尺寸 → 建议新尺寸（就近取 16/20/24）。
 *
 * 用法：node scripts/icon-size-audit.mjs [--stdout]
 * 退出码恒 0（只报告）。
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const ALLOWED = [16, 20, 24]

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(full, exts, out)
    } else if (exts.some((x) => e.name.endsWith(x))) out.push(full)
  }
  return out
}

const suggest = (n) => ALLOWED.reduce((best, cur) => (Math.abs(cur - n) < Math.abs(best - n) ? cur : best), ALLOWED[0])

const rows = []
for (const file of walk(path.join(ROOT, 'src'), ['.vue'])) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/')
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  const importsLucide = /from\s+['"]lucide-vue-next['"]/.test(text)
  const isIconsDir = /\/components\/icons\//.test(rel)
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/(:?size)\s*=\s*"(\d+)\s*(px)?"/g)) {
      const n = Number(m[2])
      if (ALLOWED.includes(n)) continue
      // Phase 2-C：行级 + 语义分桶（替换掉 file-level importsLucide 的整文件误判）
      const tagName = /<([A-Za-z][\w-]*)/.exec(line)?.[1] ?? ''
      const classes = (/\bclass\s*=\s*"([^"]*)"/.exec(line)?.[1] ?? '').toLowerCase()
      const isIconName = /^Icon[A-Z]|^[A-Z][\w]*Icon$/.test(tagName) || /(?:^|\s)icon-/.test(classes)
      const isIllustrationName = /(mascot|illustration|empty|logo|brand|shieldalert|error|404|403|500)/i.test(tagName)
      const isIllustrationClass = /(illustration|empty-|empty_|\.empty)/i.test(classes)
      const isIllustrationPage = /(WelcomePage|ForbiddenPage|ServerErrorPage|ErrorBoundary|RegisterPage)/.test(rel)
      let bucket
      if (isIconsDir) bucket = 'icon'
      else if (n >= 40 && (isIllustrationName || isIllustrationClass || isIllustrationPage)) bucket = 'illustration'
      else if (isIconName || (importsLucide && n < 40)) bucket = 'icon'
      else if (n >= 40) bucket = 'illustration'
      else if (/<svg/.test(line)) bucket = 'icon'
      else bucket = 'manual'
      // 旧口径（对照用）：整文件 importsLucide 即判图标桶
      const oldBucket = isIconsDir ? 'icon' : importsLucide ? 'icon' : 'manual'
      rows.push({ file: rel, line: i + 1, attr: m[1], old: n, next: suggest(n), text: line.trim().slice(0, 120), bucket, oldBucket })
    }
  })
}

const byOld = {}
for (const r of rows) byOld[r.old] = (byOld[r.old] ?? 0) + 1
const byBucket = { icon: 0, illustration: 0, manual: 0 }
const filesByBucket = { icon: new Set(), illustration: new Set(), manual: new Set() }
for (const r of rows) {
  byBucket[r.bucket] += 1
  filesByBucket[r.bucket].add(r.file)
}
// 被“整文件 importsLucide”旧口径误判为图标的插画（≥40px 主图形 / 吉祥物等）
const misclassified = rows.filter((r) => r.oldBucket === 'icon' && r.bucket === 'illustration')
// Phase 2-C 指标：同页图标尺寸种类 >2 的页面（只改这些页，不做全量归一）
const iconRowsByFile = new Map()
for (const r of rows.filter((x) => x.bucket === 'icon')) {
  if (!iconRowsByFile.has(r.file)) iconRowsByFile.set(r.file, [])
  iconRowsByFile.get(r.file).push(r)
}
const sizeKindsPages = [...iconRowsByFile.entries()]
  .map(([file, list]) => ({ file, rows: list.length, kinds: [...new Set(list.map((r) => r.old))].length }))
  .filter((x) => x.kinds > 2)
  .sort((a, b) => b.kinds - a.kinds || b.rows - a.rows)

if (process.argv.includes('--stdout')) {
  const out = []
  out.push('# 图标尺寸替换清单（Phase 2 · 只出清单，不改模板）', '')
  out.push('> 允许尺寸：**16 / 20 / 24**（AMBIENT-GLASS §10）。after 截图需批准后改模板再补；本清单只给 before 现状。', '')
  out.push('## 1. 汇总', '')
  out.push('| 旧尺寸 | 处数 | 建议尺寸 |')
  out.push('|---:|---:|---:|')
  for (const [old, n] of Object.entries(byOld).sort((a, b) => Number(b[0]) - Number(a[0]))) out.push(`| ${old}px | ${n} | ${suggest(Number(old))}px |`)
  out.push(`| **合计** | **${rows.length}** | — |`, '')
  out.push('## 1.1 来源分桶（Phase 2-C 行级 + 语义，不用尺寸区间）', '')
  out.push('| 桶 | 判定 | 处数 | 文件数 |')
  out.push('|---|---|---:|---:|')
  out.push(`| **图标桶** | \`components/icons/*\` / icon-* 命名 / 模板直写 \`<svg>\` 且用于图标位 / lucide 且 <40px | ${byBucket.icon} | ${filesByBucket.icon.size} |`)
  out.push(`| **插画桶** | 图片组件 / 空态 / 错误页 / 品牌吉祥物 / \`.empty-*\` / \`.illustration\` / **≥40px 主图形** | ${byBucket.illustration} | ${filesByBucket.illustration.size} |`)
  out.push(`| **人工清单** | 两桶都不匹配 | ${byBucket.manual} | ${filesByBucket.manual.size} |`)
  out.push('', '**执行节奏（批准后）：** 每批 ≤10 文件；每批跑 `check:sfc` + 一张截图；**只改「同页图标尺寸种类 >2」的页面**，不做 877 全量归一。插画桶不进本清单（Phase 4 另立标准）。', '')
  out.push('## 1.2 修正前被误判为图标的插画（完整清单）', '')
  out.push('| # | 文件:行号 | 尺寸 | 上下文 |')
  out.push('|---:|---|---:|---|')
  misclassified.forEach((r, i) => out.push(`| ${i + 1} | \`${r.file}:${r.line}\` | ${r.old}px | \`${r.text.replace(/\|/g, '\\|').slice(0, 90)}\` |`))
  out.push(`\n误判插画共 **${misclassified.length} 处**（旧口径整文件 importsLucide → 图标桶；修正后归插画桶，不进替换清单）。`, '')
  out.push('## 1.3 指标：「同页图标尺寸种类 >2」的页面（只改这些页）', '')
  out.push('| # | 页面 | 图标尺寸种类 | 处数 |')
  out.push('|---:|---|---:|---:|')
  sizeKindsPages.forEach((p, i) => out.push(`| ${i + 1} | \`${p.file}\` | ${p.kinds} | ${p.rows} |`))
  out.push(`\n共 **${sizeKindsPages.length} 页**；全量 877 处归一不作为目标。`, '')
  if (process.argv.includes('--audit-only')) {
    console.log(out.join('\n'))
    process.exit(0)
  }
  out.push('## 2. 替换清单（按文件分组：行号 + 旧尺寸 → 新尺寸）', '')
  out.push('> 每行列出该文件全部不合规尺寸位置；`14px×12` 表示 14px 共 12 处，后接行号。', '')
  const byFile = new Map()
  for (const r of rows) {
    if (!byFile.has(r.file)) byFile.set(r.file, [])
    byFile.get(r.file).push(r)
  }
  for (const [file, list] of [...byFile.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const groups = new Map()
    for (const r of list) {
      groups.set(r.old, groups.get(r.old) ?? [])
      groups.get(r.old).push(r.line)
    }
    const parts = [...groups.entries()]
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([old, lines]) => `${old}px→${suggest(Number(old))}px×${lines.length} @ ${lines.map((l) => 'L' + l).join(',')}`)
    out.push(`- \`${file}\`：${parts.join('；')}`)
  }
  console.log(out.join('\n'))
  process.exit(0)
}

console.log('═══ 图标尺寸普查（只读）═══')
console.log(`  非 16/20/24 尺寸：${rows.length} 处 / ${new Set(rows.map((r) => r.file)).size} 文件`)
console.log(`  来源分桶：图标 ${byBucket.icon} 处 / ${filesByBucket.icon.size} 文件；插画 ${byBucket.illustration} 处 / ${filesByBucket.illustration.size} 文件；人工 ${byBucket.manual} 处 / ${filesByBucket.manual.size} 文件`)
console.log(`  被误判为图标的插画：${misclassified.length} 处（修正后归插画桶）`)
console.log(`  同页图标尺寸种类 >2 的页面：${sizeKindsPages.length} 页（只改这些页）`)
for (const [old, n] of Object.entries(byOld).sort((a, b) => Number(b[0]) - Number(a[0]))) console.log(`  ${old}px → ${suggest(Number(old))}px   ${n} 处`)
console.log('\n完整清单：node scripts/icon-size-audit.mjs --stdout > reports/icon-size-audit.md')
