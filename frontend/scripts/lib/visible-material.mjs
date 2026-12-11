/**
 * visible-material.mjs —— 口径校准诊断库（§12.4，人工抽检辅助）
 *
 * 只读：列出某页所有材质候选元素（data-tier=m2 + 未标记旧类名兜底）的行号、
 * 类名、所在 v-if/v-else-if/v-else 分支标记，供人工判断「同一时刻实际可见」数。
 *
 * 不自动下结论：静态脚本无法知道运行时条件，可见数由人根据分支语义判定后写入报告。
 * 这么做的依据：SettingsPage 5 个 settings-panel 是 v-if/v-else-if 互斥 tab，
 * 模板数=5、同一时刻可见=1，自动启发式会误判，必须人工核对。
 */
import { readFileSync } from 'node:fs'
import { scanPage } from './card-scan.mjs'

/** 返回候选元素明细：行号、类名、tier、是否去材质、最近的上游分支标记。 */
export function candidatesWithContext(file) {
  const page = scanPage(file)
  const text = readFileSync(file, 'utf8')
  const tm = /<template[^>]*>([\s\S]*)<\/template>/i.exec(text)
  const template = tm ? tm[1] : ''
  const lines = template.split('\n')

  // 记录每个出现 v-if/v-else-if/v-else 的行号与文本
  const branchLines = []
  lines.forEach((l, i) => {
    if (/v-else-if|v-else\b|v-if(?!=)/.test(l)) {
      branchLines.push({ line: i + 1, text: l.trim().slice(0, 140) })
    }
  })

  const candidates = page.materialElements
    .filter((e) => e.material && (e.tier === 'm2' || e.tier === 'legacy'))
    .map((e) => {
      const line = template.slice(0, e.index).split('\n').length
      // 向上找最近的分支标记（<=6 行内），作为该候选的互斥上下文线索
      const upstream = branchLines.filter((b) => b.line <= line && line - b.line <= 8).slice(-1)[0]
      return {
        line,
        tag: e.tag,
        classes: e.classes.join(' '),
        tier: e.tier,
        marked: e.marked,
        branch: upstream ? `L${upstream.line} ${upstream.text}` : '—',
      }
    })
    .sort((a, b) => a.line - b.line)

  return {
    file,
    rel: page.rel,
    scriptCount: candidates.length,
    branchCount: branchLines.length,
    candidates,
    branchLines,
  }
}
