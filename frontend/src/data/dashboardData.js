/**
 * 御灾智巡 侧边导航配置（v1.8.0 重构）。
 *
 * 设计原则：
 * - 每个菜单项带 group（导航分组）、order（组内排序）、icon（lucide 名称）、badge（静态徽标）、danger（红点告警样式）
 * - moduleMeta 提供 topbar 的 eyebrow（标题），key 为路由 path
 * - NAV_GROUPS 定义 5 大导航分组，按业务域划分：态势 / 研判 / 预警 / 设备数据 / 系统
 *
 * v1.8.0 变更：
 * - 新增「预警与处置」组，原 AI 组 18 项过载拆散到 研判 / 设备数据 / 分析 三组
 * - 补入 5 个「有路由有权限但从未挂菜单」的页面：数据源接入 / 数据同步 / 通知模板 / 预案管理 / 规则引擎
 * - 徽标只保留 NEW（版本新增标记）；P0/P1 属于开发待办优先级，不进用户界面
 * - order 改为规整的整数（1,2,3…），不再用小数插队
 *
 * 2026-11-20 入口收敛：
 * - 撤销只有 1 项的「分析与报表」一级组，统计分析并入「监测与态势」
 * - secondary: true 的项收进侧栏「更多」，路由和权限保持不变
 * - hidden: true 的项不再进侧栏，改从右上角头像菜单进入
 */

export const NAV_GROUPS = [
  { id: 'monitor', label: '监测', order: 1, icon: 'Radar', badgeTone: 'info' },
  { id: 'ai', label: '研判与处置', order: 2, icon: 'Bot', badgeTone: 'warning' },
  { id: 'data', label: '资产与数据', order: 3, icon: 'Database', badgeTone: 'info' },
  { id: 'system', label: '系统', order: 4, icon: 'Settings', badgeTone: 'neutral' },
]

const menuBase = [
  // ── 监测与态势 ────────────────────────────────────────────────
  {
    path: '/dashboard',
    label: '综合态势大屏',
    icon: 'LayoutDashboard',
    group: 'monitor',
    order: 1,
  },
  {
    path: '/dashboard/real-time-map',
    label: '监测地图',
    icon: 'Map',
    group: 'monitor',
    order: 2,
  },
  { path: '/dashboard/zone', label: '区域专项', icon: 'Landmark', group: 'monitor', order: 3 },
  // 2026-12-17：时相对比 / 气象分析 / 统计分析 已并入「区域专项」工作区的 Tab，
  // 不再单独占菜单；旧地址仍可直达对应 Tab。
  {
    path: '/dashboard/satellite-compare',
    label: '时相对比',
    icon: 'Satellite',
    group: 'monitor',
    order: 4,
    hidden: true,
  },
  {
    path: '/dashboard/weather',
    label: '气象分析',
    icon: 'CloudRain',
    group: 'monitor',
    order: 5,
    hidden: true,
  },
  {
    path: '/dashboard/analytics',
    label: '统计分析',
    icon: 'BarChart3',
    group: 'monitor',
    order: 6,
    hidden: true,
  },

  // ── 灾害研判 ──────────────────────────────────────────────────
  {
    path: '/dashboard/hazards',
    label: '灾害事件',
    icon: 'MountainSnow',
    group: 'ai',
    order: 1,
    badge: 'NEW',
    badgeTone: 'warning',
  },
  {
    path: '/dashboard/events',
    label: '统一事件中心',
    icon: 'GitBranch',
    group: 'ai',
    order: 2,
    badge: 'NEW',
    badgeTone: 'warning',
    secondary: true,
  },
  {
    path: '/dashboard/ai-tasks',
    label: 'AI 巡检任务',
    icon: 'Bot',
    group: 'ai',
    order: 3,
    badgeTone: 'info',
    secondary: true,
    // 2026-12-17：已并入「AI 研判」工作区的 Tab，不再单独占菜单项
    hidden: true,
  },
  {
    path: '/dashboard/ai-results',
    label: 'AI 推理结果',
    icon: 'Activity',
    group: 'ai',
    order: 4,
    badgeTone: 'info',
    secondary: true,
    // 2026-12-17：已并入「AI 研判」工作区的 Tab
    hidden: true,
  },
  {
    path: '/dashboard/ai-insight',
    label: 'AI 综合研判',
    icon: 'ShieldAlert',
    group: 'ai',
    order: 5,
    badgeTone: 'info',
  },
  {
    path: '/dashboard/disaster-forecast',
    label: '灾害预测',
    icon: 'Flame',
    group: 'ai',
    order: 6,
    badgeTone: 'info',
  },
  {
    path: '/dashboard/damage-assessment',
    label: '灾损评估',
    icon: 'FileWarning',
    group: 'ai',
    order: 7,
    badgeTone: 'warning',
    secondary: true,
  },
  // R6 撤下菜单项与 stores/auth.js 的 ROLE_MENU_MAP 路径；R7 又移除了 router/index.js 里
  // 「redirect 到 hazards」的假入口 —— 该模块从未有页面实现，直接访问旧地址也不该跳到无关页面。
  // 需要恢复时先补齐页面与真实路由，再同时放开这三处。
  // { path: '/dashboard/social-media', label: '社交媒体舆情', icon: 'MessageCircle', group: 'ai', order: 8 },
  {
    path: '/dashboard/confirmation-workbench',
    label: '人工确认工作台',
    icon: 'ClipboardCheck',
    group: 'ai',
    order: 9,
    danger: true,
    badgeTone: 'danger',
  },
  {
    path: '/dashboard/confirmation-sign',
    label: '会签与转派',
    icon: 'FileText',
    group: 'ai',
    order: 10,
    badgeTone: 'info',
    secondary: true,
  },
  {
    path: '/dashboard/field-inspection',
    label: '现场巡检',
    icon: 'HardHat',
    group: 'ai',
    order: 11,
  },

  // ── 预警与处置 ────────────────────────────────────────────────
  {
    path: '/dashboard/warnings',
    label: '预警中心',
    icon: 'Siren',
    group: 'action',
    order: 1,
    badgeTone: 'danger',
  },
  {
    path: '/dashboard/emergency',
    label: '应急事件',
    icon: 'Flame',
    group: 'action',
    order: 3,
    badgeTone: 'warning',
  },
  {
    path: '/dashboard/resource-dispatch',
    label: '资源调度指挥',
    icon: 'Boxes',
    group: 'action',
    order: 4,
    badgeTone: 'info',
  },
  {
    path: '/dashboard/route-planning',
    label: '路径规划',
    icon: 'Route',
    group: 'action',
    order: 5,
    badgeTone: 'info',
    // 2026-12-17：已并入「资源调度指挥」工作区 Tab，不再单独占菜单
    hidden: true,
  },

  // ── 设备与数据 ────────────────────────────────────────────────
  { path: '/dashboard/devices', label: '设备管理', icon: 'Radio', group: 'data', order: 1 },
  {
    path: '/dashboard/devices/ota',
    label: 'OTA 升级',
    icon: 'Package',
    group: 'data',
    order: 3,
    secondary: true,
    // 2026-12-17：已并入「设备管理」工作区 Tab，不再单独占菜单
    hidden: true,
  },
  {
    path: '/dashboard/data-manage',
    label: '数据管理',
    icon: 'Database',
    group: 'data',
    order: 4,
    badge: 'NEW',
  },
  {
    path: '/dashboard/data-catalog',
    label: '数据资产目录',
    icon: 'Layers',
    group: 'data',
    order: 5,
    secondary: true,
    // 2026-12-17：已并入「数据管理」工作区 Tab
    hidden: true,
  },
  {
    path: '/dashboard/data-sources',
    label: '数据源接入',
    icon: 'Cloud',
    group: 'data',
    order: 6,
    secondary: true,
    // 2026-12-17：已并入「数据管理」工作区 Tab
    hidden: true,
  },
  {
    path: '/dashboard/data-sync',
    label: '数据同步监控',
    icon: 'History',
    group: 'data',
    order: 7,
    secondary: true,
    // 2026-12-17：已并入「数据管理」工作区 Tab
    hidden: true,
  },
  { path: '/dashboard/ai-models', label: 'AI 模型管理', icon: 'Cpu', group: 'data', order: 8 },

  // ── 系统管理 ──────────────────────────────────────────────────
  {
    path: '/dashboard/workbench',
    label: '我的工作台',
    icon: 'LayoutList',
    group: 'system',
    order: 1,
  },
  // 待办中心、审批中心、消息中心已迁移至全局通知抽屉，不在左侧菜单显示
  {
    path: '/dashboard/notification-channels',
    label: '通知渠道配置',
    icon: 'BellRing',
    group: 'system',
    order: 5,
    secondary: true,
    // 2026-12-17：已并入「系统设置」的 Tab，不再单独占菜单项
    hidden: true,
  },
  {
    path: '/dashboard/notice-templates',
    label: '通知模板',
    icon: 'FileText',
    group: 'system',
    order: 6,
    secondary: true,
    // 2026-12-17：已并入「系统设置」的 Tab，不再单独占菜单项
    hidden: true,
  },
  {
    path: '/dashboard/rule-engine',
    label: '规则引擎',
    icon: 'Sparkles',
    group: 'system',
    order: 7,
    secondary: true,
    // 2026-12-17：已并入「系统设置」的 Tab，不再单独占菜单项
    hidden: true,
  },
  {
    path: '/dashboard/personnel',
    label: '人员管理',
    icon: 'UserCheck',
    group: 'system',
    order: 8,
    secondary: true,
  },
  {
    path: '/dashboard/user-management',
    label: '用户与权限',
    icon: 'Users',
    group: 'system',
    order: 9,
  },
  // 注册申请审核：只有 ROLE_MENU_MAP.admin 含此路径，MainLayout 按 allowedPaths 过滤后
  // 仅 admin 侧栏可见。紧邻「用户与权限」，与账号管理是同一件事的两半。
  {
    path: '/admin/applications',
    label: '注册审核',
    icon: 'ClipboardCheck',
    group: 'system',
    order: 9.5,
    secondary: true,
  },
  {
    path: '/dashboard/audit-log',
    label: '日志审计',
    icon: 'ScrollText',
    group: 'system',
    order: 10,
  },
  {
    path: '/dashboard/system-monitor',
    label: '系统监控',
    icon: 'Radar',
    group: 'system',
    order: 11,
  },
  {
    path: '/dashboard/account-security',
    label: '账号安全',
    icon: 'ShieldCheck',
    group: 'system',
    order: 12,
    hidden: true,
  },
  { path: '/dashboard/settings', label: '系统设置', icon: 'Settings', group: 'system', order: 14 },
  {
    path: '/dashboard/help',
    label: '帮助中心',
    icon: 'HelpCircle',
    group: 'system',
    order: 15,
    hidden: true,
  },
  {
    path: '/dashboard/profile',
    label: '个人中心',
    icon: 'UserCircle',
    group: 'system',
    order: 16,
    hidden: true,
  },
]

/**
 * 2026-12-17 导航定稿：整站侧栏只保留 4 组 10 个入口，
 * 与设计底稿（监测 / 研判与处置 / 资产与数据 / 系统）一一对应。
 *
 * 其余页面继续存在：路由、权限码、深链、页内 Tab 全部不变，
 * 只是不再平铺在侧栏上——它们要么是上面某个页面的 Tab，
 * 要么从右上角头像菜单 / 页内入口进入。新增页面请挂在既有入口下，别再单开一条。
 */
const NAV_OVERRIDE = {
  '/dashboard': { label: '综合态势', icon: 'LayoutDashboard', group: 'monitor', order: 1 },
  '/dashboard/real-time-map': { label: '实时监测', icon: 'Map', group: 'monitor', order: 2 },
  '/dashboard/zone': { label: '区域专项', icon: 'Landmark', group: 'monitor', order: 3 },

  '/dashboard/warnings': { label: '预警处置', icon: 'Siren', group: 'ai', order: 1 },
  '/dashboard/emergency': { label: '应急任务', icon: 'Flame', group: 'ai', order: 2 },
  '/dashboard/confirmation-workbench': {
    label: '隐患核验',
    icon: 'ClipboardCheck',
    group: 'ai',
    order: 3,
  },

  '/dashboard/devices': { label: '设备台账', icon: 'Radio', group: 'data', order: 1 },
  '/dashboard/data-sources': { label: '数据源接入', icon: 'Cloud', group: 'data', order: 2 },

  '/dashboard/user-management': { label: '用户与权限', icon: 'Users', group: 'system', order: 1 },
  '/dashboard/audit-log': { label: '审计日志', icon: 'ScrollText', group: 'system', order: 2 },
}

/** 侧栏只认这 10 条；不在表里的一律隐藏（路由与深链不受影响）。 */
export const dashboardMenu = menuBase.map((item) => {
  const override = NAV_OVERRIDE[item.path]
  if (!override) {
    return { ...item, hidden: true }
  }
  return { ...item, ...override, hidden: false, secondary: false }
})

/**
 * topbar eyebrow：每页的标题。仅保留标题文本，
 * 不再在顶部展示功能描述文案（避免每个界面重复文字说明）。
 */
export const moduleMeta = {
  '/dashboard': { title: '综合态势大屏' },
  '/dashboard/real-time-map': { title: '实时监测地图' },
  '/dashboard/satellite-compare': { title: '时相对比（灾前 / 灾后）' },
  '/dashboard/ai-tasks': { title: 'AI 巡检任务' },
  '/dashboard/ai-results': { title: 'AI 推理结果' },
  '/dashboard/ai-insight': { title: 'AI 综合研判' },
  '/dashboard/hazards': { title: '灾害事件' },
  '/dashboard/confirmation-workbench': { title: '人工确认工作台' },
  '/dashboard/warnings': { title: '预警中心' },
  '/dashboard/warnings/create': { title: '新建预警' },
  '/dashboard/emergency': { title: '应急事件' },
  '/dashboard/resource-dispatch': { title: '资源调度指挥' },
  '/dashboard/devices': { title: '设备管理' },
  '/dashboard/data-manage': { title: '数据管理' },
  '/dashboard/data-sources': { title: '数据源接入' },
  '/dashboard/data-sync': { title: '数据同步监控' },
  '/dashboard/weather': { title: '气象分析' },
  '/dashboard/analytics': { title: '统计分析' },
  '/dashboard/workbench': { title: '我的工作台' },
  '/dashboard/user-management': { title: '用户与权限' },
  '/admin/applications': { title: '注册申请审核' },
  '/dashboard/audit-log': { title: '日志审计' },
  '/dashboard/system-monitor': { title: '系统监控' },
  '/dashboard/message-center': { title: '消息中心' },
  '/dashboard/todo': { title: '待办中心' },
  '/dashboard/approvals': { title: '审批中心' },
  '/dashboard/events': { title: '统一事件中心' },
  '/dashboard/events/:code': { title: '事件详情' },
  '/dashboard/ai-models': { title: 'AI 模型管理' },
  '/dashboard/notice-templates': { title: '通知模板' },
  '/dashboard/devices/ota': { title: 'OTA 与边缘升级' },
  '/dashboard/device-map': { title: '监测地图（设备 / 轨迹图层）' },
  '/dashboard/data-catalog': { title: '数据资产目录' },
  '/dashboard/account-security': { title: '账号安全' },
  '/dashboard/zone': { title: '区域专项大屏' },
  '/dashboard/settings': { title: '系统设置' },
  '/dashboard/route-planning': { title: '灾区路径规划' },
  '/dashboard/warnings/:id/resolve': { title: '解除预警' },
  '/dashboard/profile': { title: '个人中心' },
  '/dashboard/confirmation-sign': { title: '会签与转派' },
  '/dashboard/confirmation-sign/:id': { title: '事件会签详情' },
  '/dashboard/help': { title: '帮助中心' },
  '/dashboard/notification-channels': { title: '通知渠道配置' },
  '/dashboard/rule-engine': { title: '规则引擎' },
  '/dashboard/personnel': { title: '人员管理' },
  '/dashboard/field-inspection': { title: '现场巡检' },
  '/dashboard/disaster-forecast': { title: '灾害预测' },
  '/dashboard/damage-assessment': { title: '灾损评估' },
}

/**
 * 左侧菜单分组顺序 + 折叠默认行为
 */
export const SIDEBAR_DEFAULTS = {
  collapsed: false,
  persistKey: 'disasterguard_sidebar_collapsed',
}

/**
 * 顶栏动态红点轮询间隔（毫秒）
 */
export const BADGE_REFRESH_INTERVAL_MS = 60_000

