#!/usr/bin/env node
/**
 * audit-kpi-paged.mjs —— 「指标带里用分页数组统计」扫描器。
 *
 * 背景：`tasks.filter(...).length` 这类写法在分页列表中只数得到当前页，
 * 放进指标带就变成「全库 3 条」显示成「本页 3 条」——数字看着合理，其实错。
 * 2026-12-12 这轮把 KPI 口径统一到后端聚合接口后，需要一台机器持续盯着，
 * 避免以后又悄悄长出同类写法。
 *
 * 判据（启发式，宁可多报让人看）：
 *   1. 文件里有 `const X = computed(...)`，块内含 `.filter(` 且随后 `.length`；
 *   2. 模板里 `{{ X }}` 出现在指标带语境附近（前 60 行内出现
 *      stat-strip / stat-card / stat-cell / stat-item / data-tier="m2"）。
 *
 * 用法：
 *   node scripts/audit-kpi-paged.mjs            # 报告模式，列出全部命中
 *   node scripts/audit-kpi-paged.mjs --gate     # 门禁模式：命中即 exit 1
 *   node scripts/audit-kpi-paged.mjs --json     # 机器可读
 *
 * 豁免：脚本内 ALLOWLIST（附理由），豁免表本身也会被打印，避免"悄悄豁免"。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const VIEWS = path.join(ROOT, 'src')
const GATE = process.argv.includes('--gate')
const JSON_OUT = process.argv.includes('--json')

/** 已确认「不是 KPI」或「已登记债务」的命中，必须写清理由与日期。 */
const ALLOWLIST = [
  {
    file: 'src/views/hazard/FieldInspectionPage.vue',
    name: 'stats',
    reason: '任务四格已改 /api/tasks/stats 全量口径；只剩「异常签到」数当前任务的巡检记录（非全库概念）',
  },
  {
    file: 'src/views/data/DataSyncPage.vue',
    name: 'stats',
    reason: '优先取后端 s.runningTasks/pausedTasks/errorTasks，filter 只是后端缺字段时的兜底',
  },
  {
    file: 'src/views/data/DataSourcesPage.vue',
    name: 'stats',
    reason: '数据源是一次性全量列表（GET /datasources 不分页），list.length 即全量',
  },
  {
    file: 'src/views/system/PersonnelManagePage.vue',
    name: 'STATS',
    debt: true,
    reason: 'DEBT-KPI-PAGED-PERSONNEL：人员列表分页，5 格应改后端聚合；B1 批次统一处理',
  },
  {
    file: 'src/views/warning/ResourceDispatchPage.vue',
    name: 'stats',
    debt: true,
    reason: 'DEBT-KPI-PAGED-RESOURCE：资源列表 size=50 分页，4 格应改后端聚合；B1 批次统一处理',
  },
  {
    file: 'src/views/ai/AiResultsPage.vue',
    name: 'evaluatedCount',
    debt: true,
    reason: 'DEBT-KPI-PAGED-AI-RESULTS：B1 剩余 4 页之一，本轮按用户要求不动',
  },
  {
    file: 'src/views/ai/AiResultsPage.vue',
    name: 'highConfidenceCount',
    debt: true,
    reason: 'DEBT-KPI-PAGED-AI-RESULTS：B1 剩余 4 页之一，本轮按用户要求不动',
  },
  {
    file: 'src/views/ai/AiResultsPage.vue',
    name: 'highScoreCount',
    debt: true,
    reason: 'DEBT-KPI-PAGED-AI-RESULTS：B1 剩余 4 页之一，本轮按用户要求不动',
  },
]

/** 命中名必须像「计数」，避免把 SVG 几何、进度百分比当成 KPI。 */
const NAME_PATTERN = /count|stats|kpi|total|pending|done|sum/i

const STAT_CONTEXT = /stat-strip|stat-card|stat-cell|stat-item|data-tier="m2"|kpi/i

function listVue(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      listVue(full, out)
    } else if (entry.name.endsWith('.vue')) {
      out.push(full)
    }
  }
  return out
}

/** 从 `const name = computed(` 起，用括号配平截出表达式块。 */
function extractComputed(source, startIndex) {
  let depth = 0
  let i = startIndex
  for (; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return source.slice(startIndex, i + 1)
    }
  }
  return source.slice(startIndex)
}

const files = listVue(VIEWS)
const hits = []

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8')
  const scriptEnd = source.indexOf('</script>')
  const script = scriptEnd > 0 ? source.slice(0, scriptEnd) : source
  const template = scriptEnd > 0 ? source.slice(scriptEnd) : ''

  const re = /const\s+([A-Za-z_$][\w$]*)\s*=\s*computed\s*\(/g
  let match
  while ((match = re.exec(script))) {
    const name = match[1]
    if (!NAME_PATTERN.test(name)) continue
    const block = extractComputed(script, re.lastIndex - 1)
    if (!/\.filter\(/.test(block) || !/\.length/.test(block)) continue

    const usage = new RegExp(`\\{\\{[^}]*\\b${name}\\b[^}]*\\}\\}`).exec(template)
    if (!usage) continue
    const before = template.slice(Math.max(0, usage.index - 60 * 40), usage.index)
    if (!STAT_CONTEXT.test(before)) continue

    hits.push({
      file: path.relative(ROOT, file).replace(/\\/g, '/'),
      name,
      line: script.slice(0, match.index).split('\n').length,
    })
  }
}

const allowed = (hit) => ALLOWLIST.some((a) => a.file === hit.file && a.name === hit.name)
const unlisted = hits.filter((h) => !allowed(h))

if (JSON_OUT) {
  console.log(JSON.stringify({ hits, unlisted, allowed: ALLOWLIST }, null, 2))
} else {
  console.log('═══ 指标带分页数组统计扫描 ═══')
  console.log(`  扫描 .vue 文件        ${files.length}`)
  console.log(`  命中（computed+filter+length 且用在指标带）  ${hits.length}`)
  for (const hit of hits) {
    console.log(`  ${hit.file}:${hit.line}  ${hit.name}${allowed(hit) ? '（已豁免）' : ''}`)
  }
  console.log(`  豁免表 ${ALLOWLIST.length} 条，其中命中 ${ALLOWLIST.filter((a) => hits.some((h) => h.file === a.file && h.name === a.name)).length} 条`)
  if (unlisted.length === 0) {
    const debt = ALLOWLIST.filter(
      (a) => a.debt && hits.some((h) => h.file === a.file && h.name === a.name),
    ).length
    console.log(`\n✅ 无未登记命中；豁免 ${ALLOWLIST.length} 条，其中登记债务 ${debt} 条（缘由见 --json）`)
  } else {
    console.log(`\n❌ 仍有 ${unlisted.length} 处未处理：`)
    for (const hit of unlisted) console.log(`   - ${hit.file}:${hit.line} ${hit.name}`)
  }
}

if (GATE && unlisted.length > 0) process.exit(1)
process.exit(0)
