// @vitest-environment jsdom
/**
 * P8 白屏回归：router 模块**加载期**不得依赖已安装的 Pinia。
 *
 * 事故复盘（origin/main 上的 9bd869b）：
 *   router/index.js 模块顶层立即调用 prefetchFirstScreenChunks()
 *   → 其中 getAuthToken()/isTokenExpired() → useAuthStore()
 *   → 此时 main.js 还没执行 app.use(pinia)，getActivePinia() 为 undefined
 *   → Pinia 内部 `pinia._s.get(...)` 抛错 → bootstrap 中断 → `#app` 永远为空
 *   → 公开页 `/` 整页白屏（DOM 只剩 index.html 的 11 个节点）。
 *
 * 构建、lint 都不会执行模块顶层代码，所以此前全绿；唯一能拦住它的就是这条测试：
 * 在没有 active pinia 的环境里 import router 必须成功。修复前本文件第一条用例会挂。
 *
 * 同时锁死修复契约：预取函数改为具名导出（由 main.js 在 app.use(pinia) 之后显式调用），
 * 且自身带兜底 —— 即便调用时机再次被写错，也只能跳过预取，不能冒泡异常。
 *
 * 说明：路由组件均为动态 import，测试里用空壳替身，避免 vitest 加载真实 SFC 资源。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'

vi.mock('../views/WelcomePage.vue', () => ({ default: { name: 'WelcomePageStub' } }))
vi.mock('../layouts/MainLayout.vue', () => ({ default: { name: 'MainLayoutStub' } }))

describe('router 模块加载期不得依赖已安装的 Pinia（P8 白屏回归）', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
    // 每个用例都从「没有 active pinia」的干净状态开始
    setActivePinia(undefined)
  })

  it('没有激活的 Pinia 时 import router 不抛错，且预取函数是具名导出', async () => {
    expect(getActivePinia()).toBeUndefined()

    const mod = await import('../router/index.js')

    expect(mod.default).toBeTruthy()
    expect(typeof mod.prefetchFirstScreenChunks).toBe('function')
  })

  it('预取函数在无 Pinia 时被提前调用也只能跳过，不得抛错', async () => {
    const mod = await import('../router/index.js')
    expect(getActivePinia()).toBeUndefined()

    // 模拟「调用时机被写回模块顶层」的回归场景：必须被内部 try/catch 兜住
    expect(() => mod.prefetchFirstScreenChunks()).not.toThrow()
  })

  it('Pinia 安装后显式调用预取函数正常执行且不抛错', async () => {
    setActivePinia(createPinia())

    const mod = await import('../router/index.js')
    expect(() => mod.prefetchFirstScreenChunks()).not.toThrow()

    // 预取是 fire-and-forget（内部 catch 掉 chunk 加载失败），等一轮微任务即可确认没有未捕获异常
    await Promise.resolve()
  })
})
