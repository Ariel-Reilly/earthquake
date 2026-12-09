<script setup>
import { ref, onMounted, computed } from 'vue'
import { useRoute } from 'vue-router'
import { getRuntimeMode } from './services/dashboardApi'
import AiAssistant from './components/AiAssistant.vue'
import ErrorBoundary from './components/common/ErrorBoundary.vue'

const route = useRoute()
const runtimeMode = ref('unknown')

// 根据路由 meta 控制 AI 助手显隐
const showAiAssistant = computed(() => route.meta?.showAiAssistant === true)

const modeLabel = computed(() => {
  switch (runtimeMode.value) {
    case 'backend': return '真实数据'
    case 'mock': return '演示模式'
    case 'unknown': return '检测中...'
    default: return runtimeMode.value
  }
})
const modeClass = computed(() => {
  if (runtimeMode.value === 'backend') return 'mode-backend'
  if (runtimeMode.value === 'mock') return 'mode-mock'
  return 'mode-unknown'
})

onMounted(async () => {
  runtimeMode.value = await getRuntimeMode()
})
</script>

<template>
  <div class="app-root">
    <ErrorBoundary>
      <router-view />
    </ErrorBoundary>
    <!-- AI 智能助手：仅在详情页显示（通过路由 meta 控制） -->
    <AiAssistant v-if="showAiAssistant" />
    <!-- 运行模式指示器：固定左下角，提示当前数据来源 -->
    <div v-if="runtimeMode !== 'unknown'" class="runtime-mode-badge" :class="modeClass" :title="modeLabel">
      <span class="mode-dot"></span>
      <span class="mode-text">{{ modeLabel }}</span>
    </div>
  </div>
</template>

<style>
.app-root {
  width: 100%;
  height: 100%;
}

.runtime-mode-badge {
  position: fixed;
  bottom: 14px;
  left: 14px;
  z-index: 9999;
  display: flex;
  align-items: center;
  gap: 6px;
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

.mode-unknown {
  background: #f2f2f4;
  color: #4a4a4f;
  border: 1px solid rgb(142 142 147 / 34%);
}

.mode-unknown .mode-dot {
  background: var(--sys-gray);
}

/* 深色模式：底部运行模式徽标使用浅色前景，避免深绿字压在深底上 */
html.theme-dark .mode-backend {
  background: rgb(111 212 138 / 20%);
  color: var(--c-brand-ink);
}

html.theme-dark .mode-mock {
  background: rgb(224 196 154 / 16%);
  color: var(--color-warning-ink);
}

html.theme-dark .mode-unknown {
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
</style>
