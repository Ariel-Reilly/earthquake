<script setup>
/**
 * v3 顶栏（设计稿 1:1，46px）：
 * 面包屑「域 / 页」 + 时间分段 + 实时时钟 + 节点状态 + 搜索 + 工作台 / 通知图标钮。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Bell, LayoutGrid, Menu, Moon, Search, Sun } from 'lucide-vue-next'
import { useV3Topbar } from '../../composables/useV3Topbar'
import { useRoutePrefetch } from '../../router/prefetch'
import { useTheme } from '../../composables/useTheme'
import { useAuthStore, hasPermission, canAccessPath } from '../../stores/auth'

const props = defineProps({
  groups: { type: Array, default: () => [] },
  groupLabel: { type: String, default: '工作台' },
  pageTitle: { type: String, default: '' },
  unreadCount: { type: Number, default: 0 },
  sidebarOpen: { type: Boolean, default: false },
})
const emit = defineEmits(['navigate', 'open-notification-drawer', 'toggle-sidebar'])

const { state: topbar } = useV3Topbar()
const { prefetch, cancel } = useRoutePrefetch()
const { theme, toggle: toggleTheme } = useTheme()

const isDark = computed(() => {
  if (typeof window === 'undefined') return true
  if (theme.value === 'dark') return true
  if (theme.value === 'light') return false
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true
})
const themeToggleTitle = computed(() => (isDark.value ? '切换到浅色模式' : '切换到深色模式'))

/* 只有具备待办查看权限且菜单允许的角色才显示「我的工作台」入口，
 * 避免应急指挥等角色点进去后因 /api/todo/* 无权限被弹回。 */
const auth = useAuthStore()
const canOpenWorkbench = computed(() => {
  const role = auth.role || auth.user?.role || ''
  return hasPermission(role, 'todo:view') && canAccessPath(role, '/dashboard/workbench')
})

/* ── 时钟 ── */
const clock = ref('--:--:--')
let timer = null
function tick() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  clock.value = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/* ── 搜索（菜单内检索，不请求后端） ── */
const keyword = ref('')
const open = ref(false)
const activeIndex = ref(0)
const searchRef = ref(null)

const flatItems = computed(() =>
  props.groups.flatMap((g) => (g.items ?? []).map((it) => ({ path: it.path, label: it.label, group: g.label })))
)
const results = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return []
  return flatItems.value
    .filter((it) => it.label.toLowerCase().includes(kw) || it.group.toLowerCase().includes(kw) || it.path.toLowerCase().includes(kw))
    .slice(0, 8)
})
function onInput() {
  open.value = true
  activeIndex.value = 0
}
function pick(path) {
  emit('navigate', path)
  keyword.value = ''
  open.value = false
}
function onKeydown(e) {
  if (e.key === 'Escape') { open.value = false; return }
  if (!open.value || !results.value.length) return
  if (e.key === 'ArrowDown') { e.preventDefault(); activeIndex.value = Math.min(activeIndex.value + 1, results.value.length - 1); prefetch(results.value[activeIndex.value]?.path) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); activeIndex.value = Math.max(activeIndex.value - 1, 0); prefetch(results.value[activeIndex.value]?.path) }
  else if (e.key === 'Enter') { e.preventDefault(); pick(results.value[activeIndex.value].path) }
}
function onDocClick(e) {
  if (searchRef.value && !searchRef.value.contains(e.target)) open.value = false
}
function onGlobalKey(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    searchRef.value?.querySelector('input')?.focus()
  }
}

onMounted(() => {
  tick()
  timer = setInterval(tick, 1000)
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onGlobalKey)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onGlobalKey)
})
</script>

<template>
  <header class="top">
    <button type="button" class="tb-menu-btn" aria-label="打开导航菜单" @click="emit('toggle-sidebar')">
      <Menu :size="15" />
    </button>

    <div class="crumb" aria-label="当前位置">{{ groupLabel || '工作台' }} <span class="sep">/</span> <b>{{ pageTitle }}</b></div>

    <div v-if="topbar.seg && topbar.seg.length" class="seg" role="tablist">
      <span
        v-for="(o, i) in topbar.seg"
        :key="o"
        role="tab"
        :aria-selected="i === topbar.active"
        :class="{ on: i === topbar.active }"
        @click="topbar.active = i"
      >{{ o }}</span>
    </div>

    <div class="clock"><b>{{ clock }}</b></div>
    <div class="sys">NODE 03 · CN-SW · <b>UPLINK OK</b></div>

    <div ref="searchRef" class="search" style="margin-left: 12px; position: relative">
      <Search :size="12" :stroke-width="1.6" />
      <input
        v-model="keyword"
        type="text"
        placeholder="搜索隐患、设备或事件"
        aria-label="搜索菜单"
        @focus="open = true"
        @input="onInput"
        @keydown="onKeydown"
      />
      <div v-if="open && keyword.trim()" class="search-pop" role="listbox">
        <div v-if="!results.length" class="empty">无匹配菜单</div>
        <button
          v-for="(it, i) in results"
          :key="it.path"
          type="button"
          :class="{ on: i === activeIndex }"
          role="option"
          :aria-selected="i === activeIndex"
          @click="pick(it.path)"
          @mouseenter="activeIndex = i"
          @mouseleave="cancel"
        >
          <span>{{ it.label }}</span><em>{{ it.group }}</em>
        </button>
      </div>
    </div>

    <button v-if="canOpenWorkbench" type="button" class="iconbtn" title="我的工作台" aria-label="我的工作台" @click="emit('navigate', '/dashboard/workbench')">
      <LayoutGrid :size="13" :stroke-width="1.6" />
    </button>
    <button
      type="button"
      class="theme-toggle"
      data-testid="theme-toggle"
      :title="themeToggleTitle"
      :aria-label="themeToggleTitle"
      @click="toggleTheme()"
    >
      <component :is="isDark ? Sun : Moon" :size="14" :stroke-width="1.6" />
    </button>
    <button type="button" class="iconbtn" :title="unreadCount ? `${unreadCount} 条未读通知` : '通知中心'" aria-label="通知中心" @click="emit('open-notification-drawer')">
      <Bell :size="13" :stroke-width="1.6" />
      <i v-if="unreadCount > 0" class="bell-dot"></i>
    </button>
  </header>
</template>

<style scoped>
.bell-dot {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #ff7a6b;
  box-shadow: 0 0 6px rgba(255, 122, 107, 0.8);
}
.iconbtn { position: relative; }
.top { align-items: center; }
</style>