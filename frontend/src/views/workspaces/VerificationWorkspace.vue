<template>
  <WorkspaceTabs :tabs="tabs" aria-label="隐患核验工作区" />
</template>

<script setup>
/**
 * 隐患核验工作区（2026-12-17）
 *
 * 人工确认工作台 / 现场巡检 / 会签转派 是一条核验链路上的三个环节：
 * AI 初筛 → 人工确认 → 现场复核 → 专家会签。分开三页会让核验人来回跳菜单、
 * 丢掉上下文；现在收进同一屏的页签，旧地址保留为深链（?tab=inspection / sign）。
 * 隐患台账（/dashboard/hazards）保留独立路由：它有独立的详情页 /hazards/:id。
 */
import WorkspaceTabs from '../../components/layout/WorkspaceTabs.vue'
import ConfirmationWorkbenchPage from '../hazard/ConfirmationWorkbenchPage.vue'
import FieldInspectionPage from '../hazard/FieldInspectionPage.vue'
import ConfirmationSignPage from '../hazard/ConfirmationSignPage.vue'

const tabs = [
  { key: 'verify', label: '核验工作台', component: ConfirmationWorkbenchPage },
  { key: 'inspection', label: '现场巡检', component: FieldInspectionPage },
  { key: 'sign', label: '会签转派', component: ConfirmationSignPage },
]
</script>
