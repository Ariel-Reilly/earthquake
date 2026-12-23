// @vitest-environment jsdom
/**
 * SettingsPage（v7 设计稿 + 真实后端取数）结构回归。
 *
 * v7 系统设置保持「单列纵向四段」单一工作面：
 * 系统概览 → 配置分组（基础信息 / 通知与阈值 / 数据与备份 / 接口与安全）→ 配置下发 → 服务状态。
 * 页面已接入 /settings、/system/monitor，所有配置项可编辑保存。
 */
import { mount, flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../services/dashboardApi', () => {
  const api = {
    getSystemSettings: vi.fn(async () => ({
      platformName: '御灾智巡 · DisasterGuard', timezone: 'Asia/Shanghai', refreshInterval: 30, mapProvider: 'auto',
      warningChannels: { email: false, sms: true, station: true, phone: true },
      displacementThreshold: 10, rainfallThreshold: 50, mfaEnabled: false, autoSignOut: true,
      dataRetention: 180, backupEnabled: true, theme: 'auto', language: 'zh-CN', landingPage: '/dashboard',
      compactMode: false, quietHoursEnabled: false, quietStart: '22:00', quietEnd: '08:00', notificationLevels: {},
    })),
    saveSystemSettings: vi.fn(async () => ({})),
    getSystemMonitor: vi.fn(async () => ({
      cpuUsage: 12, memoryUsage: 40,
      services: [ { name: 'Backend API', status: 'UP' }, { name: 'PostgreSQL', status: 'UP' }, { name: 'EMQX', status: 'DISABLED' } ],
      timestamp: '2026-12-18T00:00:00Z',
    })),
    listBackups: vi.fn(async () => ({ records: [] })),
  }
  return { dashboardApi: api, default: api }
})

vi.mock('../composables/useV7Ui', () => ({
  v7Confirm: vi.fn(async () => true), v7Ask: vi.fn(async () => 'x'), v7Toast: vi.fn(),
}))

import SettingsPage from '../views/settings/SettingsPage.vue'

describe('SettingsPage（v7 + 真实数据）', () => {
  it('渲染单列四段流并把后端配置值绑定到表单', async () => {
    const wrapper = mount(SettingsPage)
    await flushPromises()
    expect(wrapper.find('.v7page').exists()).toBe(true)
    const text = wrapper.text()
    ;[
      '系统概览', '基础信息', '通知与阈值', '数据与备份', '接口与安全', '配置下发', '服务状态',
      '配置指纹', '待保存修改', 'Backend API', 'PostgreSQL', 'EMQX',
    ].forEach((k) => expect(text).toContain(k))
    // 后端值已回填
    expect(wrapper.findAll('input').some((i) => i.element.value === '御灾智巡 · DisasterGuard')).toBe(true)
    expect(text).not.toContain('数据加载失败')
    expect(wrapper.findAll('.sw').length).toBeGreaterThanOrEqual(3)
    wrapper.unmount()
  })
})
