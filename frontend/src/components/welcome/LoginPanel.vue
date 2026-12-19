<script setup>
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Eye, EyeOff, Lock, LogIn, User, X } from 'lucide-vue-next'
import { loginRequest } from '../../services/dashboardApi'
import { resolveRoleHome, setAuthSession } from '../../stores/auth'

/**
 * 欢迎页上的登录面板：只负责“验账号 → 发登录态 → 交出落点”，
 * 路由跳转与 query 清理交给壳层，避免和欢迎页的 URL 语义打架。
 */
const emit = defineEmits(['close', 'success'])
const route = useRoute()

const loading = ref(false)
const error = ref('')
const showPassword = ref(false)
const remember = ref(true)
const capsLockOn = ref(false)
const usernameInput = ref(null)
const form = reactive({ username: '', password: '', role: 'admin' })
const REMEMBER_KEY = 'disasterguard_remembered_username'

onMounted(() => {
  const saved = window.localStorage.getItem(REMEMBER_KEY)
  if (saved) {
    form.username = saved
    remember.value = true
  }
  usernameInput.value?.focus()
  // 守卫清掉脏 session 后会带着原因回来，门口就把话说清楚
  if (route.query.reason === 'role-unmapped') {
    error.value = '当前账号未配置可访问模块，请联系管理员开通权限'
  }
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})

function onKeydown(event) {
  if (event.key === 'Escape' && !loading.value) emit('close')
}

function onCapsLock(event) {
  capsLockOn.value = event.getModifierState?.('CapsLock') === true
}

function validate() {
  if (!form.username.trim()) {
    error.value = '请输入用户名、手机号或邮箱'
    return false
  }
  if (!form.password) {
    error.value = '请输入密码'
    return false
  }
  return true
}

async function submit() {
  if (loading.value) return
  error.value = ''
  if (!validate()) return

  loading.value = true
  try {
    const session = await loginRequest({
      username: form.username.trim(),
      password: form.password,
      role: form.role,
    })

    // 落点必须在写 session 前算：没有可访问模块的角色不发放登录态，
    // 否则进去就是空白菜单 + 403，配置问题要在门口挡住
    const home = resolveRoleHome(session.user?.role)
    if (!home) {
      error.value = '当前账号未配置可访问模块，请联系管理员开通权限'
      return
    }
    setAuthSession(session)

    if (remember.value) {
      window.localStorage.setItem(REMEMBER_KEY, form.username.trim())
    } else {
      window.localStorage.removeItem(REMEMBER_KEY)
    }

    emit('success', { home, redirect: route.query.redirect })
  } catch (err) {
    error.value = err instanceof Error ? err.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="dg-login-overlay" @click.self="emit('close')">
    <div class="dg-login" role="dialog" aria-modal="true" aria-labelledby="dg-login-title">
      <button
        class="dg-login-close"
        type="button"
        title="关闭登录"
        aria-label="关闭登录"
        @click="emit('close')"
      >
        <X :size="18" />
      </button>

      <div class="dg-login-head">
        <span class="dg-login-kicker">DISASTERGUARD / SIGN IN</span>
        <h2 id="dg-login-title">登录业务系统</h2>
        <p>支持用户名、手机号或邮箱登录，按角色进入对应工作台；新用户请先申请注册。</p>
      </div>

      <form novalidate @submit.prevent="submit">
        <label class="dg-field">
          <span>账号</span>
          <div class="dg-input">
            <User :size="15" />
            <input
              ref="usernameInput"
              v-model="form.username"
              autocomplete="username"
              placeholder="用户名 / 手机号 / 邮箱"
              title="支持用户名、手机号或邮箱登录"
            />
          </div>
        </label>

        <label class="dg-field">
          <span>密码</span>
          <div class="dg-input">
            <Lock :size="15" />
            <input
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              placeholder="请输入密码"
              @keyup="onCapsLock"
            />
            <button
              type="button"
              class="dg-eye"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" :size="15" />
              <Eye v-else :size="15" />
            </button>
          </div>
        </label>

        <p v-if="capsLockOn" class="dg-caps">大写锁定已开启</p>

        <label class="dg-remember">
          <input v-model="remember" type="checkbox" />
          <span>记住账号</span>
        </label>

        <p v-if="error" class="dg-error" role="alert">{{ error }}</p>

        <button class="dg-submit" type="submit" :disabled="loading">
          <LogIn :size="16" />{{ loading ? '登录中…' : '进入系统' }}
        </button>

        <p class="dg-register">还没有账号？<RouterLink to="/register">申请注册</RouterLink></p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.dg-login-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  overflow: auto;
  background: rgba(4, 9, 13, 0.5);
  backdrop-filter: blur(6px) saturate(1.04);
  -webkit-backdrop-filter: blur(6px) saturate(1.04);
  animation: dg-fade 0.32s ease both;
}

.dg-login {
  position: relative;
  width: min(392px, 100%);
  padding: 30px 30px 24px;
  border: 1px solid rgba(244, 250, 247, 0.14);
  border-radius: 16px;
  background: linear-gradient(180deg, rgba(9, 16, 22, 0.94), rgba(5, 10, 14, 0.96));
  box-shadow:
    0 30px 90px -20px rgba(0, 0, 0, 0.85),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  color: #e8f2ee;
  animation: dg-rise 0.36s cubic-bezier(0.16, 0.86, 0.2, 1) both;
}

.dg-login::before {
  content: '';
  position: absolute;
  top: 0;
  left: 22px;
  width: 56px;
  height: 1px;
  background: linear-gradient(90deg, #6cc283, rgba(108, 194, 131, 0));
}

.dg-login-close {
  position: absolute;
  top: 12px;
  right: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid rgba(244, 250, 247, 0.12);
  border-radius: 8px;
  background: rgba(244, 250, 247, 0.05);
  color: #c8d9d2;
  cursor: pointer;
  transition:
    color 0.2s,
    border-color 0.2s;
}

.dg-login-close:hover {
  color: #fff;
  border-color: rgba(108, 194, 131, 0.55);
}

.dg-login-head {
  margin-bottom: 22px;
}

.dg-login-kicker {
  display: block;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.24em;
  color: #6cc283;
}

.dg-login-head h2 {
  margin-top: 10px;
  font-size: 23px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.01em;
}

.dg-login-head p {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.65;
  color: #93a8a1;
}

.dg-field {
  display: block;
  margin-bottom: 14px;
}

.dg-field > span {
  display: block;
  margin-bottom: 7px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: #93a8a1;
}

.dg-input {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 42px;
  padding: 0 12px;
  border: 1px solid rgba(244, 250, 247, 0.14);
  border-radius: 10px;
  background: rgba(4, 9, 13, 0.6);
  color: #7f948d;
  transition:
    border-color 0.22s,
    box-shadow 0.22s;
}

.dg-input:focus-within {
  border-color: rgba(108, 194, 131, 0.65);
  box-shadow: 0 0 0 3px rgba(108, 194, 131, 0.12);
  color: #6cc283;
}

.dg-input input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  background: transparent;
  color: #f1f7f4;
  font-size: 13.5px;
  outline: none;
}

.dg-input input::placeholder {
  color: #62756f;
}

.dg-eye {
  display: inline-flex;
  padding: 2px;
  border: 0;
  background: transparent;
  color: #7f948d;
  cursor: pointer;
}

.dg-eye:hover {
  color: #6cc283;
}

.dg-caps,
.dg-error {
  margin: -4px 0 10px;
  font-size: 11.5px;
  line-height: 1.5;
}

.dg-caps {
  color: #ffc53d;
}

.dg-error {
  color: #ff6b6b;
}

.dg-remember {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 16px;
  font-size: 12px;
  color: #93a8a1;
  cursor: pointer;
}

.dg-remember input {
  width: 13px;
  height: 13px;
  accent-color: #6cc283;
}

.dg-submit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 44px;
  border: 0;
  border-radius: 10px;
  background: var(--dg-green-500, #2c7a3f);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.02em;
  cursor: pointer;
  transition:
    background 0.22s,
    transform 0.22s;
}

.dg-submit:hover:not(:disabled) {
  background: var(--dg-green-600, #23603a);
}

.dg-submit:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}

.dg-register {
  margin-top: 14px;
  text-align: center;
  font-size: 11.5px;
  color: #7f948d;
}

.dg-register a {
  color: #6cc283;
  text-decoration: none;
  border-bottom: 1px solid rgba(108, 194, 131, 0.35);
}

.dg-register a:hover {
  color: #fff;
}

@keyframes dg-fade {
  from {
    opacity: 0;
  }
}

@keyframes dg-rise {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.985);
  }
}
</style>
