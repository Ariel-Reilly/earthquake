// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

const CONSOLES = [
  'src/views/roles/AdminGovernanceConsole.vue',
  'src/views/roles/SystemOpsConsole.vue',
  'src/views/roles/DutyTriageConsole.vue',
  'src/views/roles/ExpertReviewConsole.vue',
  'src/views/roles/AiPipelineConsole.vue',
  'src/views/roles/FieldOpsConsole.vue',
]

describe('流畅化第一轮契约（不改最终视觉）', () => {
  it('7 角色工作台加载态统一为同布局骨架屏', () => {
    const skeleton = read('src/components/v7/RoleConsoleSkeleton.vue')
    expect(skeleton).toContain('aria-busy="true"')
    expect(skeleton).toContain('var(--v8-work)')
    expect(skeleton).toContain('var(--v8-line)')
    expect(skeleton).toContain('prefers-reduced-motion')
    for (const file of CONSOLES) {
      const src = read(file)
      expect(src, file + ' 应接入骨架屏').toContain('import RoleConsoleSkeleton')
      expect(src, file + ' 加载时渲染骨架屏').toContain('<RoleConsoleSkeleton v-if="loading" />')
      expect(src, file + ' 不再显示纯文字加载提示').not.toContain('class="rp-load"')
    }
    const dashboard = read('src/views/RoleDashboardPage.vue')
    expect(dashboard).toContain('loadingComponent: RoleConsoleSkeleton')
    expect(dashboard).toContain('loadingComponent: RoleConsoleSkeleton, delay: 120')
  })

  it('指挥决策工作台首屏接口并行，不再分两轮串行等待', () => {
    const src = read('src/views/OverviewConsolePage.vue')
    expect(src).toContain('const commanderRes = isCommander.value')
    expect(src).toContain('const todoRes = !isCommander.value && canTodo.value')
    // 第二批请求与第一批同时发，reload 中只应有一次 await
    const reload = src.slice(src.indexOf('async function reload()'), src.indexOf('async function confirmAndDispatch()'))
    expect(reload).toContain('if (isCommander.value && cqData)')
    expect(reload).toContain('else if (canTodo.value && tdData)')
    expect((reload.match(/\bawait\b/g) || []).length).toBe(1)
  })

  it('欢迎页近景影像延后到入场动画推进后再逐张预解码，避免抢首屏带宽', () => {
    const stage = read('src/components/welcome/stage.js')
    expect(stage).toMatch(/later\(\(\) => preloadNear\(0\), 3000\)/)
    expect(stage).toContain('preloadNear(k + 1)')
    expect(stage).toContain('nearPrefetchAborted = true')
    expect(stage).toContain('clearTimeout(nearPrefetchTimer)')
    // 不再在初始化时一次性加载四张，也不在浏览器刚空闲时抢跑
    expect(stage).not.toContain('NEAR.forEach((u, k) => {')
    expect(stage).not.toContain('requestIdleCallback(startNearPrefetch')
  })

  it('路由级页面保持懒加载，首屏不引入地图大包', () => {
    const router = read('src/router/index.js')
    expect(router).toMatch(/const WelcomePage = \(\) =>\s*\n?\s*import\([^)]*views\/WelcomePage\.vue'\)/)
    expect(router).not.toMatch(/^import WelcomePage from/m)
    const client = read('src/services/_architecture/core/httpClient.js')
    expect(client).toContain('lookupCache')
    expect(client).toContain('dedupeInFlight')
  })
})