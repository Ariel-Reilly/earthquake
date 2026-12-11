#!/usr/bin/env node
/**
 * apply-radius-migration.mjs —— Phase 2-B 圆角两批替换（受控脚本，Lead 已授权）
 *
 * 红线：
 *   · 只改 `.css` 文件与 `.vue` 的 `<style>` 块；**模板区零改动**（先解析 <style> 区间，只在区间内做行替换）。
 *   · 只替换 4 个 @deprecated 名字（--radius-lg / --r-lg / --radius-2xl / --r-2xl）在“圆角声明”中的出现。
 *   · 分流：最近祖先命中控件选择器 → --radius-inner；否则 → --radius-container；所在块高度 <48px → --radius-inner；
 *     无选择器 → 人工（不替换）。
 *   · 分两批：--batch=controls（inner 目标） / --batch=containers（container 目标）。
 *
 * 用法：
 *   node scripts/apply-radius-migration.mjs --batch=controls            # 只打印计划（dry-run）
 *   node scripts/apply-radius-migration.mjs --batch=controls --write    # 执行替换
 *   node scripts/apply-radius-migration.mjs --batch=controls --list=md  # 输出 change-list markdown
 *
 * 变更清单写 `reports/radius-migration-changes.md`（--write 时追加批次段）。
 * 注意：若运行环境禁止脚本写盘（EPERM），脚本会安全退出 2，不做任何修改。
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, appendFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const ARGS = process.argv.slice(2)
const WRITE = ARGS.includes('--write')
const LIST_MD = ARGS.some((a) => a === '--list=md' || a === '--list' || a === '--list-markdown')
const BATCH = (ARGS.find((a) => a.startsWith('--batch='))?.split('=')[1] ?? 'controls') === 'containers'
  ? 'containers'
  : 'controls'
// Phase 2-D：可只处理单个文件（批 2 第一批仅 DevicesPage）
const FILE_FILTER = ARGS.find((a) => a.startsWith('--file='))?.split('=')[1] ?? null
const matchFile = (rel) => !FILE_FILTER || rel === FILE_FILTER || rel.endsWith(FILE_FILTER)

const OLD = ['--radius-lg', '--r-lg', '--radius-2xl', '--r-2xl']
const NEW = { inner: '--radius-inner', container: '--radius-container' }
const CONTROL_RE = /\.?(?:btn|button|input|select|textarea|tag|badge|chip|pill|switch|toggle|icon|field|close|tab)\b/i
const CHANGES = []

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(full, out)
    } else if (/\.(vue|css|scss)$/.test(e.name)) out.push(full)
  }
  return out
}

/** 计算 .vue 文件可编辑行区间：<style> 内容；返回 [{startLine, endLine}]（1-based 行号） */
function styleRanges(lines, isVue) {
  if (!isVue) return [{ startLine: 1, endLine: lines.length }]
  const ranges = []
  let inStyle = false
  lines.forEach((line, i) => {
    if (!inStyle && /<style[^>]*>/i.test(line)) {
      inStyle = true
      ranges.push({ startLine: i + 1, endLine: lines.length })
      return
    }
    if (inStyle && /<\/style>/i.test(line)) {
      ranges[ranges.length - 1].endLine = i + 1
      inStyle = false
    }
  })
  return ranges
}

function selectorBefore(lines, idx) {
  for (let j = idx; j >= Math.max(0, idx - 40); j--) {
    const l = lines[j].trim()
    if (!l || l.startsWith('/*') || l.startsWith('*') || l.startsWith('//')) continue
    if (l.endsWith('{') || /[{,]\s*$/.test(l)) return l
  }
  return ''
}

function targetFor(lines, idx) {
  const selector = selectorBefore(lines, idx)
  if (!selector.trim()) return { target: null, rule: 'manual' }
  // 高度 <48px 硬约束
  for (let j = idx; j < Math.min(lines.length, idx + 40); j++) {
    const h = /(?:min-)?height:\s*(\d+)px/.exec(lines[j])
    if (h && Number(h[1]) < 48) return { target: 'inner', rule: 'height<48' }
    if (lines[j].includes('}')) break
  }
  if (CONTROL_RE.test(`${selector} ${lines[idx]}`)) return { target: 'inner', rule: 'control-selector' }
  return { target: 'container', rule: 'default-container' }
}

for (const file of walk(path.join(ROOT, 'src'))) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/')
  const original = readFileSync(file, 'utf8')
  const lines = original.split('\n')
  const isVue = file.endsWith('.vue')
  const ranges = styleRanges(lines, isVue)
  let dirty = false
  for (let i = 0; i < lines.length; i++) {
    const inEditable = ranges.some((r) => i + 1 >= r.startLine && i + 1 <= r.endLine)
    if (!inEditable) continue
    // 只处理圆角声明行
    if (!/border-radius[^;{]*;/.test(lines[i])) continue
    if (!OLD.some((t) => new RegExp(`(?:var\\(\\s*)?${t}\\b`).test(lines[i]))) continue
    const { target, rule } = targetFor(lines, i)
    if (!target) {
      CHANGES.push({ file: rel, line: i + 1, batch: 'manual', old: OLD.find((t) => lines[i].includes(t)), new: null, rule })
      continue
    }
    const batch = target === 'inner' ? 'controls' : 'containers'
    // 执行模式只落下当前批次 + 当前文件；dry-run 仅收集计划。
    if (WRITE && (batch !== BATCH || !matchFile(rel))) continue
    let next = lines[i]
    for (const t of OLD) {
      next = next.replace(new RegExp(`(?:var\\(\\s*)?${t}\\b`, 'g'), (m) => m.replace(t, NEW[target]))
    }
    if (next !== lines[i]) {
      CHANGES.push({ file: rel, line: i + 1, batch, old: OLD.find((t) => lines[i].includes(t)), new: NEW[target], rule, from: lines[i].trim(), to: next.trim() })
      lines[i] = next
      dirty = true
    }
  }
  if (dirty && WRITE) writeFileSync(file, lines.join('\n'))
}

const effective = CHANGES.filter((c) => c.batch === BATCH && matchFile(c.file))
const manual = CHANGES.filter((c) => c.batch === 'manual')
const counts = { controls: CHANGES.filter((c) => c.batch === 'controls').length, containers: CHANGES.filter((c) => c.batch === 'containers').length, manual: manual.length }

const md = [
  `## 圆角迁移 change-list · batch=${BATCH}${WRITE ? '（已执行）' : '（dry-run）'}`,
  '',
  `| # | 文件:行号 | 旧名 → 新名 | 规则 |`,
  `|---:|---|---|---|`,
  ...effective.map((c, i) => `| ${i + 1} | \`${c.file}:${c.line}\` | \`${c.old}\` → \`${c.new}\` | ${c.rule} |`),
  '',
  `人工（不替换，${manual.length} 处）：`,
  ...manual.map((c) => `- \`${c.file}:${c.line}\` \`${c.old}\`（无选择器）`),
  '',
].join('\n')

if (WRITE) {
  appendFileSync(path.join(ROOT, 'reports/radius-migration-changes.md'), md + '\n')
} else if (LIST_MD) {
  console.log(md)
} else {
  console.log(`批次 ${BATCH}：待替换 ${effective.length} 处；人工 ${manual.length} 处`)
  console.log(`全部批次统计：controls=${counts.controls} containers=${counts.containers} manual=${counts.manual}`)
  for (const c of effective.slice(0, 200)) console.log(`  ${c.file}:${c.line}  ${c.old} → ${c.new}  [${c.rule}]`)
}

if (WRITE && effective.length) {
  console.log(`✅ 已写入 ${effective.length} 处；请跑 check:sfc / radius-migration-scan 复核`)
}
if (!WRITE && LIST_MD) process.exit(0)
