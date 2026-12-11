#!/usr/bin/env node
/**
 * check-tier-markers.mjs —— 静态 markerMismatch 闸门（§12.3，无需后端）
 *
 * 规则 1：同一元素同时带 data-tier="m2"（设计意图=要材质）与
 *         is-group / is-bare / is-cell（样式=显式去材质）→ 报 markerMismatch。
 * 规则 2：is-cell（带内格）必须有 .panel 或 data-tier="m2" 祖先 → 否则报 cellOrphan，
 *         防止 is-cell 被滥用成新的裸块；归属为模板静态判断，不是 computed 实测。
 * 这是"破除自证式审计"的静态防线：标记只表达设计意图，不得当作材质实测值；
 * 意图与样式自相矛盾时，任何基于 data-tier 的统计都是自证，gate 必须为 0。
 *
 * 复用 scripts/lib/card-scan.mjs 的同一份扫描，禁止双实现。
 * --mode=report（默认）只打印；--mode=gate 有 markerMismatch 则 exit 1。
 *
 * 用法：node scripts/check-tier-markers.mjs [--mode=report|gate]
 */
import { MODE, scanAllPages } from './lib/card-scan.mjs'

const pages = scanAllPages()
const mismatches = []
const cellOrphans = []
for (const p of pages) {
  for (const e of p.markerMismatches ?? []) {
    mismatches.push({
      page: p.rel,
      line: e.line ?? '?',
      tag: e.tag,
      classes: e.classes.join(' '),
      tier: e.tier,
    })
  }
  for (const e of p.cellOrphans ?? []) {
    cellOrphans.push({
      page: p.rel,
      line: e.line ?? '?',
      tag: e.tag,
      classes: e.classes.join(' '),
    })
  }
}

console.log('═══ 静态材质标记一致性（markerMismatch gate）═══')
console.log(`  扫描页面            ${pages.length}`)
console.log(`  带 data-tier 元素   ${pages.reduce((a, p) => a + (p.markedCount ?? 0), 0)}`)
console.log(`  markerMismatch      ${mismatches.length}`)
console.log(`  cellOrphan          ${cellOrphans.length}`)
console.log(`  ⚠ data-tier 仅表示设计意图（自声明，未实测），不得作为材质实测值。`)

if (mismatches.length) {
  console.log('\n── markerMismatch 明细 ──')
  for (const m of mismatches) {
    console.log(`  ${m.page}:L${m.line}  <${m.tag} class="${m.classes}" data-tier="${m.tier}">`)
  }
}
if (cellOrphans.length) {
  console.log('\n── cellOrphan 明细（is-cell 无 .panel / data-tier=m2 祖先）──')
  for (const c of cellOrphans) {
    console.log(`  ${c.page}:L${c.line}  <${c.tag} class="${c.classes}">`)
  }
}

const violations = mismatches.length + cellOrphans.length
console.log(
  `\n${MODE === 'gate' ? (violations ? '❌ GATE FAIL' : '✅ GATE PASS') : 'ℹ REPORT'}：模式 ${MODE}；markerMismatch / cellOrphan 均必须 = 0`,
)
process.exit(MODE === 'gate' && violations ? 1 : 0)
