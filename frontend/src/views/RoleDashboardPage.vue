<script setup>
/**
 * 角色首页分发器（/dashboard）。
 * 同一路由按当前登录角色渲染 7 套不同的 B 端工作台：
 * 超管-治理 / 系统管理员-运维 / 应急指挥-地图指挥 / 值班员-受理 /
 * 专家-复核 / AI 工程师-模型工程 / 现场运维-设备作业。
 * 各控制台异步加载，避免把 7 套界面打进首屏包。
 */
import { computed, defineAsyncComponent } from 'vue'
import { useAuthStore, normalizeRole } from '../stores/auth'
import RoleConsoleSkeleton from '../components/v7/RoleConsoleSkeleton.vue'

const auth = useAuthStore()

/** 控制台分包异步加载：慢网时 120ms 后显示同布局骨架，快网不闪骨架。 */
const consoleChunk = (loader) =>
  defineAsyncComponent({ loader, loadingComponent: RoleConsoleSkeleton, delay: 120, timeout: 30000 })

const CONSOLES = {
  admin: consoleChunk(() => import('./roles/AdminGovernanceConsole.vue')),
  'system-admin': consoleChunk(() => import('./roles/SystemOpsConsole.vue')),
  'emergency-commander': consoleChunk(() => import('./OverviewConsolePage.vue')),
  attendant: consoleChunk(() => import('./roles/DutyTriageConsole.vue')),
  expert: consoleChunk(() => import('./roles/ExpertReviewConsole.vue')),
  'ai-engineer': consoleChunk(() => import('./roles/AiPipelineConsole.vue')),
  maintenance: consoleChunk(() => import('./roles/FieldOpsConsole.vue')),
}

const currentRole = computed(() => normalizeRole(auth.role || auth.user?.role))
const ActiveConsole = computed(() => CONSOLES[currentRole.value] || CONSOLES.attendant)
</script>

<template>
  <component :is="ActiveConsole" />
</template>