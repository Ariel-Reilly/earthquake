// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const srcRoot = path.resolve(__dirname, '../src')
const read = (rel) => fs.readFileSync(path.join(srcRoot, rel), 'utf8')

describe('v8 扁平化视觉系统与深浅模式契约', () => {
  it('main.js 首屏只保留基础样式，控制台主题由 dashboard-theme.css 按路由加载且 dg-v8-flat.css 最后', () => {
    const source = read('main.js')
    const imports = [...source.matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map((m) => m[1])
    expect(imports).toContain('./styles.css')
    expect(imports).toContain('../design-system/disasterguard/tokens.css')
    expect(imports).not.toContain('./styles/dg-v8-flat.css')

    const theme = read('styles/dashboard-theme.css')
    const themeImports = [...theme.matchAll(/@import\s+['"]([^'"]+\.css)['"]/g)].map((m) => m[1])
    expect(themeImports).toContain('./dg-v8-flat.css')
    expect(themeImports[themeImports.length - 1]).toBe('./dg-v8-flat.css')

    const layout = read('layouts/MainLayout.vue')
    expect(layout).toContain("import '../styles/dashboard-theme.css'")
  })

  it('dg-v8-flat.css 定义深浅两套 v8 令牌并统一外壳尺寸', () => {
    const css = read('styles/dg-v8-flat.css')
    for (const token of ['--v8-bg', '--v8-side', '--v8-work', '--v8-raised', '--v8-line', '--v8-ink', '--v8-ink2', '--v8-accent', '--v8-accent-deep']) {
      expect(css, '缺少深色令牌 ' + token).toContain(token)
    }
    // 浅色主题选择器同时支持 data-theme 与 class 钩子
    expect(css).toMatch(/:root\[data-theme=['"]light['"]\][\s\S]*?:root\.theme-light|:root\.theme-light[\s\S]*?:root\[data-theme=['"]light['"]\]/)
    // 外壳：208 侧栏 + 48 顶栏
    expect(css).toMatch(/\.dgv3\s+\.side\s*\{[^}]*width\s*:\s*208px/s)
    expect(css).toMatch(/\.dgv3\s+\.top\s*\{[^}]*height\s*:\s*48px/s)
  })

  it('v7 页面与旧页面被压平：panel 无边框/阴影/圆角', () => {
    const css = read('styles/dg-v8-flat.css')
    const panelRule = css.match(/\.v7page\s+\.panel\s*\{[^}]*\}/s)
    expect(panelRule, '缺少 .v7page .panel 压平规则').toBeTruthy()
    expect(panelRule[0]).toMatch(/border\s*:\s*(none|0)/)
    expect(panelRule[0]).toMatch(/box-shadow\s*:\s*none/)
    expect(panelRule[0]).toMatch(/border-radius\s*:\s*0/)
    // 旧业务页卡片类统一压平
    expect(css).toMatch(/\[class\*=["']-card["']\]|\[class\*=-card\]/)
    // 角色控制台组件覆盖暗底渐变
    expect(css).toMatch(/\.role-console\s+\.rp-panel/)
    expect(css).toMatch(/\.role-console\s+\.rp-btn/)
  })

  it('useTheme 默认深色，切换后同时写入 data-theme / class / localStorage，并可往返切换', async () => {
    window.localStorage.clear()
    const mod = await import('../src/composables/useTheme.js')
    const { useTheme } = mod
    const { theme, setTheme, toggle } = useTheme()
    // 默认深色（平台以深色为基准）
    expect(theme.value).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.classList.contains('theme-dark')).toBe(true)

    toggle()
    expect(theme.value).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(document.documentElement.classList.contains('theme-light')).toBe(true)
    expect(window.localStorage.getItem('disasterguard_theme')).toBe('light')

    toggle()
    expect(theme.value).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(window.localStorage.getItem('disasterguard_theme')).toBe('dark')

    setTheme('system')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(document.documentElement.classList.contains('theme-dark')).toBe(false)
    expect(document.documentElement.classList.contains('theme-light')).toBe(false)

    // 复原，避免影响其他用例
    setTheme('dark')
  })

  it('顶栏提供主题切换按钮，App 启动时初始化主题', () => {
    const toolbar = read('components/layout/TopToolbar.vue')
    expect(toolbar).toContain('data-testid="theme-toggle"')
    expect(toolbar).toMatch(/useTheme/)
    expect(toolbar).toMatch(/toggleTheme\(\)/)
    expect(toolbar).toMatch(/isDark/)
    const app = read('App.vue')
    expect(app).toMatch(/useTheme\(\)/)
  })

  afterEach(() => {
    // 保持文档根节点干净
    document.documentElement.classList.remove('theme-light')
  })
})

describe('数据管理页浅色适配不残留内联暗底', () => {
  it('DataManagePage.vue 使用主题变量代替硬编码深色背景', () => {
    const source = read('views/data/DataManagePage.vue')
    expect(source).toContain('var(--raised)')
    expect(source).not.toMatch(/background\s*:\s*#13171A/i)
    expect(source).not.toMatch(/background\s*:\s*#0f1316/i)
  })
})