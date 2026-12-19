// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ROLE_OPTIONS, ROLE_MENU_MAP, canAccessPath, normalizeRole, resolveRoleHome } from '../src/stores/auth.js'
import { ROLE_PLATFORMS, getRoleNavGroups, getRolePlatform } from '../src/data/rolePlatforms.js'

setActivePinia(createPinia())
const roles = ROLE_OPTIONS.map((r) => r.value)

describe('分角色平台划分（7 个角色 = 7 个不同的 B 端工作端）', () => {
  it('每个角色都有独立端标识、首页与导航分组', () => {
    expect(Object.keys(ROLE_PLATFORMS).sort()).toEqual([...roles].sort())
    const portalNames = roles.map((r) => getRolePlatform(r).portalName)
    const archetypes = roles.map((r) => getRolePlatform(r).archetype)
    expect(new Set(portalNames).size).toBe(roles.length)
    expect(new Set(archetypes).size).toBe(roles.length)
  })

  it('7 个角色的导航签名互不相同', () => {
    const signatures = roles.map((role) => {
      const groups = getRoleNavGroups(role, ROLE_MENU_MAP[role])
      return groups.map((g) => g.label + ':' + g.items.map((it) => it.path).join(',')).join('|')
    })
    expect(new Set(signatures).size).toBe(roles.length)
  })

  it('每个角色导航只包含自己菜单白名单内的入口，且都有首页', () => {
    for (const role of roles) {
      const groups = getRoleNavGroups(role, ROLE_MENU_MAP[role])
      expect(groups.length, role + ' 导航分组为空').toBeGreaterThan(0)
      const items = groups.flatMap((g) => g.items)
      expect(items.length, role + ' 导航项为空').toBeGreaterThan(0)
      for (const item of items) {
        expect(canAccessPath(role, item.path), role + ' 无权限入口 ' + item.path).toBe(true)
        expect(ROLE_MENU_MAP[role]).toContain(item.path)
      }
      expect(items.some((it) => it.path === '/dashboard'), role + ' 缺少角色控制台首页').toBe(true)
      expect(resolveRoleHome(role)).toBe('/dashboard')
      expect(resolveRoleHome(role).includes(':')).toBe(false)
    }
  })

  it('后端下划线角色写法与前端连字符写法命中同一平台', () => {
    for (const role of roles) {
      const backendStyle = role.replace(/-/g, '_')
      expect(normalizeRole(backendStyle)).toBe(role)
      expect(getRolePlatform(backendStyle).key).toBe(role)
    }
  })
})
