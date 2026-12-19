<template>
  <!-- 现场巡检入口：有核验工作区权限的角色继续进入合并后的核验页签；
       现场运维没有 confirmation:view，直接渲染巡检页，避免重定向后被路由守卫拦截。 -->
  <FieldInspectionPage v-if="!redirecting" />
</template>

<script setup>
import { useRoute, useRouter } from 'vue-router'
import { getAuthRole, hasPermission } from '../../stores/auth'
import FieldInspectionPage from './FieldInspectionPage.vue'

const route = useRoute()
const router = useRouter()
const redirecting = hasPermission(getAuthRole(), 'confirmation:view')

if (redirecting) {
  router.replace({ path: '/dashboard/confirmation-workbench', query: { ...route.query, tab: 'inspection' } })
}
</script>