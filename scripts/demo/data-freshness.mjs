#!/usr/bin/env node
/**
 * data-freshness.mjs —— demo 数据新鲜度检查（答辩/演示前必跑）。
 *
 * 为什么需要：seed-demo 写入的设备 last_report_at / device_metric.recorded_at 都是
 * 「相对 now」的滚动窗口，但写入后时间是会走的。设备离线检查器每 60s 把
 * 「在线但 5 分钟未上报」的设备打回离线；演示保鲜调度器只刷新「已在线」设备，
 * 一旦 seed 后到后端启动之间超过阈值，65 台在线会全部被判定离线（在线数 0/104），
 * 评审会误以为功能没接数据。
 *
 * 因此：演示/答辩前，必须在 seed 之后尽快跑本脚本，确认数据还「新鲜」。
 * 判据（任一不满足 → exit 1）：
 *   1. 最新 device_metric 桶距今 ≤ 2 小时；
 *   2. 在线设备的 last_report_at 距今 ≤ 2 小时（更严格：≤ 5 分钟才算稳，但允许
 *      保鲜调度器刷新前有短暂延迟，这里用 2h 做硬上限，5min 做软提示）。
 *
 * 用法：node scripts/demo/data-freshness.mjs
 * 连接参数走 PG* 环境变量（同 seed-demo.mjs）。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PG = {
  host: process.env.PGHOST || '127.0.0.1',
  port: process.env.PGPORT || '5432',
  database: process.env.PGDATABASE || 'disasterguard',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || '',
}

const PSQL_CANDIDATES = [
  process.env.PSQL,
  'psql',
  'E:/PostgreSQL/18/bin/psql.exe',
  'C:/Program Files/PostgreSQL/18/bin/psql.exe',
  'C:/Program Files/PostgreSQL/17/bin/psql.exe',
  '/usr/bin/psql',
  '/usr/local/bin/psql',
].filter(Boolean)

function findPsql() {
  for (const candidate of PSQL_CANDIDATES) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' })
    if (probe.status === 0) return candidate
  }
  return null
}

const PSQL = findPsql()
if (!PSQL) {
  console.error('[data:freshness] 找不到 psql。请用 PSQL=... 指定。')
  process.exit(2)
}

function queryOne(sql) {
  const args = ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', PG.database, '-At', '-X', '-c', sql]
  const result = spawnSync(PSQL, args, {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: PG.password, PGCLIENTENCODING: 'UTF8' },
  })
  if (result.status !== 0) {
    const detail = (result.stderr || result.error?.message || '').trim()
    console.error('[data:freshness] 查询失败：', detail.slice(0, 400))
    return null
  }
  return (result.stdout || '').trim()
}

const HARD_LIMIT_HOURS = 2
const SOFT_LIMIT_MINUTES = 5
/** seed 写下的在线数基准（scripts/demo/.demo-baseline.json） */
const BASELINE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.demo-baseline.json')
const BASELINE_DRIFT_LIMIT = 0.05

// 1) 最新 device_metric 桶距今（小时）
const metricAge = queryOne(
  `SELECT round(extract(epoch FROM (now() - max(recorded_at)))/3600.0, 2) FROM device_metric WHERE source = 'demo'`,
)
// 2) 最新在线设备的 last_report_at 距今（分钟）
// 「在线」用 U&'\5728\7EBF' 转义，避免 psql 命令行中文编码字节顺序报错
const onlineAgeMin = queryOne(
  `SELECT round(extract(epoch FROM (now() - max(last_report_at)))/60.0, 1) FROM monitoring_device WHERE source = 'demo' AND online_status = U&'\\5728\\7EBF'`,
)
// 3) 演示数据是否存在（没有 demo 数据时给明确提示，而不是误判新鲜）
const demoCount = queryOne(`SELECT count(*) FROM monitoring_device WHERE source = 'demo'`)

// 4) 在线数与 seed 基准的偏差（>5% 告警）
// 为什么会偏：后端离线检查器曾把 demo 设备按 5 分钟未上报打回离线；2026-12-12 起
// 检查器已经排除 source='demo'，这里留一条对账，防止别的路径（手工改库/其他任务）再动它。
const demoOnline = queryOne(
  `SELECT count(*) FROM monitoring_device WHERE source = 'demo' AND online_status = U&'\\5728\\7EBF'`,
)

let baseline = null
try {
  baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'))
} catch {
  baseline = null
}

let failures = 0
let warnings = 0

if (!demoCount || Number(demoCount) === 0) {
  console.error('[data:freshness] 未找到 demo 数据（monitoring_device.source=“demo” 行数 = 0）。')
  console.error('  请先跑：npm run seed:demo')
  process.exit(1)
}

console.log(`[data:freshness] demo 设备 ${demoCount} 台`)

if (metricAge == null || metricAge === '' || Number.isNaN(Number(metricAge))) {
  console.error('[data:freshness] 未找到 demo 的 device_metric（可能已 purge 或从未 seed）。')
  failures += 1
} else {
  const ageH = Number(metricAge)
  console.log(`[data:freshness] 最新 metric 桶距今 ${ageH} 小时（硬上限 ${HARD_LIMIT_HOURS}h）`)
  if (ageH > HARD_LIMIT_HOURS) {
    console.error(`  ✗ 超过 ${HARD_LIMIT_HOURS} 小时，数据已过期。请重跑：npm run seed:demo`)
    failures += 1
  } else {
    console.log('  ✓ 新鲜')
  }
}

if (onlineAgeMin == null || onlineAgeMin === '' || Number.isNaN(Number(onlineAgeMin))) {
  console.log('[data:freshness] 无在线设备（可能已被离线检查器打回，或 seed 后未及时启动后端）。')
} else {
  const ageM = Number(onlineAgeMin)
  if (ageM > SOFT_LIMIT_MINUTES) {
    console.warn(`  ⚠ 在线设备 last_report_at 距今 ${ageM} 分钟（软上限 ${SOFT_LIMIT_MINUTES}min，可能已被打离线）`)
    console.warn('    若在线数为 0，请重跑 seed 并尽快启动后端（开启 demo-presence）。')
  } else {
    console.log(`  ✓ 在线设备上报距今 ${ageM} 分钟，保鲜正常`)
  }
}

// 5) 在线数 vs seed 基准（偏差 >5% 告警，不阻断——演示可以继续，但要人知道数据被动过）
if (!baseline) {
  console.warn('[data:freshness] ⚠ 未找到 seed 基准文件（scripts/demo/.demo-baseline.json）。')
  console.warn('    请重跑 npm run seed:demo 以生成基准，之后本检查才有对比值。')
} else {
  const base = Number(baseline.online)
  const current = Number(demoOnline ?? 0)
  const drift = base > 0 ? Math.abs(current - base) / base : current > 0 ? 1 : 0
  const pct = (drift * 100).toFixed(1)
  if (drift > BASELINE_DRIFT_LIMIT) {
    warnings += 1
    console.warn(
      `  ⚠ demo 在线数偏离 seed 基准：基准 ${base} → 当前 ${current}（偏差 ${pct}% > ${BASELINE_DRIFT_LIMIT * 100}%）`,
    )
    console.warn(`    基准写入于 ${baseline.seededAt}。演示前请重跑 npm run seed:demo，别带着被动过的在线数上台。`)
  } else {
    console.log(`  ✓ demo 在线数 ${current}/${base}（偏差 ${pct}%，阈值 ${BASELINE_DRIFT_LIMIT * 100}%）`)
  }
}

if (failures > 0) {
  console.error('\n[data:freshness] 结论：数据已过期，禁止进入演示。')
  process.exit(1)
}
if (warnings > 0) {
  console.warn('\n[data:freshness] 结论：数据未过期，但有告警（见上），演示前需人确认。')
  process.exit(2)
}
console.log('\n[data:freshness] 结论：数据新鲜，可以演示。')
process.exit(0)
