/**
 * 认证 store 冒烟测试：JWT token 解析（exp 判定）与角色判断逻辑。
 *
 * 不引入 jsdom：用 vi.stubGlobal 提供最小 window.localStorage，
 * atob/btoa 由 Node 22 原生提供，因此只需 vitest + 项目已有的 pinia。
 * 覆盖 auth.js 里最容易回归的三处历史 bug：
 *   1) 后端下划线角色码与前端连字符映射不一致导致越权；
 *   2) 未知角色 `?? admin` 兜底导致拿到管理员全部菜单；
 *   3) canAccessPath 前缀匹配（含全角色共有的 /dashboard 根节点）导致越权放行。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  normalizeRole,
  isKnownRole,
  resolveRoleHome,
  ROLE_MENU_MAP,
  ROLE_PERMISSION_MAP,
  ROLE_OPTIONS,
  getRoleLabel,
  hasPermission,
  canAccessPath,
  isTokenExpired,
  setAuthSession,
  clearAuthSession,
  getAuthHeaders,
} from '../stores/auth.js'

const storage = new Map()
vi.stubGlobal('window', {
  localStorage: {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  location: { replace: vi.fn() },
})

/** 构造一个只用于 payload 解析的 JWT（签名段不校验，故用占位串）。 */
function makeToken(payload) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = btoa(JSON.stringify(payload))
  return `${header}.${body}.signature`
}

function login(payload = { sub: 'admin' }) {
  const token = makeToken(payload)
  setAuthSession({ token, user: { role: 'admin' } })
  return token
}

beforeEach(() => {
  storage.clear()
  setActivePinia(createPinia())
})

describe('token 解析', () => {
  it('无 token / 格式异常一律视为过期', () => {
    expect(isTokenExpired()).toBe(true)
    setAuthSession({ token: 'not-a-jwt', user: { role: 'admin' } })
    expect(isTokenExpired()).toBe(true)
    setAuthSession({ token: 'a.b', user: { role: 'admin' } })
    expect(isTokenExpired()).toBe(true)
  })

  it('按 payload.exp 判定有效期：未过期 false、已过期 true', () => {
    const nowSec = Math.floor(Date.now() / 1000)
    login({ sub: 'admin', exp: nowSec + 3600 })
    expect(isTokenExpired()).toBe(false)
    login({ sub: 'admin', exp: nowSec - 10 })
    expect(isTokenExpired()).toBe(true)
  })

  it('payload 无 exp 时不误判过期，且 Authorization 头随登录/登出变化', () => {
    const token = login({ sub: 'admin' })
    expect(isTokenExpired()).toBe(false)
    expect(getAuthHeaders().Authorization).toBe(`Bearer ${token}`)
    clearAuthSession()
    expect(getAuthHeaders()).toEqual({})
  })
})

describe('角色判断', () => {
  it('下划线角色码规范化为连字符，并统一大小写与空白', () => {
    expect(normalizeRole('system_admin')).toBe('system-admin')
    expect(normalizeRole('EMERGENCY_COMMANDER')).toBe('emergency-commander')
    expect(normalizeRole('  ai_engineer ')).toBe('ai-engineer')
    expect(normalizeRole(null)).toBe('')
  })

  it('未知角色不回落到 admin，菜单与权限均为空', () => {
    const role = normalizeRole('ghost_role')
    expect(ROLE_MENU_MAP[role] ?? []).toEqual([])
    expect(ROLE_PERMISSION_MAP[role] ?? []).toEqual([])
    expect(hasPermission('ghost_role', 'users:create')).toBe(false)
    expect(canAccessPath('ghost_role', '/dashboard/user-management')).toBe(false)
  })

  it('按角色给出正确的名称、权限与菜单路径（/dashboard/* 按角色区分）', () => {
    expect(getRoleLabel('admin')).toBe('超管')
    expect(hasPermission('system_admin', 'users:create')).toBe(true)
    expect(hasPermission('maintenance', 'users:create')).toBe(false)
    // 修复前：所有角色菜单都含 /dashboard，前缀展开会让任意 /dashboard/*
    // 对任何角色都返回 true；修复后只有真正列在菜单里的路径才放行。
    expect(canAccessPath('admin', '/dashboard/user-management')).toBe(true)
    expect(canAccessPath('maintenance', '/dashboard/user-management')).toBe(false)
    expect(canAccessPath('admin', '/admin/applications')).toBe(true)
    expect(canAccessPath('maintenance', '/admin/applications')).toBe(false)
  })

  it('路径按 / 边界匹配：兄弟路径不误命中，子路径仍可达', () => {
    expect(canAccessPath('admin', '/dashboard')).toBe(true)
    expect(canAccessPath('admin', '/dashboard-backup')).toBe(false)
    expect(canAccessPath('admin', '/dashboardX/user-management')).toBe(false)
    // 明确列在菜单里的项，其子路径（详情/子页）仍按边界放行
    expect(canAccessPath('admin', '/dashboard/warnings/W001/delivery')).toBe(true)
    expect(canAccessPath('maintenance', '/dashboard/devices/ota')).toBe(true)
    expect(canAccessPath('maintenance', '/dashboard/devices-ota')).toBe(false)
  })

  it('未知角色不派生首页：脏 session 进不了 /dashboard（2026-12 截图回归）', () => {
    // 历史现象：localStorage 残留 role:'duty'（用户名被当角色写入）→ ROLE_MENU_MAP 缺失
    // → 侧栏为空 + homePath 兜底 /dashboard → 一登录就是一整面「无权访问」。
    // 现在未知角色一律返回空首页，由守卫清 session 回登录页，不放进门里再拦。
    expect(isKnownRole('duty')).toBe(false)
    expect(resolveRoleHome('duty')).toBe('')
    expect(isKnownRole('')).toBe(false)
    expect(resolveRoleHome('')).toBe('')
    // 后端下划线角色码要能规范化后命中，不能因写法差异被判成未知角色
    expect(isKnownRole('system_admin')).toBe(true)
    expect(resolveRoleHome('system_admin')).toBe('/dashboard/audit-log')
  })

  it('每个角色的首页都在自己的菜单内且可访问（登录落点不会撞墙）', () => {
    // 登录/守卫都用 resolveRoleHome 作为落点，它必须同时满足：
    // 1) 属于该角色菜单（canAccessPath 为真）；2) 是静态路径（详情页不能当落点）。
    for (const { value } of ROLE_OPTIONS) {
      const home = resolveRoleHome(value)
      expect(home, `角色 ${value} 缺少可用首页`).toBeTruthy()
      expect(home.includes(':'), `角色 ${value} 首页不能是动态详情路径`).toBe(false)
      expect(canAccessPath(value, home), `角色 ${value} 的首页 ${home} 不可访问`).toBe(true)
    }
  })

  it('历史重定向别名对所有角色可达（R8 回归），但不放大目标页面权限', () => {
    // router/index.js 里 5 个 /dashboard/<alias> -> 真实页面的 redirect 不属于任何角色菜单。
    // 收紧 /dashboard 根节点后，若不显式放行，旧链接会 403 而不是 redirect。
    // B1（2026-11-13）：satellite-compare 已恢复为真实页面，不再是别名，见下一条用例。
    const aliases = [
      '/dashboard/history-hazards',
      '/dashboard/warning-config',
      '/dashboard/reports',
      '/dashboard/backup-recovery',
      '/dashboard/plans',
    ]
    aliases.forEach((p) => {
      expect(canAccessPath('maintenance', p)).toBe(true)
      expect(canAccessPath('system_admin', p)).toBe(true)
    })
    // 别名只是 redirect 入口；redirect 落地后的目标页仍按各自菜单判断
    expect(canAccessPath('maintenance', '/dashboard/user-management')).toBe(false)
  })

  it('时相对比页面按角色菜单放行（B1 权限回归）', () => {
    // 真实页面不能沿用「历史别名对所有角色放行」的宽松规则，
    // 否则未授权角色可从旧书签绕过菜单直达页面。
    expect(canAccessPath('admin', '/dashboard/satellite-compare')).toBe(true)
    expect(canAccessPath('attendant', '/dashboard/satellite-compare')).toBe(true)
    expect(canAccessPath('emergency_commander', '/dashboard/satellite-compare')).toBe(true)
    expect(canAccessPath('maintenance', '/dashboard/satellite-compare')).toBe(false)
    expect(canAccessPath('system_admin', '/dashboard/satellite-compare')).toBe(false)
  })

  it('气象分析页面 admin 可达（2026-11-14 审查 P0-4 回归）', () => {
    // admin 菜单含 /dashboard/weather，但权限矩阵曾漏 weather:view，
    // 路由守卫直接 403；这里同时锁定路径可达与权限码存在。
    expect(canAccessPath('admin', '/dashboard/weather')).toBe(true)
    expect(ROLE_PERMISSION_MAP.admin).toContain('weather:view')
    expect(ROLE_PERMISSION_MAP.admin).toContain('weather:refresh')
  })
})
