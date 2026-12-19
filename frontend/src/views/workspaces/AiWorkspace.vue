<template>
  <WorkspaceTabs :tabs="tabs" aria-label="AI 研判工作区" />
</template>

<script setup>
/**
 * AI 研判工作区（2026-12-17）
 *
 * 原来「综合研判」「巡检任务」「推理结果」是三个独立菜单、三个整页。
 * 但这条链本来就是一件事：发起巡检任务 → 看模型推理结果 → 汇到综合研判出结论。
 * 拆成三页的代价是每换一步都要回菜单重进，且看不到上一步的输出。
 * 现在合成一个工作区，三段在同一屏切换，路由（含任务详情）仍各自可达。
 */
import WorkspaceTabs from '../../components/layout/WorkspaceTabs.vue'
import AiInsightPage from '../ai/AiInsightPage.vue'
import AiDetectPage from '../ai/AiDetectPage.vue'
import AiTasksPage from '../ai/AiTaskManagePage.vue'
import AiResultsPage from '../ai/AiResultsPage.vue'

const tabs = [
  {
    key: 'insight',
    label: '综合研判',
    component: AiInsightPage,
    note: '多源结论汇总在这里，判断和签发都从这一屏往下走。',
  },
  {
    key: 'detect',
    label: '图像识别',
    component: AiDetectPage,
    note: '上传巡检照片，调用 YOLOv8 业务模型识别裂缝与滑坡并标出位置与置信度。',
  },
  {
    key: 'tasks',
    label: '巡检任务',
    component: AiTasksPage,
    note: '任务下发与进度；点任务行会进详情页，返回后仍停在这一栏。',
  },
  {
    key: 'results',
    label: '推理结果',
    component: AiResultsPage,
    note: '模型逐帧输出的原始结论，用来回查研判依据。',
  },
]
</script>