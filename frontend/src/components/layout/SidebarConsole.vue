<script setup>
/**
 * v3 侧栏（设计稿 1:1）：品牌区 + 4 组 12 项导航 + 底部当前值班身份。
 * 权限仍按 auth.allowedPaths 裁剪；未包含在 v3 导航白名单内的旧页面仍可通过直链访问。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { LayoutGrid, LogOut, ShieldCheck, UserCircle } from 'lucide-vue-next'
import { clearAuthSession, getRoleLabel, useAuthStore } from '../../stores/auth'
import { getRoleNavGroups, getRolePlatform } from '../../data/rolePlatforms'
import { dashboardApi, logoutRequest } from '../../services/dashboardApi'

const props = defineProps({
  badges: { type: Object, default: () => ({}) },
  currentPath: { type: String, default: '' },
})
const emit = defineEmits(['navigate'])

const router = useRouter()
const auth = useAuthStore()

/** 分角色导航：由 rolePlatforms 提供每个角色独立的导航分组，并按 allowedPaths 过滤 */
const allowed = computed(() => auth.allowedPaths || [])
const portal = computed(() => getRolePlatform(auth.role || auth.user?.role))
const groups = computed(() => getRoleNavGroups(auth.role || auth.user?.role, allowed.value))

function matchItem(item) {
  const cur = props.currentPath
  if (item.exact) return cur === item.to
  return cur === item.to || cur.startsWith(item.to + '/')
}

const activeTo = computed(() => {
  let best = ''
  for (const g of groups.value) {
    for (const it of g.items) {
      if (matchItem(it) && it.to.length > best.length) best = it.to
    }
  }
  return best
})

function isActive(item) {
  return item.to === activeTo.value
}

function badgeOf(item) {
  if (!item.badgeKey) return 0
  const n = parseInt(props.badges?.[item.badgeKey], 10)
  return Number.isFinite(n) && n > 0 ? (n > 99 ? '99+' : n) : 0
}

function go(to) {
  if (to === props.currentPath) return
  popOpen.value = false
  emit('navigate', to)
  router.push(to)
}

/* ── 底部身份卡：全平台实名展示，姓名/部门与个人中心一致 ── */
const displayName = computed(
  () => auth.user?.realName || auth.user?.nickname || auth.user?.name || auth.user?.username || '值班员'
)
const initial = computed(() => (displayName.value || '值').slice(0, 1))
const roleText = computed(() => getRoleLabel(auth.role) || auth.user?.roleLabel || '未知角色')
const scopeText = computed(() => auth.user?.department || auth.user?.deptName || auth.user?.zone || '未分配部门')

// 登录会话只带账号与角色，挂载后读取一次个人资料补齐实名姓名与部门，保证侧栏与个人中心一致
async function syncIdentity() {
  if (!auth.token || (auth.user?.realName && auth.user?.department)) return
  try {
    const p = await dashboardApi.getProfile()
    if (p && auth.user) {
      auth.updateUser({
        ...auth.user,
        username: p.username || auth.user.username,
        realName: p.name || auth.user.realName || '',
        department: p.department || auth.user.department || '',
        role: p.role || auth.user.role,
      })
    }
  } catch {
    /* 离线或接口不可用时保留会话信息 */
  }
}

const popOpen = ref(false)
const rootRef = ref(null)

function onDocClick(e) {
  if (rootRef.value && !rootRef.value.contains(e.target)) popOpen.value = false
}
function onKey(e) {
  if (e.key === 'Escape') popOpen.value = false
}
async function handleLogout() {
  popOpen.value = false
  try {
    await logoutRequest()
  } catch {
    /* 服务端不可达也要完成本地登出 */
  } finally {
    clearAuthSession()
    router.push('/')
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
  syncIdentity()
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <aside ref="rootRef" class="side">
    <div class="brand" role="banner">
      <div class="logo"><ShieldCheck :size="15" :stroke-width="1.7" /></div>
      <div><b>御灾智脑</b><small>{{ portal.brandEn }}</small></div>
    </div>

    <div class="portal-id" :title="`${portal.portalName} · ${portal.roleLabel}`">
      <span class="portal-dot"></span>
      <b>{{ portal.portalName }}</b>
      <em>{{ portal.roleLabel }}</em>
    </div>

    <nav class="v3-nav" aria-label="主导航">
      <div v-for="g in groups" :key="g.label" class="navgrp">
        <i>{{ g.label }}</i>
        <button
          v-for="it in g.items"
          :key="it.to"
          type="button"
          class="nav"
          :class="{ on: isActive(it) }"
          :aria-current="isActive(it) ? 'page' : undefined"
          @click="go(it.to)"
        >
          <component :is="it.icon" :size="14" :stroke-width="1.6" />
          <span>{{ it.label }}</span>
          <em v-if="badgeOf(it)">{{ badgeOf(it) }}</em>
        </button>
      </div>
    </nav>

    <div class="me" role="button" tabindex="0" title="账号菜单" @click="popOpen = !popOpen" @keydown.enter.prevent="popOpen = !popOpen">
      <div class="avatar">{{ initial }}</div>
      <div style="min-width: 0">
        <b>{{ displayName }}</b>
        <small>{{ roleText }} · {{ scopeText }}</small>
      </div>
      <div class="more"><LayoutGrid :size="12" :stroke-width="1.6" /></div>
    </div>

    <div v-if="popOpen" class="me-pop" role="menu">
      <button type="button" @click="go('/dashboard/workbench')"><LayoutGrid :size="13" /> 我的工作台</button>
      <button type="button" @click="go('/dashboard/profile')"><UserCircle :size="13" /> 个人资料</button>
      <button type="button" @click="go('/dashboard/account-security')"><ShieldCheck :size="13" /> 账号安全</button>
      <div class="me-sep"></div>
      <button type="button" class="danger" @click="handleLogout"><LogOut :size="13" /> 退出登录</button>
    </div>
  </aside>
</template>

<style scoped>
.portal-id {
  flex: none;
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 10px 6px;
  padding: 7px 9px;
  border-radius: 5px;
  border: 1px solid rgba(79, 211, 184, 0.16);
  background: rgba(35, 180, 152, 0.07);
  min-width: 0;
}
.portal-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green-t); box-shadow: 0 0 0 3px rgba(79, 211, 184, 0.13); flex: none; }
.portal-id b { font-size: 11.5px; font-weight: 600; color: #fff; letter-spacing: .02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.portal-id em { margin-left: auto; font-style: normal; font-size: 10px; color: var(--green-t); white-space: nowrap; flex: none; }
.v3-nav {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  overflow: hidden auto;
  scrollbar-width: none;
}
.v3-nav::-webkit-scrollbar { display: none; }
.dgv3 .nav { width: 100%; }
.me { cursor: pointer; }
.me-pop {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 52px;
  background: #10151a;
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 6px;
  padding: 4px;
  z-index: 70;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.55);
}
.me-pop button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border-radius: 4px;
  font-size: 12px;
  color: #9fadaa;
}
.me-pop button:hover { background: rgba(255, 255, 255, 0.05); color: #fff; }
.me-pop button.danger { color: #ff7a6b; }
.me-sep { height: 1px; margin: 4px 0; background: rgba(255, 255, 255, 0.082); }
</style>