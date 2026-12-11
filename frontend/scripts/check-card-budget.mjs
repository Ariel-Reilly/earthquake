#!/usr/bin/env node
/**
 * check-card-budget.mjs —— 材质预算闸门（Phase 1 起：report 模式只报告）
 *
 * 口径（AMBIENT-GLASS v5.2 §8.2 / §8.3 + Phase 3 口径澄清 1）：
 *   · M2 实例数 ≤ 3（3 个槽位：Hero / 列表 / 指标带）；
 *   · 槽 1 必须由 Hero 占位；列表占槽 2 需有分页 / 独立滚动 / 独立操作；
 *   · 第四类内容不得占 M2 槽（超过 3 个实例即报警）；
 *   · 不再按语义类名盲计：data-tier="m2|m1|m4|m5" 优先，
 *     未标记元素仍按旧类名兜底并单列「未标记材质」，供 Phase 5 逐批挂标记；
 *     运行时用 MaterialAudit + audit-computed-material 做 computed 双验证。
 *
 * --mode=report（默认）只打印、exit 0；--mode=gate 同统计、有违规 exit 1。
 * 两种模式共用同一份扫描（scripts/lib/card-scan.mjs），禁止双实现。
 *
 * 用法：node scripts/check-card-budget.mjs [--mode=report|gate]
 */

import { MODE, scanAllPages } from './lib/card-scan.mjs'

const pages = scanAllPages()
const violations = []

for (const p of pages) {
  if (p.m2 > 3) {
    violations.push({
      page: p.rel,
      kind: 'M2 超预算',
      detail: `M2 实例 ${p.m2} > 3（槽位：Hero=${p.slots.hero ? 1 : 0} List=${p.slots.list ? 1 : 0} Band=${p.slots.band ? 1 : 0}）`,
    })
  }
  if (p.m2 > 0 && !p.slots.hero) {
    violations.push({ page: p.rel, kind: '槽 1 空置', detail: `存在 ${p.m2} 个 M2 实例但无 Hero 载体` })
  }
  if (p.m2 > 3 && p.usedSlotCount >= 3) {
    violations.push({ page: p.rel, kind: '第四类占 M2 槽', detail: `已占满 Hero/List/指标带三槽仍有 ${p.m2} 个 M2 实例` })
  }
  // §12.3 静态 markerMismatch（无需后端）：同一元素同时带 data-tier="m2" 与
  // is-group/is-bare/is-cell —— 设计意图标 M2、样式却去材质，属自证式审计，gate 必须为 0。
  for (const e of p.markerMismatches ?? []) {
    violations.push({
      page: p.rel,
      kind: 'markerMismatch',
      detail: `L${e.line ?? '?'} <${e.tag} class="${e.classes.join(' ')}" data-tier="${e.tier}"> 同时带 is-group/is-bare/is-cell`,
    })
  }
}

const over = violations.filter((v) => v.kind === 'M2 超预算').length
const noHero = violations.filter((v) => v.kind === '槽 1 空置').length
const fourth = violations.filter((v) => v.kind === '第四类占 M2 槽').length
const mismatch = violations.filter((v) => v.kind === 'markerMismatch').length

const tierTotals = pages.reduce(
  (a, p) => {
    for (const k of ['m2', 'm1', 'm4', 'm5', 'unmarked']) a[k] += p.tierCounts?.[k] ?? 0
    return a
  },
  { m2: 0, m1: 0, m4: 0, m5: 0, unmarked: 0 },
)

console.log('═══ 卡面材质预算（标记优先 + 类名兜底）═══')
console.log(`  扫描页面            ${pages.length}`)
console.log(`  卡片实例总数        ${pages.reduce((a, p) => a + p.m2, 0)}`)
console.log(`  已标记 M2 / 未标记兜底 ${tierTotals.m2} / ${tierTotals.unmarked}`)
console.log(`  其他材质 M1/M4/M5   ${tierTotals.m1} / ${tierTotals.m4} / ${tierTotals.m5}`)
console.log(`  M2 超预算页         ${over}`)
console.log(`  槽 1 空置页         ${noHero}`)
console.log(`  第四类占 M2 槽页    ${fourth}`)
console.log(`  markerMismatch      ${mismatch}  (data-tier=m2 却 is-group/is-bare/is-cell，gate 必须为 0)`)
console.log(
  `  弹窗排除（不计入页面预算） ${pages.reduce((a, p) => a + (p.overlayElements?.length ?? 0), 0)} 个 overlay 元素`,
)
console.log(`  ⚠ 口径声明：data-tier 仅为设计意图自声明，M2 统计未做 computed 实测；`)
console.log(`     以 data-tier 为唯一依据的计数须在报告中标注「自声明，未实测」。`)

console.log('\n── 全站 M2 分布（每页：已标记 / 未标记兜底 = 合计）──')
for (const p of pages) {
  if (p.m2 === 0) continue
  const t = p.tierCounts ?? {}
  console.log(`  ${p.rel}  ${t.m2 ?? 0} / ${t.unmarked ?? 0} = ${p.m2}`)
}

const show = (title, arr) => {
  if (!arr.length) return
  console.log(`\n── ${title} ──`)
  for (const v of arr.slice(0, 20)) console.log(`  ${v.page}  [${v.kind}]  ${v.detail}`)
  if (arr.length > 20) console.log(`  … 其余 ${arr.length - 20} 条`)
}
show('M2 超预算', violations.filter((v) => v.kind === 'M2 超预算'))
show('槽 1 空置', violations.filter((v) => v.kind === '槽 1 空置'))
show('第四类占 M2 槽', violations.filter((v) => v.kind === '第四类占 M2 槽'))
show('markerMismatch（静态自证式审计）', violations.filter((v) => v.kind === 'markerMismatch'))

console.log(`\n统计：违规 ${violations.length} 项；模式 ${MODE}（report 不阻断，gate 阻断）`)
console.log(
  MODE === 'gate'
    ? violations.length
      ? '❌ GATE FAIL：材质预算/槽位口径未通过'
      : '✅ GATE PASS：材质预算/槽位口径通过'
    : 'ℹ REPORT：仅报告，不阻断（Phase 3 起 CI 切 --mode=gate）',
)
process.exit(MODE === 'gate' && violations.length ? 1 : 0)
