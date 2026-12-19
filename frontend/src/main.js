import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router, { prefetchFirstScreenChunks } from './router'
import { initBackendMode } from './services/dashboardApi'
import './styles.css'
import '../design-system/disasterguard/tokens.css'
// 控制台主题 v2（2026-12 重写）：深绿 + 红 + 黄，旧的 7 层视觉叠加全部退出。
// dg-theme 只定义色板并重映射旧别名；dg-console 是骨架 + B 端组件库（.b-*）+ 旧类兼容桥。
import './styles/dg-theme.css'
import './styles/dg-console.css'
// 控制台主题 v3（深石墨 · 松石绿，设计稿 1:1）：作用域 .dgv3，仅作用于 MainLayout 外壳与 v3 页面。
import './styles/dg-v3.css'
// 控制台主题 v7（设计稿 mockups/v7）：作用域 .v7page，承载 14 个主页面（概览/监测/专项/预警/应急/核验/设备/数据/用户/审计/AI/设置/工作台/事件）。
import './styles/dg-v7.css'
import './styles/role-console.css'
// v8 扁平工作面（对齐 mockups/v7-all）：深浅色板 + 外壳/页面压平，必须最后加载。
import './styles/dg-v8-flat.css'
import { reportError } from './utils/errorReporter.js'

/**
 * 抑制浏览器控制台告警：
 *   Canvas2D: Multiple readback operations using getImageData are faster
 *   with the willReadFrequently attribute set to true.
 *
 * 触发源：OpenLayers 的 ol_layer_Vector.js 内部 benchmarkCanvasReads +
 * forEachFeatureAtPixel 命中检测，每次 pointermove 都会对 OL 内部的
 * hit-detect canvas 调 getImageData。OL 创建 canvas 时为了绘制性能默认传
 * willReadFrequently: false，但同一 context 后续被用于命中检测（读回像素），
 * 浏览器按规范要求给出性能提示（不影响功能）。
 *
 * 修复策略：给 HTMLCanvasElement.prototype.getContext 打补丁，无条件
 * 给 2d 上下文开启 willReadFrequently: true。本项目所有 canvas 都是 OL
 * 管理（hit-detect / 渲染层），主要使用场景就是读回，统一开启：
 *   - 消除浏览器告警
 *   - 让 OL 的 benchmark 路径走快速通道
 * 副作用：纯渲染用途的 canvas 会多占一点内存（浏览器为 readback 做了
 * 软件缓存），但本项目不存在这种纯绘制 canvas，权衡之下利大于弊。
 */
{
  const proto = HTMLCanvasElement.prototype
  const originalGetContext = proto.getContext
  if (!proto.__willReadFrequentlyPatched) {
    proto.getContext = function patchedGetContext(type, options) {
      if (type === '2d') {
        options = { ...(options || {}), willReadFrequently: true }
      }
      return originalGetContext.call(this, type, options)
    }
    proto.__willReadFrequentlyPatched = true
  }
}

async function bootstrap() {
  await initBackendMode()
  const pinia = createPinia()
  const app = createApp(App)

  /**
   * 全局错误处理器（UX_Audit_Report P0-1）
   *
   * 捕获所有组件渲染、生命周期、事件处理器中的未捕获错误。
   * 与 ErrorBoundary 组件配合，防止整个应用白屏。
   */
  app.config.errorHandler = (err, instance, info) => {
    console.error('[全局错误]', {
      message: err?.message,
      stack: err?.stack,
      component: instance?.$options?.name || instance?.$options?.__name,
      lifecycle: info,
    })

    // ErrorBoundary 组件会通过 onErrorCaptured 拦截并展示 UI
    // 这里只记录日志，不额外弹窗，避免重复提示
    // 上报后端结构化日志（自带 5 分钟去重，不会刷屏）
    reportError(err, `vue:${info || 'unknown'}`, {
      component: instance?.$options?.name || instance?.$options?.__name,
      requestId: err?.requestId,
    })
  }

  /**
   * 未捕获的 Promise rejection 处理
   *
   * 捕获异步代码中未 catch 的 Promise 错误（如 async/await 忘记 try-catch）
   */
  window.addEventListener('unhandledrejection', (event) => {
    console.error('[未处理的 Promise 错误]', {
      reason: event.reason,
      promise: event.promise,
    })

    reportError(event.reason, 'unhandledrejection')

    // 阻止浏览器默认行为（控制台红色报错）
    event.preventDefault()
  })

  // 脚本本身加载/执行失败（window.onerror 覆盖不到 Vue 组件内部错误，
  // 但能兜住入口脚本、动态 import 失败这类"整页不可用"的问题）
  window.addEventListener('error', (event) => {
    // 资源加载失败（img/script src）也会触发 error，但 message 为空且 target 不是 window，
    // 这类错误已由各自组件处理，这里只关心真正的脚本异常
    if (event.target && event.target !== window) {
      return
    }
    if (!event.message) {
      return
    }
    reportError(event.error ?? event.message, 'window:error', {
      component: event.filename ? `${event.filename}:${event.lineno}` : '',
    })
  })

  // 顺序敏感（P8 白屏修复）：
  //   1. app.use(pinia) 必须先执行 —— prefetchFirstScreenChunks() 内部读 auth store
  //      （getAuthToken → useAuthStore），没有 active pinia 会抛错并中断 bootstrap；
  //   2. 预取放在 mount 之前、router 安装之前/紧邻，让 welcome/layout chunk 的请求
  //      与首次导航同时起飞（fire-and-forget，不 await、不阻塞首绘）。
  app.use(pinia)
  prefetchFirstScreenChunks()
  app.use(router).mount('#app')
}

bootstrap()
