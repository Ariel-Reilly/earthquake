<script setup>
/**
 * AiHealthMatrix —— AI 健康分点阵数字（Phase 2-A 尺寸自适应版）
 *
 * 规格（点阵分支）：5 列 × 7 行点阵、圆点半径 0.36、节距 1 单位；激活 currentColor、未激活透明。
 * 尺寸分支（组件内部用 ResizeObserver 判断，**不暴露 mode/fallback prop**）：
 *   · 渲染宽 ≥24px：点阵；字形支持 0–9、`.`、`/`（用于 39.1/100 形态）。
 *   · 渲染宽 <24px：自动回落 `tabular-nums` 文本（3×5 点阵无法容纳小数点与斜杠，故删除该方案）。
 *   · value 为空/非法：点阵分支渲染 0.15 占位点阵；文本分支渲染 `--`；均不空白、不破图。
 *
 * 选型说明：用 ResizeObserver 读组件自身渲染宽度，与外部布局解耦；阈值 24px 与 §10 尺寸阶梯一致。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps({
  /** 分数，支持 number 或 '39.1/100' 这类文本形态 */
  value: { type: [Number, String], default: null },
  label: { type: String, default: 'AI 健康分' },
})

const root = ref(null)
const width = ref(0)
let observer = null

onMounted(() => {
  if (!root.value) return
  width.value = root.value.getBoundingClientRect().width || root.value.clientWidth || 0
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? 0
      if (w > 0) width.value = w
    })
    observer.observe(root.value)
  } else if (!width.value) {
    width.value = 24
  }
})
onBeforeUnmount(() => observer?.disconnect())

const text = computed(() => {
  if (typeof props.value === 'string') return props.value.trim() || '--'
  const n = Number(props.value)
  return Number.isFinite(n) ? (n / 100).toFixed(1) + '/100' : '--'
})
const hasData = computed(() => text.value !== '--')
// Phase 2-C：阈值 32px；<32px 一律文本。点阵只做放大呈现，旁边必须并排完整文本。
const isMatrix = computed(() => width.value >= 32)

// 点阵只显示两位整数分（0–99）：8 字符全画在 24–32px 宽度里点距会小于 0.3px 而"看似空白"；
// 完整 39.1/100 由 aria-label 与 <24px 的文本分支承载。
const matrixText = computed(() => {
  if (!hasData.value) return null
  const m = /-?\d+(?:\.\d+)?/.exec(text.value)
  const n = m ? Math.round(Number(m[0])) : 0
  return String(Math.max(0, Math.min(99, n)))
})

// 5×7 点阵字形（数字；保留 . / - 以便扩展）
const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
}

const RADIUS = 0.36
const PITCH = 1
const matrix = computed(() => {
  const chars = matrixText.value ? [...matrixText.value] : []
  const widthUnits = Math.max(chars.length * 6 - 1, 5)
  const dots = []
  if (!hasData.value) {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) dots.push({ cx: x, cy: y, on: false })
    return { widthUnits: 5, dots }
  }
  chars.forEach((ch, di) => {
    const glyph = FONT[ch] ?? FONT['-']
    glyph.forEach((line, gy) => {
      line.split('').forEach((bit, gx) => {
        if (bit === '1') dots.push({ cx: di * 6 + gx, cy: gy, on: true })
      })
    })
  })
  return { widthUnits, dots }
})
</script>

<template>
  <span
    ref="root"
    class="ai-health-matrix"
    :class="{ 'is-matrix': isMatrix, 'is-text': !isMatrix }"
    role="img"
    :aria-label="`${label} ${text}`"
  >
    <svg
      v-if="isMatrix"
      :width="width || 32"
      :height="((width || 32) * 7) / Math.max(matrix.widthUnits, 1)"
      :viewBox="`0 0 ${matrix.widthUnits} 7`"
      aria-hidden="true"
    >
      <circle
        v-for="(d, i) in matrix.dots"
        :key="i"
        :cx="d.cx + RADIUS + 0.14"
        :cy="d.cy + RADIUS + 0.14"
        :r="RADIUS"
        fill="currentColor"
        :opacity="hasData ? 1 : 0.15"
        :visibility="hasData && !d.on ? 'hidden' : 'visible'"
      />
    </svg>
    <span v-if="isMatrix" class="ai-health-matrix__value">{{ text }}</span>
    <span v-else class="ai-health-matrix__text">{{ text }}</span>
  </span>
</template>

<style scoped>
.ai-health-matrix {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  color: inherit;
  border: 0 solid var(--c-border-2);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.ai-health-matrix__text {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ai-health-matrix__value {
  margin-left: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ai-health-matrix svg {
  display: block;
}
</style>
