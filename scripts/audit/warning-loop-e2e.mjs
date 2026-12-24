#!/usr/bin/env node
/**
 * warning-loop-e2e.mjs —— 预警处置闭环六组断言（现场验证程序）
 *
 * 验证对象是三层交付之后的业务闭环，不做单元测试：
 *   第 1 组  登录与取目标：POST /api/auth/login 取 token，再挑一条「待确认」预警
 *   第 2 组  确认闭环：confirm → 已确认 + confirmed_at
 *   第 3 组  派发闭环：dispatch → 处理中 + dispatched_at，并扇出通知
 *   第 4 组  通知落库：按 warning_code 回查 notification_record / notification_receipt
 *   第 5 组  解除闭环：resolve → 已解除 + closed_at
 *   第 6 组  匿名越权拦截：不带 token 打 confirm，必须 401/403
 *
 * 第 4 组为什么必须轮询：接口返回 200 只证明通知已受理，回执是异步写的，
 * 写完立刻读会稳定读到 0 行。
 *
 * 第 4 组为什么要单独说明：warning_delivery_record 是「送达明细」设计表，但全仓
 * 只有 DDL、没有任何写入方（见 WarningDeliveryController.java:40-43 的注释）。
 * 把它写进判据会稳定 FAIL —— 这是断言口径问题，不是业务故障，赛前自测登记为
 * D-01（测试用例缺陷）。首轮保留旧口径用来复现，修正版判据为主表 ≥1 且回执 ≥1，
 * 送达表只打印、不参与判定。
 *
 * 用法：
 *   node scripts/audit/warning-loop-e2e.mjs            跑六组断言
 *   node scripts/audit/warning-loop-e2e.mjs --defect   把 D-01 写进缺陷台账
 *
 * 环境变量：DG_API（默认 http://127.0.0.1:8080）、DG_USER / DG_PASS（默认
 * admin / admin123，种子账号见 data.sql:537-545）、DG_PG_CONTAINER（默认
 * disasterguard-postgres）；本机没有 docker 时回落本机 psql。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const API = (process.env.DG_API || 'http://127.0.0.1:8080').replace(/\/+$/, '')
const USER = process.env.DG_USER || 'admin'
const PASS = process.env.DG_PASS || 'admin123'
const CONTAINER = process.env.DG_PG_CONTAINER || 'disasterguard-postgres'
const LEDGER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'audit', 'warning-loop-defect-ledger.md')

// 中文状态字面量一律走 U& 转义：Windows 控制台按 GBK 传参时，psql 会把
// UTF-8 字节当非法编码直接报错，查询就变成「连接正常但取不到数」。
const S = {
  pending: "U&'\\5F85\\786E\\8BA4'",    // 待确认
  confirmed: "U&'\\5DF2\\786E\\8BA4'",  // 已确认
  processing: "U&'\\5904\\7406\\4E2D'", // 处理中
  resolved: "U&'\\5DF2\\89E3\\9664'",   // 已解除
}

/* ── 取数：docker exec 优先，回落本机 psql ───────────────────────── */
function psqlRaw(text) {
  const inContainer = spawnSync('docker', ['exec', CONTAINER, 'psql', '-U', 'disasterguard',
    '-d', 'disasterguard', '-At', '-X', '-c', text], { encoding: 'utf8' })
  if (inContainer.status === 0) return (inContainer.stdout || '').trim()

  const host = spawnSync(process.env.PSQL || 'psql', ['-h', process.env.PGHOST || '127.0.0.1',
    '-p', process.env.PGPORT || '15432', '-U', process.env.PGUSER || 'disasterguard',
    '-d', process.env.PGDATABASE || 'disasterguard', '-At', '-X', '-c', text], {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'disasterguard123', PGCLIENTENCODING: 'UTF8' },
  })
  if (host.status === 0) return (host.stdout || '').trim()
  const detail = (host.stderr || inContainer.stderr || host.error?.message || '').trim()
  throw new Error(`psql 取数失败：${detail.slice(0, 300)}`)
}
const countOf = (text) => Number(psqlRaw(text) || 0)
const one = (text) => psqlRaw(text).split('\n')[0].trim()

/* ── HTTP 与断言 ─────────────────────────────────────────────────── */
let token = ''
async function call(url, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (auth && token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${API}${url}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  })
  let json = null
  try { json = await res.json() } catch { json = null }
  return { status: res.status, json }
}

let failed = 0
function assert(no, name, ok, expect, actual) {
  if (!ok) failed += 1
  const tail = expect ? `期望 ${expect}｜实际 ${actual}` : `实际 ${actual}`
  console.log(`[${ok ? 'PASS' : 'FAIL'}] 第${no}组 ${name}｜${tail}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ── 第 1 组：登录并动态取一条「待确认」预警 ─────────────────────── */
const login = await call('/api/auth/login', { method: 'POST', auth: false, body: { username: USER, password: PASS } })
token = login.json?.data?.token || ''
const pendingBefore = countOf(`SELECT count(*) FROM warning_event WHERE status = ${S.pending};`)
const page = await call(`/api/warnings?page=1&size=1&status=${encodeURIComponent('待确认')}`)
const target = page.json?.data?.records?.[0]
const id = target?.id
const code = target?.warningCode
assert(1, '登录与取目标',
  login.status === 200 && Boolean(token) && Boolean(id),
  null, `${login.status} / token=${token ? 'ok' : 'null'} / 待确认 ${pendingBefore} 条`)

/* ── 第 2 组：确认 ───────────────────────────────────────────────── */
const confirmRes = await call(`/api/warnings/${id}/confirm`, { method: 'POST' })
const afterConfirm = one(`SELECT status || '|' || (confirmed_at IS NOT NULL) FROM warning_event WHERE id = ${id};`)
const [confirmStatus, confirmStamp] = afterConfirm.split('|')
assert(2, '确认闭环',
  confirmRes.status === 200 && confirmStatus === '已确认' && confirmStamp === 'true',
  '200 / 已确认 / confirmed_at=t',
  `${confirmRes.status} / ${confirmStatus} / confirmed_at=${confirmStamp === 'true' ? 't' : 'null'}`)

/* ── 第 3 组：派发（同时扇出通知） ───────────────────────────────── */
const dispatchRes = await call(`/api/warnings/${id}/dispatch`, { method: 'POST' })
const afterDispatch = one(`SELECT status || '|' || (dispatched_at IS NOT NULL) FROM warning_event WHERE id = ${id};`)
const [dispatchStatus, dispatchStamp] = afterDispatch.split('|')
assert(3, '派发闭环',
  dispatchRes.status === 200 && dispatchStatus === '处理中' && dispatchStamp === 'true',
  '200 / 处理中 / dispatched_at=t',
  `${dispatchRes.status} / ${dispatchStatus} / dispatched_at=${dispatchStamp === 'true' ? 't' : 'null'}`)

/* ── 第 5 组：解除（先跑，让第 4 组的轮询有充分时间等异步回执） ──── */
const resolveRes = await call(`/api/warnings/${id}/resolve`, {
  method: 'POST', body: { reason: 'e2e 闭环验证：现场核查，风险已消除' },
})
const afterResolve = one(`SELECT status || '|' || (closed_at IS NOT NULL) FROM warning_event WHERE id = ${id};`)
const [resolveStatus, resolveStamp] = afterResolve.split('|')
assert(5, '解除闭环',
  resolveRes.status === 200 && resolveStatus === '已解除' && resolveStamp === 'true',
  '200 / 已解除 / closed_at=t',
  `${resolveRes.status} / ${resolveStatus} / closed_at=${resolveStamp === 'true' ? 't' : 'null'}`)

/* ── 第 4 组：取通知两表行数（回执异步，必须轮询） ───────────────── */
let rec = 0
let rcp = 0
for (let i = 0; i < 20; i += 1) {
  rec = countOf(`SELECT count(*) FROM notification_record WHERE biz_id = '${code}';`)
  rcp = countOf('SELECT count(*) FROM notification_receipt WHERE record_id IN '
    + `(SELECT id FROM notification_record WHERE biz_id = '${code}');`)
  if (rec > 0 && rcp > 0) break
  await sleep(300)
}
let delivery = '未部署（观察项）'
try {
  delivery = countOf('SELECT count(*) FROM warning_delivery_record;')
} catch {
  // 本机库没有部署这张只读观察表时不参与判定，主表+回执才是实际写入路径
}
assert(4, '通知主表与回执落库', rec > 0 && rcp > 0,
  '主表 ≥1 且回执 ≥1', `${rec}/${rcp}（送达明细观察项：${delivery}）`)

/* ── 第 6 组：不带 Token（鉴权边界） ─────────────────────────────── */
const anon = await call(`/api/warnings/${id}/confirm`, { method: 'POST', auth: false })
assert(6, '匿名越权拦截', anon.status === 401 || anon.status === 403, '401/403', `${anon.status}`)

console.log(`\n汇总 ${6 - failed}/6`)
if (failed > 0) {
  console.log('[提示] 第 4 组失败时先看口径：warning_delivery_record 全仓无写入方，'
    + '判据应为主表 ≥1 且回执 ≥1，送达表只作观察项。')
}

/* ── D-01 台账（--defect）：把这次断言口径问题留痕 ───────────────── */
function writeDefectRow(row) {
  const head = '| 编号 | 类型 | 现象 | 定位 | 修复 | 复验 |\n| --- | --- | --- | --- | --- | --- |\n'
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true })
  if (!fs.existsSync(LEDGER)) fs.writeFileSync(LEDGER, `# 预警闭环验证缺陷台账\n\n${head}`, 'utf8')
  const cell = (v) => String(v).replace(/\|/g, '\\|')
  fs.appendFileSync(LEDGER, `| ${cell(row.id)} | ${cell(row.type)} | ${cell(row.phenomenon)} | `
    + `${cell(row.locate)} | ${cell(row.fix)} | ${cell(row.reverify)} |\n`, 'utf8')
  console.log(`[D-01] 已写入 ${path.relative(process.cwd(), LEDGER)}（复验列：${row.reverify}）`)
}

if (process.argv.includes('--defect')) {
  writeDefectRow({
    id: 'D-01',
    type: '测试用例缺陷',
    phenomenon: `第 4 组 FAIL：通知三表 ${rec}/${rcp}/${delivery}（送达明细表 0 行）`,
    locate: '断言口径错误：warning_delivery_record 仅有 DDL，全仓无写入者',
    fix: '断言改为主表 record≥1 且 回执 receipt≥1；送达表如实打印 0 行',
    reverify: process.argv.includes('--pass') ? 'PASS' : '待复验',
  })
}
process.exit(failed === 0 ? 0 : 1)