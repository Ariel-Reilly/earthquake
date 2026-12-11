<script setup>
/**
 * 开发专用：**实际生效材质** 计算式审计（非业务页，仅 DEV 门控）。
 * 地址：/__dev/material-audit?target=/dashboard/devices
 *
 * 判定口径（人类裁定 · 口径澄清 1/2/3）：
 *   1) 实际生效材质 = computed background-color 非 transparent 且 border-radius 非 0，
 *      且未被自身/祖先的 .is-bare / .is-group 扣除（统计渲染结果，不数类名）。
 *   2) 回退承诺：同一 DOM 上抓 skin-on 四项，再移除 data-skin 抓 skin-off 四项，输出对比表。
 *   3) 点阵计数 = 实际渲染出点阵的实例数（.ai-health-matrix.is-matrix），
 *      文本回落 = .ai-health-matrix.is-text。
 *
 * 输出：JSON 写入 <pre id="audit-out">，供 chrome --headless --dump-dom 抓取。
 */
import { onMounted, ref } from 'vue'

const frame = ref(null)
const out = ref('{"status":"loading"}')
const target = new URLSearchParams(location.search).get('target') || '/dashboard'

const SELECTOR = [
  '[data-tier]',
  '.stat-strip',
  '.device-rows',
  '.fip-rows',
  '.panel',
  '.g-card',
  '.g-card--thin',
  '.g-card--thick',
  '.g-hud',
  '.g-tile',
  '.stat-card',
  '.kpi-card',
  '.metric-card',
  '.chart-card',
  '.ref-panel',
  '.system-panel',
  '.warning-panel',
  '.modal-card',
].join(',')

const PROBE = '.panel, .g-card, .system-panel'

function excludedByBareOrGroup(el) {
  let node = el
  while (node && node.nodeType === 1) {
    if (node.classList?.contains('is-bare') || node.classList?.contains('is-group')) return true
    node = node.parentElement
  }
  return false
}

function fourStyle(win, el) {
  const cs = win.getComputedStyle(el)
  return {
    background: cs.backgroundColor,
    borderColor: cs.borderTopColor,
    boxShadow: cs.boxShadow,
    radius: cs.borderTopLeftRadius,
  }
}

function auditDoc(doc, win) {
  const rows = []
  for (const el of doc.querySelectorAll(SELECTOR)) {
    const cs = win.getComputedStyle(el)
    const bg = cs.backgroundColor
    const radiusTop = parseFloat(cs.borderTopLeftRadius) || 0
    const transparent = bg === 'transparent' || /rgba?\([^)]*,\s*0(\.0+)?\s*\)/.test(bg)
    const excluded = excludedByBareOrGroup(el)
    const tierRaw = el.getAttribute?.('data-tier')?.trim().toLowerCase() ?? ''
    const tier = ['m2', 'm1', 'm4', 'm5'].includes(tierRaw) ? tierRaw : 'legacy'
    rows.push({
      tag: el.tagName.toLowerCase(),
      cls: String(el.className),
      tier,
      marked: tier !== 'legacy',
      bg,
      radius: radiusTop,
      excluded,
      material: Boolean(!transparent && radiusTop > 0 && !excluded),
    })
  }
  const material = rows.filter((r) => r.material)
  return {
    totalCandidates: rows.length,
    // M2 预算口径：标记 m2 + 未标记的旧材质元素；m1/m4/m5 单独统计，不计入 M2。
    materialCount: material.filter((r) => r.tier === 'm2' || r.tier === 'legacy').length,
    tierCounts: {
      m2: material.filter((r) => r.tier === 'm2').length,
      m1: material.filter((r) => r.tier === 'm1').length,
      m4: material.filter((r) => r.tier === 'm4').length,
      m5: material.filter((r) => r.tier === 'm5').length,
      unmarked: material.filter((r) => !r.marked).length,
    },
    // 双验证：标记了却没算出材质 / 没标记却算出材质，均需人工复核
    markerMismatch: rows
      .filter((r) => (r.marked && !r.material && r.tier === 'm2') || (!r.marked && r.material))
      .map((r) => ({ tag: r.tag, cls: r.cls, tier: r.tier, bg: r.bg, radius: r.radius })),
    excludedCount: rows.filter((r) => r.excluded).length,
    materialRows: material,
  }
}

onMounted(() => {
  const f = frame.value
  if (!f) return
  f.addEventListener('load', () => {
    setTimeout(() => {
      try {
        const doc = f.contentDocument
        const win = f.contentWindow
        const base = auditDoc(doc, win)

        // 口径 3：点阵实际渲染 vs 文本回落
        const matrixRendered = doc.querySelectorAll('.ai-health-matrix.is-matrix').length
        const textFallback = doc.querySelectorAll('.ai-health-matrix.is-text').length

        // 必修 1：指标带数值字号/高度
        const stripValues = [...doc.querySelectorAll('.stat-strip .stat-value')].map((el) => {
          const cs = win.getComputedStyle(el)
          return { fontSize: cs.fontSize, height: el.getBoundingClientRect().height.toFixed(1) }
        })

        // 口径 2：skin on/off 四项对比（同一 DOM）
        const probe = doc.querySelector(PROBE)
        const skinOn = probe ? fourStyle(win, probe) : null
        const skinBefore = doc.documentElement.getAttribute('data-skin')
        doc.documentElement.removeAttribute('data-skin')
        // 强制样式重算
        void doc.body.offsetHeight
        const skinOff = probe ? fourStyle(win, probe) : null
        if (skinBefore) doc.documentElement.setAttribute('data-skin', skinBefore)

        out.value = JSON.stringify(
          {
            status: 'done',
            page: doc.location?.pathname ?? target,
            skin: skinBefore,
            materialCount: base.materialCount,
            totalCandidates: base.totalCandidates,
            excludedCount: base.excludedCount,
            tierCounts: base.tierCounts,
            markerMismatch: base.markerMismatch,
            dotMatrixRendered: matrixRendered,
            matrixTextFallback: textFallback,
            stripValues,
            revertTable: { skinOn, skinOff },
            materialRows: base.materialRows,
          },
          null,
          1,
        )
      } catch (error) {
        out.value = JSON.stringify({ status: 'error', message: String(error) })
      }
    }, 3000)
  })
})
</script>

<template>
  <div class="audit">
    <pre id="audit-out">{{ out }}</pre>
    <iframe ref="frame" :src="target" title="audit target" />
  </div>
</template>

<style scoped>
.audit iframe {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  border: 0;
  opacity: 0.02;
  pointer-events: none;
}

#audit-out {
  position: relative;
  z-index: 1;
  margin: 0;
  padding: 24px;
  font: 12px/1.5 ui-monospace, monospace;
  white-space: pre-wrap;
}
</style>
