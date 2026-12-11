<script setup>
/**
 * OnlineRateBar —— 在线率微条（Phase 2）
 * 规格：20×8 视口，轨道 + 进度条；进度 currentColor、轨道 alpha 阶梯。
 * 回落：value 为空/非法时只渲染轨道（不破图），aria-label 说明无数据。
 */
import { computed } from 'vue'

const props = defineProps({
  value: { type: [Number, String], default: null },
  label: { type: String, default: '在线率' },
})

const percent = computed(() => {
  const n = Number(props.value)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null
})
const hasData = computed(() => percent.value !== null)
</script>

<template>
  <svg
    class="online-rate-bar"
    width="20"
    height="8"
    viewBox="0 0 20 8"
    role="img"
    :aria-label="hasData ? `${label} ${Math.round(percent)}%` : `${label}无数据`"
  >
    <rect x="0" y="2" width="20" height="4" rx="2" fill="currentColor" opacity="0.15" />
    <rect
      v-if="hasData"
      x="0"
      y="2"
      :width="(20 * percent) / 100"
      height="4"
      rx="2"
      fill="currentColor"
    />
  </svg>
</template>

<style scoped>
.online-rate-bar {
  display: inline-block;
  flex: 0 0 auto;
  vertical-align: -0.15em;
  border: 0 solid var(--c-border-2);
}
</style>
