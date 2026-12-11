/**
 * card-scan.mjs —— Phase 1 全站卡面普查共享扫描库（只读，不写文件）
 *
 * 供 check-card-budget.mjs / check-card-variety.mjs / reports/card-variety.md 共用，
 * 保证"同一份统计数据、只有退出码不同"的口径唯一。
 *
 * 口径（与 AMBIENT-GLASS v5.2 §8 / §12.1 对齐）：
 *   · 页面 = src/views/**\/*.vue（含大写 Page 与子目录页面），一个文件算一页；
 *   · 卡实例 = 模板中 class 命中 CARD_CLASSES 的元素（嵌套卡各算各的，不做合并）；
 *   · M2 实例数 = 卡实例数（当前全站尚未迁移，白色卡按 M2 计；迁移后由 `is-bare/is-group/is-cell` 修正）；
 *   · 弹窗排除页面预算口径（Phase 5 收口恢复）：预算约束的对象是「同一时刻可见的页面材质块」，
 *     modal/dialog/drawer 由交互触发、默认不渲染或不可见，不计入页面 M2 预算；弹窗打开时单独评估其材质。
 *     DevicesPage 的第 4 块即 `modal-card data-tier="m2"`，曾因 Phase 3 挂标记被重新计入，故显式排除；
 *   · 槽位 = Hero / List / 指标带 / Toolbar 四类启发式占位；
 *   · 结构指纹 = 标签 + 归一化卡片类（页面前缀、材质词折叠为 card）+ 一级子元素标签/类签名；
 *   · 重复度 = 该页卡片中与全站其它页共享同一 fingerprint 的实例数（原始计数）；
 *   · 入口引用次数 = 其他页面 router.push / <router-link> / redirect / 菜单数据对该页路径的引用数（排除自引用）。
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

export const MODE = ((process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'report') === 'gate'
  ? 'gate'
  : 'report')

export const ROOT = (process.argv.find((a) => a.startsWith('--root='))?.split('=')[1] ?? process.cwd())

export const CARD_CLASSES = new Set([
  'panel',
  'stat-card',
  'kpi-card',
  'metric-card',
  'g-card',
  'g-tile',
  'fip-card',
  'fip-kpi',
  'fip-kpi-card',
  'system-panel',
  'chart-card',
  'ref-panel',
  'ref-rail',
  'compare-card',
  'compare-kpi-card',
  'compare-chart-card',
  'detail-panel',
  'queue-panel',
  'report-card',
  'dap-card',
  'card',
  'card-panel',
])

const MATERIAL_WORDS = new Set([
  'panel',
  'stat-card',
  'kpi-card',
  'metric-card',
  'g-card',
  'g-tile',
  'fip-card',
  'fip-kpi',
  'fip-kpi-card',
  'system-panel',
  'chart-card',
  'ref-panel',
  'ref-rail',
  'compare-card',
  'compare-kpi-card',
  'compare-chart-card',
  'detail-panel',
  'queue-panel',
  'report-card',
  'dap-card',
  'card',
  'card-panel',
])

const TAG_RE = /<([a-zA-Z][\w-]*)\b([^>]*)>/g
const CLASS_ATTR_RE = /\bclass\s*=\s*"([^"]*)"/i
/** Phase 3 口径澄清 1：材质元素显式标记。审计「标记优先 + computed 双验证」，不再靠类名启发式。 */
const TIER_ATTR_RE = /\bdata-tier\s*=\s*["']([^"']+)["']/i
const VALID_TIERS = new Set(['m2', 'm1', 'm4', 'm5'])
const BARE_CLASSES = new Set(['is-bare', 'is-group', 'is-cell'])
/** 弹窗类容器：交互触发、默认不可见，不计入页面同一时刻的 M2 预算（见文件头口径说明）。 */
const OVERLAY_CLASS_RE = /(?:^|\s)(?:modal-card|modal-mask|dialog|el-dialog|el-drawer|drawer)(?:$|\s)/i

function tierOf(attrs) {
  const m = TIER_ATTR_RE.exec(attrs)
  if (!m) return null
  const tier = m[1].trim().toLowerCase()
  return VALID_TIERS.has(tier) ? tier : null
}

export function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(full, exts, out)
    } else if (exts.some((x) => e.name.endsWith(x))) out.push(full)
  }
  return out
}

export function readTemplate(text) {
  const m = /<template[^>]*>([\s\S]*)<\/template>/i.exec(text)
  return (m ? m[1] : '').replace(/<!--[\s\S]*?-->/g, (x) => x.replace(/[^\n]/g, '\n'))
}

function classesOf(attrs) {
  const m = CLASS_ATTR_RE.exec(attrs)
  if (!m) return []
  return m[1]
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !s.includes('{') && !s.includes('}') && !s.includes(':'))
}

/** 归一化卡片类：先剥掉页面前缀，再折叠材质词为 card，保证跨页可比较 */
export function normalizeClass(token) {
  let base = token
  const m = /^[a-z]+-([a-z0-9].*)$/.exec(token)
  if (m) base = m[1]
  if (MATERIAL_WORDS.has(base)) return 'card'
  if (/^(?:map|chart|list|queue|detail|stat|kpi|metric|fip|dap|compare|overview|system|people|task|weather|hazard|warning|layer|report|load|panel)-/.test(base)) return base
  return base
}

/**
 * 元素所在祖先链（静态扫描，供 is-cell 归属校验用）。
 * 只解析标签配对，不执行 Vue 条件；因此这里的结论是「模板归属」而非运行时可见性。
 */
const ANY_TAG_RE = /<\/?([a-zA-Z][\w-]*)\b([^>]*)>/g
function ancestryAt(template, index) {
  const stack = []
  ANY_TAG_RE.lastIndex = 0
  let m
  while ((m = ANY_TAG_RE.exec(template)) && m.index < index) {
    if (m[0].startsWith('</')) {
      const tag = m[1].toLowerCase()
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].tag === tag) {
          stack.length = i
          break
        }
      }
      continue
    }
    if (m[0].endsWith('/>')) continue
    stack.push({ tag: m[1].toLowerCase(), classes: classesOf(m[2]), tier: tierOf(m[2]) })
  }
  return stack
}

/** 找到卡片元素的匹配闭合位置（简单同名标签计数，不处理自闭合细节） */
function matchClose(text, start, tag) {
  const re = new RegExp(`<${tag}\\b|</${tag}>`, 'gi')
  re.lastIndex = start
  let depth = 0
  let m
  while ((m = re.exec(text))) {
    if (m[0].startsWith(`</`)) {
      depth -= 1
      if (depth === 0) return re.lastIndex
    } else if (!m[0].endsWith('/>')) {
      depth += 1
    }
  }
  return Math.min(text.length, start + 400)
}

function fingerprintOf(text, start, tag, classes) {
  const end = matchClose(text, start, tag)
  const inner = text.slice(start, end)
  const children = []
  let depth = 0
  let isRoot = true
  let m
  const re = new RegExp(`<([a-zA-Z][\\w-]*)\\b([^>]*)>|</([a-zA-Z][\\w-]*)>`, 'g')
  while ((m = re.exec(inner))) {
    if (m[3]) {
      depth -= 1
      continue
    }
    const childTag = m[1]
    const isSelf = m[2].endsWith('/')
    if (!isRoot && depth === 1) {
      const cc = classesOf(m[2])
      children.push(childTag + '.' + (cc[0] ? normalizeClass(cc[0]) : '_'))
    }
    isRoot = false
    if (!isSelf) depth += 1
  }
  const sig = classes
    .map(normalizeClass)
    .filter((c) => c !== 'card')
    .sort()
    .join(',')
  return `${tag}|${sig}|${children.sort().join(',')}`
}

const PAGE_TYPE_RULES = [
  ['地图型', /(?:ref="mapContainer"|map-real|class="[^"]*\bmap-|ol-map|leaflet|cesium|openlayers)/i],
  ['图表型', /(<svg[^>]*class="[^"]*(?:chart|radar|trend|spark)|class="[^"]*(?:chart|radar))|compare-charts|echarts/i],
  ['列表型', /(?:queue-list|hazard-list|warning-list|record-list|list-body|v-for="[^"]*"\s*:key[\s\S]{0,80}<(?:tr|li)|class="[^"]*(?:list|queue|rows))/i],
  ['详情型', /(?:detail-panel|profile|detail-main|entity|status-ring|gauge|progress-ring)/i],
]

const HERO_CLASS_RE = /(?:map|chart|radar|hero|timeline|trend|gallery|canvas|compare-chart)/i
const DATA_CLASS_RE = /(?:stat-card|kpi|metric|data-card|fip-kpi)/i
const LIST_CLASS_RE = /(?:list|queue|table|rows|records)/i
const NOTE_CLASS_RE = /(?:note|alert|tip|hint|banner|source|empty|feedback)/i
const TOOLBAR_CLASS_RE = /(?:toolbar|filter|control|tabs|search|bar)/i

export function classType(classes) {
  const joined = classes.join(' ')
  if (HERO_CLASS_RE.test(joined) && !DATA_CLASS_RE.test(joined)) return 'hero'
  if (DATA_CLASS_RE.test(joined)) return 'data'
  if (LIST_CLASS_RE.test(joined)) return 'list'
  if (NOTE_CLASS_RE.test(joined)) return 'note'
  if (TOOLBAR_CLASS_RE.test(joined)) return 'toolbar'
  return 'unknown'
}

/** 解析页面：卡片、类型、槽位、Hero 载体 */
export function scanPage(file) {
  const text = readFileSync(file, 'utf8')
  const template = readTemplate(text)
  const cards = []
  const materialElements = []
  const overlayElements = []
  const cellOrphans = []
  let m
  TAG_RE.lastIndex = 0
  while ((m = TAG_RE.exec(template))) {
    const tag = m[1].toLowerCase()
    const attrs = m[2]
    if (attrs.endsWith('/')) continue
    const classes = classesOf(attrs)
    const tier = tierOf(attrs)
    const legacy = classes.some((c) => CARD_CLASSES.has(c))
    const isCell = classes.includes('is-cell')
    // is-cell 单独出现也要进入扫描，否则「裸 is-cell」会被早期 continue 漏掉，gate 形同虚设。
    if (!legacy && !tier && !isCell) continue
    const excluded = classes.some((c) => BARE_CLASSES.has(c))
    // 结构指纹/variety 仍沿用旧卡实例口径，避免更改报告的历史可比性；
    // 预算口径只看 materialElements（标记优先，未标记则旧类名兜底并单列）。
    if (legacy) {
      const type = classType(classes)
      cards.push({
        tag,
        classes,
        type,
        index: m.index,
        fingerprint: fingerprintOf(template, m.index, tag, classes),
      })
    }
    // 弹窗排除：保留在 cards（结构指纹口径不变），但不进入 materialElements/M2 预算。
    // 这样 data-tier="m2" 的 modal-card 不会被重新计成第 4 个页面材质块。
    if (OVERLAY_CLASS_RE.test(classes.join(' '))) {
      overlayElements.push({ tag, classes, index: m.index, tier: tier ?? 'legacy' })
      continue
    }
    // is-cell 归属校验（§9.2）：带内格必须落在 .panel 或 data-tier="m2" 容器内，
    // 否则就是新的裸块。归属看模板祖先链，不是运行时 computed 实测。
    if (isCell) {
      const ancestors = ancestryAt(template, m.index)
      if (!ancestors.some((a) => a.classes.includes('panel') || a.tier === 'm2')) {
        cellOrphans.push({
          tag,
          classes,
          line: template.slice(0, m.index).split('\n').length,
        })
      }
    }
    // §12.3 静态 markerMismatch：data-tier="m2"（设计意图=要材质）却同时带
    // is-group/is-bare/is-cell（样式=去材质）属自相矛盾，gate 必须为 0。
    const markerMismatch = tier === 'm2' && excluded
    const line = markerMismatch ? template.slice(0, m.index).split('\n').length : null
    materialElements.push({
      tag,
      classes,
      index: m.index,
      line,
      tier: tier ?? 'legacy',
      marked: Boolean(tier),
      excluded,
      // m1/m4/m5 也承载材质，但预算只约束 M2；这里记录以便运行时双验证。
      material: !excluded,
      markerMismatch,
    })
  }

  let pageType = null
  for (const [t, re] of PAGE_TYPE_RULES) {
    if (re.test(template)) {
      pageType = t
      break
    }
  }
  let heroCard = cards.find((c) => c.type === 'hero') ?? (pageType ? cards[0] : null)
  // 修复（Phase 2）：类型已匹配但页面没有“卡容器”（纯面板/纯地图/纯列表页）时，
  // 旧脚本会误报“缺 Hero”。类型命中即视为已有 Hero 载体，用虚拟 Hero 占槽 1。
  let heroVirtual = false
  if (!heroCard && pageType) {
    heroCard = { tag: 'virtual', classes: [], type: 'hero', fingerprint: '__hero_virtual__' }
    heroVirtual = true
  }
  const heroType = heroCard ? (heroCard.type === 'hero' ? pageType ?? '图表型' : '宽幅列表卡（列表型）') : null

  const hasList = cards.some((c) => c.type === 'list')
  const hasBand = /(?:stats-grid|stat-strip|kpi-band|stats-row|metric-row)/.test(template) || cards.filter((c) => c.type === 'data').length >= 2
  const hasToolbar = /(?:filter-bar|toolbar|control-bar|search-row|fip-tabs|tabs)\b/.test(template)
  const usedSlotCount = [Boolean(heroCard), hasList, hasBand].filter(Boolean).length

  return {
    file,
    rel: path.relative(ROOT, file).split(path.sep).join('/'),
    pageType,
    heroCard,
    heroVirtual,
    heroType,
    cards,
    materialElements,
    /** 预算口径：data-tier=m2 标记 + 未标记的旧类名候选（旧类名兜底，单列债务） */
    m2: materialElements.filter((e) => e.material && (e.tier === 'm2' || e.tier === 'legacy')).length,
    tierCounts: {
      m2: materialElements.filter((e) => e.material && e.tier === 'm2').length,
      m1: materialElements.filter((e) => e.material && e.tier === 'm1').length,
      m4: materialElements.filter((e) => e.material && e.tier === 'm4').length,
      m5: materialElements.filter((e) => e.material && e.tier === 'm5').length,
      unmarked: materialElements.filter((e) => e.material && !e.marked).length,
    },
    markedCount: materialElements.filter((e) => e.marked).length,
    /** §12.3 静态自证式审计防护：标记要材质却显式去材质，gate 必须为 0 */
    markerMismatches: materialElements.filter((e) => e.markerMismatch),
    /** 弹窗排除审计：被排除出页面预算的 overlay 元素（结构指纹口径仍保留） */
    overlayElements,
    /** §9.2 is-cell 归属违规：没有 .panel / data-tier="m2" 祖先，gate 必须为 0 */
    cellOrphans,
    types: {
      hero: cards.filter((c) => c.type === 'hero').length,
      data: cards.filter((c) => c.type === 'data').length,
      list: cards.filter((c) => c.type === 'list').length,
      note: cards.filter((c) => c.type === 'note').length,
      toolbar: cards.filter((c) => c.type === 'toolbar').length,
      unknown: cards.filter((c) => c.type === 'unknown').length,
    },
    slots: {
      hero: Boolean(heroCard),
      list: hasList,
      band: hasBand,
      toolbar: hasToolbar,
    },
    usedSlotCount,
    /** 第四类内容占 M2 槽：卡实例超过 3 个 M2 槽位容量即报警 */
    fourthCategory: cards.length > 3,
  }
}

export function scanAllPages(root = ROOT) {
  const dirs = [path.join(root, 'src/views')]
  const files = dirs.flatMap((d) => walk(d, ['.vue']))
  return files.map(scanPage).filter(Boolean)
}

/** 解析 router：routePath -> 页面文件；redirect 目标；菜单引用（支持嵌套 children 与内联 route 对象） */
export function scanRouter(root = ROOT) {
  const file = path.join(root, 'src/router/index.js')
  const routeToFile = new Map()
  const redirects = []
  if (!existsSync(file)) return { routeToFile, redirects, routerFile: file }
  const src = readFileSync(file, 'utf8')
  const imports = new Map()
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*\(\)\s*=>\s*import\([^)]*?'([^']+\.vue)'\)/g)) {
    imports.set(m[1], path.resolve(path.dirname(file), m[2]))
  }
  const pathsAtDepth = []
  const lastAtDepth = []
  let depth = 0
  const resolvePath = (p) => {
    if (p.startsWith('/')) return p
    let parent = null
    for (let d = depth - 1; d >= 0; d--) {
      if (pathsAtDepth[d]) {
        parent = pathsAtDepth[d]
        break
      }
    }
    if (!parent) return '/' + p.replace(/^\//, '')
    return (parent.replace(/\/$/, '') + '/' + p.replace(/^\//, '')).replace(/\/+/g, '/')
  }
  const re =
    /([{}[\]])\s*|path\s*:\s*'([^']+)'|component\s*:\s*(\w+)|redirect\s*:\s*\{\s*path\s*:\s*'([^']+)'|redirect\s*:\s*'([^']+)'/g
  let m
  let lastPath = null
  while ((m = re.exec(src))) {
    if (m[1]) {
      if (m[1] === '{' || m[1] === '[') {
        depth += 1
      } else {
        pathsAtDepth[depth] = undefined
        lastAtDepth[depth] = undefined
        depth = Math.max(0, depth - 1)
      }
      continue
    }
    if (m[2] !== undefined) {
      const full = resolvePath(m[2])
      pathsAtDepth[depth] = full
      lastAtDepth[depth] = full
      lastPath = full
      continue
    }
    if (m[3]) {
      const target = imports.get(m[3])
      if (target && lastPath) routeToFile.set(lastPath, target)
      continue
    }
    const redirectTarget = m[4] ?? m[5]
    if (redirectTarget) redirects.push(resolvePath(redirectTarget))
  }
  return { routeToFile, redirects, routerFile: file }
}

/** 入口引用次数：其他页面 router.push / router-link / redirect / 菜单数据 */
export function scanEntryRefs(root, routeToFile, redirects) {
  const refs = new Map()
  const routePaths = new Set(routeToFile.keys())
  const bump = (p) => {
    if (!routePaths.has(p) && p !== '/dashboard') return
    refs.set(p, (refs.get(p) ?? 0) + 1)
  }
  const routeOfFile = new Map([...routeToFile.entries()].map(([p, f]) => [path.resolve(f), p]))

  const vueFiles = [path.join(root, 'src/views'), path.join(root, 'src/layouts'), path.join(root, 'src/components')]
    .flatMap((d) => walk(d, ['.vue']))
  for (const file of vueFiles) {
    const src = readFileSync(file, 'utf8')
    const selfRoute = routeOfFile.get(path.resolve(file))
    for (const m of src.matchAll(/router\.push\(\s*['"]([^'"]+)['"]/g)) if (m[1] !== selfRoute) bump(m[1])
    for (const m of src.matchAll(/router\.push\(\s*\{\s*path:\s*['"]([^'"]+)['"]/g)) if (m[1] !== selfRoute) bump(m[1])
    for (const m of src.matchAll(/<router-link[^>]*?to="([^"]+)"/g)) {
      const p = m[1].split('?')[0]
      if (p !== selfRoute) bump(p)
    }
  }
  for (const r of redirects) bump(r)
  const menuFile = path.join(root, 'src/data/dashboardData.js')
  if (existsSync(menuFile)) {
    const src = readFileSync(menuFile, 'utf8')
    for (const m of src.matchAll(/path:\s*'([^']+)'/g)) bump(m[1])
  }
  return refs
}

/** 旧圆角令牌引用数基线（4 个 @deprecated 名字；tokens.css / styles.css 定义不算引用） */
export function scanOldRadiusRefs(root = ROOT) {
  const names = ['--radius-lg', '--r-lg', '--radius-2xl', '--r-2xl']
  const counts = Object.fromEntries(names.map((n) => [n, 0]))
  const byFile = []
  const files = walk(path.join(root, 'src'), ['.vue', '.css', '.scss', '.js', '.mjs'])
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    let fileCount = 0
    for (const name of names) {
      const re = new RegExp(`var\\(\\s*${name}\\s*\\)|(?<![-\\w])${name}\\b`, 'g')
      const hits = (src.match(re) ?? []).length
      counts[name] += hits
      fileCount += hits
    }
    if (fileCount) byFile.push({ file: path.relative(root, file).split(path.sep).join('/'), count: fileCount })
  }
  return { counts, byFile, total: Object.values(counts).reduce((a, b) => a + b, 0) }
}

/** 结构指纹全站频次 */
export function fingerprintFrequency(pages) {
  const freq = new Map()
  for (const p of pages) for (const c of p.cards) freq.set(c.fingerprint, (freq.get(c.fingerprint) ?? 0) + 1)
  return freq
}

/** 该页 `重复度`：与其它页共享指纹的卡片数（原始计数） */
export function duplicationOf(page, freq) {
  return page.cards.filter((c) => (freq.get(c.fingerprint) ?? 0) > 1).length
}

export function parseModeArg() {
  return MODE
}
