/**
 * KPI 全量口径契约（本轮「KPI 全量口径」修复）。
 *
 * 背景：指标带此前用分页列表数组做计数（devices.value.filter(s=>s.state==='在线').length），
 * 分页 size=10 时全库 96 台设备被显示成「在线 5 / 离线 5」。本轮后端补全量统计接口，
 * 前端指标带一律取该接口。这里锁三件事：
 *   1. getDeviceStats / getWarningStats 的返回值规范化正确（total/online/offline / pending/byStatus）。
 *   2. 全量统计与分页列表是两套口径：stats 返回的是全库，不随分页 size 变化。
 *   3. 源码契约：页面不得再用「分页数组 filter(...).length」做指标带在线/离线计数（防漂移）。
 */
/* global process */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const http = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('../services/_architecture/core/httpClient.js', () => ({
  request: http.request,
  downloadFile: vi.fn(),
}))

vi.mock('../services/_architecture/core/runtime.js', () => ({
  getUseBackend: () => true,
  isBackendRuntime: () => true,
  getRuntimeMode: () => 'backend',
  initBackendMode: vi.fn(),
  requireBackend: vi.fn(),
  subscribeRuntime: () => () => {},
  API_BASE: '/api',
}))

const { dashboardApi } = await import('../services/dashboardApi.js')

beforeEach(() => {
  http.request.mockReset()
})

describe('getDeviceStats 规范化（全量口径）', () => {
  it('后端返回 {total,online,offline} 时原样归一', async () => {
    http.request.mockResolvedValue({ total: 96, online: 65, offline: 31 })
    const stats = await dashboardApi.getDeviceStats()
    expect(stats).toEqual({ total: 96, online: 65, offline: 31 })
    expect(http.request).toHaveBeenCalledWith('/devices/stats')
  })

  it('后端漏 offline 时按 total-online 补全（不依赖后端给全三字段）', async () => {
    http.request.mockResolvedValue({ total: 96, online: 65 })
    const stats = await dashboardApi.getDeviceStats()
    expect(stats).toEqual({ total: 96, online: 65, offline: 31 })
  })

  it('字段为字符串时转数字，且缺省归零不抛 NaN', async () => {
    http.request.mockResolvedValue({ total: '96', online: '65' })
    const stats = await dashboardApi.getDeviceStats()
    expect(stats).toEqual({ total: 96, online: 65, offline: 31 })
  })
})

describe('getWarningStats 规范化（全量口径）', () => {
  it('透传后端 stats（pending / byStatus）', async () => {
    const raw = { pending: 12, total: 588, byStatus: { 已确认: 8, 处理中: 3 }, byLevel: {} }
    http.request.mockResolvedValue(raw)
    const stats = await dashboardApi.getWarningStats()
    expect(stats).toEqual(raw)
    expect(http.request).toHaveBeenCalledWith('/warnings/stats')
  })
})

describe('全量统计与分页列表解耦（分页 size 变化不影响统计）', () => {
  it('getDeviceStats 不接收 page/size，返回恒为全库（与分页列表 total 一致）', async () => {
    // 分页列表：size=10 时 total 仍是 96（后端 PageResponse.total 是全库总数）
    http.request.mockImplementation((url) => {
      if (url.includes('/devices/stats')) {
        return Promise.resolve({ total: 96, online: 65, offline: 31 })
      }
      return Promise.resolve({ records: [{ id: 1 }], total: 96, page: 1, size: 10, pages: 10 })
    })
    const stats = await dashboardApi.getDeviceStats()
    const page = await dashboardApi.getDevices({ page: 1, size: 10 })
    // 全量统计 = 分页 total（96），而不是分页 records.length（1）
    expect(stats.total).toBe(96)
    expect(stats.total).toBe(page.total)
    expect(stats.total).not.toBe(page.list.length)
  })
})

describe('源码契约：指标带不得再用分页数组做在线/离线计数', () => {
  const readSource = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8')

  it('DevicesPage 在线/离线计数来自 deviceStats，而非 devices.value.filter(state)', () => {
    const src = readSource('src/views/device/DevicesPage.vue')
    // 禁止旧写法：对分页列表按 state 过滤取长度
    expect(src).not.toMatch(
      /devices\.value\.filter\(\(item\) => item\.state === ['"]在线['"]\)\.length/
    )
    expect(src).not.toMatch(
      /devices\.value\.filter\(\(item\) => item\.state === ['"]离线['"]\)\.length/
    )
    // 必须取全量统计接口
    expect(src).toContain('getDeviceStats')
    expect(src).toContain('deviceStats.value.online')
  })

  it('WarningsPage 指标带「未闭环」优先取 warningStats.pending', () => {
    const src = readSource('src/views/warning/WarningsPage.vue')
    expect(src).toContain('getWarningStats')
    expect(src).toContain('stats?.pending')
  })

  it('OverviewPage 设备在线/离线取 deviceStats 全量，而非 size=200 截断数组', () => {
    const src = readSource('src/views/OverviewPage.vue')
    expect(src).toContain('deviceStats.value.total')
    expect(src).toContain('getDeviceStats')
  })
})
