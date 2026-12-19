<script setup>
/**
 * v7 全局浮层：确认框 / 输入框（由 useV7Ui 的 Promise 驱动）。
 * 仅在 MainLayout 挂载一次；Teleport 到 body，样式在 dg-v7.css 的「v7 浮层」段。
 */
import { nextTick, ref, watch } from 'vue'
import { v7UiState, settleConfirm, settleAsk } from '../../composables/useV7Ui'

const askInput = ref(null)
const askText = ref('')

watch(
  () => v7UiState.ask,
  async (v) => {
    if (v) {
      askText.value = v.value ?? ''
      await nextTick()
      askInput.value?.focus?.()
    }
  }
)

function onAskOk() {
  const cur = v7UiState.ask
  if (!cur) return
  if (cur.required && !String(askText.value).trim()) return
  settleAsk(String(askText.value).trim())
}
</script>

<template>
  <!-- 确认框 -->
  <Teleport to="body">
    <div v-if="v7UiState.confirm" class="v7ov-mask" @click.self="settleConfirm(false)">
      <div class="v7ov-box" role="dialog" aria-modal="true">
        <div class="v7ov-hd">
          <b>{{ v7UiState.confirm.title }}</b>
        </div>
        <div class="v7ov-bd">
          <p v-if="v7UiState.confirm.text" class="v7ov-text">{{ v7UiState.confirm.text }}</p>
        </div>
        <div class="v7ov-ft">
          <button class="v7ov-btn gh" type="button" @click="settleConfirm(false)">
            {{ v7UiState.confirm.cancel }}
          </button>
          <button
            class="v7ov-btn"
            :class="{ danger: v7UiState.confirm.danger }"
            type="button"
            @click="settleConfirm(true)"
          >
            {{ v7UiState.confirm.ok }}
          </button>
        </div>
      </div>
    </div>

    <!-- 输入框 -->
    <div v-if="v7UiState.ask" class="v7ov-mask" @click.self="settleAsk(null)">
      <div class="v7ov-box" role="dialog" aria-modal="true">
        <div class="v7ov-hd">
          <b>{{ v7UiState.ask.title }}</b>
        </div>
        <div class="v7ov-bd">
          <label v-if="v7UiState.ask.label" class="v7ov-lbl">{{ v7UiState.ask.label }}</label>
          <textarea
            v-if="v7UiState.ask.multiline"
            ref="askInput"
            v-model="askText"
            class="v7ov-in"
            rows="3"
            :placeholder="v7UiState.ask.placeholder"
          ></textarea>
          <input
            v-else
            ref="askInput"
            v-model="askText"
            class="v7ov-in"
            type="text"
            :placeholder="v7UiState.ask.placeholder"
            @keyup.enter="onAskOk"
          />
        </div>
        <div class="v7ov-ft">
          <button class="v7ov-btn gh" type="button" @click="settleAsk(null)">
            {{ v7UiState.ask.cancel }}
          </button>
          <button class="v7ov-btn" type="button" @click="onAskOk">{{ v7UiState.ask.ok }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>