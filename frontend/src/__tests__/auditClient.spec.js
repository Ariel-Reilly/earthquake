// @vitest-environment jsdom
/**
 * 越权审计留痕（2026-12-11）。
 *
 * 403 整页移除后，越权只表现为「回落 + 一次提示」，服务端看不到这次跳转。
 * 本测试锁住客户端记录的两个要求：
 *   1. 越权（permission-denied）与页面不存在（page-not-found）必须可区分；
 *   2. 越权记录必须带 角色 / 目标路由 / 回落地址 / 时间，并发出可订阅事件。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PERMISSION_DENIED_EVENT,
  recordPageNotFound,
  recordPermissionDenied,
} from '../utils/auditClient.js'

let events = []
const onDenied = (event) => events.push(event.detail)

beforeEach(() => {
  events = []
  window.addEventListener(PERMISSION_DENIED_EVENT, onDenied)
})

afterEach(() => {
  window.removeEventListener(PERMISSION_DENIED_EVENT, onDenied)
  vi.restoreAllMocks()
})

describe('recordPermissionDenied', () => {
  it('记录角色 / 目标 / 回落 / 所需权限 / 时间，并 warn + 发事件', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const record = recordPermissionDenied({
      role: 'attendant',
      target: '/dashboard/user-management',
      fallback: '/dashboard',
      required: 'users:view',
    })

    expect(record.type).toBe('permission-denied')
    expect(record.role).toBe('attendant')
    expect(record.target).toBe('/dashboard/user-management')
    expect(record.fallback).toBe('/dashboard')
    expect(record.required).toBe('users:view')
    expect(Number.isNaN(Date.parse(record.at))).toBe(false)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(events).toHaveLength(1)
    expect(events[0].target).toBe('/dashboard/user-management')
  })

  it('缺省角色记为 anonymous，不抛错', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const record = recordPermissionDenied({ target: '/dashboard/ai-models' })
    expect(record.role).toBe('anonymous')
    expect(record.required).toBeNull()
  })
})

describe('recordPageNotFound', () => {
  it('只记 warn（前缀区分），不触发越权事件', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const record = recordPageNotFound({ role: 'attendant', target: '/dashboard/does-not-exist' })

    expect(record.type).toBe('page-not-found')
    expect(record.target).toBe('/dashboard/does-not-exist')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(events).toHaveLength(0)
  })
})
