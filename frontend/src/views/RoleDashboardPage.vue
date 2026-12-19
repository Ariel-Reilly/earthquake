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

const auth = useAuthStore()

const CONSOLES = {
  admin: defineAsyncComponent(() => import('./roles/AdminGovernanceConsole.vue')),
  'system-admin': defineAsyncComponent(() => import('./roles/SystemOpsConsole.vue')),
  'emergency-commander': defineAsyncComponent(() => import('./OverviewConsolePage.vue')),
  attendant: defineAsyncComponent(() => import('./roles/DutyTriageConsole.vue')),
  expert: defineAsyncComponent(() => import('./roles/ExpertReviewConsole.vue')),
  'ai-engineer': defineAsyncComponent(() => import('./roles/AiPipelineConsole.vue')),
  maintenance: defineAsyncComponent(() => import('./roles/FieldOpsConsole.vue')),
}

const currentRole = computed(() => normalizeRole(auth.role || auth.user?.role))
const ActiveConsole = computed(() => CONSOLES[currentRole.value] || CONSOLES.attendant)
</script>

<template>
  <component :is="ActiveConsole" />
</template>