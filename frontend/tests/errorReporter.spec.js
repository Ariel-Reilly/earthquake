// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetReportedForTest, reportError } from '../src/utils/errorReporter'

/**
 * 错误上报器单测。
 *
 * 关注三件事（都是"上报器自己出问题会掩盖真实错误"的场景）：
 * 1. 正常错误能被组装成契约字段并发出；
 * 2. 同一错误在窗口内只发一次（渲染循环里每秒几十次，不去重会打满日志）；
 * 3. 上报链路自身抛错时不向外抛（否则原始错误信息会被吞掉）。
 */
describe('errorReporter', () => {
  let requests

  const parse = (index) => JSON.parse(requests[index].body)

  beforeEach(() => {
    __resetReportedForTest()
    requests = []
    // jsdom 的 Blob 不支持 .text()，这里让上报器走 fetch 分支，body 是字符串可直接断言
    navigator.sendBeacon = undefined
    globalThis.fetch = vi.fn((url, options) => {
      requests.push({ url, body: options.body })
      return Promise.resolve({ ok: true })
    })
  })

  it('组装出后端契约需要的字段并发送', () => {
    const error = new Error('boom')
    const sent = reportError(error, 'vue:render', { component: 'HazardList' })

    expect(sent).toBe(true)
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('/api/client-errors')
    const payload = parse(0)
    expect(payload.message).toBe('boom')
    expect(payload.source).toBe('vue:render')
    expect(payload.component).toBe('HazardList')
    expect(payload.stack).toContain('boom')
    expect(typeof payload.url).toBe('string')
    expect(typeof payload.clientTime).toBe('string')
  })

  it('同一错误在去重窗口内只上报一次', () => {
    // 同一实例：渲染循环里反复抛的就是同一个对象，stack 完全一致
    const err = new Error('repeat')
    const first = reportError(err, 'vue:render')
    const second = reportError(err, 'vue:render')

    expect(first).toBe(true)
    expect(second).toBe(false)
    expect(requests).toHaveLength(1)
  })

  it('来源不同则视为不同错误，各自上报', () => {
    expect(reportError(new Error('same'), 'vue:render')).toBe(true)
    expect(reportError(new Error('same'), 'unhandledrejection')).toBe(true)
    expect(requests).toHaveLength(2)
  })

  it('字符串错误也能上报（rejection 可能 reject 一个字符串）', () => {
    const sent = reportError('plain string failure', 'unhandledrejection')
    expect(sent).toBe(true)
    const payload = parse(0)
    expect(payload.message).toBe('plain string failure')
    // 字符串没有 stack，不应写入 undefined
    expect(payload.stack).toBe('')
  })

  it('超长 stack 会被截断，避免撑爆日志', () => {
    const error = new Error('long')
    error.stack = 'x'.repeat(10000)
    reportError(error, 'vue:render')
    const payload = parse(0)
    expect(payload.stack.length).toBeLessThan(4200)
    expect(payload.stack).toContain('truncated')
  })

  it('上报链路抛错时不向外抛（否则会吞掉原始错误）', () => {
    globalThis.fetch = vi.fn(() => {
      throw new Error('fetch exploded')
    })
    expect(() => reportError(new Error('origin'), 'vue:render')).not.toThrow()
  })

  it('接口错误的 requestId 会随上报一起发出（用于对齐后端日志）', () => {
    const err = new Error('接口 500')
    err.requestId = 'web-abc123def456'
    reportError(err, 'vue:api')

    const payload = parse(0)
    expect(payload.requestId).toBe('web-abc123def456')
  })

  it('没有 requestId 时上报空字符串，不写 undefined', () => {
    reportError(new Error('纯前端错误'), 'vue:render')
    expect(parse(0).requestId).toBe('')
  })
})
