<template>
  <WorkspaceTabs :tabs="tabs" aria-label="预警处置工作区" />
</template>

<script setup>
/**
 * 预警处置工作区（2026-12-17）
 *
 * 预警中心与统一事件中心是同一件事的两面：预警是「将要发生什么」，
 * 事件是「已经串起来的那条链」。原来分成两个菜单，值班员确认预警后
 * 要退出去再看事件；现在同一屏页签切换，/dashboard/events 旧地址保留为深链。
 */
import WorkspaceTabs from '../../components/layout/WorkspaceTabs.vue'
import WarningsPage from '../warning/WarningsPage.vue'
import EventCenterPage from '../system/EventCenterPage.vue'

const tabs = [
  { key: 'warnings', label: '预警处置', component: WarningsPage },
  { key: 'events', label: '事件中心', component: EventCenterPage },
]
</script>
