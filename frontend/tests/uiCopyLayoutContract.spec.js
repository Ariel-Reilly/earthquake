/**
 * 文案裁剪后的「布局承载」契约测试（2026-12-02 第二轮）。
 *
 * 为什么需要它：
 *   通用文案回归由 `npm run check:copy`（scripts/audit/audit-ui-copy.mjs --gate）拦截；
 *   但通用门禁看不见「删掉文字后换来的布局替代物还在不在」：
 *     - 设备类型颜色句 → 色点 + 图标 + 名称图例
 *     - 阈值解释句 → 单位并入 label
 *     - 落地页口号/假统计 → 标题层级与真实结构
 *     - mermaid 源码直出 → 结构化状态表
 *   未来重构若把图例/表格删掉、或把句子加回来，这里会先红，避免「布局承载」被静默改回文字墙。
 *
 * 说明：这里的断言是「模板结构契约」，不是业务行为断言；行为回归由各页面既有用例覆盖。
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8')

describe('文案裁剪布局契约（第二轮）', () => {
  it('设备地图（已并入监测地图）：类型图例是色点+名称+数量，且不再有颜色解释句与提示卡', () => {
    // 原 src/views/monitor/DeviceMapPage.vue 已合并进 RealTimeMapPage.vue（2026-12-12 地图合并：
    // 地图即主角，Tab 只切图层不切布局），契约跟着迁移到合并后的页面，意图不变：
    //   设备类型要用「色点 + 名称 + 数量」表达，不靠颜色句解释；提示卡式说明不再回潮。
    const src = read('src/views/monitor/RealTimeMapPage.vue')
    // 图例结构：设备类型列表 + 每类色点 + 名称 + 数量
    expect(src).toContain('legend-list--types')
    expect(src).toContain('deviceTypeRows')
    expect(src).toContain('dot--type')
    expect(src).toContain('legend-label')
    expect(src).toContain('legend-count')
    // 地图即主角：舞台必须带 hero 标记，闸门据它断言主角存在
    expect(src).toContain('data-map-hero')
    // 部署配置名不应出现在用户界面
    expect(src).not.toContain('VITE_DEVICE_MAP_DEMO_FALLBACK')
    // 颜色解释句不能作为文案回归（源码注释里引用旧写法不算）
    expect(src).not.toMatch(/紫色 = 无人机；橙色 = 车辆；绿色 = 手持终端/)
    expect(src).not.toMatch(/dm-tips|dm-card-tip/)
    // 合并后旧页的 dm-* 前缀类名不应回潮（原 dm-type-legend / dm-device-status / mobilityBadge 随页删除）
    expect(src).not.toMatch(/dm-type-legend|dm-device-status|mobilityBadge/)
  })

  it('设置页：阈值单位在 label 上，解释句已删除', () => {
    const src = read('src/views/settings/SettingsPage.vue')
    expect(src).toContain('位移速率阈值（mm/日）')
    expect(src).toContain('小时雨量阈值（mm）')
    // 解释句不能再作为可见 <small> 帮助文本存在（移入 title 作为可访问说明是允许的）
    expect(src).not.toMatch(/<small>\s*单点位移速率超过该值/)
  })

  it('公开落地页：无装饰 eyebrow / 假统计条 / hero 口号块，产品定位句只保留页脚一处', () => {
    const src = read('src/views/WelcomePage.vue')
    expect(src).not.toMatch(/class="[^"]*eyebrow/)
    expect(src).not.toMatch(/stats-strip|animatedStats|animateStats/)
    expect(src).not.toMatch(/hero-desc|hero-trust|hero-badge/)
    expect(src.match(/地质灾害全流程智能监测预警平台/g) ?? []).toHaveLength(1)
  })

  it('帮助中心：状态机由结构化状态表承载，状态数与后端 EventState 对齐（7 个）', () => {
    const src = read('src/views/system/HelpCenterPage.vue')
    expect(src).toContain('role="table"')
    expect(src).not.toMatch(/class="mermaid"/)
    expect(src).not.toMatch(/stateDiagram-v2/)
    const rows = src.match(/const stateRows = \[([\s\S]*?)\];/)?.[1] ?? ''
    expect(rows.match(/state:/g) ?? []).toHaveLength(7)
  })

  it('慢加载提示统一走组件默认文案，不在各页复制操作引导', () => {
    const hint = read('src/components/common/SkeletonSlowHint.vue')
    expect(hint).toContain('加载时间较长，请稍候')
    for (const f of readdirSync(path.join(ROOT, 'src/components/common'))) {
      if (!f.endsWith('.vue')) continue
      expect(read(`src/components/common/${f}`)).not.toMatch(/<SkeletonSlowHint[^>]*\bmessage=/s)
    }
    expect(read('src/views/hazard/ConfirmationSignPage.vue')).not.toMatch(
      /<SkeletonSlowHint[^>]*\bmessage=/s
    )
  })

  it('AI 综合研判错误态必须保留原位恢复入口', () => {
    const src = read('src/components/ai/AiComprehensiveTab.vue')
    expect(src).toMatch(/class="retry-btn"/)
    expect(src).toMatch(/@click="loadReport"/)
  })

  it('灾害预测页标题是静态 h1，不再挂可展开副标题', () => {
    const src = read('src/views/ai/DisasterForecastPage.vue')
    expect(src).toContain('<h1 class="dfp-title">')
    expect(src).not.toContain('dfp-subtitle')
    expect(src).not.toContain('dfp-title-expand')
  })
})
