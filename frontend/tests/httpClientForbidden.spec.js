// @vitest-environment jsdom
/**
 * 接口级 403 的行为契约（2026-12-11）。
 *
 * 页面级 403 已经取消（越权回落角色首页），但**接口**仍会返回 403：
 * 角色能进页面、却没有某个操作权限（例如值班员看得到「派发」按钮的只读态，
 * 直接调接口时后端拒绝）。这种情况下必须满足三条：
 *
 *   1. 不清凭据（否则用户被莫名其妙踢回登录页）；
 *   2. 不改路由（否则正在填的表单被弹走，输入全部丢失）；
 *   3. 抛出可读错误，由页面用 toast / 行内提示承接。
 *
 * 本测试锁死 1、2；第 3 条由断言错误 message 覆盖。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const TOKEN_KEY = 'disasterguard_token'
const USER_KEY = 'disasterguard_user'

/** 构造后端可识别的 JWT（3 段 + 未来 exp）：不验签，只用于 hasBackendCompatibleToken。 */
function makeJwt() {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  return `${b64({ alg: 'HS384' })}.${b64({ sub: 'duty', role: 'attendant', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(TOKEN_KEY, makeJwt())
  window.localStorage.setItem(USER_KEY, JSON.stringify({ name: 'duty', role: 'attendant', username: 'duty' }))
  setActivePinia(createPinia())
  vi.restoreAllMocks()
})

describe('接口 403：只提示，不踢人、不跳页', () => {
  it('保留 token 与当前路由，抛出「无权访问」错误', async () => {
    const beforeHref = window.location.href
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 403,
        ok: false,
        headers: { get: () => 'trace-403' },
        json: async () => ({ code: 403, message: '当前账号无权访问该资源' }),
      })),
    )

    const { request } = await import('../src/services/_architecture/core/httpClient.js')

    await expect(request('/devices', { cache: false })).rejects.toThrow('无权访问')

    // 1) 凭据还在
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeTruthy()
    // 2) 路由没动（jsdom 下 location 未被 replace）
    expect(window.location.href).toBe(beforeHref)
  })

  it('没有后端可用凭据时（裸请求被拒）才清凭据回登录', async () => {
    window.localStorage.removeItem(TOKEN_KEY)
    setActivePinia(createPinia())

    const replace = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...window.location,
        href: 'http://localhost/dashboard/warnings',
        pathname: '/dashboard/warnings',
        search: '',
        replace,
        assign: replace,
      },
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 403,
        ok: false,
        headers: { get: () => null },
        json: async () => ({ code: 403, message: 'forbidden' }),
      })),
    )

    const { request } = await import('../src/services/_architecture/core/httpClient.js')
    await expect(request('/devices', { cache: false })).rejects.toThrow()
    expect(replace).toHaveBeenCalled()
  })
})
