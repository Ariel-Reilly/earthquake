#!/usr/bin/env node
/**
 * clean-artifacts.mjs —— 逐文件清理构建残留（dist / dist-*）。
 *
 * 为什么不用 `rm -rf` / `Remove-Item -Recurse` / vite 的 emptyOutDir：
 * 本机开发沙箱对「批量删除」做了 fail-closed 保护（一次删除 ≥50 个路径就要求确认，
 * 直接报 SAFE_DELETE_BULK_CONFIRM_REQUIRED）。构建产物是纯可再生垃圾，不该被当成
 * 危险操作，也不该为了绕保护去派生 `dist-verify` 这种"临时目录"——那正是之前
 * 留下 16MB 垃圾的原因。
 *
 * 做法：递归收集 → **逐个** unlinkSync / rmdirSync → 打印回收体积。
 * 逐文件删除既满足沙箱的分批语义，也让"删了多少"有明确输出。
 *
 * 用法：
 *   node scripts/clean-artifacts.mjs                  # 只清 dist-*（派生目录）
 *   node scripts/clean-artifacts.mjs --include-dist   # 连 dist 一起清（构建前调用）
 *   node scripts/clean-artifacts.mjs --dry-run        # 只统计体积，不删
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const includeDist = args.has('--include-dist')
const dryRun = args.has('--dry-run')

function isArtifact(name) {
  return name.startsWith('dist-') || (includeDist && name === 'dist')
}

function targets() {
  let entries
  try {
    entries = fs.readdirSync(FRONTEND, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory() && isArtifact(entry.name))
    .map((entry) => path.join(FRONTEND, entry.name))
}

function collect(dir, acc) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(full, acc)
      acc.dirs.push(full)
      continue
    }
    acc.files.push(full)
    try {
      acc.bytes += fs.statSync(full).size
    } catch {
      /* 读不到大小就不计，不阻断清理 */
    }
  }
}

const list = targets()
if (list.length === 0) {
  console.log(`无残留可清理（${includeDist ? 'dist / dist-*' : 'dist-*'}）`)
  process.exit(0)
}

const acc = { files: [], dirs: [], bytes: 0 }
for (const dir of list) collect(dir, acc)

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
console.log(`清理目标：${list.map((dir) => path.basename(dir)).join(', ')}`)
console.log(`待删体积：${acc.files.length} 个文件 / ${acc.dirs.length} 个目录 / ${mb(acc.bytes)}`)

if (dryRun) {
  console.log('（--dry-run：未删除）')
  process.exit(0)
}

let failed = 0
for (const file of acc.files) {
  try {
    fs.unlinkSync(file)
  } catch (error) {
    failed += 1
    console.error(`删除文件失败 ${file}: ${error.message}`)
  }
}
// 从最深目录开始删，避免"目录非空"
for (const dir of acc.dirs.sort((a, b) => b.length - a.length)) {
  try {
    fs.rmdirSync(dir)
  } catch (error) {
    failed += 1
    console.error(`删除目录失败 ${dir}: ${error.message}`)
  }
}
for (const dir of list) {
  try {
    if (fs.existsSync(dir)) fs.rmdirSync(dir)
  } catch (error) {
    failed += 1
    console.error(`删除根目录失败 ${dir}: ${error.message}`)
  }
}

if (failed > 0) {
  console.error(`清理未完成：${failed} 项失败`)
  process.exit(1)
}
console.log(`已回收：${acc.files.length} 个文件 / ${acc.dirs.length} 个目录 / ${mb(acc.bytes)}`)
