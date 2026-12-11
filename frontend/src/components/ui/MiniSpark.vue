<script setup>
/**
 * MiniSpark —— 构图层 v1 的迷你趋势图（内联 SVG，无第三方依赖）
 *
 * 用法：
 *   <MiniSpark :points="[12, 18, 9, 22]" tone="brand" />
 *   <MiniSpark :points="series" />      <!-- 颜色由父级 color 令牌决定 -->
 *
 * 规则：
 *   · 88×28 内联折线，stroke: currentColor、2px、圆头圆角；颜色由父级
 *     `color`（语义令牌）给出，本组件不写死任何色值；
 *   · 空数组（或不足 2 点）渲染一条 1px 基线，保持占位高度稳定；
 *   · 纯展示，无交互；不参与数据逻辑。
 */
import { computed } from 'vue'

const props = defineProps({
  /** 趋势序列（number[]）；空数组渲染基线 */
  points: {
    type: Array,
    default: () => [],
  },
  /** 可选语义色调：brand / warn / danger / muted（映射到既有 --c-* 令牌） */
  tone: {
    type: String,
    default: '',
  },
})

const VIEW_W = 88
const VIEW_H = 28

const numericPoints = computed(() =>
  (props.points ?? []).map((v) => Number(v)).filter((v) => Number.isFinite(v))
)

const polyline = computed(() => {
  const values = numericPoints.value
  if (values.length < 2) return ''
  const max = Math.max(...values)
  const min = Math.min(...values)
  const range = Math.max(max - min, 1)
  const step = VIEW_W / (values.length - 1)
  return values
    .map((v, i) => {
      const x = i * step
      const y = VIEW_H - ((v - min) / range) * VIEW_H
      return `${x.toFixed(2)},${y.toFixed(2)}`
    })
    .join(' ')
})

const hasLine = computed(() => polyline.value !== '')
</script>

<template>
  <svg
    class="mini-spark"
    :class="tone ? `mini-spark--${tone}` : undefined"
    :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
    preserveAspectRatio="none"
    role="img"
    aria-label="迷你趋势"
  >
    <line
      v-if="!hasLine"
      class="mini-spark-baseline"
      x1="0"
      :y1="VIEW_H - 1"
      :x2="VIEW_W"
      :y2="VIEW_H - 1"
    />
    <polyline
      v-else
      class="mini-spark-line"
      :points="polyline"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>

<style scoped>
.mini-spark {
  display: block;
  width: 88px;
  height: 28px;
  flex: 0 0 auto;
  overflow: visible;
}

.mini-spark-baseline {
  stroke: currentcolor;
  stroke-width: 1;
  opacity: 0.35;
}

/* tone 只做语义映射，颜色全部走既有 --c-* 令牌（页面未开玻璃皮肤，不得用 --mat/--amb） */
.mini-spark--brand {
  color: var(--c-brand);
}

.mini-spark--warn {
  color: var(--c-warning-ink);
}

.mini-spark--danger {
  color: var(--c-danger-ink);
}

.mini-spark--muted {
  color: var(--c-text-3-ink);
}
</style>
