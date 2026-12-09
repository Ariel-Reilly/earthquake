<script setup>
import { ref, onErrorCaptured } from 'vue'
import { AlertTriangle, RefreshCw, Home, Bug } from 'lucide-vue-next'
import { useRouter } from 'vue-router'

const props = defineProps({
  fallback: { type: String, default: '' },
})
const emit = defineEmits(['error'])

const router = useRouter()
const error = ref(null)
const errorInfo = ref(null)

onErrorCaptured((err, instance, info) => {
  error.value = err
  errorInfo.value = info
  emit('error', { error: err, instance, info })
  // 返回 true 表示错误已被处理，不继续向上传播
  return true
})

function handleRefresh() {
  window.location.reload()
}

function handleGoHome() {
  router.push('/dashboard')
}

function clearError() {
  error.value = null
  errorInfo.value = null
}
</script>

<template>
  <div class="error-boundary-wrapper">
    <slot v-if="!error" />
    <div v-else class="error-boundary">
      <div class="error-boundary-content">
        <div class="error-icon">
          <AlertTriangle :size="48" />
        </div>
        <h2 class="error-title">页面出错了</h2>
        <p class="error-message">{{ error?.message || '发生了未知错误' }}</p>
        <p v-if="errorInfo" class="error-info">错误位置：{{ errorInfo }}</p>
        <div class="error-actions">
          <button class="eb-btn eb-btn-primary" @click="handleRefresh">
            <RefreshCw :size="16" /> 刷新页面
          </button>
          <button class="eb-btn" @click="handleGoHome"> <Home :size="16" /> 返回首页 </button>
        </div>
        <div class="error-detail" v-if="error?.stack">
          <details>
            <summary> <Bug :size="14" /> 查看错误详情 </summary>
            <pre>{{ error.stack }}</pre>
          </details>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/**
 * 错误边界样式（UX_Audit_Report P0-1）
 * 
 * 采用深色调 + 品牌色系，符合 DisasterGuard 整体设计语言
 */
.error-boundary-wrapper {
  width: 100%;
  height: 100%;
}

.error-boundary {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 40px 20px;
  background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
}

.error-boundary-content {
  max-width: 560px;
  padding: 48px;
  text-align: center;
  background: rgb(255 255 255 / 4%);
  border: 1px solid rgb(255 255 255 / 8%);
  border-radius: 12px;
  backdrop-filter: blur(12px);
}

.error-icon {
  color: #f97316;
  margin-bottom: 24px;
  animation: pulse-icon 2s ease-in-out infinite;
}

@keyframes pulse-icon {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }

  50% {
    opacity: 0.8;
    transform: scale(0.98);
  }
}

.error-title {
  font-size: 24px;
  font-weight: 600;
  color: #f8fafc;
  margin: 0 0 12px;
  letter-spacing: -0.02em;
}

.error-message {
  color: #cbd5e1;
  font-size: 15px;
  line-height: 1.6;
  margin: 0 0 8px;
}

.error-info {
  /* 错误面板本身固定深色，原 #64748b 在其上仅 3.1:1，改用 5.8:1 的浅灰蓝 */
  color: #94a3b8;
  font-size: 13px;
  margin: 0 0 32px;
  font-family: 'SF Mono', Monaco, 'Cascadia Code', monospace;
}

.error-actions {
  display: flex;
  gap: 12px;
  justify-content: center;
  margin-bottom: 24px;
}

.eb-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 20px;
  border: 1px solid rgb(255 255 255 / 12%);
  background: rgb(255 255 255 / 6%);
  border-radius: 8px;
  color: #f8fafc;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}

.eb-btn:hover {
  background: rgb(255 255 255 / 10%);
  border-color: rgb(255 255 255 / 20%);
  transform: translateY(-1px);
}

.eb-btn:active {
  transform: translateY(0);
}

.eb-btn-primary {
  background: #22d3ee;
  border-color: #22d3ee;
  color: #0f172a;
}

.eb-btn-primary:hover {
  background: #06b6d4;
  border-color: #06b6d4;
}

.error-detail {
  text-align: left;
  background: rgb(0 0 0 / 30%);
  border: 1px solid rgb(255 255 255 / 8%);
  border-radius: 8px;
  padding: 16px;
}

.error-detail details summary {
  cursor: pointer;
  color: #38bdf8;
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 6px;
  user-select: none;
}

.error-detail details summary:hover {
  color: #22d3ee;
}

.error-detail pre {
  margin: 12px 0 0;

  /* 11px 等宽文本在 1x 屏几乎无法阅读，提到 12px */
  font-size: 12px;
  line-height: 1.5;
  color: #94a3b8;
  background: rgb(0 0 0 / 40%);
  padding: 12px;
  border-radius: 6px;
  overflow-x: auto;
  max-height: 240px;
  font-family: 'SF Mono', Monaco, 'Cascadia Code', monospace;
}

.error-detail pre::-webkit-scrollbar {
  height: 8px;
}

.error-detail pre::-webkit-scrollbar-track {
  background: rgb(255 255 255 / 4%);
  border-radius: 4px;
}

.error-detail pre::-webkit-scrollbar-thumb {
  background: rgb(255 255 255 / 12%);
  border-radius: 4px;
}

.error-detail pre::-webkit-scrollbar-thumb:hover {
  background: rgb(255 255 255 / 20%);
}

/* ══════════════════════════════════════════════════════════
   深色指挥模式覆盖（2026-12-05）
   ─────────────────────────────────────────────────────────
   本组件是全局兜底错误页，历史写法是一套写死的深蓝灰 + 青色按钮。
   浅色主题保持原样（不回归）；深色主题改用 tokens.css 的森林绿语义令牌，
   让兜底页与「深色指挥模式」同族，正文/按钮对比度均 ≥4.5:1。
   ══════════════════════════════════════════════════════════ */
html[data-theme='dark'] .error-boundary,
html.theme-dark .error-boundary {
  background:
    radial-gradient(900px 520px at 50% -10%, rgb(48 189 25 / 14%), transparent 62%),
    linear-gradient(135deg, var(--color-background) 0%, var(--color-forest) 100%);
}

html[data-theme='dark'] .error-boundary-content,
html.theme-dark .error-boundary-content {
  background: color-mix(in srgb, var(--color-card) 62%, transparent);
  border-color: color-mix(in srgb, var(--color-bright) 16%, transparent);
}

html[data-theme='dark'] .error-title,
html.theme-dark .error-title {
  color: var(--color-foreground);
}

html[data-theme='dark'] .error-message,
html.theme-dark .error-message {
  color: var(--color-muted-foreground);
}

html[data-theme='dark'] .error-info,
html.theme-dark .error-info {
  color: var(--c-text-3-ink);
}

html[data-theme='dark'] .eb-btn,
html.theme-dark .eb-btn {
  border-color: var(--color-border);
  background: color-mix(in srgb, var(--color-card) 60%, transparent);
  color: var(--color-foreground);
}

html[data-theme='dark'] .eb-btn:hover,
html.theme-dark .eb-btn:hover {
  border-color: var(--color-border-hover);
  background: color-mix(in srgb, var(--color-card) 82%, transparent);
}

html[data-theme='dark'] .eb-btn-primary,
html.theme-dark .eb-btn-primary {
  background: var(--color-bright);
  border-color: var(--color-bright);
  color: var(--color-on-bright);
}

html[data-theme='dark'] .eb-btn-primary:hover,
html.theme-dark .eb-btn-primary:hover {
  background: var(--color-bright-hover);
  border-color: var(--color-bright-hover);
}

html[data-theme='dark'] .error-detail,
html.theme-dark .error-detail {
  border-color: var(--color-border);
  background: color-mix(in srgb, var(--color-background) 72%, transparent);
}

html[data-theme='dark'] .error-detail details summary,
html.theme-dark .error-detail details summary {
  color: var(--color-bright);
}

html[data-theme='dark'] .error-detail details summary:hover,
html.theme-dark .error-detail details summary:hover {
  color: var(--color-bright-hover);
}

html[data-theme='dark'] .error-detail pre,
html.theme-dark .error-detail pre {
  color: var(--color-muted-foreground);
  background: var(--color-background);
}
</style>
