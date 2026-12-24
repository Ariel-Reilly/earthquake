<script setup>
/**
 * 灾害预测页（/dashboard/disaster-forecast）。
 *
 * v1.8.0 P1：时序预测 + 风险预测能力。
 *
 * 数据流：
 *   设备选择 → GET /api/ai/forecast/auto?deviceCode=xxx&metric=xxx&horizon=24
 *   → ForecastResult { predictions[], confidence, model, degraded }
 *
 * 也支持多设备对比（展示最近 N 个设备的预测曲线）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  BarChart3,
  Bot,
  ChevronDown,
  ImagePlus,
  Loader2,
  TrendingUp,
  Upload,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { aiApi } from '../../services/aiApi'
import AiHealthBadge from '../../components/AiHealthBadge.vue'
import { formatClockText } from '../../utils/dateText'

const METRIC_OPTIONS = [
  { value: 'displacement_rate', label: '位移速率 (mm/d)' },
  { value: 'displacement_total', label: '累计位移 (mm)' },
  { value: 'rainfall_24h', label: '24 小时降雨 (mm)' },
  { value: 'rainfall_1h', label: '小时降雨 (mm)' },
  { value: 'crack_width', label: '裂缝宽度 (mm)' },
  { value: 'tilt_angle', label: '倾角 (°)' },
  { value: 'water_level', label: '水位 (m)' },
]

const HORIZON_OPTIONS = [
  { value: 6, label: '6 小时' },
  { value: 12, label: '12 小时' },
  { value: 24, label: '24 小时' },
  { value: 48, label: '48 小时' },
  { value: 72, label: '72 小时' },
]

const PREFERRED_DEVICES = [
  'SB-GNSS-01',
  'DV-002',
  'DV-004',
  'SB-CRACK-01',
  'DV-005',
  'SB-INCL-01',
]

const loading = ref(false)
const errorMsg = ref('')
const devices = ref([])
const selectedDeviceCode = ref('')
const selectedMetric = ref('displacement_rate')
const selectedHorizon = ref(24)
const forecastResult = ref(null)
const deviceDropdownOpen = ref(false)
// 记录上一次实际发起预测时的参数，用于在参数变更后提示「待应用」。
const appliedParams = ref(null)

// 图表容器实测宽度：让 viewBox 与渲染宽度一致，避免 preserveAspectRatio=none
// 把 600x200 横向拉伸到 1000+px 时曲线、圆点与坐标文字一起被压扁。
const chartWrap = ref(null)
const chartWidth = ref(760)
let chartObserver = null

const currentMetricLabel = computed(
  () => METRIC_OPTIONS.find((opt) => opt.value === selectedMetric.value)?.label ?? selectedMetric.value,
)

async function loadDevices() {
  try {
    // 后端分页参数是 page/size（不认 pageSize），显式取 200 条避免默认 10 条截断列表
    const resp = await dashboardApi.getDevices({ page: 1, size: 200 })
    devices.value = resp.list ?? []
    if (devices.value.length > 0 && !selectedDeviceCode.value) {
      // 默认选有真实指标历史且与默认指标（位移速率）匹配的设备，避免首次进入就落到合成降级提示。
      const preferred = PREFERRED_DEVICES
        .map((code) => devices.value.find((d) => (d.deviceCode ?? d.code) === code))
        .find(Boolean)
      const picked = preferred ?? devices.value[0]
      selectedDeviceCode.value = picked.deviceCode ?? picked.code ?? ''
    }
  } catch (e) {
    errorMsg.value = '设备列表加载失败'
    devices.value = []
  }
}

// 快速连续切换设备/指标/预测范围时，只接受最后一次请求的结果，避免旧响应覆盖新结果。
let forecastSeq = 0

async function runForecast() {
  if (!selectedDeviceCode.value) {
    errorMsg.value = '请先选择一个设备'
    return
  }
  const seq = ++forecastSeq
  const params = {
    deviceCode: selectedDeviceCode.value,
    metric: selectedMetric.value,
    horizon: selectedHorizon.value,
  }
  loading.value = true
  errorMsg.value = ''
  forecastResult.value = null
  try {
    const result = await dashboardApi.getDisasterForecast({ ...params, historyLimit: 30 })
    if (seq !== forecastSeq) return
    forecastResult.value = result
    appliedParams.value = params
  } catch (e) {
    if (seq !== forecastSeq) return
    errorMsg.value = '预测失败：' + (e?.message || '请检查后端 AI 服务')
  } finally {
    if (seq === forecastSeq) loading.value = false
  }
}

// 预测序列的全局统计量（O(n) 单次遍历），避免在模板行内多次 Math.max(...preds) 调用
// 触发 RangeError / 不必要的栈展开。
const predictionStats = computed(() => {
  const preds = forecastResult.value?.predictions
  if (!Array.isArray(preds) || preds.length === 0) {
    return null
  }
  let min = preds[0]
  let max = preds[0]
  for (let i = 1; i < preds.length; i++) {
    const v = preds[i]
    if (v < min) min = v
    if (v > max) max = v
  }
  const range = max - min || 1
  const paddedMin = min - range * 0.15
  const paddedMax = max + range * 0.15
  const paddedRange = paddedMax - paddedMin
  return { min, max, range, paddedMin, paddedMax, paddedRange, peak: max }
})

/**
 * Catmull-Rom → 三次贝塞尔：让折线点位串成平滑曲线。
 * 每段控制点由相邻四点推算，曲线严格穿过所有真实数据点（不伪造中间值），
 * 仅改变点之间的连线方式，避免折线在数据点处出现生硬尖角。
 */
function smoothPath(points) {
  if (points.length < 2) return ''
  const fmt = (v) => Number(v.toFixed(2))
  let d = `M ${fmt(points[0].x)},${fmt(points[0].y)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${fmt(c1x)},${fmt(c1y)} ${fmt(c2x)},${fmt(c2y)} ${fmt(p2.x)},${fmt(p2.y)}`
  }
  return d
}

// 预测序列含置信区间的 SVG 路径
const chartPaths = computed(() => {
  const stats = predictionStats.value
  if (!stats) return null
  const preds = forecastResult.value.predictions
  const n = preds.length

  const W = chartWidth.value
  const H = 240
  const PAD = { top: 18, right: 20, bottom: 34, left: 52 }
  const cw = W - PAD.left - PAD.right
  const ch = H - PAD.top - PAD.bottom

  const { paddedMin, paddedMax, paddedRange } = stats

  const toX = (i) => PAD.left + (i / (n - 1)) * cw
  const toY = (v) => PAD.top + ch - ((v - paddedMin) / paddedRange) * ch

  // 主预测线：平滑曲线而非折线，消除数据点处的尖角
  const linePoints = preds.map((v, i) => ({ x: toX(i), y: toY(v) }))
  const linePath = smoothPath(linePoints)

  // 置信带（按 confidence 推算上下界），上下边界同样平滑，
  // 首尾用直线闭合，保证带宽在数据端点处仍准确。
  const conf = forecastResult.value?.confidence ?? 0.75
  // 仅用于视觉映射：置信度越低带子越宽。系数 0.38 避免 50% 置信度时
  // 带宽吞掉六成图高、把主曲线压得看不清；数据点本身不做任何修改。
  const bandHalf = paddedRange * (1 - conf) * 0.38
  const upper = preds.map((v, i) => ({ x: toX(i), y: toY(v + bandHalf) }))
  const lower = preds.map((v, i) => ({ x: toX(i), y: toY(v - bandHalf) }))
  const bandPath = `${smoothPath(upper)} L ${lower[lower.length - 1].x},${lower[lower.length - 1].y} ${smoothPath([...lower].reverse()).replace(/^M[^C]*/, '')} Z`

  // 数据点：点距过密会连成一条"压缩"的锯齿带，这里按宽度抽稀，只画 8~14 个锚点
  const dotStride = Math.max(1, Math.ceil(n / (W > 700 ? 12 : 8)))
  const dots = linePoints.filter((_, i) => i % dotStride === 0 || i === n - 1)

  // R7：原「历史趋势」曲线是拿预测值前 1/4 重复画一遍，图例却标成「历史」——
  // 属于伪造观测数据。后端 ForecastResult 目前只下发 predictions[]，没有真实历史序列，
  // 因此撤下该曲线与图例；待后端补 history[] 后再恢复，绝不拿预测值冒充历史。
  const yTicks = 5
  const yLabels = Array.from({ length: yTicks }, (_, i) => {
    const v = paddedMin + (i / (yTicks - 1)) * paddedRange
    return { y: toY(v), label: v.toFixed(1) }
  })
  // 末尾刻度固定落在最后一步，其余按等分取整，避免出现 +9h / +14h 这类跳号
  const tickCount = Math.min(n, 6)
  const xLabels = Array.from({ length: tickCount }, (_, i) => {
    const idx = i === tickCount - 1 ? n - 1 : Math.round((i / (tickCount - 1)) * (n - 1))
    return { x: toX(idx), label: `+${idx + 1}h` }
  })

  return {
    W, H, PAD, cw, ch,
    linePath, bandPath, dots,
    yTicks, yLabels, xLabels,
    bandHalf,
    conf,
  }
})

// 风险判定固定看未来 24 步，不随所选 horizon 变化：
// 否则用户把范围从 24 拉到 72，峰值只是"外推得更远"，风险等级会被人为抬高。
const RISK_WINDOW_STEPS = 24

const riskWindowStats = computed(() => {
  const preds = forecastResult.value?.predictions
  if (!Array.isArray(preds) || preds.length === 0) return null
  let max = preds[0]
  const limit = Math.min(preds.length, RISK_WINDOW_STEPS)
  for (let i = 1; i < limit; i++) {
    if (preds[i] > max) max = preds[i]
  }
  return { peak: max, steps: limit }
})

const riskLevel = computed(() => {
  if (!riskWindowStats.value) return null
  // 合成历史 / 降级结果不参与风险定级，避免把 mock 数据当成真实预警。
  if (forecastResult.value?.degraded) {
    return { level: 'UNKNOWN', label: '数据不足', color: '#9aa4a0', icon: '⚪' }
  }
  const maxPred = riskWindowStats.value.peak
  // 简单阈值（按 metric 分类）
  const thresholds = {
    displacement_rate: { high: 0.5, medium: 0.2 },
    displacement_total: { high: 15, medium: 8 },
    rainfall_24h: { high: 50, medium: 25 },
    rainfall_1h: { high: 10, medium: 5 },
    crack_width: { high: 10, medium: 5 },
    tilt_angle: { high: 8, medium: 4 },
    water_level: { high: 8, medium: 5 },
    default: { high: 20, medium: 10 },
  }
  const t = thresholds[selectedMetric.value] ?? thresholds.default
  if (maxPred >= t.high) return { level: 'HIGH', label: '高风险', color: '#e06060', icon: '🔴' }
  if (maxPred >= t.medium) return { level: 'MEDIUM', label: '中等风险', color: '#cbaa76', icon: '🟡' }
  return { level: 'LOW', label: '低风险', color: '#6f9e7f', icon: '🟢' }
})

// 表格行高亮阈值：基于固定风险窗口的峰值，避免在 v-for 行内重复 Math.max(...predictions)
const riskHighThreshold = computed(() =>
  riskWindowStats.value ? riskWindowStats.value.peak * 0.9 : Infinity,
)
const riskMidThreshold = computed(() =>
  riskWindowStats.value ? riskWindowStats.value.peak * 0.75 : Infinity,
)

const selectedDeviceName = computed(() => {
  return devices.value.find(
    (d) => (d.deviceCode ?? d.code) === selectedDeviceCode.value,
  )?.name ?? selectedDeviceCode.value
})

function selectDevice(code) {
  selectedDeviceCode.value = code
  deviceDropdownOpen.value = false
  runForecast()
}

// 预测范围只做选中，不自动发请求；由「开始预测」统一触发，避免参数还在改就发请求。
function setHorizon(value) {
  selectedHorizon.value = value
}

const paramsDirty = computed(() => {
  const applied = appliedParams.value
  if (!applied) return false
  return applied.deviceCode !== selectedDeviceCode.value
    || applied.metric !== selectedMetric.value
    || applied.horizon !== selectedHorizon.value
})

// ============ 未来 7 天状态预测（数据 + 图片） ============
const mode = ref('trend')

const STATE_RISK_COLORS = {
  green: '#4f8f6a',
  yellow: '#c29a2e',
  orange: '#d97706',
  red: '#dc4c4c',
}
const RISK_LABELS = { green: '低风险', yellow: '中低风险', orange: '较高风险', red: '高风险' }
const CLASS_LABELS = { crack: '裂缝', landslide: '滑坡' }
function riskLabel(level) {
  return RISK_LABELS[level] || level || '—'
}
function classLabel(name) {
  return CLASS_LABELS[name] || name || '未知'
}
function todayIso() {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

const stateDisplacementText = ref('')
const stateRainText = ref('')
const stateWaterText = ref('')
const stateDate = ref(todayIso())
const stateImageFile = ref(null)
const statePreviewUrl = ref('')
const stateDetections = ref([])
const stateLoading = ref(false)
const stateError = ref('')
const stateResult = ref(null)
let stateSeq = 0

/** 解析粘贴/上传的序列：支持每行一个数、逗号/空格分隔，或 `日期,数值` 行；自动忽略表头。 */
function parseSeriesText(text) {
  const out = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (/^\d{4}[-/]\d{1,2}/.test(line)) {
      const m = line.match(/([+-]?\d+(?:\.\d+)?)\s*$/)
      if (m && Number.isFinite(Number(m[1]))) out.push(Number(m[1]))
      continue
    }
    const nums = line.split(/[,;\t ]+/).map((x) => Number(x)).filter((x) => Number.isFinite(x))
    if (nums.length) out.push(...nums)
  }
  return out
}

const stateDispHistory = computed(() => parseSeriesText(stateDisplacementText.value))
const stateRainHistory = computed(() => parseSeriesText(stateRainText.value))
const stateWaterHistory = computed(() => parseSeriesText(stateWaterText.value))
const stateDispCount = computed(() => stateDispHistory.value.length)

function onStateDataFile(event) {
  const f = event.target?.files?.[0]
  if (!f) return
  const reader = new FileReader()
  reader.onload = () => {
    stateDisplacementText.value = String(reader.result || '').slice(0, 30000)
    stateError.value = ''
  }
  reader.onerror = () => {
    stateError.value = '数据文件读取失败'
  }
  reader.readAsText(f)
  if (event.target) event.target.value = ''
}

function releaseStatePreview() {
  if (statePreviewUrl.value) {
    URL.revokeObjectURL(statePreviewUrl.value)
    statePreviewUrl.value = ''
  }
}

function onStateImageChange(event) {
  const f = event.target?.files?.[0]
  if (!f) return
  releaseStatePreview()
  stateImageFile.value = f
  statePreviewUrl.value = URL.createObjectURL(f)
  stateDetections.value = []
  stateError.value = ''
  if (event.target) event.target.value = ''
}

function clearStateImage() {
  releaseStatePreview()
  stateImageFile.value = null
  stateDetections.value = []
}

async function runStateForecast() {
  const disp = stateDispHistory.value
  if (disp.length < 7) {
    stateError.value = '位移序列至少需要 7 个有效数值'
    return
  }
  if (stateLoading.value) return
  const seq = ++stateSeq
  stateLoading.value = true
  stateError.value = ''
  stateResult.value = null
  stateDetections.value = []
  try {
    let detections = []
    if (stateImageFile.value) {
      const detected = await aiApi.detect(stateImageFile.value, 'yolo')
      detections = (detected?.detections ?? [])
        .map((d) => ({
          class_name: String(d.class_name ?? d.className ?? '').toLowerCase(),
          confidence: Number(d.confidence ?? 0),
        }))
        .filter((d) => d.class_name && Number.isFinite(d.confidence) && d.confidence > 0)
      if (seq !== stateSeq) return
      stateDetections.value = detections
    }

    const payload = {
      device_code: selectedDeviceCode.value || 'MANUAL-DATA',
      displacement_history: disp.slice(-240),
      date: stateDate.value || undefined,
      horizon: 7,
      image_detections: detections,
    }
    if (stateRainHistory.value.length) payload.rainfall_history = stateRainHistory.value.slice(-240)
    if (stateWaterHistory.value.length) payload.water_level_history = stateWaterHistory.value.slice(-240)
    if (!payload.date) delete payload.date

    const result = await aiApi.stateForecast(payload)
    if (seq !== stateSeq) return
    stateResult.value = result
  } catch (e) {
    if (seq !== stateSeq) return
    stateError.value = '状态预测失败：' + (e?.message || '请检查 AI 服务')
  } finally {
    if (seq === stateSeq) stateLoading.value = false
  }
}

const stateRisk = computed(() => {
  const key = stateResult.value?.risk_level || 'green'
  return {
    key,
    color: STATE_RISK_COLORS[key] ?? STATE_RISK_COLORS.green,
    label: stateResult.value?.risk_label || riskLabel(key),
  }
})

const stateRows = computed(() => {
  const preds = Array.isArray(stateResult.value?.predictions) ? stateResult.value.predictions : []
  const values = preds.slice(0, 7).map((v) => Number(v)).map((v) => (Number.isFinite(v) ? v : 0))
  const max = Math.max(...values, 0.0001)
  return values.map((value, i) => ({
    day: i + 1,
    value,
    width: `${Math.max(4, Math.round((value / max) * 100))}%`,
  }))
})

const stateDegradedLabels = computed(() =>
  (stateResult.value?.degraded_fields ?? []).map((key) => {
    if (key === 'rainfall_history') return '降雨序列'
    if (key === 'water_level_history') return '水位序列'
    return key
  }),
)

onMounted(async () => {
  await loadDevices()
  if (selectedDeviceCode.value) await runForecast()
})

// 图表区随容器宽度变化重算 viewBox（侧栏折叠、窗口缩放都会触发）
watch(forecastResult, async () => {
  await nextTick()
  if (!chartWrap.value) return
  chartObserver?.disconnect()
  chartObserver = new ResizeObserver((entries) => {
    const width = Math.round(entries[0]?.contentRect?.width ?? 0)
    if (width > 0) chartWidth.value = Math.max(560, width)
  })
  chartObserver.observe(chartWrap.value)
})

onBeforeUnmount(() => {
  chartObserver?.disconnect()
  chartObserver = null
  releaseStatePreview()
})
</script>

<template>
  <div class="dfp-root">
    <!-- 标题区 -->
    <header class="dfp-header">
      <h1 class="dfp-title">
        <TrendingUp :size="18" class="dfp-title-icon" aria-hidden="true" />
        灾害预测
      </h1>
      <div class="dfp-mode-tabs" role="tablist" aria-label="预测模式">
        <button
          type="button"
          role="tab"
          class="dfp-mode-tab"
          :class="{ active: mode === 'trend' }"
          :aria-selected="mode === 'trend'"
          @click="mode = 'trend'"
        >趋势预测</button>
        <button
          type="button"
          role="tab"
          class="dfp-mode-tab"
          :class="{ active: mode === 'state' }"
          :aria-selected="mode === 'state'"
          @click="mode = 'state'"
        >未来 7 天状态</button>
      </div>
    </header>

    <template v-if="mode === 'trend'">
    <!-- Control Bar -->
    <div class="dfp-controls">
      <!-- 设备选择 -->
      <div class="dfp-control-group">
        <label class="dfp-label">监测设备</label>
        <div class="dfp-select-wrap" :class="{ open: deviceDropdownOpen }">
          <button class="dfp-select-btn" @click="deviceDropdownOpen = !deviceDropdownOpen">
            <span>{{ selectedDeviceName || '请选择设备' }}</span>
            <ChevronDown :size="14" />
          </button>
          <div v-if="deviceDropdownOpen" class="dfp-select-dropdown">
            <button
              v-for="d in devices"
              :key="d.id"
              class="dfp-select-option"
              :class="{ active: (d.deviceCode ?? d.code) === selectedDeviceCode }"
              @click="selectDevice(d.deviceCode ?? d.code)"
            >
              <span class="dfp-device-name">{{ d.name ?? d.deviceCode }}</span>
              <span class="dfp-device-code">{{ d.deviceCode ?? d.code }}</span>
            </button>
            <div v-if="devices.length === 0" class="dfp-select-empty">暂无设备数据</div>
          </div>
        </div>
      </div>

      <!-- 指标选择 -->
      <div class="dfp-control-group">
        <label class="dfp-label">预测指标</label>
        <select v-model="selectedMetric" class="dfp-select" @change="runForecast">
          <option v-for="opt in METRIC_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </div>

      <!-- 预测时长 -->
      <div class="dfp-control-group">
        <label class="dfp-label">预测范围</label>
        <div class="dfp-horizon-btns">
          <button
            v-for="opt in HORIZON_OPTIONS"
            :key="opt.value"
            class="dfp-h-btn"
            :class="{ active: selectedHorizon === opt.value }"
            @click="setHorizon(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- 开始预测 -->
      <button class="dfp-run-btn" :disabled="loading || !selectedDeviceCode" @click="runForecast">
        <Loader2 v-if="loading" :size="15" class="spin" />
        <Zap v-else :size="15" />
        {{ loading ? '预测中…' : '开始预测' }}
      </button>
      <span v-if="paramsDirty" class="dfp-dirty-hint">参数已变更，点击「开始预测」应用</span>
    </div>

    <!-- Error -->
    <div v-if="errorMsg" class="dfp-error">
      <AlertTriangle :size="15" />
      {{ errorMsg }}
    </div>

    <div v-if="forecastResult?.degraded" class="dfp-degraded-notice">
      <AlertTriangle :size="14" />
      当前设备无真实历史数据，预测基于合成序列；结果仅供演示，不参与风险定级。
    </div>

    <!-- Results -->
    <div v-if="forecastResult" class="dfp-results">
      <!-- KPI Row -->
      <div class="dfp-kpi-row">
        <div class="dfp-kpi-card">
          <div class="dfp-kpi-label">模型</div>
          <div class="dfp-kpi-value dfp-kpi-value--model" :title="forecastResult.model || ''">
            <Bot :size="16" class="dfp-icon-brand" />
            <span>{{ forecastResult.model || '—' }}</span>
          </div>
          <div v-if="forecastResult.degraded" class="dfp-kpi-badge warn">
            <WifiOff :size="11" /> 降级运行
          </div>
          <div v-else class="dfp-kpi-badge ok">
            <Wifi :size="11" /> 正常
          </div>
        </div>

        <div class="dfp-kpi-card">
          <div class="dfp-kpi-label">置信度</div>
          <div class="dfp-kpi-value dfp-text-brand">
            {{ ((forecastResult.confidence ?? 0) * 100).toFixed(1) }}%
          </div>
        </div>

        <div class="dfp-kpi-card">
          <div class="dfp-kpi-label">预测步数</div>
          <div class="dfp-kpi-value">{{ forecastResult.horizon }} 步</div>
          <div class="dfp-kpi-sub">{{ currentMetricLabel }} · 时序预测</div>
        </div>

        <div class="dfp-kpi-card dfp-kpi-card--risk" :style="{ '--kpi-accent': riskLevel?.color ?? '#ccc' }">
          <div class="dfp-kpi-label">综合风险</div>
          <div class="dfp-kpi-value dfp-kpi-value--risk">
            {{ riskLevel?.icon }} {{ riskLevel?.label }}
          </div>
          <div v-if="forecastResult.degraded" class="dfp-kpi-sub">合成数据 · 风险仅供参考</div>
          <div v-else class="dfp-kpi-sub">
            未来 {{ riskWindowStats?.steps ?? RISK_WINDOW_STEPS }} 步峰值：
            {{ riskWindowStats ? riskWindowStats.peak.toFixed(2) : '—' }}
          </div>
        </div>

        <div class="dfp-kpi-card">
          <div class="dfp-kpi-label">设备编号</div>
          <div class="dfp-kpi-value dfp-kpi-value--code" :title="selectedDeviceCode">
            {{ selectedDeviceCode }}
          </div>
          <div class="dfp-kpi-sub" :title="selectedDeviceName">设备：{{ selectedDeviceName }}</div>
        </div>
      </div>

      <!-- SVG Chart -->
      <div class="dfp-chart-card">
        <div class="dfp-chart-header">
          <strong><BarChart3 :size="15" /> 预测曲线</strong>
          <span class="dfp-chart-meta">
            <span class="dfp-legend-dot dfp-legend-dot--brand"></span> 预测
            <span class="dfp-legend-dot dfp-legend-dot--band"></span> 置信区间
          </span>
        </div>
        <div v-if="chartPaths" ref="chartWrap" class="dfp-svg-wrap">
          <svg
            :viewBox="`0 0 ${chartPaths.W} ${chartPaths.H}`"
            preserveAspectRatio="xMidYMid meet"
            class="dfp-svg"
          >
            <g class="dfp-grid">
              <line
                v-for="tick in chartPaths.yLabels"
                :key="tick.label"
                :x1="chartPaths.PAD.left"
                :x2="chartPaths.W - chartPaths.PAD.right"
                :y1="tick.y"
                :y2="tick.y"
                stroke="rgba(111,158,127,.16)"
                stroke-width="1"
              />
            </g>

            <path
              :d="chartPaths.bandPath"
              fill="rgba(47,143,82,.12)"
              stroke="none"
            />

            <path
              :d="chartPaths.linePath"
              fill="none"
              stroke="#5c9e70"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              vector-effect="non-scaling-stroke"
            />

            <!-- Y 轴刻度 -->
            <g class="dfp-axis-labels">
              <text
                v-for="tick in chartPaths.yLabels"
                :key="tick.label"
                :x="chartPaths.PAD.left - 6"
                :y="tick.y + 4"
                text-anchor="end"
                class="dfp-axis-text"
              >{{ tick.label }}</text>
            </g>

            <!-- X 轴刻度 -->
            <g class="dfp-axis-labels">
              <text
                v-for="tick in chartPaths.xLabels"
                :key="tick.x"
                :x="tick.x"
                :y="chartPaths.H - 6"
                text-anchor="middle"
                class="dfp-axis-text"
              >{{ tick.label }}</text>
            </g>

            <!-- 数据点：抽稀后的锚点，描白边保证在置信带上依然清晰 -->
            <circle
              v-for="(dot, i) in chartPaths.dots"
              :key="i"
              :cx="dot.x"
              :cy="dot.y"
              r="3.4"
              fill="#4f9065"
              stroke="#fff"
              stroke-width="1.4"
              vector-effect="non-scaling-stroke"
            />
          </svg>
        </div>
        <div v-else class="dfp-chart-empty">暂无预测数据</div>
      </div>

      <!-- Predictions Table -->
      <div class="dfp-table-card">
        <div class="dfp-table-header">
          <strong>预测数值详情</strong>
          <span class="dfp-table-meta">共 {{ forecastResult.predictions?.length ?? 0 }} 步</span>
        </div>
        <div class="dfp-table-wrap">
          <table class="dfp-table">
            <thead>
              <tr>
                <th>步序</th>
                <th>时间</th>
                <th>预测值</th>
                <th>风险</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(v, i) in (forecastResult.predictions ?? []).slice(0, 48)"
                :key="i"
                :class="{
                  'dfp-row-high': !forecastResult.degraded && riskLevel?.level === 'HIGH' && v >= riskHighThreshold,
                  'dfp-row-mid': !forecastResult.degraded && riskLevel?.level === 'MEDIUM' && v >= riskMidThreshold,
                }"
              >
                <td class="dfp-step">+{{ i + 1 }}h</td>
                <td class="dfp-time">{{ formatClockText(new Date(Date.now() + (i + 1) * 3600000), undefined, '') }}</td>
                <td class="dfp-val">{{ v.toFixed(3) }}</td>
                <td>
                  <template v-if="forecastResult.degraded">
                    <span class="dfp-risk-tag unknown">—</span>
                  </template>
                  <template v-else>
                    <span
                      v-if="v >= riskHighThreshold"
                      class="dfp-risk-tag high"
                    >高</span>
                    <span
                      v-else-if="v >= riskMidThreshold"
                      class="dfp-risk-tag mid"
                    >中</span>
                    <span v-else class="dfp-risk-tag low">低</span>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Empty State -->
    <div v-else-if="!loading" class="dfp-empty">
      <TrendingUp :size="48" class="dfp-empty-icon" />
      <p>选择设备并设置参数</p>
    </div>
    </template>

    <template v-else>
      <div class="dfp-state-layout">
        <section class="dfp-state-form">
          <div class="dfp-state-grid2">
            <div class="dfp-control-group">
              <label class="dfp-label" for="dfp-state-device">关联设备</label>
              <select id="dfp-state-device" v-model="selectedDeviceCode" class="dfp-select">
                <option value="">手工数据</option>
                <option
                  v-for="d in devices"
                  :key="d.id"
                  :value="d.deviceCode ?? d.code"
                >{{ d.name ?? d.deviceCode }} · {{ d.deviceCode ?? d.code }}</option>
              </select>
            </div>
            <div class="dfp-control-group">
              <label class="dfp-label" for="dfp-state-date">观测截止日</label>
              <input id="dfp-state-date" v-model="stateDate" type="date" class="dfp-select" />
            </div>
          </div>

          <div class="dfp-control-group">
            <div class="dfp-state-label-row">
              <label class="dfp-label" for="dfp-state-disp">日位移速率（mm/d，≥7 天，建议 30 天）</label>
              <span class="dfp-state-count">{{ stateDispCount }} 个值</span>
            </div>
            <textarea
              id="dfp-state-disp"
              v-model="stateDisplacementText"
              class="dfp-state-textarea"
              rows="6"
              placeholder="每行一个数值，或 日期,速率"
              spellcheck="false"
            />
            <div class="dfp-state-file-row">
              <label class="dfp-state-file-btn">
                <Upload :size="13" />
                导入 CSV / TXT
                <input
                  type="file"
                  accept=".csv,.txt,text/plain,text/csv"
                  class="dfp-state-file-input"
                  @change="onStateDataFile"
                />
              </label>
            </div>
          </div>

          <div class="dfp-state-grid2">
            <div class="dfp-control-group">
              <label class="dfp-label" for="dfp-state-rain">日降雨（mm，可选）</label>
              <input
                id="dfp-state-rain"
                v-model="stateRainText"
                class="dfp-select"
                type="text"
                placeholder="逗号分隔"
              />
            </div>
            <div class="dfp-control-group">
              <label class="dfp-label" for="dfp-state-water">水位（m，可选）</label>
              <input
                id="dfp-state-water"
                v-model="stateWaterText"
                class="dfp-select"
                type="text"
                placeholder="逗号分隔"
              />
            </div>
          </div>

          <div class="dfp-control-group">
            <label class="dfp-label">巡检图片（可选）</label>
            <div class="dfp-state-image-row">
              <div v-if="statePreviewUrl" class="dfp-state-thumb">
                <img :src="statePreviewUrl" alt="待检测巡检图片" />
                <button
                  type="button"
                  class="dfp-state-thumb-clear"
                  aria-label="移除图片"
                  @click="clearStateImage"
                >
                  <X :size="12" />
                </button>
              </div>
              <label class="dfp-state-file-btn">
                <ImagePlus :size="13" />
                {{ stateImageFile ? stateImageFile.name : '选择图片' }}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  class="dfp-state-file-input"
                  @change="onStateImageChange"
                />
              </label>
            </div>
          </div>

          <button
            type="button"
            class="dfp-run-btn dfp-state-run"
            :disabled="stateLoading || stateDispCount < 7"
            @click="runStateForecast"
          >
            <Loader2 v-if="stateLoading" :size="15" class="spin" />
            <Zap v-else :size="15" />
            {{ stateLoading ? '预测中…' : '开始预测' }}
          </button>

          <div v-if="stateError" class="dfp-error">
            <AlertTriangle :size="15" />
            {{ stateError }}
          </div>
        </section>

        <section class="dfp-state-output">
          <div v-if="stateLoading" class="dfp-state-empty">
            <Loader2 :size="26" class="spin" />
          </div>
          <div v-else-if="!stateResult" class="dfp-state-empty">
            <TrendingUp :size="40" class="dfp-empty-icon" />
          </div>
          <template v-else>
            <div
              class="dfp-state-risk"
              :style="{ '--risk-color': stateRisk.color }"
            >
              <div class="dfp-state-risk-head">
                <div class="dfp-state-risk-title">
                  <span class="dfp-kpi-label">综合风险</span>
                  <strong class="dfp-state-risk-tag">{{ stateRisk.label }}</strong>
                </div>
                <div class="dfp-state-risk-prob-wrap">
                  <span class="dfp-kpi-label">未来 7 日高风险概率</span>
                  <strong class="dfp-state-risk-prob">{{ Math.round((stateResult.probability ?? 0) * 100) }}%</strong>
                </div>
              </div>
              <div class="dfp-state-risk-meta">
                {{ stateResult.state_model }} · {{ stateResult.forecast_model }}
              </div>
              <div class="dfp-state-kpis">
                <div>
                  <em>未来 7 日预测位移</em>
                  <strong>{{ Number(stateResult.predicted_7d_displacement_mm ?? 0).toFixed(2) }} mm</strong>
                </div>
                <div>
                  <em>时序风险</em>
                  <strong>{{ riskLabel(stateResult.time_series_risk) }}</strong>
                </div>
                <div>
                  <em>图片风险</em>
                  <strong>{{ stateResult.image_risk ? riskLabel(stateResult.image_risk) : '—' }}</strong>
                </div>
              </div>
            </div>

            <div class="dfp-state-card">
              <div class="dfp-chart-header">
                <strong><BarChart3 :size="15" /> 未来 7 日速率</strong>
                <span class="dfp-chart-meta">mm/d</span>
              </div>
              <div class="dfp-state-bars">
                <div v-for="row in stateRows" :key="row.day" class="dfp-state-bar-row">
                  <span class="dfp-state-day">D+{{ row.day }}</span>
                  <span class="dfp-state-bar-track">
                    <i :style="{ width: row.width }" />
                  </span>
                  <span class="dfp-state-bar-val">{{ row.value.toFixed(3) }}</span>
                </div>
              </div>
            </div>

            <div v-if="stateResult.image_evidence || stateDetections.length || stateImageFile" class="dfp-state-card">
              <div class="dfp-chart-header">
                <strong><ImagePlus :size="15" /> 图片识别</strong>
                <span class="dfp-chart-meta">{{ stateDetections.length }} 个目标</span>
              </div>
              <div v-if="stateDetections.length" class="dfp-state-detections">
                <span v-for="(d, i) in stateDetections" :key="i" class="dfp-state-det">
                  {{ classLabel(d.class_name) }} · {{ (d.confidence * 100).toFixed(0) }}%
                </span>
              </div>
              <div v-else class="dfp-state-evidence">未识别到裂缝/滑坡目标</div>
              <div v-if="stateResult.image_evidence?.top_class" class="dfp-state-evidence">
                最高置信：{{ classLabel(stateResult.image_evidence.top_class) }}
                {{ (Number(stateResult.image_evidence.top_confidence ?? 0) * 100).toFixed(0) }}%
              </div>
            </div>

            <div v-if="stateDegradedLabels.length" class="dfp-state-note dfp-state-note--warn">
              <AlertTriangle :size="13" />
              缺失 {{ stateDegradedLabels.join('、') }}，已按训练中位数补齐
            </div>
            <p v-if="stateResult.prediction_note" class="dfp-state-note">{{ stateResult.prediction_note }}</p>
          </template>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.dfp-root {
  padding: 20px 24px;
  min-height: 100%;
}

/* Header: 主标题 + 预测模式 */
.dfp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.dfp-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 18px;
  font-weight: 700;
  color: var(--c-text);
  margin: 0;
}

/* Controls：四列铺满整行，避免三组控件挤在左侧、开始预测按钮与它们之间留下大空洞 */
.dfp-controls {
  display: grid;
  grid-template-columns: minmax(170px, 1.1fr) minmax(170px, 1.1fr) minmax(300px, 1.5fr) auto;
  gap: 16px;
  align-items: end;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  padding: 16px 18px;
  margin-bottom: 16px;
}

.dfp-control-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dfp-label {
  font-size: 11px;
  color: var(--c-text-2);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.dfp-select,
.dfp-select-btn {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 7px 12px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  background: var(--c-brand-mist);
  font-size: 13px;
  color: var(--c-ink-1);
  cursor: pointer;
  text-align: left;
  box-sizing: border-box;
}

.dfp-select:focus {
  outline: none;
  border-color: var(--c-brand);
}

.dfp-select-wrap {
  position: relative;
}

.dfp-select-btn {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: var(--c-surface);
}

.dfp-select-wrap.open .dfp-select-btn,
.dfp-select-btn:hover {
  border-color: var(--c-brand);
}

.dfp-select-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  box-shadow: 0 4px 12px rgb(0 0 0 / 10%);
  z-index: 100;
  max-height: 240px;
  overflow-y: auto;
}

.dfp-select-option {
  display: flex;
  flex-direction: column;
  padding: 8px 12px;
  border: none;
  background: none;
  cursor: pointer;
  text-align: left;
  width: 100%;
  border-bottom: 1px solid var(--c-brand-mist);
}

.dfp-select-option:hover {
  background: var(--c-brand-mist);
}

.dfp-select-option.active {
  background: var(--c-brand-mist);
}

.dfp-device-name {
  font-size: 13px;
  color: var(--c-ink-1);
  font-weight: 500;
}

.dfp-device-code {
  font-size: 11px;
  color: var(--c-text-2);
}

.dfp-select-empty {
  padding: 12px;
  font-size: 12px;
  color: var(--c-text-2);
  text-align: center;
}

/* 预测范围：分段控件包成一体，均匀占满该列，避免散落的零散按钮 */
.dfp-horizon-btns {
  display: flex;
  gap: 0;
  height: 36px;
  padding: 3px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  background: var(--c-brand-mist);
  box-sizing: border-box;
}

.dfp-h-btn {
  flex: 1;
  min-width: 0;
  padding: 0 8px;
  border: none;
  border-radius: calc(var(--r-sm) - 2px);
  background: transparent;
  font-size: 12px;
  color: var(--c-text-2);
  cursor: pointer;
  white-space: nowrap;
  transition: background 160ms ease, color 160ms ease, box-shadow 160ms ease;
}

.dfp-h-btn:hover:not(.active) {
  color: var(--c-ink-1);
  background: rgb(255 255 255 / 55%);
}

.dfp-h-btn.active {
  background: var(--c-bright);
  color: #0F2A1B;
  font-weight: 600;
  box-shadow: var(--tech-forest-shadow-hair);
}

.dfp-run-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 20px;
  background: var(--c-bright);
  color: #0F2A1B;
  border: none;
  border-radius: var(--r-sm);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: var(--tech-forest-shadow-xs);
}

.dfp-run-btn:hover:not(:disabled) {
  background: var(--c-bright-hover);
}

.dfp-run-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Error */
.dfp-error {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  background: var(--c-danger-bg);
  border: 1px solid var(--c-danger-soft);
  border-radius: var(--r-sm);
  color: var(--c-danger-strong);
  font-size: 13px;
  margin-bottom: 16px;
}

.dfp-degraded-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  margin-bottom: 16px;
  background: var(--c-warn-bg, rgb(203 170 118 / 12%));
  border: 1px solid var(--c-warn-soft, rgb(203 170 118 / 35%));
  border-radius: var(--r-sm);
  color: var(--c-warn-strong, var(--c-text-2));
  font-size: 13px;
}

.dfp-dirty-hint {
  align-self: center;
  font-size: 12px;
  color: var(--c-text-2);
  white-space: nowrap;
}

/* KPI Row：五张卡片等宽铺满，统一结构（标签 / 数值 / 描述），避免内容密度参差 */
.dfp-kpi-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 16px;
}

.dfp-kpi-card {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 108px;
  padding: 15px 16px 13px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  box-sizing: border-box;
  overflow: hidden;
}

.dfp-kpi-card::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  background: var(--c-brand);
}

.dfp-kpi-card--risk::before {
  background: var(--kpi-accent, var(--c-danger, #c48b8b));
}

.dfp-kpi-label {
  font-size: 11px;
  color: var(--c-text-2);
  text-transform: uppercase;
  font-weight: 600;
  margin-bottom: 4px;
}

.dfp-kpi-value {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--c-text);
}

.dfp-kpi-value--model {
  font-size: 15px;
}

.dfp-kpi-value--model svg {
  flex: none;
}

.dfp-kpi-value--model span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dfp-kpi-value--code {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dfp-kpi-value--risk {
  color: var(--kpi-accent, var(--c-danger, #c48b8b));
}

.dfp-kpi-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--c-text-2);
  margin-top: 2px;
}

.dfp-kpi-badge {
  position: absolute;
  top: 13px;
  right: 12px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--r-xl);
  font-size: 11px;
  line-height: 1.5;
}

.dfp-kpi-badge.ok {
  background: var(--c-brand-mist);
  color: var(--c-brand-ink);
}

.dfp-kpi-badge.warn {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

/* Chart */
.dfp-chart-card {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  padding: 16px;
  margin-bottom: 16px;
}

.dfp-chart-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.dfp-chart-header strong {
  font-size: 13px;
  color: var(--c-text);
  display: flex;
  align-items: center;
  gap: 6px;
}

.dfp-chart-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: var(--c-text-2);
}

.dfp-legend-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 4px;
}

.dfp-svg-wrap {
  width: 100%;
  height: 240px;
}

.dfp-svg {
  width: 100%;
  height: 100%;
}

.dfp-axis-text {
  font-size: 10px;
  fill: var(--c-text-2);
  font-family: monospace;
}

.dfp-chart-empty {
  height: 200px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--c-text-2);
  font-size: 13px;
}

/* Table */
.dfp-table-card {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  overflow: hidden;
}

.dfp-table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--c-brand-soft);
}

.dfp-table-header strong {
  font-size: 13px;
  color: var(--c-text);
}

.dfp-table-meta {
  font-size: 12px;
  color: var(--c-text-2);
}

.dfp-table-wrap {
  overflow: auto;
  max-height: 320px;
}

.dfp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.dfp-table th {
  padding: 8px 12px;
  text-align: left;
  background: var(--c-brand-mist);
  color: var(--c-brand-deep);
  font-weight: 600;
  border-bottom: 1px solid var(--c-brand-soft);
  white-space: nowrap;
  position: sticky;
  top: 0;
}

.dfp-table td {
  padding: 7px 12px;
  border-bottom: 1px solid var(--c-brand-mist);
  color: var(--c-ink-1);
}

.dfp-step {
  color: var(--c-text-2);
  font-family: monospace;
  font-size: 11px;
}

.dfp-time {
  font-family: monospace;
  font-size: 11px;
}

.dfp-val {
  font-family: monospace;
  color: var(--c-brand);
  font-weight: 600;
}

.dfp-row-high {
  background: var(--c-danger-bg);
}

.dfp-row-mid {
  background: var(--c-warning-bg);
}

.dfp-risk-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--radius-inner);
  font-size: 11px;
  font-weight: 600;
}

.dfp-risk-tag.high {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.dfp-risk-tag.mid {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

/* 图表图例/图标语义色（原为模板内联 style，改为 class 以支持暗色主题） */
.dfp-icon-brand {
  color: var(--c-brand);
}

.dfp-text-brand {
  color: var(--c-brand);
}

.dfp-legend-dot--brand {
  background: var(--c-brand);
}

.dfp-legend-dot--band {
  background: var(--c-brand-light);
}

.dfp-empty-icon {
  color: var(--c-text-4-ink);
}

.dfp-risk-tag.low {
  background: var(--sys-mint-soft);
  color: var(--c-brand-ink);
}

.dfp-risk-tag.unknown {
  background: var(--c-surface-2, rgb(154 164 160 / 12%));
  color: var(--c-text-2);
}

/* Empty */
.dfp-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 80px 20px;
  gap: 12px;
  color: var(--c-text-2);
  text-align: center;
}

.dfp-empty p {
  margin: 0;
  font-size: 15px;
  color: var(--c-brand-deep);
}

/* ===== 预测模式切换 ===== */
.dfp-mode-tabs {
  display: inline-flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  background: var(--c-brand-mist);
}

.dfp-mode-tab {
  height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: calc(var(--r-sm) - 2px);
  background: transparent;
  color: var(--c-text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.dfp-mode-tab.active {
  background: var(--c-surface);
  color: var(--c-brand-deep);
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}

/* ===== 未来 7 天状态预测 ===== */
.dfp-state-layout {
  display: grid;
  grid-template-columns: minmax(320px, 0.9fr) minmax(0, 1.3fr);
  gap: 16px;
  align-items: start;
}

.dfp-state-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  padding: 16px 18px;
}

.dfp-state-grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.dfp-state-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dfp-state-count {
  font-size: 11px;
  color: var(--c-text-2);
  white-space: nowrap;
}

.dfp-state-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  min-height: 112px;
  padding: 9px 12px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  background: var(--c-brand-mist);
  color: var(--c-ink-1);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}

.dfp-state-textarea:focus {
  outline: none;
  border-color: var(--c-brand);
}

.dfp-state-file-row,
.dfp-state-image-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dfp-state-file-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  max-width: 100%;
  padding: 0 10px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-brand-deep);
  font-size: 12px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dfp-state-file-btn:hover {
  border-color: var(--c-brand);
}

.dfp-state-file-input {
  display: none;
}

.dfp-state-thumb {
  position: relative;
  width: 46px;
  height: 46px;
  flex: 0 0 auto;
  border-radius: var(--r-sm);
  overflow: hidden;
  border: 1px solid var(--c-brand-tint);
}

.dfp-state-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.dfp-state-thumb-clear {
  position: absolute;
  top: 2px;
  right: 2px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgb(0 0 0 / 60%);
  color: #fff;
  cursor: pointer;
}

.dfp-state-run {
  width: 100%;
}

.dfp-state-output {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 300px;
}

.dfp-state-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 264px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  color: var(--c-text-2);
}

.dfp-state-risk {
  position: relative;
  overflow: hidden;
  border-radius: var(--r-lg);
  border: 1px solid var(--c-brand-soft);
  background: var(--c-surface);
  padding: 16px;
}

.dfp-state-risk::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  background: var(--risk-color);
}

.dfp-state-risk-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.dfp-state-risk-title,
.dfp-state-risk-prob-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dfp-state-risk-prob-wrap {
  align-items: flex-end;
  text-align: right;
}

.dfp-state-risk-tag {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--risk-color);
}

.dfp-state-risk-prob {
  font-size: 24px;
  font-weight: 700;
  line-height: 1.15;
  color: var(--risk-color);
  font-variant-numeric: tabular-nums;
}

.dfp-state-risk-meta {
  margin-top: 2px;
  text-align: right;
  font-size: 11px;
  color: var(--c-text-2);
}

.dfp-state-kpis {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--c-brand-soft);
}

.dfp-state-kpis div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dfp-state-kpis em {
  font-style: normal;
  font-size: 11px;
  color: var(--c-text-2);
}

.dfp-state-kpis strong {
  font-size: 14px;
  color: var(--c-ink-1);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.dfp-state-card {
  padding: 16px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
}

.dfp-state-bars {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 2px;
}

.dfp-state-bar-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) 64px;
  align-items: center;
  gap: 10px;
}

.dfp-state-day {
  font-size: 11px;
  color: var(--c-text-2);
  font-variant-numeric: tabular-nums;
}

.dfp-state-bar-track {
  height: 6px;
  border-radius: 3px;
  background: var(--c-brand-mist);
  overflow: hidden;
}

.dfp-state-bar-track i {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--c-brand);
  transition: width 0.25s ease;
}

.dfp-state-bar-val {
  font-size: 12px;
  text-align: right;
  color: var(--c-ink-1);
  font-variant-numeric: tabular-nums;
}

.dfp-state-detections {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 0;
}

.dfp-state-det {
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--c-brand-mist);
  color: var(--c-brand-deep);
  font-size: 12px;
  font-weight: 600;
}

.dfp-state-evidence {
  margin-top: 0;
  font-size: 12px;
  color: var(--c-text-2);
}

.dfp-state-detections + .dfp-state-evidence {
  margin-top: 8px;
}

.dfp-state-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--c-text-2);
}

.dfp-state-note--warn {
  padding: 9px 12px;
  border: 1px solid var(--c-warn-soft, rgb(203 170 118 / 35%));
  border-radius: var(--r-sm);
  background: var(--c-warn-bg, rgb(203 170 118 / 12%));
  color: var(--c-warn-strong, var(--c-text-2));
}

@media (width <= 1180px) {
  .dfp-controls {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dfp-run-btn {
    width: 100%;
  }

  .dfp-kpi-row {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .dfp-state-layout {
    grid-template-columns: 1fr;
  }
}

@media (width <= 720px) {
  .dfp-root {
    padding: 12px;
  }

  .dfp-controls {
    grid-template-columns: 1fr;
  }

  .dfp-kpi-row {
    grid-template-columns: repeat(2, 1fr);
  }

  .dfp-header {
    flex-wrap: wrap;
  }

  .dfp-state-grid2,
  .dfp-state-kpis {
    grid-template-columns: 1fr;
  }
}
</style>
