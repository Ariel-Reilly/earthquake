// 验证全平台实名认证：用户名/姓名/部门/角色均不可自助修改；超管可分配角色与部门
const base = 'http://127.0.0.1:8080/api'
const ts = Date.now().toString().slice(-6)
const tempUser = `e2e_${ts}`

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await res.json() } catch {}
  return { status: res.status, data }
}
async function login(username, password = 'admin123') {
  const r = await api('/auth/login', { method: 'POST', body: { username, password } })
  return r.data?.data
}
const results = []
const check = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`)
}

const admin = await login('admin')
const adminToken = admin.token

const created = await api('/users', {
  method: 'POST', token: adminToken,
  body: { username: tempUser, realName: '实名测试', phone: '13800009999', roleCode: 'attendant', department: '应急管理中心', regionCode: '500103', status: '启用', password: 'admin123' },
})
const uid = created.data?.data?.id
check('超管创建账号并分配部门', created.data?.code === 0 && created.data?.data?.department === '应急管理中心')

const temp = await login(tempUser)
const tempToken = temp.token
const prof0 = await api('/profile', { token: tempToken })
check('资料读取：姓名/部门/用户名', prof0.data?.data?.name === '实名测试' && prof0.data?.data?.department === '应急管理中心' && prof0.data?.data?.username === tempUser)

// 本人尝试篡改：用户名/姓名/部门/角色全部被忽略，仅手机号生效
const upd = await api('/profile', {
  method: 'PUT', token: tempToken,
  body: { username: 'hacked_' + ts, phone: '13900001111', name: '篡改姓名', department: '篡改部门', role: 'admin' },
})
const p = upd.data?.data
check('保存成功且仅手机号生效', upd.data?.code === 0 && p?.phone === '13900001111')
check('用户名不可修改', p?.username === tempUser, `username=${p?.username}`)
check('姓名不可修改（实名认证）', p?.name === '实名测试', `name=${p?.name}`)
check('部门不可自行修改', p?.department === '应急管理中心', `department=${p?.department}`)
check('角色不可自行修改', p?.role === 'attendant', `role=${p?.role}`)
const stillValid = await api('/profile', { token: tempToken })
check('原 token 与原用户名仍有效', stillValid.data?.code === 0 && stillValid.data?.data?.username === tempUser)

// 超管修改他人角色与部门；姓名不可改
const updUser = await api(`/users/${uid}`, { method: 'PUT', token: adminToken, body: { roleCode: 'expert', department: 'AI研发部', realName: '改名尝试' } })
check('超管可调整他人角色与部门', updUser.data?.code === 0 && updUser.data?.data?.roleCode === 'expert' && updUser.data?.data?.department === 'AI研发部')
check('超管也不能改实名姓名', updUser.data?.data?.realName === '实名测试')

// 非超管不可分配角色/部门
const sys = await login('sysadmin')
const forbidRole = await api(`/users/${uid}`, { method: 'PUT', token: sys.token, body: { roleCode: 'admin' } })
check('非超管不能修改角色', forbidRole.data?.code === 403)
const forbidDept = await api(`/users/${uid}`, { method: 'PUT', token: sys.token, body: { department: '越权部门' } })
check('非超管不能修改部门', forbidDept.data?.code === 403)

// 角色定义只读
const rolesRes = await api('/roles', { token: adminToken })
const putRole = await api('/roles', { method: 'PUT', token: adminToken, body: { code: 'admin', name: 'x' } })
check('角色列表只读', rolesRes.data?.code === 0 && putRole.status === 405)

await api(`/users/${uid}`, { method: 'DELETE', token: adminToken })
console.log('CLEANUP_PROFILE_USER=' + tempUser)
const failed = results.filter((r) => !r.pass)
console.log(`SUMMARY ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exitCode = 1