<script setup>
/**
 * BatteryRing —— 电量环形数据图形（Phase 2）
 * 规格：20×20 视口，圆环 r=8、线宽 2px；激活 currentColor，轨道用 alpha 阶梯。
 * 回落：value 为空/非法时显示虚线低透明环（不破图），aria-label 说明无数据。
 */
import { computed } from 'vue'

const props = defineProps({
  value: { type: [Number, String], default: null },
  label: { type: String, default: '电量' },
})

const percent = computed(() => {
  const n = Number(props.value)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null
})
const hasData = computed(() => percent.value !== null)
const radius = 8
const circumference = 2 * Math.PI * radius
const dash = computed(() => (hasData.value ? (circumference * percent.value) / 100 : 0))
</script>

<template>
  <svg
    class="battery-ring"
    width="20"
    height="20"
    viewBox="0 0 20 20"
    role="img"
    :aria-label="hasData ? `${label} ${Math.round(percent)}%` : `${label}无数据`"
  >
    <circle
      cx="10"
      cy="10"
      :r="radius"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      opacity="0.18"
      :stroke-dasharray="hasData ? undefined : '2 2'"
    />
    <circle
      v-if="hasData"
      cx="10"
      cy="10"
      :r="radius"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      :stroke-dasharray="`${dash} ${circumference}`"
      transform="rotate(-90 10 10)"
    />
  </svg>
</template>

<style scoped>
.battery-ring {
  display: inline-block;
  flex: 0 0 auto;
  vertical-align: -0.15em;
  border: 0 solid var(--c-border-2);
}
</style>
