#!/usr/bin/env node
/**
 * inspect-visible.mjs —— §12.4 口径校准诊断输出（只读，不改文件）
 * 用法：node scripts/inspect-visible.mjs <页面相对路径> [更多页面...]
 */
import path from 'node:path'
import { candidatesWithContext } from './lib/visible-material.mjs'

const root = process.cwd()
for (const rel of process.argv.slice(2)) {
  const file = path.join(root, rel)
  const r = candidatesWithContext(file)
  console.log(`\n═══ ${r.rel}  脚本材质候选=${r.scriptCount}  分支标记=${r.branchCount} ═══`)
  for (const c of r.candidates) {
    console.log(`  L${c.line}  <${c.tag}> .${c.classes}  [${c.tier}${c.marked ? '/标记' : '/兜底'}]`)
    if (c.branch !== '—') console.log(`         ↳ 分支 ${c.branch}`)
  }
}
