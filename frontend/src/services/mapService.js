/**
 * 地图服务统一出口（兼容 barrel + 运行时守卫）
 * ─────────────────────────────────────────────────────────────
 * 真实实现仍在 `./_architecture/core/mapService.js`（本文件只做包装，
 * 不复制业务逻辑）。所有页面都应从本文件导入地图 API，这样才吃到
 * 下面这层「降载 / 生命周期守卫」：
 *
 *   ① pointermove 命中检测合并
 *      OL 的 `forEachFeatureAtPixel` 每调用一次都会对 hit-detect canvas
 *      做 getImageData（main.js 里那处 willReadFrequently 补丁就是它）。
 *      这里在 map 实例上做守卫：
 *        · 同一帧内最多执行 2 次真实命中检测（悬停 1 次 + 点击 1 次），
 *          1000Hz 鼠标的 pointermove 被压到 ≤120Hz；
 *        · 同帧同像素直接复用上一次结果，重复调用不读回像素；
 *        · 拖拽（pointerdown~pointerup）期间直接返回 undefined，不做命中；
 *        · 指针离开视口立即清缓存并取消待执行的帧回调；
 *        · 页面隐藏 / 容器被 display:none 或滚出视口时同样跳过。
 *
 *   ② 页面可见性 / 离屏
 *      visibilitychange + IntersectionObserver 感知「看不见」，
 *      暂停视图动画；恢复时 updateSize + render 一次性补齐。
 *
 *   ③ 销毁
 *      destroy() 统一解绑上面所有监听、取消 rAF、还原被包裹的方法、
 *      释放图层 source 与 map 实例，避免「切页后旧地图还在下载瓦片」。
 *
 * 另外包装 createCesiumViewer：页面隐藏时关闭 Cesium 默认渲染循环，
 * 恢复可见时开启并 requestRender，避免后台标签页持续吃 WebGL/GPU。
 */

import {
  createOpenLayersController as createCoreOpenLayersController,
  createCesiumViewer as createCoreCesiumViewer,
  destroyCesiumViewer as destroyCoreCesiumViewer,
} from './_architecture/core/mapService.js'

// 保留 core 的全部导出（setXxx / style 工具 / pickZoomForAccuracy 等）
export * from './_architecture/core/mapService.js'

/**
 * 每帧允许的真实命中检测次数。
 * 取 2 而不是 1：pointermove 与 click 可能在同帧发生，给点击留一次，
 * 否则「悬停那次」会把同帧的点击结果吃掉（曾出现点击选不中点位）。
 */
const HIT_TESTS_PER_FRAME = 2

/** 页面当前是否隐藏（document.hidden 兼容老实现）。 */
function isPageHiddenNow() {
  if (typeof document === 'undefined') {
    return false
  }
  return document.visibilityState === 'hidden' || document.hidden === true
}

/**
 * 给 OL controller 挂运行时守卫。返回同一个 controller（就地增强）。
 * @param {object} controller core createOpenLayersController 的返回值
 * @param {Element|string} container 地图容器（IntersectionObserver 用）
 */
function attachOpenLayersRuntimeGuards(controller, container) {
  const map = controller?.map
  if (!map || typeof map.getViewport !== 'function') {
    return controller
  }

  const view = map.getView()
  const viewport = map.getViewport()
  const state = {
    disposed: false,
    pageHidden: isPageHiddenNow(),
    offscreen: false,
    dragging: false,
    manualPaused: false,
    hitTests: 0,
    frameScheduled: false,
    frameId: null,
    lastPixel: null,
    lastResult: undefined,
  }

  const isSuspended = () =>
    state.disposed || state.pageHidden || state.offscreen || state.manualPaused

  /* ── ① 命中检测守卫 ─────────────────────────────────────── */

  const resetHitCache = () => {
    state.hitTests = 0
    state.lastPixel = null
    state.lastResult = undefined
  }

  const scheduleFrameReset = () => {
    if (
      state.frameScheduled ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return
    }
    state.frameScheduled = true
    state.frameId = window.requestAnimationFrame(() => {
      state.frameScheduled = false
      state.frameId = null
      resetHitCache()
    })
  }

  const originalForEachFeatureAtPixel = map.forEachFeatureAtPixel
  function guardedForEachFeatureAtPixel(pixel, callback, options) {
    if (state.disposed || isSuspended() || state.dragging) {
      return undefined
    }
    // 同帧同像素：复用结果，省掉一次 getImageData
    if (
      state.lastPixel &&
      pixel &&
      pixel[0] === state.lastPixel[0] &&
      pixel[1] === state.lastPixel[1]
    ) {
      return state.lastResult
    }
    if (state.hitTests >= HIT_TESTS_PER_FRAME) {
      // 本帧预算用完：返回最近一次结果（≤1 帧的滞后，肉眼不可见）
      return state.lastResult
    }
    state.hitTests += 1
    scheduleFrameReset()
    const result = originalForEachFeatureAtPixel.call(map, pixel, callback, options)
    state.lastPixel = pixel ? [pixel[0], pixel[1]] : null
    state.lastResult = result
    return result
  }
  // 只在实例上遮蔽，destroy 时 delete 还原原型方法
  map.forEachFeatureAtPixel = guardedForEachFeatureAtPixel

  /* ── 指针状态：拖拽跳过 + 离开即停 ───────────────────────── */

  const onPointerDown = (event) => {
    // 只认主键：右键菜单/中键拖动不算「悬停拖拽」
    if (event && (event.button ?? 0) !== 0) {
      return
    }
    state.dragging = true
  }
  const onPointerUp = () => {
    state.dragging = false
  }
  const onPointerCancel = () => {
    state.dragging = false
  }
  const onPointerLeave = () => {
    state.dragging = false
    resetHitCache()
    if (
      state.frameId != null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(state.frameId)
    }
    state.frameScheduled = false
    state.frameId = null
  }

  viewport.addEventListener('pointerdown', onPointerDown, { passive: true })
  viewport.addEventListener('pointerup', onPointerUp, { passive: true })
  viewport.addEventListener('pointercancel', onPointerCancel, { passive: true })
  viewport.addEventListener('pointerleave', onPointerLeave, { passive: true })
  // 拖到视口外松手时 viewport 收不到 pointerup，用 window 捕获兜底
  window.addEventListener('pointerup', onPointerUp, true)

  /* ── ② 可见性 / 离屏 ─────────────────────────────────────── */

  const suspendRender = () => {
    resetHitCache()
    try {
      view.cancelAnimations()
    } catch (_) {
      /* 视图销毁后调用会抛，忽略 */
    }
  }

  const resumeRender = () => {
    if (state.disposed || state.pageHidden || state.offscreen) {
      return
    }
    try {
      map.updateSize()
      map.render()
    } catch (_) {
      /* 容器已卸载时忽略 */
    }
  }

  const onVisibilityChange = () => {
    const nextHidden = isPageHiddenNow()
    if (nextHidden === state.pageHidden) {
      return
    }
    state.pageHidden = nextHidden
    if (nextHidden) {
      suspendRender()
    } else {
      resumeRender()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  let intersectionObserver = null
  if (
    typeof IntersectionObserver === 'function' &&
    container &&
    typeof container === 'object' &&
    container.nodeType === 1
  ) {
    try {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0]
          if (!entry || state.disposed) {
            return
          }
          // display:none / 被 v-show 隐藏 / 滚出视口 → isIntersecting 为 false
          const nextOffscreen = !entry.isIntersecting
          if (nextOffscreen === state.offscreen) {
            return
          }
          state.offscreen = nextOffscreen
          if (nextOffscreen) {
            suspendRender()
          } else {
            resumeRender()
          }
        },
        { threshold: 0 }
      )
      intersectionObserver.observe(container)
    } catch (_) {
      intersectionObserver = null
    }
  }

  /* ── ③ 对外暴露 pause / resume / isSuspended ─────────────── */

  controller.isSuspended = isSuspended
  controller.pause = () => {
    state.manualPaused = true
    suspendRender()
  }
  controller.resume = () => {
    if (!state.manualPaused) {
      return
    }
    state.manualPaused = false
    resumeRender()
  }

  /* ── ④ 销毁：解绑监听 + 清 rAF + 释放图层 ───────────────── */

  const baseDestroy = typeof controller.destroy === 'function' ? controller.destroy : () => {}
  controller.destroy = function guardedDestroy() {
    if (state.disposed) {
      return
    }
    state.disposed = true

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    try {
      intersectionObserver?.disconnect()
    } catch (_) {
      /* ignore */
    }
    intersectionObserver = null

    viewport.removeEventListener('pointerdown', onPointerDown)
    viewport.removeEventListener('pointerup', onPointerUp)
    viewport.removeEventListener('pointercancel', onPointerCancel)
    viewport.removeEventListener('pointerleave', onPointerLeave)
    window.removeEventListener('pointerup', onPointerUp, true)

    if (
      state.frameId != null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(state.frameId)
    }
    state.frameScheduled = false
    state.frameId = null
    resetHitCache()

    // 还原被包裹的命中检测方法（否则实例上留着闭包引用，地图无法 GC）
    try {
      if (map.forEachFeatureAtPixel === guardedForEachFeatureAtPixel) {
        delete map.forEachFeatureAtPixel
      }
    } catch (_) {
      /* ignore */
    }

    try {
      view.cancelAnimations()
    } catch (_) {
      /* ignore */
    }

    // 释放图层与图源：OL 的 setTarget(undefined) 只摘 DOM，不释放 tile 队列
    try {
      map.getLayers().forEach((layer) => {
        if (layer && typeof layer.setSource === 'function') {
          layer.setSource(null)
        }
      })
      map.getLayers().clear()
    } catch (_) {
      /* ignore */
    }

    try {
      baseDestroy()
    } catch (_) {
      /* ignore */
    }
    try {
      map.dispose()
    } catch (_) {
      /* ignore */
    }
  }

  return controller
}

/**
 * 创建 OL 地图控制器（core 实现 + 降载守卫）。
 * @param {Element|string} container 地图容器
 * @param {object} [options] 透传给 core：{ center, zoom, baseMap }
 */
export function createOpenLayersController(container, options) {
  const controller = createCoreOpenLayersController(container, options)
  return attachOpenLayersRuntimeGuards(controller, container)
}

/**
 * 创建 Cesium viewer（core 实现 + 可见性渲染循环守卫）。
 * 页面隐藏时关闭 viewer 的默认渲染循环；恢复可见时重新开启并请求一帧。
 * @returns {Promise<{Cesium: object, viewer: object}>}
 */
export async function createCesiumViewer(container, options) {
  const bundle = await createCoreCesiumViewer(container, options)
  const viewer = bundle?.viewer
  if (!viewer || typeof document === 'undefined') {
    return bundle
  }

  const applyRenderLoop = () => {
    if (!viewer || (typeof viewer.isDestroyed === 'function' && viewer.isDestroyed())) {
      return
    }
    const hidden = isPageHiddenNow()
    try {
      // requestRenderMode 下由 scene.requestRender 驱动；隐藏时直接停循环，
      // 避免后台标签页仍以 targetFrameRate 空转 GPU。
      viewer.useDefaultRenderLoop = !hidden
    } catch (_) {
      /* ignore */
    }
    if (!hidden) {
      try {
        viewer.resize?.()
        viewer.scene?.requestRender?.()
      } catch (_) {
        /* ignore */
      }
    }
  }

  const onVisibilityChange = () => applyRenderLoop()
  document.addEventListener('visibilitychange', onVisibilityChange)
  applyRenderLoop()

  // 挂一个销毁钩子，供 destroyCesiumViewer 解绑（不污染 core 的字段语义）
  bundle.__visibilityCleanup = () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
  return bundle
}

/**
 * 销毁 Cesium viewer（先解绑可见性监听，再走 core 销毁）。
 * @param {{Cesium?: object, viewer?: object, __visibilityCleanup?: Function}} bundle
 */
export function destroyCesiumViewer(bundle) {
  try {
    bundle?.__visibilityCleanup?.()
  } catch (_) {
    /* ignore */
  }
  if (bundle && bundle.__visibilityCleanup) {
    try {
      delete bundle.__visibilityCleanup
    } catch (_) {
      bundle.__visibilityCleanup = null
    }
  }
  destroyCoreCesiumViewer(bundle)
}
