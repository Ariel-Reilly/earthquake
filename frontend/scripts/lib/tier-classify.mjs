/**
 * tier-classify.mjs —— 把页面按「材质候选落入互斥分支的程度」分档（§12.4）
 * 依据：同一判别变量（如 activeTab / currentTab / loadError）下出现多个互斥取值的候选，
 *       这些候选不会同时可见 → 高互斥密度。
 * 纯静态、可复跑；只输出分档与计数，不下最终可见数结论（可见数由人工抽检比值回灌）。
 */
import { readFileSync } from 'node:fs'
import { scanPage } from './card-scan.mjs'

/** 从已解包的 v-if 表达式提取判别变量（如 activeTab === 'x' → activeTab） */
function discriminatorOf(expr) {
  if (!expr) return null
  const d = expr.match(/^\s*([\w.]+)\s*(?:===|==|!==|!=)/)
  if (d) return d[1]
  if (/^\s*[a-zA-Z_]\w*\s*$/.test(expr)) return expr.trim()
  return null
}

/** 返回页面分档：高/中/低 + 互斥组统计 */
export function classifyPage(file) {
  const page = scanPage(file)
  const text = readFileSync(file, 'utf8')
  const tm = /<template[^>]*>([\s\S]*)<\/template>/i.exec(text)
  const template = tm ? tm[1] : ''
  const lines = template.split('\n')

  const branchAt = new Map() // line -> {disc, expr}
  lines.forEach((l, i) => {
    const m = l.match(/v-(else-if|if)="([^"]+)"/)
    if (m) branchAt.set(i + 1, { disc: discriminatorOf(m[2]), expr: m[2], kind: m[1] })
  })

  const candidates = page.materialElements.filter((e) => e.material && (e.tier === 'm2' || e.tier === 'legacy'))
  const groups = new Map() // discriminator -> Set(expr)
  let inBranch = 0
  for (const e of candidates) {
    const line = template.slice(0, e.index).split('\n').length
    // 向上找最近的分支行（<=10 行）
    let found = null
    for (let l = line; l >= Math.max(1, line - 10); l--) {
      if (branchAt.has(l)) { found = branchAt.get(l); break }
    }
    if (found?.disc) {
      inBranch++
      if (!groups.has(found.disc)) groups.set(found.disc, new Set())
      groups.get(found.disc).add(found.expr)
    }
  }

  // 强互斥判别变量（tab/step/phase 切换）才会让材质卡真正不会同时可见；
  // 弱判别变量（loading / *Error / 单个对象）通常只影响错误态或单一卡片，正常态仍全可见。
  const STRONG = /^(?:activeTab|currentTab|tab|phase|step|activeStep|view|mode)$/i
  const strongGroups = [...groups.entries()].filter(([d]) => STRONG.test(d))
  const hasMulti = strongGroups.some(([, s]) => s.size >= 2)
  const strongCandidates = strongGroups.reduce((a, [, s]) => a + s.size, 0)
  let tier = '低'
  if (hasMulti) tier = '高'
  else if (strongGroups.length) tier = '中'
  return {
    rel: page.rel,
    scriptCount: candidates.length,
    tier,
    inBranch,
    strongCandidates,
    discriminators: [...groups.entries()].map(([d, s]) => `${d}:${s.size}`),
  }
}
