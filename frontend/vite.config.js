import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cesium from 'vite-plugin-cesium'

const FRONTEND_ROOT = path.dirname(fileURLToPath(import.meta.url))

function readTextFile(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** camelCase 组件名 → lucide 的 kebab-case 图标模块名（BarChart3 → bar-chart-3）。 */
function toKebabCase(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-zA-Z])(\d+)/g, '$1-$2')
    .toLowerCase()
}

/**
 * 解析 `src/views/WelcomePage.vue` 里 `import {...} from 'lucide-vue-next'` 的图标清单，
 * 并归一到 lucide 真实收进的模块名（含别名，如 BarChart3 → chart-column）。
 *
 * 为什么必须从 SFC 源码解析、而不是看 Rollup 的 importers：
 * Vue 侧统一从 `lucide-vue-next` 聚合入口 import，模块图里每个图标模块的直接 importer
 * 都是那个聚合 barrel（`lucide-vue-next.js`）而不是 WelcomePage.vue，用 importers 判归属
 * 会把所有图标都判成“非欢迎页”，图标又会被 Rollup 拆成一堆 <1 kB 小 chunk。
 * 这里只读源码文本、不引入运行时依赖；图标清单变更时无需改本文件。
 */
function collectWelcomeIconModules() {
  const iconsDir = path.join(FRONTEND_ROOT, 'node_modules/lucide-vue-next/dist/esm/icons')
  const aggregate = readTextFile(
    path.join(FRONTEND_ROOT, 'node_modules/lucide-vue-next/dist/esm/lucide-vue-next.js')
  )
  const view = readTextFile(path.join(FRONTEND_ROOT, 'src/views/WelcomePage.vue'))
  const match = view.match(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-vue-next['"]/)
  if (!match) {
    return new Set()
  }

  const modules = new Set()
  for (const raw of match[1].split(',')) {
    const name = raw
      .trim()
      .split(/\s+as\s+/)[0]
      .trim()
    if (!name || !/^[A-Za-z]/.test(name)) {
      continue
    }
    // 1) 常规：按 kebab 名找文件；找不到再走聚合入口里的别名映射
    let moduleName = toKebabCase(name)
    if (!readTextFile(path.join(iconsDir, `${moduleName}.js`))) {
      const alias = aggregate.match(
        new RegExp(`default as ${name}\\b[^}]*\\}\\s*from\\s*['"]\\./icons/([^'"]+)\\.js['"]`)
      )
      if (!alias) {
        continue
      }
      moduleName = alias[1]
    }
    // 2) 跟随「re-export 到另一个文件」的别名链（最多 4 跳）
    for (let hop = 0; hop < 4; hop++) {
      const source = readTextFile(path.join(iconsDir, `${moduleName}.js`))
      const reexport = source.match(/export\s*\{\s*default\s*\}\s*from\s*['"]\.\/([^'"]+)\.js['"]/)
      if (!reexport) {
        break
      }
      moduleName = reexport[1]
    }
    modules.add(moduleName)
  }
  return modules
}

const WELCOME_ICON_MODULES = collectWelcomeIconModules()

/**
 * 首屏分块规则（T-M）：
 *
 * 1) 全部 ol 模块统一进 map chunk。只按 `ol` 根分组会让 ol 子模块（如 ol/style）落到
 *    Rollup 默认共享 chunk，与 lucide 图标混桶 —— WelcomePage 引入图标时会连带静态
 *    引入 307 kB 的 map(ol) chunk，把 OL 拖进 `/` 首屏关键路径（首屏唯一长任务的主要来源）。
 * 2) WelcomePage 用到的 28 个 lucide 图标 + BrandMascot + useBodyScrollLock 收进
 *    一个 `welcome-shared` chunk：首屏图标请求从 28 个降到 1 个，字节基本不变。
 *    其余图标保持 Rollup 默认分组（只属于懒加载页面）。
 */
function manualChunks(id) {
  const norm = String(id).replace(/\\/g, '/')

  if (norm.includes('/node_modules/')) {
    // 第三方大库：稳定分组，利于长缓存
    if (/\/node_modules\/(vue|vue-router|pinia|@vue)\//.test(norm)) {
      return 'vue'
    }
    // 全部 ol 模块（含 ol/style 等子模块）都进 map chunk
    if (/\/node_modules\/ol\//.test(norm)) {
      return 'map'
    }
    // lucide 只按「欢迎页用到的图标」分组；聚合入口与 createLucideIcon/Icon
    // 等运行时模块保持默认处理，避免把整库带进 welcome-shared。
    if (/\/node_modules\/lucide-vue-next\/dist\/esm\/icons\//.test(norm)) {
      const iconModule = norm.slice(norm.lastIndexOf('/') + 1).replace(/\.js$/, '')
      return WELCOME_ICON_MODULES.has(iconModule) ? 'welcome-shared' : undefined
    }
    return undefined
  }

  // 本地模块：欢迎页首屏直接用到的共享组件/组合式函数，合并进同一个 chunk
  if (/(\/|\\)(BrandMascot\.vue|useBodyScrollLock\.js)$/.test(norm)) {
    return 'welcome-shared'
  }

  return undefined
}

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

/**
 * 首屏预取（T-P 收窄）：只注入 2 条 <link> —— 欢迎页 chunk（modulepreload）
 * 与欢迎页 CSS（preload as=style）。
 *
 * 之前把 welcome chunk 的**全部静态依赖**（28 个 lucide 图标 chunk 等）也一起预取，
 * index.html 从 0.57 kB 涨到 4.50 kB，而图标 chunk 在欢迎页 chunk 执行后会自然加载，
 * 显式预取并没有减少请求、反而让首屏多出 30 个 link。这里只提前「第一个必须下载的
 * chunk + 它的 CSS」，其余交给运行时的 chunk 依赖加载（欢迎页 chunk 的静态依赖已在
 * manualChunks 里合并为 welcome-shared，1 个请求）。
 */
function preloadFirstScreenChunks() {
  return {
    name: 'dg-preload-first-screen-chunks',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle || {}
        const welcome = Object.values(bundle).find(
          (item) =>
            item.type === 'chunk' &&
            String(item.facadeModuleId || '')
              .replace(/\\/g, '/')
              .endsWith('/src/views/WelcomePage.vue')
        )
        if (!welcome) {
          return html
        }

        const known = new Set()
        for (const match of html.matchAll(/href=["']([^"']+)["']/g)) {
          known.add(match[1].replace(/^\//, ''))
        }

        const tags = []
        if (!known.has(welcome.fileName)) {
          tags.push({
            tag: 'link',
            attrs: { rel: 'modulepreload', crossorigin: '', href: `/${welcome.fileName}` },
            injectTo: 'head-prepend',
          })
        }
        for (const css of welcome.viteMetadata?.importedCss || []) {
          if (known.has(css)) {
            continue
          }
          tags.push({
            tag: 'link',
            attrs: { rel: 'preload', as: 'style', crossorigin: '', href: `/${css}` },
            injectTo: 'head-prepend',
          })
        }
        return { html, tags }
      },
    },
  }
}

export default defineConfig({
  // rebuildCesium:true 让 Cesium 进入 ES module chunk，只在 mapService 的
  // await import('cesium') 触发时才下载。默认(false)会在 index.html 同步注入
  // 5.97 MB 的 Cesium.js，未打开 3D 页的用户也要全量下载解析。
  plugins: [
    vue(),
    cesium({ rebuildCesium: true }),
    stripCesiumWidgetsCss(),
    preloadFirstScreenChunks(),
  ],
  server: {
    // 默认绑定 0.0.0.0：本机 127.0.0.1 与局域网内其他设备（手机/平板/其他电脑）都可访问。
    // 如需仅限本机调试，可设置环境变量 VITE_DEV_HOST=127.0.0.1 覆盖。
    host: process.env.VITE_DEV_HOST || '0.0.0.0',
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
  // 生产构建预览：与 dev 同端口、同代理、同局域网监听，用于演示/验收场景的稳定流畅体验。
  preview: {
    host: process.env.VITE_DEV_HOST || '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
  build: {
    // 产物固定落 dist（2026-12：曾为绕过沙箱批量删除保护派生 dist-verify/dist-tmp，
    // 结果留下 16MB 垃圾并被误当成"可发布物"。沙箱场景改用 `npm run build:safe`，
    // 它先逐文件清理再关掉 emptyOutDir，绝不派生新目录。
    outDir: 'dist',
    emptyOutDir: true,
    // rebuildCesium 模式下插件会注入 chunkSizeWarningLimit=5000（容忍 Cesium
    // 大 chunk），不再写一个会被覆盖的显式值。
    rollupOptions: {
      output: {
        // 见文件顶部 manualChunks() 的说明：按「被谁 import」分组，
        // 修掉图标逐模块拆 chunk + ol 与图标混桶把 307 kB 带进首屏的问题。
        manualChunks,
      },
    },
  },
})
