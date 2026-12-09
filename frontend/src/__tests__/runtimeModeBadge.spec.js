// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import RuntimeModeBadge from '../components/common/RuntimeModeBadge.vue'

const { getRuntimeMode } = vi.hoisted(() => ({ getRuntimeMode: vi.fn() }))

vi.mock('../services/dashboardApi', () => ({
  getRuntimeMode: () => getRuntimeMode(),
}))

describe('RuntimeModeBadge', () => {
  beforeEach(() => {
    getRuntimeMode.mockReset()
  })

  it('backend 时渲染「真实数据」并带 mode-backend', async () => {
    getRuntimeMode.mockReturnValue('backend')
    const wrapper = mount(RuntimeModeBadge, { props: { variant: 'floating' } })
    await nextTick()

    expect(wrapper.text()).toContain('真实数据')
    expect(wrapper.classes()).toContain('mode-backend')
    expect(wrapper.classes()).toContain('is-floating')
  })

  it('mock 时渲染「演示模式」并带 mode-mock', async () => {
    getRuntimeMode.mockReturnValue('mock')
    const wrapper = mount(RuntimeModeBadge, { props: { variant: 'inline' } })
    await nextTick()

    expect(wrapper.text()).toContain('演示模式')
    expect(wrapper.classes()).toContain('mode-mock')
    expect(wrapper.classes()).toContain('is-inline')
  })

  it('probing 折叠为「检测中...」，不暴露内部状态名', async () => {
    getRuntimeMode.mockReturnValue('probing')
    const wrapper = mount(RuntimeModeBadge)
    await nextTick()

    expect(wrapper.text()).toContain('检测中...')
    expect(wrapper.text()).not.toContain('probing')
  })

  it('unknown 时不渲染（探测前不占位）', () => {
    getRuntimeMode.mockReturnValue('unknown')
    const wrapper = mount(RuntimeModeBadge)

    expect(wrapper.find('.runtime-mode-badge').exists()).toBe(false)
  })
})
