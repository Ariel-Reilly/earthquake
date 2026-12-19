<template>
  <!-- 09 用户与权限（v7 设计稿 + 真实账号 / 角色 / 权限矩阵） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>用户与权限</h1>
          <p>在册账号 {{ users.length }} 个　·　{{ roles.length }} 个岗位角色　·　启用 {{ enabledCount }} 人　·　停用 {{ users.length - enabledCount }} 人</p>
        </div>
        <div class="sp"></div>
        <div class="inp ph" style="width:200px">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input v-model.trim="keyword" type="text" placeholder="搜索姓名 / 账号 / 手机" />
        </div>
        <span class="btn gh" @click="go('/dashboard/audit-log')">操作日志</span>
        <span class="btn" @click="openCreate">＋ 新建账号</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <!-- 角色卡 -->
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:10px;flex:none">
        <div
          v-for="(r, i) in roles"
          :key="r.code"
          style="padding:14px 14px 12px;border-radius:10px;cursor:pointer"
          :style="roleFilter === r.code
            ? { background: 'linear-gradient(180deg,#17251F,#111815)', border: '1px solid rgba(85,223,196,.45)', boxShadow: '0 1px 0 rgba(255,255,255,.06) inset' }
            : { background: 'linear-gradient(180deg,#151A1D,#101416)', border: '1px solid var(--line)', boxShadow: '0 1px 0 rgba(255,255,255,.04) inset', opacity: i === roles.length - 1 ? 0.9 : 1 }"
          @click="roleFilter = roleFilter === r.code ? '' : r.code"
        >
          <div style="font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" :title="r.description">{{ r.name }}</div>
          <div class="mono" style="font-size:26px;font-weight:600;margin-top:6px;line-height:1" :style="{ color: roleFilter === r.code ? 'var(--green2)' : '' }">{{ countByRole(r.code) }}<span style="font-size:11.5px;color:var(--ink3);margin-left:4px;font-weight:400">人</span></div>
          <div style="display:flex;gap:5px;margin-top:10px;flex-wrap:wrap">
            <span class="bd" :class="roleFilter === r.code || r.code === 'admin' ? 'g' : 'k'">{{ permTag(r.code) }}</span>
            <span class="bd k">{{ permCount(r.code) }} 项</span>
          </div>
        </div>
      </div>

      <div style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 284px;gap:16px">
        <!-- 账号表 -->
        <div class="panel">
          <div class="ph2">
            <b>账号列表</b><s>共 {{ filteredUsers.length }} 个</s>
            <div class="r" style="display:flex;gap:6px">
              <span class="bd" :class="statusFilter === 'all' ? 'g' : 'k'" style="cursor:pointer" @click="statusFilter = 'all'">全部</span>
              <span class="bd" :class="statusFilter === '启用' ? 'g' : 'k'" style="cursor:pointer" @click="statusFilter = '启用'">启用</span>
              <span class="bd" :class="statusFilter === '停用' ? 'g' : 'k'" style="cursor:pointer" @click="statusFilter = '停用'">停用</span>
            </div>
          </div>
          <div class="scrolly" style="flex:1;min-height:0">
            <table>
              <colgroup><col style="width:26%"><col style="width:15%"><col style="width:14%"><col style="width:13%"><col style="width:8%"><col style="width:14%"><col style="width:10%"></colgroup>
              <thead><tr><th>姓名 / 账号</th><th>岗位角色</th><th>所属部门</th><th>手机</th><th>状态</th><th>最近登录</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-if="!filteredUsers.length"><td colspan="7" style="text-align:center;color:var(--ink3);padding:30px 0">没有符合条件的账号</td></tr>
                <tr v-for="u in filteredUsers" :key="u.id">
                  <td>
                    <span :style="avatarStyle(u)" style="display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;font-size:11px;margin-right:8px;vertical-align:middle">{{ (u.realName || u.username || '?')[0] }}</span>
                    <span class="pri" style="vertical-align:middle">{{ u.realName || u.username }}</span>
                    <span class="mono" style="font-size:11px;color:var(--ink3);margin-left:4px">{{ u.username }}</span>
                  </td>
                  <td>{{ roleName(u.roleCode) }}</td>
                  <td>{{ u.department || '未分配' }}</td>
                  <td class="mono">{{ maskPhone(u.phone) }}</td>
                  <td><span class="st" :class="u.status === '启用' ? 'g' : ''"><i></i>{{ u.status || '启用' }}</span></td>
                  <td class="mono" :class="u.lastLoginAt ? '' : 'c-k'">{{ u.lastLoginAt ? fmtMd(u.lastLoginAt) : '尚未登录' }}</td>
                  <td><a class="lnk" @click="openEdit(u)">编辑</a></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- 右 -->
        <div style="display:flex;flex-direction:column;gap:16px;min-height:0">
          <div class="panel" style="flex:none;padding:16px 18px">
            <div style="display:flex;align-items:center;justify-content:space-between"><b style="font-size:13.5px;font-weight:600">近 7 日活跃</b><span class="mono" style="font-size:11.5px;color:var(--ink3)">最近 {{ latestLoginText }}</span></div>
            <div style="display:flex;align-items:baseline;gap:6px;margin-top:12px">
              <span class="mono" style="font-size:36px;font-weight:600;line-height:1">{{ active7d }}</span>
              <span class="mono" style="font-size:15px;color:var(--ink3)">/ {{ users.length }}</span>
              <span style="font-size:12px;color:var(--ink3);margin-left:auto">活跃率 {{ activePct }}%</span>
            </div>
            <div style="height:5px;border-radius:3px;background:#1E2326;margin-top:12px;overflow:hidden"><u :style="{ width: activePct + '%' }" style="display:block;height:100%;border-radius:3px;background:var(--green2)"></u></div>
            <div style="display:flex;gap:18px;margin-top:12px;font-size:12px;color:var(--ink3)">
              <span>今日登录 <b class="mono c-g" style="font-weight:500">{{ loggedToday }} 人</b></span>
              <span>从未登录 <b class="mono" style="color:var(--ink);font-weight:500">{{ neverLogged }}</b></span>
            </div>
          </div>
          <div class="panel" style="flex:1;min-height:0">
            <div class="ph2"><b>权限说明</b><s>{{ activeRole?.name || '—' }}</s></div>
            <div class="scrolly" style="flex:1;min-height:0;padding:14px 16px;display:flex;flex-direction:column;gap:10px">
              <div v-for="g in permGroups" :key="g.key" style="padding:11px 13px;border-radius:8px" :style="g.items.length ? 'background:rgba(46,196,166,.07);border:1px solid rgba(46,196,166,.24)' : 'background:#0F1315;border:1px solid var(--line)'">
                <div style="font-size:11.5px" :style="{ color: g.items.length ? 'var(--green2)' : 'var(--ink3)' }">{{ g.title }} · {{ g.items.length }} 项</div>
                <div style="font-size:13px;margin-top:3px" :style="{ color: g.items.length ? '' : 'var(--ink3)' }">{{ g.items.length ? g.text : g.empty }}</div>
              </div>
            </div>
            <div style="flex:none;padding:14px 16px;border-top:1px solid var(--line);display:flex;gap:10px">
              <span class="btn" style="flex:1" @click="openMatrix(false)">角色与权限</span>
              <span class="btn gh" style="flex:1" @click="openMatrix(true)">权限矩阵</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建 / 编辑账号 -->
    <V7Modal :open="userOpen" :title="editing ? '编辑账号 · ' + (editing.realName || editing.username) : '新建账号'" :width="540" @close="userOpen = false">
      <div class="v7ov-grid">
        <div class="v7ov-row"><span>姓名</span><input v-model="form.realName" class="v7ov-in" :disabled="!!editing" placeholder="真实姓名（实名信息）" /></div>
        <div class="v7ov-row"><span>账号</span><input v-model="form.username" class="v7ov-in" :disabled="!!editing" placeholder="登录用户名" /></div>
        <div class="v7ov-row"><span>手机</span><input v-model="form.phone" class="v7ov-in" placeholder="11 位手机号" /></div>
        <div class="v7ov-row"><span>岗位角色</span>
          <select v-model="form.roleCode" :disabled="!isSuperAdmin">
            <option v-for="r in roles" :key="r.code" :value="r.code">{{ r.name }}</option>
          </select>
        </div>
        <div class="v7ov-row"><span>所属部门</span>
          <input v-model="form.department" class="v7ov-in" :disabled="!isSuperAdmin" placeholder="如 应急管理中心 / AI研发部" />
        </div>
        <div class="v7ov-row"><span>所属区域</span>
          <select v-model="form.regionCode">
            <option value="">未指定</option>
            <option v-for="(label, code) in REGION_NAMES" :key="code" :value="code">{{ label }}</option>
          </select>
        </div>
        <div class="v7ov-row"><span>状态</span>
          <select v-model="form.status"><option value="启用">启用</option><option value="停用">停用</option></select>
        </div>
      </div>
      <div v-if="!editing" class="v7ov-row"><span>初始密码</span><input v-model="form.password" class="v7ov-in" type="password" placeholder="至少 6 位，默认 123456" /></div>
      <p class="v7ov-note" style="margin:6px 0 0">姓名创建后不可修改（实名认证）；岗位角色与所属部门仅超级管理员可分配，角色为系统预置，不可新增或修改定义。</p>
      <p v-if="formError" style="color:#FF9785;font-size:12.5px;margin:4px 0 0">{{ formError }}</p>
      <template #footer>
        <button v-if="editing" class="v7ov-btn gh" type="button" :disabled="busy" @click="toggleEnable"> {{ editing.status === '启用' ? '停用账号' : '启用账号' }}</button>
        <button v-if="editing" class="v7ov-btn gh" type="button" :disabled="busy" @click="resetPwd">重置密码</button>
        <span style="flex:1"></span>
        <button class="v7ov-btn gh" type="button" @click="userOpen = false">取消</button>
        <button class="v7ov-btn" type="button" :disabled="busy" @click="saveUser">{{ busy ? '保存中…' : '保存' }}</button>
      </template>
    </V7Modal>

    <!-- 权限矩阵 -->
    <V7Modal :open="matrixOpen" :title="matrixAll ? '角色权限矩阵' : '角色与权限 · ' + (activeRole?.name || '')" :width="640" @close="matrixOpen = false">
      <template v-if="matrixAll">
        <p class="v7ov-note" style="margin:0 0 10px">以下为系统预置的 7 个岗位角色及其权限定义，只读展示，不可修改或新增；超级管理员仅可在账号编辑中为用户分配角色。</p>
        <div v-for="r in roles" :key="r.code" style="padding:9px 0;border-bottom:1px solid #222A2E">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <b style="font-size:13px">{{ r.name }} <span class="mono" style="color:#7F8990;font-weight:400;font-size:11.5px">{{ r.code }}</span></b>
            <span class="bd k">{{ permCount(r.code) }} 项权限</span>
          </div>
          <div style="font-size:12px;color:#7F8990;margin-top:4px">{{ r.description }}</div>
        </div>
      </template>
      <template v-else>
        <p class="v7ov-note" style="margin:0 0 10px">{{ activeRole?.description }}　·　共 {{ activePerms.length }} 项权限</p>
        <div v-for="g in allGroups" :key="g.key" style="margin-bottom:10px">
          <div style="font-size:12px;color:#7F8990;margin-bottom:4px">{{ g.title }}</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px">
            <span v-for="p in g.items" :key="p" class="bd k" style="font-size:11px">{{ p }}</span>
            <span v-if="!g.items.length" style="font-size:12px;color:#5E676D">无</span>
          </div>
        </div>
      </template>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="matrixOpen = false">关闭</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, reactive, ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthRole } from '../../stores/auth'
import { v7Confirm, v7Ask } from '../../composables/useV7Ui'
import V7Modal from '../../components/v7/V7Modal.vue'
import { fmtMd, regionName, REGION_NAMES } from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const router = useRouter()
// 部门分配与角色调整仅超级管理员（admin）可操作；角色定义为系统预置，不可修改
const isSuperAdmin = computed(() => getAuthRole() === 'admin')

const error = ref('')
const users = ref([])
const roles = ref([])
const matrix = ref({})
const keyword = ref('')
const statusFilter = ref('all')
const roleFilter = ref('')

const userOpen = ref(false)
const editing = ref(null)
const busy = ref(false)
const formError = ref('')
const form = reactive({ realName: '', username: '', phone: '', roleCode: 'attendant', department: '', regionCode: '500103', status: '启用', password: '' })

const matrixOpen = ref(false)
const matrixAll = ref(false)

function go(p) {
  router.push(p)
}
function roleName(code) {
  return roles.value.find((r) => r.code === code)?.name || code || '—'
}
function countByRole(code) {
  return users.value.filter((u) => u.roleCode === code).length
}
function perms(code) {
  return matrix.value[code] || []
}
function permCount(code) {
  return perms(code).length
}
function maskPhone(p) {
  if (!p) return '—'
  return String(p).replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')
}
function avatarStyle(u) {
  const colors = [
    ['var(--tint)', 'var(--green2)'],
    ['rgba(226,174,88,.16)', 'var(--amber)'],
    ['rgba(132,160,238,.16)', '#AFC0F5'],
    ['#1C2226', 'var(--ink2)'],
  ]
  const c = colors[(u.id || 0) % colors.length]
  return { background: c[0], color: c[1] }
}

const enabledCount = computed(() => users.value.filter((u) => (u.status || '启用') === '启用').length)

const PERM_GROUPS = [
  { key: 'act', title: '可处置', prefixes: ['warnings:', 'confirmation:', 'emergency:', 'hazards:'], example: '预警 · 派单 · 续报 · 核验', empty: '无处置权限' },
  { key: 'dispatch', title: '可调度', prefixes: ['resource:', 'personnel:', 'tasks:', 'plans:'], example: '队伍 · 资源 · 装备', empty: '无调度权限' },
  { key: 'manage', title: '可管理', prefixes: ['users:', 'roles:', 'settings:', 'audit:', 'backup:', 'datasource:', 'system:', 'devices:create', 'ai:model'], example: '账号 · 配置 · 审计导出', empty: '无管理权限' },
  { key: 'other', title: '只读 / 其他', other: true, example: '只读查看与个人设置', empty: '无其他权限' },
]
const ALL_GROUPS = [
  { key: 'warnings', title: '预警与事件', prefixes: ['warnings:', 'events:', 'confirmation:'] },
  { key: 'emergency', title: '应急与资源', prefixes: ['emergency:', 'resource:', 'plans:', 'personnel:'] },
  { key: 'devices', title: '设备与监测', prefixes: ['devices:', 'monitor:', 'map:', 'inspection:'] },
  { key: 'data', title: '数据与 AI', prefixes: ['data:', 'datasource:', 'analytics:', 'reports:', 'ai:', 'hazards:'] },
  { key: 'system', title: '系统管理', prefixes: ['users:', 'roles:', 'settings:', 'audit:', 'backup:', 'system:', 'messages:', 'notice:'] },
]
function matches(perm, g) {
  return g.prefixes.some((p) => perm.startsWith(p))
}

const activeRole = computed(() => {
  const code = roleFilter.value || roles.value[0]?.code
  return roles.value.find((r) => r.code === code) || null
})
function permTag(code) {
  if (code === 'admin') return '全部权限'
  const list = perms(code)
  const hit = PERM_GROUPS.slice(0, 3).map((g) => ({ title: g.title, n: list.filter((p) => matches(p, g)).length })).sort((a, b) => b.n - a.n)[0]
  return hit && hit.n ? hit.title.replace('可', '') : '只读'
}
const activePerms = computed(() => (activeRole.value ? perms(activeRole.value.code) : []))
const permGroups = computed(() =>
  PERM_GROUPS.map((g) => {
    const items = g.other ? activePerms.value.filter((p) => !PERM_GROUPS.slice(0, 3).some((x) => matches(p, x))) : activePerms.value.filter((p) => matches(p, g))
    return { ...g, items, text: g.example }
  })
)
const allGroups = computed(() => ALL_GROUPS.map((g) => ({ ...g, items: activePerms.value.filter((p) => matches(p, g)) })))

const filteredUsers = computed(() => {
  const kw = keyword.value.toLowerCase()
  return users.value.filter((u) => {
    if (roleFilter.value && u.roleCode !== roleFilter.value) return false
    if (statusFilter.value !== 'all' && (u.status || '启用') !== statusFilter.value) return false
    if (!kw) return true
    return [u.realName, u.username, u.phone].some((x) => String(x || '').toLowerCase().includes(kw))
  })
})

const active7d = computed(() => {
  const cutoff = Date.now() - 7 * 86400000
  return users.value.filter((u) => u.lastLoginAt && new Date(u.lastLoginAt).getTime() >= cutoff).length
})
const loggedToday = computed(() => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return users.value.filter((u) => {
    const t = new Date(u.lastLoginAt)
    return !isNaN(t) && `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}` === today
  }).length
})
const activePct = computed(() => (users.value.length ? Math.round((active7d.value / users.value.length) * 100) : 0))
const neverLogged = computed(() => users.value.filter((u) => !u.lastLoginAt).length)
const latestLoginText = computed(() => {
  const times = users.value.map((u) => u.lastLoginAt).filter(Boolean).sort()
  return times.length ? fmtMd(times[times.length - 1]) : '—'
})

function openCreate() {
  editing.value = null
  formError.value = ''
  Object.assign(form, { realName: '', username: '', phone: '', roleCode: 'attendant', department: '', regionCode: '500103', status: '启用', password: '' })
  userOpen.value = true
}
function openEdit(u) {
  editing.value = u
  formError.value = ''
  Object.assign(form, { realName: u.realName || '', username: u.username || '', phone: u.phone || '', roleCode: u.roleCode || 'attendant', department: u.department || '', regionCode: u.regionCode || '', status: u.status || '启用', password: '' })
  userOpen.value = true
}

async function saveUser() {
  if (!form.realName.trim()) return (formError.value = '请输入姓名')
  if (!editing.value && !form.username.trim()) return (formError.value = '请输入账号')
  if (editing.value) {
    busy.value = true
    formError.value = ''
    try {
      await dashboardApi.updateUser(editing.value.id, { phone: form.phone.trim(), roleCode: form.roleCode, department: (form.department || '').trim(), regionCode: form.regionCode, status: form.status })
      emit('notify', `账号已更新：${form.realName.trim()}`)
      userOpen.value = false
      await reload()
    } catch (e) {
      formError.value = e?.message || '保存失败'
    } finally {
      busy.value = false
    }
  } else {
    if (form.password && form.password.length < 6) return (formError.value = '初始密码长度至少 6 位')
    busy.value = true
    formError.value = ''
    try {
      await dashboardApi.createUser({ username: form.username.trim(), realName: form.realName.trim(), phone: form.phone.trim(), roleCode: isSuperAdmin.value ? form.roleCode : 'attendant', department: isSuperAdmin.value ? (form.department || '').trim() : '', regionCode: form.regionCode, status: form.status, password: form.password || '123456' })
      emit('notify', `账号已创建：${form.realName.trim()}`)
      userOpen.value = false
      await reload()
    } catch (e) {
      formError.value = e?.message || '创建失败'
    } finally {
      busy.value = false
    }
  }
}

async function toggleEnable() {
  const u = editing.value
  if (!u || busy.value) return
  const target = (u.status || '启用') === '启用' ? '停用' : '启用'
  const ok = await v7Confirm({ title: target + '账号', text: `确认${target}「${u.realName || u.username}」的账号？`, ok: target, danger: target === '停用' })
  if (!ok) return
  busy.value = true
  try {
    await dashboardApi.updateUser(u.id, { status: target })
    emit('notify', `已${target}账号：${u.realName || u.username}`)
    userOpen.value = false
  } catch (e) {
    emit('notify', `操作失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
  await reload()
}

async function resetPwd() {
  const u = editing.value
  if (!u || busy.value) return
  const pwd = await v7Ask({ title: '重置密码', label: `为「${u.realName || u.username}」设置新密码（至少 6 位）`, placeholder: '新密码', ok: '重置' })
  if (pwd == null) return
  if (pwd.length < 6) return emit('notify', '密码长度至少 6 位')
  busy.value = true
  try {
    await dashboardApi.resetUserPassword(u.id, pwd)
    emit('notify', `已重置 ${u.realName || u.username} 的密码`)
  } catch (e) {
    emit('notify', `重置失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
}

function openMatrix(all) {
  matrixAll.value = all
  matrixOpen.value = true
}

async function reload() {
  error.value = ''
  try {
    const [us, rl, mx] = await Promise.all([
      dashboardApi.getUsers({ page: 1, size: 200 }),
      dashboardApi.getRoles(),
      dashboardApi.getPermissionMatrix().catch(() => ({})),
    ])
    users.value = us?.items ?? us?.records ?? []
    roles.value = Array.isArray(rl) ? rl : []
    matrix.value = mx?.matrix || {}
  } catch (e) {
    error.value = e?.message || '未知错误'
  }
}

onMounted(reload)
</script>