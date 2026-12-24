// @vitest-environment jsdom
/**
 * 全局分级警报弹窗组件测试。
 *
 * 平台端分级策略：
 *   - 红（critical）/ 橙（warning）/ 黄（caution）：阻断式警报弹窗 + 对应节奏警报音
 *     + 背景红光闪烁，必须手动确认（与硬件板 C 黄/橙/红声光对应）；
 *   - 蓝（info）：普通蓝色提示弹窗，不响警报音/不闪红光，3 秒后自动跳转详情。
 *
 * 外部依赖全部用 vi.mock 隔离：
 *   - vue-router：只保留 useRouter().push；
 *   - useAlarmSound：不触碰真实 Web Audio（jsdom 没有 AudioContext）；
 *   - useWarningAlarm：捕获组件传入的 onAlarm 回调，测试里直接投喂一批预警，
 *     等价于实时服务推送，无需启动 WebSocket。
 * Teleport 被 stub 成就地渲染，便于用 wrapper.find 断言。
 */
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import GlobalAlarmModal from '../src/components/alarm/GlobalAlarmModal.vue'

const h = vi.hoisted(() => ({
  push: vi.fn(() => Promise.resolve()),
  alarm: { callback: null },
  sound: {
    start: vi.fn(),
    stop: vi.fn(),
    resume: vi.fn(),
    unlock: vi.fn(),
  },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: h.push }),
}))

vi.mock('../src/composables/useAlarmSound', async () => {
  const { ref } = await import('vue')
  return {
    useAlarmSound: () => ({
      playing: ref(false),
      blocked: ref(false),
      unsupported: ref(false),
      ...h.sound,
    }),
  }
})

vi.mock('../src/composables/useWarningAlarm', () => ({
  useWarningAlarm: ({ onAlarm } = {}) => {
    h.alarm.callback = onAlarm
    return { dispose: vi.fn() }
  },
}))

const TeleportStub = { template: '<div class="teleport-root"><slot /></div>' }

function mountModal() {
  return mount(GlobalAlarmModal, {
    global: { stubs: { Teleport: TeleportStub } },
  })
}

/** 模拟实时服务推送一批预警，等 Vue 完成一次 DOM 更新 */
async function pushAlarms(batch) {
  expect(typeof h.alarm.callback).toBe('function')
  h.alarm.callback(batch)
  await nextTick()
}

function warningOf(severity, id = 1, level = '') {
  const fallback = {
    critical: '红色预警',
    warning: '橙色预警',
    caution: '黄色预警',
    info: '蓝色预警',
  }
  return {
    id,
    severity,
    title: `测试${severity}预警`,
    level: level || fallback[severity],
    pointName: '测试灾害点',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.alarm.callback = null
  document.body.innerHTML = ''
})

describe('GlobalAlarmModal 分级渲染与声光联动', () => {
  it('初始无警报：不渲染任何弹窗', () => {
    const wrapper = mountModal()
    expect(wrapper.find('.alarm-overlay').exists()).toBe(false)
    expect(wrapper.find('.warn-overlay').exists()).toBe(false)
    wrapper.unmount()
  })

  it('红色 critical：阻断警报 + 红色卡片 + 警报音 critical + 确认收到', async () => {
    const wrapper = mountModal()
    await pushAlarms([warningOf('critical', 11)])

    const overlay = wrapper.find('.alarm-overlay')
    expect(overlay.exists()).toBe(true)
    expect(overlay.classes()).toContain('overlay-critical')
    expect(wrapper.find('.alarm-card').classes()).toContain('card-critical')
    expect(wrapper.find('[role="alertdialog"]').attributes('aria-modal')).toBe('true')
    expect(wrapper.find('.alarm-level').text()).toBe('红色警报')
    expect(wrapper.text()).toContain('确认收到')
    expect(wrapper.find('.warn-overlay').exists()).toBe(false)
    expect(h.sound.start).toHaveBeenCalledWith('critical')
    wrapper.unmount()
  })

  it.each([
    ['warning', '橙色预警', 'overlay-warning', 'card-warning'],
    ['caution', '黄色提示', 'overlay-caution', 'card-caution'],
  ])(
    '%s 档：同样走阻断警报（弹窗 + 警报音 + 红光背景），不自动跳转',
    async (severity, label, overlayClass, cardClass) => {
      const wrapper = mountModal()
      await pushAlarms([warningOf(severity, 12)])

      const overlay = wrapper.find('.alarm-overlay')
      expect(overlay.exists()).toBe(true)
      expect(overlay.classes()).toContain(overlayClass)
      expect(wrapper.find('.alarm-card').classes()).toContain(cardClass)
      expect(wrapper.find('.alarm-level').text()).toBe(label)
      expect(wrapper.text()).toContain('确认收到')
      expect(wrapper.find('.warn-overlay').exists()).toBe(false)
      expect(wrapper.find('.alarm-desc').exists()).toBe(false)
      expect(wrapper.find('.hud-top').exists()).toBe(false)
      expect(wrapper.find('.hud-micro').exists()).toBe(false)
      expect(h.sound.start).toHaveBeenCalledWith(severity)
      wrapper.unmount()
    }
  )

  it('蓝色 info：普通弹窗，不响警报音、不闪红光，3 秒后自动跳转', async () => {
    const wrapper = mountModal()
    await pushAlarms([warningOf('info', 13)])

    expect(wrapper.find('.alarm-overlay').exists()).toBe(false)
    const card = wrapper.find('.warn-card')
    expect(card.exists()).toBe(true)
    expect(card.classes()).toContain('severity-info')
    expect(wrapper.find('.warn-level').text()).toBe('蓝色关注')
    expect(wrapper.find('.warn-hint').exists()).toBe(false)
    expect(wrapper.find('.warn-desc').exists()).toBe(false)
    expect(wrapper.find('.warn-progress').exists()).toBe(true)
    expect(h.sound.start).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('同一批多条阻断警报：优先级最高的红色成为当前展示，声音也按红色播放', async () => {
    const wrapper = mountModal()
    await pushAlarms([warningOf('warning', 21), warningOf('critical', 22)])

    expect(wrapper.find('.alarm-card').classes()).toContain('card-critical')
    expect(wrapper.find('.alarm-level').text()).toBe('红色警报')
    expect(h.sound.start).toHaveBeenCalledWith('critical')
    wrapper.unmount()
  })

  it('红色点「确认收到」：弹窗关闭并停止声音', async () => {
    const wrapper = mountModal()
    await pushAlarms([warningOf('critical', 14)])
    expect(wrapper.find('.alarm-overlay').exists()).toBe(true)

    await wrapper.findAll('.alarm-btn').find((b) => b.text() === '确认收到').trigger('click')
    await nextTick()
    expect(wrapper.find('.alarm-overlay').exists()).toBe(false)
    expect(wrapper.find('.warn-overlay').exists()).toBe(false)
    expect(h.sound.stop).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('橙色点「查看详情」：关闭阻断弹窗并跳转预警详情', async () => {
    const wrapper = mountModal()
    await pushAlarms([warningOf('warning', 42)])
    expect(wrapper.find('.alarm-overlay').exists()).toBe(true)

    await wrapper.findAll('.alarm-btn').find((b) => b.text() === '查看详情').trigger('click')
    await nextTick()
    expect(h.push).toHaveBeenCalledWith('/dashboard/warnings/42')
    expect(wrapper.find('.alarm-overlay').exists()).toBe(false)
    wrapper.unmount()
  })

  it('蓝色弹窗点「查看详情」：关闭弹窗并跳转预警详情', async () => {
    const wrapper = mountModal()
    await pushAlarms([warningOf('info', 43)])
    expect(wrapper.find('.warn-overlay').exists()).toBe(true)

    await wrapper.findAll('.warn-btn').find((b) => b.text() === '查看详情').trigger('click')
    await nextTick()
    expect(h.push).toHaveBeenCalledWith('/dashboard/warnings/43')
    expect(wrapper.find('.warn-overlay').exists()).toBe(false)
    wrapper.unmount()
  })
})