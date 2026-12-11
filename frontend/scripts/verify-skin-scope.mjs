#!/usr/bin/env node
/**
 * verify-skin-scope.mjs —— data-skin 单一来源闸门
 *
 * 裁定（1a）：`<html data-skin="glass">` 的写入口只能有一个 ——
 * `src/composables/useGlassSkin.js`。页面 / 布局 / 组件里自己写 data-skin
 * 会造成「皮肤来源分叉」：离开页面忘删、或两个页面互相覆盖，最终出现
 * 半旧半新的玻璃态。本脚本扫描 src 下所有源码文件，除唯一写入者外出现
 * data-skin 写操作即 exit 1。
 *
 * 判定模式（写操作，不含 CSS 读取选择器）：
 *   1 dataset.skin = / dataset['skin'] / dataset["skin"] / dataset[`skin`] 赋值
 *   2 setAttribute('data-skin', …) / removeAttribute('data-skin')（单/双/反引号）
 *   3 Vue 模板状态绑定：:data-skin= / v-bind:data-skin=
 *   4 模板字符串直接出现 data-skin 字面量（如 `data-skin="${x}"`）
 *   5 动态拼接属性名：'data' + '-skin' / "data-" + "skin"
 * 每一类的「应被拦截」用例见文件末尾 fixtures 注释块（仅留档，不参与扫描）。
 *
 * 说明：
 *   · 只扫描 .js / .mjs / .ts / .vue；CSS 里的 `html[data-skin='glass']`
 *     是读取选择器，不是写入，不在此列。
 *   · 扫描前剥离块注释，避免注释里的说明被误判成代码。
 *
 * 用法：node scripts/verify-skin-scope.mjs [--mode=report|gate]
 * 模式：report（默认）只打印、exit 0；gate 同统计、有违反 exit 1。
 * 退出码：gate 模式下 0 通过 / 1 违反单一来源；report 模式恒 0。
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const MODE = (process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'report') === 'gate' ? 'gate' : 'report'
const SRC = path.join(ROOT, 'src')
const OWNER = path.join(SRC, 'composables/useGlassSkin.js')
const EXTS = ['.js', '.mjs', '.ts', '.vue']

const RULES = [
  { label: 'dataset.skin 赋值', re: /dataset\s*(?:\.\s*skin|\[\s*['"`]skin['"`]\s*\])\s*=/ },
  { label: "setAttribute('data-skin')", re: /setAttribute\(\s*['"`]data-skin['"`]/ },
  { label: "removeAttribute('data-skin')", re: /removeAttribute\(\s*['"`]data-skin['"`]/ },
  { label: '模板绑定 v-bind:data-skin=', re: /(?:^|[^a-z-])v-bind:data-skin\s*=/ },
  { label: '模板绑定 :data-skin=', re: /(?:^|[^a-z-]):data-skin\s*=/ },
  { label: '模板字符串含 data-skin', re: /`[^`\n]*data-skin[^`\n]*`/ },
  { label: '动态拼接属性名', re: /['"`]data['"`]\s*\+\s*['"`]-skin['"`]/ },
  { label: '动态拼接属性名', re: /['"`]data-['"`]\s*\+\s*['"`]skin['"`]/ },
]

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(full, out)
    } else if (EXTS.some((x) => e.name.endsWith(x))) {
      out.push(full)
    }
  }
  return out
}

/** 剥离块注释（保留换行以维持行号） */
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))

const violations = []
/**
 * 审计用白名单（显式例外，不静默）：
 * `src/dev/MaterialAudit*.vue` 是 DEV 门控的**只读审计页**，需要在同一个 DOM 上
 * 切换 data-skin 来抓 skin on/off 的计算样式（口径澄清 2 的验证方法）。
 * 它们不注册进生产构建（import.meta.env.DEV 摇树），因此不构成"第二个皮肤写入源"。
 * 除这两个文件外出现写操作，仍然判违规。
 */
const AUDIT_ALLOWLIST = [/src[\\/]dev[\\/]MaterialAudit(Batch)?\.vue$/]

for (const file of walk(SRC)) {
  if (path.resolve(file) === path.resolve(OWNER)) continue
  if (AUDIT_ALLOWLIST.some((re) => re.test(file))) continue
  const rel = path.relative(ROOT, file)
  const text = stripComments(readFileSync(file, 'utf8'))
  text.split('\n').forEach((line, i) => {
    for (const rule of RULES) {
      if (rule.re.test(line)) {
        violations.push({
          file: rel,
          line: i + 1,
          label: rule.label,
          text: line.trim().slice(0, 120),
        })
      }
    }
  })
}

if (violations.length) {
  console.error('❌ data-skin 单一来源被破坏：只允许 src/composables/useGlassSkin.js 写 data-skin')
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  [${v.label}]  ${v.text}`)
  }
  console.error(`\n统计：违反 ${violations.length} 处；模式 ${MODE}（report 不阻断，gate 阻断）`)
  process.exit(MODE === 'gate' ? 1 : 0)
}

const scanned = walk(SRC).length
console.log(
  `✅ data-skin 单一来源：扫描 ${scanned} 个源码文件，写操作仅存在于 src/composables/useGlassSkin.js`
)
console.log(`统计：违反 0 处；模式 ${MODE}`)
process.exit(0)

/* ─────────────────────────────────────────────────────────────────────
   「应被拦截」用例留档（**不参与实际扫描**：本文件位于 scripts/，扫描范围
   只有 src/；写成注释是为了让拦截口径可复盘、可回归）。每条期望 exit 1，
   且报错格式为 `src/...:行号  [label]  原文`。

   a) setAttribute 三种引号（含跨行写法）：
      document.documentElement.setAttribute('data-skin', 'glass')
      document.documentElement.setAttribute("data-skin", "glass")
      document.documentElement.setAttribute(`data-skin`, `glass`)
      → 期望 exit 1，label = setAttribute('data-skin')

   b) dataset 计算属性（三种引号）：
      document.documentElement.dataset['skin'] = 'glass'
      document.documentElement.dataset["skin"] = 'glass'
      document.documentElement.dataset[`skin`] = 'glass'
      → 期望 exit 1，label = dataset.skin 赋值

   c) 动态属性名 / 模板字符串拼接：
      const attr = `data-skin="${value}"`;            el.setAttribute(attr, 'glass')
      el.setAttribute('data' + '-skin', 'glass')
      el.setAttribute("data-" + "skin", 'glass')
      → 期望 exit 1，label = 模板字符串含 data-skin / 动态拼接属性名

   反向用例（必须放行）：`src/composables/useGlassSkin.js` 内
   `root.setAttribute(SKIN_ATTR, skin)` 是唯一合法写入点，不得误报；
   真实代码上一次命中都没有 → exit 0。
   ───────────────────────────────────────────────────────────────────── */
