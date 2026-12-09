// @vitest-environment jsdom
/**
 * 灾害预测页回归：多步预测结果的风险窗口、降级数据标识、手动触发与竞态防护。
 *
 * 背景：旧实现用「未来全部预测点的峰值」判风险，用户把 horizon 从 24 拉到 72，
 * 峰值只是外推得更远，风险被人为抬高；同时点范围按钮会自动发请求，参数还在改
 * 时旧响应可能覆盖新结果。本用例锁定修复后的行为。
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  getDevices: vi.fn(),
  getDisasterForecast: vi.fn(),
}))

vi.mock('../services/dashboardApi', () => ({ dashboardApi: api }))
vi.mock('../components/AiHealthBadge.vue', () => ({ default: { template: '<span />' } }))

import DisasterForecastPage from '../views/ai/DisasterForecastPage.vue'

/** 前 24 步峰值 11.45（中等风险），后面人为抬高到 100+（错误风险）。 */
function mockForecast(horizon, { degraded = false } = {}) {
  const predictions = Array.from({ length: horizon }, (_, i) =>
    i < 24 ? 8 + i * 0.15 : 8 + 24 * 0.15 + (i - 24) * 2
  )
  return {
    deviceCode: 'DV-001',
    metric: 'displacement_rate',
    horizon,
    predictions,
    confidence: 0.5,
    model: 'lstm-displacement',
    degraded,
  }
}

async function mountPage() {
  api.getDevices.mockResolvedValue({ list: [{ deviceCode: 'DV-001', name: '测试设备' }] })
  api.getDisasterForecast.mockImplementation(({ horizon }) =>
    Promise.resolve(mockForecast(horizon))
  )
  const wrapper = mount(DisasterForecastPage)
  await flushPromises()
  return wrapper
}

const kpiText = (w) => w.find('.dfp-kpi-row').text().replace(/\s+/g, ' ')
const button = (w, label) => w.findAll('button').find((b) => b.text().includes(label))
const runButton = (w) => w.find('.dfp-run-btn')

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.clearAllMocks()
})

afterEach(() => {
  delete globalThis.ResizeObserver
})

describe('DisasterForecastPage 预测逻辑', () => {
  it('风险按固定 24 步窗口判定，不随 horizon 变大', async () => {
    const w = await mountPage()
    expect(kpiText(w)).toContain('24 步')
    expect(kpiText(w)).toContain('中等风险')
    expect(kpiText(w)).toContain('11.45')

    await button(w, '72 小时').trigger('click')
    expect(api.getDisasterForecast).toHaveBeenCalledTimes(1)
    expect(w.find('.dfp-dirty-hint').exists()).toBe(true)
    expect(kpiText(w)).toContain('24 步')

    await runButton(w).trigger('click')
    await flushPromises()
    expect(api.getDisasterForecast).toHaveBeenLastCalledWith(
      expect.objectContaining({ horizon: 72 })
    )
    expect(kpiText(w)).toContain('72 步')
    expect(kpiText(w)).toContain('中等风险')
    expect(w.find('.dfp-dirty-hint').exists()).toBe(false)
  })

  it('降级数据不参与风险定级，且显示明确提示', async () => {
    api.getDisasterForecast.mockResolvedValue(mockForecast(24, { degraded: true }))
    api.getDevices.mockResolvedValue({ list: [{ deviceCode: 'DV-001', name: '测试设备' }] })
    const w = mount(DisasterForecastPage)
    await flushPromises()

    expect(kpiText(w)).toContain('数据不足')
    expect(kpiText(w)).not.toContain('高风险')
    expect(w.find('.dfp-degraded-notice').exists()).toBe(true)
    expect(w.findAll('.dfp-risk-tag.unknown').length).toBeGreaterThan(0)
  })

  it('快速连续请求只保留最后一次结果', async () => {
    const resolvers = {}
    api.getDevices.mockResolvedValue({ list: [{ deviceCode: 'DV-001', name: '测试设备' }] })
    api.getDisasterForecast.mockImplementation(
      ({ horizon }) =>
        new Promise((resolve) => {
          resolvers[horizon] = () => resolve(mockForecast(horizon))
        })
    )
    const w = mount(DisasterForecastPage)
    await flushPromises()
    await button(w, '48 小时').trigger('click')
    await runButton(w).trigger('click')
    await button(w, '72 小时').trigger('click')
    // 按钮在 loading 时禁用，用指标切换触发第二次请求，模拟参数连续变更。
    const metricSelect = w.find('select.dfp-select')
    await metricSelect.setValue('rainfall_1h')
    await flushPromises()

    resolvers[72]()
    await flushPromises()
    // 初始 24 步请求最后返回，也不得覆盖后来的 72 步结果。
    resolvers[24]()
    await flushPromises()

    expect(kpiText(w)).toContain('72 步')
  })
})
