// @vitest-environment jsdom
/**
 * 灾害预测页「未来 7 天状态」回归：
 * 粘贴/上传位移序列 + 可选图片 → 调 /api/ai/state-forecast → 展示风险、概率、7 日速率与图片证据。
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dashboardApi = vi.hoisted(() => ({
  getDevices: vi.fn(),
  getDisasterForecast: vi.fn(),
}))
const aiApi = vi.hoisted(() => ({
  detect: vi.fn(),
  stateForecast: vi.fn(),
}))

vi.mock('../src/services/dashboardApi', () => ({ dashboardApi }))
vi.mock('../src/services/aiApi', () => ({ aiApi }))
vi.mock('../src/components/AiHealthBadge.vue', () => ({ default: { template: '<span />' } }))

import DisasterForecastPage from '../src/views/ai/DisasterForecastPage.vue'

const STATE_RESPONSE = {
  device_code: 'DV-001',
  risk_level: 'red',
  risk_label: '高风险',
  probability: 0.99,
  time_series_risk: 'orange',
  image_risk: 'red',
  predicted_7d_displacement_mm: 13.6,
  predictions: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0],
  state_model: 'state-risk-xgb',
  forecast_model: 'lstm-displacement',
  degraded_fields: [],
  image_evidence: {
    rule: 'image-detection-threshold',
    risk_level: 'red',
    top_class: 'landslide',
    top_confidence: 0.9,
  },
  prediction_note: '预测说明',
}

async function mountPage() {
  dashboardApi.getDevices.mockResolvedValue({ list: [{ deviceCode: 'DV-001', name: '测试设备' }] })
  dashboardApi.getDisasterForecast.mockResolvedValue({
    deviceCode: 'DV-001',
    metric: 'displacement_rate',
    horizon: 24,
    predictions: [0.1],
    confidence: 0.5,
    model: 'lstm-displacement',
    degraded: false,
  })
  const wrapper = mount(DisasterForecastPage)
  await flushPromises()
  return wrapper
}

const tab = (w, label) => w.findAll('button').find((b) => b.text().includes(label))

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:preview')
  globalThis.URL.revokeObjectURL = vi.fn()
  vi.clearAllMocks()
})

afterEach(() => {
  delete globalThis.ResizeObserver
})

describe('DisasterForecastPage 未来 7 天状态', () => {
  it('上传位移序列与图片后提交 state-forecast 并展示风险与证据', async () => {
    aiApi.detect.mockResolvedValue({
      detections: [{ class_name: 'landslide', confidence: 0.9 }],
      model: 'yolov8n-business',
    })
    aiApi.stateForecast.mockResolvedValue(STATE_RESPONSE)

    const w = await mountPage()
    await tab(w, '未来 7 天状态').trigger('click')

    expect(w.find('.dfp-state-layout').exists()).toBe(true)
    expect(w.find('.dfp-controls').exists()).toBe(false)
    expect(w.find('.dfp-state-run').attributes('disabled')).toBeDefined()

    await w.find('#dfp-state-disp').setValue(Array.from({ length: 30 }, () => '0.2').join('\n'))
    await w.find('#dfp-state-rain').setValue('0,0,0')
    await w.find('#dfp-state-water').setValue('145,145,145')

    const imageInput = w.find('input[type="file"][accept*="image"]')
    Object.defineProperty(imageInput.element, 'files', {
      value: [new File(['fake-image'], 'slide.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await imageInput.trigger('change')

    await w.find('.dfp-state-run').trigger('click')
    await flushPromises()

    expect(aiApi.detect).toHaveBeenCalledTimes(1)
    expect(aiApi.stateForecast).toHaveBeenCalledWith(
      expect.objectContaining({
        device_code: 'DV-001',
        horizon: 7,
        displacement_history: expect.arrayContaining([0.2]),
        rainfall_history: [0, 0, 0],
        water_level_history: [145, 145, 145],
        image_detections: [{ class_name: 'landslide', confidence: 0.9 }],
      })
    )
    expect(aiApi.stateForecast.mock.calls[0][0].displacement_history).toHaveLength(30)

    const text = w.find('.dfp-state-output').text().replace(/\s+/g, ' ')
    expect(text).toContain('高风险')
    expect(text).toContain('99%')
    expect(text).toContain('13.60 mm')
    expect(text).toContain('滑坡')
    expect(text).toContain('90%')
    expect(text).toContain('state-risk-xgb')
  })

  it('上传图片但未识别到目标时给出明确反馈', async () => {
    aiApi.detect.mockResolvedValue({ detections: [] })
    aiApi.stateForecast.mockResolvedValue({
      ...STATE_RESPONSE,
      image_risk: null,
      image_evidence: null,
    })

    const w = await mountPage()
    await tab(w, '未来 7 天状态').trigger('click')
    await w.find('#dfp-state-disp').setValue('0.1,0.2,0.3,0.4,0.5,0.6,0.7')
    const imageInput = w.find('input[type="file"][accept*="image"]')
    Object.defineProperty(imageInput.element, 'files', {
      value: [new File(['fake-image'], 'plain.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await imageInput.trigger('change')

    await w.find('.dfp-state-run').trigger('click')
    await flushPromises()

    expect(aiApi.stateForecast.mock.calls[0][0].image_detections).toEqual([])
    expect(w.find('.dfp-state-output').text()).toContain('未识别到裂缝/滑坡目标')
  })

  it('缺少降雨/水位与图片时提交空图片检测并提示降级字段', async () => {
    aiApi.stateForecast.mockResolvedValue({
      ...STATE_RESPONSE,
      risk_level: 'green',
      risk_label: '低风险/平稳',
      probability: 0.02,
      image_risk: null,
      image_evidence: null,
      degraded_fields: ['rainfall_history', 'water_level_history'],
    })

    const w = await mountPage()
    await tab(w, '未来 7 天状态').trigger('click')
    await w.find('#dfp-state-disp').setValue('0.1,0.2,0.3,0.4,0.5,0.6,0.7')

    await w.find('.dfp-state-run').trigger('click')
    await flushPromises()

    expect(aiApi.detect).not.toHaveBeenCalled()
    const payload = aiApi.stateForecast.mock.calls[0][0]
    expect(payload.image_detections).toEqual([])
    expect(payload).not.toHaveProperty('rainfall_history')
    expect(payload).not.toHaveProperty('water_level_history')

    const text = w.find('.dfp-state-output').text().replace(/\s+/g, ' ')
    expect(text).toContain('低风险/平稳')
    expect(text).toContain('缺失 降雨序列、水位序列')
  })
})
