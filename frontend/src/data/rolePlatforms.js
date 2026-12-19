/**
 * 分角色平台配置（7 类角色 → 7 个 B 端工作端）。
 *
 * 每个角色拥有独立的端名、导航分组与导航项，侧栏/搜索/面包屑只暴露本角色
 * 权限白名单内的入口。角色首页统一落在 /dashboard，由 RoleDashboardPage
 * 按当前登录角色渲染对应的角色控制台，不再让所有角色共用同一张首页。
 */
import {
  Activity, BarChart3, Bell, Bot, CheckCircle2, ClipboardCheck, ClipboardList, Cpu,
  Database, FileCheck, FileText, Gauge, HardHat, KeyRound, LayoutDashboard, LayoutGrid, LifeBuoy,
  ListChecks, Map as MapIcon, MapPin, Monitor, Network, Radio, Route, ScrollText,
  Server, Settings, Shield, ShieldCheck, Siren, Sparkles, UserCircle, UserCheck, Users, Wrench, Zap,
} from 'lucide-vue-next'

const p = (path, label, icon, extra = {}) => ({ path, to: path, label, icon, ...extra })

export const ROLE_PLATFORMS = {
  admin: {
    key: 'admin',
    roleLabel: '超管',
    portalName: '平台治理端',
    brandEn: 'GOVERNANCE',
    pageTitle: '平台治理控制台',
    kicker: 'PLATFORM GOVERNANCE',
    subtitle: '平台最高权限 · 账号、角色、审计与极端故障恢复的单一治理工作面',
    archetype: 'governance',
    navGroups: [
      {
        id: 'governance',
        label: '平台治理',
        items: [
          p('/dashboard', '治理总览', ShieldCheck, { exact: true }),
          p('/dashboard/user-management', '账号与权限', Users),
          p('/dashboard/audit-log', '审计留痕', ScrollText),
          p('/dashboard/system-monitor', '运行监控', Monitor),
          p('/dashboard/settings', '平台配置', Settings),
        ],
      },
      {
        id: 'all-business',
        label: '业务全景',
        items: [
          p('/dashboard/real-time-map', '实时监测', Activity),
          p('/dashboard/zone', '区域专项', MapIcon),
          p('/dashboard/warnings', '预警处置', Siren, { badgeKey: '/dashboard/warnings' }),
          p('/dashboard/emergency', '应急处置', Zap),
          p('/dashboard/confirmation-workbench', '隐患核验', Shield, { badgeKey: '/dashboard/confirmation-workbench' }),
          p('/dashboard/ai-insight', 'AI 研判', Sparkles),
          p('/dashboard/devices', '设备台账', Cpu),
        ],
      },
      {
        id: 'platform-assets',
        label: '平台资产',
        items: [
          p('/dashboard/data-manage', '数据管理', Database),
          p('/dashboard/data-catalog', '数据目录', Network),
          p('/dashboard/rule-engine', '规则引擎', ListChecks),
          p('/dashboard/notice-templates', '通知模板', FileText),
        ],
      },
      {
        id: 'personal',
        label: '我的工作',
        items: [
          p('/dashboard/workbench', '我的工作台', LayoutGrid),
          p('/dashboard/message-center', '消息中心', Bell, { badgeKey: '/dashboard/message-center' }),
          p('/dashboard/todo', '待办中心', ClipboardList, { badgeKey: '/dashboard/todo' }),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },

  'system-admin': {
    key: 'system-admin',
    roleLabel: '系统管理员',
    portalName: '系统运维端',
    brandEn: 'SYS OPS',
    pageTitle: '系统运行控制台',
    kicker: 'SYSTEM OPERATIONS',
    subtitle: '管系统不管业务 · 服务探针、资源水位、审计流水与配置维护',
    archetype: 'ops',
    navGroups: [
      {
        id: 'observe',
        label: '运行观测',
        items: [
          p('/dashboard', '运行总览', Gauge, { exact: true }),
          p('/dashboard/system-monitor', '服务监控', Monitor),
          p('/dashboard/audit-log', '审计日志', ScrollText),
        ],
      },
      {
        id: 'administer',
        label: '系统管理',
        items: [
          p('/dashboard/user-management', '用户管理', Users),
          p('/dashboard/data-sync', '数据同步', Database),
          p('/dashboard/settings', '系统配置', Settings),
        ],
      },
      {
        id: 'personal',
        label: '个人工作台',
        items: [
          p('/dashboard/workbench', '我的工作台', LayoutGrid),
          p('/dashboard/todo', '待办中心', ClipboardList, { badgeKey: '/dashboard/todo' }),
          p('/dashboard/message-center', '消息中心', Bell, { badgeKey: '/dashboard/message-center' }),
          p('/dashboard/analytics', '访问分析', BarChart3),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },

  'emergency-commander': {
    key: 'emergency-commander',
    roleLabel: '应急指挥',
    portalName: '指挥决策端',
    brandEn: 'COMMAND',
    pageTitle: '应急指挥态势',
    kicker: 'EMERGENCY COMMAND',
    subtitle: '灾害现场最高指挥 · 地图态势、预警发布、资源调度与会商研判',
    archetype: 'command',
    navGroups: [
      {
        id: 'situation',
        label: '指挥态势',
        items: [
          p('/dashboard', '指挥态势', MapIcon, { exact: true }),
          p('/dashboard/real-time-map', '实时监测', Activity),
          p('/dashboard/hazards', '隐患清单', ShieldCheck),
          p('/dashboard/personnel', '力量分布', UserCheck),
          p('/dashboard/satellite-compare', '卫星对比', Network),
        ],
      },
      {
        id: 'decision',
        label: '决策处置',
        items: [
          p('/dashboard/warnings', '预警发布', Siren, { badgeKey: '/dashboard/warnings' }),
          p('/dashboard/warnings/create', '新建预警', FileCheck),
          p('/dashboard/emergency', '应急处置', Zap),
          p('/dashboard/resource-dispatch', '资源调度', Route),
          p('/dashboard/route-planning', '路径规划', MapPin),
          p('/dashboard/confirmation-workbench', '会商核验', Shield, { badgeKey: '/dashboard/confirmation-workbench' }),
          p('/dashboard/confirmation-sign', '会签审批', ClipboardCheck),
          p('/dashboard/events', '事件中心', ListChecks),
        ],
      },
      {
        id: 'analysis',
        label: '研判支撑',
        items: [
          p('/dashboard/ai-tasks', 'AI 任务', Sparkles),
          p('/dashboard/disaster-forecast', '灾害预测', Activity),
          p('/dashboard/damage-assessment', '灾损评估', BarChart3),
          p('/dashboard/analytics', '态势分析', Gauge),
          p('/dashboard/devices', '设备态势', Cpu),
          p('/dashboard/notice-templates', '通知模板', FileText),
        ],
      },
      {
        id: 'personal',
        label: '个人',
        items: [
          p('/dashboard/workbench', '我的工作台', LayoutGrid),
          p('/dashboard/approvals', '审批中心', CheckCircle2, { badgeKey: '/dashboard/approvals' }),
          p('/dashboard/notification-channels', '通知渠道', Bell),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },

  attendant: {
    key: 'attendant',
    roleLabel: '值班员',
    portalName: '值班受理端',
    brandEn: 'DUTY DESK',
    pageTitle: '值班受理台',
    kicker: 'DUTY OPERATIONS',
    subtitle: '7×24 小时盯屏 · AI 初筛第一响应、预警初审与协同派发',
    archetype: 'duty',
    navGroups: [
      {
        id: 'intake',
        label: '值班受理',
        items: [
          p('/dashboard', '值班总览', LayoutDashboard, { exact: true }),
          p('/dashboard/real-time-map', '盯屏地图', Activity),
          p('/dashboard/warnings', '预警受理', Siren, { badgeKey: '/dashboard/warnings' }),
          p('/dashboard/confirmation-workbench', '初筛核验', Shield, { badgeKey: '/dashboard/confirmation-workbench' }),
          p('/dashboard/confirmation-sign', '会签协同', ClipboardCheck),
          p('/dashboard/field-inspection', '现场核验', MapPin),
        ],
      },
      {
        id: 'cooperate',
        label: '协同处置',
        items: [
          p('/dashboard/emergency', '应急协同', Zap),
          p('/dashboard/ai-insight', 'AI 辅助', Sparkles),
          p('/dashboard/hazards', '隐患台账', ShieldCheck),
          p('/dashboard/route-planning', '路径规划', Route),
          p('/dashboard/personnel', '人员通讯录', Users),
          p('/dashboard/devices', '设备状态', Cpu),
          p('/dashboard/events', '事件中心', ListChecks),
        ],
      },
      {
        id: 'shift-desk',
        label: '工作台',
        items: [
          p('/dashboard/workbench', '我的工作台', LayoutGrid),
          p('/dashboard/todo', '待办中心', ClipboardList, { badgeKey: '/dashboard/todo' }),
          p('/dashboard/message-center', '消息中心', Bell, { badgeKey: '/dashboard/message-center' }),
          p('/dashboard/approvals', '审批中心', CheckCircle2, { badgeKey: '/dashboard/approvals' }),
          p('/dashboard/analytics', '统计分析', BarChart3),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/settings', '偏好设置', Settings),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },

  expert: {
    key: 'expert',
    roleLabel: '领域专家',
    portalName: '专家复核端',
    brandEn: 'EXPERT REVIEW',
    pageTitle: '专家复核台',
    kicker: 'EXPERT REVIEW',
    subtitle: '专业背书 · 二次确认、会签复核、误报拦截与研判证据调阅',
    archetype: 'review',
    navGroups: [
      {
        id: 'review-desk',
        label: '复核工作台',
        items: [
          p('/dashboard', '专家复核', FileCheck, { exact: true }),
          p('/dashboard/confirmation-workbench', '复核队列', Shield, { badgeKey: '/dashboard/confirmation-workbench' }),
          p('/dashboard/confirmation-sign', '会签中心', ClipboardCheck),
          p('/dashboard/field-inspection', '现场核验', MapPin),
          p('/dashboard/approvals', '审批中心', CheckCircle2, { badgeKey: '/dashboard/approvals' }),
        ],
      },
      {
        id: 'evidence',
        label: '研判证据',
        items: [
          p('/dashboard/ai-insight', 'AI 研判', Sparkles),
          p('/dashboard/disaster-forecast', '灾害预测', Activity),
          p('/dashboard/damage-assessment', '灾损评估', BarChart3),
          p('/dashboard/hazards', '隐患档案', ShieldCheck),
          p('/dashboard/analytics', '趋势分析', Gauge),
          p('/dashboard/data-catalog', '数据目录', Database),
        ],
      },
      {
        id: 'knowledge',
        label: '知识与规则',
        items: [
          p('/dashboard/rule-engine', '规则库', ListChecks),
          p('/dashboard/ai-models', '模型说明', Bot),
          p('/dashboard/workbench', '我的工作台', LayoutGrid),
          p('/dashboard/todo', '待办中心', ClipboardList, { badgeKey: '/dashboard/todo' }),
          p('/dashboard/message-center', '消息中心', Bell, { badgeKey: '/dashboard/message-center' }),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },

  'ai-engineer': {
    key: 'ai-engineer',
    roleLabel: 'AI 工程师',
    portalName: 'AI 工程端',
    brandEn: 'AI ENGINEERING',
    pageTitle: '模型工程控制台',
    kicker: 'AI ENGINEERING',
    subtitle: '造模型不管业务 · 数据管道、模型仓库、规则配置与推理任务',
    archetype: 'ai',
    navGroups: [
      {
        id: 'ml-lifecycle',
        label: '模型生命周期',
        items: [
          p('/dashboard', '工程总览', Bot, { exact: true }),
          p('/dashboard/ai-models', '模型仓库', Network),
          p('/dashboard/ai-insight', 'AI 研判', Sparkles),
          p('/dashboard/ai-tasks', 'AI 任务', Activity),
          p('/dashboard/rule-engine', '规则引擎', ListChecks),
          p('/dashboard/disaster-forecast', '预测服务', Gauge),
          p('/dashboard/damage-assessment', '评估服务', FileCheck),
        ],
      },
      {
        id: 'data-pipeline',
        label: '数据管道',
        items: [
          p('/dashboard/data-sources', '数据源', Database),
          p('/dashboard/data-sync', '同步任务', Radio),
          p('/dashboard/data-manage', '数据管理', Server),
          p('/dashboard/data-catalog', '资产目录', ClipboardList),
        ],
      },
      {
        id: 'observability',
        label: '质量与可观测',
        items: [
          p('/dashboard/system-monitor', '服务监控', Monitor),
          p('/dashboard/analytics', '效果分析', BarChart3),
          p('/dashboard/workbench', '我的工作台', LayoutGrid),
          p('/dashboard/message-center', '消息中心', Bell, { badgeKey: '/dashboard/message-center' }),
          p('/dashboard/todo', '待办中心', ClipboardList, { badgeKey: '/dashboard/todo' }),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },

  maintenance: {
    key: 'maintenance',
    roleLabel: '现场运维',
    portalName: '现场运维端',
    brandEn: 'FIELD OPS',
    pageTitle: '现场运维台',
    kicker: 'FIELD OPERATIONS',
    subtitle: '一线设备保障 · 设备在线、故障抢修、现场巡检与 OTA 升级',
    archetype: 'field',
    navGroups: [
      {
        id: 'field-work',
        label: '现场作业',
        items: [
          p('/dashboard', '运维总览', HardHat, { exact: true }),
          p('/dashboard/devices', '设备台账', Cpu),
          p('/dashboard/devices/ota', 'OTA 升级', Wrench),
          p('/dashboard/hazards', '隐患点', MapPin),
          p('/dashboard/field-inspection', '现场巡检', ClipboardCheck),
          p('/dashboard/real-time-map', '设备地图', MapIcon),
          p('/dashboard/workbench', '我的任务', LayoutGrid),
          p('/dashboard/todo', '待办中心', ClipboardList, { badgeKey: '/dashboard/todo' }),
        ],
      },
      {
        id: 'support',
        label: '协同与保障',
        items: [
          p('/dashboard/system-monitor', '服务监控', Monitor),
          p('/dashboard/emergency', '应急协同', Zap),
          p('/dashboard/resource-dispatch', '资源调度', Route),
          p('/dashboard/route-planning', '路径规划', MapPin),
          p('/dashboard/analytics', '巡检分析', BarChart3),
          p('/dashboard/data-sources', '数据源状态', Radio),
          p('/dashboard/weather', '天气实况', Activity),
        ],
      },
      {
        id: 'personal',
        label: '个人',
        items: [
          p('/dashboard/message-center', '消息中心', Bell, { badgeKey: '/dashboard/message-center' }),
          p('/dashboard/profile', '个人资料', UserCircle),
          p('/dashboard/account-security', '账号安全', KeyRound),
          p('/dashboard/settings', '偏好设置', Settings),
          p('/dashboard/help', '帮助中心', LifeBuoy),
        ],
      },
    ],
  },
}

export function getRolePlatform(role) {
  const key = String(role || '').trim().toLowerCase().replace(/_/g, '-')
  return ROLE_PLATFORMS[key] || ROLE_PLATFORMS.attendant
}

/**
 * 生成当前角色可见的导航分组。
 * 仅展示角色菜单白名单内的入口，避免任何角色看到无权点击的死菜单。
 */
export function getRoleNavGroups(role, allowedPaths = []) {
  const platform = getRolePlatform(role)
  const allowed = new Set(Array.isArray(allowedPaths) ? allowedPaths : [])
  return platform.navGroups
    .map((group) => ({
      id: group.id,
      label: group.label,
      items: group.items
        .filter((item) => allowed.has(item.path))
        .map((item) => ({ ...item, exact: item.exact === true })),
    }))
    .filter((group) => group.items.length > 0)
    .map((group) => ({ ...group, itemCount: group.items.length }))
}