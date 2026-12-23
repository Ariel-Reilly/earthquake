// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ROLE_MENU_MAP, ROLE_PERMISSION_MAP, hasPermission } from '../src/stores/auth.js'

beforeEach(() => {
  setActivePinia(createPinia())
})

function readSource(relFromFrontend) {
  return fs.readFileSync(path.resolve(process.cwd(), relFromFrontend), 'utf8')
}

describe('角色工作台：对象分型与权限一致性', () => {
  it('只有具备 todo:view 的角色才允许把 /dashboard/workbench 放进菜单', () => {
    const violations = []
    for (const [role, paths] of Object.entries(ROLE_MENU_MAP)) {
      if (paths.includes('/dashboard/workbench') && !hasPermission(role, 'todo:view')) {
        violations.push(role)
      }
    }
    expect(violations).toEqual([])
    expect(ROLE_MENU_MAP['emergency-commander']).not.toContain('/dashboard/workbench')
  })

  it('个人工作台的所有业务接口与入口都必须经过权限守卫', () => {
    const src = readSource('src/views/system/WorkbenchPage.vue')
    expect(src).toContain("hasPermission(myRole, perm)")
    expect(src).toContain("canAccessPath(myRole, path)")
    expect(src).toContain('canTodo ? dashboardApi.getTodoSummary()')
    expect(src).toContain('canViewUsers ? dashboardApi.getUsers')
    expect(src).toContain('canViewRoles ? dashboardApi.getRoles')
    expect(src).toContain('canViewAudit && username ? dashboardApi.getAuditLogs')
    expect(src).toContain('if (!canCreateHazard) return')
    expect(src).toContain('v-if="canCreateHazard"')
    expect(src).toContain('v-for="(a, i) in quickActions"')
    expect(src).toContain('v-if="canViewAudit"')
    expect(src).toContain('tasks.value = listOf(t).filter(isMyTask)')
    // 未授权角色不得展示写死的快捷操作跳转
    expect(src).not.toContain("go('/dashboard/confirmation-workbench')")
  })

  it('应急指挥「待我处置」按权限裁剪并显式标注对象类型', () => {
    const src = readSource('src/views/OverviewConsolePage.vue')
    expect(src).toContain('if (canHandleWarning.value)')
    expect(src).toContain('if (canHandleConfirmation.value && canOpenConfirmPage.value)')
    expect(src).toContain('if (canHandleTasks.value)')
    expect(src).toContain('if (canApprove.value && canOpenApprovals.value)')
    expect(src).toContain('if (canOpenEmergency.value')
    expect(src).toContain('预警 · ')
    expect(src).toContain('核验事件 · ')
    expect(src).toContain('巡检任务 · ')
    expect(src).toContain('预警审批 · ')
    expect(src).toContain('应急事件 · ')
    expect(src).toContain('v-if="canTodo"')
    expect(src).toContain("go('/dashboard/field-inspection')")
  })

  it('值班员队列用复合 key 区分预警与核验事件，不再混用编号/标题', () => {
    const src = readSource('src/views/roles/DutyTriageConsole.vue')
    expect(src).toContain('const keyOf = (tab, item) => `${tab}:${item?.id}`')
    expect(src).toContain(':key="keyOf(activeTab, it)"')
    expect(src).toContain("activeTab === 'warnings' ? '暂无待确认预警' : '暂无待核验事件'")
    expect(src).toContain("activeTab === 'warnings' ? (it.warningCode || `#${it.id}`) : (it.eventCode || `#${it.id}`)")
    expect(src).toContain('待核验事件')
  })

  it('专家复核队列以核验事件为主对象，并移除专家不可达的数据目录入口', () => {
    const src = readSource('src/views/roles/ExpertReviewConsole.vue')
    expect(src).toContain('待复核事件')
    expect(src).toContain('it.eventCode || `#${it.id}`')
    expect(src).toContain('隐患 {{ it.hazardCode')
    expect(src).toContain('selected.eventCode || `#${selected.id}`')
    expect(src).not.toContain("go('/dashboard/data-catalog')")
  })

  it('现场运维只展示分配给本人的巡检任务，不再把全局待处理当成本人待办', () => {
    const src = readSource('src/views/roles/FieldOpsConsole.vue')
    expect(src).toContain('const myTasks = computed')
    expect(src).toContain('myNames.value.includes(assignee)')
    expect(src).toContain('const openTasks = computed')
    expect(src).toContain('myTasks.value.filter')
    expect(src).not.toContain('taskStats.value.pending')
    expect(src).not.toContain('dashboardApi.getTaskStats()')
  })

  it('AI 工程师流水线用规则库统计替代同步异常，并区分 AI 巡检任务', () => {
    const src = readSource('src/views/roles/AiPipelineConsole.vue')
    expect(src).toContain("label: '巡检任务执行中'")
    expect(src).toContain("to: '/dashboard/ai-tasks'")
    expect(src).toContain('dashboardApi.listRules')
    expect(src).toContain("label: '启用规则 / 总数'")
    expect(src).not.toContain('s.anomalies')
  })

  it('规则引擎与现场巡检不再因重定向把有权限的角色挡在门外', () => {
    const routerSrc = readSource('src/router/index.js')
    expect(routerSrc).toContain('RuleEnginePage')
    expect(routerSrc).toContain('FieldInspectionEntry')
    expect(routerSrc).not.toContain("redirect: '/dashboard/settings?tab=rules'")
    const entry = readSource('src/views/hazard/FieldInspectionEntry.vue')
    expect(entry).toContain("hasPermission(getAuthRole(), 'confirmation:view')")
    expect(entry).toContain('<FieldInspectionPage v-if="!redirecting" />')
    const rulePage = readSource('src/views/settings/RuleEnginePage.vue')
    expect(rulePage).toContain('dashboardApi.listRules')
    expect(rulePage).toContain("hasPermission(role, 'rules:edit')")
  })

  it('顶栏「我的工作台」按待办权限与菜单可达性显隐', () => {
    const src = readSource('src/components/layout/TopToolbar.vue')
    expect(src).toContain('canOpenWorkbench')
    expect(src).toContain("hasPermission(role, 'todo:view')")
    expect(src).toContain("canAccessPath(role, '/dashboard/workbench')")
    expect(src).toContain('v-if="canOpenWorkbench"')
  })

  it('菜单中保留的旧地址重定向，其目标路径也必须在该角色菜单白名单内', () => {
    const redirects = {
      '/dashboard/ai-tasks': '/dashboard/ai-insight',
      '/dashboard/ai-results': '/dashboard/ai-insight',
      '/dashboard/warnings/create': '/dashboard/warnings',
      '/dashboard/resource-dispatch': '/dashboard/emergency',
      '/dashboard/data-sources': '/dashboard/data-manage',
      '/dashboard/data-sync': '/dashboard/data-manage',
      '/dashboard/weather': '/dashboard/zone',
      '/dashboard/analytics': '/dashboard/zone',
      '/dashboard/satellite-compare': '/dashboard/zone',
      '/dashboard/devices/ota': '/dashboard/devices',
      '/dashboard/notice-templates': '/dashboard/settings',
      '/dashboard/data-catalog': '/dashboard/data-manage',
      '/dashboard/route-planning': '/dashboard/emergency',
      '/dashboard/confirmation-sign': '/dashboard/confirmation-workbench',
      '/dashboard/notification-channels': '/dashboard/settings',
    }
    const violations = []
    for (const [role, paths] of Object.entries(ROLE_MENU_MAP)) {
      for (const [src, dst] of Object.entries(redirects)) {
        if (paths.includes(src) && !paths.includes(dst)) violations.push(`${role}: ${src} -> ${dst}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('数据管理页按权限只请求/展示对应数据段，系统管理员凭 sync:view 可直达同步任务', () => {
    const src = readSource('src/views/data/DataManagePage.vue')
    expect(src).toContain("hasPermission(role, 'datasource:view')")
    expect(src).toContain("hasPermission(role, 'sync:view')")
    expect(src).toContain("hasPermission(role, 'datasource:create')")
    expect(src).toContain("hasPermission(role, 'datasource:edit')")
    expect(src).toContain("hasPermission(role, 'sync:manage')")
    expect(src).toContain('canSources ? dashboardApi.getDataSources()')
    expect(src).toContain('canSync ? dashboardApi.getSyncStats()')
    expect(src).toContain('canSync ? dashboardApi.getSyncTasks()')
    expect(ROLE_MENU_MAP['system-admin']).toContain('/dashboard/data-manage')
    expect(hasPermission('system-admin', 'sync:view')).toBe(true)
  })

  it('会签页加载专家池前检查 users:view，避免专家进入会签页触发 403', () => {
    const src = readSource('src/views/hazard/ConfirmationSignPage.vue')
    expect(src).toContain("if (!hasPermission(operator.value.role, 'users:view'))")
    expect(src).toContain('当前登录专家')
  })
})