import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cesium from 'vite-plugin-cesium'

/**
 * 把 vite-plugin-cesium 注入 index.html 的 `/cesium/Widgets/widgets.css` 摘掉。
 *
 * 该 <link> 是 render-blocking 的：全站首屏（含欢迎页）都要等这份 ≈30.7 kB 的
 * Cesium 控件样式下载+解析完才能首绘，而它只有会实例化 Cesium 的地图/大屏页用得到。
 * 摘掉后由 `src/router/index.js` 的 ensureCesiumWidgetsCss() 在真正进入这些路由前
 * 注入同一 URL、同一份 CSS（head 末尾，层叠位置不变）→ 视觉零变化，首屏少一个
 * 阻塞请求。
 *
 * order:'post' + 放在 cesium() 之后，保证在插件注入之后再执行替换（dev 与 build 同路径）。
 */
function stripCesiumWidgetsCss() {
  return {
    name: 'dg-strip-cesium-widgets-css',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(
          /\s*<link\b[^>]*href=["']\/cesium\/Widgets\/widgets\.css["'][^>]*>/g,
          ''
        )
      },
    },
  }
}

export default defineConfig({
  // rebuildCesium:true 让 Cesium 进入 ES module chunk，只在 mapService 的
  // await import('cesium') 触发时才下载。默认(false)会在 index.html 同步注入
  // 5.97 MB 的 Cesium.js，未打开 3D 页的用户也要全量下载解析。
  plugins: [vue(), cesium({ rebuildCesium: true }), stripCesiumWidgetsCss()],
  server: {
    // 显式监听 IPv4 双栈：默认只绑 [::1] 会导致 127.0.0.1 无法访问，
    // 内置预览面板与部分抓包工具走 IPv4，会表现为“打不开”。
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // 忽略编辑器/工具链的原子写临时目录（如 .foo.vue.<pid>.tmpdir）。
    // 这类目录在 Windows 上可能被短暂独占，chokidar 监听会抛 EBUSY 并直接
    // 让 Vite dev server 退出；忽略后编辑代码不再需要重启 dev server。
    watch: {
      ignored: ['**/.*.tmpdir/**', '**/.*.tmp', '**/.dsh-*'],
    },
    // ── DEV PROXY ──
    // 把 /api 转发到后端，使浏览器侧请求与页面同源：
    //   · 预览面板走 http://127.0.0.1:5173
    //   · 后端 CorsConfig 白名单含 http://localhost:5173 与 http://127.0.0.1:5173
    //   · 开发脚本注入 VITE_API_BASE_URL=/api，浏览器侧不存在跨域
    //
    // ⚠ changeOrigin 只改写 Host，不改写 Origin。
    //   历史上后端白名单只含 localhost:5173，从 127.0.0.1:5173 访问时
    //   代理透传的 Origin 会被 CORS 拒绝（403），因此这里统一改写为 localhost:5173。
    //   现在两端白名单都已覆盖，改写仍保留以兼容只配单一来源的部署。
    proxy: {
      // ── HTTP API ──
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
        ws: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            // 改写为后端白名单内的源，避免 CORS 校验拒绝
            proxyReq.setHeader('Origin', 'http://localhost:5173')
            proxyReq.setHeader('Referer', 'http://localhost:5173/')
          })
        },
      },
      // ── WebSocket ──
      // 后端 WebSocketConfig 默认只允许 Origin=http://localhost:5173，
      // 而 dev 页面跑在 127.0.0.1:5173，不代理 /ws 时握手会 403；
      // 这里把 /ws 转发到后端并统一改写 Origin，保证实时链路可用。
      '/ws': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
        ws: true,
        configure: (proxy) => {
          const rewriteOrigin = (proxyReq) => {
            proxyReq.setHeader('Origin', 'http://localhost:5173')
          }
          proxy.on('proxyReq', rewriteOrigin)
          proxy.on('proxyReqWs', rewriteOrigin)
        },
      },
    },
  },
  build: {
    // rebuildCesium 模式下插件会注入 chunkSizeWarningLimit=5000（容忍 Cesium
    // 大 chunk），不再写一个会被覆盖的显式值。
    rollupOptions: {
      output: {
        manualChunks: {
          // 体积较大的第三方库拆出，便于浏览器并行下载与缓存命中
          // pinia 也归进 vendor chunk：入口 static import 它，本来就要在首屏加载，
          // 放进已 modulepreload 的 vue chunk 可让入口主包少 ≈8–10 kB，请求数不变。
          vue: ['vue', 'vue-router', 'pinia'],
          map: ['ol', 'ol/format/GeoJSON'],
          // 不再把 lucide-vue-next 整库强制打进单个 icons chunk：
          // 入口（AiAssistant / ErrorBoundary）实际只用十来个图标，其余图标属于
          // 各自懒加载页面。交给 Rollup 按使用方拆分后，首屏不再预取整包 83 kB
          // 图标 chunk，入口只内联自己用到的那几个模块。
        },
      },
    },
  },
})
