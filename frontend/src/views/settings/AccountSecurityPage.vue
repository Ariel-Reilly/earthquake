<script setup>
/**
 * 账号安全（独立页面 /dashboard/account-security）。
 *
 * 当前账号安全总览：
 * - 顶部大卡片：当前账号基本信息（姓名 / 角色 / 上次登录时间 / 上次登录 IP / 设备）
 * - 主体四个 Tab：
 *   1. 双因子认证 (2FA)：开关 + 三种方式 (TOTP / 短信 / 邮箱) 多选 + 二维码占位 + 备用码 chips + 重新生成
 *   2. 登录历史：时间 / IP / 设备 / 地理位置 / 浏览器 / 状态 / 操作（踢出）
 *   3. 活跃会话：设备 / IP / 登录时间 / 最后活跃 / 操作（登出）
 *   4. 操作审计：时间 / 操作类型 / IP / 详情 / 状态
 *
 * 所有 API 调用均通过 dashboardApi 走真实后端；离线时统一 requireBackend 拒绝并落空态。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import ConfirmDialog from '../../components/common/ConfirmDialog.vue'
import {
  Eye,
  History,
  Key,
  KeyRound,
  LogOut,
  Mail,
  MonitorPlay,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthUser, getRoleLabel, hasPermission } from '../../stores/auth'
import { formatDateTimeText } from '../../utils/dateText'

const props = defineProps({
  searchTerm: { type: String, default: '' },
  userRole: { type: String, default: 'admin' },
})
const emit = defineEmits(['notify'])
const confirmDialogRef = ref(null)

const operator = computed(() => getAuthUser() ?? { name: '李晨曦', role: 'admin', username: 'lichenxi' })
// 账号安全属「个人中心」语义：能进本页（路由要求 profile:edit）即说明有 profile 族权限。
// 旧值 settings:view 与路由/后端漂移，导致 emergency_commander、ai_engineer 进页即整页「无权访问」。
const canView = computed(() => hasPermission(props.userRole || operator.value.role, 'profile:view'))

// 顶部基本信息
const profile = ref(null)
const profileLoading = ref(false)
/** 管理员（admin / system_admin）拥有全局视角：可看所有人的登录历史/会话/审计。 */
const isGlobalView = ref(false)
const lastLoginText = computed(() => profile.value?.lastLoginAt || '—')
const lastIp = computed(() => profile.value?.lastIp || '—')
const lastDevice = computed(() => profile.value?.lastDevice || '—')
const accountName = computed(() => profile.value?.name || operator.value?.name || '—')
const accountRole = computed(() => getRoleLabel(profile.value?.role || operator.value?.role || 'admin'))

// Tab 1: 2FA
const twofa = reactive({
  enabled: false,
  methods: ['totp'],
  qrPayload: '',
  qrUri: '',
  backupCodes: [],
  generatedAt: '',
})
const twofaLoading = ref(false)
const twofaSaving = ref(false)
const twofaCode = ref('')

const METHOD_META = {
  totp:  { label: 'TOTP 验证器', icon: KeyRound,  desc: 'Google Authenticator / Microsoft Authenticator / 1Password' },
  sms:   { label: '短信验证码', icon: Smartphone, desc: '通过预留手机号接收一次性验证码' },
  email: { label: '邮箱验证码', icon: Mail,      desc: '通过工作邮箱接收一次性验证码' },
}

async function loadAccountSecurity() {
  profileLoading.value = true
  twofaLoading.value = true
  try {
    const data = await dashboardApi.getAccountSecurity()
    if (data) {
      // 后端 /api/account/security 返回扁平结构（username/realName/roleCode/email/phone/globalView），
      // 旧代码按 data.profile / data.twofa 读取，导致姓名、邮箱、手机号永远显示 '—'。
      profile.value = {
        username: data.username,
        name: data.realName,
        role: data.roleCode,
        email: data.email,
        phone: data.phone,
        securityLevel: data.securityLevel,
      }
      isGlobalView.value = data.globalView === true
      twofa.enabled = Boolean(data.twoFactorEnabled)
      twofa.methods = ['totp']
      twofa.qrPayload = ''
      twofa.qrUri = ''
      twofa.backupCodes = []
      twofa.generatedAt = ''
    }
  } catch (e) {
    // 离线 / 后端不可达时统一落空态，避免阻塞其它 Tab
    profile.value = null
    twofa.enabled = false
    twofa.methods = []
    twofa.qrPayload = ''
    twofa.qrUri = ''
    twofa.backupCodes = []
    twofa.generatedAt = ''
    emit('notify', e?.message ?? '账号安全数据需要后端支持')
  } finally {
    profileLoading.value = false
    twofaLoading.value = false
  }
}

function toggleMethod(m) {
  const idx = twofa.methods.indexOf(m)
  if (idx >= 0) {
    if (twofa.methods.length === 1) {
      emit('notify', '至少保留一种验证方式')
      return
    }
    twofa.methods.splice(idx, 1)
  } else {
    twofa.methods.push(m)
  }
}

async function save2FA() {
  if (twofaSaving.value) return
  twofaSaving.value = true
  try {
    await dashboardApi.toggle2FA({ enabled: twofa.enabled, methods: [...twofa.methods] })
    emit('notify', twofa.enabled ? '双因子认证已启用' : '双因子认证已关闭')
    await loadAccountSecurity()
  } catch (e) {
    emit('notify', e?.message ?? '保存失败')
  } finally {
    twofaSaving.value = false
  }
}

async function regenerateCodes() {
  const ok = await confirmDialogRef.value?.show({
    title: '确认操作',
    message: '重新生成后将作废所有旧备用码，确认继续？',
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  twofaLoading.value = true
  try {
    const res = await dashboardApi.regenerateBackupCodes()
    if (res?.backupCodes) {
      twofa.backupCodes = [...res.backupCodes]
      twofa.generatedAt = res.generatedAt ?? new Date().toISOString()
      emit('notify', '备用码已重新生成，请妥善保存')
    } else {
      emit('notify', '备用码生成失败')
    }
  } catch (e) {
    emit('notify', e?.message ?? '生成备用码失败')
  } finally {
    twofaLoading.value = false
  }
}

// Tab 2: 登录历史
const loginHistory = ref({ items: [], total: 0 })
const loginHistoryFilter = reactive({ status: '' })
const loginHistoryLoading = ref(false)

const STATUS_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'SUCCESS', label: '成功' },
  { value: 'FAILED', label: '失败' },
]

async function loadLoginHistory() {
  loginHistoryLoading.value = true
  try {
    const data = await dashboardApi.listLoginHistory({
      status: loginHistoryFilter.status || undefined,
      size: 100,
    })
    loginHistory.value = data ?? { items: [], total: 0 }
  } catch (e) {
    loginHistory.value = { items: [], total: 0 }
    emit('notify', e?.message ?? '登录历史加载失败')
  } finally {
    loginHistoryLoading.value = false
  }
}

async function kickSessionFromHistory(id) {
  const ok = await confirmDialogRef.value?.show({
    title: '确认操作',
    message: '确定将该登录记录关联的会话踢出？',
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  try {
    await dashboardApi.revokeSession(id)
    emit('notify', '已踢出该会话')
    await loadLoginHistory()
  } catch (e) {
    emit('notify', e?.message ?? '操作失败')
  }
}

// Tab 3: 活跃会话
// 后端 /api/account/sessions 返回 List<Map>（不是 PageResponse）。旧代码读 .records，
// 导致「活跃会话」页签永远空。这里统一包成 {records,total} 供模板使用。
const sessions = ref({ records: [], total: 0 })
const sessionsLoading = ref(false)

async function loadActiveSessions() {
  sessionsLoading.value = true
  try {
    const data = await dashboardApi.listActiveSessions()
    const records = Array.isArray(data) ? data : (data?.records ?? [])
    sessions.value = { records, total: records.length }
  } catch (e) {
    sessions.value = { records: [], total: 0 }
    emit('notify', e?.message ?? '活跃会话加载失败')
  } finally {
    sessionsLoading.value = false
  }
}

async function revokeOne(id) {
  const ok = await confirmDialogRef.value?.show({
    title: '确认操作',
    message: '确认登出该设备？',
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  try {
    await dashboardApi.revokeSession(id)
    emit('notify', '已登出该设备')
    await loadActiveSessions()
  } catch (e) {
    emit('notify', e?.message ?? '操作失败')
  }
}

async function revokeAllOthers() {
  const others = (sessions.value.records ?? []).filter((s) => !s.current)
  if (!others.length) return emit('notify', '没有其它活跃会话')
  const ok = await confirmDialogRef.value?.show({
    title: '确认操作',
    message: `将登出 ${others.length} 个其它设备，确认？`,
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  for (const s of others) {
    try { await dashboardApi.revokeSession(s.id) } catch {}
  }
  emit('notify', '其它设备会话已全部登出')
  await loadActiveSessions()
}

// Tab 4: 操作审计
const audit = ref({ items: [], total: 0 })
const auditFilter = reactive({ type: '' })
const auditLoading = ref(false)

const AUDIT_TYPE_OPTIONS = [
  { value: '', label: '全部' },
  // 值必须与后端 payload.action 的中文一致：后端按 action 精确匹配过滤，
  // 旧值用 PASSWORD_CHANGE 这类枚举，筛选永远返回空。
  { value: '修改密码', label: '修改密码' },
  { value: '启用两步验证', label: '启用两步验证' },
  { value: '关闭两步验证', label: '关闭两步验证' },
  { value: '登录', label: '登录' },
  { value: '退出登录', label: '退出登录' },
  { value: '修改手机号', label: '修改手机号' },
  { value: '撤销会话', label: '撤销会话' },
]

const auditTypeColor = {
  // 中文键：后端 payload.action 即中文，枚举键已不再使用（保留仅为兼容旧缓存数据）
  修改密码: '#9b761e',
  启用两步验证: '#2c7a3f',
  关闭两步验证: '#c7553b',
  登录: '#6f9e7f',
  退出登录: '#76847a',
  修改手机号: '#5d95c1',
  撤销会话: '#a07ec1',
  PASSWORD_CHANGE: '#9b761e',
  TWOFA_ENABLE: '#2c7a3f',
  TWOFA_DISABLE: '#c7553b',
  LOGIN: '#6f9e7f',
  LOGOUT: '#76847a',
  PROFILE_UPDATE: '#5d95c1',
  BACKUP_CODES_REGENERATE: '#a07ec1',
}

// 活跃会话过滤
const sessionFilter = ref('')
const filteredSessions = computed(() => {
  const list = sessions.value.records ?? []
  if (sessionFilter.value === 'current') return list.filter((s) => s.current)
  if (sessionFilter.value === 'others') return list.filter((s) => !s.current)
  return list
})

async function loadAccountAudit() {
  auditLoading.value = true
  try {
    const data = await dashboardApi.listAccountAudit({
      type: auditFilter.type || undefined,
      size: 100,
    })
    audit.value = data ?? { items: [], total: 0 }
  } catch (e) {
    audit.value = { items: [], total: 0 }
    emit('notify', e?.message ?? '操作审计加载失败')
  } finally {
    auditLoading.value = false
  }
}

// Tab 切换
const activeTab = ref('twofa')
const TABS = [
  { id: 'twofa',     label: '双因子认证', icon: Shield },
  { id: 'history',   label: '登录历史',   icon: History },
  { id: 'sessions',  label: '活跃会话',   icon: MonitorPlay },
  { id: 'audit',     label: '操作审计',   icon: ShieldCheck },
]

function selectTab(id) {
  activeTab.value = id
  if (id === 'history' && !(loginHistory.value.items?.length || loginHistoryLoading.value)) loadLoginHistory()
  if (id === 'sessions' && !(sessions.value.records?.length || sessionsLoading.value)) loadActiveSessions()
  if (id === 'audit' && !(audit.value.items?.length || auditLoading.value)) loadAccountAudit()
}

const refreshingAll = ref(false)
async function refreshAll() {
  if (refreshingAll.value) return
  refreshingAll.value = true
  try {
    await loadAccountSecurity()
    const tasks = []
    if (activeTab.value === 'history') tasks.push(loadLoginHistory())
    if (activeTab.value === 'sessions') tasks.push(loadActiveSessions())
    if (activeTab.value === 'audit') tasks.push(loadAccountAudit())
    if (tasks.length) await Promise.all(tasks)
    emit('notify', '账号安全数据已刷新')
  } finally {
    refreshingAll.value = false
  }
}

// 显示辅助
function timeText(iso) {
  return formatDateTimeText(iso)
}

function relativeText(iso) {
  if (!iso) return '—'
  const diff = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(diff)) return '—'
  const m = Math.floor(diff / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d} 天前`
  return timeText(iso)
}

function statusColor(s) {
  if (s === 'SUCCESS') return '#2c7a3f'
  if (s === 'FAILED') return '#c7553b'
  return '#76847a'
}

function statusLabel(s) {
  if (s === 'SUCCESS') return '成功'
  if (s === 'FAILED') return '失败'
  return s || '—'
}

function auditTypeLabel(t) {
  return AUDIT_TYPE_OPTIONS.find((o) => o.value === t)?.label || t || '—'
}

function auditStatusLabel(s) {
  if (s === 'SUCCESS' || s === 'OK') return '成功'
  if (s === 'FAILED' || s === 'FAIL') return '失败'
  return s || '—'
}

function auditStatusColor(s) {
  if (s === 'SUCCESS' || s === 'OK') return '#2c7a3f'
  if (s === 'FAILED' || s === 'FAIL') return '#c7553b'
  return '#76847a'
}

const backupCodesCopyable = computed(() => twofa.backupCodes.join('\n'))
async function copyBackupCodes() {
  if (!twofa.backupCodes.length) return
  try {
    await navigator.clipboard.writeText(backupCodesCopyable.value)
    emit('notify', '备用码已复制到剪贴板')
  } catch {
    emit('notify', '复制失败，请手动复制')
  }
}

const profileAvatar = computed(() => (accountName.value || '?').charAt(0).toUpperCase())

onMounted(() => {
  loadAccountSecurity()
})
</script>

<template>
  <div class="v7page account-security-shell">
    <div class="stage" style="gap:12px">
      <!-- 页头 -->
      <div class="ph">
        <div>
          <h1>账号安全</h1>
          <p>双因子认证、登录历史、活跃会话与操作审计</p>
        </div>
        <div class="sp"></div>
        <button class="op-btn" :disabled="refreshingAll" @click="refreshAll">
          <RefreshCw :size="14" :class="refreshingAll ? 'spin' : ''" />刷新
        </button>
      </div>

      <section v-if="!canView" class="panel-foot-tip">
        <strong>{{ accountRole }}</strong> 无权访问
      </section>

      <template v-else>
      <!-- 顶部账号基本信息摘要 -->
      <section class="profile-card">
        <div class="profile-left">
          <div class="avatar">{{ profileAvatar }}</div>
          <div class="profile-meta">
            <strong class="name">{{ accountName }}</strong>
            <span class="role-chip" :style="{ background: 'color-mix(in srgb, var(--c-brand) 13%, transparent)', color: 'var(--c-brand)' }">{{ accountRole }}</span>
            <span class="username"><code>@{{ operator?.username || profile?.username || '—' }}</code></span>
          </div>
        </div>
        <div class="profile-grid">
          <div class="info-cell">
            <small>上次登录时间</small>
            <strong>{{ timeText(profile?.lastLoginAt) }}</strong>
            <em>{{ relativeText(profile?.lastLoginAt) }}</em>
          </div>
          <div class="info-cell">
            <small>上次登录 IP</small>
            <strong><code>{{ lastIp }}</code></strong>
            <em>{{ profile?.lastLocation || '未知地区' }}</em>
          </div>
          <div class="info-cell">
            <small>登录设备</small>
            <strong>{{ lastDevice }}</strong>
            <em>{{ profile?.lastOs || '—' }} · {{ profile?.lastBrowser || '—' }}</em>
          </div>
          <div class="info-cell">
            <small>账号状态</small>
            <strong>
              <em class="state-chip" :class="profile?.enabled === false ? 'off' : 'on'">
                {{ profile?.enabled === false ? '已锁定' : '正常' }}
              </em>
            </strong>
            <em>2FA: {{ twofa.enabled ? '已启用' : '未启用' }}</em>
          </div>
        </div>
        <div v-if="profileLoading" class="profile-loading">正在加载账号信息…</div>
      </section>

      <!-- Tabs 导航 -->
      <nav class="settings-tabs" role="tablist">
        <button
          v-for="t in TABS"
          :key="t.id"
          :class="['settings-tab', { 'is-active': activeTab === t.id }]"
          role="tab"
          :aria-selected="activeTab === t.id"
          @click="selectTab(t.id)"
        >
          <component :is="t.icon" :size="14" />
          <span>{{ t.label }}</span>
        </button>
      </nav>

      <div class="as-scroll">
      <!-- Tab 1: 2FA -->
      <section v-if="activeTab === 'twofa'" class="settings-panel twofa-panel">
        <div class="twofa-grid">
          <article class="twofa-card">
            <header class="twofa-card-head">
              <ShieldCheck :size="16" color="#6f9e7f" />
              <strong>启用双因子认证</strong>
              <label class="switch">
                <input type="checkbox" v-model="twofa.enabled" />
                <span class="slider"></span>
              </label>
            </header>
            <div class="method-list">
              <label
                v-for="(meta, key) in METHOD_META"
                :key="key"
                class="method-chip"
                :class="{ active: twofa.methods.includes(key) }"
              >
                <input
                  type="checkbox"
                  :checked="twofa.methods.includes(key)"
                  @change="toggleMethod(key)"
                />
                <component :is="meta.icon" :size="14" />
                <span class="m-label">{{ meta.label }}</span>
                <small class="m-desc">{{ meta.desc }}</small>
              </label>
            </div>
            <div class="twofa-actions">
              <button class="dialog-btn primary" :disabled="twofaSaving" @click="save2FA">
                {{ twofaSaving ? '保存中…' : (twofa.enabled ? '保存并启用' : '保存设置') }}
              </button>
              <span v-if="twofaLoading" class="hint">正在同步服务器配置…</span>
            </div>
          </article>

          <article class="twofa-card">
            <header class="twofa-card-head">
              <Eye :size="16" color="#cbaa76" />
              <strong>扫码绑定 TOTP</strong>
            </header>
            <div class="qr-block">
              <div class="qr-frame">
                <!-- 二维码占位（后端返回 svg / base64 时替换为 :src 即可） -->
                <div class="qr-placeholder">
                  <KeyRound :size="42" color="#6f9e7f" />
                  <small>QR 区域</small>
                </div>
              </div>
              <div class="qr-info">
                <small>otpauth URI</small>
                <code class="qr-uri">{{ twofa.qrUri || 'otpauth://totp/Disasterguard:user@example.com?secret=...' }}</code>
                <small>密钥 / Secret</small>
                <code class="qr-secret">{{ twofa.qrPayload || 'JBSWY3DPEHPK3PXP' }}</code>
                <small>绑定步骤</small>
                <ol class="qr-steps">
                  <li>打开 Google / Microsoft Authenticator</li>
                  <li>扫描上方二维码或手动输入密钥</li>
                  <li>输入 App 一次性 6 位验证码以完成绑定</li>
                </ol>
                <label class="verify-input">
                  <small>验证码</small>
                  <input v-model="twofaCode" maxlength="6" placeholder="6 位数字" />
                </label>
              </div>
            </div>
          </article>

          <article class="twofa-card span-2">
            <header class="twofa-card-head">
              <Key :size="16" color="#d9c040" />
              <strong>备用恢复码</strong>
              <button class="text-btn" :disabled="twofaLoading" @click="regenerateCodes">
                <RefreshCw :size="12" :class="twofaLoading ? 'spin' : ''" />重新生成
              </button>
            </header>
            <p class="muted">
              每个备用码仅可使用一次，遗失手机或验证器时可作为最后手段登录。
              <em v-if="twofa.generatedAt">最近一次生成：{{ timeText(twofa.generatedAt) }}</em>
            </p>
            <ul v-if="twofa.backupCodes.length" class="backup-chips">
              <li v-for="(c, i) in twofa.backupCodes" :key="i">
                <code>{{ c }}</code>
              </li>
            </ul>
            <div v-else class="empty-state small">
              暂无备用码
            </div>
            <div v-if="twofa.backupCodes.length" class="backup-foot">
              <button class="text-btn" @click="copyBackupCodes">
                <Eye :size="12" />一键复制全部
              </button>
              <em class="warn-text">刷新后不再展示，请立即保存</em>
            </div>
          </article>
        </div>

        <aside class="security-hint">
          <strong><Shield :size="13" />安全建议</strong>
          <ul>
            <li>不要在常用设备之外启用"记住此设备"选项</li>
            <li>定期更换密码，并避免在公共网络中登录</li>
            <li>如发现异常登录，请立即在"活跃会话"中强制登出并修改密码</li>
          </ul>
        </aside>
      </section>

      <!-- Tab 2: 登录历史 -->
      <section v-else-if="activeTab === 'history'" class="settings-panel">
        <div class="filter-bar">
          <div class="status-tabs">
            <button
              v-for="o in STATUS_OPTIONS"
              :key="o.value || 'all'"
              :class="['pill', { active: loginHistoryFilter.status === o.value }]"
              @click="loginHistoryFilter.status = o.value; loadLoginHistory()"
            >{{ o.label }}</button>
          </div>
          <span class="hint">
            共 {{ loginHistory.total ?? loginHistory.items.length }} 条记录
          </span>
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th v-if="isGlobalView" style="width: 110px">账号</th>
                <th style="width: 170px">登录时间</th>
                <th style="width: 130px">IP</th>
                <th style="width: 180px">设备</th>
                <th style="width: 130px">地理位置</th>
                <th style="width: 160px">浏览器</th>
                <th style="width: 90px">状态</th>
                <th style="width: 110px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loginHistoryLoading">
                <td :colspan="isGlobalView ? 8 : 7" class="loading-state">加载登录历史…</td>
              </tr>
              <tr v-else-if="!loginHistory.items.length">
                <td :colspan="isGlobalView ? 8 : 7" class="empty-state">暂无记录</td>
              </tr>
              <tr v-for="row in loginHistory.items" :key="row.id ?? `${row.loggedInAt}-${row.ip}`">
                <td v-if="isGlobalView"><code>{{ row.username || '—' }}</code></td>
                <td><code>{{ timeText(row.loggedInAt ?? row.time) }}</code></td>
                <td><code>{{ row.ip }}</code></td>
                <td>{{ row.device }}</td>
                <td>{{ row.location || '—' }}</td>
                <td>{{ row.browser || String(row.device || '').split('/')[0] || '—' }}</td>
                <td>
                  <em class="status-chip" :style="{ background: statusColor(row.status) + '22', color: statusColor(row.status) }">
                    {{ statusLabel(row.status) }}
                  </em>
                </td>
                <td>
                  <button
                    v-if="row.sessionId && row.status === 'SUCCESS'"
                    class="op-btn danger"
                    @click="kickSessionFromHistory(row.sessionId)"
                  >
                    <LogOut :size="12" />踢出
                  </button>
                  <span v-else class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Tab 3: 活跃会话 -->
      <section v-else-if="activeTab === 'sessions'" class="settings-panel">
        <div class="filter-bar">
          <div class="status-tabs">
            <button
              v-for="o in [{v:'',l:'全部'}, {v:'current',l:'当前会话'}, {v:'others',l:'其它设备'}]"
              :key="o.v || 'all'"
              :class="['pill', { active: sessionFilter === o.v }]"
              @click="sessionFilter = o.v"
            >{{ o.l }}</button>
          </div>
          <div class="actions">
            <button class="op-btn danger" @click="revokeAllOthers">
              <LogOut :size="13" />一键登出其它
            </button>
          </div>
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th v-if="isGlobalView" style="width: 110px">账号</th>
                <th style="width: 220px">设备</th>
                <th style="width: 130px">IP</th>
                <th style="width: 170px">登录时间</th>
                <th style="width: 170px">最后活跃</th>
                <th>地点</th>
                <th style="width: 110px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="sessionsLoading">
                <td :colspan="isGlobalView ? 7 : 6" class="loading-state">加载活跃会话…</td>
              </tr>
              <tr v-else-if="!filteredSessions.length">
                <td :colspan="isGlobalView ? 7 : 6" class="empty-state">暂无会话</td>
              </tr>
              <tr
                v-for="s in filteredSessions"
                :key="s.sessionId ?? s.id"
                :class="{ 'is-current': s.current }"
              >
                <td v-if="isGlobalView"><code>{{ s.username || '—' }}</code></td>
                <td>
                  <strong>{{ s.device }}</strong>
                  <em v-if="s.current" class="current-tag">当前</em>
                  <small v-if="s.os">{{ s.os }} · {{ s.browser }}</small>
                </td>
                <td><code>{{ s.ip }}</code></td>
                <td><code>{{ timeText(s.loggedInAt ?? s.loginAt) }}</code></td>
                <td><code>{{ timeText(s.lastActive ?? s.lastActiveAt) }}</code><small>{{ relativeText(s.lastActive ?? s.lastActiveAt) }}</small></td>
                <td>{{ s.location || '—' }}</td>
                <td>
                  <button
                    v-if="!s.current"
                    class="op-btn danger"
                    @click="revokeOne(s.sessionId ?? s.id)"
                  >
                    <LogOut :size="12" />登出
                  </button>
                  <em v-else class="muted">本机</em>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Tab 4: 操作审计 -->
      <section v-else-if="activeTab === 'audit'" class="settings-panel">
        <div class="filter-bar">
          <div class="status-tabs">
            <button
              v-for="o in AUDIT_TYPE_OPTIONS"
              :key="o.value || 'all'"
              :class="['pill', { active: auditFilter.type === o.value }]"
              @click="auditFilter.type = o.value; loadAccountAudit()"
            >{{ o.label }}</button>
          </div>
          <span class="hint">共 {{ audit.total ?? audit.items.length }} 条</span>
        </div>

        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th v-if="isGlobalView" style="width: 110px">账号</th>
                <th style="width: 170px">时间</th>
                <th style="width: 140px">操作类型</th>
                <th style="width: 130px">IP</th>
                <th>详情</th>
                <th style="width: 90px">状态</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="auditLoading">
                <td :colspan="isGlobalView ? 6 : 5" class="loading-state">加载审计记录…</td>
              </tr>
              <tr v-else-if="!audit.items.length">
                <td :colspan="isGlobalView ? 6 : 5" class="empty-state">暂无记录</td>
              </tr>
              <tr v-for="row in audit.items" :key="row.id ?? `${row.timestamp}-${row.action}`">
                <td v-if="isGlobalView"><code>{{ row.username || '—' }}</code></td>
                <td><code>{{ timeText(row.timestamp ?? row.time) }}</code></td>
                <td>
                  <em
                    class="type-chip"
                    :style="{ background: (auditTypeColor[row.action ?? row.type] || 'var(--c-text-2)') + '22', color: auditTypeColor[row.action ?? row.type] || 'var(--c-text-2)' }"
                  >{{ auditTypeLabel(row.action ?? row.type) }}</em>
                </td>
                <td><code>{{ row.ip }}</code></td>
                <td>{{ row.detail || row.message || '—' }}</td>
                <td>
                  <em
                    class="status-chip"
                    :style="{ background: auditStatusColor(row.status) + '22', color: auditStatusColor(row.status) }"
                  >{{ auditStatusLabel(row.status) }}</em>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      </div>
      </template>
    </div>
    <ConfirmDialog ref="confirmDialogRef" />
  </div>
</template>

<style scoped>
.account-security-shell {
  display: flex;
  flex-direction: column;
}

.as-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  scrollbar-color: var(--line2) transparent;
}

/* ── 按钮 ── */
.op-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--raised);
  color: var(--ink);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s, color 0.15s;
}

.op-btn:hover:not(:disabled) {
  border-color: var(--green2);
}

.op-btn.danger {
  color: var(--red-ink);
}

.op-btn.danger:hover:not(:disabled) {
  border-color: var(--red);
}

.op-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.panel-foot-tip {
  padding: 10px 12px;
  border-left: 2px solid var(--amber);
  background: var(--v8-amber-soft);
  color: var(--amber);
  font-size: 12.5px;
}

/* ── 顶部账号摘要：细线行，不做大卡片 ── */
.profile-card {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 24px;
  align-items: center;
  padding: 0 0 14px;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.profile-left {
  display: flex;
  gap: 12px;
  align-items: center;
  min-width: 0;
}

.avatar {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 6px;
  border: 1px solid var(--line2);
  background: var(--raised);
  color: var(--green2);
  display: grid;
  place-items: center;
  font-size: 18px;
  font-weight: 600;
  box-shadow: none;
}

.profile-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.profile-meta .name {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
}

.profile-meta .username code {
  background: transparent;
  padding: 0;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--ink3);
}

.role-chip {
  display: inline-block;
  width: fit-content;
  font-size: 11.5px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 3px;
  background: var(--v8-tint) !important;
  color: var(--green2) !important;
}

.profile-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  align-items: center;
}

.info-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.info-cell small {
  color: var(--ink4);
  font-size: 11px;
}

.info-cell strong {
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.info-cell strong code {
  background: transparent;
  padding: 0;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--ink);
}

.info-cell em {
  font-style: normal;
  color: var(--ink3);
  font-size: 11px;
}

.state-chip {
  display: inline-block;
  width: fit-content;
  font-style: normal;
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 3px;
}

.state-chip.on {
  background: var(--v8-tint);
  color: var(--green2);
}

.state-chip.off {
  background: var(--v8-red-soft);
  color: var(--red-ink);
}

.profile-loading {
  grid-column: 1 / -1;
  font-size: 11.5px;
  color: var(--ink4);
  text-align: right;
}

/* ── 页签：底部细线页签 ── */
.settings-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
  scrollbar-width: none;
}

.settings-tabs::-webkit-scrollbar {
  display: none;
}

.settings-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 11px 9px;
  margin-bottom: -1px;
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--ink3);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: none;
  transition: color 0.15s, border-color 0.15s;
}

.settings-tab:first-child {
  padding-left: 2px;
}

.settings-tab:hover {
  color: var(--ink);
  background: transparent;
}

.settings-tab.is-active {
  color: var(--green2);
  border-bottom-color: var(--green2);
  background: transparent;
  box-shadow: none;
}

/* ── 面板：无卡片 ── */
.settings-panel {
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
}

/* ── Tab 1: 2FA ── */
.twofa-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 0 28px;
}

.twofa-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
}

.twofa-card.span-2 {
  grid-column: 1 / -1;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.twofa-card-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}

.twofa-card-head strong {
  flex: 1;
  font-weight: 600;
}

.muted {
  color: var(--ink2);
  font-size: 12px;
  line-height: 1.6;
  margin: 0;
}

.switch {
  position: relative;
  display: inline-block;
  flex: none;
  width: 36px;
  height: 20px;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.switch .slider {
  position: absolute;
  cursor: pointer;
  inset: 0;
  background: var(--raised);
  border: 1px solid var(--line2);
  border-radius: 10px;
  transition: 0.2s;
}

.switch .slider::before {
  position: absolute;
  content: "";
  height: 14px;
  width: 14px;
  left: 2px;
  top: 2px;
  background: var(--ink3);
  border-radius: 50%;
  transition: 0.2s;
  box-shadow: none;
}

.switch input:checked + .slider {
  background: var(--green2);
  border-color: var(--green2);
}

.switch input:checked + .slider::before {
  transform: translateX(16px);
  background: var(--green-ink);
}

/* 验证方式：细线复选行 */
.method-list {
  display: flex;
  flex-direction: column;
}

.method-chip {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  column-gap: 8px;
  row-gap: 2px;
  align-items: center;
  padding: 9px 2px;
  border: none;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  cursor: pointer;
}

.method-chip:last-child {
  border-bottom: none;
}

.method-chip input {
  display: none;
}

.method-chip > svg {
  grid-column: 1;
  grid-row: 1 / span 2;
  color: var(--ink3);
}

.method-chip.active > svg {
  color: var(--green2);
}

.method-chip .m-label {
  grid-column: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink2);
  font-size: 12.5px;
  font-weight: 500;
}

.method-chip .m-label::before {
  content: "";
  flex: none;
  width: 11px;
  height: 11px;
  border-radius: 2px;
  border: 1px solid var(--line2);
  background: transparent;
}

.method-chip.active .m-label {
  color: var(--ink);
}

.method-chip.active .m-label::before {
  border-color: var(--green2);
  background: var(--green2);
  box-shadow: inset 0 0 0 2px var(--v8-bg);
}

.method-chip .m-desc {
  grid-column: 2;
  color: var(--ink4);
  font-size: 11px;
  line-height: 1.4;
}

.twofa-actions {
  display: flex;
  gap: 10px;
  align-items: center;
}

.dialog-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--raised);
  color: var(--ink);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.dialog-btn.primary {
  border-color: transparent;
  background: var(--green2);
  color: var(--green-ink);
  font-weight: 600;
}

.dialog-btn.primary:hover:not(:disabled) {
  background: var(--green2);
  opacity: 0.88;
}

.dialog-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.text-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--green2);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.text-btn:hover:not(:disabled) {
  background: var(--green-tint);
}

.text-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.hint {
  font-size: 11.5px;
  color: var(--ink4);
}

/* QR block */
.qr-block {
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr);
  gap: 16px;
  align-items: flex-start;
}

.qr-frame {
  width: 140px;
  height: 140px;
  padding: 8px;
  background: var(--surface);
  border: 1px solid var(--line2);
  border-radius: 4px;
  display: grid;
  place-items: center;
}

.qr-placeholder {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  gap: 6px;
  background: transparent;
  border: 1px dashed var(--line2);
  border-radius: 4px;
  color: var(--ink4);
}

.qr-placeholder small {
  font-size: 10.5px;
  letter-spacing: 0.08em;
  color: var(--ink4);
}

.qr-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.qr-info small {
  color: var(--ink4);
  font-size: 11px;
  margin-top: 4px;
}

.qr-info code {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--ink2);
  background: transparent;
  padding: 0;
  word-break: break-all;
}

.qr-info code.qr-secret {
  color: var(--ink);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.qr-steps {
  margin: 4px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ink2);
}

.qr-steps li {
  margin-bottom: 2px;
}

.verify-input {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
}

.verify-input input {
  width: 140px;
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink);
  font-family: var(--mono);
  font-size: 12.5px;
  letter-spacing: 0.1em;
  outline: none;
}

.verify-input input:focus {
  border-color: var(--green2);
}

/* Backup codes */
.backup-chips {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.backup-chips li {
  padding: 7px 6px;
  text-align: center;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 3px;
}

.backup-chips code {
  font-family: var(--mono);
  font-size: 12px;
  letter-spacing: 0.05em;
  color: var(--ink);
}

.backup-foot {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 4px;
}

.warn-text {
  font-size: 11.5px;
  color: var(--red-ink);
  font-style: normal;
}

.empty-state.small {
  padding: 14px 2px;
  background: transparent;
  border: none;
  border-radius: 0;
  color: var(--ink3);
  font-size: 12px;
  text-align: left;
}

/* Security hint */
.security-hint {
  margin-top: 16px;
  padding: 10px 12px;
  border: none;
  border-left: 2px solid var(--line2);
  border-radius: 0;
  background: transparent;
  font-size: 12px;
  color: var(--ink2);
}

.security-hint strong {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--ink);
  font-size: 12.5px;
  margin-bottom: 5px;
}

.security-hint ul {
  padding-left: 18px;
  margin: 0;
  line-height: 1.7;
}

.security-hint li {
  margin-bottom: 2px;
}

/* Filter bar / status tabs */
.filter-bar {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.status-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.pill {
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--ink3);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: color 0.15s, background 0.15s, border-color 0.15s;
}

.pill:hover {
  color: var(--ink);
}

.pill.active {
  color: var(--green2);
  background: var(--green-tint);
  border-color: var(--green2);
}

/* Data tables */
.table-scroll {
  overflow-x: auto;
}

.data-table {
  width: 100%;
  min-width: 720px;
  border-collapse: collapse;
  font-size: 12px;
}

.data-table th,
.data-table td {
  text-align: left;
  padding: 0 12px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}

.data-table th {
  height: 34px;
  color: var(--ink4);
  font-weight: 500;
  font-size: 11px;
  letter-spacing: 0.03em;
  background: transparent;
}

.data-table td {
  height: 44px;
  color: var(--ink2);
  background: transparent;
}

.data-table tr:hover td {
  background: var(--v8-tint-soft);
}

.data-table tr.is-current td {
  background: var(--green-tint);
}

.data-table td code {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--ink2);
}

.data-table td strong {
  color: var(--ink);
  font-weight: 500;
}

.data-table td small {
  display: block;
  color: var(--ink4);
  font-size: 11px;
  margin-top: 2px;
}

.loading-state,
.empty-state {
  text-align: center;
  color: var(--ink3);
  padding: 24px 0;
}

.status-chip,
.type-chip {
  display: inline-block;
  font-style: normal;
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 3px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.current-tag {
  display: inline-block;
  margin-left: 6px;
  font-style: normal;
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--v8-tint);
  color: var(--green2);
}

/* Spin */
.spin {
  animation: spin 1.2s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Responsive */
@media (width <= 1180px) {
  .profile-card {
    grid-template-columns: 1fr;
    gap: 14px;
  }

  .profile-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .twofa-grid {
    grid-template-columns: 1fr;
    gap: 20px;
  }

  .twofa-card.span-2 {
    grid-column: auto;
    margin-top: 0;
  }

  .qr-block {
    grid-template-columns: 1fr;
  }

  .qr-frame {
    margin: 0;
  }
}

@media (width <= 820px) {
  .backup-chips {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (width <= 520px) {
  .profile-grid {
    grid-template-columns: 1fr;
  }

  .profile-left {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>