<script setup>
/**
 * 个人中心（统一页面）。
 * 左侧分类导航 + 右侧内容区，整合 6 个分类：
 * 1. 基本资料 — ProfileInfo 组件
 * 2. 账号安全 — PasswordChange 组件（密码修改）
 * 3. 通知偏好 — NotificationPreference 组件
 * 4. 显示设置 — ThemeLanguage 组件（主题/语言/界面密度）
 * 5. 帮助反馈 — 版本信息、帮助中心入口、意见反馈
 * 6. 服务状态 — 各服务连接状态展示（只读）
 *
 * 版式：v8 扁平连续工作面（.v7page），细线分隔，不使用卡片嵌套。
 */
import { computed, onMounted, ref } from 'vue'
import ConfirmDialog from '../../components/common/ConfirmDialog.vue'
import { useRouter } from 'vue-router'
import {
  Bell,
  BookOpen,
  HelpCircle,
  KeyRound,
  LogOut,
  MessageSquare,
  Monitor,
  Server,
  ShieldCheck,
  User,
} from 'lucide-vue-next'
import ProfileInfo from '../../components/profile/ProfileInfo.vue'
import PasswordChange from '../../components/profile/PasswordChange.vue'
import NotificationPreference from '../../components/profile/NotificationPreference.vue'
import ThemeLanguage from '../../components/profile/ThemeLanguage.vue'
import { clearAuthSession, getAuthUser, getRoleLabel } from '../../stores/auth'
import { dashboardApi, logoutRequest } from '../../services/dashboardApi'
import pkg from '../../../package.json'

const emit = defineEmits(['notify', 'open-task-modal', 'create-task'])
const confirmDialogRef = ref(null)
defineProps({ searchTerm: { type: String, default: '' }, userRole: { type: String, default: 'admin' } })

const router = useRouter()
const authUser = getAuthUser() ?? {}

// 侧栏用户信息：先用会话缓存兜底，再用 /api/profile 的真实资料刷新
// （登录会话里只有 username/role/name=username，真实姓名、邮箱、部门要读个人资料接口）
const profile = ref({
  username: authUser.username || authUser.name || '',
  name: authUser.name || '',
  role: authUser.role || '',
  email: authUser.email || '',
  department: authUser.department || '',
  avatar: authUser.avatar || '',
})

async function loadSummary() {
  try {
    const data = await dashboardApi.getProfile()
    if (data && typeof data === 'object') profile.value = { ...profile.value, ...data }
  } catch {
    /* 离线：保留会话缓存 */
  }
}

function onProfileSaved(payload) {
  if (payload && typeof payload === 'object') profile.value = { ...profile.value, ...payload }
}

const displayName = computed(() => profile.value.name || profile.value.username || '用户')
const displayInitial = computed(() => (displayName.value || '?').charAt(0).toUpperCase())
const roleLabel = computed(() => getRoleLabel(profile.value.role || authUser.role || 'admin'))
const avatarSrc = computed(() => profile.value.avatar || '')
const displayEmail = computed(() => profile.value.email || '未填写邮箱')

// 当前激活的分类
const activeTab = ref('profile')

// 左侧导航项配置
const navItems = [
  { key: 'profile',       label: '基本资料', icon: User },
  { key: 'security',      label: '账号安全', icon: KeyRound },
  { key: 'notifications', label: '通知偏好', icon: Bell },
  { key: 'display',       label: '显示设置', icon: Monitor },
  { key: 'help',          label: '帮助反馈', icon: HelpCircle },
  { key: 'service',       label: '服务状态', icon: Server },
]

function logout() {
  return (async () => {
    const ok = await confirmDialogRef.value?.show({
      title: '确认操作',
      message: '确认注销登录？',
      confirmText: '确认',
      cancelText: '取消',
      isDanger: true
    })
    if (!ok) return
    // R11 P1-F3：与头像菜单一致，先吊销服务端 JWT 再清本地会话。
    try {
      await logoutRequest()
    } catch {
      /* 服务端不可达也要完成本地登出 */
    }
    clearAuthSession()
    emit('notify', '已退出登录')
    router.push('/')
  })()
}

// ========== 帮助反馈 ==========
// 版本号取自 package.json；构建日期由构建环境变量注入，未注入时如实标注。
const appVersion = pkg?.version ? `v${pkg.version}` : (import.meta.env.VITE_APP_VERSION || '未配置')
const buildDate = import.meta.env.VITE_BUILD_DATE || '未配置'

function openHelpCenter() {
  router.push('/dashboard/help')
}

const feedbackForm = ref({ content: '', contact: '' })
const feedbackSubmitting = ref(false)
const feedbackResult = ref('')

async function submitFeedback() {
  if (!feedbackForm.value.content.trim()) return emit('notify', '请填写反馈内容')
  feedbackSubmitting.value = true
  feedbackResult.value = ''
  try {
    const res = await dashboardApi.submitSupportFeedback({
      type: 'suggestion',
      subject: '个人中心反馈',
      content: feedbackForm.value.content.trim(),
      contact: feedbackForm.value.contact.trim(),
    })
    feedbackForm.value.content = ''
    feedbackResult.value = res?.ticketId ? `反馈已受理，受理号 ${res.ticketId}` : '反馈已受理'
    emit('notify', feedbackResult.value)
  } catch (e) {
    emit('notify', `反馈提交失败：${e?.message ?? e}`)
  } finally {
    feedbackSubmitting.value = false
  }
}

// ========== 服务状态（真实 /api/system/monitor） ==========
const serviceStatus = ref([])
const serviceLoading = ref(false)
const serviceError = ref('')

async function runServiceCheck() {
  if (serviceLoading.value) return
  serviceLoading.value = true
  serviceError.value = ''
  try {
    const data = await dashboardApi.getSystemMonitor()
    const services = Array.isArray(data?.services) ? data.services : []
    serviceStatus.value = services.map((s) => ({
      name: s?.name ?? '未知服务',
      detail: [s?.version ? `版本 ${s.version}` : '', s?.latency != null && s.latency >= 0 ? `${s.latency} ms` : '']
        .filter(Boolean).join(' · ') || '—',
      state: s?.state === 'UP' ? '正常' : (s?.state ?? '未知'),
      color: s?.state === 'UP' ? 'teal' : 'amber',
      icon: Server,
    }))
  } catch (e) {
    serviceStatus.value = []
    serviceError.value = e?.message ?? '服务状态暂不可用'
    emit('notify', `服务状态暂不可用：${serviceError.value}`)
  } finally {
    serviceLoading.value = false
  }
}

onMounted(() => {
  loadSummary()
  runServiceCheck()
})
</script>

<template>
  <div class="v7page profile-page">
    <div class="stage" style="gap:12px">
      <!-- 页头 -->
      <div class="ph">
        <div>
          <h1>个人中心</h1>
          <p>
            {{ displayName }}　·　{{ roleLabel }}<template v-if="profile.department">　·　{{ profile.department }}</template>
          </p>
        </div>
        <div class="sp"></div>
        <button type="button" class="btn gh pf-logout" @click="logout">
          <LogOut :size="14" />退出登录
        </button>
      </div>

      <!-- 主体：左侧分类 + 右侧内容区 -->
      <div class="pf-body">
        <aside class="pf-side">
          <!-- 用户摘要 -->
          <div class="pf-user">
            <div class="pf-avatar">
              <img v-if="avatarSrc" :src="avatarSrc" alt="头像" />
              <span v-else>{{ displayInitial }}</span>
            </div>
            <div class="pf-user-meta">
              <strong>{{ displayName }}</strong>
              <span class="pf-role">{{ roleLabel }}</span>
              <span class="pf-username">@{{ profile.username || '—' }}</span>
              <span class="pf-email" :title="displayEmail">{{ displayEmail }}</span>
            </div>
          </div>

          <!-- 分类导航 -->
          <nav class="pf-nav" aria-label="个人中心导航">
            <button
              v-for="item in navItems"
              :key="item.key"
              type="button"
              class="pf-nav-item"
              :class="{ active: activeTab === item.key }"
              :aria-current="activeTab === item.key ? 'page' : undefined"
              @click="activeTab = item.key"
            >
              <component :is="item.icon" :size="15" />
              <span>{{ item.label }}</span>
            </button>
          </nav>

          <div class="pf-foot">
            <ShieldCheck :size="13" />
            <span>所有操作均记录到审计日志</span>
          </div>
        </aside>

        <main class="pf-main">
          <!-- 1. 基本资料 -->
          <ProfileInfo
            v-if="activeTab === 'profile'"
            @notify="(m) => emit('notify', m)"
            @saved="onProfileSaved"
          />

          <!-- 2. 账号安全（密码修改） -->
          <PasswordChange
            v-else-if="activeTab === 'security'"
            @notify="(m) => emit('notify', m)"
          />

          <!-- 3. 通知偏好 -->
          <NotificationPreference
            v-else-if="activeTab === 'notifications'"
            @notify="(m) => emit('notify', m)"
          />

          <!-- 4. 显示设置 -->
          <ThemeLanguage
            v-else-if="activeTab === 'display'"
            @notify="(m) => emit('notify', m)"
          />

          <!-- 5. 帮助反馈 -->
          <div v-else-if="activeTab === 'help'" class="pf-section">
            <div class="pf-sec-head">
              <h2><HelpCircle :size="15" />帮助与反馈</h2>
            </div>

            <section class="pf-block">
              <h3 class="pf-block-title"><ShieldCheck :size="14" />版本信息</h3>
              <div class="pf-rows">
                <div class="pf-row">
                  <span>当前版本</span>
                  <code>{{ appVersion }}</code>
                </div>
                <div class="pf-row">
                  <span>构建日期</span>
                  <code>{{ buildDate }}</code>
                </div>
                <div class="pf-row">
                  <span>产品名称</span>
                  <code>地脉智巡 · DisasterGuard</code>
                </div>
              </div>
            </section>

            <section class="pf-block">
              <h3 class="pf-block-title"><BookOpen :size="14" />帮助中心</h3>
              <div class="pf-inline-row">
                <span>操作手册、常见问题、API 文档与事件状态说明</span>
                <button type="button" class="pf-btn" @click="openHelpCenter">打开帮助中心</button>
              </div>
            </section>

            <section class="pf-block">
              <h3 class="pf-block-title"><MessageSquare :size="14" />意见反馈</h3>
              <p class="pf-hint">提交内容写入操作审计日志</p>
              <div class="pf-form">
                <textarea
                  v-model="feedbackForm.content"
                  class="pf-input pf-textarea"
                  rows="3"
                  placeholder="请描述遇到的问题或改进建议"
                />
                <input v-model="feedbackForm.contact" class="pf-input" placeholder="联系方式（选填）" />
                <div class="pf-form-actions">
                  <button type="button" class="pf-btn primary" :disabled="feedbackSubmitting" @click="submitFeedback">
                    {{ feedbackSubmitting ? '提交中…' : '提交反馈' }}
                  </button>
                  <p v-if="feedbackResult" class="pf-ok">{{ feedbackResult }}</p>
                </div>
              </div>
            </section>
          </div>

          <!-- 6. 服务状态 -->
          <div v-else-if="activeTab === 'service'" class="pf-section">
            <div class="pf-sec-head">
              <h2><Server :size="15" />服务状态</h2>
              <button type="button" class="pf-btn" :disabled="serviceLoading" @click="runServiceCheck">
                {{ serviceLoading ? '检测中…' : '检测服务' }}
              </button>
            </div>

            <div v-if="serviceError" class="pf-alert">服务状态暂不可用：{{ serviceError }}</div>
            <div v-else-if="!serviceStatus.length" class="pf-empty">暂无服务状态数据</div>
            <div v-else class="pf-svc">
              <div v-for="item in serviceStatus" :key="item.name" class="pf-svc-row">
                <component :is="item.icon" :size="15" class="pf-svc-icon" />
                <div class="pf-svc-meta">
                  <strong>{{ item.name }}</strong>
                  <small>{{ item.detail }}</small>
                </div>
                <em class="pf-badge" :class="item.color === 'teal' ? 'ok' : 'warn'">{{ item.state }}</em>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
    <ConfirmDialog ref="confirmDialogRef" />
  </div>
</template>

<style scoped>
/* ── 左栏：用户摘要 + 分类导航 + 安全提示 ── */
.pf-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.pf-side {
  width: 204px;
  flex: none;
  display: flex;
  flex-direction: column;
  padding-right: 18px;
  min-height: 0;
}

.pf-user {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 14px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--line);
}

.pf-avatar {
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 6px;
  border: 1px solid var(--line2);
  background: var(--raised);
  color: var(--green2);
  display: grid;
  place-items: center;
  font-size: 17px;
  font-weight: 600;
  overflow: hidden;
}

.pf-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pf-user-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pf-user-meta strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pf-role {
  font-size: 11.5px;
  color: var(--green2);
}

.pf-email {
  font-size: 11px;
  color: var(--ink4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pf-username {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--ink3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pf-nav {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.pf-nav-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ink3);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  position: relative;
  transition: color 0.15s, background 0.15s;
}

.pf-nav-item:hover {
  color: var(--ink);
  background: var(--v8-tint-soft);
}

.pf-nav-item.active {
  color: var(--green2);
  font-weight: 600;
  background: var(--green-tint);
}

.pf-nav-item.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 2px;
  background: var(--green2);
}

.pf-nav-item :deep(svg) {
  flex: none;
}

.pf-foot {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--ink4);
}

/* ── 右栏内容区：独立滚动，细线分隔 ── */
.pf-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  border-left: 1px solid var(--line);
  padding: 0 4px 4px 24px;
  scrollbar-color: var(--line2) transparent;
}

.pf-logout {
  height: 30px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  cursor: pointer;
  font-family: inherit;
}

/* ── 通用：帮助反馈 / 服务状态 ── */
.pf-section {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.pf-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.pf-sec-head h2 {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
  letter-spacing: 0.02em;
}

.pf-sec-head h2 :deep(svg) {
  color: var(--ink3);
}

.pf-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pf-block + .pf-block {
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.pf-block-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink3);
  letter-spacing: 0.04em;
}

.pf-block-title :deep(svg) {
  color: var(--ink4);
}

.pf-rows {
  display: flex;
  flex-direction: column;
}

.pf-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 9px 2px;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
}

.pf-row:last-child {
  border-bottom: none;
}

.pf-row span {
  color: var(--ink3);
}

.pf-row code {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--ink);
  text-align: right;
  overflow-wrap: anywhere;
}

.pf-inline-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 2px;
  font-size: 12.5px;
  color: var(--ink2);
}

.pf-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--ink4);
}

.pf-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 560px;
}

.pf-input {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.15s;
}

.pf-textarea {
  height: auto;
  min-height: 80px;
  padding: 8px 10px;
  line-height: 1.6;
  resize: vertical;
}

.pf-input::placeholder {
  color: var(--ink4);
}

.pf-input:focus {
  border-color: var(--green2);
}

.pf-form-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.pf-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--raised);
  color: var(--ink);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s, color 0.15s, opacity 0.15s;
}

.pf-btn:hover:not(:disabled) {
  border-color: var(--green2);
}

.pf-btn.primary {
  border-color: transparent;
  background: var(--green2);
  color: var(--green-ink);
  font-weight: 600;
}

.pf-btn.primary:hover:not(:disabled) {
  opacity: 0.88;
}

.pf-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pf-ok {
  margin: 0;
  font-size: 12px;
  color: var(--green2);
}

.pf-alert {
  padding: 8px 10px;
  border-left: 2px solid var(--red);
  background: var(--v8-red-soft);
  color: var(--red-ink);
  font-size: 12.5px;
}

.pf-empty {
  padding: 20px 2px;
  font-size: 12.5px;
  color: var(--ink3);
}

/* 服务状态列表：细线行 */
.pf-svc {
  display: flex;
  flex-direction: column;
}

.pf-svc-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 2px;
  border-bottom: 1px solid var(--line);
}

.pf-svc-row:last-child {
  border-bottom: none;
}

.pf-svc-icon {
  flex: none;
  color: var(--ink3);
}

.pf-svc-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pf-svc-meta strong {
  font-size: 12.8px;
  font-weight: 500;
  color: var(--ink);
}

.pf-svc-meta small {
  font-size: 11.5px;
  color: var(--ink3);
}

.pf-badge {
  flex: none;
  font-style: normal;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 3px;
}

.pf-badge.ok {
  background: var(--v8-tint);
  color: var(--green2);
}

.pf-badge.warn {
  background: var(--v8-amber-soft);
  color: var(--amber);
}

/* ── 响应式 ── */
@media (width <= 860px) {
  .pf-body {
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;
  }

  .pf-side {
    width: 100%;
    padding-right: 0;
  }

  .pf-nav {
    flex-flow: row wrap;
    gap: 2px;
  }

  .pf-nav-item {
    width: auto;
    padding: 0 12px;
  }

  .pf-nav-item.active::before {
    display: none;
  }

  .pf-foot {
    margin-top: 0;
  }

  .pf-main {
    overflow: visible;
    border-left: none;
    border-top: 1px solid var(--line);
    padding: 16px 0 0;
    flex: none;
  }

  .pf-inline-row {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>