/**
 * 可见性感知的轮询定时器。
 *
 * 页面隐藏（切到别的标签页/最小化）时停止定时器，恢复可见时重建并补一次刷新；
 * 同一实例默认 single-flight，上一次回调还没结束时跳过下一次 tick，避免慢接口
 * 把请求堆叠成瀑布。
 *
 * 适用于「数据会自动变、但用户看不见时没必要请求」的轮询；不适用于动画、
 * 倒计时、音频调度等必须持续走时的定时器。
 */

/**
 * 当前页面是否隐藏。
 * @returns {boolean}
 */
export function isPageHidden() {
  if (typeof document === 'undefined') {
    return false
  }
  return document.visibilityState === 'hidden' || document.hidden === true
}

/**
 * 创建可见性感知的轮询定时器。
 *
 * @param {() => void | Promise<void>} callback 每次 tick 执行的函数
 * @param {number} delayMs 轮询间隔（毫秒）
 * @param {object} [options]
 * @param {boolean} [options.runImmediately=false] 创建后是否立即执行一次
 * @param {boolean} [options.refreshOnVisible=true] 恢复可见时是否立即补一次
 * @param {number} [options.minHiddenMsBeforeRefresh=0] 隐藏时长达到该值才补刷；
 *   用于徽标这类「短暂切标签不必立刻重拉，离开久了才需要」的数据
 * @param {boolean} [options.singleFlight=true] 上一次未结束时是否跳过下一次 tick
 * @returns {{ stop: () => void, trigger: () => Promise<void> }}
 */
export function createVisibilityAwareInterval(callback, delayMs, options = {}) {
  if (typeof callback !== 'function') {
    throw new TypeError('createVisibilityAwareInterval: callback 必须是函数')
  }

  const interval = Math.max(0, Number(delayMs) || 0)
  const {
    runImmediately = false,
    refreshOnVisible = true,
    minHiddenMsBeforeRefresh = 0,
    singleFlight = true,
  } = options

  let timer = null
  let stopped = false
  let running = false
  let listening = false
  let hiddenAt = isPageHidden() ? Date.now() : null

  const clear = () => {
    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
  }

  const invoke = async () => {
    if (stopped || isPageHidden()) {
      return
    }
    if (singleFlight && running) {
      return
    }
    running = true
    try {
      await callback()
    } catch {
      // 轮询回调内部应自行处理业务错误；这里兜底，避免一次失败让定时器停摆。
    } finally {
      running = false
    }
  }

  const startTimer = () => {
    if (stopped || isPageHidden()) {
      return
    }
    clear()
    timer = window.setInterval(() => {
      void invoke()
    }, interval)
  }

  const handleVisibilityChange = () => {
    if (isPageHidden()) {
      hiddenAt = Date.now()
      clear()
      return
    }
    const hiddenFor = hiddenAt === null ? 0 : Date.now() - hiddenAt
    hiddenAt = null
    startTimer()
    if (refreshOnVisible && hiddenFor >= Math.max(0, minHiddenMsBeforeRefresh)) {
      void invoke()
    }
  }

  const bindVisibility = () => {
    if (listening || typeof document === 'undefined') {
      return
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    listening = true
  }

  const unbindVisibility = () => {
    if (!listening || typeof document === 'undefined') {
      return
    }
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    listening = false
  }

  bindVisibility()
  if (runImmediately) {
    void invoke()
  }
  startTimer()

  return {
    stop() {
      stopped = true
      clear()
      unbindVisibility()
    },
    trigger: () => invoke(),
  }
}
