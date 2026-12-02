// @vitest-environment jsdom
/**
 * 账号安全页渲染分叉测试。
 *
 * 背景（2026-12-02 真实事故）：在 `v-if="!canView"` 与 `<template v-else>` 之间
 * 插入了一个 `v-if="isGlobalView"` 的提示条，导致 v-else 从「无权限的否则」
 * 变成「全局视角的否则」—— 管理员进页面只看到一条说明，**表格全没了**。
 *
 * 这类错误的恶劣之处：Vue 不报警、lint/build/单测全绿，语法上完全合法
 * （v-else 只是配对了最近的 v-if）。只有真实渲染才暴露。
 * 所以这里断言的是「渲染结果」而不是模板结构：管理员视角必须有表格。
 */
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getAccountSecurity: vi.fn(),
  hasPermission: vi.fn(),
}))

vi.mock('../src/services/dashboardApi', () => ({
  dashboardApi: {
    getAccountSecurity: mocks.getAccountSecurity,
    getLoginHistory: vi.fn(() => Promise.resolve({ records: [] })),
    getActiveSessions: vi.fn(() => Promise.resolve([])),
    getAccountAudit: vi.fn(() => Promise.resolve({ records: [] })),
  },
}))

vi.mock('../src/stores/auth', () => ({
  hasPermission: mocks.hasPermission,
  getAuthUser: () => ({ username: 'admin', name: '系统管理员', role: 'admin' }),
  getRoleLabel: (role) => role,
}))

vi.mock('../../components/common/ConfirmDialog.vue', () => ({
  default: { name: 'ConfirmDialog', template: '<div />' },
}))

import AccountSecurityPage from '../src/views/settings/AccountSecurityPage.vue'

/** 等待 onMounted 里的异步加载落地。 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const mountPage = (userRole) =>
  mount(AccountSecurityPage, {
    props: { userRole },
    global: {
      stubs: {
        ConfirmDialog: true,
      },
    },
  })

/** 切到指定 Tab（表格都在 Tab 内，默认 Tab 是 2FA）。 */
async function openTab(wrapper, label) {
  const tab = wrapper.findAll('.settings-tab').find((t) => t.text().includes(label))
  expect(tab, `找不到 Tab: ${label}`).toBeTruthy()
  await tab.trigger('click')
  await flush()
}

describe('AccountSecurityPage 渲染分叉', () => {
  beforeEach(() => {
    mocks.getAccountSecurity.mockReset()
    mocks.hasPermission.mockReset()
  })

  it('无 profile:view 时只显示无权提示，不渲染任何表格', async () => {
    mocks.hasPermission.mockReturnValue(false)
    mocks.getAccountSecurity.mockResolvedValue({ globalView: false })

    const wrapper = mountPage('attendant')
    await flush()

    expect(wrapper.text()).toContain('无权访问')
    expect(wrapper.findAll('table.data-table')).toHaveLength(0)
  })

  it('管理员全局视角必须渲染表格（回归：v-else 曾挂错 v-if 导致整页空白）', async () => {
    mocks.hasPermission.mockReturnValue(true)
    mocks.getAccountSecurity.mockResolvedValue({
      username: 'admin',
      realName: '系统管理员',
      roleCode: 'admin',
      email: 'admin@example.com',
      phone: '13800000000',
      globalView: true,
      twoFactorEnabled: false,
    })

    const wrapper = mountPage('admin')
    await flush()

    expect(wrapper.text()).not.toContain('无权访问')
    // 关键回归：内容区必须真的渲染出来（事故时这里整片空白）
    await openTab(wrapper, '登录历史')
    expect(wrapper.findAll('table.data-table').length).toBeGreaterThan(0)
    await openTab(wrapper, '活跃会话')
    expect(wrapper.findAll('table.data-table').length).toBeGreaterThan(0)
  })

  it('普通用户（非全局视角）同样渲染表格，但不出现「账号」列', async () => {
    mocks.hasPermission.mockReturnValue(true)
    mocks.getAccountSecurity.mockResolvedValue({
      username: 'duty',
      realName: '值班员',
      roleCode: 'attendant',
      globalView: false,
      twoFactorEnabled: false,
    })

    const wrapper = mountPage('attendant')
    await flush()
    await openTab(wrapper, '登录历史')

    expect(wrapper.findAll('table.data-table').length).toBeGreaterThan(0)
    // 全局视角才有「账号」列，普通用户看不到
    const headers = wrapper.findAll('table.data-table th').map((th) => th.text())
    expect(headers.some((text) => text.includes('账号'))).toBe(false)
  })
})
