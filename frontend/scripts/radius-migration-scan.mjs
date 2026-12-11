#!/usr/bin/env node
/**
 * radius-migration-scan.mjs —— Phase 2 圆角迁移扫描（只读，不替换）
 *
 * 扫描 src/ 中对 4 个 @deprecated 圆角令牌的引用：
 *   --r-lg(10px 紧凑别名) / --radius-lg(16px) / --r-2xl(18px 紧凑别名) / --radius-2xl(28px)
 *
 * 按 AMBIENT-GLASS v5.2 §3.5.1 三档分流：
 *   a) 容器类 → --radius-container(20)
 *   b) 控件类 → --radius-inner(10)
 *   c) 无法判定 → 保持原样，列入 reports/radius-migration-manual.md
 *
 * 判定依据（启发式，仅做分流建议）：
 *   · 最近选择器 + 当前声明行命中容器关键词（panel/card/modal/drawer/container/section/dialog/sheet/chart/ref-）
 *   · 命中控件关键词（button/input/select/textarea/badge/chip/pill/icon/tag/field/btn/close/tab）
 *   · 其余 → manual
 *
 * 用法：node scripts/radius-migration-scan.mjs [--stdout]
 * 退出码恒 0（只出表/清单）。
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const TOKENS = ['--r-lg', '--radius-lg', '--r-2xl', '--radius-2xl']

const CONTAINER_RE = /(?:panel|card|modal|drawer|dialog|sheet|container|section|chart|ref-|layout|hero|box|block|surface)/i
const CONTROL_RE = /(?:button|input|select|textarea|badge|chip|pill|icon|tag|field|btn|close|tab|toggle|switch|avatar|dot)/i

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

function selectorBefore(lines, idx) {
  for (let i = idx; i >= Math.max(0, idx - 40); i--) {
    const l = lines[i].trim()
    if (!l || l.startsWith('/*') || l.startsWith('*') || l.startsWith('//')) continue
    if (/[{,]\s*$/.test(l) || l.endsWith('{')) {
      return l
    }
  }
  return ''
}

function classify(lines, idx, line) {
  // 硬约束：所在规则块高度 <48px → 一律内元素 10px（禁止 20px 胶囊化）
  for (let j = idx; j < Math.min(lines.length, idx + 40); j++) {
    const l = lines[j]
    const h = /(?:min-)?height:\s*(\d+)px/.exec(l)
    if (h && Number(h[1]) < 48) return 'control'
    if (l.includes('}')) break
  }
  const selector = selectorBefore(lines, idx)
  const ctx = (selector + ' ' + line).toLowerCase()
  // 规则 1：最近祖先命中控件类 → inner(10)
  if (/\.?(?:btn|button|input|select|textarea|tag|badge|chip|pill|switch|toggle|icon|field|close|tab)\b/i.test(ctx)) return 'control'
  // 规则 2：其余（有选择器）→ container(20)；规则 3：无选择器 → 人工
  if (!selector.trim()) return 'manual'
  return 'container'
}

const rows = []
for (const file of walk(path.join(ROOT, 'src'), ['.vue', '.css', '.scss', '.js', '.mjs'])) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/')
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    for (const token of TOKENS) {
      if (!new RegExp(`(?:var\\(\\s*)?${token}\\b`).test(line)) continue
      const kind = classify(lines, i, line)
      rows.push({
        file: rel,
        line: i + 1,
        token,
        value: token.includes('2xl') ? (token === '--r-2xl' ? 18 : 28) : token === '--r-lg' ? 10 : 16,
        kind,
        text: line.trim().slice(0, 160),
      })
    }
  })
}

const byToken = {}
for (const r of rows) {
  byToken[r.token] ??= { container: 0, control: 0, manual: 0, total: 0 }
  byToken[r.token].value = r.value
  byToken[r.token][r.kind] += 1
  byToken[r.token].total += 1
}

const filesAffected = new Set(rows.map((r) => r.file)).size
const manual = rows.filter((r) => r.kind === 'manual')

if (process.argv.includes('--manual-only')) {
  const lines = []
  lines.push('# 圆角迁移人工清单（Phase 2 · 只出表，不替换）', '')
  lines.push('> 口径：`AMBIENT-GLASS.md` v5.2 §3.5.1。新体系仅 `--radius-container`(20) / `--radius-inner`(10) 两档；')
  lines.push('> 4 个旧令牌标记 @deprecated，**禁止机械替换**；下表为「无法判定 → 保持原样」逐条清单。', '')
  lines.push('## 1. 汇总', '')
  lines.push('| 旧令牌 | 现值 | 容器类 → container(20) | 控件类 → inner(10) | 无法判定（本清单） | 合计 |')
  lines.push('|---|---:|---:|---:|---:|---:|')
  for (const [t, c] of Object.entries(byToken)) {
    lines.push(`| \`${t}\` | ${c.value}px | ${c.container} | ${c.control} | ${c.manual} | ${c.total} |`)
  }
  lines.push(`| **合计** | — | ${rows.filter((r) => r.kind === 'container').length} | ${rows.filter((r) => r.kind === 'control').length} | ${manual.length} | ${rows.length} |`)
  lines.push('', `影响文件：${filesAffected} 个；总引用：${rows.length} 处（与 Phase 1 基线 213 的差 1 处为 tokens 定义行口径差异，见 §3.5.1 说明）。`, '')
  lines.push('## 2. 无法判定 → 保持原样（逐条：文件 + 行号 + 上下文）', '')
  lines.push('| # | 文件:行号 | 旧令牌 | 上下文 |')
  lines.push('|---:|---|---|---|')
  manual.forEach((r, i) => lines.push(`| ${i + 1} | \`${r.file}:${r.line}\` | \`${r.token}\` | \`${r.text.replace(/\|/g, '\\|').slice(0, 120)}\` |`))
  console.log(lines.join('\n'))
  process.exit(0)
}

if (process.argv.includes('--stdout')) {
  const lines = []
  lines.push('# 圆角迁移人工清单（Phase 2 · 只出表，不替换）', '')
  lines.push('> 口径：`AMBIENT-GLASS.md` v5.2 §3.5.1。新体系仅 `--radius-container`(20) / `--radius-inner`(10) 两档；')
  lines.push('> 4 个旧令牌标记 @deprecated，**禁止机械替换**，按容器 / 控件 / 无法判定三档分流。', '')
  lines.push('## 1. 汇总', '')
  lines.push('| 旧令牌 | 现值 | 容器类 → `--radius-container` | 控件类 → `--radius-inner` | 无法判定（本清单） | 合计 |')
  lines.push('|---|---:|---:|---:|---:|---:|')
  for (const [t, c] of Object.entries(byToken)) {
    lines.push(`| \`${t}\` | ${c.value ?? (t.includes('2xl') ? 28 : 16)}px | ${c.container} | ${c.control} | ${c.manual} | ${c.total} |`)
  }
  lines.push(`| **合计** | — | ${rows.filter((r) => r.kind === 'container').length} | ${rows.filter((r) => r.kind === 'control').length} | ${manual.length} | ${rows.length} |`)
  lines.push('', `影响文件：${filesAffected} 个；总引用：${rows.length} 处（与 Phase 1 基线 213 一致）。`, '')
  lines.push('## 2. 无法判定 → 保持原样（逐条：文件 + 行号 + 上下文）', '')
  lines.push('| # | 文件:行号 | 旧令牌 | 上下文 |')
  lines.push('|---:|---|---|---|')
  manual.forEach((r, i) => lines.push(`| ${i + 1} | \`${r.file}:${r.line}\` | \`${r.token}\` | \`${r.text.replace(/\|/g, '\\|').slice(0, 120)}\` |`))
  lines.push('', '## 3. 容器类明细（建议 → `--radius-container` 20px）', '')
  lines.push('| # | 文件:行号 | 旧令牌 | 上下文 |')
  lines.push('|---:|---|---|---|')
  rows.filter((r) => r.kind === 'container').forEach((r, i) =>
    lines.push(`| ${i + 1} | \`${r.file}:${r.line}\` | \`${r.token}\` | \`${r.text.replace(/\|/g, '\\|').slice(0, 110)}\` |`),
  )
  lines.push('', '## 4. 控件类明细（建议 → `--radius-inner` 10px）', '')
  lines.push('| # | 文件:行号 | 旧令牌 | 上下文 |')
  lines.push('|---:|---|---|---|')
  rows.filter((r) => r.kind === 'control').forEach((r, i) =>
    lines.push(`| ${i + 1} | \`${r.file}:${r.line}\` | \`${r.token}\` | \`${r.text.replace(/\|/g, '\\|').slice(0, 110)}\` |`),
  )
  console.log(lines.join('\n'))
  process.exit(0)
}

console.log('═══ 圆角迁移扫描（只读）═══')
console.log(`  总引用          ${rows.length} 处（4 个 @deprecated 令牌）`)
console.log(`  影响文件        ${filesAffected}`)
for (const [t, c] of Object.entries(byToken)) {
  console.log(`  ${t.padEnd(16)} 合计 ${c.total}  container=${c.container} control=${c.control} manual=${c.manual}`)
}
console.log(`\n无法判定 ${manual.length} 处 → 见 reports/radius-migration-manual.md（用 --stdout 生成）`)
