import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cesium from 'vite-plugin-cesium'

export default defineConfig({
  // rebuildCesium:true 让 Cesium 进入 ES module chunk，只在 mapService 的
  // await import('cesium') 触发时才下载。默认(false)会在 index.html 同步注入
  // 5.97 MB 的 Cesium.js，未打开 3D 页的用户也要全量下载解析。
  plugins: [vue(), cesium({ rebuildCesium: true })],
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
          vue: ['vue', 'vue-router'],
          map: ['ol', 'ol/format/GeoJSON'],
          icons: ['lucide-vue-next'],
        },
      },
    },
  },
})
