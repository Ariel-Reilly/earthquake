#!/usr/bin/env node
/**
 * warning-fixture-server.mjs —— §4 截图专用 mock fixture（非生产代码）
 * 仅用于让 WarningsPage 在截图时渲染出真实列表行；不接入页面、不改业务行为。
 *
 * ⚠️ 2026-12-11 起：**不再模拟 /api/system/health 与 /api/auth/login**（一律 404）。
 * 原因：这两个端点曾让它能在 `GET /api/system/health` 上冒充真后端，导致
 * 「后端实际启动失败（Port 8080 already in use）」时把 fixture 数据当成真库，
 * 截图与结论全部失真（详见 reports/phase12-role-guard.md §环境辨识踩坑）。
 * 所有响应现在带 `X-DG-Fixture: 1`，任何脚本都可据此拒绝在替身上做真库核验。
 */
import http from 'node:http'

/**
 * B1 两页（Analytics / Workbench）的夹具开关：
 *   DG_FIXTURE=data   —— 真实库形状的正常数据（默认）
 *   DG_FIXTURE=empty  —— 全零/空数组，用来证明「数据不足时走空态，不画假线」
 * 两套都只用于截图与闸门，不影响生产；响应头仍带 X-DG-Fixture: 1。
 */
const FIXTURE_MODES = new Set(['data', 'demo', 'empty'])
const FIXTURE_MODE = FIXTURE_MODES.has(process.env.DG_FIXTURE) ? process.env.DG_FIXTURE : 'data'

const WARNINGS = [
  { id: 1, bizNo: 'W-20261211-001', hazardCode: 'HZ-001', level: '红色预警', title: '青龙坡滑坡隐患点', desc: '位移速率连续 3 小时超过阈值', point: '青龙坡 · 龙安镇', status: '待确认', time: '10:42', updatedAt: '2026-12-11T10:42:00+08:00', hazardId: 1 },
  { id: 2, bizNo: 'W-20261211-002', hazardCode: 'HZ-004', level: '橙色预警', title: '云台山地裂缝', desc: '倾角变化达到关注值', point: '云台山 · 清河镇', status: '待确认', time: '09:15', updatedAt: '2026-12-11T09:15:00+08:00', hazardId: 4 },
  { id: 3, bizNo: 'W-20261211-003', hazardCode: 'HZ-007', level: '黄色预警', title: '马家湾 ground subsidence', desc: '沉降速率接近橙色阈值', point: '马家湾 · 河西镇', status: '已确认', time: '08:30', updatedAt: '2026-12-11T08:30:00+08:00', hazardId: 7 },
  { id: 4, bizNo: 'W-20261211-004', hazardCode: 'HZ-009', level: '蓝色提醒', title: 'bernoulli 崩塌监测点', desc: '裂缝宽度小幅增长', point: '石门坎 · 北山镇', status: '待确认', time: '07:50', updatedAt: '2026-12-11T07:50:00+08:00', hazardId: 9 },
]
// 设备页截图 + §13 viewport-lock 闸门共用：12 行保证 1440×900 下列表卡真实溢出，
// 才能断言「恰好 1 个实际溢出的 overflow-y:auto 容器」。弹窗 fixture 故意不提供，
// 保持默认不可见（不计入页面预算）。
const DEVICES = [
  { id: 101, code: 'GW-001', name: '青龙坡网关', type: '网关', state: '在线', battery: 92, signal: 86, location: '青龙坡' },
  { id: 102, code: 'CAM-014', name: '云台山摄像头', type: '摄像头', state: '在线', battery: 74, signal: 72, location: '云台山' },
  { id: 103, code: 'SEN-027', name: '马家湾位移传感器', type: '传感器', state: '离线', battery: 31, signal: 24, location: '马家湾' },
  { id: 104, code: 'GW-009', name: '石门坎基站', type: '基站', state: '在线', battery: 58, signal: 61, location: '石门坎' },
  { id: 105, code: 'GW-010', name: '龙安镇网关', type: '网关', state: '在线', battery: 81, signal: 77, location: '龙安镇' },
  { id: 106, code: 'CAM-015', name: '双河口摄像头', type: '摄像头', state: '在线', battery: 66, signal: 69, location: '双河口' },
  { id: 107, code: 'SEN-028', name: '梯子岩位移传感器', type: '传感器', state: '离线', battery: 22, signal: 18, location: '梯子岩' },
  { id: 108, code: 'GW-011', name: '白沙基站', type: '基站', state: '在线', battery: 63, signal: 74, location: '白沙' },
  { id: 109, code: 'CAM-016', name: '长岭摄像头', type: '摄像头', state: '在线', battery: 88, signal: 82, location: '长岭' },
  { id: 110, code: 'SEN-029', name: '红岩位移传感器', type: '传感器', state: '在线', battery: 48, signal: 51, location: '红岩' },
  { id: 111, code: 'GW-012', name: '黄土坡网关', type: '网关', state: '离线', battery: 17, signal: 12, location: '黄土坡' },
  { id: 112, code: 'CAM-017', name: '清溪摄像头', type: '摄像头', state: '在线', battery: 79, signal: 73, location: '清溪' },
]
// §13.5 长数据夹具：SEN-027（排序后默认选中的 CRITICAL 设备）挂 20 条研判记录，
// 用来验证「详情区字段上限 8 行」——固定层不被撑开、详情区不裁切、超出部分进覆盖层。
const LONG_REASONING = Array.from(
  { length: 20 },
  (_, i) => `异常 ${i + 1}：位移速率连续 ${i + 2} 次采样越过阈值（${(0.4 + i * 0.07).toFixed(2)} mm/h），触发${i % 2 ? '橙色' : '红色'}预警`,
)
const DEVICE_AI = DEVICES.map((d, i) => ({
  deviceCode: d.code,
  healthLevel: ['HEALTHY', 'ATTENTION', 'CRITICAL', 'WARN'][i % 4],
  healthScore: Number((92 - i * 3.4).toFixed(1)),
  anomalyScore: 8 + i * 5,
  forecastRisk: 12 + i * 4,
  // GW-012（CRITICAL 中 AI 分最低）排序后是默认选中项，长数据挂它才能被真实渲染
  reasoning: d.code === 'GW-012' ? LONG_REASONING : [`采样波动略高于基线（${i + 1} 条）`, '电池衰减曲线正常'],
  suggestedActions: d.code === 'GW-012' ? ['复核位移基线并重采集', '派发一次现场巡检'] : ['保持观察'],
  analyzedAt: '2026-12-11T10:35:00+08:00',
}))
// riskLevel 与后端 ComprehensiveAnalysisResult 一致：LOW / MEDIUM / HIGH / CRITICAL
// （旧夹具写的是中文「严重/高/中/低」，页面按英文档位映射 → 4 条全被显示成「低」，已纠正）
const AI = [
  { hazardCode: 'HZ-001', riskScore: 92.4, riskLevel: 'CRITICAL' },
  { hazardCode: 'HZ-004', riskScore: 76.8, riskLevel: 'HIGH' },
  { hazardCode: 'HZ-007', riskScore: 58.2, riskLevel: 'MEDIUM' },
  { hazardCode: 'HZ-009', riskScore: 41.5, riskLevel: 'LOW' },
]

const send = (res, data, status = 200) => {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    // 身份标记：任何「真库核验」脚本看到这个头都必须拒绝，不许把替身当真后端
    'X-DG-Fixture': '1',
  })
  res.end(JSON.stringify({ code: 0, data, message: 'ok' }))
}

/* ─────────── B1 两页夹具（形状与后端 DTO 完全一致）───────────
   Analytics：DashboardService.chartData() 的 ChartData + 分析页用到的
   hazardPoints / overviewStats；真库空表时后端也会返回全 0 序列 → 前端落空态。
   Workbench：/api/todo/status-stats 是新端点，真库只有 PENDING 一类（单值），
   demo 库四类（分类条）；/api/tasks/stats 带 range=today|week。 */
const ANALYTICS_HAZARD_POINTS = [
  { id: 'HZ-001', name: '青龙坡滑坡隐患点', owner: '龙安镇', level: '高风险', status: '监测中' },
  { id: 'HZ-004', name: '云台山地裂缝', owner: '清河镇', level: '高风险', status: '监测中' },
  { id: 'HZ-007', name: '马家湾地面沉降', owner: '河西镇', level: '关注', status: '监测中' },
  { id: 'HZ-009', name: '石门坎崩塌监测点', owner: '北山镇', level: '关注', status: '已复核' },
]
const ANALYTICS_CHARTS = {
  // 近 7 个月预警触发数（全 0 = 真库无数据 → 前端必须走空态）
  riskTrend: [2, 3, 1, 5, 4, 6, 3],
  monthlyInspection: [8, 10, 9, 12, 11, 14, 13, 15, 12, 16, 14, 17],
  warningType: [
    { label: '红色预警', value: 3, color: '#e27d5b' },
    { label: '橙色预警', value: 5, color: '#d7a546' },
    { label: '黄色预警', value: 8, color: '#5db486' },
    { label: '蓝色提醒', value: 6, color: '#658fc1' },
  ],
  deviceTrend: [120, 132, 118, 141, 150, 138, 146, 152, 149, 161, 158, 166],
  heatmap: [
    { region: '龙安镇', intensity: 88, risk: '高' },
    { region: '清河镇', intensity: 62, risk: '中' },
    { region: '河西镇', intensity: 45, risk: '中' },
    { region: '北山镇', intensity: 22, risk: '低' },
  ],
  riskZones: [
    { name: '龙安镇', level: '高', count: 2, x: 10, y: 10, width: 40, height: 22, color: '#e27d5b' },
    { name: '清河镇', level: '高', count: 1, x: 50, y: 10, width: 40, height: 22, color: '#d7a546' },
    { name: '河西镇', level: '中', count: 1, x: 10, y: 36, width: 40, height: 22, color: '#5db486' },
  ],
}
const EMPTY_CHARTS = {
  riskTrend: [0, 0, 0, 0, 0, 0, 0],
  monthlyInspection: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  warningType: [],
  deviceTrend: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  heatmap: [],
  riskZones: [],
}
const TODO_BY_STATUS = {
  data: { total: 4, byStatus: { PENDING: 4 } }, // 真库口径：只有一类 → 单值主角
  demo: { total: 40, byStatus: { PENDING: 12, COMPLETED: 12, CANCELLED: 8, OVERDUE: 8 } },
  empty: { total: 0, byStatus: {} },
}
const TASKS_TODAY = [
  { id: 1, name: '青龙坡日巡', type: '日常巡检', owner: '张伟', status: '已完成', due: '10:30', startTime: new Date().toISOString() },
  { id: 2, name: '云台山雨后加密巡查', type: '加密巡检', owner: '李娜', status: '进行中', due: '14:00', startTime: new Date().toISOString() },
  { id: 3, name: '马家湾位移复测', type: '专项复测', owner: '王强', status: '待处理', due: '16:30', startTime: new Date().toISOString() },
]

http
  .createServer((req, res) => {
    // 处理 CORS 预检：httpClient 带 Content-Type/X-Request-Id 会触发 OPTIONS
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Private-Network': 'true',
      })
      return res.end()
    }
    const u = new URL(req.url, 'http://127.0.0.1:8080')
    // 冒充通道已封死：健康检查与登录一律 404，任何脚本都无法再把 fixture 当后端。
    if (u.pathname === '/api/system/health' || u.pathname === '/api/auth/login') {
      return send(res, null, 404)
    }
    if (u.pathname === '/api/warnings')
      return send(res, { records: WARNINGS, total: WARNINGS.length, page: 1, size: 50, pages: 1 })
    if (u.pathname === '/api/devices')
      return send(res, { list: DEVICES, records: DEVICES, total: DEVICES.length, page: 1, size: 10, pages: 1 })
    if (u.pathname === '/api/ai/device-health/all') return send(res, DEVICE_AI)
    // DevicesPage 主角图（24h 在线率）——后端 GET /api/dashboard/devices/online-trend 已实现，
    // 这里是测试替身：形状与后端一致，供截图与闸门在无数据库环境下复现。
    // 设备在线率趋势：形状与后端 OnlineTrend 完全一致（{ hours, source, points[] }），
    // 让前端走真实解包路径；这里是测试替身，不是生产兜底 —— 后端未接时前端会显式报错。
    if (u.pathname === '/api/dashboard/devices/online-trend') {
      const total = DEVICES.length
      const now = new Date()
      const end = new Date(now.getTime())
      end.setMinutes(0, 0, 0)
      // 末点必须等于「当前在线数」，否则主角图与上方指标带会互相打脸（100% vs 9/12）
      const onlineNow = DEVICES.filter((d) => d.state === '在线').length
      const points = Array.from({ length: 24 }, (_, i) => {
        const at = new Date(end.getTime() - (23 - i) * 3600 * 1000)
        const raw = onlineNow + Math.round(1.2 * Math.sin(i / 3.1)) - (i >= 13 && i <= 15 ? 2 : 0)
        const onlineCount = i === 23 ? onlineNow : Math.min(total, Math.max(0, raw))
        return {
          at: at.toISOString(),
          hour: at.getHours(),
          onlineCount,
          totalDevices: total,
          onlineRate: Number(((onlineCount / total) * 100).toFixed(1)),
        }
      })
      return send(res, { hours: 24, source: 'metrics', points })
    }
    if (u.pathname === '/api/ai/comprehensive-analysis' || u.pathname === '/api/ai/comprehensive-analysis/all') {
      // 空态模式下 AI 评分也没有：让整页进入「无数据」而不是一半有数一半空
      return send(res, FIXTURE_MODE === 'empty' ? [] : AI)
    }
    // ── B1：Analytics 页 ──
    if (u.pathname === '/api/dashboard/analytics') {
      const empty = FIXTURE_MODE === 'empty'
      return send(res, {
        hazardPoints: empty ? [] : ANALYTICS_HAZARD_POINTS,
        overviewStats: [],
        charts: empty ? EMPTY_CHARTS : ANALYTICS_CHARTS,
      })
    }
    // ── B1：Workbench 页 ──
    if (u.pathname === '/api/todo/status-stats') return send(res, TODO_BY_STATUS[FIXTURE_MODE])
    if (u.pathname === '/api/todo/summary') {
      if (FIXTURE_MODE === 'empty') {
        return send(res, { confirmation: 0, approval: 0, pendingWarnings: 0, openEmergency: 0 })
      }
      return send(res, { confirmation: 2, approval: 1, pendingWarnings: 3, openEmergency: 0 })
    }
    if (u.pathname === '/api/tasks/stats') {
      const range = u.searchParams.get('range') || 'all'
      if (FIXTURE_MODE === 'empty') {
        return send(res, { range, total: 0, pending: 0, inProgress: 0, done: 0, byStatus: {} })
      }
      if (range === 'week') {
        return send(res, {
          range, total: 17, pending: 4, inProgress: 3, done: 10,
          byStatus: { 待处理: 4, 进行中: 3, 已完成: 10 },
        })
      }
      if (range === 'today') {
        return send(res, {
          range, total: 3, pending: 1, inProgress: 1, done: 1,
          byStatus: { 待处理: 1, 进行中: 1, 已完成: 1 },
        })
      }
      return send(res, {
        range: 'all', total: 42, pending: 9, inProgress: 6, done: 27,
        byStatus: { 待处理: 9, 进行中: 6, 已完成: 27 },
      })
    }
    if (u.pathname === '/api/tasks') {
      const list = FIXTURE_MODE === 'empty' ? [] : TASKS_TODAY
      return send(res, { list, records: list, total: list.length, page: 1, size: 200, pages: 1 })
    }
    // AI 巡检报告：形状与 AnalyticsController.inspectionReport 一致。
    // 真后端该接口同样标注 synthetic=true（指标由查询参数确定性生成，不是真实巡检统计），
    // 夹具照抄这个标注，避免截图里把模拟值当运营指标。
    if (u.pathname === '/api/analytics/inspection-report') {
      const days = Number(u.searchParams.get('days') || 7)
      const n = Math.min(Math.max(days, 1), 30)
      const trend = Array.from({ length: n }, (_, i) => Math.round(62 + (i / Math.max(n - 1, 1)) * 26))
      return send(res, {
        days: n,
        coverage: FIXTURE_MODE === 'empty' ? null : 88,
        discoveredEvents: FIXTURE_MODE === 'empty' ? null : 14,
        falsePositiveRate: FIXTURE_MODE === 'empty' ? null : 6.2,
        missRate: FIXTURE_MODE === 'empty' ? null : 3.1,
        coverageTrend: FIXTURE_MODE === 'empty' ? [] : trend,
        stackedBars: FIXTURE_MODE === 'empty' ? [] : Array.from({ length: 6 }, (_, i) => ({ fp: 8 - i, miss: 5 - i })),
        modelF1: FIXTURE_MODE === 'empty'
          ? null
          : {
              xgboost: [0.78, 0.8, 0.79, 0.81, 0.82, 0.83, 0.84, 0.85],
              lstm: [0.71, 0.72, 0.74, 0.73, 0.75, 0.76, 0.76, 0.77],
              yolo: [0.82, 0.83, 0.82, 0.84, 0.85, 0.85, 0.86, 0.87],
            },
        matrix: FIXTURE_MODE === 'empty' ? null : [[94, 8, 4], [6, 88, 10], [2, 6, 93]],
        synthetic: true,
        dataSource: 'SIMULATED',
        note: '后端当前未接入真实巡检统计，以下指标为按查询参数生成的演示数据',
      })
    }
    if (u.pathname === '/api/system/monitor')
      return send(res, {
        apiCalls24h: { total: 128430, failed: 12, successRate: 99.99, available: true },
        cpuUsage: 34.2,
        memoryUsage: 58.7,
        storage: {
          available: true,
          pg: { used: 42, total: 100 },
          td: { used: 18, total: 50 },
          minio: { used: 7, total: 20 },
        },
        trends: {
          available: true,
          cpu: [30, 35, 28, 42, 38, 33, 36],
          mem: [55, 58, 57, 60, 59, 58, 59],
          gpu: [22, 25, 24, 28, 26, 23, 24],
        },
        services: [],
        alerts: [],
      })
    if (u.pathname.startsWith('/api/client-errors')) return send(res, { items: [], total: 0 })
    return send(res, [])
  })
  .listen(8080, '127.0.0.1', () => console.log(`fixture :8080 ready (Vite /api proxy target, mode=${FIXTURE_MODE})`))
