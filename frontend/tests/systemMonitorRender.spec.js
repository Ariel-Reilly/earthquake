// @vitest-environment jsdom
/**
 * 系统监控页渲染断言。
 *
 * 背景：文案清理时删掉了 6 处说明（「后端暂未提供接口调用统计 / 存储统计」×5、
 * 「趋势需时间序列采样」×2）。删文字之后必须保证**卡片本身还在**、缺失值仍用
 * `—` 表达 —— 否则删掉的就是"卡片内容"，而不是"解释文字"。
 *
 * 同时锁住新增的「前端错误」区块：它必须按数据条件渲染（有错误才出现），
 * 不能变成常驻的空面板。
 */
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSystemMonitor: vi.fn(),
  getClientErrorSummary: vi.fn(),
}))

vi.mock('../src/services/dashboardApi', () => ({
  dashboardApi: {
    getSystemMonitor: mocks.getSystemMonitor,
    getClientErrorSummary: mocks.getClientErrorSummary,
  },
}))

// 骨架屏有 280ms 最短展示时间，测试里去掉等待
vi.mock('../src/utils/uiTiming', () => ({
  waitForSkeleton: () => Promise.resolve(),
}))

import SystemMonitorPage from '../src/views/system/SystemMonitorPage.vue'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const mountPage = () =>
  mount(SystemMonitorPage, {
    global: {
      stubs: {
        SystemMonitorSkeleton: true,
      },
    },
  })

/** 后端完整返回。 */
const fullPayload = {
  services: [{ name: 'postgres', state: 'UP', latencyMs: 3 }],
  memoryUsage: 41.2,
  cpuUsage: 12.5,
  apiCalls24h: { total: 1200, failed: 3, successRate: 99.75, available: true },
  storage: {
    available: true,
    pg: { used: 12, total: 100 },
    td: { used: 3, total: 50 },
  },
  trends: { available: true, cpu: [10, 12, 11], memory: [40, 41, 42], gpu: [5, 6, 7] },
  alerts: [],
}

describe('SystemMonitorPage 渲染', () => {
  beforeEach(() => {
    mocks.getSystemMonitor.mockReset()
    mocks.getClientErrorSummary.mockReset()
  })

  it('完整数据下 4 张 KPI 卡与 3 张趋势卡都渲染', async () => {
    mocks.getSystemMonitor.mockResolvedValue(fullPayload)
    mocks.getClientErrorSummary.mockResolvedValue({ items: [], distinct: 0, events: 0 })

    const wrapper = mountPage()
    await flush()

    expect(wrapper.findAll('.kpi-card')).toHaveLength(4)
    expect(wrapper.findAll('.trend-card')).toHaveLength(3)
    // 有数据时不应出现缺口占位
    expect(wrapper.findAll('.trend-card').every((c) => !c.text().includes('—'))).toBe(true)
  })

  it('后端未提供统计时，卡片仍在且用 — 表达缺失（不是空白）', async () => {
    mocks.getSystemMonitor.mockResolvedValue({
      ...fullPayload,
      apiCalls24h: { available: false },
      storage: { available: false },
      trends: { available: false, cpu: [], memory: [], gpu: [] },
    })
    mocks.getClientErrorSummary.mockResolvedValue({ items: [], distinct: 0, events: 0 })

    const wrapper = mountPage()
    await flush()

    // 卡片数量不因缺数据而减少 —— 这正是不再写「后端暂未提供」后仍要保证的
    expect(wrapper.findAll('.kpi-card')).toHaveLength(4)
    expect(wrapper.findAll('.trend-card')).toHaveLength(3)
    // 缺失值用 — 表达（而不是留空），也不出现「后端暂未提供」这类实现说明
    const text = wrapper.text()
    expect(text).not.toContain('后端暂未提供')
    expect(text).not.toContain('时间序列采样')

    // 按卡片定位断言：API 调用与 PostgreSQL 存储两张卡缺数据时必须显示 —
    const kpiCards = wrapper.findAll('.kpi-card')
    const apiCard = kpiCards.find((card) => card.text().includes('API 调用'))
    const pgCard = kpiCards.find((card) => card.text().includes('PostgreSQL'))
    expect(apiCard, '应与 API 调用卡片').toBeTruthy()
    expect(pgCard, '应有 PostgreSQL 卡片').toBeTruthy()
    expect(apiCard.text()).toContain('—')
    expect(pgCard.text()).toContain('—')

    const trendTexts = wrapper.findAll('.trend-card').map((card) => card.text())
    expect(trendTexts.filter((t) => t.includes('—')).length).toBeGreaterThan(0)
  })

  it('前端错误有数据时才渲染该区块', async () => {
    mocks.getSystemMonitor.mockResolvedValue(fullPayload)
    mocks.getClientErrorSummary.mockResolvedValue({
      items: [
        {
          source: 'vue:render',
          message: 'Cannot read properties of undefined',
          count: 3,
          lastSeen: '2026-12-02T08:00:00.000Z',
          requestId: 'web-abc',
        },
      ],
      distinct: 1,
      events: 3,
    })

    const wrapper = mountPage()
    await flush()

    expect(wrapper.text()).toContain('前端错误')
    expect(wrapper.text()).toContain('Cannot read properties of undefined')
    expect(wrapper.text()).toContain('web-abc')
  })

  it('前端错误为空时整块不出现（不占位、不写"暂无错误"）', async () => {
    mocks.getSystemMonitor.mockResolvedValue(fullPayload)
    mocks.getClientErrorSummary.mockResolvedValue({ items: [], distinct: 0, events: 0 })

    const wrapper = mountPage()
    await flush()

    expect(wrapper.text()).not.toContain('前端错误')
  })
})
