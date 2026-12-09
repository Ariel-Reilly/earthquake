// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVisibilityAwareInterval, isPageHidden } from '../utils/visibilityPolling'

const originalVisibilityState = Object.getOwnPropertyDescriptor(document, 'visibilityState')
const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden')

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  Object.defineProperty(document, 'hidden', { configurable: true, value: state === 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
}

function restoreProperty(name, descriptor) {
  if (descriptor) {
    Object.defineProperty(document, name, descriptor)
  } else {
    delete document[name]
  }
}

describe('visibilityPolling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setVisibility('visible')
  })

  afterEach(() => {
    vi.useRealTimers()
    restoreProperty('visibilityState', originalVisibilityState)
    restoreProperty('hidden', originalHidden)
  })

  it('页面可见时按间隔执行', async () => {
    const callback = vi.fn()
    const controller = createVisibilityAwareInterval(callback, 1000)

    await vi.advanceTimersByTimeAsync(3000)

    expect(callback).toHaveBeenCalledTimes(3)
    controller.stop()
  })

  it('页面隐藏时停止，恢复可见时补一次并继续', async () => {
    setVisibility('hidden')
    const callback = vi.fn()
    const controller = createVisibilityAwareInterval(callback, 1000)

    await vi.advanceTimersByTimeAsync(3000)
    expect(callback).not.toHaveBeenCalled()

    setVisibility('visible')
    expect(callback).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1000)
    expect(callback).toHaveBeenCalledTimes(2)
    controller.stop()
  })

  it('隐藏时长不足时恢复可见不补刷，只重新起表', async () => {
    setVisibility('hidden')
    const callback = vi.fn()
    const controller = createVisibilityAwareInterval(callback, 1000, {
      minHiddenMsBeforeRefresh: 5000,
    })

    await vi.advanceTimersByTimeAsync(1000)
    setVisibility('visible')
    expect(callback).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1000)
    expect(callback).toHaveBeenCalledTimes(1)
    controller.stop()
  })

  it('上一次未结束时跳过下一次 tick', async () => {
    let resolveFirst
    const callback = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        })
    )
    const controller = createVisibilityAwareInterval(callback, 1000)

    await vi.advanceTimersByTimeAsync(3000)
    expect(callback).toHaveBeenCalledTimes(1)

    resolveFirst()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(1000)
    expect(callback).toHaveBeenCalledTimes(2)
    controller.stop()
  })

  it('stop 后不再执行，isPageHidden 跟随可见性', () => {
    const callback = vi.fn()
    const controller = createVisibilityAwareInterval(callback, 1000)
    expect(isPageHidden()).toBe(false)

    setVisibility('hidden')
    expect(isPageHidden()).toBe(true)
    controller.stop()

    setVisibility('visible')
    vi.advanceTimersByTime(3000)
    expect(callback).not.toHaveBeenCalled()
  })
})
