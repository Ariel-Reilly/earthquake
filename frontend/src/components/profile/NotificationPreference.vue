<script setup>
/**
 * 个人中心-通知偏好。
 * 通道：短信 / 邮件 / APP / 站内信 / 电话
 * 等级：红 / 橙 / 黄 / 蓝
 * 与 /api/profile/notification-preference 联动。
 */
import { computed, reactive, ref, watch } from 'vue'
import { Bell, Loader2, Save } from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'

const emit = defineEmits(['notify'])

const CHANNELS = [
  { value: 'sms',   label: '短信' },
  { value: 'email', label: '邮件' },
  { value: 'app',   label: 'APP 推送' },
  { value: 'inApp', label: '站内信' },
  { value: 'phone', label: '电话外呼' },
]
const LEVELS = [
  { value: 'red',    label: '红色预警', color: '#dc2626' },
  { value: 'orange', label: '橙色预警', color: '#ea580c' },
  { value: 'yellow', label: '黄色预警', color: '#ca8a04' },
  { value: 'blue',   label: '蓝色提醒', color: '#3d6bc9' },
]

const pref = reactive({
  channels: { sms: true, email: false, app: true, inApp: true, phone: false },
  levels: {
    red:    ['sms', 'app', 'inApp', 'phone'],
    orange: ['sms', 'app', 'inApp'],
    yellow: ['app', 'inApp'],
    blue:   ['inApp'],
  },
})

const loading = ref(false)
const saving = ref(false)
const dirty = ref(false)

watch(pref, () => { dirty.value = true }, { deep: true, flush: 'sync' })

async function load() {
  loading.value = true
  try {
    const data = await dashboardApi.getUserPreference('u-admin')
    if (data && data.channels && data.levels) {
      Object.assign(pref.channels, data.channels)
      Object.keys(pref.levels).forEach((lvl) => {
        pref.levels[lvl] = Array.isArray(data.levels[lvl]) ? data.levels[lvl] : []
      })
    }
    dirty.value = false
  } finally {
    loading.value = false
  }
}

const summary = computed(() => {
  const enabled = CHANNELS.filter((c) => pref.channels[c.value]).map((c) => c.label).join(' / ') || '无'
  return `已开启通道：${enabled}`
})

function toggleChannel(ch) {
  pref.channels[ch] = !pref.channels[ch]
}

function toggleLevelChannel(level, ch) {
  const idx = pref.levels[level].indexOf(ch)
  if (idx >= 0) pref.levels[level].splice(idx, 1)
  else pref.levels[level].push(ch)
}

async function save() {
  saving.value = true
  try {
    await dashboardApi.updateUserPreference({
      channels: pref.channels,
      levels: pref.levels,
    })
    dirty.value = false
    emit('notify', '通知偏好已保存')
  } catch (e) {
    emit('notify', e?.message ?? '保存失败')
  } finally {
    saving.value = false
  }
}

load()
</script>

<template>
  <section class="pref">
    <header class="sub-head">
      <div>
        <h2>通知偏好</h2>
        <p>{{ summary }}；按等级选择通道，未勾选代表该等级下不通过该通道送达。</p>
      </div>
      <button type="button" class="primary" :disabled="!dirty || saving" @click="save">
        <Loader2 v-if="saving" class="spin" :size="14" />
        <Save v-else :size="14" /> 保存
      </button>
    </header>

    <div class="block">
      <h3><Bell :size="14" /> 通道总开关</h3>
      <div class="chips">
        <button
          v-for="ch in CHANNELS"
          :key="ch.value"
          type="button"
          class="chip"
          :class="{ active: pref.channels[ch.value] }"
          :aria-pressed="pref.channels[ch.value]"
          @click="toggleChannel(ch.value)"
        >
          <i class="dot"></i>{{ ch.label }}
        </button>
      </div>
    </div>

    <div class="block">
      <h3>预警等级渠道矩阵</h3>
      <div class="matrix">
        <div v-for="lv in LEVELS" :key="lv.value" class="level-row" :style="{ '--level-color': lv.color }">
          <div class="level-name"><i></i>{{ lv.label }}</div>
          <div class="level-channels">
            <button
              v-for="ch in CHANNELS"
              :key="ch.value"
              type="button"
              class="chip sm"
              :class="{ active: pref.levels[lv.value].includes(ch.value) }"
              :disabled="!pref.channels[ch.value]"
              :aria-pressed="pref.levels[lv.value].includes(ch.value)"
              @click="toggleLevelChannel(lv.value, ch.value)"
            >{{ ch.label }}</button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pref {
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
  line-height: 1.6;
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

.block {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.block + .block {
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.block h3 {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink3);
  letter-spacing: 0.04em;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: transparent;
  color: var(--ink2);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}

.chip:hover:not(:disabled) {
  color: var(--ink);
  border-color: var(--ink3);
}

.chip .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ink4);
}

.chip.active {
  color: var(--green2);
  border-color: var(--green2);
  background: var(--green-tint);
}

.chip.active .dot {
  background: var(--green2);
}

.chip.sm {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
}

.chip.sm.active {
  color: var(--green2);
  border-color: var(--green2);
  background: var(--green-tint);
}

.chip:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.matrix {
  display: flex;
  flex-direction: column;
}

.level-row {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  margin: 0;
  padding: 10px 2px;
  border: none;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}

.level-row:last-child {
  border-bottom: none;
}

.level-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}

.level-name i {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--level-color, var(--ink3));
}

.level-channels {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

@media (width <= 640px) {
  .level-row {
    grid-template-columns: 1fr;
    gap: 6px;
  }
}
</style>