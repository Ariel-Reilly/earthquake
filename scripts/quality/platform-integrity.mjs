#!/usr/bin/env node
/**
 * 平台完整性一键检查（不依赖浏览器与后端运行）：
 * - 后端 Controller 路由解析
 * - 前端 dashboardApi.js 调用路径 ↔ 后端路由匹配
 * - router 动态导入页面组件文件存在性
 * - 7 角色菜单路由均能在 router 找到（由 Vitest spec 进一步覆盖）
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkApiContract, checkRouteComponents, DEFAULT_ROOT } from './platform-integrity-lib.mjs'

const root = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_ROOT
const api = checkApiContract(root)
const routes = checkRouteComponents(root)

console.log('== DisasterGuard 平台完整性检查 ==')
console.log(`后端 Controller 数: ${api.controllers}`)
console.log(`后端路由模式数: ${api.backendRoutes.length}`)
console.log(`前端 dashboardApi 请求数: ${api.frontendCalls.length}，匹配: ${api.matchedCount}`)
console.log(`Router 动态导入组件数: ${routes.total}，缺失: ${routes.missing.length}`)

let failed = false
if (api.missing.length) {
  failed = true
  console.error('\n[FAIL] 以下前端接口调用在后端找不到对应路由：')
  for (const item of api.missing) {
    console.error(`  line ${item.line}: ${item.raw} -> ${item.attempted}`)
  }
}
if (routes.missing.length) {
  failed = true
  console.error('\n[FAIL] 以下路由组件文件不存在：')
  for (const item of routes.missing) {
    console.error(`  ${item.spec} -> ${item.expected}`)
  }
}
if (!failed) console.log('\n[PASS] 接口路径与路由组件完整性检查通过')
process.exit(failed ? 1 : 0)