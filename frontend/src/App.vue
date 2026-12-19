<script setup>
import { computed, defineAsyncComponent, defineComponent } from 'vue'
import { useRoute } from 'vue-router'
import ErrorBoundary from './components/common/ErrorBoundary.vue'
import RuntimeModeBadge from './components/common/RuntimeModeBadge.vue'
import { useGlassSkin } from './composables/useGlassSkin'
import { useTheme } from './composables/useTheme'

// 启动时应用已保存的深浅主题，避免首屏闪深色 / data-theme 缺失
useTheme()

/**
 * AI 助手懒加载（P8-2 首屏瘦身）。
 *
 * AiAssistant.vue ≈35 kB，且只在 `route.meta.showAiAssistant` 为真的详情页渲染；
 * 原先 eager import 让欢迎页/仪表盘首屏都为空闲功能付下载+解析成本。
 * 改异步组件后首次进入详情页才拉对应 chunk：
 * - 默认 loadingComponent 为空 → 加载期间渲染空，和原先 `v-if=false` 的初始状态
 *   完全一致（无占位、无布局位移、无闪动）；
 * - delay 200ms 避免快网下出现 loading 闪烁（本组件其实无 loading 占位）；
 * - 加载失败重试 1 次，仍失败用 errorComponent 渲染空组件兜底，绝不让助手
 *   拖垮详情页主体（页面主体仍由外面的 ErrorBoundary 保护）。
 */
const AiAssistantUnavailable = defineComponent({
  name: 'AiAssistantUnavailable',
  render: () => null,
})
const AiAssistant = defineAsyncComponent({
  loader: () => import('./components/AiAssistant.vue'),
  delay: 200,
  timeout: 15000,
  errorComponent: AiAssistantUnavailable,
  onError(_error, retry, fail, attempts) {
    if (attempts <= 1) {
      retry()
      return
    }
    console.error('[AiAssistant] 异步 chunk 加载失败，本次不渲染助手')
    fail()
  },
})

const route = useRoute()

// 氛围玻璃皮肤：data-skin 的唯一写入点（跟随路由 meta.skin，见 router/index.js）。
useGlassSkin()

// 根据路由 meta 控制 AI 助手显隐
const showAiAssistant = computed(() => route.meta?.showAiAssistant === true)
</script>

<template>
  <div class="app-root">
    <ErrorBoundary>
      <router-view />
    </ErrorBoundary>
    <!-- AI 智能助手：仅在详情页显示（通过路由 meta 控制） -->
    <AiAssistant v-if="showAiAssistant" />
    <!-- 运行模式指示器：桌面固定左下角；窄屏由 MainLayout 在内容末尾渲染 inline 版 -->
    <RuntimeModeBadge variant="floating" />
  </div>
</template>

<style>
.app-root {
  width: 100%;
  height: 100%;
}
</style>
