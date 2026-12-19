<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import WelcomeStage from '../components/welcome/WelcomeStage.vue'
import LoginPanel from '../components/welcome/LoginPanel.vue'
import { getAuthRole, getAuthToken, getHomePathByRole, isTokenExpired } from '../stores/auth'

const route = useRoute()
const router = useRouter()

/* 欢迎页始终是底图；/login 与 ?login=true 只是把登录面板叠在上面 */
const loginMode = computed(() => route.query.login === 'true')

function homePath() {
  return getHomePathByRole(getAuthRole()) || '/dashboard'
}

function safeRedirect(target, fallback) {
  const ok =
    typeof target === 'string' &&
    target.startsWith('/') &&
    !target.startsWith('//') &&
    !target.includes('\\')
  return ok ? target : fallback
}

/* 「进入业务系统」：已登录直接进角色首页，未登录在欢迎页上开登录面板 */
function enterSystem() {
  const home = homePath()
  if (getAuthToken() && !isTokenExpired()) {
    router.push(home)
    return
  }
  router.push({ path: '/', query: { login: 'true', redirect: home } })
}

function closeLogin() {
  router.replace({ path: '/', query: {} })
}

function onLoginSuccess({ home, redirect }) {
  router.push(safeRedirect(redirect, home))
}
</script>

<template>
  <WelcomeStage @enter="enterSystem" />
  <LoginPanel v-if="loginMode" @close="closeLogin" @success="onLoginSuccess" />
</template>
