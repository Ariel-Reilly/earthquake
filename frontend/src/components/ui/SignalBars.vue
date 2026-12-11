<script setup>
/**
 * SignalBars —— 信号强度数据图形（Phase 2）
 * 规格：3 格强度，20×14 视口；激活 currentColor、未激活 alpha 阶梯。
 * 回落：value 为空/非法时三格全部降为 0.2 不透明度，不出现空白或破图；aria-label 说明无数据。
 */
import { computed } from 'vue'

const props = defineProps({
  value: { type: [Number, String], default: null },
  label: { type: String, default: '信号强度' },
})

const level = computed(() => {
  const n = Number(props.value)
  return Number.isFinite(n) ? Math.max(0, Math.min(3, Math.round(n))) : null
})
const hasData = computed(() => level.value !== null)
const bars = [
  { x: 1, y: 9, h: 4 },
  { x: 7, y: 6, h: 7 },
  { x: 13, y: 3, h: 10 },
]
</script>

<template>
  <svg
    class="signal-bars"
    width="20"
    height="14"
    viewBox="0 0 20 14"
    role="img"
    :aria-label="hasData ? `${label} ${level} 格` : `${label}无数据`"
  >
    <rect
      v-for="(b, i) in bars"
      :key="i"
      :x="b.x"
      :y="b.y"
      :width="4"
      :height="b.h"
      rx="1"
      fill="currentColor"
      :opacity="hasData && i < level ? 1 : 0.2"
    />
  </svg>
</template>

<style scoped>
.signal-bars {
  display: inline-block;
  flex: 0 0 auto;
  vertical-align: -0.15em;
  border: 0 solid var(--c-border-2);
}
</style>
