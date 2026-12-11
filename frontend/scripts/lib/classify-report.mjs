#!/usr/bin/env node
/** §12.4 口径校准：全站按强互斥密度分档（只读），供 reports/phase5-visual-closeout.md 引用。 */
import path from 'node:path'
import { scanAllPages } from './card-scan.mjs'
import { classifyPage } from './tier-classify.mjs'
const rows = scanAllPages().filter((p) => p.m2 > 0).map((p) => classifyPage(path.join(process.cwd(), p.rel.replace(/\//g, path.sep))))
const agg = { 高: { s: 0, n: 0 }, 中: { s: 0, n: 0 }, 低: { s: 0, n: 0 } }
for (const r of rows) { agg[r.tier].s += r.scriptCount; agg[r.tier].n++ }
console.log('=== 全站互斥密度分档（自声明脚本口径）===')
for (const t of ['高', '中', '低']) console.log(`  ${t}: ${agg[t].n} 页 / ${agg[t].s} 实例`)
console.log(`  合计 ${rows.length} 页 / ${rows.reduce((a, r) => a + r.scriptCount, 0)} 实例`)
console.log('\n=== 高/中档明细 ===')
for (const r of rows.filter((r) => r.tier !== '低')) console.log(`  [${r.tier}] ${String(r.scriptCount).padStart(2)} ${r.rel} {${r.discriminators.join(', ')}}`)
