/**
 * 路由 chunk 预取。
 *
 * 目标不是“提前加载所有页面”，而是在用户把鼠标移到菜单/搜索结果上时，
 * 先把目标路由的懒加载 chunk 拉下来，点击时直接复用模块缓存。
 *
 * 设计约束：
 * - 不在本文件 import router 实例，避免 router → MainLayout → 导航组件 → prefetch
 *   的循环依赖；router 由调用方传入。
 * - 只预取路由组件本身；Cesium 仍在 mapService 内部 await import('cesium')，
 *   不会被这里带出来。
 * - 同一路径只发一次预取请求；失败后清缓存，下一次 hover 可以重试。
 */

import { onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'

const prefetchCache = new Map()

/** 去掉 query/hash，避免同一个页面被不同 URL 重复预取。 */
function normalizePath(path) {
  return String(path || '').replace(/[?#].*$/, '')
}

/**
 * 预取一个路由的懒加载组件。
 *
 * @param {import('vue-router').Router} router 路由实例
 * @param {string} path 目标路径（可带 query/hash）
 * @returns {Promise<boolean>} 是否已命中/完成预取
 */
export function prefetchRoute(router, path) {
  const key = normalizePath(path)
  if (!key || !router) {
    return Promise.resolve(false)
  }
  if (prefetchCache.has(key)) {
    return prefetchCache.get(key)
  }

  let loader = null
  try {
    const resolved = router.resolve(key)
    const record = resolved.matched?.[resolved.matched.length - 1]
    loader = record?.components?.default
  } catch {
    return Promise.resolve(false)
  }
  if (typeof loader !== 'function') {
    return Promise.resolve(false)
  }

  const task = Promise.resolve()
    .then(() => loader())
    .then(() => true)
    .catch(() => {
      prefetchCache.delete(key)
      return false
    })

  prefetchCache.set(key, task)
  return task
}

/**
 * 导航组件用的预取控制器：
 * - hover/focus 延迟 120ms，鼠标扫过不误拉整列 chunk；
 * - pointerdown 立即预取，触屏/快速点击也能抢一点时间；
 * - 组件卸载时清掉未触发的定时器。
 *
 * @param {{ delay?: number }} [options]
 * @returns {{ prefetch: (path: string) => void, prefetchNow: (path: string) => void, cancel: () => void }}
 */
export function useRoutePrefetch({ delay = 120 } = {}) {
  const router = useRouter()
  let timer = null

  const cancel = () => {
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }

  const prefetch = (path) => {
    if (!path) {
      return
    }
    cancel()
    timer = window.setTimeout(
      () => {
        timer = null
        void prefetchRoute(router, path)
      },
      Math.max(0, Number(delay) || 0)
    )
  }

  const prefetchNow = (path) => {
    if (!path) {
      return
    }
    cancel()
    void prefetchRoute(router, path)
  }

  onBeforeUnmount(cancel)

  return { prefetch, prefetchNow, cancel }
}
