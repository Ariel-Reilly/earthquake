/**
 * 地图页生命周期工具（2026-12 流畅度专项）
 * ─────────────────────────────────────────────────────────────
 * 地图页的两类「看不见」要分别处理，缺一类就会白烧 CPU：
 *
 *   ① 标签页被切走 / 最小化 → document.visibilityState === 'hidden'
 *      （bindPageVisibility）
 *   ② 地图容器还在 DOM 里但不可见 → display:none（大屏轮播切到别的
 *      视图）、被折叠面板收起、滚出视口（bindElementVisibility）
 *
 * 用法（都在 onMounted 里绑定，onBeforeUnmount 一定要调用返回的清理函数）：
 *
 *   let stopVisibility = null
 *   onMounted(() => {
 *     stopVisibility = bindPageVisibility({
 *       onHide: () => { stopPlayback(); mapController?.pause?.() },
 *       onShow: () => { mapController?.resume?.() },
 *     })
 *   })
 *   onBeforeUnmount(() => stopVisibility?.())
 *
 * 注意：轮询类定时器不要在这里自己管 —— realtimeService 已有 P4 治理
 * （isPageHidden + createVisibilityAwareInterval），重复停机反而会漏补数据。
 * 这里只负责「渲染 + UI 动画」这类不可见即浪费的活。
 */

/**
 * 绑定标签页可见性。
 * @param {{ onHide?: () => void, onShow?: (hiddenMs: number) => void }} handlers
 * @returns {() => void} 清理函数（幂等）
 */
export function bindPageVisibility({ onHide, onShow } = {}) {
  if (typeof document === 'undefined') {
    return () => {}
  }
  let disposed = false
  let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : null

  const handleVisibilityChange = () => {
    if (disposed) {
      return
    }
    const hidden = document.visibilityState === 'hidden' || document.hidden === true
    if (hidden) {
      hiddenAt = Date.now()
      try {
        onHide?.()
      } catch (_) {
        /* 回调异常不能打断可见性链路 */
      }
      return
    }
    const hiddenMs = hiddenAt == null ? 0 : Date.now() - hiddenAt
    hiddenAt = null
    try {
      onShow?.(hiddenMs)
    } catch (_) {
      /* ignore */
    }
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)

  // 绑定瞬间就隐藏的页（如大屏开机在后台标签）也要立即停一次
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now()
    try {
      onHide?.()
    } catch (_) {
      /* ignore */
    }
  }

  return () => {
    if (disposed) {
      return
    }
    disposed = true
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
}

/**
 * 绑定容器元素的「是否真的看得见」（IntersectionObserver）。
 * display:none / 被 v-show 隐藏 / 滚出视口 → isIntersecting === false。
 *
 * @param {Element | null | (() => Element | null)} target 容器元素或其 getter
 * @param {{ onHide?: () => void, onShow?: () => void, threshold?: number }} handlers
 * @returns {() => void} 清理函数（幂等）
 */
export function bindElementVisibility(target, { onHide, onShow, threshold = 0 } = {}) {
  if (typeof IntersectionObserver !== 'function') {
    return () => {}
  }
  const element = typeof target === 'function' ? target() : target
  if (!element || typeof element.nodeType !== 'number' || element.nodeType !== 1) {
    return () => {}
  }

  let disposed = false
  let visible = null

  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[0]
      if (disposed || !entry) {
        return
      }
      const nextVisible = entry.isIntersecting
      if (nextVisible === visible) {
        return
      }
      visible = nextVisible
      try {
        if (nextVisible) {
          onShow?.()
        } else {
          onHide?.()
        }
      } catch (_) {
        /* ignore */
      }
    },
    { threshold }
  )

  try {
    observer.observe(element)
  } catch (_) {
    return () => {}
  }

  return () => {
    if (disposed) {
      return
    }
    disposed = true
    try {
      observer.disconnect()
    } catch (_) {
      /* ignore */
    }
  }
}
