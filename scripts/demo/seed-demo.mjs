#!/usr/bin/env node
/**
 * seed-demo.mjs —— 演示数据集（可隔离、可一键清除）
 *
 * 为什么需要（2026-12-12）：
 * 真库只有 5 个灾害点 / 8 台设备 / 12 条预警，主角图只能画空态或阶梯线；
 * 而演示要证明「同一份代码在数据变多时会自动升级成热力/趋势」。这批数据
 * 只服务于演示与截图，**绝不能混进生产库**：
 *   1. 所有行带 `source='demo'`，一条 SQL 就能全清；
 *   2. 后端 `DemoDataGuard` 在 prod profile 下查到即拒绝启动；
 *   3. 设备编码统一 `DM-` 前缀，肉眼可辨。
 *
 * 幂等：先 DELETE 本脚本写入的全部行，再以固定种子重新生成。
 * 同一小时内重复执行，行数与内容完全一致（时间锚点取整点）。
 *
 * 用法：
 *   node scripts/demo/seed-demo.mjs                # 写入 / 覆盖
 *   node scripts/demo/seed-demo.mjs --purge        # 一键清除
 *   node scripts/demo/seed-demo.mjs --dry-run      # 只生成 SQL 并报体积
 *
 * 连接参数走 PG* 环境变量（与 psql 一致）：
 *   PGHOST=127.0.0.1 PGPORT=5432 PGDATABASE=disasterguard_verify PGUSER=postgres PGPASSWORD=...
 * psql 可执行文件可用 PSQL 覆盖；否则按常见安装路径探测。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ARGS = new Set(process.argv.slice(2))
const PURGE_ONLY = ARGS.has('--purge')
const DRY_RUN = ARGS.has('--dry-run')

const PG = {
  host: process.env.PGHOST || '127.0.0.1',
  port: process.env.PGPORT || '5432',
  database: process.env.PGDATABASE || 'disasterguard',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || '',
}

/* ── psql 探测 ─────────────────────────────────────────────── */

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
  console.error('[seed:demo] 找不到 psql。请把 PostgreSQL 的 bin 目录加入 PATH，或用 PSQL=... 指定。')
  process.exit(2)
}

function runPsql(sql, { tuplesOnly = true, singleTransaction = true } = {}) {
  const args = ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', PG.database, '-v', 'ON_ERROR_STOP=1', '-X']
  if (tuplesOnly) args.push('-At')
  if (singleTransaction) args.push('-1')
  args.push('-f', '-')
  const result = spawnSync(PSQL, args, {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PGPASSWORD: PG.password, PGCLIENTENCODING: 'UTF8' },
  })
  if (result.status !== 0) {
    const detail = (result.stderr || result.error?.message || '').trim()
    throw new Error(`psql 执行失败：${detail.slice(0, 800)}`)
  }
  return (result.stdout || '').trim()
}

function query(sql) {
  return runPsql(sql, { tuplesOnly: true, singleTransaction: false })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/* ── 固定种子随机数（mulberry32）：每次生成同样的演示数据 ── */

function createRandom(seed) {
  let a = seed >>> 0
  return () => {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rand = createRandom(20261212)
const pick = (list) => list[Math.floor(rand() * list.length)]
const between = (min, max) => min + Math.floor(rand() * (max - min + 1))
/** 按权重取一项：`[[值, 权重], ...]` */
function weighted(entries) {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0)
  let roll = rand() * total
  for (const [value, weight] of entries) {
    roll -= weight
    if (roll <= 0) return value
  }
  return entries[entries.length - 1][0]
}

const pad = (n, width) => String(n).padStart(width, '0')
const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`
const CHONGQING = { lon: 106.55, lat: 29.56 }

/* ── 数据规模（验收口径） ──────────────────────────────────── */

const SCALE = {
  devices: 96, // 要求 60–120
  warnings: 480, // 要求 300–800 / 7 天
  metricDays: 7,
  metricHours: 7 * 24,
  todos: 40, // 覆盖 4 种状态（有偏：长头 + 稀疏尾）
  tasks: 40, // 巡检任务：待处理 18 / 执行中 12 / 已完成 8 / 超时 2
  aiResults: 60, // 要求 40–80
  retrains: 12, // 要求 12 批
}

const DEVICE_TYPES = [
  ['gnss', 'GNSS 位移站'],
  ['crack_meter', '裂缝计'],
  ['rain_gauge', '雨量计'],
  ['water_level', '水位计'],
  ['soil_moisture', '土壤含水率仪'],
  ['inclinometer', '倾角计'],
  ['weather_station', '气象站'],
  ['camera', '视频监控'],
]

const WARNING_LEVELS = ['红色预警', '橙色预警', '黄色预警', '蓝色预警']
const HAZARD_TYPES = ['landslide', 'collapse', 'debris_flow', 'flood', 'ground_fissure']

/* ── 生成 SQL ─────────────────────────────────────────────── */

/** 演示数据依赖的真实库编码（灾害点 / 管理员 / 预警规则）。查不到就给兜底值。 */
function readAnchors() {
  let hazards = []
  let ruleCodes = []
  let modelCodes = []
  let regions = []
  let adminId = 1
  try {
    hazards = query('SELECT hazard_code FROM hazard_point ORDER BY hazard_code LIMIT 20')
    ruleCodes = query("SELECT rule_code FROM warning_rule WHERE rule_code <> 'AI_COMPREHENSIVE' ORDER BY rule_code")
    // ai_analysis_result.model_name 的外键指向 ai_model.model_code，必须用编码不是中文名
    modelCodes = query('SELECT model_code FROM ai_model ORDER BY model_code')
    // inspection_task.region_code 有外键指向 region，必须用库里真实存在的编码
    regions = query('SELECT region_code FROM region ORDER BY region_code LIMIT 20')
    const admin = query("SELECT id FROM sys_user WHERE username = 'admin' LIMIT 1")
    if (admin[0]) adminId = Number(admin[0])
  } catch (err) {
    console.warn('[seed:demo] 读取锚点失败，使用兜底编码：', err.message.split('\n')[0])
  }
  return {
    hazards: hazards.length ? hazards : ['HZ-001', 'HZ-002', 'HZ-003', 'HZ-004', 'HZ-005'],
    ruleCodes: ruleCodes.length ? ruleCodes : ['R001', 'R003', 'R004', 'R005', 'R006'],
    modelCodes: modelCodes.length ? modelCodes : ['comprehensive'],
    regions: regions.length ? regions : ['500000'],
    adminId,
  }
}

/** 时间锚点取整点：同一小时内重跑，生成的时间序列完全一致。 */
function anchorHour() {
  const now = new Date()
  now.setMinutes(0, 0, 0)
  return now
}

const iso = (date) => date.toISOString().replace('Z', '+00:00')

/**
 * 在线矩阵 96×168：昼夜波动 + 3 段故障谷。
 * **故障谷必须落在最近 24h 内**（h=3~5 / 11~12 / 19~20），否则趋势图窗口里看不到凹陷，
 * 96 台设备会画成一条 93% 的直线 —— 有数据但没形状，等于白造。
 * 设备的 online_status 直接取 h=0 这一列，保证「指标带宽」与「在线率趋势」同一个口径。
 */
function buildPresence() {
  const anchor = anchorHour()
  const grid = []
  for (let d = 0; d < SCALE.devices; d += 1) {
    const row = []
    for (let h = 0; h < SCALE.metricHours; h += 1) {
      const hour = new Date(anchor.getTime() - h * 3600_000).getHours()
      let onlineProb = hour >= 8 && hour <= 20 ? 0.94 : hour >= 21 || hour <= 6 ? 0.62 : 0.82
      if ((h >= 3 && h <= 5) || (h >= 11 && h <= 12) || (h >= 19 && h <= 20)) {
        onlineProb = 0.35
      }
      row.push(rand() < onlineProb ? 1 : 0)
    }
    grid.push(row)
  }
  return grid
}

const PRESENCE = buildPresence()

/**
 * 设备类型按权重抽取（不是 i % 8 平均分）。
 *
 * 平均分会让地图图例「摄像头 12 / GNSS 12 / 雨量计 12 …」像尺子画的，
 * 一眼看出是生成的；真实台账永远是长头（摄像头最多）+ 稀疏尾（气象站最少的个位数）。
 * 权重写死在这里，配合固定种子，每次 seed 结果一致。
 */
const DEVICE_TYPE_WEIGHTS = [
  ['camera', 30],
  ['gnss', 22],
  ['crack_meter', 16],
  ['rain_gauge', 13],
  ['inclinometer', 8],
  ['water_level', 5],
  ['soil_moisture', 4],
  ['weather_station', 2],
]
const DEVICE_TYPE_LABEL = new Map(DEVICE_TYPES)

function buildDevices(anchors) {
  const rows = []
  for (let i = 0; i < SCALE.devices; i += 1) {
    const type = weighted(DEVICE_TYPE_WEIGHTS)
    const label = DEVICE_TYPE_LABEL.get(type) ?? type
    const code = `DM-DEV-${pad(i + 1, 3)}`
    const hazard = anchors.hazards[i % anchors.hazards.length]
    // 与指标矩阵 h=0 对齐：最后一小时有上报 = 在线，避免「指标带 92%、设备带 0」互相打脸
    const online = PRESENCE[i][0] === 1
    const battery = between(28, 100)
    const lon = (CHONGQING.lon + (rand() - 0.5) * 0.6).toFixed(6)
    const lat = (CHONGQING.lat + (rand() - 0.5) * 0.5).toFixed(6)
    // 在线设备的最近上报必须 <5 分钟，否则 DeviceOnlineChecker 会在 60s 内把它们打回离线
    const lastReport = new Date(Date.now() - between(0, online ? 2 : 900) * 60_000)
    rows.push(
      `(${sqlText(code)}, ${sqlText(`${label} ${pad(i + 1, 3)}`)}, ${sqlText(type)}, ${sqlText(hazard)}, ` +
        `${sqlText(online ? '在线' : '离线')}, ${battery}, ${sqlText(`${between(60, 99)}%`)}, ` +
        `${sqlText(iso(lastReport))}, ${sqlText(`演示点位 ${pad(i + 1, 3)}`)}, ${lon}, ${lat}, ` +
        `ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), 'demo')`,
    )
  }
  return (
    'INSERT INTO monitoring_device (device_code, device_name, device_type, hazard_code, online_status, ' +
    'battery_level, signal_level, last_report_at, install_location, longitude, latitude, geom, source) VALUES\n' +
    rows.join(',\n') +
    ';'
  )
}

/** 7 天 480 条预警：昼夜波动 + 3 次尖峰（演示趋势与热力都需要形状）。 */
function buildWarnings(anchors) {
  const anchor = anchorHour()
  const rows = []
  /** 尖峰：第 2 天 15 点、第 5 天 20 点、第 7 天 9 点各多堆一批 */
  const spikes = [
    { day: 1, hour: 15, extra: 36 },
    { day: 4, hour: 20, extra: 42 },
    { day: 6, hour: 9, extra: 30 },
  ]
  /**
   * 时间分布刻意拉到 200 天：只铺 7 天的话，数据分析页的「近 7 个月预警触发」
   * 只有最后一个月有值（0,0,0,0,0,0,593），趋势线会变成一根竖起来的棍子，
   * 看起来像造出来的。60% 落在最近一周（24h 主角图仍要有量），
   * 25% 在近两个月、15% 摊到半年前，形成「越近越密」的长尾。
   */
  for (let i = 0; i < SCALE.warnings; i += 1) {
    const day = weighted([
      [between(0, 6), 60],
      [between(7, 59), 25],
      [between(60, 199), 15],
    ])
    const hour = weighted([
      [between(0, 5), 0.4],
      [between(6, 9), 0.9],
      [between(10, 17), 1.0],
      [between(18, 22), 1.5],
      [23, 0.8],
    ])
    const at = new Date(anchor.getTime() - day * 24 * 3600_000 - (23 - hour) * 3600_000 - between(0, 59) * 60_000)
    const level = weighted([
      ['黄色预警', 45],
      ['橙色预警', 30],
      ['红色预警', 15],
      ['蓝色预警', 10],
    ])
    const status = weighted([
      ['待确认', 20],
      ['已确认', 10],
      ['处理中', 15],
      ['已关闭', 30],
      ['已解除', 25],
    ])
    const hazard = anchors.hazards[between(0, anchors.hazards.length - 1)]
    const rule = pick(anchors.ruleCodes)
    const hazardType = pick(HAZARD_TYPES)
    const confirmed = status !== '待确认'
    const dispatched = ['处理中', '已关闭', '已解除'].includes(status)
    const closed = ['已关闭', '已解除'].includes(status)
    const plus = (base, minutes) => iso(new Date(base.getTime() + minutes * 60_000))
    rows.push(
      `(${sqlText(`DM-W-${pad(i + 1, 4)}`)}, ${sqlText(rule)}, ${sqlText(hazard)}, ${sqlText(`演示预警 ${pad(i + 1, 4)}`)}, ` +
        `${sqlText(level)}, ${sqlText(String(between(60, 320)))}, ${sqlText(status)}, ${sqlText(iso(at))}, ` +
        `${confirmed ? sqlText(plus(at, between(3, 40))) : 'NULL'}, ` +
        `${dispatched ? sqlText(plus(at, between(45, 180))) : 'NULL'}, ` +
        `${closed ? sqlText(plus(at, between(240, 900))) : 'NULL'}, ` +
        `${sqlText(hazardType)}, ${between(1, 5)}, ${sqlText(iso(at))}, ${sqlText(iso(at))}, 'demo')`,
    )
  }
  // 尖峰批次：确定性递增，仅改变时间密度，不改注释里的口径
  for (const spike of spikes) {
    for (let k = 0; k < spike.extra; k += 1) {
      const at = new Date(anchor.getTime() - spike.day * 24 * 3600_000 - (23 - spike.hour) * 3600_000 - k * 60_000)
      rows.push(
        `(${sqlText(`DM-W-S${spike.day}-${pad(k + 1, 3)}`)}, ${sqlText(pick(anchors.ruleCodes))}, ` +
          `${sqlText(pick(anchors.hazards))}, ${sqlText(`演示尖峰预警 D${spike.day}-${pad(k + 1, 3)}`)}, ` +
          `${sqlText(pick(WARNING_LEVELS))}, ${sqlText(String(between(120, 360)))}, ${sqlText('待确认')}, ` +
          `${sqlText(iso(at))}, NULL, NULL, NULL, ${sqlText(pick(HAZARD_TYPES))}, 1, ${sqlText(iso(at))}, ${sqlText(iso(at))}, 'demo')`,
      )
    }
  }
  return (
    'INSERT INTO warning_event (warning_code, rule_code, hazard_code, title, warning_level, trigger_value, status, ' +
    'triggered_at, confirmed_at, dispatched_at, closed_at, hazard_type, occur_count, created_at, updated_at, source) VALUES\n' +
    rows.join(',\n') +
    ';'
  )
}

/** 7×24 完整指标：每小时一台设备一条 ONLINE 记录，昼夜在线率不同，含 3 段故障谷。 */
function buildMetrics(anchors) {
  const anchor = anchorHour()
  const statements = []
  let batch = []
  const flush = () => {
    if (!batch.length) return
    statements.push(
      'INSERT INTO device_metric (device_code, hazard_code, metric_code, value, recorded_at, raw_payload, source) VALUES\n' +
        batch.join(',\n') +
        ';',
    )
    batch = []
  }
  for (let d = 0; d < SCALE.devices; d += 1) {
    const code = `DM-DEV-${pad(d + 1, 3)}`
    const hazard = anchors.hazards[d % anchors.hazards.length]
    for (let h = 0; h < SCALE.metricHours; h += 1) {
      // 离线即「没有上报」：不为 0 值写行，否则趋势统计会把 0 也算成「在场」，
      // 在线率被拉成一条 92% 的直线（线上真实链路同理：断连设备不发数据）。
      if (PRESENCE[d][h] !== 1) {
        continue
      }
      const at = new Date(anchor.getTime() - h * 3600_000)
      batch.push(
        `(${sqlText(code)}, ${sqlText(hazard)}, 'ONLINE', 1, ${sqlText(iso(at))}, 'demo', 'demo')`,
      )
      if (batch.length >= 500) {
        flush()
      }
    }
  }
  flush()
  return statements.join('\n')
}

/** 待办 40 条，覆盖 PENDING / COMPLETED / CANCELLED / OVERDUE 四种状态。 */
function buildTodos(anchors) {
  /**
   * 有偏分布：40 = 待处理 18 / 已逾期 12 / 已完成 8 / 已取消 2。
   *
   * 12/12/8/8 那种「每条柱子差不多高」的分布一眼是测的；真实待办清单永远是
   * 长头（积压的待处理）+ 稀疏尾（取消的 2 条）。
   */
  const statuses = [
    ['PENDING', 18],
    ['OVERDUE', 12],
    ['COMPLETED', 8],
    ['CANCELLED', 2],
  ]
  /** 类型也要有偏：确认最多，应急处置最少，四类都有才能在左栏铺满 4 格。 */
  const todoTypes = () =>
    weighted([
      ['CONFIRMATION', 45],
      ['WARNING_DRAFT', 25],
      ['APPROVAL', 20],
      ['EMERGENCY_UPDATE', 10],
    ])
  /** 创建时间堆在最近 3 天的 5 个值班时段上，形成「一堆一堆」的起伏。 */
  const burstAt = () => {
    const anchor = anchorHour()
    const day = weighted([
      [0, 55],
      [1, 28],
      [2, 12],
      [3, 5],
    ])
    const hour = pick([8, 9, 10, 14, 15, 16, 20, 21])
    return new Date(anchor.getTime() - day * 24 * 3600_000 - (anchor.getHours() - hour) * 3600_000 - between(0, 59) * 60_000)
  }
  const rows = []
  let index = 0
  for (const [status, count] of statuses) {
    for (let i = 0; i < count; i += 1) {
      index += 1
      const priority = weighted([
        ['HIGH', 30],
        ['MEDIUM', 50],
        ['LOW', 20],
      ])
      const deadline = new Date(Date.now() + between(-48, 96) * 3600_000)
      const completedAt =
        status === 'COMPLETED' ? sqlText(iso(new Date(Date.now() - between(1, 72) * 3600_000))) : 'NULL'
      rows.push(
        `(${anchors.adminId}, ${sqlText(todoTypes())}, ${sqlText(`DM-W-${pad(index, 4)}`)}, ` +
          `${sqlText(`演示待办 ${pad(index, 2)}`)}, ${sqlText('演示数据集生成，用于待办状态分布')}, ${sqlText(priority)}, ` +
          `${sqlText(iso(deadline))}, ${sqlText(status)}, ${completedAt}, ${sqlText(iso(burstAt()))}, 'demo')`,
      )
    }
  }
  return (
    'INSERT INTO user_todo (user_id, todo_type, biz_id, title, description, priority, deadline, status, completed_at, created_at, source) VALUES\n' +
    rows.join(',\n') +
    ';'
  )
}

/**
 * 巡检任务 40 条：待处理 18 / 执行中 12 / 已完成 8 / 超时 2。
 *
 * 为什么也放进 demo：Workbench 的「今日任务 / 完成率」和 AI 任务页都读这张表，
 * 真实库只有 5 条（2 待处理 / 1 已完成 / 2 执行中），今天的「今日任务/完成率」就会显示 0。
 * start_time 压在最近 3 天的值班时段，制造堆积起伏；超时任务用「早于当前时间但未完成」表达。
 */
function buildTasks(anchors) {
  const buckets = [
    ['待处理', 18],
    ['执行中', 12],
    ['已完成', 8],
    ['超时', 2],
  ]
  const executors = ['张伟', '李娜', '王强', '赵敏', '陈刚', '周琳']
  const taskTypes = ['日常巡检', '加密巡检', '专项复测', '雨后核查']
  const anchor = anchorHour()
  const rows = []
  let index = 0
  for (const [status, count] of buckets) {
    for (let i = 0; i < count; i += 1) {
      index += 1
      const day = weighted([
        [0, 50],
        [1, 28],
        [2, 14],
        [3, 8],
      ])
      const hour = pick([8, 9, 10, 14, 15, 16, 20])
      const start = new Date(anchor.getTime() - day * 24 * 3600_000 - (anchor.getHours() - hour) * 3600_000 - between(0, 59) * 60_000)
      const due = new Date(start.getTime() + between(2, 8) * 3600_000)
      const progress = status === '已完成' ? 100 : status === '执行中' ? between(30, 85) : status === '超时' ? between(40, 90) : 0
      rows.push(
        `(${sqlText(`DM-T-${pad(index, 4)}`)}, ${sqlText(`${pick(taskTypes)} ${pad(index, 2)}`)}, ` +
          `${sqlText(pick(taskTypes))}, ${sqlText(pick(executors))}, ` +
          `${sqlText(anchors.hazards[index % anchors.hazards.length])}, ${sqlText(pick(anchors.regions))}, ` +
          `${sqlText(status)}, ${progress}, ${sqlText(iso(start))}, ${sqlText(iso(due))}, ${sqlText('演示数据集')}, 'demo')`,
      )
    }
  }
  /**
   * 历史任务：近 12 个月、全部已完成、越近越多。
   *
   * 只有本月的 40 条时，「月度巡检完成数」12 根柱子里 11 根是 0，
   * 看起来像画坏了；真实台账每个月都干活。这里补 96 条历史完成量，
   * 与本月 8 条已完成一起构成「前低后高」的自然曲线。
   */
  for (let i = 0; i < 96; i += 1) {
    index += 1
    const monthsAgo = weighted([
      [between(1, 2), 40],
      [between(3, 5), 30],
      [between(6, 8), 20],
      [between(9, 11), 10],
    ])
    const start = new Date(anchor.getTime() - monthsAgo * 30 * 24 * 3600_000 - between(0, 20) * 24 * 3600_000 - between(8, 17) * 3600_000)
    const due = new Date(start.getTime() + between(2, 8) * 3600_000)
    rows.push(
      `(${sqlText(`DM-T-${pad(index, 4)}`)}, ${sqlText(`历史巡检 ${pad(index, 2)}`)}, ` +
        `${sqlText(pick(taskTypes))}, ${sqlText(pick(executors))}, ` +
        `${sqlText(anchors.hazards[index % anchors.hazards.length])}, ${sqlText(pick(anchors.regions))}, ` +
        `${sqlText('已完成')}, 100, ${sqlText(iso(start))}, ${sqlText(iso(due))}, ${sqlText('演示数据集')}, 'demo')`,
    )
  }
  return (
    'INSERT INTO inspection_task (task_code, name, task_type, executor, hazard_code, region_code, status, ' +
    'progress, start_time, due_time, created_by, source) VALUES\n' +
    rows.join(',\n') +
    ';'
  )
}

/** AI 分析结果 60 条（30 灾害点 + 30 预警），只求条数与分档，不求语义。 */
function buildAiResults(anchors) {
  const rows = []
  for (let i = 0; i < SCALE.aiResults; i += 1) {
    const isHazard = i % 2 === 0
    const code = isHazard
      ? anchors.hazards[(i / 2) % anchors.hazards.length]
      : `DM-W-${pad(i + 1, 4)}`
    const score = between(45, 98)
    const payload = JSON.stringify({ riskScore: score, level: score >= 85 ? 'CRITICAL' : score >= 70 ? 'HIGH' : 'MEDIUM' })
    const at = new Date(Date.now() - between(0, 6) * 24 * 3600_000 - between(0, 23) * 3600_000)
    rows.push(
      `(${sqlText(isHazard ? 'HAZARD' : 'WARNING')}, ${sqlText(code)}, ${sqlText(pick(anchors.modelCodes))}, ` +
        `${sqlText(payload)}, ${(0.6 + rand() * 0.39).toFixed(3)}, ${sqlText(iso(at))}, 'demo')`,
    )
  }
  return (
    'INSERT INTO ai_analysis_result (business_type, business_code, model_name, result_json, confidence, created_at, source) VALUES\n' +
    rows.join(',\n') +
    ';'
  )
}

/** 训练记录 12 批：让「近 7d 训练吞吐」有真实数据源。 */
function buildRetrains(anchors) {
  const rows = []
  const anchor = anchorHour()
  for (let i = 0; i < SCALE.retrains; i += 1) {
    const started = new Date(anchor.getTime() - (SCALE.retrains - i) * 12 * 3600_000)
    const finished = new Date(started.getTime() + between(40, 150) * 60_000)
    const metrics = JSON.stringify({ auc: (0.82 + rand() * 0.12).toFixed(3), loss: (0.08 + rand() * 0.1).toFixed(3) })
    rows.push(
      `(${sqlText(pick(anchors.modelCodes))}, ${sqlText('定时重训（演示）')}, ${sqlText(`v1.${i}`)}, ${sqlText(`v1.${i + 1}`)}, ` +
        `${sqlText('SUCCESS')}, ${sqlText(metrics)}, ${sqlText(iso(started))}, ${sqlText(iso(finished))}, 'demo')`,
    )
  }
  return (
    'INSERT INTO retrain_record (model_id, trigger_reason, old_version, new_version, status, metrics, started_at, finished_at, source) VALUES\n' +
    rows.join(',\n') +
    ';'
  )
}

/* ── 组装 ─────────────────────────────────────────────────── */

const DEMO_TABLES = [
  'monitoring_device',
  'warning_event',
  'device_metric',
  'user_todo',
  'inspection_task',
  'ai_analysis_result',
  'retrain_record',
]
/** 允许 `source='demo'` 的表；缺列的库先补列（schema.sql 已含，老库靠这里补齐）。 */
const NEEDS_SOURCE_COLUMN = [
  'monitoring_device',
  'device_metric',
  'user_todo',
  'inspection_task',
  'ai_analysis_result',
  'retrain_record',
]

const ALTER = NEEDS_SOURCE_COLUMN.map(
  (table) => `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS source VARCHAR(32);`,
).join('\n')

/** 删除顺序：先子表后主表，避免外键挡住。 */
const PURGE = [
  "DELETE FROM device_metric WHERE source = 'demo';",
  "DELETE FROM warning_event WHERE source = 'demo';",
  "DELETE FROM ai_analysis_result WHERE source = 'demo';",
  "DELETE FROM retrain_record WHERE source = 'demo';",
  "DELETE FROM user_todo WHERE source = 'demo';",
  "DELETE FROM inspection_task WHERE source = 'demo';",
  "DELETE FROM monitoring_device WHERE source = 'demo';",
].join('\n')

const anchors = readAnchors()
const parts = [ALTER, PURGE]
if (!PURGE_ONLY) {
  parts.push(
    buildDevices(anchors),
    buildWarnings(anchors),
    buildMetrics(anchors),
    buildTasks(anchors),
    buildTodos(anchors),
    buildAiResults(anchors),
    buildRetrains(anchors),
  )
}
const sql = parts.join('\n')

if (DRY_RUN) {
  console.log(
    `[seed:demo] dry-run：${PURGE_ONLY ? '仅清除' : '写入'} SQL ${(Buffer.byteLength(sql) / 1024).toFixed(1)} kB，未执行。`,
  )
  process.exit(0)
}

try {
  runPsql(sql)
} catch (err) {
  console.error(`[seed:demo] 失败：${err.message}`)
  process.exit(1)
}

const counts = query(
  DEMO_TABLES.map((table) => `SELECT '${table}=' || count(*) FROM ${table} WHERE source = 'demo'`).join(';\n'),
)
console.log(`[seed:demo] ${PURGE_ONLY ? '已清除' : '已写入'}（库 ${PG.database}@${PG.host}:${PG.port}）：`)
for (const line of counts) console.log(`  ${line}`)
if (!PURGE_ONLY) {
  // 基准快照：data:freshness 用它判断「演示中途在线数是否被别的进程改过」。
  // 只记在线数（seed 决定的值），不记时间戳以外的派生量。
  const baselineRows = query(
    `SELECT count(*) FROM monitoring_device WHERE source = 'demo' AND online_status = '在线';` +
      `SELECT count(*) FROM monitoring_device WHERE source = 'demo';`,
  )
  const online = Number(String(baselineRows[0] ?? '0').trim()) || 0
  const total = Number(String(baselineRows[1] ?? '0').trim()) || 0
  const baselineFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '.demo-baseline.json')
  fs.writeFileSync(
    baselineFile,
    JSON.stringify({ seededAt: new Date().toISOString(), online, total, database: PG.database }, null, 2) + '\n',
  )
  console.log(`  基准：在线 ${online}/${total}（写入 ${path.basename(baselineFile)}）`)
  console.log('  提示：这些行 source=demo，prod profile 启动会被 DemoDataGuard 拒绝；--purge 可一键清除。')
}
