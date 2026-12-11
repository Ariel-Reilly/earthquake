<script setup>
import { computed, onMounted, ref } from 'vue'
import { getRuntimeMode } from '../../services/dashboardApi'

/**
 * 运行模式徽标（真实数据 / 演示模式）。
 *
 * 两种变体：
 *  - floating：桌面端固定在左下角（压在侧栏上，不占内容区）。
 *  - inline：文档流内的一块，由父级放在滚动内容末尾；窄屏侧栏收起后
 *    左下角会直接压在卡片上，所以 ≤768px 改用这一变体。
 *
 * 两处渲染互斥由 CSS 媒体查询决定（≤768 只显示 inline，>768 只显示 floating），
 * 不用 JS 监听视口，避免 resize 时 DOM 重建。
 */
const props = defineProps({
  variant: {
    type: String,
    default: 'floating',
    validator: (value) => ['floating', 'inline'].includes(value),
  },
})

const runtimeMode = ref('unknown')
/**
 * 数据来源是否为演示数据集（后端 /api/system/health 的 `demo` 字段）。
 * 只有后端确实查到 `source='demo'` 的行才为 true —— 生产库永远不显示这个角标，
 * 也不靠构建期开关冒充。
 */
const demoData = ref(false)

const label = computed(() => {
  if (demoData.value) return '演示数据'
  switch (runtimeMode.value) {
    case 'backend': return '真实数据'
    case 'mock': return '演示模式'
    case 'probing':
    case 'unknown': return '检测中...'
    default: return runtimeMode.value
  }
})

const modeClass = computed(() => {
  if (demoData.value) return 'mode-demo'
  if (runtimeMode.value === 'backend') return 'mode-backend'
  if (runtimeMode.value === 'mock') return 'mode-mock'
  return 'mode-unknown'
})

/** 后端在线时才探测；mock 模式与探测中都不发请求。 */
async function probeDemoData() {
  if (runtimeMode.value !== 'backend') return
  try {
    const base = import.meta.env.VITE_API_BASE_URL || '/api'
    const res = await fetch(`${base}/system/health`)
    if (!res.ok) return
    const payload = await res.json()
    demoData.value = payload?.data?.demo === true
  } catch {
    demoData.value = false
  }
}

onMounted(async () => {
  runtimeMode.value = getRuntimeMode()
  await probeDemoData()
})
</script>

<template>
  <div
    v-if="runtimeMode !== 'unknown'"
    class="runtime-mode-badge"
    :class="[modeClass, `is-${props.variant}`]"
    :title="label"
  >
    <span class="mode-dot"></span>
    <span class="mode-text">{{ label }}</span>
  </div>
</template>

<style scoped>
.runtime-mode-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 5px 12px;
  border-radius: var(--r-pill);
  font-size: 11px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", sans-serif;
  box-shadow: 0 4px 12px rgb(0 0 0 / 12%);
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;
  cursor: default;
  user-select: none;
  backdrop-filter: blur(14px) saturate(180%);
}

.runtime-mode-badge:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgb(0 0 0 / 18%);
}

/* 桌面：固定在左下角，压在侧栏上，不占内容区 */
.runtime-mode-badge.is-floating {
  position: fixed;
  bottom: 14px;
  left: 14px;
  z-index: 9999;
}

/* 窄屏：随内容流排在卡片之后；浮动版隐藏，避免压住卡片。
   下方留白由 .content-body 的 24px padding 提供，这里只补与最后一张卡片的上间距。 */
.runtime-mode-badge.is-inline {
  margin: 14px auto 0;
}

@media (width <= 768px) {
  .runtime-mode-badge.is-floating {
    display: none;
  }
}

@media (width > 768px) {
  .runtime-mode-badge.is-inline {
    display: none;
  }
}

.mode-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  animation: pulse 2s infinite;
}

/* 徽标固定在左下角，浅色主题下会压在深森林绿侧栏上；
   半透明绿底与深绿字叠在深底上仅 1.95:1，因此改为不透明浅底，自带宽高对比 */
.mode-backend {
  background: #e8f5ec;
  color: #1a5c30;
  border: 1px solid rgb(46 139 74 / 32%);
}

.mode-backend .mode-dot {
  background: var(--c-brand);
}

.mode-mock {
  background: #fff4e5;
  color: #8a4500;
  border: 1px solid rgb(255 149 0 / 40%);
}

.mode-mock .mode-dot {
  background: var(--c-warning);
}

/* 演示数据：与「演示模式（后端不可达）」同色系但文案不同 —— 前者是有数据、
   只是数据是造的；后者是根本没连上后端。 */
.mode-demo {
  background: #fff4e5;
  color: #8a4500;
  border: 1px dashed rgb(255 149 0 / 55%);
}

.mode-demo .mode-dot {
  background: var(--c-warning);
}

.mode-unknown {
  background: #f2f2f4;
  color: #4a4a4f;
  border: 1px solid rgb(142 142 147 / 34%);
}

.mode-unknown .mode-dot {
  background: var(--sys-gray);
}

/* 深色模式：浅色前景，避免深绿字压在深底上 */
:global(html.theme-dark) .mode-backend {
  background: rgb(111 212 138 / 20%);
  color: var(--c-brand-ink);
}

:global(html.theme-dark) .mode-mock {
  background: rgb(224 196 154 / 16%);
  color: var(--color-warning-ink);
}

:global(html.theme-dark) .mode-demo {
  background: rgb(224 196 154 / 16%);
  color: var(--color-warning-ink);
}

:global(html.theme-dark) .mode-unknown {
  background: rgb(142 142 147 / 18%);
  color: var(--color-muted-foreground);
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.4;
  }
}

@media (prefers-reduced-motion: reduce) {
  .runtime-mode-badge {
    transition: none;
  }

  .mode-dot {
    animation: none;
  }
}
</style>
