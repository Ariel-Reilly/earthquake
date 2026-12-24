<script setup>
/**
 * 地图上的活跃预警灾害点标记。
 * 视觉参考：红色三角感叹号 + 四角取景框；按预警等级着色，并做低幅脉冲提示。
 * 锚点约定：标记根节点以「三角图标中心」对齐父级 left/top（内部已偏移半格）。
 */
import { computed } from 'vue'

const props = defineProps({
  severity: { type: String, default: 'critical' },
  name: { type: String, default: '' },
  sub: { type: String, default: '' },
  count: { type: Number, default: 1 },
  compact: { type: Boolean, default: false },
})

const emit = defineEmits(['select'])

const tone = computed(() => {
  const allowed = ['critical', 'warning', 'caution', 'info']
  return allowed.includes(props.severity) ? props.severity : 'critical'
})

const title = computed(() => [props.name, props.sub].filter(Boolean).join(' · '))
</script>

<template>
  <button
    type="button"
    class="ham"
    :class="[`ham--${tone}`, { 'ham--compact': compact }]"
    :title="title"
    :aria-label="title || '灾害预警点'"
    @click.stop="emit('select')"
  >
    <span class="ham-box" aria-hidden="true">
      <i class="ham-ping"></i>
      <i class="ham-corner ham-corner-tl"></i>
      <i class="ham-corner ham-corner-tr"></i>
      <i class="ham-corner ham-corner-bl"></i>
      <i class="ham-corner ham-corner-br"></i>
      <svg class="ham-tri" viewBox="0 0 40 40">
        <path d="M20 4.2 37.6 36.6H2.4Z" class="ham-tri-fill" />
        <path d="M20 5.4 36.2 35.4H3.8" class="ham-tri-stroke" />
        <rect x="18.3" y="14" width="3.4" height="11.2" rx="1.7" class="ham-ex" />
        <circle cx="20" cy="29.2" r="2" class="ham-ex" />
      </svg>
    </span>
    <span v-if="name" class="ham-label">
      <b>{{ name }}</b>
      <s v-if="sub">{{ sub }}</s>
    </span>
    <span v-if="count > 1" class="ham-count">×{{ count }}</span>
  </button>
</template>

<style scoped>
.ham {
  --ham-color: #ff3b30;
  --ham-rgb: 255, 59, 48;

  position: relative;
  display: inline-flex;
  gap: 9px;
  align-items: center;
  padding: 0;
  font-family: inherit;
  color: #fff;
  text-align: left;
  cursor: pointer;
  background: none;
  border: 0;
  transform: translate(-23px, -23px);
}

.ham--warning {
  --ham-color: #ff7a2f;
  --ham-rgb: 255, 122, 47;
}

.ham--caution {
  --ham-color: #ffc542;
  --ham-rgb: 255, 197, 66;
}

.ham--info {
  --ham-color: #62b8ff;
  --ham-rgb: 98, 184, 255;
}

.ham--compact {
  transform: translate(-18px, -18px);
}

.ham:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 4px;
  border-radius: 4px;
}

.ham-box {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 46px;
  height: 46px;
  filter: drop-shadow(0 0 7px rgba(var(--ham-rgb), 0.62));
}

.ham--compact .ham-box {
  width: 38px;
  height: 38px;
  filter: drop-shadow(0 0 2px rgb(0 0 0 / 90%)) drop-shadow(0 0 8px rgba(var(--ham-rgb), 0.72));
}

/* 多条预警密集时只显示三角取景框，悬停/聚焦再展开名称，避免标签互相压盖 */
.ham--compact .ham-label {
  position: absolute;
  top: 50%;
  left: 42px;
  z-index: 5;
  pointer-events: none;
  opacity: 0;
  transform: translateY(-50%) translateX(-4px);
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.ham--compact:hover .ham-label,
.ham--compact:focus-visible .ham-label {
  opacity: 1;
  transform: translateY(-50%) translateX(0);
}

.ham-ping {
  position: absolute;
  inset: 2px;
  pointer-events: none;
  background: radial-gradient(circle, rgba(var(--ham-rgb), 0.34) 0%, rgba(var(--ham-rgb), 0) 68%);
  border-radius: 50%;
  animation: ham-ping 1.25s ease-in-out infinite;
}

.ham--info .ham-ping {
  animation-duration: 2.4s;
  opacity: 0.55;
}

.ham-tri {
  position: relative;
  z-index: 2;
  width: 32px;
  height: 32px;
  overflow: visible;
}

.ham--compact .ham-tri {
  width: 24px;
  height: 24px;
}

.ham-tri-fill {
  fill: var(--ham-color);
  filter: drop-shadow(0 1px 2px rgb(0 0 0 / 85%));
  transform-origin: 20px 24px;
  animation: ham-tri-beat 1.25s ease-in-out infinite;
}

.ham--info .ham-tri-fill {
  animation: none;
}

.ham-tri-stroke {
  fill: none;
  stroke: rgb(255 255 255 / 78%);
  stroke-width: 1.3;
  stroke-linejoin: round;
}

.ham-ex {
  fill: #fff;
  filter: drop-shadow(0 1px 1px rgb(0 0 0 / 60%));
}

.ham-corner {
  position: absolute;
  z-index: 1;
  width: 10px;
  height: 10px;
  border: 0 solid var(--ham-color);
  filter: drop-shadow(0 0 3px rgba(var(--ham-rgb), 0.75));
  animation: ham-bracket 1.25s ease-in-out infinite;
}

.ham--info .ham-corner {
  animation: none;
  opacity: 0.8;
}

.ham-corner-tl {
  top: 0;
  left: 0;
  border-top-width: 2px;
  border-left-width: 2px;
}

.ham-corner-tr {
  top: 0;
  right: 0;
  border-top-width: 2px;
  border-right-width: 2px;
  animation-delay: 0.08s;
}

.ham-corner-bl {
  bottom: 0;
  left: 0;
  border-bottom-width: 2px;
  border-left-width: 2px;
  animation-delay: 0.16s;
}

.ham-corner-br {
  right: 0;
  bottom: 0;
  border-right-width: 2px;
  border-bottom-width: 2px;
  animation-delay: 0.24s;
}

.ham-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 230px;
  padding: 4px 9px 5px 8px;
  background: linear-gradient(90deg, rgb(6 9 12 / 88%) 0%, rgb(6 9 12 / 54%) 100%);
  border-left: 2px solid var(--ham-color);
  border-radius: 0 5px 5px 0;
  backdrop-filter: blur(4px);
}

.ham-label b {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  color: #fff;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 1px 3px #000;
}

.ham-label s {
  overflow: hidden;
  font-size: 11px;
  line-height: 1.35;
  color: rgb(255 255 255 / 82%);
  text-decoration: none;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 1px 3px #000;
}

.ham-count {
  position: absolute;
  top: -8px;
  left: 32px;
  z-index: 3;
  padding: 1px 5px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.5;
  color: #fff;
  background: var(--ham-color);
  border-radius: 999px;
  box-shadow: 0 0 8px rgba(var(--ham-rgb), 0.55);
}

@keyframes ham-ping {
  0%,
  100% {
    opacity: 0.55;
    transform: scale(0.82);
  }

  50% {
    opacity: 1;
    transform: scale(1.16);
  }
}

@keyframes ham-bracket {
  0%,
  100% {
    opacity: 0.72;
    transform: scale(0.96);
  }

  50% {
    opacity: 1;
    transform: scale(1.06);
  }
}

@keyframes ham-tri-beat {
  0%,
  100% {
    filter: drop-shadow(0 1px 2px rgb(0 0 0 / 85%)) drop-shadow(0 0 1px rgba(var(--ham-rgb), 0.2));
    transform: scale(1);
  }

  50% {
    filter: drop-shadow(0 1px 2px rgb(0 0 0 / 85%)) drop-shadow(0 0 7px rgba(var(--ham-rgb), 0.85));
    transform: scale(1.05);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ham-ping,
  .ham-tri-fill,
  .ham-corner {
    animation: none;
  }
}
</style>