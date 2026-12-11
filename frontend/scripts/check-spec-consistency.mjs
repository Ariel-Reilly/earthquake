#!/usr/bin/env node
/**
 * check-spec-consistency.mjs —— 规范文档数值一致性检查（Phase 1，只报告）
 *
 * 扫描 design-system/ 下所有 .md，抽取形如「≤N」「= Npx」「N:1」「N 张」「N 个」的数值约束，
 * 按「概念名 + 单位」归组；同一概念出现两次且值不同 → 报警并列出两处行号。
 *
 * 说明：不做语义理解，只做"同名不同值"检测；概念名取数值约束前最近的一段文字（截断清洗），
 * 因此只用于发现"同一说法两个数"这类硬冲突，不替代人工评审。
 *
 * 用法：node scripts/check-spec-consistency.mjs
 * 退出码：恒 0（只报告；Phase 3 起可加 --mode=gate 再启用阻断）。
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const MODE = (process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'report') === 'gate' ? 'gate' : 'report'
const SPEC_DIR = path.join(ROOT, 'design-system')

const PATTERNS = [
  { re: /≤\s*(\d+(?:\.\d+)?)\s*(px)?/g, unit: (m) => (m[2] ? 'px' : '') },
  { re: /=\s*(\d+(?:\.\d+)?)\s*px/g, unit: () => 'px' },
  { re: /(\d+(?:\.\d+)?)\s*:\s*1/g, unit: () => 'ratio' },
  { re: /(\d+)\s*张/g, unit: () => '张' },
  { re: /(\d+)\s*个/g, unit: () => '个' },
]

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, out)
    else if (e.name.endsWith('.md')) out.push(full)
  }
  return out
}

function cleanConcept(s) {
  return s
    .replace(/[|`*_>#\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(-24)
}

function conceptOf(line, index) {
  // markdown 表格：取「数值之前的当前单元格文字」作为概念名（如「正文」「首屏图片」）
  if (line.trim().startsWith('|')) {
    const before = line.slice(0, index)
    const lastPipe = before.lastIndexOf('|')
    let seg = before.slice(lastPipe + 1)
    let concept = cleanConcept(seg)
    if (!concept || /^[\d.%\s]+$/.test(concept)) {
      // 当前单元格为空（数值在行尾）时退回上一格
      const prevPipe = before.lastIndexOf('|', Math.max(0, lastPipe - 1))
      concept = cleanConcept(before.slice(prevPipe + 1, lastPipe))
    }
    if (concept && concept !== '-') return concept
  }
  const pre = line.slice(0, index)
  const parts = pre.split(/[，。；：:、]/)
  const seg = parts.pop() ?? pre
  const concept = cleanConcept(seg.split(' ').slice(-3).join(' '))
  return concept || '（无概念）'
}

/** Phase 2-A：过滤纯符号概念名（如注释里的 `/`），只保留含字母/数字的语义概念 */
function isSemanticConcept(concept) {
  if (!concept || concept === '（无概念）') return false
  return /[\p{L}\p{N}]/u.test(concept)
}

const byKey = new Map()
for (const file of walk(SPEC_DIR)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/')
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    // 前景色：同一行内出现的第一个 #hex（区分浅/深主题两组数值）
    const colorMatch = /#[0-9a-fA-F]{3,8}\b/.exec(line)
    const foreground = colorMatch ? colorMatch[0].toLowerCase() : '-'
    for (const { re, unit } of PATTERNS) {
      re.lastIndex = 0
      let m
      while ((m = re.exec(line))) {
        const value = Number(m[1])
        const u = unit(m)
        const concept = conceptOf(line, m.index)
        const key = `${concept}|${u}|${foreground}`
        if (!byKey.has(key)) byKey.set(key, [])
        byKey.get(key).push({ file: rel, line: i + 1, value, text: line.trim().slice(0, 140), concept, unit: u, foreground })
      }
    }
  })
}

const conflicts = []
const info = new Map()
for (const [key, entries] of byKey) {
  const [concept, unit] = key.split('|')
  if (!info.has(`${concept}|${unit}`)) info.set(`${concept}|${unit}`, [])
  info.get(`${concept}|${unit}`).push(...entries)
  if (!isSemanticConcept(concept)) continue // 纯符号概念（如 "/"）不作为硬冲突
  const values = [...new Set(entries.map((e) => e.value))]
  if (values.length > 1) {
    const [a, b] = entries
    conflicts.push({ key, values, a, b, count: entries.length })
  }
}

// info 级：同一概念名多个取值一律列出（不管前景色是否相同），不 exit
const infos = [...info.entries()]
  .filter(([k]) => isSemanticConcept(k.split('|')[0]))
  .map(([k, entries]) => ({ key: k, values: [...new Set(entries.map((e) => e.value))], entries }))
  .filter((x) => x.values.length > 1)

console.log('═══ 规范数值一致性（同名不同值）═══')
console.log(`  扫描 markdown       ${walk(SPEC_DIR).length} 个`)
console.log(`  数值约束            ${[...byKey.values()].reduce((a, v) => a + v.length, 0)} 条`)
console.log(`  概念+单位+前景色分组 ${byKey.size} 组`)
console.log(`  同名不同值（硬冲突） ${conflicts.length} 组`)
console.log(`  info 级多取值       ${infos.length} 组（不阻断）`)

for (const c of conflicts.slice(0, 40)) {
  console.log(`\n⚠ ${c.key}  → 值 ${c.values.join(' / ')}（${c.count} 处）`)
  console.log(`  ${c.a.file}:${c.a.line}  ${c.a.text}`)
  console.log(`  ${c.b.file}:${c.b.line}  ${c.b.text}`)
}
if (conflicts.length > 40) console.log(`\n… 其余 ${conflicts.length - 40} 组`)

if (infos.length) {
  console.log('\n── info 级：同一概念名多个取值（不论前景色，不阻断）──')
  for (const x of infos.slice(0, 30)) {
    const sample = x.entries.slice(0, 3).map((e) => `${e.file}:${e.line}`).join(' / ')
    console.log(`  ${x.key}  → ${x.values.join(' / ')}（${sample}）`)
  }
  if (infos.length > 30) console.log(`  … 其余 ${infos.length - 30} 组`)
}

console.log(`\n统计：冲突 ${conflicts.length} 组 / info ${infos.length} 组；模式 ${MODE}（report 不阻断）`)
console.log(MODE === 'gate' && conflicts.length ? '❌ GATE FAIL：规范同名不同值' : 'ℹ REPORT：仅报告，供人工裁决')
process.exit(MODE === 'gate' && conflicts.length ? 1 : 0)
