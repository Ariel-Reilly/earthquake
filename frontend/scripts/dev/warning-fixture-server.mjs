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
const AI = [
  { hazardCode: 'HZ-001', riskScore: 92.4, riskLevel: '严重' },
  { hazardCode: 'HZ-004', riskScore: 76.8, riskLevel: '高' },
  { hazardCode: 'HZ-007', riskScore: 58.2, riskLevel: '中' },
  { hazardCode: 'HZ-009', riskScore: 41.5, riskLevel: '低' },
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
    if (u.pathname === '/api/ai/comprehensive-analysis') return send(res, AI)
    if (u.pathname === '/api/ai/comprehensive-analysis/all') return send(res, AI)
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
  .listen(8080, '127.0.0.1', () => console.log('fixture :8080 ready (Vite /api proxy target)'))
