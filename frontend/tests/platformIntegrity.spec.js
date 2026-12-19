// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  checkApiContract,
  checkRouteComponents,
  collectRouterPaths,
  pathMatchesRoutes,
  collectBackendRoutes,
  DEFAULT_ROOT,
} from '../../scripts/quality/platform-integrity-lib.mjs'
import { ROLE_OPTIONS, ROLE_MENU_MAP } from '../src/stores/auth.js'
import { ROLE_PLATFORMS, getRoleNavGroups } from '../src/data/rolePlatforms.js'

const root = DEFAULT_ROOT
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8')

describe('前后端接口契约完整性（dashboardApi ↔ Spring Controller）', () => {
  const api = checkApiContract(root)

  it('dashboardApi 中每个 request/downloadFile 调用都能命中后端 Controller 路由', () => {
    expect(api.controllers).toBeGreaterThanOrEqual(50)
    expect(api.frontendCalls.length).toBeGreaterThanOrEqual(180)
    expect(api.missing, JSON.stringify(api.missing, null, 2)).toEqual([])
    expect(api.matchedCount).toBe(api.frontendCalls.length)
  })

  it('路由匹配器能正确识别静态路由与路径参数路由', () => {
    const routes = collectBackendRoutes(root).routes
    expect(pathMatchesRoutes('/hazards', routes)).toBeTruthy()
    expect(pathMatchesRoutes('/hazards/abc-123', routes)).toBeTruthy()
    expect(pathMatchesRoutes('/hazards/abc/submit-confirmation', routes)).toBeTruthy()
    expect(pathMatchesRoutes('/not-exists-endpoint-xyz', routes)).toBeNull()
  })

  it('router/index.js 懒加载的页面组件文件全部存在', () => {
    const r = checkRouteComponents(root)
    expect(r.total).toBeGreaterThanOrEqual(30)
    expect(r.missing).toEqual([])
  })

  it('7 个角色的每个导航入口都能在前端路由表中解析到真实页面（非 404）', async () => {
    const { default: router } = await import('../src/router/index.js')
    const staticPaths = collectRouterPaths(root)
    expect(staticPaths.length).toBeGreaterThan(30)
    const roles = ROLE_OPTIONS.map((r) => r.value)
    expect(roles.length).toBe(7)

    const missing = []
    for (const role of roles) {
      const groups = getRoleNavGroups(role, ROLE_MENU_MAP[role])
      for (const group of groups) {
        for (const item of group.items) {
          const resolved = router.resolve(item.path)
          if (resolved.name === 'not-found' || !resolved.matched.length) {
            missing.push(`${role} -> ${item.path}`)
          }
        }
      }
    }
    expect(missing, missing.join('\n')).toEqual([])
  })

  it('页面中使用的 dashboardApi.xxx 方法在服务层均已导出', async () => {
    const { dashboardApi } = await import('../src/services/dashboardApi.js')
    const viewRoot = path.join(root, 'frontend/src/views')
    const used = new Set()
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(abs)
        else if (/\.(vue|js)$/.test(entry.name)) {
          const src = fs.readFileSync(abs, 'utf8')
          for (const m of src.matchAll(/\bdashboardApi\.([A-Za-z0-9_]+)\s*\(/g)) used.add(m[1])
        }
      }
    }
    walk(viewRoot)
    expect(used.size).toBeGreaterThan(50)
    const missing = [...used].filter((name) => typeof dashboardApi[name] !== 'function')
    expect(missing, '未导出的 dashboardApi 方法: ' + missing.join(', ')).toEqual([])
  })

  it('dashboardApi.js 引用的 mock 模块成员都存在（mock 兜底层完整）', async () => {
    const source = read('frontend', 'src', 'services', 'dashboardApi.js')
    const mock = await import('../src/services/mock/index.js')
    const refs = new Set()
    for (const m of source.matchAll(/\bmock\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g)) {
      refs.add(`${m[1]}.${m[2]}`)
    }
    expect(refs.size).toBeGreaterThan(30)
    const missing = []
    for (const ref of refs) {
      const [domain, member] = ref.split('.')
      if (!mock[domain] || !(member in mock[domain])) missing.push(ref)
    }
    expect(missing, 'mock 缺失成员: ' + missing.join(', ')).toEqual([])
  })

  it('mock 模式下同步工具方法保持同步返回（不返回 Promise）', async () => {
    const { dashboardApi } = await import('../src/services/dashboardApi.js')
    // 事件中心渲染期直接 .map()，必须是数组而不是 Promise
    const triggers = dashboardApi.computeAvailableTriggers('DETECTED')
    expect(Array.isArray(triggers)).toBe(true)
    expect(triggers.length).toBeGreaterThan(0)
    // 隐患/设备列表合并 AI 分数也要求同步返回数组
    const merged = dashboardApi.attachAiScores([{ hazardCode: 'HZ-001' }], [{ hazardCode: 'HZ-001', riskScore: 88, riskLevel: 'HIGH' }])
    expect(Array.isArray(merged)).toBe(true)
    expect(merged[0].aiScore).toBe(88)
    const devices = dashboardApi.attachAiDeviceHealth([{ deviceCode: 'D-001' }], [{ deviceCode: 'D-001', healthScore: 79 }])
    expect(Array.isArray(devices)).toBe(true)
  })

  it('mock 登录函数对 7 个角色均可返回有效 token 与角色身份', async () => {
    const { loginMockUser } = await import('../src/services/mock/empty.js')
    const roles = ROLE_OPTIONS.map((r) => r.value)
    for (const role of roles) {
      const res = loginMockUser(`mock_${role}`, role)
      expect(res?.token, `角色 ${role} mock 登录未返回 token`).toBeTruthy()
      expect(res?.user?.role).toBe(role)
      expect(res?.user?.username).toBe(`mock_${role}`)
    }
    expect(Object.keys(ROLE_PLATFORMS).length).toBe(7)
  })
})