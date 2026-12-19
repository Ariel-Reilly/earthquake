<script setup>
/**
 * 个人中心-基本资料。
 * 全平台实名认证：用户名（登录账号）、姓名（实名信息）、部门与角色均不可自助修改，
 * 仅可修改手机号、邮箱与头像；部门与角色由超级管理员在用户管理中分配。
 * 与 /api/profile 实时联动。
 */
import { computed, reactive, ref, watch } from 'vue'
import { Save, Upload, Loader2 } from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthUser, getRoleLabel } from '../../stores/auth'

const emit = defineEmits(['notify', 'saved'])

const profile = reactive({
  id: '',
  username: '',
  name: '',
  phone: '',
  email: '',
  department: '',
  avatar: '',
  role: 'admin',
})
const loading = ref(false)
const saving = ref(false)
const dirty = ref(false)

const avatarLetter = computed(() => (profile.name || profile.username || '?').charAt(0).toUpperCase())

function fillFromCache() {
  const u = getAuthUser() ?? {}
  Object.assign(profile, {
    id: u.id ?? 'u-admin',
    username: u.username ?? 'admin',
    name: u.name ?? '',
    phone: u.phone ?? '',
    email: u.email ?? '',
    department: u.department ?? '',
    avatar: u.avatar ?? '',
    role: u.role ?? 'admin',
  })
}

async function loadFromApi() {
  loading.value = true
  try {
    const data = await dashboardApi.getProfile()
    if (data) {
      Object.assign(profile, data)
      dirty.value = false
    }
  } catch (_e) {
    // 离线：使用本地缓存
    fillFromCache()
  } finally {
    loading.value = false
  }
}

watch(profile, () => { dirty.value = true }, { deep: true, flush: 'sync' })

const phoneValid = computed(() => !profile.phone || /^1[3-9]\d{9}$/.test(profile.phone))
const emailValid = computed(() => !profile.email || /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(profile.email))
const roleLabel = computed(() => getRoleLabel(profile.role))
const canSave = computed(() => dirty.value && phoneValid.value && emailValid.value && !!profile.name)

async function save() {
  if (!canSave.value) {
    emit('notify', phoneValid.value && emailValid.value ? '没有需要保存的改动' : '手机号或邮箱格式不正确')
    return
  }
  saving.value = true
  try {
    // 仅提交允许自助修改的字段；用户名/姓名（实名）/部门/角色不由个人中心提交
    const payload = {
      phone: profile.phone,
      email: profile.email,
      avatar: profile.avatar,
    }
    const res = await dashboardApi.updateProfile(payload)
    const updated = res?.profile ?? res ?? {}
    Object.assign(profile, updated)
    dirty.value = false
    emit('saved', { ...updated })
    emit('notify', '个人信息已保存')
  } catch (e) {
    emit('notify', e?.message ?? '保存失败')
  } finally {
    saving.value = false
  }
}

function pickAvatar(ev) {
  const file = ev.target.files?.[0]
  if (!file) return
  if (file.size > 1024 * 200) {
    emit('notify', '头像大小请控制在 200KB 以内')
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    profile.avatar = reader.result
  }
  reader.readAsDataURL(file)
}

fillFromCache()
loadFromApi()
</script>

<template>
  <section class="profile-info">
    <header class="sub-head">
      <div>
        <h2>基本资料</h2>
        <p>手机号、邮箱与头像可自行修改；用户名、姓名（实名认证）、部门与角色由平台统一管理</p>
      </div>
      <span v-if="loading" class="status"><Loader2 class="spin" :size="14" /> 同步中</span>
    </header>

    <div class="avatar-row">
      <div class="avatar-preview">
        <img v-if="profile.avatar" :src="profile.avatar" alt="头像" />
        <span v-else>{{ avatarLetter }}</span>
      </div>
      <div class="avatar-meta">
        <label class="upload-btn">
          <Upload :size="14" /> 上传新头像
          <input type="file" accept="image/*" @change="pickAvatar" hidden />
        </label>
        <p class="hint">JPG / PNG · ≤200KB · 1:1</p>
      </div>
    </div>

    <div class="form-grid">
      <label class="field">
        <span>用户名</span>
        <input :value="profile.username" disabled autocomplete="username" />
        <small class="field-hint">登录账号，实名认证后不可修改</small>
      </label>
      <label class="field">
        <span>姓名 <em class="real-badge">已实名</em></span>
        <input :value="profile.name" disabled />
        <small class="field-hint">实名认证信息，不可修改</small>
      </label>
      <label class="field">
        <span>手机号</span>
        <input v-model="profile.phone" placeholder="如 13800138000" />
        <small v-if="!phoneValid" class="err">手机号格式不正确</small>
      </label>
      <label class="field">
        <span>邮箱</span>
        <input v-model="profile.email" placeholder="name@example.com" />
        <small v-if="!emailValid" class="err">邮箱格式不正确</small>
      </label>
      <label class="field">
        <span>部门</span>
        <input :value="profile.department || '未分配'" disabled />
        <small class="field-hint">由超级管理员统一分配</small>
      </label>
      <label class="field">
        <span>角色</span>
        <input :value="roleLabel" disabled />
        <small class="field-hint">由超级管理员统一分配</small>
      </label>
    </div>

    <div class="actions">
      <span class="dirty-hint">{{ dirty ? '有未保存的修改' : '' }}</span>
      <button type="button" class="primary" :disabled="!canSave || saving" @click="save">
        <Loader2 v-if="saving" :size="14" class="spin" />
        <Save v-else :size="14" />
        保存修改
      </button>
    </div>
  </section>
</template>

<style scoped>
.profile-info {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sub-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.sub-head h2 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
  letter-spacing: 0.02em;
}

.sub-head p {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: var(--ink4);
}

.status {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-top: 2px;
  font-size: 11.5px;
  color: var(--ink3);
}

.spin {
  animation: rotate 1s linear infinite;
}

@keyframes rotate {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

.avatar-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.avatar-preview {
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: 6px;
  border: 1px solid var(--line2);
  background: var(--raised);
  color: var(--green2);
  display: grid;
  place-items: center;
  font-size: 20px;
  font-weight: 600;
  overflow: hidden;
}

.avatar-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.avatar-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.upload-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--raised);
  font-size: 12.5px;
  color: var(--ink);
  cursor: pointer;
  transition: border-color 0.15s;
}

.upload-btn:hover {
  border-color: var(--green2);
}

.hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--ink4);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 18px;
  max-width: 780px;
}

@media (width <= 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
}

.field span {
  color: var(--ink3);
}

.field em {
  font-style: normal;
  color: var(--red-ink);
}

.field em.real-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--green-tint);
  color: var(--green2);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 16px;
}

.field-hint {
  color: var(--ink4);
  font-size: 11px;
  line-height: 1.4;
}

.field input {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  transition: border-color 0.15s;
}

.field input::placeholder {
  color: var(--ink4);
}

.field input:focus {
  border-color: var(--green2);
}

.field input:disabled {
  border-color: var(--line);
  background: var(--raised);
  color: var(--ink3);
  cursor: not-allowed;
}

.err {
  color: var(--red-ink);
  font-size: 11.5px;
}

.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.dirty-hint {
  font-size: 11.5px;
  color: var(--ink4);
}

.primary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: 4px;
  background: var(--green2);
  color: var(--green-ink);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s;
}

.primary:hover:not(:disabled) {
  opacity: 0.88;
}

.primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>