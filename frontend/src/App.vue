<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AiAssistant from './components/AiAssistant.vue'
import ErrorBoundary from './components/common/ErrorBoundary.vue'
import RuntimeModeBadge from './components/common/RuntimeModeBadge.vue'

const route = useRoute()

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
