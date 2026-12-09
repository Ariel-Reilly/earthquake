import { describe, expect, it, vi } from 'vitest'
import { prefetchRoute } from '../router/prefetch'

function routerWith(loader, resolve = null) {
  return {
    resolve: resolve || vi.fn(() => ({ matched: [{ components: { default: loader } }] })),
  }
}

describe('prefetchRoute', () => {
  it('同一路径只调用一次 loader', async () => {
    const loader = vi.fn().mockResolvedValue({})
    const router = routerWith(loader)

    const [first, second] = await Promise.all([
      prefetchRoute(router, '/test-prefetch-cache'),
      prefetchRoute(router, '/test-prefetch-cache'),
    ])

    expect(first).toBe(true)
    expect(second).toBe(true)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(router.resolve).toHaveBeenCalledTimes(1)
  })

  it('query/hash 归一化到同一路径', async () => {
    const loader = vi.fn().mockResolvedValue({})
    const router = routerWith(loader)

    await prefetchRoute(router, '/test-prefetch-normalize?create=1')
    await prefetchRoute(router, '/test-prefetch-normalize#section')

    expect(loader).toHaveBeenCalledTimes(1)
    expect(router.resolve).toHaveBeenCalledTimes(1)
    expect(router.resolve).toHaveBeenCalledWith('/test-prefetch-normalize')
  })

  it('目标没有函数 loader 时安全返回 false', async () => {
    const router = routerWith({ name: 'AlreadyLoaded' })

    await expect(prefetchRoute(router, '/test-prefetch-object')).resolves.toBe(false)
    await expect(prefetchRoute(router, '')).resolves.toBe(false)
    await expect(prefetchRoute(null, '/test-prefetch-null')).resolves.toBe(false)
  })

  it('loader 失败后清缓存，下一次可重试', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error('chunk load failed'))
      .mockResolvedValueOnce({})
    const router = routerWith(loader)

    await expect(prefetchRoute(router, '/test-prefetch-retry')).resolves.toBe(false)
    await expect(prefetchRoute(router, '/test-prefetch-retry')).resolves.toBe(true)

    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('router.resolve 抛错时不冒泡', async () => {
    const router = routerWith(
      vi.fn(),
      vi.fn(() => {
        throw new Error('bad route')
      })
    )

    await expect(prefetchRoute(router, '/test-prefetch-bad-route')).resolves.toBe(false)
  })
})
