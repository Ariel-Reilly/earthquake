/**
 * 平台契约静态检查库。
 * 供 `scripts/quality/platform-integrity.mjs` 命令行与 Vitest 共用：
 * 1. 解析后端 Controller 实际暴露的 `/api/**` 路由；
 * 2. 解析前端 dashboardApi.js 中 request()/downloadFile() 调用的路径；
 * 3. 校验前端每个调用都能命中后端路由（支持路径参数与查询串）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_ROOT = path.resolve(__dirname, '../..')

function walk(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, predicate, out)
    else if (predicate(abs, entry.name)) out.push(abs)
  }
  return out
}

function stripJavaComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
}

function normalizePath(value) {
  let p = (value || '').trim()
  if (!p) return ''
  p = p.replace(/^\/?/, '/')
  p = p.replace(/\/{2,}/g, '/')
  p = p.replace(/\{([^}]+)\}/g, '*')
  p = p.replace(/\$\{[^}]+\}/g, '*')
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p
}

function extractPathLiterals(args) {
  if (!args || !args.trim()) return ['']
  const literals = [...args.matchAll(/"([^"]*)"/g)].map((m) => m[1])
  const paths = literals.filter((s) => s.startsWith('/'))
  return paths.length ? paths : ['']
}

/**
 * 收集后端所有 Controller 的完整路由模式（形如 `/api/hazards/*`）。
 * @returns {{ routes: Set<string>, byController: Record<string, string[]> }}
 */
export function collectBackendRoutes(root = DEFAULT_ROOT) {
  const javaRoot = path.join(root, 'backend/src/main/java')
  const files = walk(javaRoot, (abs, name) => name.endsWith('Controller.java'))
  const routes = new Set()
  const byController = {}

  for (const file of files) {
    const source = stripJavaComments(fs.readFileSync(file, 'utf8'))
    const classIdx = source.search(/public\s+(?:final\s+)?class\s+\w+/)
    if (classIdx < 0) continue
    const beforeClass = source.slice(0, classIdx)
    const classMapping = [...beforeClass.matchAll(/@RequestMapping\s*\(([^)]*)\)/g)].pop()
    const bases = classMapping ? extractPathLiterals(classMapping[1]) : ['']
    const body = source.slice(classIdx)
    const localRoutes = []
    const annRe = /@(Get|Post|Put|Delete|Patch|Request)Mapping\b(?:\s*\(([^)]*)\))?/g
    let match
    while ((match = annRe.exec(body))) {
      const subs = extractPathLiterals((match[2] || '').trim())
      for (const base of bases) {
        for (const sub of subs) {
          const full = normalizePath(base + sub)
          if (!full) continue
          routes.add(full)
          localRoutes.push(`${match[1].toUpperCase()} ${full}`)
        }
      }
    }
    byController[path.basename(file)] = localRoutes
  }

  // 处理 @RequestMapping 在多行参数上的漏解析（若括号里有换行，上面的 [^)]* 仍可匹配，基本安全）
  return { routes, byController }
}

/**
 * 把 dashboardApi.js 中的模板路径（如 `/hazards/${id}${withQuery(params)}`）归一化为路由模式。
 */
export function normalizeFrontendCallPath(raw) {
  let p = raw.trim()
  // 解析模板字符串中的 ${...}：查询串/l 条件片段整体丢弃，路径参数替换为 *
  let out = ''
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '$' && p[i + 1] === '{') {
      let depth = 0
      let j = i + 1
      for (; j < p.length; j++) {
        if (p[j] === '{') depth++
        else if (p[j] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      const expr = p.slice(i + 2, j)
      const isQueryChunk = /withQuery|^\s*\w+\s*\?\s/.test(expr)
      out += isQueryChunk ? '' : '*'
      i = j
    } else {
      out += p[i]
    }
  }
  p = out
  // 去掉静态查询串（如 /emergency?size=200）
  p = p.replace(/\?.*$/, '')
  p = p.replace(/\*+/g, '*')
  p = p.replace(/\/{2,}/g, '/')
  if (!p.startsWith('/')) p = '/' + p
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p
}

/**
 * 收集 dashboardApi.js 的接口调用路径。
 * @returns {{ calls: Array<{ raw: string, normalized: string, methodHint: string }> }}
 */
function readStringLiteral(source, quoteIndex) {
  const quote = source[quoteIndex]
  let out = ''
  let i = quoteIndex + 1
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') {
      out += ch + (source[i + 1] || '')
      i += 2
      continue
    }
    if (ch === quote) return { raw: out, end: i }
    if (quote === '`' && ch === '$' && source[i + 1] === '{') {
      // 模板插值：支持内部对象字面量、嵌套模板字符串与花括号
      let depth = 0
      let j = i + 1
      let innerQuote = null
      for (; j < source.length; j++) {
        const c = source[j]
        if (innerQuote) {
          if (c === '\\') j++
          else if (c === innerQuote) innerQuote = null
          continue
        }
        if (c === '"' || c === "'" || c === '`') {
          innerQuote = c
          continue
        }
        if (c === '{') depth++
        else if (c === '}') {
          depth--
          if (depth === 0) break
        }
      }
      out += source.slice(i, j + 1)
      i = j + 1
      continue
    }
    out += ch
    i++
  }
  return { raw: out, end: source.length }
}

export function collectFrontendApiCalls(root = DEFAULT_ROOT) {
  const file = path.join(root, 'frontend/src/services/dashboardApi.js')
  const source = fs.readFileSync(file, 'utf8')
  const calls = []
  const seen = new Set()
  const callRe = /\b(request|downloadFile)\s*\(/g
  let m
  while ((m = callRe.exec(source))) {
    let i = m.index + m[0].length
    while (i < source.length && /\s/.test(source[i])) i++
    const quote = source[i]
    if (quote !== "'" && quote !== '"' && quote !== '`') continue
    const { raw } = readStringLiteral(source, i)
    const normalized = normalizeFrontendCallPath(raw)
    const dedupeKey = `${m[1]} ${normalized}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const line = source.slice(0, m.index).split('\n').length
    calls.push({ raw, normalized, fn: m[1], line })
  }
  return calls
}

function routePatternToRegex(pattern) {
  const escaped = pattern
    .split('*')
    .map((seg) => seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]+')
  return new RegExp(`^${escaped}$`)
}

export function pathMatchesRoutes(frontendPath, backendRoutes) {
  const withApi = frontendPath.startsWith('/api/') ? frontendPath : `/api${frontendPath}`
  for (const route of backendRoutes) {
    if (route === withApi) return route
    if (!route.includes('*')) continue
    if (routePatternToRegex(route).test(withApi)) return route
  }
  return null
}

/**
 * 运行接口契约检查，返回结构化结果。
 */
export function checkApiContract(root = DEFAULT_ROOT) {
  const backend = collectBackendRoutes(root)
  const calls = collectFrontendApiCalls(root)
  const missing = []
  const matched = []
  for (const call of calls) {
    const hit = pathMatchesRoutes(call.normalized, backend.routes)
    if (!hit) {
      missing.push({ ...call, attempted: call.normalized.startsWith('/api/') ? call.normalized : `/api${call.normalized}` })
    } else {
      matched.push({ normalized: call.normalized, route: hit })
    }
  }
  return {
    backendRoutes: [...backend.routes].sort(),
    controllers: Object.keys(backend.byController).length,
    frontendCalls: calls,
    matchedCount: matched.length,
    missing,
  }
}

/**
 * 检查 router/index.js 动态 import 的页面组件文件都存在。
 */
export function checkRouteComponents(root = DEFAULT_ROOT) {
  const routerFile = path.join(root, 'frontend/src/router/index.js')
  if (!fs.existsSync(routerFile)) return { missing: [{ file: routerFile, reason: 'router file missing' }], total: 0 }
  const source = fs.readFileSync(routerFile, 'utf8')
  const re = /import\(\s*(?:\/\*[\s\S]*?\*\/\s*)?['"]([^'"]+\.vue)['"]\s*\)/g
  const missing = []
  const seen = new Set()
  let m
  while ((m = re.exec(source))) {
    const spec = m[1]
    if (seen.has(spec)) continue
    seen.add(spec)
    const rel = spec.startsWith('@/') ? path.join('frontend/src', spec.slice(2)) : path.join('frontend/src/router', spec)
    const abs = path.resolve(root, rel)
    if (!fs.existsSync(abs)) missing.push({ spec, expected: abs })
  }
  return { total: seen.size, missing }
}

/**
 * 解析 router/index.js 中定义的所有路径，用于校验角色菜单入口。
 */
export function collectRouterPaths(root = DEFAULT_ROOT) {
  const routerFile = path.join(root, 'frontend/src/router/index.js')
  if (!fs.existsSync(routerFile)) return []
  const source = fs.readFileSync(routerFile, 'utf8')
  const paths = new Set()
  const re = /\bpath\s*:\s*['"]([^'"]*)['"]/g
  let m
  while ((m = re.exec(source))) {
    const raw = m[1]
    if (!raw || raw === '*') continue
    if (raw.startsWith('/')) {
      paths.add(raw.replace(/\/+$/, '') || '/')
    } else {
      // /dashboard 下的子路由既保留相对写法，也展开为完整访问路径
      paths.add('/' + raw.replace(/\/+$/, ''))
      paths.add('/dashboard/' + raw.replace(/\/+$/, ''))
    }
  }
  return [...paths]
}