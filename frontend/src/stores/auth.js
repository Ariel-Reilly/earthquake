/**
 * 认证状态 Pinia store + 兼容层。
 *
 * Step 4 引入 Pinia: 单例存储 token/user,所有 view/composable 通过 store 读取。
 * 兼容旧函数 API(getAuthToken / setAuthSession 等)继续可用,内部委托给 store,
 * 这样现有 50+ 调用点不需要修改。
 *
 * 角色 / 权限矩阵依旧以纯数据形式导出(ROLE_OPTIONS / ROLE_MENU_MAP /
 * ROLE_PERMISSION_MAP), 不放进 store 因为它们是静态配置而非运行时状态。
 */

import { defineStore } from 'pinia'

// 持久化 key 与角色定义
const TOKEN_KEY = 'disasterguard_token'
const USER_KEY = 'disasterguard_user'

export const ROLE_OPTIONS = [
  {
    value: 'admin',
    label: '超管',
    description: '平台最高权限，拥有全部模块访问权限，负责系统初始化和极端故障恢复',
  },
  {
    value: 'system-admin',
    label: '系统管理员',
    description: '负责系统运维、日志审计和用户管理，管系统不管业务',
  },
  {
    value: 'emergency-commander',
    label: '应急指挥',
    description: '灾害发生时的最高指挥官，负责态势研判、预警发布和资源调度',
  },
  {
    value: 'attendant',
    label: '值班员',
    description: '7×24 小时盯屏，AI 初筛的第一响应人，负责初审和草稿起草',
  },
  {
    value: 'expert',
    label: '领域专家',
    description: '提供专业背书，防止 AI 误报漏报，负责二次确认和会签复核',
  },
  {
    value: 'ai-engineer',
    label: 'AI工程师',
    description: '负责模型迭代、规则配置和数据管道，造模型的不管业务',
  },
  {
    value: 'maintenance',
    label: '现场运维',
    description: '负责设备安装、抢修和状态回报，一线设备保障',
  },
]

export const ROLE_HOME_MAP = {
  admin: '/dashboard',
  'system-admin': '/dashboard',
  'emergency-commander': '/dashboard',
  attendant: '/dashboard',
  expert: '/dashboard',
  'ai-engineer': '/dashboard',
  maintenance: '/dashboard',
}

/**
 * 角色名规范化：后端 sys_role.role_code 使用下划线（system_admin / emergency_commander /
 * ai_engineer），而本文件的角色映射表使用连字符（system-admin / ...）。
 * 两者不一致时映射会 miss，历史上被 `?? ROLE_MENU_MAP.admin` 兜底掩盖，
 * 导致这三个角色实际拿到的是管理员的全部菜单与权限（越权）。
 * 统一在此处做一次转换，使两侧键名对齐。
 */
export function normalizeRole(role) {
  if (!role) {
    return ''
  }
  return String(role).trim().toLowerCase().replace(/_/g, '-')
}

/**
 * 角色是否存在于矩阵中。
 *
 * 后端 sys_role 只有 7 个 role_code，但 session 里可能残留任意值：旧版本曾把
 * 用户名当角色写入 localStorage（例如 username=duty 的账号存成 role:'duty'）。
 * 这类角色不该被当成「菜单恰好为空的合法角色」——那会渲染空白侧栏 + 无权访问整页
 * （2026-12 截图问题）。统一判为未知，交给登录/守卫清理，而不是给它兜底菜单。
 */
export function isKnownRole(role) {
  const normalized = normalizeRole(role)
  return Boolean(normalized) && Object.prototype.hasOwnProperty.call(ROLE_MENU_MAP, normalized)
}

/**
 * 角色首页（登录落点 / 越权回落目标）。
 *
 * 不用 `ROLE_HOME_MAP[role] ?? '/dashboard'` 硬兜底：`/dashboard` 需要 overview:view，
 * 没这个权限的角色一登录就撞权限墙。改为「配置首页可访问则用它，否则退到该角色
 * 菜单里第一个可访问的静态路径」；角色未知或菜单为空时返回 ''，由调用方决定
 * 是拒绝登录还是清 session 回登录页——绝不返回一个进不去的地址。
 */
export function resolveRoleHome(role) {
  const normalized = normalizeRole(role)
  if (!isKnownRole(normalized)) {
    return ''
  }
  const menu = ROLE_MENU_MAP[normalized] ?? []
  const configured = ROLE_HOME_MAP[normalized]
  if (configured && hasPathAccess(menu, configured)) {
    return configured
  }
  // 跳过带动态段（:id）的详情路径：它们不是可停靠的落地页
  return menu.find((p) => !p.includes(':')) ?? ''
}

export const ROLE_MENU_MAP = {
  admin: [
    '/dashboard',
    '/dashboard/real-time-map',
    '/dashboard/satellite-compare',
    '/dashboard/ai-tasks',
    '/dashboard/ai-results',
    '/dashboard/ai-insight',
    '/dashboard/disaster-forecast',
    '/dashboard/damage-assessment',
    '/dashboard/ai-models',
    '/dashboard/hazards',
    '/dashboard/confirmation-workbench',
    '/dashboard/confirmation-sign',
    '/dashboard/field-inspection',
    '/dashboard/personnel',
    '/dashboard/events',
    '/dashboard/warnings',
    '/dashboard/warnings/create',
    '/dashboard/warnings/:id/delivery',
    '/dashboard/emergency',
    '/dashboard/resource-dispatch',
    '/dashboard/route-planning',
    '/dashboard/devices',
    '/dashboard/devices/ota',
    '/dashboard/data-sources',
    '/dashboard/data-sync',
    '/dashboard/weather',
    '/dashboard/rule-engine',
    '/dashboard/analytics',
    '/dashboard/user-management',
    '/dashboard/audit-log',
    '/dashboard/system-monitor',
    '/dashboard/message-center',
    '/dashboard/todo',
    '/dashboard/approvals',
    '/dashboard/notice-templates',
    '/dashboard/data-catalog',
    '/dashboard/account-security',
    '/dashboard/settings',
    '/dashboard/profile',
    '/dashboard/zone',
    '/dashboard/workbench',
    '/dashboard/help',
    '/dashboard/data-manage',
    '/dashboard/notification-channels',
    // 注册申请审核：后端 AdminApplicationController 用 @PreAuthorize("hasRole('ADMIN')") 判定，
    // 这里同样只放进 admin，前端菜单不向 system_admin 等角色暴露入口。
    '/admin/applications',
  ],
  attendant: [
    '/dashboard',
    '/dashboard/real-time-map',
    '/dashboard/satellite-compare',
    '/dashboard/ai-tasks',
    '/dashboard/ai-insight',
    '/dashboard/ai-results',
    '/dashboard/hazards',
    '/dashboard/confirmation-workbench',
    '/dashboard/confirmation-sign',
    '/dashboard/field-inspection',
    '/dashboard/personnel',
    '/dashboard/events',
    '/dashboard/warnings',
    '/dashboard/warnings/create',
    '/dashboard/emergency',
    '/dashboard/devices',
    '/dashboard/notice-templates',
    '/dashboard/weather',
    '/dashboard/analytics',
    '/dashboard/zone',
    '/dashboard/approvals',
    '/dashboard/account-security',
    '/dashboard/message-center',
    '/dashboard/todo',
    '/dashboard/settings',
    '/dashboard/profile',
    '/dashboard/route-planning',
    '/dashboard/workbench',
    '/dashboard/help',
    '/dashboard/notification-channels',
  ],
  expert: [
    '/dashboard',
    '/dashboard/hazards',
    '/dashboard/confirmation-workbench',
    '/dashboard/confirmation-sign',
    '/dashboard/field-inspection',
    '/dashboard/personnel',
    '/dashboard/events',
    '/dashboard/ai-tasks',
    '/dashboard/ai-insight',
    '/dashboard/disaster-forecast',
    '/dashboard/damage-assessment',
    '/dashboard/ai-models',
    '/dashboard/ai-results',
    '/dashboard/warnings',
    '/dashboard/emergency',
    '/dashboard/route-planning',
    '/dashboard/approvals',
    '/dashboard/rule-engine',
    '/dashboard/analytics',
    '/dashboard/zone',
    '/dashboard/account-security',
    '/dashboard/message-center',
    '/dashboard/todo',
    '/dashboard/settings',
    '/dashboard/profile',
    '/dashboard/workbench',
    '/dashboard/help',
  ],
  maintenance: [
    '/dashboard',
    '/dashboard/real-time-map',
    '/dashboard/hazards',
    '/dashboard/devices',
    '/dashboard/devices/ota',
    '/dashboard/data-sources',
    '/dashboard/data-manage',
    '/dashboard/weather',
    '/dashboard/analytics',
    '/dashboard/zone',
    '/dashboard/field-inspection',
    '/dashboard/emergency',
    '/dashboard/resource-dispatch',
    '/dashboard/route-planning',
    '/dashboard/system-monitor',
    '/dashboard/account-security',
    '/dashboard/message-center',
    '/dashboard/todo',
    '/dashboard/settings',
    '/dashboard/profile',
    '/dashboard/workbench',
    '/dashboard/help',
  ],
  'system-admin': [
    '/dashboard',
    '/dashboard/user-management',
    '/dashboard/audit-log',
    '/dashboard/system-monitor',
    '/dashboard/data-sync',
    '/dashboard/data-manage',
    '/dashboard/account-security',
    '/dashboard/settings',
    '/dashboard/profile',
    '/dashboard/message-center',
    '/dashboard/todo',
    '/dashboard/workbench',
    '/dashboard/help',
  ],
  'emergency-commander': [
    '/dashboard',
    '/dashboard/real-time-map',
    '/dashboard/satellite-compare',
    '/dashboard/ai-tasks',
    '/dashboard/ai-results',
    '/dashboard/ai-insight',
    '/dashboard/disaster-forecast',
    '/dashboard/damage-assessment',
    '/dashboard/hazards',
    '/dashboard/confirmation-workbench',
    '/dashboard/confirmation-sign',
    '/dashboard/field-inspection',
    '/dashboard/personnel',
    '/dashboard/events',
    '/dashboard/warnings',
    '/dashboard/warnings/create',
    '/dashboard/warnings/:id/delivery',
    '/dashboard/emergency',
    '/dashboard/resource-dispatch',
    '/dashboard/route-planning',
    '/dashboard/devices',
    '/dashboard/approvals',
    '/dashboard/analytics',
    '/dashboard/zone',
    '/dashboard/account-security',
    '/dashboard/profile',
    '/dashboard/help',
  ],
  'ai-engineer': [
    '/dashboard',
    '/dashboard/ai-tasks',
    '/dashboard/ai-results',
    '/dashboard/ai-models',
    '/dashboard/ai-insight',
    '/dashboard/disaster-forecast',
    '/dashboard/damage-assessment',
    '/dashboard/rule-engine',
    '/dashboard/data-sources',
    '/dashboard/data-sync',
    '/dashboard/data-catalog',
    '/dashboard/system-monitor',
    '/dashboard/account-security',
    '/dashboard/message-center',
    '/dashboard/todo',
    '/dashboard/profile',
    '/dashboard/workbench',
    '/dashboard/help',
    '/dashboard/data-manage',
  ],
}

export const ROLE_PERMISSION_MAP = {
  admin: [
    'overview:view',
    'overview:export',
    'map:view',
    'map:export',
    'map:edit',
    'zone:view',
    'ai:task:view',
    'ai:task:create',
    'ai:task:edit',
    'ai:task:delete',
    'ai:task:retry',
    'ai:task:terminate',
    'ai:result:view',
    'ai:result:confirm',
    'ai:result:transfer',
    'ai:result:review',
    'ai:insight:view',
    'ai:insight:refresh',
    'ai:forecast:view',
    'ai:model:view',
    'ai:model:manage',
    'ai:model:edit',
    'hazards:view',
    'hazards:create',
    'hazards:edit',
    'hazards:delete',
    'hazards:export',
    'confirmation:view',
    'confirmation:claim',
    'confirmation:confirm',
    'confirmation:reject',
    'confirmation:transfer',
    'inspection:view',
    'inspection:submit',
    'personnel:view',
    'personnel:report',
    'approval:view',
    'approval:sign',
    'approval:initiate',
    'approval:approve',
    'approval:reject',
    'events:view',
    'events:transition',
    'events:reopen',
    'warnings:view',
    'warnings:confirm',
    'warnings:dispatch',
    'warnings:close',
    'warnings:create',
    'warnings:export',
    'warnings:resend',
    'warnings:edit',
    'warnings:delete',
    'notice:view',
    'notice:edit',
    'emergency:view',
    'emergency:start',
    'emergency:dispatch',
    'emergency:close',
    'emergency:export',
    'resource:view',
    'resource:dispatch',
    'resource:assign',
    'resource:create',
    'resource:edit',
    'devices:view',
    'devices:create',
    'devices:edit',
    'devices:delete',
    'devices:export',
    'devices:control',
    'devices:ota',
    'datasource:view',
    'datasource:config',
    'datasource:create',
    'datasource:edit',
    'datasource:delete',
    'sync:view',
    'sync:manage',
    'analytics:view',
    'analytics:export',
    'users:view',
    'users:create',
    'users:edit',
    'users:delete',
    'roles:view',
    'roles:edit',
    'users:approve',
    'rules:view',
    'rules:edit',
    'rules:create',
    'rules:delete',
    'audit:view',
    'audit:export',
    'monitor:view',
    'settings:view',
    'settings:edit',
    'messages:view',
    'messages:send',
    'todo:view',
    'route:view',
    'route:plan',
    'route:approve',
    'route:export',
    'sign:view',
    'sign:create',
    'sign:confirm',
    'profile:view',
    'profile:edit',
    'data:catalog:view',
    // 后端 TaskController / BackupController / PlanController / ReportController 的权限码
    // （此前只加在后端注册表，重跑 scripts/fix/sync-permission-registry.mjs 会被覆盖丢失）
    'tasks:view',
    'tasks:create',
    'tasks:edit',
    'tasks:delete',
    'tasks:export',
    'backup:view',
    'backup:manage',
    'plans:view',
    'plans:edit',
    'plans:launch',
    'reports:view',
    'reports:create',
    'reports:delete',
    // A6-1 决策（2026-11-13）：允许管理员代签。SignService 只对持有此码的角色放行他人会签，
    // 且每次代签都会写 warn 审计日志；其余角色一律保持默认拒绝。
    'sign:proxy',
    // B1 时相对比页面（恢复路由 /dashboard/satellite-compare）专用权限码，
    // data.sql 中已存在定义，这里补进运行时权限表，避免页面被方法级鉴权挡住。
    'satellite:view',
    // 2026-11-14 审查修复：admin 菜单含 /dashboard/weather，但权限矩阵漏了 weather:view，
    // 路由守卫直接 403。refresh 是同一页「刷新气象产品」按钮所需，一并补齐。
    'weather:view',
    'weather:refresh',
  ],
  attendant: [
    'overview:view',
    'overview:export',
    'map:view',
    'map:edit',
    'zone:view',
    'ai:task:view',
    'ai:task:create',
    'ai:result:view',
    'ai:result:transfer',
    'ai:insight:view',
    'ai:insight:refresh',
    'ai:forecast:view',
    'ai:model:view',
    'hazards:view',
    'hazards:create',
    'hazards:edit',
    'confirmation:view',
    'confirmation:claim',
    'confirmation:confirm',
    'confirmation:reject',
    'confirmation:transfer',
    'inspection:view',
    'inspection:submit',
    'personnel:view',
    'personnel:report',
    'warnings:view',
    'warnings:confirm',
    'warnings:dispatch',
    'warnings:create',
    'warnings:export',
    'events:view',
    'events:transition',
    'notice:view',
    'notice:edit',
    'emergency:view',
    'emergency:dispatch',
    'devices:view',
    'weather:view',
    'analytics:view',
    'approval:view',
    'approval:initiate',
    'messages:view',
    'todo:view',
    'settings:view',
    // R11 P1-A5：值班员菜单含「灾区路径规划」，该页与后端 PathPlanningController
    // 都按 resource:view 取资源点；缺此码时菜单可点、页面数据 403 空表。
    'resource:view',
    'route:view',
    'route:export',
    'sign:view',
    'sign:create',
    'profile:view',
    'profile:edit',
    'tasks:view',
    'tasks:create',
    'tasks:edit',
    'tasks:export',
    'plans:view',
    'reports:view',
    'satellite:view',
  ],
  expert: [
    'overview:view',
    'zone:view',
    'hazards:view',
    'hazards:create',
    'hazards:edit',
    'ai:task:view',
    'ai:insight:view',
    'ai:result:view',
    'ai:result:review',
    'ai:forecast:view',
    'ai:model:view',
    'confirmation:view',
    'confirmation:claim',
    'confirmation:confirm',
    'confirmation:reject',
    'confirmation:transfer',
    'inspection:view',
    'personnel:view',
    'approval:view',
    'approval:sign',
    'approval:approve',
    'approval:reject',
    'events:view',
    'warnings:view',
    'warnings:dispatch',
    'data:catalog:view',
    'emergency:view',
    'emergency:dispatch',
    'rules:view',
    'analytics:view',
    'messages:view',
    'todo:view',
    'settings:view',
    // R11 P1-A5：专家菜单含「灾区路径规划」，需要只读的资源点数据。
    'resource:view',
    'route:view',
    'sign:view',
    'sign:create',
    'sign:confirm',
    'profile:view',
    'profile:edit',
    'tasks:view',
    'tasks:create',
    'plans:view',
  ],
  maintenance: [
    'overview:view',
    'map:view',
    'zone:view',
    'hazards:view',
    'devices:view',
    'devices:create',
    'devices:edit',
    'devices:delete',
    'devices:export',
    'devices:control',
    'devices:ota',
    'datasource:view',
    'sync:view',
    'data:catalog:view',
    'weather:view',
    'weather:refresh',
    'analytics:view',
    'emergency:view',
    'emergency:dispatch',
    'resource:view',
    'resource:assign',
    'route:view',
    'inspection:view',
    'inspection:submit',
    'personnel:view',
    'personnel:report',
    'monitor:view',
    'messages:view',
    'todo:view',
    'settings:view',
    'profile:view',
    'profile:edit',
    'tasks:view',
  ],
  'system-admin': [
    'overview:view',
    'overview:export',
    'analytics:view',
    'analytics:export',
    'users:view',
    'users:create',
    'users:edit',
    'users:delete',
    'roles:view',
    'roles:edit',
    'audit:view',
    'audit:export',
    'monitor:view',
    'sync:view',
    'settings:view',
    'settings:edit',
    'messages:view',
    'messages:send',
    'todo:view',
    'profile:view',
    'profile:edit',
    'backup:view',
    'backup:manage',
    'plans:view',
    'reports:view',
    'reports:create',
    'reports:delete',
  ],
  'emergency-commander': [
    'overview:view',
    'overview:export',
    'map:view',
    'map:edit',
    'zone:view',
    'ai:task:view',
    'ai:insight:view',
    'ai:result:view',
    'ai:forecast:view',
    'hazards:view',
    'hazards:create',
    'hazards:edit',
    'confirmation:view',
    'inspection:view',
    'personnel:view',
    'events:view',
    'events:transition',
    'events:reopen',
    'sign:view',
    'sign:create',
    'sign:confirm',
    'warnings:view',
    'warnings:dispatch',
    'warnings:close',
    'warnings:create',
    'warnings:export',
    'warnings:resend',
    'notice:view',
    'emergency:view',
    'emergency:start',
    'emergency:dispatch',
    'emergency:close',
    'resource:view',
    'resource:dispatch',
    'resource:assign',
    'resource:create',
    'resource:edit',
    'route:view',
    'route:plan',
    'route:approve',
    'route:export',
    'devices:view',
    'approval:view',
    'approval:approve',
    'approval:reject',
    'analytics:view',
    'analytics:export',
    'profile:view',
    'profile:edit',
    'tasks:view',
    'plans:view',
    'plans:edit',
    'plans:launch',
    'reports:view',
    'satellite:view',
  ],
  'ai-engineer': [
    'overview:view',
    'analytics:view',
    'ai:task:view',
    'ai:task:create',
    'ai:task:edit',
    'ai:task:delete',
    'ai:task:retry',
    'ai:task:terminate',
    'ai:result:view',
    'ai:result:transfer',
    'ai:model:view',
    'ai:model:manage',
    'ai:model:edit',
    'ai:insight:view',
    'ai:insight:refresh',
    'ai:forecast:view',
    'rules:view',
    'rules:edit',
    'rules:create',
    'rules:delete',
    'datasource:view',
    'datasource:config',
    'datasource:create',
    'datasource:edit',
    'datasource:delete',
    'sync:view',
    'sync:manage',
    'data:catalog:view',
    'monitor:view',
    'messages:view',
    'todo:view',
    'profile:view',
    'profile:edit',
    'tasks:view',
    'tasks:create',
    'tasks:edit',
    'tasks:delete',
  ],
}

/**
 * 菜单路径匹配（store action 与旧函数兼容层共用）。
 *
 * 1) 只有「完全相等」或「以 '/' 为边界的子路径」才放行，
 *    避免朴素的 `path.startsWith(item.path)` 把 `/dashboard-backup`
 *    这类兄弟路径误判为可访问。
 * 2) `/dashboard` 是**所有角色菜单共有的命名空间根**，只做精确匹配、不展开子路径；
 *    否则任意角色都能靠这一条拿到全部 `/dashboard/*` 页面（R4 P1-17）。
 * 3) 错误页（404 catch-all / 500）在路由表里是 meta.public，由守卫的公开分支放行，
 *    不需要在这里额外开口子——2026-12 移除 403 页后，已没有「守卫跳错误页
 *    又被错误页自身拦截」的死循环风险，故不再维护 FRAMEWORK_PATHS 白名单。
 */
const SHARED_NAMESPACE_ROOT = '/dashboard'

// router/index.js 仍保留的历史重定向别名（/dashboard/<alias> -> 真实页面）。
// 它们从来不属于角色菜单；收紧 /dashboard 根节点的前缀放行后，旧书签/旧链接
// 会被守卫判成「越权」回落角色首页，而不是按路由表 redirect 到新页面（R8 回归）。
// 放行别名本身不扩大权限：redirect 落地后的目标页面会再过一次同样的守卫判断。
// B1（2026-11-13）：satellite-compare 已是真实页面，从别名表移除，
// 改由 ROLE_MENU_MAP 按角色放行，避免未授权角色绕过菜单直达页面。
const LEGACY_REDIRECT_PATHS = [
  '/dashboard/history-hazards',
  '/dashboard/warning-config',
  '/dashboard/reports',
  '/dashboard/backup-recovery',
  '/dashboard/plans',
]

function matchesMenuPath(path, menuPath) {
  if (path === menuPath) {
    return true
  }
  if (menuPath === SHARED_NAMESPACE_ROOT) {
    return false
  }
  const prefix = menuPath.endsWith('/') ? menuPath : menuPath + '/'
  return path.startsWith(prefix)
}

function hasPathAccess(allowedPaths, path) {
  if (LEGACY_REDIRECT_PATHS.includes(path)) {
    return true
  }
  return allowedPaths.some((p) => matchesMenuPath(path, p))
}

// Pinia store — 唯一状态源

function safeParse(raw) {
  if (!raw) {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function loadInitialState() {
  return {
    token: window.localStorage.getItem(TOKEN_KEY) || null,
    user: safeParse(window.localStorage.getItem(USER_KEY)) || null,
  }
}

export const useAuthStore = defineStore('auth', {
  state: () => loadInitialState(),
  getters: {
    isLoggedIn: (state) => Boolean(state.token && state.user),
    // 角色缺失或无法识别时一律视为"无角色"，绝不回落到 admin。
    // 原实现 `?? 'admin'` 会让任意未知角色直接获得管理员全部菜单与权限。
    role: (state) => normalizeRole(state.user?.role),
    homePath() {
      // 见 resolveRoleHome：进不去的首页不返回，未知角色返回空串
      return resolveRoleHome(this.role)
    },
    hasHome() {
      return this.homePath !== ''
    },
    allowedPaths() {
      return ROLE_MENU_MAP[this.role] ?? []
    },
    permissions() {
      return ROLE_PERMISSION_MAP[this.role] ?? []
    },
  },
  actions: {
    setSession(session) {
      this.token = session.token
      this.user = session.user
      window.localStorage.setItem(TOKEN_KEY, session.token)
      window.localStorage.setItem(USER_KEY, JSON.stringify(session.user))
    },
    updateUser(user) {
      this.user = user
      window.localStorage.setItem(USER_KEY, JSON.stringify(user))
    },
    clearSession() {
      this.token = null
      this.user = null
      window.localStorage.removeItem(TOKEN_KEY)
      window.localStorage.removeItem(USER_KEY)
    },
    hasPermission(permission) {
      return this.permissions.includes(permission)
    },
    canAccessPath(path) {
      return hasPathAccess(this.allowedPaths, path)
    },
  },
})

// 兼容层: 旧函数 API → store (Step 4 引入,后续 Step 8 移除)

/**
 * @deprecated 直接使用 useAuthStore().xxx。新代码不要再调用这些函数。
 * 保留它们是因为 router / 5+ view / httpClient 还在用,逐步迁移。
 */
export function getAuthToken() {
  return useAuthStore().token
}
export function getAuthUser() {
  return useAuthStore().user
}
export function getAuthRole() {
  return useAuthStore().role
}
export function getAuthHeaders() {
  const token = useAuthStore().token
  return token ? { Authorization: `Bearer ${token}` } : {}
}
export function setAuthSession(session) {
  useAuthStore().setSession(session)
}
export function clearAuthSession() {
  useAuthStore().clearSession()
}
export function getHomePathByRole(_role) {
  return useAuthStore().homePath
}
export function getAllowedMenuPaths(_role) {
  return useAuthStore().allowedPaths
}
export function getRoleLabel(role) {
  // 后端 role_code 是下划线（ai_engineer / system_admin / emergency_commander），
  // 先 normalizeRole 再匹配，否则这些角色会 miss 后被兜底成「管理员」。
  const normalized = normalizeRole(role)
  return ROLE_OPTIONS.find((item) => item.value === normalized)?.label ?? '未知角色'
}
export function hasPermission(role, permission) {
  // 注: 旧 API 把 role 作为参数传入, store 用 this.role。
  // 这里做一次映射: 如果 role 显式传入且和 store.role 不同,按传入计算 (兼容 mock 时多角色切换)。
  const normalized = normalizeRole(role)
  if (normalized && normalized !== useAuthStore().role) {
    return (ROLE_PERMISSION_MAP[normalized] ?? []).includes(permission)
  }
  return useAuthStore().hasPermission(permission)
}
export function canAccessPath(role, path) {
  const normalized = normalizeRole(role)
  if (normalized && normalized !== useAuthStore().role) {
    return hasPathAccess(ROLE_MENU_MAP[normalized] ?? [], path)
  }
  return useAuthStore().canAccessPath(path)
}

/**
 * 轻量级 JWT 过期检查:base64 解码 payload 段,对比 exp 与当前时间。
 * 不依赖第三方 JWT 库(避免引入运行时开销),仅做 exp 字段提取。
 *
 * @returns true 表示 token 已过期或格式异常(视为过期,触发重新登录)
 */
export function isTokenExpired() {
  const token = getAuthToken()
  if (!token) {
    return true
  }
  const parts = token.split('.')
  if (parts.length !== 3) {
    return true
  }
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64))
    if (!payload.exp) {
      return false
    }
    return payload.exp * 1000 < Date.now()
  } catch {
    return true
  }
}

/** 模块级 401 重定向锁:防止并发请求同时触发多次 redirectToLogin。 */
let _redirecting = false
export function redirectToLogin() {
  if (_redirecting) {
    return
  }
  _redirecting = true
  clearAuthSession()
  window.location.replace('/login')
  setTimeout(() => {
    _redirecting = false
  }, 2000)
}
