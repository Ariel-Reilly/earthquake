// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { getRoleLabel } from '../src/stores/auth'

const srcRoot = path.resolve(__dirname, '../src')
const read = (rel) => fs.readFileSync(path.join(srcRoot, rel), 'utf8')

describe('个人中心 v8 扁平风格契约', () => {
  it('ProfilePage 使用 .v7page 连续工作面，去掉旧渐变横幅与卡片外框', () => {
    const page = read('views/settings/ProfilePage.vue')
    expect(page).toContain('class="v7page profile-page"')
    expect(page).toContain('class="ph"')
    expect(page).toContain('class="pf-nav"')
    expect(page).not.toContain('profile-header')
    expect(page).not.toContain('linear-gradient')
    expect(page).not.toMatch(/box-shadow\s*:/)
    // 侧栏用户摘要从 /api/profile 读取真实姓名/邮箱/部门
    expect(page).toContain('dashboardApi.getProfile()')
    expect(page).toContain('@saved="onProfileSaved"')
  })

  it('个人中心子组件统一使用主题变量与细线分隔，无渐变按钮和 emoji 通道图标', () => {
    const files = [
      'components/profile/ProfileInfo.vue',
      'components/profile/PasswordChange.vue',
      'components/profile/NotificationPreference.vue',
      'components/profile/ThemeLanguage.vue',
    ]
    for (const f of files) {
      const src = read(f)
      expect(src, f + ' 不应残留渐变背景').not.toContain('linear-gradient')
      expect(src, f + ' 应使用 v7 细线变量').toContain('var(--line)')
    }
    const pref = read('components/profile/NotificationPreference.vue')
    expect(pref).not.toMatch(/icon:\s*['"][\p{Emoji}]/u)
  })

  it('显示设置打开时不会用服务端偏好覆盖或重设当前主题', () => {
    const src = read('components/profile/ThemeLanguage.vue')
    const loadBody = src.match(/async function load\(\) \{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(loadBody).not.toContain('applyTheme()')
    expect(loadBody).not.toContain('choice.theme = data.theme')
    expect(src).toContain('theme.value')
  })

  it('账号安全页同属个人中心，统一 v8 扁平风格并保留原有页签/表格契约', () => {
    const page = read('views/settings/AccountSecurityPage.vue')
    expect(page).toContain('class="v7page account-security-shell"')
    expect(page).toContain('class="ph"')
    expect(page).not.toContain('linear-gradient')
    // 保留表格与页签类名/结构契约（accountSecurityRender.spec.js 依赖）
    expect(page).toContain('settings-tab')
    expect(page).toContain('data-table')
    expect(page).toContain('table-scroll')
    // 页签栏与账号摘要固定在滚动区外，仅面板内部滚动
    expect(page).toMatch(/<\/nav>\s*<div class="as-scroll">/)
  })

  it('基本资料：按实名信息与联系方式分区，只读项由布局与语义表达而非提示文案', () => {
    const info = read('components/profile/ProfileInfo.vue')
    // 用户名、姓名、部门、角色以只读输入呈现，并由分组结构表达归属
    expect(info).toContain(':value="profile.username" disabled aria-readonly="true"')
    expect(info).toContain(':value="profile.name" disabled aria-readonly="true"')
    expect(info).toContain(':value="profile.department')
    expect(info).toContain(':value="roleLabel" disabled aria-readonly="true"')
    expect(info).toContain('实名信息')
    expect(info).toContain('联系方式')
    // 不靠字段下方提示文字解释只读规则
    expect(info).not.toContain('实名认证后不可修改')
    expect(info).not.toContain('实名认证信息，不可修改')
    expect(info).not.toContain('由超级管理员统一分配')
    expect(info).not.toContain('field-hint')
    expect(info).not.toContain('v-model.trim="profile.username"')
    expect(info).not.toContain('store.setSession(')
    // 保存仅提交手机号/邮箱/头像，不提交用户名/姓名/部门/角色
    const saveBlock = info.match(/const payload = \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(saveBlock).toContain('phone')
    expect(saveBlock).toContain('email')
    expect(saveBlock).toContain('avatar')
    expect(saveBlock).not.toContain('username')
    expect(saveBlock).not.toMatch(/\bname\s*:/)
    expect(saveBlock).not.toContain('department')
    expect(saveBlock).not.toMatch(/\brole\s*:/)
    // 后端个人资料接口同样不提供用户名改名
    const backend = fs.readFileSync(
      path.resolve(__dirname, '../../backend/src/main/java/cn/disasterguard/auth/UserProfileController.java'),
      'utf8'
    )
    expect(backend).not.toContain('renameUsername')
  })

  it('侧栏底部身份卡与个人中心实名信息一致', () => {
    const side = read('components/layout/SidebarConsole.vue')
    expect(side).toContain('auth.user?.realName')
    expect(side).toContain('dashboardApi.getProfile()')
    expect(side).toContain('auth.user?.department')
    expect(side).not.toContain("'渝中区'")
    const page = read('views/settings/ProfilePage.vue')
    expect(page).toContain('pf-username')
  })

it('用户与权限：超级管理员分配部门与角色，角色定义只读不可修改', () => {
    const page = read('views/system/UserManagementPage.vue')
    const backend = fs.readFileSync(
      path.resolve(__dirname, '../../backend/src/main/java/cn/disasterguard/system/RoleController.java'),
      'utf8'
    )
    // 后台角色接口只提供 GET（只读），不存在修改/新增角色定义的接口
    expect(backend).toContain('@GetMapping')
    expect(backend).not.toMatch(/@(Put|Post|Delete|Patch)Mapping/)
    const rolesApi = read('services/dashboardApi.js').match(/getRoles[\s\S]*?\},\n/)?.[0] ?? ''
    expect(rolesApi).not.toContain("method: 'PUT'")
    // 用户管理可分配部门与角色，且限定超级管理员
    expect(page).toContain('isSuperAdmin')
    expect(page).toContain('form.department')
    expect(page).toContain(':disabled="!isSuperAdmin"')
    expect(page).toContain('角色为系统预置，不可新增或修改定义')
    // 编辑时姓名不可改
    expect(page).toContain(':disabled="!!editing"')
  })

  it('加载资料/偏好后不会把表单误标为未保存', () => {
    const info = read('components/profile/ProfileInfo.vue')
    expect(info).toContain("flush: 'sync'")
    expect(info).toMatch(/Object\.assign\(profile, data\)[\s\S]*?dirty\.value = false/)
    const pref = read('components/profile/NotificationPreference.vue')
    expect(pref).toContain("flush: 'sync'")
    expect(pref).toMatch(/dirty\.value = false/)
    const theme = read('components/profile/ThemeLanguage.vue')
    expect(theme).toContain("flush: 'sync'")
    expect(theme).toMatch(/dirty\.value = false/)
  })
})

describe('getRoleLabel 兼容后端下划线角色码', () => {
  it('下划线 role_code 能映射为正确中文角色名', () => {
    expect(getRoleLabel('ai_engineer')).toBe('AI工程师')
    expect(getRoleLabel('system_admin')).toBe('系统管理员')
    expect(getRoleLabel('emergency_commander')).toBe('应急指挥')
    expect(getRoleLabel('ai-engineer')).toBe('AI工程师')
    expect(getRoleLabel('admin')).toBe('超管')
  })

  it('未知角色不再兜底成管理员', () => {
    expect(getRoleLabel('')).toBe('未知角色')
    expect(getRoleLabel('duty')).toBe('未知角色')
  })
})