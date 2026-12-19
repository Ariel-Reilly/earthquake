// 真机验证：手机号 / 邮箱注册登录全链路（依赖本机 Docker 容器 disasterguard-redis / disasterguard-postgres）
import { execFileSync } from 'node:child_process'

const apiBase = 'http://127.0.0.1:8080/api'
const ts = Date.now().toString().slice(-6)
const phone = `139${ts}00`
const email = `e2e_${ts}@example.com`
const pwd = 'Admin12345'

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(apiBase + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await res.json() } catch {}
  return { status: res.status, data }
}
const login = (username, password = 'admin123') =>
  api('/auth/login', { method: 'POST', body: { username, password } }).then((r) => r.data?.data)
const redisCli = (args) => execFileSync('docker', ['exec', 'disasterguard-redis', 'redis-cli', '--no-auth-warning', '-a', 'CHANGE_ME__dev_redis_password_2026', ...args], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
const redisGet = (key) => redisCli(['--raw', 'GET', key])
const redisSet = (key, val) => redisCli(['--raw', 'SET', key, val, 'EX', '300'])
const captchaCodeOf = async () => {
  // 图形验证码接口按 IP 限流，若触发 429 则按 retryAfter 等待后重试
  let res = await api('/auth/captcha')
  for (let i = 0; i < 4 && res.data?.code === 429; i++) {
    await new Promise((r) => setTimeout(r, (res.data.retryAfter || 60) * 1000 + 1000))
    res = await api('/auth/captcha')
  }
  const c = res.data?.data
  return { captchaId: c.captchaId, captchaCode: redisGet(`captcha:${c.captchaId}`) }
}
const psql = (sql) => execFileSync('docker', ['exec', 'disasterguard-postgres', 'psql', '-U', 'disasterguard', '-d', 'disasterguard', '-tAc', sql], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()

const results = []
const check = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`)
}

// ---------- 1. 登录标识 ----------
const admin = await login('admin')
const adminToken = admin.token
check('用户名登录仍可用（admin）', admin?.user?.username === 'admin')

const byPhone = await login('13800000006')
check('手机号登录（aiengineer 13800000006）', byPhone?.user?.username === 'aiengineer' && byPhone?.user?.role === 'ai_engineer', JSON.stringify(byPhone?.user || byPhone))
const byEmail = await login('AI@disasterguard.com')
check('邮箱登录不区分大小写', byEmail?.user?.username === 'aiengineer', JSON.stringify(byEmail?.user || byEmail))
const wrong = await api('/auth/login', { method: 'POST', body: { username: '13800000006', password: 'wrong-pass' } })
check('手机号 + 错误密码被拒绝', wrong.status !== 200 || wrong.data?.code !== 0)

// ---------- 2. 注册校验 ----------
const cap1 = await captchaCodeOf()
const basePayload = {
  password: pwd, confirmPassword: pwd, realName: '端到端测试', idCard: '110101199001011234',
  department: '值班测试部', position: '值班员', roleCode: 'attendant', regionCode: '500103',
  applyReason: '自动化测试注册值班员账号用于验证手机号邮箱登录', agreed: true,
  captchaId: cap1.captchaId, captchaCode: cap1.captchaCode,
}
const empty = await api('/auth/register', { method: 'POST', body: { ...basePayload, phone: '', email: '', phoneCode: '', emailCode: '' } })
check('手机号与邮箱都不填被拒绝', empty.status === 400 && empty.data?.message?.includes('至少填写一项'), empty.data?.message)

// ---------- 3. 仅手机号注册 ----------
const sentPhone = await api('/auth/register/send-code', { method: 'POST', body: { type: 'phone', target: phone } })
// 开发环境短信有测试收件人白名单会拦截真实下发；被拦截时直接把验证码写入 Redis 模拟短信到达
if (sentPhone.data?.code !== 0) {
  redisSet(`sms:${phone}`, '135790')
}
const smsCode = sentPhone.data?.code === 0 ? redisGet(`sms:${phone}`) : '135790'
const cap2 = await captchaCodeOf()
const regPhone = await api('/auth/register', {
  method: 'POST',
  body: { ...basePayload, captchaId: cap2.captchaId, captchaCode: cap2.captchaCode, phone, email: '', phoneCode: smsCode, emailCode: '' },
})
// 注：邮箱留空字符串、不填邮箱验证码
check('仅手机号注册申请提交成功（无需用户名/邮箱验证码）', regPhone.data?.code === 0, JSON.stringify(regPhone.data))

const stPhone = await api(`/auth/register/status?username=${phone}`)
check('按手机号查询待审核状态', stPhone.data?.data?.status === '待审核', JSON.stringify(stPhone.data?.data))

const appRow = psql(`SELECT id || '|' || username || '|' || phone || '|' || COALESCE(email,'') FROM sys_user_application WHERE phone='${phone}' ORDER BY id DESC LIMIT 1`).split('|')
check('申请单自动生成用户名且空邮箱存空串', appRow[1] === `u${phone}` && appRow[2] === phone && appRow[3] === '', appRow.join('|'))
const approve = await api(`/admin/applications/${appRow[0]}/approve`, { method: 'POST', token: adminToken })
check('超管审核通过手机号注册申请', approve.data?.code === 0, JSON.stringify(approve.data))

const phoneLogin = await login(phone, pwd)
check('审核通过后可用手机号登录', phoneLogin?.user?.username === `u${phone}`, JSON.stringify(phoneLogin?.user || phoneLogin))
const phoneProfile = await api('/profile', { token: phoneLogin?.token })
check('注册部门写入个人中心', phoneProfile.data?.data?.department === '值班测试部', phoneProfile.data?.data?.department)

const dupCheck = await api('/auth/register', { method: 'POST', body: { ...basePayload, phone: '13800000006', email: '', phoneCode: '000000' } })
check('已注册手机号不可重复注册', dupCheck.data?.code === 40003 || dupCheck.data?.code === 40006, `code=${dupCheck.data?.code}`)

// ---------- 4. 仅邮箱注册 ----------
const sentEmail = await api('/auth/register/send-code', { method: 'POST', body: { type: 'email', target: email } })
check('发送邮箱验证码', sentEmail.data?.code === 0, sentEmail.data?.message)
const emailCode = redisGet(`email:${email}`)
const cap3 = await captchaCodeOf()
const regEmail = await api('/auth/register', {
  method: 'POST',
  body: { ...basePayload, realName: '邮箱测试', captchaId: cap3.captchaId, captchaCode: cap3.captchaCode, phone: '', email, phoneCode: '', emailCode },
})
check('仅邮箱注册申请提交成功（无需用户名/手机号验证码）', regEmail.data?.code === 0, JSON.stringify(regEmail.data))

const stEmail = await api(`/auth/register/status?username=${encodeURIComponent(email)}`)
check('按邮箱查询待审核状态', stEmail.data?.data?.status === '待审核', JSON.stringify(stEmail.data?.data))

const appEmail = psql(`SELECT id || '|' || username || '|' || COALESCE(phone,'') || '|' || email FROM sys_user_application WHERE email='${email}' ORDER BY id DESC LIMIT 1`).split('|')
check('邮箱注册自动生成用户名且空手机号存空串', /^e2e_/.test(appEmail[1]) && appEmail[1].length <= 32 && appEmail[2] === '' && appEmail[3] === email, appEmail.join('|'))
const approveEmail = await api(`/admin/applications/${appEmail[0]}/approve`, { method: 'POST', token: adminToken })
check('超管审核通过邮箱注册申请', approveEmail.data?.code === 0, JSON.stringify(approveEmail.data))

const emailLogin = await login(email, pwd)
check('审核通过后可用邮箱登录', emailLogin?.user?.username === appEmail[1], `username=${emailLogin?.user?.username}`)
const emailProfile = await api('/profile', { token: emailLogin?.token })
check('邮箱注册账号资料含姓名/部门与邮箱', emailProfile.data?.data?.department === '值班测试部' && emailProfile.data?.data?.email === email, JSON.stringify({ d: emailProfile.data?.data?.department, e: emailProfile.data?.data?.email }))

// ---------- 5. 清理测试数据 ----------
const unames = [`u${phone}`, appEmail[1]].filter((x) => x && x !== 'undefined')
for (const u of unames) {
  for (const table of ['user_profile', 'sys_user']) {
    try { psql(`DELETE FROM ${table} WHERE username='${u}'`) } catch {}
  }
}
try { psql(`DELETE FROM sys_user_application WHERE phone='${phone}' OR email='${email}'`) } catch {}
const left = psql(`SELECT COUNT(*) FROM sys_user WHERE username IN ('${unames.join("','")}')`)
check('测试账号已清理', left === '0')

const failed = results.filter((r) => !r.pass)
console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
process.exit(failed.length ? 1 : 0)
