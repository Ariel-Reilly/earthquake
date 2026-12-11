<script setup>
/**
 * 开发专用：批量「实际生效材质」审计（DEV 门控）。
 * 地址：/__dev/material-audit-batch?targets=/dashboard/devices,/dashboard,...
 * 顺序加载 iframe，逐页跑完写入 <pre id="audit-out"> 的 JSON 数组（只保留计数与关键指标）。
 */
import { onMounted, ref } from 'vue'

const frame = ref(null)
const out = ref('{"status":"loading"}')
const targets = (
  new URLSearchParams(location.search).get('targets') || '/dashboard'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const SELECTOR = [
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
].join(',')

const PROBE = '.panel, .g-card, .system-panel'

function excluded(el) {
  let n = el
  while (n && n.nodeType === 1) {
    if (n.classList?.contains('is-bare') || n.classList?.contains('is-group')) return true
    n = n.parentElement
  }
  return false
}

function fourStyle(win, el) {
  const cs = win.getComputedStyle(el)
  return {
    bg: cs.backgroundColor,
    border: cs.borderTopColor,
    shadow: cs.boxShadow === 'none' ? 'none' : 'set',
    radius: cs.borderTopLeftRadius,
  }
}

function auditDoc(doc, win) {
  let material = 0
  let excludedCount = 0
  for (const el of doc.querySelectorAll(SELECTOR)) {
    const cs = win.getComputedStyle(el)
    const bg = cs.backgroundColor
    const radius = parseFloat(cs.borderTopLeftRadius) || 0
    const transparent = bg === 'transparent' || /rgba?\([^)]*,\s*0(\.0+)?\s*\)/.test(bg)
    if (excluded(el)) {
      excludedCount += 1
      continue
    }
    if (!transparent && radius > 0) material += 1
  }
  const probe = doc.querySelector(PROBE)
  const skinOn = probe ? fourStyle(win, probe) : null
  const had = doc.documentElement.getAttribute('data-skin')
  doc.documentElement.removeAttribute('data-skin')
  void doc.body.offsetHeight
  const skinOff = probe ? fourStyle(win, probe) : null
  if (had) doc.documentElement.setAttribute('data-skin', had)
  const dv = doc.querySelector('.stat-strip .stat-value')
  const dvCs = dv ? win.getComputedStyle(dv) : null
  return {
    page: doc.location.pathname,
    skin: had,
    material,
    excludedCount,
    dotMatrixRendered: doc.querySelectorAll('.ai-health-matrix.is-matrix').length,
    matrixTextFallback: doc.querySelectorAll('.ai-health-matrix.is-text').length,
    kpiValue: dvCs ? { fontSize: dvCs.fontSize, height: dv.getBoundingClientRect().height.toFixed(1) } : null,
    skinOn,
    skinOff,
  }
}

onMounted(() => {
  const results = []
  let index = 0
  const f = frame.value
  const step = () => {
    if (index >= targets.length) {
      const lines = results.map((r) =>
        r.error
          ? `${r.page} | ERROR ${r.error}`
          : [
              r.page,
              `M2=${r.material}`,
              `excl=${r.excludedCount}`,
              `matrix=${r.dotMatrixRendered}`,
              `text=${r.matrixTextFallback}`,
              `rOn=${r.skinOn?.radius ?? '-'}`,
              `rOff=${r.skinOff?.radius ?? '-'}`,
              `kpi=${r.kpiValue?.fontSize ?? '-'}`,
            ].join(' | '),
      )
      out.value = `status=done pages=${results.length}\n${lines.join('\n')}`
      return
    }
    const target = targets[index]
    const onload = () => {
      setTimeout(() => {
        try {
          const doc = f.contentDocument
          results.push(auditDoc(doc, f.contentWindow))
        } catch (error) {
          results.push({ page: target, error: String(error) })
        }
        index += 1
        step()
      }, 2800)
    }
    f.addEventListener('load', onload, { once: true })
    f.src = target
  }
  if (f) step()
})
</script>

<template>
  <div>
    <pre id="audit-out">{{ out }}</pre>
    <iframe ref="frame" title="audit batch" />
  </div>
</template>

<style scoped>
iframe {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  border: 0;
  opacity: 0.01;
  pointer-events: none;
}

#audit-out {
  position: relative;
  z-index: 1;
  margin: 0;
  padding: 16px;
  font: 11px/1.35 ui-monospace, monospace;
  white-space: pre-wrap;
}
</style>
