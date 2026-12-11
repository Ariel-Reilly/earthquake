#!/usr/bin/env node
/**
 * check-tier-markers.mjs —— 静态 markerMismatch 闸门（§12.3，无需后端）
 *
 * 规则：同一元素同时带 data-tier="m2"（设计意图=要材质）与
 *       is-group / is-bare（样式=显式去材质）→ 报 markerMismatch。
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
}

console.log('═══ 静态材质标记一致性（markerMismatch gate）═══')
console.log(`  扫描页面            ${pages.length}`)
console.log(`  带 data-tier 元素   ${pages.reduce((a, p) => a + (p.markedCount ?? 0), 0)}`)
console.log(`  markerMismatch      ${mismatches.length}`)
console.log(`  ⚠ data-tier 仅表示设计意图（自声明，未实测），不得作为材质实测值。`)

if (mismatches.length) {
  console.log('\n── markerMismatch 明细 ──')
  for (const m of mismatches) {
    console.log(`  ${m.page}:L${m.line}  <${m.tag} class="${m.classes}" data-tier="${m.tier}">`)
  }
}

console.log(
  `\n${MODE === 'gate' ? (mismatches.length ? '❌ GATE FAIL' : '✅ GATE PASS') : 'ℹ REPORT'}：模式 ${MODE}；markerMismatch 必须 = 0`,
)
process.exit(MODE === 'gate' && mismatches.length ? 1 : 0)
