<script setup>
/**
 * 全局分级警报弹窗（四级颜色：红 / 橙 / 黄 / 蓝）。
 *
 * 放置位置：MainLayout 顶层（一次挂载，覆盖所有 /dashboard、/admin 页面），
 * 通过 Teleport 到 body，保证 fixed 定位不受布局层 overflow / transform 影响。
 *
 * 分级策略（与后端 AI 研判分数区间一致）：
 *   - 红（critical，AI ≥80 / 红色预警）：满屏红色遮罩 + 深红卡片 + 闪烁 + 持续警报音；
 *   - 橙（warning，AI 60-80 / 橙色预警）、黄（caution，AI 35-60 / 黄色预警）：
 *     同样弹出阻断式警报弹窗 + 对应节奏的警报音 + 背景红光闪烁，必须手动确认；
 *   - 蓝（info，AI <35 / 蓝色预警）：普通弹窗提示（蓝色、不响警报音、不闪红光），
 *     3 秒后自动跳转到该预警详情页；可点「查看详情」立即跳转或点「关闭」取消跳转。
 *
 * 触发链路：
 *   useWarningAlarm 监听 realtimeService 的实时事件 → 发现"新 ID + 待确认 + 红/橙/黄/蓝"
 *   → 按级别拆分入队 → 红/橙/黄进入阻断警报队列，蓝进入 3 秒倒计时普通弹窗。
 *
 * 本组件不修改任何预警列表页 / 详情页的业务逻辑，只消费它们已有的数据与路由。
 */

import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { AlertTriangle, BellRing, Clock3, MapPin } from 'lucide-vue-next'
import { useAlarmSound } from '../../composables/useAlarmSound'
import { useWarningAlarm } from '../../composables/useWarningAlarm'
import { ALARM_SEVERITY, isBlockingAlarm, severityLabelOf } from '../../utils/alarmWarning'
import { formatWarningTime } from '../../utils/warningTime'

/** 普通弹窗（蓝色）停留时长：到期自动跳转详情页（需求指定 3 秒）。 */
const AUTO_JUMP_DELAY_MS = 3000

/** 阻断警报队列的优先级：红 > 橙 > 黄；同时存在多条时优先呈现最高等级。 */
const BLOCKING_PRIORITY = Object.freeze({
  [ALARM_SEVERITY.CRITICAL]: 3,
  [ALARM_SEVERITY.WARNING]: 2,
  [ALARM_SEVERITY.CAUTION]: 1,
})

const router = useRouter()

/** 是否有弹窗（任意级别）可见 */
const visible = ref(false)
/** 阻断式警报（红/橙/黄）待处理队列 */
const blockingQueue = ref([])
/** 普通弹窗（蓝色）待处理队列 */
const popupQueue = ref([])
/** 当前展示的最高等级阻断警报 */
const currentBlocking = ref(null)
/** 倒计时进度条的动画重播 token（每次重新计时 +1） */
const autoJumpToken = ref(0)

/** @type {number|null} 普通弹窗自动跳转定时器 */
let autoJumpTimer = null

const {
  playing: audioPlaying,
  blocked: audioBlocked,
  unsupported: audioUnsupported,
  start: startAlarm,
  stop: stopAlarm,
  resume: resumeAlarm,
  unlock: unlockAlarm,
} = useAlarmSound()

/** 首次用户手势时预热音频，避免"未交互页面收到红色预警时警报音被浏览器拦截" */
function warmUpAudio() {
  unlockAlarm().catch(() => {})
  window.removeEventListener('pointerdown', warmUpAudio, true)
  window.removeEventListener('keydown', warmUpAudio, true)
}

onMounted(() => {
  window.addEventListener('pointerdown', warmUpAudio, { capture: true, once: true })
  window.addEventListener('keydown', warmUpAudio, { capture: true, once: true })
})

/** 「确认收到」按钮，满屏警报出现时自动聚焦，键盘用户可直接回车确认 */
const confirmButtonRef = ref(null)

/** 当前弹窗形态：'blocking'（红/橙/黄阻断警报）/ 'popup'（蓝色普通弹窗）/ null 无弹窗 */
const mode = computed(() => {
  if (!visible.value) {
    return null
  }
  return blockingQueue.value.length > 0 ? 'blocking' : 'popup'
})

/** 阻断警报的当前级别：critical / warning / caution */
const blockingSeverity = computed(() => currentBlocking.value?.severity || ALARM_SEVERITY.CRITICAL)

/** 当前展示的预警：阻断警报看 currentBlocking，普通弹窗看队列最新一条 */
const activeWarning = computed(() => {
  if (mode.value === 'blocking') {
    return currentBlocking.value
  }
  const queue = popupQueue.value
  return queue.length > 0 ? queue[queue.length - 1] : null
})

/** 普通弹窗当前颜色档位（仅蓝色 info 会进入普通弹窗队列） */
const popupSeverity = computed(() => activeWarning.value?.severity || ALARM_SEVERITY.INFO)
/** 弹窗徽标文案（按档位而非原始等级，确保颜色与文案一致） */
const severityText = computed(() =>
  severityLabelOf(mode.value === 'blocking' ? blockingSeverity.value : popupSeverity.value)
)

const pendingCount = computed(() =>
  mode.value === 'blocking' ? blockingQueue.value.length : popupQueue.value.length
)
const titleText = computed(
  () =>
    activeWarning.value?.title ||
    activeWarning.value?.ruleName ||
    activeWarning.value?.name ||
    '发现新的紧急预警'
)
const triggerText = computed(() => {
  const raw = activeWarning.value?.triggerValue
  return raw === null || raw === undefined ? '' : String(raw).trim()
})
const pointText = computed(
  () => activeWarning.value?.point || activeWarning.value?.pointName || activeWarning.value?.hazardCode || ''
)
const timeText = computed(() => formatWarningTime(activeWarning.value))
const bizNoText = computed(
  () => activeWarning.value?.bizNo || activeWarning.value?.warningCode || ''
)

/** 按当前级别同步弹窗可见性、警报音与自动跳转定时器。 */
function refreshPopupState() {
  const hasBlocking = blockingQueue.value.length > 0
  const hasPopup = popupQueue.value.length > 0
  visible.value = hasBlocking || hasPopup

  if (hasBlocking) {
    // 阻断警报期间不跑自动跳转，避免"还没确认就被带走"
    stopAutoJumpTimer()
    startAlarm(blockingSeverity.value)
    nextTick(() => {
      confirmButtonRef.value?.focus?.()
    })
    return
  }

  stopAlarm()
  if (hasPopup) {
    startAutoJumpTimer()
  } else {
    stopAutoJumpTimer()
  }
}

/** 从阻断队列中取最高优先级的一条作为当前展示。 */
function pickCurrentBlocking(queue) {
  if (!queue.length) {
    return null
  }
  return queue.reduce((best, item) => {
    const rank = BLOCKING_PRIORITY[item.severity] || 0
    const bestRank = BLOCKING_PRIORITY[best.severity] || 0
    return rank >= bestRank ? item : best
  }, queue[0])
}

/**
 * 收到一批新的待确认预警：按级别入队后刷新弹窗状态。
 * 红/橙/黄进阻断警报队列（对应弹窗 + 警报音 + 红光闪烁），蓝进普通弹窗队列。
 *
 * @param {Array<object>} batch 新一轮需要警报的预警（已带 severity）
 */
function handleAlarmBatch(batch) {
  if (!Array.isArray(batch) || batch.length === 0) {
    return
  }
  const blocking = batch.filter((item) => isBlockingAlarm(item.severity))
  const popup = batch.filter((item) => item.severity && item.severity !== ALARM_SEVERITY.CRITICAL && !isBlockingAlarm(item.severity))
  if (blocking.length === 0 && popup.length === 0) {
    return
  }
  if (blocking.length > 0) {
    blockingQueue.value = [...blockingQueue.value, ...blocking]
    currentBlocking.value = pickCurrentBlocking(blockingQueue.value)
  }
  if (popup.length > 0) {
    popupQueue.value = [...popupQueue.value, ...popup]
  }
  refreshPopupState()
}

/** 关闭阻断警报（红/橙/黄队列；普通蓝色弹窗若还有会接着弹）。 */
function dismissBlocking() {
  blockingQueue.value = []
  currentBlocking.value = null
  refreshPopupState()
}

/** 关闭普通弹窗（同时取消 3 秒自动跳转）。 */
function dismissPopup() {
  popupQueue.value = []
  refreshPopupState()
}

/** 点击「确认收到 / 关闭」：按当前级别收尾，不做任何业务写操作。 */
function acknowledge() {
  if (mode.value === 'blocking') {
    dismissBlocking()
    return
  }
  dismissPopup()
}

/**
 * 点击「查看详情」：立即关闭弹窗并跳转到该预警详情页。
 */
function viewDetail() {
  const item = activeWarning.value
  const id = item?.id
  if (mode.value === 'blocking') {
    dismissBlocking()
  } else {
    dismissPopup()
  }
  navigateToWarning(id)
}

/**
 * 跳转到预警详情页（唯一的路由副作用）。
 *
 * @param {number|string|undefined} id 预警 ID
 */
function navigateToWarning(id) {
  if (id === undefined || id === null || id === '') {
    return
  }
  router.push(`/dashboard/warnings/${id}`).catch((err) => {
    console.warn('[GlobalAlarmModal] 跳转预警详情失败:', err?.message ?? err)
  })
}

/** 启动橙色弹窗的 3 秒自动跳转计时（重复触发会重置计时与进度条）。 */
function startAutoJumpTimer() {
  stopAutoJumpTimer()
  autoJumpToken.value += 1
  autoJumpTimer = window.setTimeout(() => {
    autoJumpTimer = null
    jumpToLatestWarning()
  }, AUTO_JUMP_DELAY_MS)
}

/** 清除自动跳转计时。 */
function stopAutoJumpTimer() {
  if (autoJumpTimer !== null) {
    window.clearTimeout(autoJumpTimer)
    autoJumpTimer = null
  }
}

/** 倒计时到期：关闭普通弹窗并跳转到队列中最新的预警详情页。 */
function jumpToLatestWarning() {
  const queue = popupQueue.value
  const item = queue.length > 0 ? queue[queue.length - 1] : null
  const id = item?.id
  popupQueue.value = []
  refreshPopupState()
  navigateToWarning(id)
}

/**
 * 点击满屏警报任意区域 / 「开启警报声」按钮：借用户手势恢复播放。
 * 不再只依赖 audioBlocked 标记——部分浏览器会静默 suspended，只要当前没在响就重试。
 * 按钮点击会 stop 传播，因此不会和"关闭"动作互相抢跑。
 */
async function handleCriticalOverlayClick() {
  if (mode.value !== 'blocking' || audioPlaying.value) {
    return
  }
  await resumeAlarm(blockingSeverity.value)
  if (mode.value !== 'blocking') {
    // 恢复期间用户已经点了按钮关闭：立即收掉刚创建的声音
    stopAlarm()
  }
}

/** 显式开启警报声（警报声被 autoplay 拦截时使用）。 */
async function enableAlarmSound() {
  if (audioPlaying.value) return
  await unlockAlarm()
  await resumeAlarm(blockingSeverity.value)
}

useWarningAlarm({ onAlarm: handleAlarmBatch })

onBeforeUnmount(() => {
  stopAutoJumpTimer()
  stopAlarm()
  window.removeEventListener('pointerdown', warmUpAudio, true)
  window.removeEventListener('keydown', warmUpAudio, true)
})
</script>

<template>
  <Teleport to="body">
    <!-- ── 阻断式平台警报（红/橙/黄）：背景红光闪烁 + 弹窗 + 警报音，必须手动确认 ── -->
    <div
      v-if="mode === 'blocking'"
      class="alarm-overlay"
      :class="['overlay-' + blockingSeverity]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="global-alarm-title"
      @click="handleCriticalOverlayClick"
    >
      <div class="alarm-card hud-card" :class="['card-' + blockingSeverity]">
        <div class="hud-frame" aria-hidden="true">
          <i class="hud-corner hud-corner-tl"></i>
          <i class="hud-corner hud-corner-tr"></i>
          <i class="hud-corner hud-corner-bl"></i>
          <i class="hud-corner hud-corner-br"></i>
        </div>

        <div class="hud-stage">
          <svg class="hud-ring" viewBox="0 0 480 480" aria-hidden="true">
            <circle class="hud-ring-outer" cx="240" cy="240" r="228" />
            <circle class="hud-ring-dash" cx="240" cy="240" r="218" />
            <circle class="hud-ring-main" cx="240" cy="240" r="194" pathLength="1000" />
            <circle class="hud-ring-main hud-ring-main-2" cx="240" cy="240" r="174" pathLength="1000" />
            <circle class="hud-ring-ticks" cx="240" cy="240" r="161" />
            <circle class="hud-ring-inner" cx="240" cy="240" r="152" />
            <g class="hud-ring-marks">
              <path d="M240 14 229 35h22Z" />
              <path d="M240 466 229 445h22Z" />
              <path d="M14 240 35 229v22Z" />
              <path d="M466 240 445 229v22Z" />
            </g>
          </svg>

          <div class="hud-core">
            <div class="alarm-badge-row">
              <span class="alarm-level">{{ severityText }}</span>
              <span class="alarm-count">{{ pendingCount }} 条待确认</span>
            </div>

            <div class="alarm-icon" aria-hidden="true">
              <AlertTriangle :size="40" :stroke-width="2.1" />
            </div>
            <div class="hud-word" aria-hidden="true">WARNING</div>

            <h2 id="global-alarm-title" class="alarm-title">{{ titleText }}</h2>

            <ul v-if="pointText || timeText || bizNoText || triggerText" class="alarm-meta">
              <li v-if="pointText" class="alarm-meta-item">
                <MapPin :size="13" aria-hidden="true" />
                <span>{{ pointText }}</span>
              </li>
              <li v-if="timeText" class="alarm-meta-item">
                <Clock3 :size="13" aria-hidden="true" />
                <span>{{ timeText }}</span>
              </li>
              <li v-if="triggerText" class="alarm-meta-item">
                <span>{{ triggerText }}</span>
              </li>
              <li v-if="bizNoText" class="alarm-meta-item">
                <span>{{ bizNoText }}</span>
              </li>
            </ul>

            <p v-if="audioBlocked && !audioPlaying" class="alarm-hint">
              <button type="button" class="alarm-sound-enable" @click.stop="enableAlarmSound">
                开启警报声
              </button>
            </p>
            <p v-else-if="audioUnsupported" class="alarm-hint">当前浏览器不支持警报音</p>
          </div>
        </div>

        <div class="hud-bottom">
          <div class="alarm-actions">
            <button type="button" class="alarm-btn alarm-btn-ghost" @click.stop="viewDetail">
              查看详情
            </button>
            <button
              ref="confirmButtonRef"
              type="button"
              class="alarm-btn alarm-btn-primary"
              @click.stop="acknowledge"
            >
              确认收到
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ── 普通弹窗：蓝色提示（不响警报音、不闪红光，3 秒后自动跳转详情） ── -->
    <div
      v-else-if="mode === 'popup'"
      class="warn-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="global-warning-title"
    >
      <div class="warn-card" :class="['severity-' + popupSeverity]">
        <div class="warn-head">
          <span class="warn-icon" aria-hidden="true">
            <BellRing :size="18" :stroke-width="2.4" />
          </span>
          <span class="warn-level">{{ severityText }}</span>
          <span class="warn-count">{{ pendingCount }} 条待确认</span>
        </div>

        <h3 id="global-warning-title" class="warn-title">{{ titleText }}</h3>

        <ul v-if="pointText || timeText || bizNoText || triggerText" class="warn-meta">
          <li v-if="pointText" class="warn-meta-item">
            <MapPin :size="13" aria-hidden="true" />
            <span>{{ pointText }}</span>
          </li>
          <li v-if="timeText" class="warn-meta-item">
            <Clock3 :size="13" aria-hidden="true" />
            <span>{{ timeText }}</span>
          </li>
          <li v-if="triggerText" class="warn-meta-item">
            <span>{{ triggerText }}</span>
          </li>
          <li v-if="bizNoText" class="warn-meta-item">
            <span>{{ bizNoText }}</span>
          </li>
        </ul>

        <div class="warn-progress" aria-hidden="true">
          <span :key="autoJumpToken" class="warn-progress-bar"></span>
        </div>

        <div class="warn-actions">
          <button type="button" class="warn-btn warn-btn-ghost" @click.stop="acknowledge">
            关闭
          </button>
          <button type="button" class="warn-btn warn-btn-primary" @click.stop="viewDetail">
            查看详情
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* ══════════════════════════════════════════════════════════
   阻断式平台警报（红/橙/黄）：红黑 HUD 环形 WARNING + 背景红光闪烁
   必须手动确认；蓝色提示仍走下方普通弹窗。
   ══════════════════════════════════════════════════════════ */
.alarm-overlay {
  --hud-accent: #ff3b30;
  --hud-accent-rgb: 255 59 48;
  --hud-pale: #ffd9d4;
  --hud-flash-low: 0.34;
  --hud-flash-high: 0.95;
  --hud-veil-rgb: 5 1 1;
  --hud-glow-rgb: 255 44 32;
  --hud-mid-rgb: 170 10 10;
  --hud-deep-rgb: 54 0 0;
  --hud-pulse-dur: 1.12s;

  position: fixed;
  inset: 0;
  z-index: 99999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  color: #fff;
  /* 半透明暗幕：保留下方平台界面可见 */
  background: rgb(var(--hud-veil-rgb) / 30%);
  isolation: isolate;
  animation: alarm-overlay-in 0.18s ease-out both;
}

/* 分级底色闪烁：红/橙/黄各自对应色以半透明光幕铺满全屏，越严重越快，页面仍可透出 */
.alarm-overlay::before {
  position: absolute;
  inset: 0;
  z-index: -2;
  content: '';
  background:
    radial-gradient(
      circle at 50% 44%,
      rgb(var(--hud-glow-rgb) / 62%) 0%,
      rgb(var(--hud-mid-rgb) / 34%) 32%,
      rgb(var(--hud-deep-rgb) / 22%) 68%,
      rgb(var(--hud-deep-rgb) / 16%) 100%
    ),
    linear-gradient(180deg, rgb(var(--hud-mid-rgb) / 12%), rgb(var(--hud-deep-rgb) / 18%));
  animation: alarm-hud-bg var(--hud-pulse-dur) ease-in-out infinite;
}

/* HUD 扫描线 + 四角暗角（半透明叠层，不遮死底层页面） */
.alarm-overlay::after {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  content: '';
  background:
    repeating-linear-gradient(0deg, rgb(255 255 255 / 2.5%) 0 1px, transparent 1px 4px),
    radial-gradient(circle at 50% 46%, transparent 52%, rgb(0 0 0 / 46%) 100%);
  animation: alarm-hud-vignette var(--hud-pulse-dur) ease-in-out infinite;
}

.alarm-overlay.overlay-warning {
  --hud-accent: #ff7a2f;
  --hud-accent-rgb: 255 122 47;
  --hud-pale: #ffe1c9;
  --hud-flash-low: 0.28;
  --hud-flash-high: 0.9;
  --hud-veil-rgb: 12 4 0;
  --hud-glow-rgb: 255 128 38;
  --hud-mid-rgb: 172 62 8;
  --hud-deep-rgb: 56 18 0;
  --hud-pulse-dur: 1.28s;
}

.alarm-overlay.overlay-caution {
  --hud-accent: #ffc542;
  --hud-accent-rgb: 255 197 66;
  --hud-pale: #fff0bf;
  --hud-flash-low: 0.24;
  --hud-flash-high: 0.86;
  --hud-veil-rgb: 12 9 0;
  --hud-glow-rgb: 255 198 54;
  --hud-mid-rgb: 164 116 12;
  --hud-deep-rgb: 56 36 0;
  --hud-pulse-dur: 1.48s;
}

/* 卡片壳透明化：只保留 HUD 舞台 */
.alarm-card {
  position: relative;
  width: min(1060px, 96vw);
  max-height: calc(100vh - 24px);
  padding: 0;
  overflow-x: hidden;
  overflow-y: auto;
  color: #fff;
  text-align: center;
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  animation: alarm-card-in 0.34s cubic-bezier(0.2, 0.9, 0.3, 1.12) both;
}

.alarm-card.hud-card {
  display: flex;
  flex-direction: column;
  background: transparent;
}

.hud-frame {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(circle at 50% 42%, rgb(var(--hud-accent-rgb) / 14%), transparent 58%),
    linear-gradient(180deg, rgb(255 255 255 / 2.5%), transparent 20%, transparent 80%, rgb(255 255 255 / 2%));
  border: 1px solid rgb(var(--hud-accent-rgb) / 24%);
  border-radius: 4px;
  box-shadow: inset 0 0 60px rgb(var(--hud-accent-rgb) / 8%);
}

.hud-frame::before,
.hud-frame::after {
  position: absolute;
  left: 37%;
  width: 26%;
  height: 1px;
  content: '';
  background: linear-gradient(90deg, transparent, rgb(var(--hud-accent-rgb) / 55%), transparent);
}

.hud-frame::before {
  top: 0;
}

.hud-frame::after {
  bottom: 0;
}

.hud-corner {
  position: absolute;
  width: 32px;
  height: 32px;
  border: 0 solid var(--hud-accent);
  filter: drop-shadow(0 0 6px rgb(var(--hud-accent-rgb) / 65%));
}

.hud-corner-tl {
  top: -1px;
  left: -1px;
  border-top-width: 2px;
  border-left-width: 2px;
}

.hud-corner-tr {
  top: -1px;
  right: -1px;
  border-top-width: 2px;
  border-right-width: 2px;
}

.hud-corner-bl {
  bottom: -1px;
  left: -1px;
  border-bottom-width: 2px;
  border-left-width: 2px;
}

.hud-corner-br {
  right: -1px;
  bottom: -1px;
  border-right-width: 2px;
  border-bottom-width: 2px;
}

/* 环形 HUD 主舞台 */
.hud-stage {
  position: relative;
  z-index: 1;
  flex: none;
  width: min(540px, 82vw);
  aspect-ratio: 1;
  margin: 0 auto;
}

.hud-ring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  filter: drop-shadow(0 0 16px rgb(var(--hud-accent-rgb) / 35%));
}

.hud-ring-outer {
  fill: none;
  stroke: rgb(var(--hud-accent-rgb) / 38%);
  stroke-width: 1.4;
}

.hud-ring-dash {
  fill: none;
  stroke: var(--hud-pale);
  stroke-width: 2.4;
  stroke-dasharray: 2 9;
  opacity: 0.55;
  transform-box: view-box;
  transform-origin: center;
  animation: hud-spin 40s linear infinite reverse;
}

.hud-ring-main {
  fill: none;
  stroke: var(--hud-accent);
  stroke-width: 13;
  stroke-linecap: round;
  stroke-dasharray: 300 70 150 80 220 60 120;
  filter: drop-shadow(0 0 8px rgb(var(--hud-accent-rgb) / 90%));
  transform-box: view-box;
  transform-origin: center;
  animation: hud-spin 20s linear infinite;
}

.hud-ring-main-2 {
  stroke: var(--hud-pale);
  stroke-width: 3;
  opacity: 0.8;
  stroke-dasharray: 80 120 160 140 200 100 200;
  filter: none;
  transform-box: view-box;
  transform-origin: center;
  animation: hud-spin 14s linear infinite reverse;
}

.hud-ring-ticks {
  fill: none;
  stroke: var(--hud-pale);
  stroke-width: 8;
  stroke-dasharray: 1.2 10;
  opacity: 0.42;
}

.hud-ring-inner {
  fill: rgb(7 3 4 / 72%);
  stroke: rgb(255 255 255 / 20%);
  stroke-width: 1.2;
}

.hud-ring-marks path {
  fill: var(--hud-pale);
  opacity: 0.95;
  filter: drop-shadow(0 0 4px rgb(var(--hud-accent-rgb) / 80%));
}

.hud-core {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 64%;
  max-width: 350px;
  transform: translate(-50%, -50%);
}

.hud-core .alarm-badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  justify-content: center;
}

.hud-core .alarm-level {
  padding: 3px 11px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #fff;
  background: rgb(var(--hud-accent-rgb) / 22%);
  border: 1px solid rgb(var(--hud-accent-rgb) / 72%);
  border-radius: 999px;
  box-shadow: inset 0 0 14px rgb(var(--hud-accent-rgb) / 25%);
}

.hud-core .alarm-count {
  padding: 3px 9px;
  font-size: 10.5px;
  color: rgb(255 255 255 / 68%);
  background: rgb(0 0 0 / 28%);
  border: 1px solid rgb(255 255 255 / 12%);
  border-radius: 999px;
}

.hud-core .alarm-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: auto;
  height: auto;
  margin: 8px 0 2px;
  color: var(--hud-accent);
  background: transparent;
  border: 0;
  border-radius: 0;
  filter: drop-shadow(0 0 10px rgb(var(--hud-accent-rgb) / 85%));
  animation: hud-icon-pulse 1.12s ease-in-out infinite;
}

.hud-word {
  margin: 0 0 7px;
  font-family: 'Arial Narrow', 'DIN Alternate', 'Helvetica Neue', sans-serif;
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: 0.32em;
  color: var(--hud-pale);
  text-indent: 0.32em;
  text-shadow: 0 0 12px rgb(var(--hud-accent-rgb) / 55%);
}

.hud-core .alarm-title {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: clamp(18px, 1.45vw, 22px);
  font-weight: 700;
  line-height: 1.35;
  color: #fff;
  text-shadow: 0 2px 14px rgb(0 0 0 / 85%);
}

.hud-core .alarm-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 6px;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin: 9px 0 0;
  font-size: 10.5px;
  color: rgb(255 255 255 / 78%);
  list-style: none;
}

.hud-core .alarm-meta-item {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  max-width: 100%;
  padding: 2px 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: rgb(0 0 0 / 30%);
  border: 1px solid rgb(255 255 255 / 10%);
  border-radius: 3px;
}

.hud-core .alarm-hint {
  padding: 5px 9px;
  margin: 8px 0 0;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--hud-pale);
  background: rgb(0 0 0 / 50%);
  border: 1px dashed rgb(var(--hud-accent-rgb) / 55%);
  border-radius: 4px;
  animation: alarm-hint-flash 1.4s ease-in-out infinite;
}

.hud-core .alarm-sound-enable {
  padding: 2px 8px;
  margin-left: 6px;
  font-size: 10.5px;
  font-weight: 700;
  color: #fff;
  cursor: pointer;
  background: rgb(var(--hud-accent-rgb) / 80%);
  border: 1px solid rgb(255 255 255 / 40%);
  border-radius: 3px;
}

.hud-bottom {
  position: relative;
  z-index: 2;
  display: flex;
  justify-content: center;
  padding: 12px 28px 26px;
}

.hud-bottom .alarm-actions {
  display: flex;
  flex: none;
  gap: 10px;
  width: min(420px, 72vw);
  margin: 0;
}

.hud-bottom .alarm-btn {
  flex: 1;
  min-height: 42px;
  font-size: 13.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  border-radius: 5px;
}

.hud-bottom .alarm-btn-primary {
  color: #fff;
  background: linear-gradient(180deg, rgb(var(--hud-accent-rgb) / 95%), rgb(var(--hud-accent-rgb) / 74%));
  border: 1px solid rgb(255 255 255 / 32%);
  box-shadow: 0 0 20px rgb(var(--hud-accent-rgb) / 45%), inset 0 1px 0 rgb(255 255 255 / 25%);
}

.hud-bottom .alarm-btn-primary:hover {
  filter: brightness(1.12);
  box-shadow: 0 0 26px rgb(var(--hud-accent-rgb) / 65%);
}

.hud-bottom .alarm-btn-ghost {
  color: var(--hud-pale);
  background: rgb(0 0 0 / 36%);
  border: 1px solid rgb(255 255 255 / 26%);
}

.hud-bottom .alarm-btn-ghost:hover {
  background: rgb(255 255 255 / 8%);
}

.hud-bottom .alarm-btn:focus-visible,
.hud-core .alarm-sound-enable:focus-visible {
  outline: 2px solid var(--hud-pale);
  outline-offset: 3px;
}

@media (width <= 900px) {
  .hud-stage {
    width: min(480px, 88vw);
  }
}

@media (width <= 640px) {
  .alarm-overlay {
    padding: 8px;
  }

  .hud-card {
    padding: 0;
  }

  .hud-stage {
    width: min(360px, 92vw);
  }

  .hud-core {
    width: 70%;
  }

  .hud-bottom .alarm-actions {
    flex-direction: column-reverse;
    width: min(340px, 86vw);
  }
}

/* ══════════════════════════════════════════════════════════
   普通弹窗（蓝色）：不响警报音、不闪红光，3 秒后跳转详情
   ══════════════════════════════════════════════════════════ */
.warn-overlay {
  position: fixed;
  inset: 0;
  z-index: 99999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;

  /* 遮罩走主题令牌：浅色近墨绿 50%，深色指挥模式更暗一档 */
  background: var(--c-overlay, rgb(16 40 27 / 50%));
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  backdrop-filter: blur(2px);
  animation: alarm-overlay-in 0.18s ease-out both;
}

.warn-card {
  /* 默认橙色档位；黄 / 蓝由 severity-* 覆盖这组变量 */
  --warn-accent: #d98324;
  --warn-accent-strong: #a85a06;
  --warn-tint: #fdf1df;
  --warn-tint-ink: #8a4a05;
  --warn-progress-track: #f3e7d6;

  width: min(430px, 100%);
  padding: 22px 24px 20px;

  /* 卡片底色/正文走语义令牌：浅色=白卡深字，深色=暗森林绿卡浅字（tokens.css 深色层自动切换） */
  color: var(--color-foreground);
  background: var(--color-card);
  border-top: 4px solid var(--warn-accent);
  border-radius: 16px;
  box-shadow: 0 18px 46px rgb(0 0 0 / 30%);
  animation: alarm-card-in 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.25) both;
}

/* 黄色档（AI 35-60 / 黄色预警） */
.warn-card.severity-caution {
  --warn-accent: #c9a227;
  --warn-accent-strong: #8a6d00;
  --warn-tint: #fbf4d9;
  --warn-tint-ink: #6b5300;
  --warn-progress-track: #f6edd2;
}

/* 蓝色档（AI <35 / 蓝色预警） */
.warn-card.severity-info {
  --warn-accent: #4a7fa5;
  --warn-accent-strong: #2f5f80;
  --warn-tint: #e6f0f7;
  --warn-tint-ink: #2f5f80;
  --warn-progress-track: #e3edf4;
}

.warn-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.warn-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  color: var(--warn-tint-ink);
  background: var(--warn-tint);
  border-radius: 10px;
}

.warn-level {
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 800;
  color: var(--warn-tint-ink);
  background: var(--warn-tint);
  border-radius: 999px;
}

.warn-count {
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-muted-foreground);
  background: var(--color-surface-2);
  border-radius: 999px;
}

.warn-title {
  margin: 12px 0 0;
  font-size: 18px;
  font-weight: 800;
  line-height: 1.4;
  color: var(--color-foreground);
  overflow-wrap: anywhere;
}

.warn-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  align-items: center;
  padding: 0;
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--color-muted-foreground);
  list-style: none;
}

.warn-meta-item {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}

.warn-progress {
  height: 4px;
  margin-top: 8px;
  overflow: hidden;
  background: var(--warn-progress-track);
  border-radius: 999px;
}

.warn-progress-bar {
  display: block;
  height: 100%;
  background: var(--warn-accent);
  border-radius: 999px;
  transform-origin: left center;
  animation: warn-progress-countdown 3s linear forwards;
}

.warn-actions {
  display: flex;
  gap: 10px;
  margin-top: 18px;
}

.warn-btn {
  flex: 1;
  min-height: 40px;
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  border-radius: 10px;
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;
}

.warn-btn:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgb(0 0 0 / 16%);
}

.warn-btn:active {
  transform: translateY(0);
}

.warn-btn:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--warn-accent) 55%, transparent);
  outline-offset: 2px;
}

.warn-btn-primary {
  /* 白字压在档位深色上（橙 #A85A06 / 黄 #8A6D00 / 蓝 #2F5F80 ≥4.5:1），两种主题一致 */
  color: #fff;
  background: var(--warn-accent-strong);
  border: 1px solid var(--warn-accent-strong);
}

.warn-btn-ghost {
  color: var(--color-foreground);
  background: var(--color-card);
  border: 1px solid var(--color-border);
}

/* ══════════════════════════════════════════════════════════
   深色指挥模式：普通弹窗改用暗面语义色
   ─────────────────────────────────────────────────────────
   · 卡片/正文/次级文字由 --color-* 令牌自动切换，这里只补
     「档位色」在深底上的浅色墨水与进度条轨道，避免深色卡片上
     出现浅色底/深色字的旧配色；
   · 主按钮保持档位深色 + 白字（各档位均 ≥4.5:1），不随主题反转。
   ══════════════════════════════════════════════════════════ */
html[data-theme='dark'] .warn-card,
html.theme-dark .warn-card {
  --warn-tint: color-mix(in srgb, var(--warn-accent) 18%, var(--color-card));
  --warn-tint-ink: #f2c08c;
  --warn-progress-track: var(--color-muted);

  box-shadow: var(--tech-modal-shadow);
}

html[data-theme='dark'] .warn-card.severity-caution,
html.theme-dark .warn-card.severity-caution {
  --warn-tint-ink: #f0dc9c;
}

html[data-theme='dark'] .warn-card.severity-info,
html.theme-dark .warn-card.severity-info {
  --warn-tint-ink: #bcd9f0;
}

/* 幽灵按钮在深色卡上需要一层比卡片稍亮的底，否则只剩 1px 边框可辨 */
html[data-theme='dark'] .warn-btn-ghost,
html.theme-dark .warn-btn-ghost {
  background: var(--color-surface-1);
}

/* ══════════════════════════════════════════════════════════
   纯 CSS 动画（不依赖任何动画库）
   ══════════════════════════════════════════════════════════ */
@keyframes alarm-overlay-in {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@keyframes alarm-hud-bg {
  0%,
  100% {
    opacity: var(--hud-flash-low);
    filter: saturate(0.92);
  }

  50% {
    opacity: var(--hud-flash-high);
    filter: saturate(1.2);
  }
}

@keyframes alarm-hud-vignette {
  0%,
  100% {
    opacity: 0.72;
  }

  50% {
    opacity: 1;
  }
}

@keyframes alarm-card-in {
  from {
    opacity: 0;
    transform: scale(0.92);
  }

  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes hud-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes hud-icon-pulse {
  0%,
  100% {
    opacity: 0.92;
    transform: scale(1);
  }

  50% {
    opacity: 1;
    transform: scale(1.08);
  }
}

@keyframes alarm-hint-flash {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.55;
  }
}

@keyframes warn-progress-countdown {
  from {
    transform: scaleX(1);
  }

  to {
    transform: scaleX(0);
  }
}

/* ── 窄屏适配 ── */
@media (width <= 640px) {
  .alarm-overlay,
  .warn-overlay {
    padding: 16px;
  }

  .alarm-title {
    font-size: 20px;
  }

  .alarm-actions,
  .warn-actions {
    flex-direction: column-reverse;
  }

  .warn-card {
    padding: 18px 18px 16px;
  }
}

/* ── 尊重"减少动效"偏好：关闭闪烁与缩放，避免诱发不适 ── */
@media (prefers-reduced-motion: reduce) {
  .alarm-overlay,
  .alarm-overlay::before,
  .alarm-overlay::after,
  .alarm-card,
  .alarm-icon,
  .alarm-hint,
  .hud-ring-main,
  .hud-ring-main-2,
  .hud-ring-dash,
  .warn-overlay,
  .warn-card,
  .warn-progress-bar {
    animation: none;
  }
}
</style>
