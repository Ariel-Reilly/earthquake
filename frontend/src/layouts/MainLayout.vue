<script setup>
/**
 * 主布局组件（经典双层导航：顶栏 + 一级横向 Tab + 左侧平铺二级）
 *
 * 布局结构（由上到下）：
 * - 顶部：TopToolbar（64px，内嵌一级导航）
 * - 主体：Flex 布局
 *   - 左侧：SidebarNav（260px；>1024px 可折叠为 72px 图标窄栏）
 *   - 右侧：ContentArea（flex:1，滚动）
 *
 * 联动逻辑：
 * - 路由变化时，通过"最长前缀匹配"自动推断当前页属于哪个大类，
 *   同时更新顶部一级 Tab 高亮 + 左侧二级菜单内容。
 * - 点击顶部 Tab 时，如果当前页已在该大类，则只更新高亮不跳转；
 *   否则跳转到该大类的第一个可访问页面。
 *
 * @component
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ShieldCheck, PanelLeft, X } from 'lucide-vue-next'
import TopToolbar from '../components/layout/TopToolbar.vue'
import SidebarConsole from '../components/layout/SidebarConsole.vue'
import ContentArea from '../components/layout/ContentArea.vue'
import RuntimeModeBadge from '../components/common/RuntimeModeBadge.vue'
import NotificationDrawer from '../components/notification/NotificationDrawer.vue'
import GlobalAlarmModal from '../components/alarm/GlobalAlarmModal.vue'
import V7Overlay from '../components/v7/V7Overlay.vue'
import { useEscapeClose } from '../composables/useEscapeClose'
import { useSidebarCollapse } from '../composables/useSidebarCollapse'
import { createVisibilityAwareInterval } from '../utils/visibilityPolling'
import { getAllowedMenuPaths, getAuthRole } from '../stores/auth'
import { getRoleNavGroups, getRolePlatform } from '../data/rolePlatforms'
import { dashboardApi } from '../services/dashboardApi'
import '../styles/dashboard-theme.css'

const route = useRoute()
const router = useRouter()

// 侧边栏折叠：唯一状态来源（localStorage 持久化），SidebarNav 只通过 prop 消费。
// 折叠仅桌面 >1024px 生效；≤1024px 抽屉行为由 CSS 保持原样，状态保留供回到桌面时沿用。
const {
  collapsed: sidebarCollapsed,
  toggle: toggleSidebarCollapse,
  setCollapsed: setSidebarCollapsed,
} = useSidebarCollapse()

/** 桌面断点：与 MainLayout 折叠 CSS 的 1025px 保持一致 */
const DESKTOP_SIDEBAR_MIN = 1025
const isDesktopSidebar = ref(
  typeof window !== 'undefined' && window.innerWidth >= DESKTOP_SIDEBAR_MIN,
)

function syncDesktopSidebar() {
  isDesktopSidebar.value = window.innerWidth >= DESKTOP_SIDEBAR_MIN
}

/** 实际生效的折叠态：≤1024px 一律视为未折叠（折叠样式与按钮都禁用） */
const effectiveSidebarCollapsed = computed(
  () => isDesktopSidebar.value && sidebarCollapsed.value,
)

/** 折叠态下的二级菜单展开请求：先把侧栏展开，再由 SidebarNav 打开子列表 */
function expandSidebar() {
  setSidebarCollapsed(false)
}

const userRole = computed(() => getAuthRole())
const allowedPaths = computed(() => getAllowedMenuPaths(userRole.value))

const rolePlatform = computed(() => getRolePlatform(userRole.value))

/** 分角色导航分组：每个角色拥有独立的导航项与分组，仅保留权限白名单内入口 */
const groups = computed(() => getRoleNavGroups(userRole.value, allowedPaths.value))

/**
 * 判断路径是否命中某个菜单项。
 * /dashboard 是所有页面的前缀，只能精确匹配，否则会吞掉其他菜单。
 */
function matchPath(itemPath, current) {
  if (itemPath === '/dashboard') return current === '/dashboard'
  return current === itemPath || current.startsWith(itemPath + '/')
}

/**
 * 按"最长前缀匹配"找出路径所属的大类 ID，匹配不到返回空串。
 * 取最长而不是第一个命中：/dashboard/devices/ota 同时匹配 devices 与 devices/ota，
 * 必须以更具体的那个为准。
 *
 * @param {string} path - 当前路由路径
 * @returns {string} 大类 ID
 */
function resolveGroupId(path) {
  let bestLen = 0
  let bestGroup = ''
  for (const group of groups.value) {
    for (const item of group.items) {
      if (matchPath(item.path, path) && item.path.length > bestLen) {
        bestLen = item.path.length
        bestGroup = group.id
      }
    }
  }
  return bestGroup
}

/**
 * 当前页标题：同样按最长前缀匹配菜单名，供 ContentArea 的全局页头使用。
 * 全局页头默认视觉隐藏（ContentArea 用 .sr-only 保留唯一 h1 语义），
 * 只有 route.meta.showPageTitle === true 的单页恢复可见；
 * 自带 h1 的页面通过 route.meta.hidePageTitle 让本函数返回 ''，避免双 h1。
 */
function resolvePageTitle(path) {
  let bestLen = 0
  let bestLabel = ''
  for (const group of groups.value) {
    for (const item of group.items) {
      if (matchPath(item.path, path) && item.path.length > bestLen) {
        bestLen = item.path.length
        bestLabel = item.label
      }
    }
  }
  return bestLabel
}

const pageTitle = computed(() => (route.meta?.hidePageTitle ? '' : resolvePageTitle(route.path)))

/** 顶栏面包屑用的标题：页面自己隐藏了页头时，回落到路由标题，保证「我在哪」始终可见 */
const V3_PAGE_TITLES = {
  '/dashboard': '综合态势',
  '/dashboard/real-time-map': '实时监测',
  '/dashboard/zone': '区域专项',
  '/dashboard/warnings': '预警处置',
  '/dashboard/emergency': '应急处置',
  '/dashboard/confirmation-workbench': '隐患核验',
  '/dashboard/ai-insight': 'AI 研判',
  '/dashboard/devices': '设备台账',
  '/dashboard/data-manage': '数据管理',
  '/dashboard/user-management': '用户与权限',
  '/dashboard/audit-log': '审计日志',
  '/dashboard/settings': '系统设置',
  '/dashboard/workbench': '我的工作台',
  '/dashboard/events': '预警处置',
}
const crumbTitle = computed(() => {
  if (route.path === '/dashboard') return rolePlatform.value.pageTitle
  return V3_PAGE_TITLES[route.path] || pageTitle.value || resolvePageTitle(route.path) || ''
})

/** 全局页头是否视觉可见：默认隐藏（仅 sr-only 保留 h1 语义），单页 meta 可恢复 */
const showPageTitle = computed(() => route.meta?.showPageTitle === true)

/**
 * 当前激活的大类 ID。
 * 用 ref + watch 而非 computed：404 / 500 等兜底页不属于任何大类，
 * 此时应保持用户上一次所在的大类，避免顶栏和侧栏突然跳回第一个大类。
 */
const activeGroupId = ref('')

watch(
  [() => route.path, groups],
  ([path]) => {
    const matched = resolveGroupId(path)
    if (matched) {
      activeGroupId.value = matched
      return
    }
    // 未匹配时保留旧值；旧值失效（权限变化导致大类消失）才回退到第一个
    if (!groups.value.some((g) => g.id === activeGroupId.value)) {
      activeGroupId.value = groups.value[0]?.id ?? ''
    }
  },
  { immediate: true }
)

/** 当前激活的大类对象 */
const activeGroup = computed(() => groups.value.find((g) => g.id === activeGroupId.value) || null)

// 动态红点数据。复用 DashboardLayout 里相同的接口拉取逻辑，避免 0 值常驻
const dynamicBadges = ref({
  '/dashboard/confirmation-workbench': '0',
  '/dashboard/warnings': '0',
  '/dashboard/message-center': '0',
  '/dashboard/todo': '0',
  '/dashboard/approvals': '0',
})

// 消息未读数（传给 TopToolbar 的铃铛）
const unreadCount = computed(() => {
  const n = parseInt(dynamicBadges.value['/dashboard/message-center'], 10)
  return Number.isFinite(n) ? n : 0
})

let badgeTimer = null
let badgeRefreshing = false

/**
 * 动态红点加载（从 DashboardLayout 迁移）。
 * 失败时静默保留旧值，快速加载优先。
 */
async function refreshDynamicBadges() {
  if (badgeRefreshing) return
  badgeRefreshing = true
  try {
    const canSee = (path) => allowedPaths.value.includes(path)
    const [confirm, warn, msg, todoSummary, approvalStat] = await Promise.all([
      canSee('/dashboard/confirmation-workbench')
        ? dashboardApi.getConfirmationQueueStats?.().catch(() => null)
        : null,
      canSee('/dashboard/warnings')
        ? dashboardApi.getWarningStats?.().catch(() => null)
        : null,
      canSee('/dashboard/message-center')
        ? dashboardApi.getMessageStats?.().catch(() => null)
        : null,
      canSee('/dashboard/todo')
        ? dashboardApi.getTodoSummary?.().catch(() => null)
        : null,
      canSee('/dashboard/approvals')
        ? dashboardApi.getApprovalStats?.().catch(() => null)
        : null,
    ])
    if (confirm && typeof confirm.pending === 'number') {
      dynamicBadges.value['/dashboard/confirmation-workbench'] = String(confirm.pending)
    }
    if (warn && typeof warn.pending === 'number') {
      dynamicBadges.value['/dashboard/warnings'] = String(warn.pending)
    }
    if (msg && typeof msg.unread === 'number') {
      dynamicBadges.value['/dashboard/message-center'] = String(msg.unread)
    }
    if (todoSummary && typeof todoSummary === 'object') {
      const todoTotal =
        (Number(todoSummary.confirmation) || 0) +
        (Number(todoSummary.approval) || 0) +
        (Number(todoSummary.pendingWarnings) || 0) +
        (Number(todoSummary.openEmergency) || 0)
      dynamicBadges.value['/dashboard/todo'] = String(todoTotal)
      const approvalPending =
        approvalStat && typeof approvalStat.pending === 'number'
          ? Number(approvalStat.pending)
          : Number(todoSummary.approval) || 0
      dynamicBadges.value['/dashboard/approvals'] = String(approvalPending)
    } else if (approvalStat && typeof approvalStat.pending === 'number') {
      dynamicBadges.value['/dashboard/approvals'] = String(approvalStat.pending)
    }
  } catch (err) {
    console.warn('[MainLayout] 动态红点刷新失败:', err)
  } finally {
    badgeRefreshing = false
  }
}

/**
 * 统一的路由跳转入口（顶栏搜索、一级 Tab、二级菜单共用）。
 * 相同路径不重复 push，避免 vue-router 抛 NavigationDuplicated 警告。
 *
 * @param {string} path - 目标路径
 */
function handleNavigate(path) {
  if (!path || path === route.path) return
  router.push(path).catch((err) => {
    console.warn('[MainLayout] 路由跳转失败:', path, err)
  })
}

/** 全局通知抽屉 */
const notificationDrawerVisible = ref(false)

/* ── 移动端侧栏抽屉 ─────────────────────────────────────────
   ≤768px 时侧栏被样式表收起，此前全站没有任何入口，
   二级页面在手机上完全不可达（只能靠顶栏一级 Tab 跳大类首页）。
   现在：顶栏汉堡按钮 → 侧栏以抽屉形式滑出；点击遮罩 / 菜单项 /
   ESC 关闭；路由变化（含浏览器前进后退）自动收起。
   桌面端（≥769px）行为完全不变，is-mobile-open 不生效。 */
const mobileSidebarOpen = ref(false)

function closeMobileSidebar() {
  mobileSidebarOpen.value = false
}

function toggleMobileSidebar() {
  mobileSidebarOpen.value = !mobileSidebarOpen.value
}

/**
 * 抽屉内的菜单跳转：先收起抽屉再跳，避免遮罩挡住刚打开的目标页。
 * @param {string} path - 目标路径
 */
function handleSidebarNavigate(path) {
  closeMobileSidebar()
  handleNavigate(path)
}

// 路由变化时收起抽屉（浏览器前进/后退同样适用）
watch(
  () => route.path,
  () => closeMobileSidebar()
)

// ESC 关闭抽屉；与 GlobalAlarmModal 的 ESC 监听互不影响（各自处理自己的状态）
useEscapeClose(closeMobileSidebar, mobileSidebarOpen)

/**
 * 打开通知抽屉
 */
function openNotificationDrawer() {
  notificationDrawerVisible.value = true
}

/**
 * 关闭通知抽屉
 */
function closeNotificationDrawer() {
  notificationDrawerVisible.value = false
}

/**
 * 处理通知抽屉内的红点刷新事件
 */
function handleBadgeRefresh() {
  refreshDynamicBadges()
}

/**
 * 点击一级导航大类时的处理。
 * 当前页面已属于该大类时不跳转，避免把用户从子页面拽回大类首页；
 * 否则跳转到该大类排序后的第一个可访问页面（groups 已按角色裁剪并排序）。
 * 先同步更新 activeGroupId，让 Tab 与侧栏立即响应，路由确认后 watch 会再校正一次。
 *
 * @param {string} groupId - 目标大类 ID
 */
function handleGroupSelect(groupId) {
  const group = groups.value.find((g) => g.id === groupId)
  if (!group) return

  activeGroupId.value = groupId
  if (group.items.some((item) => matchPath(item.path, route.path))) return

  const first = group.items[0]
  if (first) handleNavigate(first.path)
}

/* ── 全局轻提示（Toast） ─────────────────────────────────────
   子页面统一通过 emit('notify', msg) 上抛操作反馈。若布局层不接收，
   这些 emit 会静默丢失，用户点了按钮却看不到任何结果——这正是
   DashboardLayout 里 notify() 的职责，MainLayout 必须补齐，
   否则换成新布局后全站操作反馈集体失效。
   样式复用 styles.css 的全局 .toast / .toast-enter-*，不重复造轮子。 */
const toast = ref('')
let toastTimer = null

/**
 * 接收子页面的 notify 事件并展示轻提示。
 * 同一时刻只保留最后一条：连续操作时旧提示直接被覆盖，
 * 避免多条 Toast 叠在一起把页面内容挡住。
 *
 * @param {string} message - 提示文案
 */
function notify(message) {
  const text = typeof message === 'string' ? message.trim() : ''
  if (!text) return
  toast.value = text
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toast.value = ''
    toastTimer = null
  }, 2600)
}

/* ── 越权直达的反馈 ──────────────────────────────────────────
   守卫把越权 URL 回落到角色首页时会附 ?denied=<原路径>。
   这里提示一次并从地址栏抹掉：刷新不重复提示，用户也不会以为点了没反应。
   （菜单按角色过滤后正常点击走不到这个分支，只有手输/旧书签会命中。） */
watch(
  () => route.query.denied,
  (denied) => {
    if (typeof denied !== 'string' || !denied) return
    notify('该模块当前角色无权访问')
    const nextQuery = { ...route.query }
    delete nextQuery.denied
    router.replace({ path: route.path, query: nextQuery })
  },
  { immediate: true },
)

const routeLoading = ref(false)
let routeLoadingTimer = null
let removeBeforeRoute = null
let removeAfterRoute = null

function startRouteLoading() {
  routeLoading.value = true
  window.clearTimeout(routeLoadingTimer)
  // 守卫异常/中止时 afterEach 可能不触发，避免进度条永久停留。
  routeLoadingTimer = window.setTimeout(() => {
    routeLoading.value = false
    routeLoadingTimer = null
  }, 10_000)
}

function endRouteLoading() {
  routeLoading.value = false
  window.clearTimeout(routeLoadingTimer)
  routeLoadingTimer = null
}

removeBeforeRoute = router.beforeEach((to, from, next) => {
  if (to.fullPath !== from.fullPath) startRouteLoading()
  next()
})
removeAfterRoute = router.afterEach(() => endRouteLoading())

onMounted(() => {
  syncDesktopSidebar()
  window.addEventListener('resize', syncDesktopSidebar)
  refreshDynamicBadges()
  // 页面隐藏时停掉 60s 徽标轮询；短暂切标签不立刻补刷（避免 5 个统计接口一起涌出），
  // 离开超过 1 分钟才在恢复时补一次。
  badgeTimer = createVisibilityAwareInterval(refreshDynamicBadges, 60_000, {
    minHiddenMsBeforeRefresh: 60_000,
  })
})

onBeforeUnmount(() => {
  removeBeforeRoute?.()
  removeAfterRoute?.()
  window.removeEventListener('resize', syncDesktopSidebar)
  if (routeLoadingTimer !== null) {
    window.clearTimeout(routeLoadingTimer)
    routeLoadingTimer = null
  }
  badgeTimer?.stop()
  badgeTimer = null
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer)
    toastTimer = null
  }
})
</script>

<template>
  <div
    class="dgv3 app role-portal"
    :class="[`role-${rolePlatform.archetype}`, { 'is-mobile-open': mobileSidebarOpen }]"
    :data-role="rolePlatform.key"
  >
    <SidebarConsole
      :badges="dynamicBadges"
      :current-path="route.path"
      @navigate="handleSidebarNavigate"
    />

    <div class="main">
      <TopToolbar
        :groups="groups"
        :group-label="activeGroup?.label || '工作台'"
        :page-title="crumbTitle"
        :unread-count="unreadCount"
        :sidebar-open="mobileSidebarOpen"
        @navigate="handleNavigate"
        @open-notification-drawer="openNotificationDrawer"
        @toggle-sidebar="toggleMobileSidebar"
      />

      <ContentArea :title="pageTitle">
        <router-view v-slot="{ Component }">
          <Transition name="page">
            <component :is="Component" @notify="notify" />
          </Transition>
        </router-view>
      </ContentArea>
    </div>

    <!-- 移动端侧栏遮罩 -->
    <div
      class="sidebar-overlay"
      :class="{ 'is-visible': mobileSidebarOpen }"
      aria-hidden="true"
      @click="closeMobileSidebar"
    ></div>

    <!-- 全局轻提示 -->
    <Transition name="toast">
      <div v-if="toast" class="toast" role="status">
        <ShieldCheck :size="15" aria-hidden="true" />
        <span>{{ toast }}</span>
      </div>
    </Transition>

    <!-- 全局通知抽屉 -->
    <NotificationDrawer
      :visible="notificationDrawerVisible"
      :badges="dynamicBadges"
      @close="closeNotificationDrawer"
      @badge-refresh="handleBadgeRefresh"
    />

    <!-- 全局紧急警报 -->
    <GlobalAlarmModal />

    <!-- v7 确认框 / 输入框（useV7Ui 的 Promise 驱动） -->
    <V7Overlay />

    <div class="grain" aria-hidden="true"></div>
  </div>
</template>

<style scoped>
/* v3 外壳样式由 src/styles/dg-v3.css（.dgv3 作用域）统一提供，这里只做极少量补偿 */
.dgv3.app :deep(.sidebar-overlay) {
  display: none;
}
@media (max-width: 900px) {
  .dgv3.app :deep(.sidebar-overlay.is-visible) {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 40;
  }
}
</style>
