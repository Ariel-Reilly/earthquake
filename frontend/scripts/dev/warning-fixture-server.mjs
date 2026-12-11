#!/usr/bin/env node
/**
 * warning-fixture-server.mjs —— §4 截图专用 mock fixture（非生产代码）
 * 仅用于让 WarningsPage 在截图时渲染出真实列表行；不接入页面、不改业务行为。
 * 监听 5188，返回 httpClient 约定的 { code: 0, data } 信封。
 */
import http from 'node:http'

const WARNINGS = [
  { id: 1, bizNo: 'W-20261211-001', hazardCode: 'HZ-001', level: '红色预警', title: '青龙坡滑坡隐患点', desc: '位移速率连续 3 小时超过阈值', point: '青龙坡 · 龙安镇', status: '待确认', time: '10:42', updatedAt: '2026-12-11T10:42:00+08:00', hazardId: 1 },
  { id: 2, bizNo: 'W-20261211-002', hazardCode: 'HZ-004', level: '橙色预警', title: '云台山地裂缝', desc: '倾角变化达到关注值', point: '云台山 · 清河镇', status: '待确认', time: '09:15', updatedAt: '2026-12-11T09:15:00+08:00', hazardId: 4 },
  { id: 3, bizNo: 'W-20261211-003', hazardCode: 'HZ-007', level: '黄色预警', title: '马家湾 ground subsidence', desc: '沉降速率接近橙色阈值', point: '马家湾 · 河西镇', status: '已确认', time: '08:30', updatedAt: '2026-12-11T08:30:00+08:00', hazardId: 7 },
  { id: 4, bizNo: 'W-20261211-004', hazardCode: 'HZ-009', level: '蓝色提醒', title: 'bernoulli 崩塌监测点', desc: '裂缝宽度小幅增长', point: '石门坎 · 北山镇', status: '待确认', time: '07:50', updatedAt: '2026-12-11T07:50:00+08:00', hazardId: 9 },
]
const AI = [
  { hazardCode: 'HZ-001', riskScore: 92.4, riskLevel: '严重' },
  { hazardCode: 'HZ-004', riskScore: 76.8, riskLevel: '高' },
  { hazardCode: 'HZ-007', riskScore: 58.2, riskLevel: '中' },
  { hazardCode: 'HZ-009', riskScore: 41.5, riskLevel: '低' },
]

const send = (res, data) => {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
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
    if (u.pathname === '/api/system/health') return send(res, { status: 'UP' })
    if (u.pathname === '/api/warnings')
      return send(res, { records: WARNINGS, total: WARNINGS.length, page: 1, size: 50, pages: 1 })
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
