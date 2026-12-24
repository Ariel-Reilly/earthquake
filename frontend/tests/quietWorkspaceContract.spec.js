import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const frontendRoot = path.resolve(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(frontendRoot, rel), 'utf8')
const consoleFiles = [
  'src/views/roles/AdminGovernanceConsole.vue',
  'src/views/roles/AiPipelineConsole.vue',
  'src/views/roles/DutyTriageConsole.vue',
  'src/views/roles/ExpertReviewConsole.vue',
  'src/views/roles/FieldOpsConsole.vue',
  'src/views/roles/SystemOpsConsole.vue',
]

describe('工作台静默界面契约（UX / DX / AX）', () => {
  it('角色控制台不使用标语眉题与标题说明段落', () => {
    for (const file of consoleFiles) {
      const src = read(file)
      expect(src, `${file} 不应出现 rp-kicker`).not.toContain('rp-kicker')
      expect(src, `${file} 标题区不应有说明段落`).not.toMatch(/<header class="rp-head">[\s\S]*?<p>/)
      expect(src, `${file} 保留唯一可定位的 h1`).toMatch(/<header class="rp-head">\s*<h1>/)
    }
    const shell = read('src/styles/role-console.css')
    expect(shell).not.toContain('.rp-kicker')
    expect(shell).not.toContain('.rp-head p')
  })

  it('不保留解释型提示块、重复身份块与动作副标题', () => {
    const forbidden = [
      ['AdminGovernanceConsole.vue', 'adm-session'],
      ['AdminGovernanceConsole.vue', 'adm-action-idx'],
      ['DutyTriageConsole.vue', 'duty-next'],
      ['DutyTriageConsole.vue', 'duty-me'],
      ['ExpertReviewConsole.vue', 'exp-points'],
      ['ExpertReviewConsole.vue', 'exp-note'],
      ['FieldOpsConsole.vue', 'fld-hint'],
    ]
    for (const [name, token] of forbidden) {
      expect(read(`src/views/roles/${name}`), `${name} 不应残留 ${token}`).not.toContain(token)
    }
  })

  it('快捷入口与动作列表只保留主标签，不再用 desc 副标题堆说明', () => {
    for (const file of consoleFiles) {
      const src = read(file)
      expect(src, `${file} 不应有 desc 字段`).not.toMatch(/\bdesc\s*:/)
      expect(src, `${file} 不应渲染快捷入口/动作 desc`).not.toContain('q.desc')
      expect(src, `${file} 不应渲染快捷入口/动作 desc`).not.toContain('a.desc')
      expect(src, `${file} 不应渲染快捷入口/动作 desc`).not.toContain('step.desc')
    }
  })

  it('全局外壳去掉装饰性系统状态与重复品牌/角色微标签', () => {
    const top = read('src/components/layout/TopToolbar.vue')
    expect(top).not.toContain('NODE 03')
    expect(top).not.toContain('UPLINK OK')
    const side = read('src/components/layout/SidebarConsole.vue')
    expect(side).not.toContain('portal.brandEn')
    expect(side).not.toContain('portal.roleLabel }}</em>')
  })

  it('只读身份由分组布局和语义表达，不依赖字段下方提示文案', () => {
    const info = read('src/components/profile/ProfileInfo.vue')
    expect(info).toContain('aria-readonly="true"')
    expect(info).toContain('实名信息')
    expect(info).toContain('联系方式')
    expect(info).not.toContain('field-hint')
  })

  it('全局警报只保留真实数据和动作，不带装饰标语、解释段落与倒计时提示', () => {
    const alarm = read('src/components/alarm/GlobalAlarmModal.vue')
    for (const token of [
      'DANGER',
      'SYSTEM ALERT',
      'SIGNAL LOCK',
      'RESPONSE READY',
      '收到一条待确认的高等级预警',
      '3 秒后自动打开预警详情页',
      'alarm-desc',
      'warn-desc',
      'warn-hint',
      'hud-kicker',
      'hud-micro',
    ]) {
      expect(alarm, `GlobalAlarmModal 不应残留 ${token}`).not.toContain(token)
    }
    expect(alarm).toContain('aria-modal="true"')
    expect(alarm).toContain('role="alertdialog"')
    expect(alarm).toContain('确认收到')
    expect(alarm).toContain('查看详情')
  })
})