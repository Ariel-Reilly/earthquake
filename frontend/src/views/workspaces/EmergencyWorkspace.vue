<template>
  <WorkspaceTabs :tabs="tabs" aria-label="应急任务工作区" />
</template>

<script setup>
/**
 * 应急任务工作区（2026-12-17）
 *
 * 应急处置 / 资源调度 / 路径规划 是同一场应急响应里的三步：
 * 先认领事件与响应级别，再定派谁派什么，最后算队伍怎么进场。
 * 原先分散在三个菜单、三个整页，处置到一半要反复退菜单；
 * 现在同屏三段页签切换，旧地址（/resource-dispatch、/route-planning）保留为深链。
 */
import WorkspaceTabs from '../../components/layout/WorkspaceTabs.vue'
import EmergencyPage from '../warning/EmergencyPage.vue'
import ResourceDispatchPage from '../warning/ResourceDispatchPage.vue'
import RoutePlanningPage from '../warning/RoutePlanningPage.vue'

const tabs = [
  { key: 'dispose', label: '应急处置', component: EmergencyPage },
  { key: 'dispatch', label: '资源调度', component: ResourceDispatchPage },
  { key: 'route', label: '路径规划', component: RoutePlanningPage },
]
</script>
