// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

setActivePinia(createPinia())

// router/index.js 顶部同步 import 了 MainLayout / WelcomePage，其中 MainLayout 内有
// `new URL('mascot.jpg', import.meta.url)` 之类的资源解析，vitest 下会抛
// "filename must be a file URL"。本测试只校验路由表数据，组件用空壳替身即可。
vi.mock('../src/layouts/MainLayout.vue', () => ({ default: { name: 'MainLayout' } }))
vi.mock('../src/views/WelcomePage.vue', () => ({ default: { name: 'WelcomePage' } }))

const { default: router, routePermissionMap } = await import('../src/router/index.js')
const {
  ROLE_MENU_MAP,
  ROLE_PERMISSION_MAP,
  ROLE_HOME_MAP,
  ROLE_OPTIONS,
  canAccessPath,
  hasPermission,
  resolveRoleHome,
  isKnownRole,
} = await import('../src/stores/auth.js')

/**
 * 角色菜单里不落在具体路由上的条目：
 * - redirect 条目（菜单点击后跳到别的页面，守卫判定的是目标页）
 * - 参数化路径（菜单里是模板，真实导航会替换成 id）
 * 目标列用于断言「重定向目标本身对该角色可达」。
 */
const MENU_SPECIAL = {
  '/dashboard/warnings/create': { redirectTo: 'warnings-list' },
  '/dashboard/warnings/:id/delivery': { paramOf: '/dashboard/warnings/' },
  '/dashboard/message-center': { redirectTo: null }, // redirect 到 /dashboard?openNotification
  '/dashboard/todo': { redirectTo: null },
  '/dashboard/approvals': { redirectTo: null },
  '/dashboard/zone': { paramOf: '/dashboard/zone' },
  '/dashboard/reports': { redirectTo: 'analytics' },
  // 2026-12-17 子功能收口：下列旧路径已改为工作区页签的深链
  '/dashboard/resource-dispatch': { redirectTo: 'emergency' },
  '/dashboard/route-planning': { redirectTo: 'emergency' },
  '/dashboard/field-inspection': { redirectTo: 'confirmation-workbench' },
  '/dashboard/confirmation-sign': { redirectTo: 'confirmation-workbench' },
  '/dashboard/events': { redirectTo: 'warnings-list' },
  // 2026-12-17 工作区收口后的其余深链（原先已改为 redirect 但未登记，测试一直红）
  '/dashboard/satellite-compare': { redirectTo: 'zone-dashboard' },
  '/dashboard/ai-tasks': { redirectTo: 'ai-insight' },
  '/dashboard/ai-results': { redirectTo: 'ai-insight' },
  '/dashboard/devices/ota': { redirectTo: 'devices-list' },
  '/dashboard/data-sources': { redirectTo: 'data-manage' },
  '/dashboard/data-sync': { redirectTo: 'data-manage' },
  '/dashboard/data-catalog': { redirectTo: 'data-manage' },
  '/dashboard/weather': { redirectTo: 'zone-dashboard' },
  '/dashboard/analytics': { redirectTo: 'zone-dashboard' },
  '/dashboard/rule-engine': { redirectTo: 'settings' },
  '/dashboard/notice-templates': { redirectTo: 'settings' },
  '/dashboard/notification-channels': { redirectTo: 'settings' },
}

/** 从真实路由表建 path -> name（只取带 name 且非 redirect 的落地路由）。 */
function buildPathIndex(routes, prefix = '') {
  const map = new Map()
  for (const r of routes || []) {
    const p = r.path || ''
    let full
    if (p.startsWith('/')) full = p
    else if (!prefix) full = p
    else full = `${prefix.replace(/\/+$/, '')}/${p}`
    full = full.replace(/\/+$/, '') || '/'
    if (r.name && !r.redirect) map.set(full, r.name)
    if (r.children) {
      for (const [k, v] of buildPathIndex(r.children, full === '/' ? '' : full)) map.set(k, v)
    }
  }
  return map
}

const pathIndex = buildPathIndex(router.options.routes)

/** 读取源码文件（jsdom 下 import.meta.url 不是 file 协议，用 cwd 解析）。 */
function readSource(relFromFrontend) {
  return fs.readFileSync(path.resolve(process.cwd(), relFromFrontend), 'utf8')
}

describe('角色菜单 × 路由权限码 一致性（防「菜单可点、进去 403」）', () => {  it('每个角色的每个菜单项都能通过 canAccessPath', () => {
    const failures = []
    for (const [role, paths] of Object.entries(ROLE_MENU_MAP)) {
      for (const path of paths) {
        if (!canAccessPath(role, path)) failures.push(`${role} → ${path}`)
      }
    }
    expect(failures, `路径白名单与实际菜单不一致：\n${failures.join('\n')}`).toEqual([])
  })

  it('菜单项都能落到路由或被显式登记为 redirect/参数化路径', () => {
    const unmapped = []
    for (const [role, paths] of Object.entries(ROLE_MENU_MAP)) {
      for (const path of paths) {
        if (pathIndex.has(path)) continue
        if (MENU_SPECIAL[path]) continue
        unmapped.push(`${role} → ${path}`)
      }
    }
    expect(unmapped, `出现未登记的路由缺失：\n${unmapped.join('\n')}`).toEqual([])
  })

  it('路由要求的权限码，所有能看到该菜单的角色都必须具备', () => {
    const violations = []
    for (const [role, paths] of Object.entries(ROLE_MENU_MAP)) {
      for (const path of paths) {
        const name = pathIndex.get(path)
        if (!name) continue
        const required = routePermissionMap[name]
        if (required && !hasPermission(role, required)) {
          violations.push(`${role} → ${path}（name=${name}）缺 ${required}`)
        }
      }
    }
    expect(violations, `守卫会拦到 403：\n${violations.join('\n')}`).toEqual([])
  })

  it('账号安全页的页面级门控必须与路由同属 profile 族（历史上用过 settings:view 导致整页无权访问）', () => {
    const src = readSource('src/views/settings/AccountSecurityPage.vue')
    expect(src).toContain("'profile:view'")
    expect(src).not.toContain("'settings:view'")
  })

  it('资源调度「分配」按钮必须用 resource:assign（与后端 /resources/assign 一致）', () => {
    const src = readSource('src/views/warning/ResourceDispatchPage.vue')
    expect(src).toContain("has('resource:assign')")
    expect(src).not.toContain("has('resource:view')\n              ")
  })

  it('maintenance 必须被授予 resource:assign（现场运维是资源派出的执行者）', async () => {
    const { ROLE_PERMISSION_MAP } = await import('../src/stores/auth.js')
    expect(ROLE_PERMISSION_MAP.maintenance).toContain('resource:assign')
  })

  it('账号安全页必须读取后端扁平响应（globalView/realName），不能再用不存在的 data.profile', () => {
    const src = readSource('src/views/settings/AccountSecurityPage.vue')
    // 后端 /api/account/security 返回扁平结构；旧代码读 data.profile / data.twofa 导致
    // 姓名与邮箱永远显示 '—'。这里锁住契约，避免又改回去。
    expect(src).not.toContain('data.profile ??')
    expect(src).toContain('data.globalView')
    expect(src).toContain('isGlobalView')
  })
})

/**
 * 2026-12 截图回归：session 里 role='duty'（用户名被当角色写入）→ 角色不在矩阵内
 * → 侧栏空白 + 守卫兜底 /dashboard → 整页「无权访问」。
 * 约束：登录落点必须来自角色自己的菜单；矩阵外的角色不给首页，由守卫清 session。
 */
describe('登录落点与未知角色（防「登录即无权访问」）', () => {
  it('三张表与 ROLE_OPTIONS 的键集合完全一致（不多不少）', () => {
    const sorted = (list) => [...list].sort()
    const roles = ROLE_OPTIONS.map((r) => r.value)
    expect(sorted(Object.keys(ROLE_MENU_MAP))).toEqual(sorted(roles))
    expect(sorted(Object.keys(ROLE_PERMISSION_MAP))).toEqual(sorted(roles))
    expect(sorted(Object.keys(ROLE_HOME_MAP))).toEqual(sorted(roles))
  })

  it('每个角色都能派生出「落在自己菜单内」的静态首页', () => {
    for (const { value: role } of ROLE_OPTIONS) {
      const home = resolveRoleHome(role)
      expect(home, `角色 ${role} 没有可用首页`).toBeTruthy()
      expect(home.includes(':'), `角色 ${role} 首页不能是动态详情路径`).toBe(false)
      expect(canAccessPath(role, home), `角色 ${role} 首页 ${home} 不在自己菜单内`).toBe(true)
    }
  })

  it('矩阵外的角色（脏 session 里的 duty）不派生首页', () => {
    expect(isKnownRole('duty')).toBe(false)
    expect(resolveRoleHome('duty')).toBe('')
    expect(isKnownRole('')).toBe(false)
    // 后端下划线写法必须规范化后命中，不能因写法差异被判成未知角色
    expect(isKnownRole('system_admin')).toBe(true)
    expect(resolveRoleHome('system_admin')).toBe('/dashboard')
  })

  it('403 整页已从路由表移除（越权改为回落角色首页）', () => {
    const names = []
    const walk = (routes) =>
      routes.forEach((r) => {
        if (r.name) names.push(r.name)
        if (r.children) walk(r.children)
      })
    walk(router.options.routes)
    expect(names).not.toContain('forbidden')
  })
})
