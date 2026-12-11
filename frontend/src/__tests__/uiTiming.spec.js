import { describe, it, expect } from 'vitest'
import { markSkeletonStart, waitForSkeleton } from '../utils/uiTiming'

describe('waitForSkeleton 时序契约', () => {
  it('快请求只等最短展示时间，不再空等 280ms', async () => {
    const t0 = markSkeletonStart()
    const started = Date.now()
    await waitForSkeleton(t0)
    const elapsed = Date.now() - started
    expect(elapsed).toBeGreaterThanOrEqual(90)
    expect(elapsed).toBeLessThan(220)
  })

  it('慢请求只补齐剩余时间', async () => {
    const t0 = markSkeletonStart() - 50
    const started = Date.now()
    await waitForSkeleton(t0)
    const elapsed = Date.now() - started
    expect(elapsed).toBeGreaterThanOrEqual(40)
    // 依据：SKELETON_MIN_MS=120，预支 50ms，理论剩余 70ms；CI 调度抖动曾实测 166ms，
    // 原 160ms 上界过紧。放宽到 200ms 仍显著低于「退化成固定等 280ms」的回归阈值。
    expect(elapsed).toBeLessThan(200)
  })

  it('已经超过最短展示时间时立即返回', async () => {
    const t0 = markSkeletonStart() - 200
    const started = Date.now()
    await waitForSkeleton(t0)
    expect(Date.now() - started).toBeLessThan(80)
  })

  it('未传开始时间时不等待，避免漏改退化成固定延迟', async () => {
    const started = Date.now()
    await waitForSkeleton()
    expect(Date.now() - started).toBeLessThan(80)
  })
})
