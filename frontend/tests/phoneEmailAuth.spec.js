// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '..')
const readFront = (rel) => fs.readFileSync(path.join(root, 'src', rel), 'utf8')
const readBack = (rel) => fs.readFileSync(path.join(root, '../backend/src/main/java/cn/disasterguard', rel), 'utf8')

describe('手机号 / 邮箱注册登录契约', () => {
  it('登录支持 用户名 / 手机号 / 邮箱 三标识', () => {
    const login = readFront('components/welcome/LoginPanel.vue')
    expect(login).toContain('用户名 / 手机号 / 邮箱')
    expect(login).toContain('请输入用户名、手机号或邮箱')

    const svc = readBack('auth/security/DbUserDetailsService.java')
    expect(svc).toContain('findFirstByPhone')
    expect(svc).toContain('findFirstByEmailIgnoreCase')
    expect(svc).toContain('PHONE_PATTERN')
    // 认证主体统一返回规范用户名
    expect(svc).toContain('return buildDetails(user.getUsername()')
  })

  it('注册页不再要求填写用户名，手机号与邮箱至少填一项', () => {
    const page = readFront('views/RegisterPage.vue')
    expect(page).not.toContain('reg-username')
    expect(page).toContain('手机号与邮箱至少填写一项')
    expect(page).toContain('手机号与邮箱至少填写一项并完成验证')
    // 仅对已填写的通道要求对应验证码
    expect(page).toContain("else if (!form.phoneCode.trim()) e.phoneCode = '请填写短信验证码'")
    expect(page).toContain("else if (!form.emailCode.trim()) e.emailCode = '请填写邮箱验证码'")
    // 提交载荷不含 username，改由后端生成
    const submitBlock = page.slice(page.indexOf('dashboardApi.registerRequest({'), page.indexOf('subscribeStatus('))
    expect(submitBlock).not.toContain('username:')
    // 状态查询使用手机号/邮箱
    expect(page).toContain('submittedUsername.value = form.phone.trim() || form.email.trim()')
    expect(page).toContain("dashboardApi.getRegisterStatus(")
  })

  it('后端注册：手机号/邮箱至少一项、自动生成用户名、按填写项校验验证码', () => {
    const svc = readBack('auth/register/service/RegisterService.java')
    expect(svc).toContain('PHONE_PATTERN')
    expect(svc).toContain('EMAIL_PATTERN')
    expect(svc).toContain('手机号与邮箱至少填写一项')
    expect(svc).toContain('generateUsername(phone, email)')
    expect(svc).toContain('verificationCodeService.verify("phone", phone, req.phoneCode())')
    expect(svc).toContain('verificationCodeService.verify("email", email, req.emailCode())')
    expect(svc).toContain('findFirstByPhoneOrderByCreatedAtDesc')
    expect(svc).toContain('findFirstByEmailOrderByCreatedAtDesc')

    const dto = readBack('auth/register/dto/RegisterRequest.java')
    expect(dto).not.toContain('@NotBlank(message = "用户名不能为空")')
    expect(dto).not.toContain('@NotBlank(message = "手机号不能为空")')
    expect(dto).not.toContain('@NotBlank(message = "邮箱不能为空")')
    expect(dto).not.toContain('@NotBlank(message = "短信验证码不能为空")')
    expect(dto).not.toContain('@NotBlank(message = "邮箱验证码不能为空")')
  })

  it('后端测试覆盖手机号/邮箱登录与注册规则', () => {
    const spec = path.resolve(root, '../backend/src/test/java/cn/disasterguard/auth/PhoneEmailAuthTest.java')
    expect(fs.existsSync(spec)).toBe(true)
    const src = fs.readFileSync(spec, 'utf8')
    expect(src).toContain('loginResolvesPhoneToCanonicalUsername')
    expect(src).toContain('loginResolvesEmailCaseInsensitively')
    expect(src).toContain('registerWithPhoneOnlyGeneratesUsernameAndSkipsEmailCode')
    expect(src).toContain('registerWithEmailOnlyGeneratesUsernameFromLocalPart')
    expect(src).toContain('registerWithoutPhoneAndEmailIsRejected')
  })
})