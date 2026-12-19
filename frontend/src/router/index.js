import { createRouter, createWebHistory } from 'vue-router'
import {
  canAccessPath,
  clearAuthSession,
  getAuthRole,
  getAuthToken,
  getHomePathByRole,
  hasPermission,
  isTokenExpired,
  redirectToLogin,
} from '../stores/auth'
import { recordPageNotFound, recordPermissionDenied } from '../utils/auditClient'
// 首屏拆包（2026-12 流畅度专项）：
// WelcomePage 与 MainLayout 原先 eager import，把欢迎页 ≈27.6 kB 与主布局树
// （TopToolbar / SidebarNav / NotificationDrawer 等 ≈59 kB）全部压进入口 chunk。
// 改为路由级懒加载后，入口只保留 main/App/router 与登录态所需的 services；
// `/` 的首屏体验由 main.js 在 app.use(pinia) 之后显式调用的
// prefetchFirstScreenChunks() 兜底（⚠️ 不能放回本文件模块顶层：它依赖 auth store，
// 详见该函数注释里的 P8 白屏复盘）。
const WelcomePage = () => import(/* webpackChunkName: "welcome" */ '../views/WelcomePage.vue')
const DashboardLayout = () =>
  import(/* webpackChunkName: "main-layout" */ '../layouts/MainLayout.vue') // 使用新版 MainLayout

// 懒加载所有页面组件（首屏只加载 Layout 和 WelcomePage）
// 使用直接返回 import() 即可,Vue Router 4 自动按路由级代码分割,
// 无需再用 defineAsyncComponent() 包一层(后者会触发警告并丢失部分 router 特性)
// v8 视觉方案试点页（单一工作面 + 真实地理态势），只挂在 /dashboard 首页；
// 原 OverviewPage.vue 未改动，回退只需把下面路由的 component 换回去。
const RoleDashboardPage = () =>
  import(/* webpackChunkName: "role-dashboard" */ '../views/RoleDashboardPage.vue')
const HazardsListPage = () =>
  import(/* webpackChunkName: "hazard" */ '../views/hazard/HazardsListPage.vue')
const HazardDetailPage = () =>
  import(/* webpackChunkName: "hazard" */ '../views/hazard/HazardDetailPage.vue')
const TaskDetailPage = () =>
  import(/* webpackChunkName: "hazard" */ '../views/hazard/TaskDetailPage.vue')
const DeviceDetailPage = () =>
  import(/* webpackChunkName: "device" */ '../views/device/DeviceDetailPage.vue')
const WarningDetailPage = () =>
  import(/* webpackChunkName: "warning" */ '../views/warning/WarningDetailPage.vue')
const SettingsPage = () =>
  import(/* webpackChunkName: "settings" */ '../views/settings/SettingsPage.vue')
const RuleEnginePage = () =>
  import(/* webpackChunkName: "settings" */ '../views/settings/RuleEnginePage.vue')
const FieldInspectionEntry = () =>
  import(/* webpackChunkName: "hazard" */ '../views/hazard/FieldInspectionEntry.vue')
// AI 研判工作区：巡检任务 / 推理结果 / 综合研判 合成一屏三 Tab
const AiWorkspace = () =>
  import(/* webpackChunkName: "ai" */ '../views/workspaces/AiWorkspace.vue')
// B1（2026-11-13）：时相对比恢复为独立页面，不再 redirect 到实时地图。
const RealTimeMapPage = () =>
  import(/* webpackChunkName: "monitor" */ '../views/monitor/RealTimeMapPage.vue')
// WarningResolvePage、MessageCenterPage、TodoCenterPage、ApprovalCenterPage 已迁移至全局通知抽屉，路由已重定向
const DisasterForecastPage = () =>
  import(/* webpackChunkName: "ai" */ '../views/ai/DisasterForecastPage.vue')
const DamageAssessmentPage = () =>
  import(/* webpackChunkName: "ai" */ '../views/ai/DamageAssessmentPage.vue')
const PersonnelManagePage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/PersonnelManagePage.vue')
const MobileCommandPage = () =>
  import(/* webpackChunkName: "mobile" */ '../views/mobile/MobileCommandPage.vue')
const HelpCenterPage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/HelpCenterPage.vue')
const CommandScreenPage = () =>
  import(/* webpackChunkName: "screen" */ '../views/screen/CommandScreenPage.vue')
const WorkbenchPage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/WorkbenchPage.vue')
const DataManagePage = () =>
  import(/* webpackChunkName: "data" */ '../views/data/DataManagePage.vue')
// 注册 / 审核：匿名注册页不进首屏 chunk，审核页归入 system 分包
const RegisterPage = () => import(/* webpackChunkName: "register" */ '../views/RegisterPage.vue')
const AdminApplicationsPage = () =>
  import(/* webpackChunkName: "system" */ '../views/AdminApplicationsPage.vue')
const UserManagementPage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/UserManagementPage.vue')
const AuditLogPage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/AuditLogPage.vue')
const SystemMonitorPage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/SystemMonitorPage.vue')
const EventCenterPage = () =>
  import(/* webpackChunkName: "system" */ '../views/system/EventCenterPage.vue')
const ModelManagePage = () => import(/* webpackChunkName: "ai" */ '../views/ai/ModelManagePage.vue')
// 2026-12-17：专项分析（区域专项/时相对比/气象分析/统计分析）与调度（调度/路径）
// 各自收成一个工作区，子能力在同一屏用 Tab 切换，不再各占一个菜单。
const AnalysisWorkspace = () =>
  import(/* webpackChunkName: "monitor" */ '../views/workspaces/AnalysisWorkspace.vue')
// 2026-12-17：子功能收口——应急处置/调度/路径、核验/巡检/会签、预警/事件 各收进一个工作区
const EmergencyWorkspace = () =>
  import(/* webpackChunkName: "warning" */ '../views/workspaces/EmergencyWorkspace.vue')
const VerificationWorkspace = () =>
  import(/* webpackChunkName: "hazard" */ '../views/workspaces/VerificationWorkspace.vue')
const WarningsWorkspace = () =>
  import(/* webpackChunkName: "warning" */ '../views/workspaces/WarningsWorkspace.vue')
// 工作区收口（2026-12-17）：把「同一条链路上的子能力」合成一个界面里的 Tab，
// 子页面组件本身不动，旧路由保留并重定向到对应 Tab，深链与权限码全部继续可用。
const DevicesWorkspace = () =>
  import(/* webpackChunkName: "device" */ '../views/workspaces/DevicesWorkspace.vue')
const AccountSecurityPage = () =>
  import(/* webpackChunkName: "settings" */ '../views/settings/AccountSecurityPage.vue')
const ProfilePage = () =>
  import(/* webpackChunkName: "settings" */ '../views/settings/ProfilePage.vue')
const ConfirmationSignPage = () =>
  import(/* webpackChunkName: "hazard" */ '../views/hazard/ConfirmationSignPage.vue')
// 403 整页错误已移除（2026-12）：角色没有的入口在菜单层就不出现，
// 手输越权 URL 由守卫回落角色首页并提示一次，不再渲染「无权访问」页。
const ServerErrorPage = () => import(/* webpackChunkName: "error" */ '../views/ServerErrorPage.vue')

// 404 页面走 SFC（2026-12 修）：原先用 `{ template: '...' }` 内联对象，
// Vue 3 运行时构建不含模板编译器 → 路由切过去了但页面空白（既有缺陷）。
const NotFoundPage = () => import(/* webpackChunkName: "error" */ '../views/NotFoundPage.vue')

/**
 * 首屏预取：WelcomePage / MainLayout 改为路由级懒加载后，入口 JS 解析完立即
 * 按当前地址拉取真正要用的那个 chunk，与 main.js 的 `await initBackendMode()`
 * 并行执行。这样从 `/` 首次进入时，welcome chunk 的请求不会被业务初始化拖后，
 * 视觉上仍是「入口 → 页面」两跳，不会出现拆包导致的长白屏。
 * 已有 token 的直链用户不会被误预取 WelcomePage（守卫会把他们送去 dashboard）。
 *
 * ⚠️ 调用时机（P8 白屏事故的根因，勿改回模块顶层立即执行）：
 * 本函数内部读 auth store（getAuthToken / isTokenExpired → useAuthStore），而
 * `useAuthStore()` 在没有 active pinia 时会抛 `Cannot read properties of
 * undefined (reading '_s')`。必须在 `main.js` 的 `app.use(pinia)` **之后**调用；
 * 曾经写在 router 模块顶层立即调用，导致 pinia 尚未安装就执行、bootstrap 中断、
 * `#app` 永远为空 → 公开页 `/` 整页白屏。
 * 另外这里做了 try/catch 兜底：预取只是性能优化，任何异常都不允许影响启动。
 *
 * @returns {void}
 */
export function prefetchFirstScreenChunks() {
  if (typeof window === 'undefined') {
    return
  }
  try {
    const pathname = window.location.pathname || '/'
    if (pathname === '/' || pathname === '/welcome' || pathname === '/login') {
      const token = getAuthToken()
      const keepWelcome =
        !token ||
        isTokenExpired() ||
        new URLSearchParams(window.location.search).get('login') === 'true'
      if (keepWelcome) {
        void WelcomePage().catch(() => {})
      }
      return
    }
    if (/^\/(dashboard|admin)(\/|$)/.test(pathname)) {
      void DashboardLayout().catch(() => {})
    }
  } catch (err) {
    // 例如调用方把时机提前到 app.use(pinia) 之前：跳过预取即可，绝不冒泡到启动流程。
    console.warn('[prefetch] 首屏 chunk 预取已跳过:', err?.message ?? err)
  }
}

/**
 * Cesium 控件样式按需注入。
 *
 * vite-plugin-cesium 默认把 `/cesium/Widgets/widgets.css`（≈30.7 kB）直接写进
 * index.html，是全站首屏唯一的 render-blocking 外部样式；但只有会实例化 Cesium
 * 的页面才用得上它。这里改由真正需要它的路由在进入前注入：首屏不再等待这个
 * 请求，地图/大屏页首次进入时照常按同一 URL 加载同一份 CSS，视觉零变化。
 * （样式表内容与层叠位置（head 末尾）不变，仅加载时机改为按需。）
 */
const CESIUM_WIDGETS_CSS_HREF = '/cesium/Widgets/widgets.css'
// 使用 mapService（Cesium）的页面路由名；confirmation-detail 复用 HazardDetailPage。
const CESIUM_ROUTE_NAMES = new Set([
  'command-screen',
  'overview',
  'real-time-map',
  'weather',
  'hazard-detail',
  'confirmation-detail',
  'resource-dispatch',
])
let cesiumWidgetsCssPromise = null
function ensureCesiumWidgetsCss() {
  if (cesiumWidgetsCssPromise) {
    return cesiumWidgetsCssPromise
  }
  if (typeof document === 'undefined') {
    cesiumWidgetsCssPromise = Promise.resolve()
    return cesiumWidgetsCssPromise
  }
  const existing = document.querySelector('link[data-dg-cesium-widgets]')
  if (existing) {
    cesiumWidgetsCssPromise = Promise.resolve()
    return cesiumWidgetsCssPromise
  }
  cesiumWidgetsCssPromise = new Promise((resolve) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = CESIUM_WIDGETS_CSS_HREF
    link.dataset.dgCesiumWidgets = 'true'
    link.onload = () => resolve()
    // 与原先静态 <link> 一致：加载失败不阻断页面（只是控件样式缺失）
    link.onerror = () => resolve()
    document.head.appendChild(link)
  })
  return cesiumWidgetsCssPromise
}

// 路由名 → 权限编码映射（目标架构 20 个仪表盘内路由）
// 导出以便 tests/roleMenuConsistency.spec.js 做「菜单可见性 × 权限码」一致性校验，
// 防止再次出现「菜单能点、进去 403 无权限」的漂移。
export const routePermissionMap = {
  overview: 'overview:view',
  'hazards-list': 'hazards:view',
  'hazard-detail': 'hazards:view',
  'devices-list': 'devices:view',
  'device-detail': 'devices:view',
  'warnings-list': 'warnings:view',
  'warning-detail': 'warnings:view',
  'warning-create': 'warnings:create',
  emergency: 'emergency:view',
  analytics: 'analytics:view',
  weather: 'weather:view',
  'ai-insight': 'ai:insight:view',
  'ai-tasks': 'ai:task:view',
  'ai-results': 'ai:result:view',
  'real-time-map': 'map:view',
  'confirmation-workbench': 'confirmation:view',
  'confirmation-detail': 'confirmation:view',
  'resource-dispatch': 'resource:view',
  'data-sources': 'datasource:view',
  'data-sync': 'sync:view',
  'user-management': 'users:view',
  'audit-log': 'audit:view',
  'system-monitor': 'monitor:view',
  'message-center': 'messages:view',
  'todo-center': 'todo:view',
  'approval-center': 'approval:view',
  'event-center': 'events:view',
  'event-detail': 'events:view',
  'zone-dashboard': 'zone:view',
  'warning-delivery': 'warnings:view',
  'ai-models': 'ai:model:view',
  'ota-manage': 'devices:ota',
  'notice-templates': 'notice:view',
  'data-catalog': 'data:catalog:view',
  // R11 P1-A5：个人中心类页面用 profile:*，不要求系统设置权限。
  // 旧值 settings:view 让 emergency_commander / ai_engineer 的头像菜单全部 403。
  profile: 'profile:view',
  'account-security': 'profile:edit',
  'help-center': 'profile:view',
  // R11 P1-A5：规则引擎后端所有端点用 rules:view / rules:edit，
  // 旧值 settings:view 与后端漂移，ai_engineer 与 expert 菜单可点但 403。
  'rule-engine': 'rules:view',
  settings: 'settings:view',
  // 2026-12-12：device-map 已合并进 real-time-map 并降级为 redirect（redirect 路由无 name，
  // 权限判定落在 real-time-map 上），此处不再登记 'device-map'。
  // P0 阶段新增
  // R11 P1-A5：后端 PathPlanningController 的进入条件是 resource:view（只读），
  // 旧值 resource:dispatch 比后端更严，导致 expert / attendant 菜单可点但路由 403。
  'route-planning': 'resource:view',
  'warning-resolve': 'warnings:close',
  'confirmation-sign': 'confirmation:view',
  'confirmation-sign-event': 'confirmation:view',
  // P1 新增
  'disaster-forecast': 'ai:forecast:view',
  'damage-assessment': 'ai:forecast:view',
  'field-inspection': 'inspection:view',
  'personnel-manage': 'personnel:view',
  'mobile-command': 'overview:view',
  'notification-channels': 'notice:view',
  // 注册申请审核。后端已统一为 hasAuthority('users:approve')（R11 P1-A4）。
  // 该码只加在 ROLE_PERMISSION_MAP.admin，因此非 admin 走到这里会被拦到 403。
  'admin-applications': 'users:approve',
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'welcome',
      component: WelcomePage,
      // WelcomePage 自带 h1（.hero-title）：禁止布局层再输出 sr-only h1
      meta: { public: true, hidePageTitle: true },
    },
    {
      path: '/screen',
      name: 'command-screen',
      component: CommandScreenPage,
      meta: { public: true },
    },
    {
      path: '/mobile',
      name: 'mobile-command',
      component: MobileCommandPage,
      meta: { public: true },
    },
    {
      path: '/welcome',
      redirect: '/',
    },
    {
      path: '/login',
      redirect: () => {
        return { path: '/', query: { login: 'true' } }
      },
      meta: { public: true },
    },
    {
      // 注册申请页：匿名可访问（后端 SecurityConfig 对 /api/auth/register* 是 permitAll）。
      // meta 不设 requiresAuth，登录与未登录都能进来。
      path: '/register',
      name: 'register',
      component: RegisterPage,
      // RegisterPage 自带 h1（申请账号 / 申请已提交）
      meta: { public: true, hidePageTitle: true },
    },
    {
      path: '/dashboard',
      component: DashboardLayout,
      meta: { requiresAuth: true },
      children: [
        // 监测与态势
        // meta.skin 是氛围玻璃皮肤的唯一开关（裁定 1a）：目前只给 overview 开。
        // 写入由 composables/useGlassSkin.js 统一负责，页面/组件不得自己写 data-skin。
        { path: '', name: 'overview', component: RoleDashboardPage, meta: { hidePageTitle: true } },
        { path: 'overview', redirect: { name: 'overview' } },
        {
          path: 'real-time-map',
          name: 'real-time-map',
          component: RealTimeMapPage,
        },
        // AI 与事件
        // 2026-12-17：巡检任务 / 推理结果 / 综合研判 合并成一个「AI 研判」工作区，
        // 三段在同一屏用 Tab 切换；旧地址保留为深链（含任务详情）。
        {
          path: 'ai-insight',
          name: 'ai-insight',
          component: AiWorkspace,
          meta: { hidePageTitle: true },
        },
        {
          path: 'ai-tasks',
          children: [
            { path: '', name: 'ai-tasks', redirect: { path: '/dashboard/ai-insight', query: { tab: 'tasks' } } },
            {
              path: ':id',
              name: 'task-detail',
              component: TaskDetailPage,
              props: true,
              meta: { showAiAssistant: true }, // AI 助手在任务详情页显示
            },
          ],
        },
        {
          path: 'ai-results',
          name: 'ai-results',
          redirect: { path: '/dashboard/ai-insight', query: { tab: 'results' } },
        },
        {
          path: 'hazards',
          children: [
            { path: '', name: 'hazards-list', component: HazardsListPage },
            {
              path: ':id',
              name: 'hazard-detail',
              component: HazardDetailPage,
              props: true,
              meta: { showAiAssistant: true, hidePageTitle: true }, // AI 助手在灾害点详情页显示
            },
          ],
        },
        {
          path: 'confirmation-workbench',
          children: [
            {
              path: '',
              name: 'confirmation-workbench',
              component: VerificationWorkspace,
              meta: { hidePageTitle: true },
            },
            {
              path: ':id',
              name: 'confirmation-detail',
              component: HazardDetailPage,
              props: true,
              // 复用 HazardDetailPage（自带 h1），同样禁止布局层再出 sr-only h1
              meta: { showAiAssistant: true, hidePageTitle: true }, // AI 助手在确认详情页显示
            },
          ],
        },
        // 预警与处置
        {
          path: 'warnings',
          children: [
            { path: '', name: 'warnings-list', component: WarningsWorkspace, meta: { hidePageTitle: true } },
            {
              path: 'create',
              redirect: { name: 'warnings-list' },
            },
            {
              path: ':id',
              name: 'warning-detail',
              component: WarningDetailPage,
              props: true,
              meta: { showAiAssistant: true, hidePageTitle: true }, // AI 助手在预警详情页显示
            },
          ],
        },
        {
          path: 'emergency',
          name: 'emergency',
          component: EmergencyWorkspace,
          meta: { hidePageTitle: true },
        },
        // 资源调度 / 路径规划已并入「应急任务」工作区的页签，旧地址保留为深链
        {
          path: 'resource-dispatch',
          name: 'resource-dispatch',
          redirect: { path: '/dashboard/emergency', query: { tab: 'dispatch' } },
        },
        // 数据与模型
        {
          path: 'devices',
          children: [
            // 设备工作区：台账 + OTA 升级在同一屏用 Tab 切换（OTA 不再单独占菜单）
            {
              path: '',
              name: 'devices-list',
              component: DevicesWorkspace,
              meta: { skin: 'glass' },
            },
            {
              path: ':id',
              name: 'device-detail',
              component: DeviceDetailPage,
              props: true,
              meta: { showAiAssistant: true }, // AI 助手在设备详情页显示
            },
          ],
        },
        {
          path: 'data-manage',
          name: 'data-manage',
          component: DataManagePage,
        },
        // 数据链路三段并入数据工作区：数据源接入 / 同步监控 / 资产目录
        { path: 'data-sources', redirect: '/dashboard/data-manage?tab=sources' },
        { path: 'data-sync', redirect: '/dashboard/data-manage?tab=sync' },
        // WeatherPage 自带 h1
        { path: 'weather', name: 'weather', redirect: { path: '/dashboard/zone', query: { tab: 'weather' } } },
        { path: 'analytics', name: 'analytics', redirect: { path: '/dashboard/zone', query: { tab: 'analytics' } } },
        // 以下路由已废弃，重定向到新地址
        { path: 'history-hazards', redirect: '/dashboard/analytics' },
        // B1：时相对比页面已实现（见 views/ai/SatelliteComparePage.vue），旧地址直达真实页面。
        { path: 'satellite-compare', name: 'satellite-compare', redirect: { path: '/dashboard/zone', query: { tab: 'compare' } } },
        { path: 'warning-config', redirect: '/dashboard/warnings' },
        // R7：社交媒体舆情页从未实现；菜单已撤下，旧 redirect 会把人带到无关的隐患列表，一并移除。
        { path: 'reports', redirect: '/dashboard/analytics' },
        { path: 'backup-recovery', redirect: '/dashboard/system-monitor' },
        { path: 'plans', redirect: '/dashboard/emergency' },
        {
          path: 'user-management',
          name: 'user-management',
          component: UserManagementPage,
        },
        { path: 'audit-log', name: 'audit-log', component: AuditLogPage },
        {
          path: 'system-monitor',
          name: 'system-monitor',
          component: SystemMonitorPage,
        },
        {
          path: 'workbench',
          name: 'workbench',
          component: WorkbenchPage,
          meta: { hidePageTitle: true }, // 工作台自带 h1
        },
        {
          path: 'message-center',
          redirect: { path: '/dashboard', query: { openNotification: 'true' } },
        },
        {
          path: 'todo',
          redirect: { path: '/dashboard', query: { openNotification: 'true' } },
        },
        {
          path: 'approvals',
          redirect: { path: '/dashboard', query: { openNotification: 'true' } },
        },
        {
          // v3：事件中心独立成页（设计稿 14），与预警处置共用「预警列表 / 事件中心」页签
          path: 'events',
          name: 'event-center',
          component: EventCenterPage,
          meta: { hidePageTitle: true },
        },
        {
          path: 'events/:code',
          name: 'event-detail',
          component: EventCenterPage,
          props: true,
        },
        {
          path: 'ai-models',
          name: 'ai-models',
          component: ModelManagePage,
        },
        {
          path: 'devices/ota',
          name: 'ota-manage',
          redirect: '/dashboard/devices?tab=ota',
        },
        // 2026-12-17：通知模板并入「系统设置」的一个 Tab
        {
          path: 'notice-templates',
          name: 'notice-templates',
          redirect: '/dashboard/settings?tab=notice',
        },
        {
          path: 'data-catalog',
          name: 'data-catalog',
          redirect: '/dashboard/data-manage?tab=catalog',
        },
        {
          path: 'account-security',
          name: 'account-security',
          component: AccountSecurityPage,
        },
        // 2026-12-17：规则引擎从系统设置重定向改为独立页面（rules:view 即可访问）
        {
          path: 'rule-engine',
          name: 'rule-engine',
          component: RuleEnginePage,
        },
        {
          path: 'zone/:kind?/:region?',
          name: 'zone-dashboard',
          component: AnalysisWorkspace,
        },
        {
          path: 'warnings/:id/delivery',
          redirect: (to) => ({
            path: `/dashboard/warnings/${to.params.id}`,
            query: { tab: 'delivery' },
          }),
        },
        { path: 'settings', name: 'settings', component: SettingsPage },
        {
          // 2026-12-12：设备地图与实时监测地图合并为「监测地图」——
          // 地图即主角，Tab 只切图层（态势 / 设备 / 轨迹），不切布局。
          // 旧路径保留为跳转，书签与外部链接不断。
          path: 'device-map',
          redirect: { name: 'real-time-map' },
        },
        // P0 阶段新增路由
        {
          path: 'route-planning',
          name: 'route-planning',
          redirect: { path: '/dashboard/emergency', query: { tab: 'route' } },
        },
        {
          path: 'warnings/:id/resolve',
          redirect: (to) => ({
            path: `/dashboard/warnings/${to.params.id}`,
            query: { tab: 'resolve' },
          }),
        },
        {
          path: 'profile',
          name: 'profile',
          component: ProfilePage,
        },
        {
          // 会签与转派并入「隐患核验」工作区页签；带事件 id 的深链保留
          path: 'confirmation-sign',
          name: 'confirmation-sign',
          redirect: { path: '/dashboard/confirmation-workbench', query: { tab: 'sign' } },
        },
        {
          path: 'confirmation-sign/:id',
          name: 'confirmation-sign-event',
          component: ConfirmationSignPage,
          props: true,
        },
        // P1 AI 预测与评估
        {
          path: 'disaster-forecast',
          name: 'disaster-forecast',
          component: DisasterForecastPage,
          meta: { hidePageTitle: true }, // DisasterForecastPage 自带 h1
        },
        {
          path: 'damage-assessment',
          name: 'damage-assessment',
          component: DamageAssessmentPage,
        },
        // P1 现场巡检 + 人员管理
        {
          // 现场巡检：有核验权限的角色进入合并后的「隐患核验」巡检页签；
          // 现场运维（无 confirmation:view）直接渲染巡检页，避免重定向后被拦截。
          path: 'field-inspection',
          name: 'field-inspection',
          component: FieldInspectionEntry,
        },
        {
          path: 'personnel',
          name: 'personnel-manage',
          component: PersonnelManagePage,
        },
        {
          path: 'help',
          name: 'help-center',
          component: HelpCenterPage,
        },
        {
          // 2026-12-17：通知渠道并入「系统设置」的一个 Tab
          path: 'notification-channels',
          name: 'notification-channels',
          redirect: '/dashboard/settings?tab=channels',
        },
        // 错误页
        {
          path: 'error/500',
          name: 'server-error',
          component: ServerErrorPage,
          meta: { public: true, hidePageTitle: true }, // ServerErrorPage 自带 h1
        },
      ],
    },
    {
      // 注册申请审核挂在 /admin 下而不是 /dashboard 下，但仍复用同一套 MainLayout：
      // /admin 是独立的命名空间，不会落进任何角色的 /dashboard 菜单路径；
      // 真正的访问控制来自 routePermissionMap["admin-applications"] = users:approve，
      // 该权限码只存在于 ROLE_PERMISSION_MAP.admin，其余角色会被守卫拦到 403。
      // （R8 起 canAccessPath 已按 '/' 边界匹配，历史「/dashboard 前缀误放行」理由不再适用。）
      path: '/admin',
      component: DashboardLayout,
      meta: { requiresAuth: true },
      children: [
        {
          path: 'applications',
          name: 'admin-applications',
          component: AdminApplicationsPage,
        },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: NotFoundPage,
      meta: { public: true },
    },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) {
      return savedPosition
    }
    if (to.hash) {
      return { el: to.hash, top: 18 }
    }
    return { top: 0 }
  },
})

// 真正要渲染目标页面前的最后一小步：按路由补齐非首屏全局资源（当前只有 Cesium 控件样式）。
// 失败不阻断导航，保证「资源慢」永远不会把页面卡死。
async function ensureRouteExtraAssets(to) {
  if (CESIUM_ROUTE_NAMES.has(to.name)) {
    try {
      await ensureCesiumWidgetsCss()
    } catch {
      /* 样式加载失败不影响页面功能 */
    }
  }
}

router.beforeEach(async (to) => {
  // 「地址不存在」与「存在但无权」是两件事：前者是手输/旧书签，后者是权限问题。
  // 路由表里的 catch-all 会把前者带到 not-found（页面不存在），这里顺手留一条
  // debug 记录，便于把 404 与越权在日志里分开看。
  if (to.name === 'not-found') {
    recordPageNotFound({ role: getAuthRole(), target: to.fullPath })
  }

  if (to.meta.public) {
    const token = getAuthToken()
    if (to.path === '/') {
      if (token && !isTokenExpired() && to.query.login === 'true') {
        return true
      }
      if (token && !isTokenExpired()) {
        const home = getHomePathByRole(getAuthRole())
        // 首页为空 = 角色未配置可访问模块或 session 残留脏角色，按未登录显示欢迎页
        if (home) {
          return { path: home }
        }
        clearAuthSession()
        return true
      }
      // `/` 是带 Cesium 样式的公开页不会用到；保持直接返回，首屏不多拉任何资源
      return true
    }
    if (to.path === '/login' && token && !isTokenExpired()) {
      const home = getHomePathByRole(getAuthRole())
      if (home) {
        return { path: home }
      }
      clearAuthSession()
      return true
    }
    await ensureRouteExtraAssets(to)
    return true
  }

  const token = getAuthToken()
  if (!token || isTokenExpired()) {
    console.warn('路由被拦截(未登录或 token 过期):', to.path)
    if (token && isTokenExpired()) {
      redirectToLogin()
    }
    return { path: '/', query: { login: 'true', redirect: to.fullPath } }
  }

  const role = getAuthRole()
  const home = getHomePathByRole(role)

  // 角色不在矩阵内（脏 session / 后端新增角色尚未同步到前端）或矩阵里没有任何
  // 可访问页：清 session 回登录页重新认证，不再渲染「无权访问」整页错误。
  if (!home) {
    console.warn('路由被拦截(角色未配置可访问模块):', to.path, 'role =', role)
    clearAuthSession()
    return { path: '/', query: { login: 'true', reason: 'role-unmapped' } }
  }

  const pathAllowed = canAccessPath(role, to.path)
  const routePermission = routePermissionMap[to.name]
  const permissionAllowed = !routePermission || hasPermission(role, routePermission)

  if (pathAllowed && permissionAllowed) {
    await ensureRouteExtraAssets(to)
    return true
  }

  // 越权直达（手输 URL / 旧书签 / 收藏夹）：静默回落到角色首页并附一次提示。
  // 菜单已按角色过滤，正常点击根本走不到这里；所以不再为它保留整页 403。
  // 客户端留痕：角色 / 目标路由 / 回落地址 / 时间，console + 上报占位（见 auditClient.js）。
  if (to.path !== home) {
    recordPermissionDenied({
      role,
      target: to.fullPath,
      fallback: home,
      required: routePermission ?? null,
    })
    return { path: home, query: { denied: to.path } }
  }

  // 落在首页仍不通过 = 菜单 / 权限码 / 路由三处配置自相矛盾。
  // 停在首页会每次刷新都撞墙，按配置错误处理：清 session 回登录页，并把线索打到控制台。
  console.error(
    '路由被拦截(角色首页配置矛盾):',
    home,
    'role =',
    role,
    'pathAllowed =',
    pathAllowed,
    'permission =',
    routePermission
  )
  clearAuthSession()
  return { path: '/', query: { login: 'true', reason: 'role-unmapped' } }
})

// ── 开发专用预览路由（Phase 2-A）──
// import.meta.env.DEV 门控：生产构建时该分支被静态替换为 false 并摇树移除，
// 两个 dev 预览页不会进入 dist；也不注册进生产菜单。
if (import.meta.env.DEV) {
  router.addRoute({
    path: '/__dev/iconkit',
    name: 'dev-iconkit',
    component: () => import('../dev/IconKitPreview.vue'),
  })
  router.addRoute({
    path: '/__dev/blind-icons',
    name: 'dev-blind-icons',
    component: () => import('../dev/BlindIconTest.vue'),
  })
  router.addRoute({
    path: '/__dev/material-audit',
    name: 'dev-material-audit',
    component: () => import('../dev/MaterialAudit.vue'),
  })
  router.addRoute({
    path: '/__dev/blind-quiz',
    name: 'dev-blind-quiz',
    component: () => import('../dev/BlindQuiz.vue'),
  })
  router.addRoute({
    path: '/__dev/material-audit-batch',
    name: 'dev-material-audit-batch',
    component: () => import('../dev/MaterialAuditBatch.vue'),
  })
}

export default router

