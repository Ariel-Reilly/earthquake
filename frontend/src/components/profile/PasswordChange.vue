<script setup>
/**
 * 个人中心-修改密码。
 * 与 /api/profile/password 联动：旧密码 / 新密码 / 确认密码，强度校验。
 * 修改成功后会提示"下次登录请使用新密码"，并清空表单。
 */
import { computed, reactive, ref } from 'vue'
import { Eye, EyeOff, KeyRound, Loader2 } from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'

const emit = defineEmits(['notify'])

const form = reactive({
  current: '',
  next: '',
  confirm: '',
})

const show = reactive({ current: false, next: false, confirm: false })
const saving = ref(false)
const error = ref('')
const success = ref('')

const strength = computed(() => {
  const v = form.next
  if (!v) return { level: 0, label: '' }
  let score = 0
  if (v.length >= 8) score += 1
  if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score += 1
  if (/\d/.test(v) && /[^A-Za-z0-9]/.test(v)) score += 1
  return {
    level: Math.min(score + 1, 4),
    label: ['弱', '一般', '较强', '强'][score] ?? '强',
  }
})

const same = computed(() => !!form.next && form.next === form.confirm)
const longEnough = computed(() => form.next.length >= 8)

async function submit() {
  error.value = ''
  success.value = ''
  if (!form.current) { error.value = '请填写旧密码'; return }
  if (!longEnough.value) { error.value = '新密码至少 8 位'; return }
  if (!same.value) { error.value = '两次输入的新密码不一致'; return }
  if (form.next === form.current) { error.value = '新密码不能与旧密码相同'; return }
  saving.value = true
  try {
    await dashboardApi.changeMyPassword({ current: form.current, next: form.next })
    success.value = '密码已更新，下次登录请使用新密码'
    emit('notify', '密码修改成功')
    form.current = ''
    form.next = ''
    form.confirm = ''
  } catch (e) {
    error.value = e?.message ?? '密码修改失败'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="pwd">
    <header class="sub-head">
      <div>
        <h2>账号安全</h2>
        <p>修改登录密码：至少 8 位，建议同时包含字母与数字</p>
      </div>
    </header>

    <div class="row">
      <label for="pwd-current">旧密码</label>
      <div class="input-wrap">
        <input
          id="pwd-current"
          :type="show.current ? 'text' : 'password'"
          v-model="form.current"
          autocomplete="current-password"
          placeholder="请输入当前登录密码"
        />
        <button
          class="eye"
          type="button"
          :title="show.current ? '隐藏旧密码' : '显示旧密码'"
          :aria-label="show.current ? '隐藏旧密码' : '显示旧密码'"
          @click="show.current = !show.current"
        >
          <Eye v-if="show.current" :size="15" />
          <EyeOff v-else :size="15" />
        </button>
      </div>
    </div>

    <div class="row">
      <label for="pwd-next">新密码</label>
      <div class="input-wrap">
        <input
          id="pwd-next"
          :type="show.next ? 'text' : 'password'"
          v-model="form.next"
          autocomplete="new-password"
          placeholder="请输入新密码"
        />
        <button
          class="eye"
          type="button"
          :title="show.next ? '隐藏新密码' : '显示新密码'"
          :aria-label="show.next ? '隐藏新密码' : '显示新密码'"
          @click="show.next = !show.next"
        >
          <Eye v-if="show.next" :size="15" />
          <EyeOff v-else :size="15" />
        </button>
      </div>
      <div class="strength">
        <div class="bar"><span :style="{ width: (strength.level / 4 * 100) + '%' }" :data-level="strength.level"></span></div>
        <small>{{ strength.label || '请输入新密码' }}</small>
      </div>
    </div>

    <div class="row">
      <label for="pwd-confirm">确认新密码</label>
      <div class="input-wrap">
        <input
          id="pwd-confirm"
          :type="show.confirm ? 'text' : 'password'"
          v-model="form.confirm"
          autocomplete="new-password"
          placeholder="再次输入新密码"
        />
        <button
          class="eye"
          type="button"
          :title="show.confirm ? '隐藏确认密码' : '显示确认密码'"
          :aria-label="show.confirm ? '隐藏确认密码' : '显示确认密码'"
          @click="show.confirm = !show.confirm"
        >
          <Eye v-if="show.confirm" :size="15" />
          <EyeOff v-else :size="15" />
        </button>
      </div>
      <small v-if="form.confirm && !same" class="err">两次输入不一致</small>
      <small v-else-if="same" class="ok">两次输入一致</small>
    </div>

    <div v-if="error" class="msg err">{{ error }}</div>
    <div v-if="success" class="msg ok">{{ success }}</div>

    <div class="actions">
      <button type="button" class="primary" :disabled="saving" @click="submit">
        <Loader2 v-if="saving" class="spin" :size="14" />
        <KeyRound v-else :size="14" />
        更新密码
      </button>
    </div>
  </section>
</template>

<style scoped>
.pwd {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 460px;
}

.sub-head {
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

.row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.row label {
  font-size: 12px;
  color: var(--ink3);
}

.input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.input-wrap input {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 36px 0 10px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  transition: border-color 0.15s;
}

.input-wrap input::placeholder {
  color: var(--ink4);
}

.input-wrap input:focus {
  border-color: var(--green2);
}

.eye {
  position: absolute;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 3px;
  background: none;
  padding: 0;
  cursor: pointer;
  color: var(--ink3);
}

.eye:hover {
  color: var(--ink);
}

.strength {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 2px;
}

.bar {
  flex: 1;
  height: 3px;
  background: var(--raised);
  border-radius: 2px;
  overflow: hidden;
}

.bar span {
  display: block;
  height: 100%;
  transition: width 0.3s;
}

.bar span[data-level="1"] {
  background: var(--red);
}

.bar span[data-level="2"] {
  background: var(--amber);
}

.bar span[data-level="3"],
.bar span[data-level="4"] {
  background: var(--green2);
}

small {
  font-size: 11.5px;
  color: var(--ink4);
}

small.err {
  color: var(--red-ink);
}

small.ok {
  color: var(--green2);
}

.msg {
  padding: 8px 10px;
  font-size: 12.5px;
  border-left: 2px solid transparent;
}

.msg.err {
  border-left-color: var(--red);
  background: var(--v8-red-soft);
  color: var(--red-ink);
}

.msg.ok {
  border-left-color: var(--green2);
  background: var(--green-tint);
  color: var(--green2);
}

.actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 12px;
  border-top: 1px solid var(--line);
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
</style>