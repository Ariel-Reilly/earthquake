<script setup>
/**
 * 个人中心-显示设置（主题 / 语言 / 界面密度）。
 * 主题：浅色 / 深色 / 跟随系统 —— 统一交给 useTheme() 写入，
 *   由它同时设置 .theme-dark/.theme-light 与 data-theme，并持久化。
 * 语言：简体中文 / English（实验性）
 * 与 /api/profile/theme-language 联动。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { Moon, Save, Sun, Monitor } from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { useTheme } from '../../composables/useTheme'

const emit = defineEmits(['notify'])
const { theme, setTheme } = useTheme()

const THEMES = [
  { value: 'light', label: '浅色', icon: Sun, desc: '白天办公，眼睛不易疲劳' },
  { value: 'dark',  label: '深色', icon: Moon, desc: '夜间值守 / 指挥大屏' },
  { value: 'auto',  label: '跟随系统', icon: Monitor, desc: '依据系统暗色模式自动切换' },
]
const LANGS = [
  { value: 'zh-CN', label: '简体中文', desc: '默认中文界面' },
  { value: 'en-US', label: 'English', desc: '实验性，部分文案未翻译' },
]
const DENSITY = [
  { value: 'comfortable', label: '标准', desc: '默认间距' },
  { value: 'compact',     label: '紧凑', desc: '信息密度更高' },
]

// 当前主题以本机实际生效的主题为准（顶栏切换写入 useTheme），
// 不在打开本页签时用服务端偏好覆盖或重新应用主题，避免“点开显示设置就变主题”。
const choice = reactive({
  theme: theme.value === 'system' ? 'auto' : (theme.value || 'dark'),
  language: 'zh-CN',
  density: 'comfortable',
})
const saving = ref(false)
const dirty = ref(false)

watch(choice, () => { dirty.value = true }, { deep: true, flush: 'sync' })

function applyTheme() {
  // 统一写入方：同时打 class 与 data-theme，并写 localStorage
  setTheme(choice.theme === 'auto' ? 'system' : choice.theme)
}

function applyDensity() {
  const html = document.documentElement
  if (choice.density === 'compact') html.dataset.density = 'compact'
  else html.removeAttribute('data-density')
}

function applyLanguage() {
  window.localStorage.setItem('disasterguard_language', choice.language)
}

async function load() {
  try {
    const data = await dashboardApi.getUserPreference('u-admin')
    if (data) {
      if (data.language) choice.language = data.language
      if (data.compactMode != null) choice.density = data.compactMode ? 'compact' : 'comfortable'
    }
  } catch {
    /* 离线：保留本地默认值 */
  } finally {
    dirty.value = false
  }
}

async function save() {
  saving.value = true
  try {
    await dashboardApi.updateThemeLanguage({
      theme: choice.theme,
      language: choice.language,
      compactMode: choice.density === 'compact',
    })
    applyTheme()
    applyDensity()
    applyLanguage()
    dirty.value = false
    emit('notify', '主题 / 语言已生效')
  } catch (e) {
    emit('notify', e?.message ?? '保存失败')
  } finally {
    saving.value = false
  }
}

onMounted(load)
const langDesc = computed(() => LANGS.find((l) => l.value === choice.language)?.desc ?? '')
</script>

<template>
  <section class="theme-lang">
    <header class="sub-head">
      <div>
        <h2>显示设置</h2>
        <p>主题、语言与界面密度，保存后立即生效</p>
      </div>
      <button type="button" class="primary" :disabled="!dirty || saving" @click="save">
        <Save :size="14" /> 保存
      </button>
    </header>

    <div class="block">
      <h3>主题</h3>
      <div class="opts" role="radiogroup" aria-label="主题">
        <button
          v-for="t in THEMES"
          :key="t.value"
          type="button"
          role="radio"
          :aria-checked="choice.theme === t.value"
          class="opt"
          :class="{ active: choice.theme === t.value }"
          @click="choice.theme = t.value"
        >
          <component :is="t.icon" :size="15" class="opt-icon" />
          <span class="opt-body">
            <strong>{{ t.label }}</strong>
            <small>{{ t.desc }}</small>
          </span>
          <i class="radio"></i>
        </button>
      </div>
    </div>

    <div class="block">
      <h3>语言</h3>
      <div class="opts" role="radiogroup" aria-label="语言">
        <button
          v-for="l in LANGS"
          :key="l.value"
          type="button"
          role="radio"
          :aria-checked="choice.language === l.value"
          class="opt"
          :class="{ active: choice.language === l.value }"
          @click="choice.language = l.value"
        >
          <span class="opt-body">
            <strong>{{ l.label }}</strong>
            <small>{{ l.desc }}</small>
          </span>
          <i class="radio"></i>
        </button>
      </div>
      <p class="hint">当前语言：{{ choice.language }}（{{ langDesc }}）</p>
    </div>

    <div class="block">
      <h3>界面密度</h3>
      <div class="opts" role="radiogroup" aria-label="界面密度">
        <button
          v-for="d in DENSITY"
          :key="d.value"
          type="button"
          role="radio"
          :aria-checked="choice.density === d.value"
          class="opt"
          :class="{ active: choice.density === d.value }"
          @click="choice.density = d.value"
        >
          <span class="opt-body">
            <strong>{{ d.label }}</strong>
            <small>{{ d.desc }}</small>
          </span>
          <i class="radio"></i>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.theme-lang {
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

.primary {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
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

.block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.block + .block {
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.block h3 {
  margin: 0 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink3);
  letter-spacing: 0.04em;
}

.opts {
  display: flex;
  flex-direction: column;
}

.opt {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 2px;
  border: none;
  border-bottom: 1px solid var(--line);
  background: transparent;
  color: var(--ink2);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.opt:last-child {
  border-bottom: none;
}

.opt:hover .opt-body strong {
  color: var(--green2);
}

.opt-icon {
  flex: none;
  color: var(--ink3);
}

.opt.active .opt-icon {
  color: var(--green2);
}

.opt-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.opt-body strong {
  font-size: 12.8px;
  font-weight: 500;
  color: var(--ink);
  transition: color 0.15s;
}

.opt-body small {
  font-size: 11.5px;
  color: var(--ink3);
}

.radio {
  flex: none;
  position: relative;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid var(--line2);
}

.opt.active .radio {
  border-color: var(--green2);
}

.opt.active .radio::after {
  content: "";
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: var(--green2);
}

.hint {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: var(--ink4);
}
</style>