#!/usr/bin/env node
/**
 * check-card-variety.mjs —— 结构多样性闸门 + 全站卡面普查报告生成器
 *
 * 口径（AMBIENT-GLASS v5.2 §8 / §12.1）：
 *   · 结构指纹 = 标签 + 归一化卡片类 + 一级子元素签名（见 lib/card-scan.mjs）；
 *   · 同页相同指纹 ≥3 次 → 报警；
 *   · 同型等宽相邻（启发式：文档顺序相邻、同类型、同 width 类签名）→ 报警；
 *   · 全页无 Hero → 报警（§8.0 四类页面类型均不命中才"该并页"）；
 *   · 第四类内容占用 M2 槽位 → 报警；
 *   · 报告口径：排序值 = 重复度 × 入口引用次数，两项原始计数必须附上。
 *
 * --mode=report（默认）只打印、exit 0；--mode=gate 同统计、有违规 exit 1。
 * --stdout：输出 reports/card-variety.md 的完整 markdown（供人工保存）。
 *
 * 用法：node scripts/check-card-variety.mjs [--mode=report|gate] [--stdout]
 */

import {
  MODE,
  duplicationOf,
  fingerprintFrequency,
  scanAllPages,
  scanEntryRefs,
  scanOldRadiusRefs,
  scanRouter,
} from './lib/card-scan.mjs'

const pages = scanAllPages()
const freq = fingerprintFrequency(pages)
const { routeToFile, redirects } = scanRouter()
const refs = scanEntryRefs(process.cwd(), routeToFile, redirects)
const radius = scanOldRadiusRefs()

const pageRoute = (p) => {
  for (const [route, file] of routeToFile) if (file && file === p.file) return route
  return p.rel.replace(/^src\/views\//, '/').replace(/\.vue$/, '').replace(/([A-Z])/g, (m) => '-' + m.toLowerCase())
}
const pagesWithRoute = pages.map((p) => ({ ...p, route: pageRoute(p) }))
const rankValue = (p) => duplicationOf(p, freq) * (refs.get(p.route) ?? 0)

const violations = []
for (const p of pagesWithRoute) {
  const fp = new Map()
  for (const c of p.cards) fp.set(c.fingerprint, (fp.get(c.fingerprint) ?? 0) + 1)
  for (const [f, n] of fp) if (n >= 3) violations.push({ page: p.rel, kind: '同页同指纹≥3', detail: `指纹出现 ${n} 次：${f.slice(0, 80)}` })
  for (let i = 1; i < p.cards.length; i++) {
    if (p.cards[i].type === p.cards[i - 1].type && p.cards[i].type !== 'unknown') {
      violations.push({ page: p.rel, kind: '同型相邻', detail: `相邻两卡同为 ${p.cards[i].type} 型` })
      break
    }
  }
  if (!p.heroCard) {
    const kind = p.pageType ? '脚本缺陷' : '缺 Hero'
    violations.push({
      page: p.rel,
      kind,
      detail: p.pageType ? `类型已匹配（${p.pageType}）但未识别 Hero 载体——脚本缺陷` : '四类页面类型均未命中，进入"考虑并页"清单',
    })
  }
  if (p.fourthCategory) violations.push({ page: p.rel, kind: '第四类占 M2 槽', detail: `M2 ${p.m2} 个 > 3 槽` })
}

// Phase 2 口径修正：拆「缺 Hero」为 ① 类型未匹配（考虑并页）② 类型已匹配但脚本未识别（脚本缺陷）
const typeUnmatched = pagesWithRoute.filter((p) => !p.pageType)
const scriptDefect = pagesWithRoute.filter((p) => p.pageType && !p.heroCard)
const missingHero = [...typeUnmatched, ...scriptDefect]
const fourth = pagesWithRoute.filter((p) => p.fourthCategory)
const topFingerprints = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
const topPages = pagesWithRoute
  .filter((p) => p.cards.length > 0)
  .map((p) => ({ ...p, dup: duplicationOf(p, freq), refs: refs.get(p.route) ?? 0, score: rankValue(p) }))
  .sort((a, b) => b.score - a.score || b.dup - a.dup)
  .slice(0, 20)

function fmtSlots(p) {
  return [p.slots.hero ? 'H' : '·', p.slots.list ? 'L' : '·', p.slots.band ? 'B' : '·', p.slots.toolbar ? 'T' : '·'].join('')
}

function markdown() {
  const lines = []
  lines.push('# 全站卡面普查报告 v2（Phase 2 · card-variety）', '')
  lines.push(`> 生成：\`scripts/check-card-variety.mjs\`（只读扫描）；口径见 \`AMBIENT-GLASS.md\` v5.2 §8 / §12.1。`)
  lines.push(`> 扫描页面 ${pages.length} 个（\`src/views/**/*.vue\`）；卡片实例 ${pages.reduce((a, p) => a + p.cards.length, 0)} 个。`, '')
  lines.push('## 0. 口径与可复现说明', '')
  lines.push('- 页面 = `src/views/**/*.vue`；卡实例 = 模板中 `class` 命中材质类集合的元素（嵌套卡分别计数）。')
  lines.push('- **M2 实例数 = 卡实例数**（当前全站尚未迁移，白卡按 M2 计；Phase 3 后由 `.is-bare/.is-group` 修正）。')
  lines.push('- 槽位占位：`H`=Hero、`L`=列表、`B`=指标带、`T`=Toolbar，`·`=未识别。')
  lines.push('- **重复度** = 该页卡片中，与全站其它页共享同一结构指纹的卡片数（原始计数）。')
  lines.push('- **入口引用次数** = 其他页面 `router.push` / `<router-link>` / 路由 `redirect` / 菜单数据对该页路径的引用数（排除自引用）。')
  lines.push('- **路由归一（v2）**：从 router 配置按嵌套父级拼完整 path，禁止相对子串；带参路由取 path 模板原文并标注参数（如 `/zone/:kind?/:region?`），不展开。')
  lines.push('- **排序值 = 重复度 × 入口引用次数**；两项原始计数均列在 Top 20 表中，可复算。')
  lines.push('- 旧圆角令牌引用数 = `--radius-lg` / `--r-lg` / `--radius-2xl` / `--r-2xl` 在 `src/` 的 `var()` 或独立 token 引用（tokens 定义除外）。', '')
  lines.push('## 1. 每页卡面概况', '')
  lines.push('| 页面 | 路由 | M2 实例 | 槽位 | Hero 载体类型 | 卡型分布（H/D/L/N/Tb/?） |')
  lines.push('|---|---|---:|---|---|---|')
  for (const p of [...pagesWithRoute].sort((a, b) => b.m2 - a.m2 || a.rel.localeCompare(b.rel))) {
    const t = p.types
    lines.push(
      `| \`${p.rel.split('/').pop()}\` | \`${p.route}\` | ${p.m2} | ${fmtSlots(p)} | ${p.heroType ?? '—'} | ${t.hero}/${t.data}/${t.list}/${t.note}/${t.toolbar}/${t.unknown} |`,
    )
  }
  lines.push('', '## 2. 全站结构指纹重复度排名（Top 20）', '')
  lines.push('| # | 指纹（截断） | 全站出现次数 |')
  lines.push('|---|---|---:|')
  topFingerprints.forEach(([f, n], i) => lines.push(`| ${i + 1} | \`${f.slice(0, 78)}\` | ${n} |`))
  lines.push('', '## 3. 缺 Hero 拆分（两个独立数字，不得合并）', '')
  lines.push(`**类型未匹配（四类都不属 → 考虑并页）：${typeUnmatched.length} 页**`, '')
  if (!typeUnmatched.length) lines.push('（无）')
  else for (const p of typeUnmatched) lines.push(`- \`${p.rel}\`（路由 \`${p.route}\`，M2 ${p.m2}）`)
  lines.push('', `**类型已匹配但未识别 Hero 载体（脚本缺陷，修复后应为 0）：${scriptDefect.length} 页**`, '')
  if (!scriptDefect.length) lines.push('（无——`lib/card-scan.mjs` 已加"类型命中即虚拟 Hero 占槽 1"修复）')
  else for (const p of scriptDefect) lines.push(`- \`${p.rel}\`（路由 \`${p.route}\`，类型 ${p.pageType}，M2 ${p.m2}）`)
  lines.push('', '## 4. 第四类内容占用 M2 槽页清单', '')
  if (!fourth.length) lines.push('（无）')
  else for (const p of fourth) lines.push(`- \`${p.rel}\`：M2 ${p.m2} 个，槽位 ${fmtSlots(p)}（已占 ${p.usedSlotCount}/3 槽）`)
  lines.push('', '## 5. Top 20 待改页（排序值 = 重复度 × 入口引用次数）', '')
  lines.push('| # | 页面 | 重复度（原始） | 入口引用次数（原始） | 排序值 | M2 | Hero 载体 |')
  lines.push('|---|---|---:|---:|---:|---:|---|')
  topPages.forEach((p, i) =>
    lines.push(`| ${i + 1} | \`${p.rel.split('/').pop()}\`（\`${p.route}\`） | ${p.dup} | ${p.refs} | ${p.score} | ${p.m2} | ${p.heroType ?? '—'} |`),
  )
  lines.push('', '## 6. 旧圆角令牌引用数基线（Phase 5 收尾门槛 = 0）', '')
  lines.push('| 令牌 | 引用数 |')
  lines.push('|---|---:|')
  for (const [k, v] of Object.entries(radius.counts)) lines.push(`| \`${k}\` | ${v} |`)
  lines.push(`| **合计** | **${radius.total}** |`)
  lines.push('', `> 基线 ${radius.total} 次（Phase 1）；后续每次提交该数必须单调下降，Phase 5 收尾为 0。`, '')
  lines.push('## 7. 本轮 report 模式告警汇总（不阻断）', '')
  lines.push(`- 同页同指纹 ≥3 次：${violations.filter((v) => v.kind === '同页同指纹≥3').length} 页`)
  lines.push(`- 同型相邻：${violations.filter((v) => v.kind === '同型相邻').length} 页`)
  lines.push(`- 缺 Hero：${missingHero.length} 页（类型未匹配 ${typeUnmatched.length} / 类型匹配但脚本缺陷 ${scriptDefect.length}）`)
  lines.push(`- 第四类占 M2 槽：${violations.filter((v) => v.kind === '第四类占 M2 槽').length} 页`)
  lines.push('', '_本报告由 `npm run check:card-variety -- --stdout` 生成；仅报告，不修改任何 .vue 文件。_')
  return lines.join('\n')
}

if (process.argv.includes('--stdout')) {
  console.log(markdown())
  process.exit(0)
}

console.log('═══ 结构多样性 / 卡面普查 ═══')
console.log(`  扫描页面            ${pages.length}`)
console.log(`  卡片实例总数        ${pages.reduce((a, p) => a + p.cards.length, 0)}`)
console.log(`  同页同指纹≥3        ${violations.filter((v) => v.kind === '同页同指纹≥3').length} 页`)
console.log(`  同型相邻            ${violations.filter((v) => v.kind === '同型相邻').length} 页`)
console.log(`  缺 Hero（类型未匹配） ${typeUnmatched.length} 页`)
console.log(`  缺 Hero（脚本缺陷）   ${scriptDefect.length} 页（修复后应为 0）`)
console.log(`  第四类占 M2 槽      ${fourth.length} 页`)
console.log(`  旧圆角令牌引用      ${radius.total} 次（基线，Phase 5=0）`)
if (violations.length) {
  console.log('\n── 告警（report 不阻断）──')
  for (const v of violations.slice(0, 20)) console.log(`  ${v.page}  [${v.kind}]  ${v.detail}`)
  if (violations.length > 20) console.log(`  … 其余 ${violations.length - 20} 条`)
}
console.log(`\n统计：告警 ${violations.length} 项；模式 ${MODE}（report 不阻断，gate 阻断）`)
console.log(
  MODE === 'gate'
    ? violations.length
      ? '❌ GATE FAIL：结构多样性未通过'
      : '✅ GATE PASS：结构多样性通过'
    : 'ℹ REPORT：仅报告，不阻断（Phase 3 起 CI 切 --mode=gate）',
)
process.exit(MODE === 'gate' && violations.length ? 1 : 0)
