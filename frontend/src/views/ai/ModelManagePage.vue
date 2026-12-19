<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue'
import {
  Radar, AlertTriangle, Box, Bot, Cpu, Database, Gauge, GitBranch,
  Layers3, LineChart, PlayCircle, PauseCircle, Plus, RefreshCcw, RefreshCw, Save,
  Settings, Terminal, Trash2, TrendingUp, X,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { normalizeList } from '../../api/client'
import PermissionButton from '../../components/PermissionButton.vue'
import {
  detectDrift,
  getDriftTrend,
  triggerRetrain,
  getRetrainStatus,
  getDriftLevelInfo,
  normalizeDriftLevel,
} from '../../services/_architecture/domain/driftMonitorService'
import { formatDateTimeText } from '../../utils/dateText'

const emit = defineEmits(['notify'])

// 顶部 KPI
const kpiLoading = ref(true)
const kpiUnavailable = ref(false)
const kpiData = ref({ onlineCount: 0, familyCount: 0, avgF1: null, avgAccuracy: null })

// Tab 状态
const activeTab = ref('versions')

// Tab1: 模型版本库
const VERSIONS_COLS = ['versionId', 'family', 'trainSize', 'valF1', 'latencyMs', 'status', 'onlineAt', 'actions']
const FAMILY_OPTIONS = [
  '全部', 'XGBoost 融合', 'LSTM 时序预测', 'YOLO 视觉检测',
  '综合研判', '设备健康', '灾损评估', '漂移检测',
]
const STATUS_OPTIONS = ['全部', '在线', '灰度', '已下线']

const filterFamily = ref('全部')
const filterStatus = ref('全部')

const versionsLoading = ref(false)
const versionsList = ref([])

const versionDrawerOpen = ref(false)
const versionDrawerData = ref(null)
const drawerLoading = ref(false)

const FAMILY_LABEL = {
  xgboost: 'XGBoost 融合',
  xgboost_fusion: 'XGBoost 融合',
  lstm: 'LSTM 时序预测',
  lstm_precip: 'LSTM 时序预测',
  yolo: 'YOLO 视觉检测',
  yolo_landslide: 'YOLO 视觉检测',
  comprehensive: '综合研判',
  device_health: '设备健康',
  disaster_assessment: '灾损评估',
  isolation_forest: '漂移检测',
}
const FAMILY_META = {
  xgboost: { label: 'XGBoost 融合', color: '#87b096' },
  xgboost_fusion: { label: 'XGBoost 融合', color: '#87b096' },
  lstm: { label: 'LSTM 时序预测', color: '#d9c040' },
  lstm_precip: { label: 'LSTM 时序预测', color: '#d9c040' },
  yolo: { label: 'YOLO 视觉检测', color: '#6f9e7f' },
  yolo_landslide: { label: 'YOLO 视觉检测', color: '#6f9e7f' },
  comprehensive: { label: '综合研判', color: '#cbaa76' },
  device_health: { label: '设备健康', color: '#76847a' },
  disaster_assessment: { label: '灾损评估', color: '#8aa0b8' },
  isolation_forest: { label: '漂移检测', color: '#b08a9a' },
}

function pickNumber(...values) {
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return null
}

function normalizeModelStatus(raw) {
  const s = String(raw || '').trim().toUpperCase()
  if (['ONLINE', '在线', 'ACTIVE', 'DEPLOYED', '已上线'].includes(s)) {
    return { key: '在线', cls: 'status-success' }
  }
  if (['GRAY', '灰度', 'CANARY', 'STAGING'].includes(s)) {
    return { key: '灰度', cls: 'status-pending' }
  }
  return { key: '已下线', cls: 'status-failed' }
}

// 把后端真实 ai_model 记录（modelType / metrics.f1 / deployedAt / version / name）
// 与旧版透传结构统一成表格可读的数据，避免页面上直接裸出下划线编码和空列。
function normalizeVersionItem(m) {
  const rawFamily = String(m.modelType || m.family || '').trim()
  const meta = FAMILY_META[rawFamily] || FAMILY_META[m.family] || null
  const st = normalizeModelStatus(m.status)
  return {
    raw: m,
    versionId: m.versionId ?? m.id ?? m.version ?? '',
    version: m.version || m.versionId || m.id || '—',
    name: m.name || '',
    family: meta?.label || FAMILY_LABEL[rawFamily] || rawFamily || '—',
    familyColor: meta?.color || '#87b096',
    status: st.key,
    statusClass: st.cls,
    accuracy: pickNumber(m.accuracy, m.metrics?.accuracy),
    f1: pickNumber(m.f1Score, m.valF1, m.metrics?.f1),
    recall: pickNumber(m.recall, m.metrics?.recall),
    deployedAt: m.deployedAt || m.onlineAt || null,
  }
}

const normalizedVersions = computed(() => versionsList.value.map(normalizeVersionItem))

const filteredVersions = computed(() => {
  return normalizedVersions.value.filter((m) => {
    const famOk = filterFamily.value === '全部' || m.family === filterFamily.value
    const staOk = filterStatus.value === '全部' || m.status === filterStatus.value
    return famOk && staOk
  })
})

// KPI 从真实模型列表聚合；列表为空时才回退到统计接口返回值。
const kpiView = computed(() => {
  const rows = normalizedVersions.value
  if (!rows.length) return kpiData.value
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null)
  const f1s = rows.map((r) => r.f1).filter((v) => v !== null)
  const accs = rows.map((r) => r.accuracy).filter((v) => v !== null)
  return {
    onlineCount: rows.filter((r) => r.status === '在线').length,
    familyCount: new Set(rows.map((r) => r.family)).size,
    avgF1: avg(f1s),
    avgAccuracy: avg(accs),
  }
})

async function loadKpi() {
  kpiLoading.value = true
  kpiUnavailable.value = false
  try {
    const data = await dashboardApi.getModelFamilyStats()
    const families = Array.isArray(data?.families) ? data.families : []
    const accs = families.map((f) => Number(f.latestAccuracy)).filter((v) => Number.isFinite(v))
    kpiData.value = {
      onlineCount: pickNumber(data?.onlineCount, data?.totalModels, families.length) ?? 0,
      familyCount: families.length || pickNumber(data?.familyCount) || 0,
      avgF1: pickNumber(data?.综合F1, data?.avgF1),
      avgAccuracy: accs.length ? accs.reduce((a, b) => a + b, 0) / accs.length : pickNumber(data?.avgAccuracy),
    }
  } catch {
    // 接口不可用时不把 0 当成真实统计展示：页面统一显示「未接入」。
    kpiData.value = { onlineCount: 0, familyCount: 0, avgF1: null, avgAccuracy: null }
    kpiUnavailable.value = true
  } finally {
    kpiLoading.value = false
  }
}

async function loadVersions() {
  versionsLoading.value = true
  try {
    const data = await dashboardApi.listModels({})
    // listModels 为透传端点，形态交归一层判断。
    versionsList.value = normalizeList(data)
  } catch {
    versionsList.value = []
  } finally {
    versionsLoading.value = false
  }
}

async function openVersionDrawer(versionId) {
  versionDrawerOpen.value = true
  drawerLoading.value = true
  versionDrawerData.value = null
  try {
    const data = await dashboardApi.getModelDetail(versionId)
    versionDrawerData.value = data
  } catch {
    versionDrawerData.value = null
  } finally {
    drawerLoading.value = false
  }
}

function closeDrawer() {
  versionDrawerOpen.value = false
  versionDrawerData.value = null
}

async function activateVersion(versionId) {
  try {
    await dashboardApi.activateModelVersion(versionId)
    emit('notify', '模型已激活')
    await loadVersions()
    await loadKpi()
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '激活失败')
  }
}

async function offlineVersion(versionId) {
  try {
    await dashboardApi.deleteModelVersion(versionId)
    emit('notify', '模型已下线')
    await loadVersions()
    await loadKpi()
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '下线失败')
  }
}

const JOB_STATUS_OPTIONS = [
  { value: '全部', label: '全部' },
  { value: 'pending', label: '排队' },
  { value: 'running', label: '运行中' },
  { value: 'paused', label: '已停止' },
  { value: 'completed', label: '已完成' },
  { value: 'skipped', label: '样本不足跳过' },
  { value: 'failed', label: '失败' },
]
// 三个模型族均已接入本机真实训练脚本：XGBoost（train_xgboost.py）、LSTM（train_lstm_displacement.py）、YOLO（train_crack_yolo.py）
const JOB_FAMILY_OPTIONS = ['全部', 'XGBoost 综合研判', 'LSTM 位移预测', 'YOLO 图像检测']
const FAMILY_DATASETS = {
  'XGBoost 综合研判': [
    { value: 'feedback_real', label: '真实反馈样本（带设备特征，不足 50 条则跳过训练）' },
    { value: 'feedback_augmented', label: '反馈样本 + 物理规则合成补足（标注合成比例）' },
  ],
  'LSTM 位移预测': [
    { value: 'lstm_displacement_rate', label: '真实位移速率时序（device_metric 导出，1215 条）' },
  ],
  'YOLO 图像检测': [
    { value: 'disaster_v2', label: 'disaster-v2 真实标注数据集（770 图 / 2632 框）' },
  ],
}
const DATASET_LABELS = {
  feedback_real: '真实反馈样本',
  feedback_augmented: '反馈 + 合成补足',
  lstm_displacement_rate: '真实位移时序 CSV',
  disaster_v2: 'disaster-v2 真实标注集',
}

const trainingJobs = ref([])
const jobsLoading = ref(false)

const showCreateDialog = ref(false)
const createLoading = ref(false)
const createDatasetOptions = computed(() => FAMILY_DATASETS[createForm.value.family] || [])

function defaultCreateForm(family) {
  if (family === 'LSTM 位移预测') {
    return {
      family,
      dataset: 'lstm_displacement_rate',
      epochs: 40,
      lr: 0.001,
      batchSize: 32,
      hiddenSize: 64,
      inputSize: 30,
      horizon: 7,
      remark: '',
    }
  }
  if (family === 'YOLO 图像检测') {
    return {
      family,
      dataset: 'disaster_v2',
      epochs: 30,
      lr: 0.001,
      batchSize: 16,
      imgsz: 640,
      workers: 0,
      device: 'cpu',
      noPlots: true,
      exportOnnx: false,
      remark: '',
    }
  }
  return {
    family: 'XGBoost 综合研判',
    dataset: 'feedback_augmented',
    epochs: 50,
    lr: 0.001,
    batchSize: 32,
    remark: '',
  }
}

const createForm = ref(defaultCreateForm('XGBoost 综合研判'))

function onFamilyChange(event) {
  const picked = event && event.target ? event.target.value : createForm.value.family
  const next = defaultCreateForm(picked)
  // 保留已填写的备注
  next.remark = createForm.value.remark
  createForm.value = next
}

const expandedJobId = ref(null)
const jobLogs = ref({})
const jobLogLoading = ref({})
const JOB_LOG_MAX = 300

async function loadTrainingJobs() {
  jobsLoading.value = true
  try {
    const data = await dashboardApi.getModelTrainingJobs()
    // getModelTrainingJobs 同为透传端点。
    trainingJobs.value = normalizeList(data)
  } catch {
    trainingJobs.value = []
  } finally {
    jobsLoading.value = false
  }
}

async function openCreateDialog() {
  showCreateDialog.value = true
  createForm.value = defaultCreateForm('XGBoost 综合研判')
}

async function submitCreateJob() {
  const f = createForm.value
  const payload = {
    family: f.family,
    dataset: f.dataset,
    epochs: f.epochs,
    lr: f.lr,
    batchSize: f.batchSize,
    remark: f.remark,
    allowSynthetic: f.family === 'XGBoost 综合研判' && f.dataset === 'feedback_augmented',
  }
  if (f.family === 'LSTM 位移预测') {
    Object.assign(payload, {
      hiddenSize: f.hiddenSize,
      inputSize: f.inputSize,
      horizon: f.horizon,
    })
  } else if (f.family === 'YOLO 图像检测') {
    Object.assign(payload, {
      imgsz: f.imgsz,
      workers: f.workers,
      device: f.device,
      noPlots: f.noPlots,
      exportOnnx: f.exportOnnx,
    })
  }
  createLoading.value = true
  try {
    await dashboardApi.createModelTrainingJob(payload)
    emit('notify', '训练任务已创建（排队中，点击启动开始训练）')
    showCreateDialog.value = false
    await loadTrainingJobs()
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '创建失败')
  } finally {
    createLoading.value = false
  }
}

async function startJob(id) {
  try {
    await dashboardApi.startTrainingJob(id)
    emit('notify', '训练已启动')
    await loadTrainingJobs()
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '启动失败')
  }
}

async function stopJob(id) {
  try {
    await dashboardApi.stopTrainingJob(id)
    emit('notify', '训练已停止')
    await loadTrainingJobs()
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '停止失败')
  }
}

async function removeJob(id) {
  try {
    await dashboardApi.deleteTrainingJob(id)
    trainingJobs.value = trainingJobs.value.filter((j) => j.id !== id)
    delete jobLogs.value[id]
    emit('notify', '任务已删除')
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '删除失败')
  }
}

async function toggleJobLog(id) {
  if (expandedJobId.value === id) {
    expandedJobId.value = null
    return
  }
  expandedJobId.value = id
  if (!jobLogs.value[id]) {
    await fetchJobLog(id)
  }
}

async function fetchJobLog(id) {
  jobLogLoading.value = { ...jobLogLoading.value, [id]: true }
  try {
    const data = await dashboardApi.getTrainingJobLog(id, {})
    const entries = Array.isArray(data?.entries) ? data.entries : []
    // 刷新日志时整体替换而不是重复追加，避免同一行反复出现
    jobLogs.value = { ...jobLogs.value, [id]: entries.slice(-JOB_LOG_MAX) }
  } catch {
    // 静默失败
  } finally {
    jobLogLoading.value = { ...jobLogLoading.value, [id]: false }
  }
}

// Mini Chart coords — 返回坐标数据对象而非 SVG 字符串，避免 v-html XSS 风险
function buildMiniCoords(dataPoints, w = 280, h = 60, pad = 4) {
  if (!dataPoints || dataPoints.length < 2) return null
  const vals = dataPoints.map(Number)
  // ⚠️ 不写 Math.min(...vals)：10k+ 元素时抛 RangeError（调用栈溢出）。
  // 用 reduce 代替，O(1) 栈深度。
  const minV = vals.reduce((m, v) => (v < m ? v : m), Infinity)
  const maxV = vals.reduce((m, v) => (v > m ? v : m), -Infinity)
  const range = maxV - minV || 1
  const points = vals.map((v, i) => ({
    x: Number((pad + (i / (vals.length - 1)) * (w - pad * 2)).toFixed(1)),
    y: Number((h - pad - ((v - minV) / range) * (h - pad * 2)).toFixed(1)),
  }))
  return { points, lastPoint: points[points.length - 1] }
}

// 训练曲线坐标（computed 用）
const trainLossCoords = computed(() => buildMiniCoords(versionDrawerData.value?.trainLoss, 280, 60, 4))
const valLossCoords = computed(() => buildMiniCoords(versionDrawerData.value?.valLoss, 280, 60, 4))
const testMetricCoords = computed(() => buildMiniCoords(versionDrawerData.value?.testMetric, 280, 60, 4))

// 漂移趋势坐标
const driftCoords = computed(() => {
  if (!driftTrend.value || driftTrend.value.length < 2) return null
  const vals = driftTrend.value.map(t => t.psi || t.value || 0)
  const minV = vals.reduce((m, v) => (v < m ? v : m), Infinity)
  const maxV = vals.reduce((m, v) => (v > m ? v : m), -Infinity)
  const range = maxV - minV || 1
  const w = 280, h = 50, pad = 4
  const points = vals.map((v, i) => ({
    x: Number((pad + (i / (vals.length - 1)) * (w - pad * 2)).toFixed(1)),
    y: Number((h - pad - ((v - minV) / range) * (h - pad * 2)).toFixed(1)),
  }))
  return { points, lastPoint: points[points.length - 1] }
})
// 展示用状态：后端是 SLIGHT_DRIFT / SIGNIFICANT_DRIFT / NO_BASELINE /
// INSUFFICIENT_DATA，统一归一后再用于配色与文案，避免字符串比较判错。
const driftStatus = computed(() =>
  normalizeDriftLevel(driftResult.value?.overallStatus || 'UNKNOWN')
)
// 没有基线 / 样本不足 = 本次没做过判定，不能按"正常"展示，也不该允许一键重训。
const driftNotComparable = computed(() =>
  ['NO_BASELINE', 'INSUFFICIENT', 'UNKNOWN'].includes(driftStatus.value)
)
const driftLineColor = computed(() => {
  // R11 E5：后端返回 SIGNIFICANT_DRIFT，旧代码比较 'SIGNIFICANT' 永远不成立，
  // 显著漂移也会画成绿色。统一走 normalizeDriftLevel。
  if (driftStatus.value === 'SIGNIFICANT') return '#e06060'
  if (driftStatus.value === 'SLIGHT') return '#d18f2f'
  if (driftNotComparable.value) return '#8a968d'
  return '#38a169'
})

function buildFeatureBars(features) {
  if (!features || features.length === 0) return []
  const maxVal = features.reduce(
    (m, f) => Math.max(m, Math.abs(Number(f.value) || 0)),
    0,
  )
  return features.slice(0, 8).map((f) => ({
    name: f.name || f.feature || '',
    value: f.value ?? f.score ?? 0,
    pct: maxVal > 0 ? (Math.abs(Number(f.value) || 0) / maxVal) * 100 : 0,
  }))
}

function formatDate(iso) {
  return formatDateTimeText(iso)
}

function fmtNum(n) {
  return Number.isNaN(n) ? '—' : Number(n).toFixed(2)
}

const FAMILY_COLOR = {
  'XGBoost fusion': '#87b096',
  'XGBoost 综合研判': '#87b096',
  'LSTM 位移预测': '#d9c040',
  'YOLO 图像检测': '#6f9e7f',
  'YOLO': '#6f9e7f',
  'LSTM': '#d9c040',
  '综合研判': '#cbaa76',
  'Device Health': '#76847a',
}
const JOB_COLOR = {
  pending: '#d9c040',
  running: '#6f9e7f',
  completed: '#87b096',
  failed: '#e06060',
  paused: '#cbaa76',
  skipped: '#cbaa76',
}
const JOB_LABEL = {
  pending: '排队',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  paused: '已停止',
  skipped: '样本不足跳过',
}

const driftModels = ref([
  { id: 'xgboost_fusion', name: 'XGBoost 融合模型', version: 'v2.3', family: 'XGBoost fusion' },
  { id: 'lstm_forecast', name: 'LSTM 时序预测', version: 'v1.5', family: 'LSTM' },
  { id: 'device_health', name: '设备健康模型', version: 'v1.2', family: 'Device Health' },
])
const selectedDriftModel = ref(null)
const driftResult = ref(null)
const driftTrend = ref([])
const driftUnavailable = ref('')
const driftLoading = ref(false)
const retrainJobs = ref([])
const retrainLoading = ref(false)

async function loadDriftMonitor() {
  driftLoading.value = true
  driftUnavailable.value = ''
  try {
    if (selectedDriftModel.value) {
      const [drift, trend] = await Promise.all([
        detectDrift({ modelId: selectedDriftModel.value.id, currentData: [] }),
        getDriftTrend(selectedDriftModel.value.id, { days: 30 }),
      ])
      driftResult.value = drift
      driftTrend.value = trend.trend || []
    }
  } catch (e) {
    // 漂移检测接口不可用时**不造数据**：置空并明确提示。
    // 历史实现在这里编造 PSI/KS 与 30 天趋势（含 Math.random），会让运维把
    // 本地随机数当成模型真实漂移，进而误触发重训。
    driftResult.value = null
    driftTrend.value = []
    driftUnavailable.value = e?.code === 'DRIFT_NOT_IMPLEMENTED'
      ? '漂移监控能力未接入（后端代理已弃用，返回 501）。此处不展示任何漂移数值，避免把 0 误读为「模型无漂移」。'
      : `漂移检测服务不可用：${e?.message ?? '请检查 AI 服务 /api/ai/drift 是否已接入'}`
    emit('notify', driftUnavailable.value)
  } finally {
    driftLoading.value = false
  }
}

async function handleRetrain() {
  if (!selectedDriftModel.value) return
  retrainLoading.value = true
  try {
    const result = await triggerRetrain({
      modelId: selectedDriftModel.value.id,
      reason: driftResult.value?.recommendation || '模型漂移检测触发',
    })
    retrainJobs.value.unshift({
      id: result.jobId,
      modelId: selectedDriftModel.value.id,
      modelName: selectedDriftModel.value.name,
      status: 'RUNNING',
      progress: 0,
      startedAt: new Date().toISOString(),
    })
    emit('notify', '重训任务已创建并启动')
  } catch (err) {
    // 接口失败时不再伪造训练任务，直接提示真实错误
    emit('notify', err instanceof Error ? err.message : '重训任务创建失败，请检查 AI 训练服务')
  } finally {
    retrainLoading.value = false
  }
}

function selectDriftModel(model) {
  selectedDriftModel.value = model
  loadDriftMonitor()
}

// drift 后端代理返回显式 501（L-01/L-08）。首屏（模型版本库 Tab）不发无意义请求，
// 只有用户点开「漂移监控」Tab 才懒加载一次，消除控制台 501 噪声。
const driftRequested = ref(false)
function ensureDriftLoad() {
  if (!driftRequested.value) {
    driftRequested.value = true
    loadDriftMonitor()
  }
}

function buildDriftMiniLine() {
  if (!driftTrend.value || driftTrend.value.length < 2) return ''
  const w = 280, h = 50, pad = 4
  const vals = driftTrend.value.map(t => t.psi || t.value || 0)
  const minV = vals.reduce((m, v) => (v < m ? v : m), Infinity)
  const maxV = vals.reduce((m, v) => (v > m ? v : m), -Infinity)
  const range = maxV - minV || 1
  const coords = vals.map((v, i) => {
    const x = pad + (i / (vals.length - 1)) * (w - pad * 2)
    const y = h - pad - ((v - minV) / range) * (h - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const color = driftResult.value?.overallStatus === 'SIGNIFICANT' ? '#e06060' 
    : driftResult.value?.overallStatus === 'SLIGHT' ? '#d18f2f' : '#38a169'
  return `<polyline points="${coords.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/><circle cx="${coords[coords.length - 1].split(',')[0]}" cy="${coords[coords.length - 1].split(',')[1]}" r="3" fill="${color}"/>`
}

// Initialize：只设置默认选中模型，不在此触发 drift 请求（改为 Tab 懒加载）。
if (driftModels.value.length > 0) {
  selectedDriftModel.value = driftModels.value[0]
}

let trainingPollTimer = null
onMounted(async () => {
  await Promise.all([loadKpi(), loadVersions(), loadTrainingJobs()])
  // 训练任务由 Python 后台线程真实执行，轮询刷新进度/状态；不阻塞其他操作
  trainingPollTimer = setInterval(() => {
    if (trainingJobs.value.some((j) => j.status === 'running' || j.status === 'pending')) {
      loadTrainingJobs()
      if (expandedJobId.value) fetchJobLog(expandedJobId.value)
    }
  }, 4000)
})
onUnmounted(() => {
  if (trainingPollTimer) clearInterval(trainingPollTimer)
})
</script>

<template>
  <div class="model-manage-page">
    <div class="mm-page-head">
      <div>
        <h1>AI 模型</h1>
        <p class="mm-page-meta">
          <span>模型仓库与训练任务</span>
          <template v-if="!kpiLoading && !versionsLoading && !(kpiUnavailable && !versionsList.length)">
            <i>·</i><span>在线 {{ kpiView.onlineCount }}</span>
            <i>·</i><span>覆盖 {{ kpiView.familyCount }} 个模型族</span>
            <i>·</i><span>平均 F1 {{ kpiView.avgF1 != null ? Number(kpiView.avgF1).toFixed(2) : '—' }}</span>
            <i>·</i><span>平均准确率 {{ kpiView.avgAccuracy != null ? (Number(kpiView.avgAccuracy) * 100).toFixed(1) + '%' : '—' }}</span>
          </template>
          <template v-else-if="kpiUnavailable && !versionsList.length">
            <i>·</i><span>统计接口暂不可用</span>
          </template>
        </p>
      </div>
      <div class="mm-page-actions">
        <button class="ghost-btn" :disabled="versionsLoading" @click="loadKpi(); loadVersions(); if (activeTab === 'training') loadTrainingJobs()">
          <RefreshCcw :size="14" />刷新
        </button>
      </div>
    </div>

    <!-- 页签：与 v7 工作区一致，扁平下划线，不使用胶囊卡片容器 -->
    <div class="mm-tabs" role="tablist" aria-label="AI 模型工作区">
      <button role="tab" :aria-selected="activeTab === 'versions'" :class="{ active: activeTab === 'versions' }" @click="activeTab = 'versions'">
        模型版本<span>{{ versionsList.length }}</span>
      </button>
      <button role="tab" :aria-selected="activeTab === 'training'" :class="{ active: activeTab === 'training' }" @click="activeTab = 'training'">
        训练任务<span>{{ trainingJobs.length }}</span>
      </button>
      <button role="tab" :aria-selected="activeTab === 'drift'" :class="{ active: activeTab === 'drift' }" @click="activeTab = 'drift'; ensureDriftLoad()">
        漂移监控
      </button>
    </div>

    <!-- Tab1: 模型版本库 -->
    <div v-if="activeTab === 'versions'" class="tab-content">
      <div class="filter-bar mm-toolbar">
        <select v-model="filterFamily" class="mm-filter-select" aria-label="按模型族筛选">
          <option v-for="f in FAMILY_OPTIONS" :key="f" :value="f">{{ f === '全部' ? '全部模型族' : f }}</option>
        </select>
        <select v-model="filterStatus" class="mm-filter-select" aria-label="按状态筛选">
          <option v-for="s in STATUS_OPTIONS" :key="s" :value="s">{{ s === '全部' ? '全部状态' : s }}</option>
        </select>
        <span class="mm-toolbar-info">共 {{ filteredVersions.length }} 个版本<span>·</span> 来自 ai_model 真实库</span>
      </div>

      <div class="panel system-panel">
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>模型版本</th>
                <th>模型族</th>
                <th>准确率</th>
                <th>验证集 F1</th>
                <th>召回率</th>
                <th>部署状态</th>
                <th>上线时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="versionsLoading">
                <td colspan="8" class="table-empty">加载中…</td>
              </tr>
              <tr v-else-if="!filteredVersions.length">
                <td colspan="8" class="table-empty">
                  暂无模型版本数据
                </td>
              </tr>
              <tr v-for="m in filteredVersions" :key="m.versionId" class="table-row-hover" @click="openVersionDrawer(m.versionId)">
                <td>
                  <div class="model-version-cell">
                    <strong>{{ m.name || m.version }}</strong>
                    <span v-if="m.name">{{ m.version }}</span>
                  </div>
                </td>
                <td>
                  <span class="family-badge" :style="{ color: m.familyColor }">
                    {{ m.family }}
                  </span>
                </td>
                <td>{{ m.accuracy != null ? (Number(m.accuracy) * 100).toFixed(1) + '%' : '—' }}</td>
                <td>
                  <span v-if="m.f1 != null" class="f1-chip">{{ Number(m.f1).toFixed(3) }}</span>
                  <span v-else>—</span>
                </td>
                <td>{{ m.recall != null ? (Number(m.recall) * 100).toFixed(1) + '%' : '—' }}</td>
                <td>
                  <span class="status-badge" :class="m.statusClass">
                    {{ m.status }}
                  </span>
                </td>
                <td>{{ m.deployedAt ? formatDate(m.deployedAt) : '—' }}</td>
                <td @click.stop>
                  <div class="row-actions">
                    <button class="icon-btn" title="查看模型详情" aria-label="查看模型详情" @click="openVersionDrawer(m.versionId)">
                      <Settings :size="14" />
                    </button>
                    <PermissionButton permission="ai:model:edit" variant="secondary" @click="async ({ allowed, reason }) => {
                      if (!allowed) return emit('notify', reason)
                      await activateVersion(m.versionId)
                    }">
                      激活
                    </PermissionButton>
                    <PermissionButton permission="ai:model:edit" variant="secondary" @click="async ({ allowed, reason }) => {
                      if (!allowed) return emit('notify', reason)
                      await offlineVersion(m.versionId)
                    }">
                      下线
                    </PermissionButton>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="mm-table-foot">
          <span>第 1–{{ filteredVersions.length }} 条，共 {{ filteredVersions.length }} 条</span>
          <span>在线状态来自模型仓库 · 指标取自模型自报</span>
        </div>
      </div>
    </div>

    <!-- Tab2: 训练任务 -->
    <div v-if="activeTab === 'training'" class="tab-content">
      <div class="filter-bar mm-toolbar">
        <span class="mm-toolbar-info">共 {{ trainingJobs.length }} 个训练任务<span>·</span> 本机执行 · 运行中每 4 秒刷新</span>
        <div class="filter-spacer"></div>
        <button class="primary-btn" @click="openCreateDialog">
          <Plus :size="15" />新建训练
        </button>
      </div>
      <div class="panel system-panel">
        <!-- 任务表格 -->
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>任务 ID</th>
                <th>模型族</th>
                <th>数据集</th>
                <th>Epochs</th>
                <th>进度</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <template v-if="jobsLoading">
                <tr><td colspan="7" class="table-empty">加载中…</td></tr>
              </template>
              <template v-else-if="!trainingJobs.length">
                <tr><td colspan="7" class="table-empty">暂无训练任务</td></tr>
              </template>
              <template v-else>
                <template v-for="job in trainingJobs" :key="job.id">
                  <tr class="table-row-hover" @click="toggleJobLog(job.id)">
                    <td><code>{{ job.id }}</code></td>
                    <td>
                      <span class="family-badge" :style="{ color: FAMILY_COLOR[job.family] || 'var(--c-brand)' }">
                        {{ FAMILY_LABEL[job.family] || job.family }}
                      </span>
                    </td>
                    <td :title="job.dataset || ''">{{ job.datasetLabel || DATASET_LABELS[job.dataset] || job.dataset || '—' }}</td>
                    <td>{{ job.epochs ?? '—' }}</td>
                    <td>
                      <div class="progress-cell">
                        <div class="pie-track">
                          <i :style="{
                            width: (job.progress ?? 0) + '%',
                            background: JOB_COLOR[job.status] || 'var(--c-brand)'
                          }"></i>
                        </div>
                        <span class="progress-label">{{ job.progress ?? 0 }}%</span>
                      </div>
                    </td>
                    <td>
                      <span class="status-badge" :class="`status-${job.status || 'pending'}`">
                        {{ JOB_LABEL[job.status] || job.status || '—' }}
                      </span>
                    </td>
                    <td @click.stop>
                      <div class="row-actions">
                        <button
                          v-if="job.status === 'pending' || job.status === 'paused'"
                          class="icon-btn green" title="启动" aria-label="启动"
                          :disabled="job.status === 'running'"
                          @click="startJob(job.id)"
                        >
                          <PlayCircle :size="14" />
                        </button>
                        <button
                          v-if="job.status === 'running'"
                          class="icon-btn yellow" title="停止" aria-label="停止"
                          @click="stopJob(job.id)"
                        >
                          <PauseCircle :size="14" />
                        </button>
                        <button class="icon-btn" title="查看日志" aria-label="查看日志" @click="toggleJobLog(job.id)">
                          <Terminal :size="14" />
                        </button>
                        <button
                          class="icon-btn red" title="删除" aria-label="删除"
                          @click="removeJob(job.id)"
                        >
                          <Trash2 :size="14" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  <!-- 展开的日志面板 -->
                  <tr v-if="expandedJobId === job.id" class="log-expand-row">
                    <td colspan="7">
                      <div class="log-panel">
                        <div class="log-panel-header">
                          <span>训练日志 <small>{{ job.id }}</small></span>
                          <div class="log-panel-actions">
                            <span v-if="jobLogLoading[job.id]" class="log-loading-hint">加载中…</span>
                            <button class="text-btn" @click="fetchJobLog(job.id)">
                              <RefreshCcw :size="12" />刷新
                            </button>
                          </div>
                        </div>
                        <div class="log-scroller-mini">
                          <div v-if="!jobLogs[job.id]?.length" class="log-empty-mini">
                            暂无日志记录
                          </div>
                          <div
                            v-for="(line, lidx) in jobLogs[job.id]" :key="`${line.ts}-${lidx}`"
                            class="log-line"
                            :class="`log-${(line.level || 'info').toLowerCase()}`"
                          >
                            <span class="log-time">[{{ line.ts || '—' }}]</span>
                            <span class="log-level">{{ line.level || 'INFO' }}</span>
                            <span class="log-msg">{{ line.message }}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                </template>
              </template>
            </tbody>
          </table>
        </div>
        <div class="mm-table-foot">
          <span>共 {{ trainingJobs.length }} 个训练任务</span>
          <span>任务历史持久化于本机 data/retrain_jobs.json</span>
        </div>
      </div>
    </div>

    <!-- ===== 模型详情抽屉 ===== -->
    <Teleport to="body">
      <div v-if="versionDrawerOpen" class="drawer-overlay" @click.self="closeDrawer">
        <div class="drawer-panel">
          <div class="drawer-header">
            <div>
              <h3>模型详情</h3>
              <p v-if="versionDrawerData">{{ versionDrawerData.versionId }}</p>
            </div>
            <button class="icon-btn close-btn" title="关闭模型详情抽屉" aria-label="关闭模型详情抽屉" @click="closeDrawer"><X :size="16" /></button>
          </div>

          <div v-if="drawerLoading" class="drawer-body">
            <div class="loading-row">加载中…</div>
          </div>
          <div v-else-if="!versionDrawerData" class="drawer-body">
            <div class="loading-row">暂无数据</div>
          </div>
          <div v-else class="drawer-body">
            <!-- 元数据卡片 -->
            <div class="drawer-section">
              <h4><Database :size="14" />元数据</h4>
              <div class="meta-grid">
                <div class="meta-item"><span>版本号</span><strong>{{ versionDrawerData.versionId }}</strong></div>
                <div class="meta-item"><span>模型族</span><strong>{{ FAMILY_LABEL[versionDrawerData.family] || versionDrawerData.family }}</strong></div>
                <div class="meta-item"><span>模型路径</span><strong class="path-text">{{ versionDrawerData.path || '—' }}</strong></div>
                <div class="meta-item"><span>训练完成</span><strong>{{ formatDate(versionDrawerData.finishedAt) }}</strong></div>
                <div class="meta-item"><span>训练集大小</span><strong>{{ versionDrawerData.trainSize != null ? versionDrawerData.trainSize.toLocaleString() : '—' }}</strong></div>
                <div class="meta-item"><span>验证集大小</span><strong>{{ versionDrawerData.valSize != null ? versionDrawerData.valSize.toLocaleString() : '—' }}</strong></div>
              </div>
            </div>

            <!-- 评估指标卡 -->
            <div class="drawer-section">
              <h4><LineChart :size="14" />评估指标</h4>
              <div class="eval-grid">
                <div class="eval-card">
                  <small>Precision</small>
                  <strong>{{ fmtNum(versionDrawerData.precision) }}</strong>
                </div>
                <div class="eval-card">
                  <small>Recall</small>
                  <strong>{{ fmtNum(versionDrawerData.recall) }}</strong>
                </div>
                <div class="eval-card">
                  <small>F1 Score</small>
                  <strong>{{ fmtNum(versionDrawerData.f1Score) }}</strong>
                </div>
                <div class="eval-card">
                  <small>AUC</small>
                  <strong>{{ fmtNum(versionDrawerData.auc) }}</strong>
                </div>
              </div>
            </div>

            <!-- 特征重要性 -->
            <div class="drawer-section">
              <h4><Cpu :size="14" />特征重要性 (Top 8)</h4>
              <div class="feature-bars">
                <div v-for="bar in buildFeatureBars(versionDrawerData.features)" :key="bar.name" class="feature-row">
                  <span class="feature-name">{{ bar.name }}</span>
                  <div class="feature-track">
                    <i :style="{ width: bar.pct + '%', background: FAMILY_COLOR[versionDrawerData.family] || 'var(--c-brand)' }"></i>
                  </div>
                  <span class="feature-val">{{ Number(bar.value).toFixed(4) }}</span>
                </div>
                <div v-if="!buildFeatureBars(versionDrawerData.features).length" class="chart-empty-mini">
                  暂无特征数据
                </div>
              </div>
            </div>

            <!-- 训练 / 验证 / 测试曲线 -->
            <div class="drawer-section">
              <h4><LineChart :size="14" />训练曲线</h4>
              <div class="curves-grid">
                <div class="curve-card">
                  <span>训练集损失</span>
                  <svg viewBox="0 0 280 60" class="mini-svg" v-if="trainLossCoords">
                    <polyline
                      :points="trainLossCoords.points.map(p => `${p.x},${p.y}`).join(' ')"
                      fill="none" stroke="#6f9e7f" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"
                    />
                    <circle :cx="trainLossCoords.lastPoint.x" :cy="trainLossCoords.lastPoint.y" r="3" fill="#6f9e7f"/>
                  </svg>
                </div>
                <div class="curve-card">
                  <span>验证集损失</span>
                  <svg viewBox="0 0 280 60" class="mini-svg" v-if="valLossCoords">
                    <polyline
                      :points="valLossCoords.points.map(p => `${p.x},${p.y}`).join(' ')"
                      fill="none" stroke="#87b096" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"
                    />
                    <circle :cx="valLossCoords.lastPoint.x" :cy="valLossCoords.lastPoint.y" r="3" fill="#87b096"/>
                  </svg>
                </div>
                <div class="curve-card">
                  <span>测试集指标</span>
                  <svg viewBox="0 0 280 60" class="mini-svg" v-if="testMetricCoords">
                    <polyline
                      :points="testMetricCoords.points.map(p => `${p.x},${p.y}`).join(' ')"
                      fill="none" stroke="#d9c040" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"
                    />
                    <circle :cx="testMetricCoords.lastPoint.x" :cy="testMetricCoords.lastPoint.y" r="3" fill="#d9c040"/>
                  </svg>
                </div>
              </div>
            </div>

            <!-- 激活按钮 -->
            <div class="drawer-footer">
              <PermissionButton
                permission="ai:model:edit"
                variant="primary"
                @click="async ({ allowed, reason }) => {
                  if (!allowed) return emit('notify', reason)
                  await activateVersion(versionDrawerData.versionId)
                  closeDrawer()
                }"
              >
                <Save :size="14" />切换为当前激活模型
              </PermissionButton>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- ===== Tab3: 漂移监控 ===== -->
    <div v-if="activeTab === 'drift'" class="tab-content">
      <div class="drift-layout">
        <!-- 左侧：模型选择列表 -->
        <div class="drift-model-list">
          <div class="panel-header compact">
            <h2>监控模型</h2>
          </div>
          <div class="model-items">
            <button
              v-for="model in driftModels"
              :key="model.id"
              class="model-item"
              :class="{ active: selectedDriftModel?.id === model.id }"
              @click="selectDriftModel(model)"
            >
              <div class="model-item-info">
                <strong>{{ model.name }}</strong>
                <small>{{ model.version }} · {{ model.family }}</small>
              </div>
            </button>
          </div>
        </div>

        <!-- 右侧：漂移详情 -->
        <div class="drift-detail">
          <template v-if="selectedDriftModel && driftResult">
            <!-- 状态卡片 -->
            <div class="drift-status-card" :class="`level-${driftStatus.toLowerCase().replace(/_/g, '-')}`">
              <div class="drift-status-header">
                <AlertTriangle :size="20" />
                <span>模型漂移监控</span>
              </div>
              <div class="drift-model-info">
                <strong>{{ selectedDriftModel.name }}</strong>
                <span>{{ selectedDriftModel.version }}</span>
              </div>
              <div class="drift-status-badge" :class="`status-${driftStatus.toLowerCase().replace(/_/g, '-')}`">
                {{ getDriftLevelInfo(driftStatus)?.label || driftStatus }}
              </div>
              <p v-if="driftNotComparable" class="drift-status-note">
                未做漂移判定，不代表模型正常
              </p>
            </div>

            <!-- 特征漂移列表 -->
            <div class="panel system-panel">
              <div class="panel-header compact">
                <div>
                  <h2>特征漂移详情</h2>
                </div>
                <button class="text-btn" :disabled="driftLoading" @click="loadDriftMonitor">
                  <RefreshCw :size="14" />刷新
                </button>
              </div>
              <div class="drift-features">
                <div
                  v-for="(feat, name) in driftResult.features"
                  :key="name"
                  class="drift-feature-item"
                  :class="`level-${feat.level?.toLowerCase() || 'normal'}`"
                >
                  <span class="feat-name">{{ name }}</span>
                  <div class="feat-psi-wrap">
                    <div class="feat-psi-bar" :style="{ width: Math.min(feat.psi * 100 / 0.3, 100) + '%' }"></div>
                  </div>
                  <span class="feat-psi-val">PSI={{ feat.psi?.toFixed(3) || '—' }}</span>
                  <span class="feat-level" :class="`level-${feat.level?.toLowerCase() || 'normal'}`">
                    {{ getDriftLevelInfo(feat.level)?.label || feat.level || '未知' }}
                  </span>
                </div>
              </div>
            </div>

            <!-- 漂移趋势图 -->
            <div class="panel system-panel">
              <div class="panel-header compact">
                <div>
                  <h2>漂移趋势（近30天）</h2>
                </div>
              </div>
              <div class="drift-trend-chart">
                <svg viewBox="0 0 280 50" class="mini-svg" v-if="driftCoords">
                  <polyline
                    :points="driftCoords.points.map(p => `${p.x},${p.y}`).join(' ')"
                    fill="none" :stroke="driftLineColor" stroke-width="2" stroke-linejoin="round"
                  />
                  <circle :cx="driftCoords.lastPoint.x" :cy="driftCoords.lastPoint.y" r="3" :fill="driftLineColor"/>
                </svg>
                <p v-else class="drift-trend-empty">暂无趋势数据</p>
              </div>
            </div>

            <!-- 建议动作 -->
            <div class="drift-recommendation">
              <div class="recommendation-header">
                <AlertTriangle :size="16" />
                <h3>建议动作</h3>
              </div>
              <p>{{ driftResult.recommendation || '暂无建议' }}</p>
              <div class="recommendation-actions">
                <button class="primary-btn" :disabled="retrainLoading || driftStatus === 'NORMAL' || driftNotComparable" @click="handleRetrain">
                  <Cpu :size="14" />
                  {{ retrainLoading ? '创建中...' : '一键重训' }}
                </button>
                <button class="ghost-btn" :disabled="driftLoading" @click="loadDriftMonitor">
                  <RefreshCw :size="14" />忽略本次
                </button>
              </div>
            </div>

            <!-- 重训记录 -->
            <div v-if="retrainJobs.length > 0" class="panel system-panel">
              <div class="panel-header compact">
                <h2>最近重训记录</h2>
              </div>
              <div class="retrain-list">
                <div v-for="job in retrainJobs.slice(0, 5)" :key="job.id" class="retrain-item">
                  <div class="retrain-info">
                    <strong>{{ job.modelName }}</strong>
                    <small>{{ job.id }}</small>
                  </div>
                  <div class="retrain-progress">
                    <div class="progress-bar">
                      <div class="progress-fill" :style="{ width: job.progress + '%' }"></div>
                    </div>
                    <span>{{ job.progress }}%</span>
                  </div>
                  <span class="retrain-status" :class="`status-${job.status?.toLowerCase()}`">
                    {{ JOB_LABEL[job.status?.toLowerCase()] || job.status }}
                  </span>
                </div>
              </div>
            </div>
          </template>

          <div v-else-if="driftUnavailable" class="drift-empty drift-unavailable" role="status">
            <AlertTriangle :size="32" />
            <p>{{ driftUnavailable }}</p>
            <button class="ghost-btn" :disabled="driftLoading" @click="loadDriftMonitor">
              <RefreshCw :size="14" />重试
            </button>
          </div>
          <div v-else class="drift-empty">
            <TrendingUp :size="32" />
            <p>请从左侧选择一个模型查看漂移监控详情</p>
          </div>
        </div>
      </div>
    </div>

    <!-- ===== 新建训练抽屉（与模型详情保持同一抽屉交互） ===== -->
    <Teleport to="body">
      <div v-if="showCreateDialog" class="drawer-overlay training-drawer-overlay" @click.self="showCreateDialog = false">
        <div class="drawer-panel training-drawer">
          <div class="drawer-header">
            <div>
              <h3>新建训练任务</h3>
              <p>配置模型族、数据集与超参数；训练在本机 Python 子进程执行</p>
            </div>
            <button class="icon-btn close-btn" title="关闭新建训练任务抽屉" aria-label="关闭新建训练任务抽屉" @click="showCreateDialog = false"><X :size="16" /></button>
          </div>
          <div class="drawer-body training-drawer-body">
            <div class="modal-row">
              <label>模型族</label>
              <select v-model="createForm.family" data-testid="job-family-select" @change="onFamilyChange($event)">
                <option v-for="f in JOB_FAMILY_OPTIONS.filter(f => f !== '全部')" :key="f" :value="f">{{ f }}</option>
              </select>
            </div>
            <div class="modal-row">
              <label>数据集</label>
              <select v-model="createForm.dataset">
                <option v-for="d in createDatasetOptions" :key="d.value" :value="d.value">{{ d.label }}</option>
              </select>
            </div>

            <template v-if="createForm.family === 'XGBoost 综合研判'">
              <div class="modal-row three-col">
                <div>
                  <label>Epochs</label>
                  <input v-model.number="createForm.epochs" type="number" min="1" max="500" />
                </div>
                <div>
                  <label>学习率</label>
                  <input v-model.number="createForm.lr" type="number" min="0.00001" max="0.1" step="0.0001" />
                </div>
                <div>
                  <label>Batch Size</label>
                  <input v-model.number="createForm.batchSize" type="number" min="1" max="256" />
                </div>
              </div>
              <p class="job-form-hint">XGBoost 训练脚本使用内置树参数与 0.1 学习率，上列数值仅记录为本次任务配置。</p>
            </template>

            <template v-else-if="createForm.family === 'LSTM 位移预测'">
              <div class="modal-row three-col">
                <div>
                  <label>Epochs</label>
                  <input v-model.number="createForm.epochs" type="number" min="1" max="300" />
                </div>
                <div>
                  <label>学习率</label>
                  <input v-model.number="createForm.lr" type="number" min="0.00001" max="0.1" step="0.0001" />
                </div>
                <div>
                  <label>Batch Size</label>
                  <input v-model.number="createForm.batchSize" type="number" min="1" max="256" />
                </div>
              </div>
              <div class="modal-row three-col">
                <div>
                  <label>隐藏层维度 Hidden</label>
                  <input v-model.number="createForm.hiddenSize" type="number" min="8" max="512" />
                </div>
                <div>
                  <label>输入窗口 Input</label>
                  <input v-model.number="createForm.inputSize" type="number" min="10" max="240" />
                </div>
                <div>
                  <label>预测步长 Horizon</label>
                  <input v-model.number="createForm.horizon" type="number" min="1" max="60" />
                </div>
              </div>
              <p class="job-form-hint">训练使用 device_metric 真实位移速率时序，本机 CPU 约 40 秒完成 40 epoch；新权重写入 models/lstm_displacement.pt，重启 AI 服务后生效。</p>
            </template>

            <template v-else-if="createForm.family === 'YOLO 图像检测'">
              <div class="modal-row three-col">
                <div>
                  <label>Epochs</label>
                  <input v-model.number="createForm.epochs" type="number" min="1" max="200" />
                </div>
                <div>
                  <label>图像尺寸 imgsz</label>
                  <input v-model.number="createForm.imgsz" type="number" min="160" max="1280" step="32" />
                </div>
                <div>
                  <label>Batch Size</label>
                  <input v-model.number="createForm.batchSize" type="number" min="1" max="128" />
                </div>
              </div>
              <div class="modal-row two-col">
                <div>
                  <label>DataLoader workers</label>
                  <input v-model.number="createForm.workers" type="number" min="0" max="16" />
                </div>
                <div>
                  <label>训练设备</label>
                  <select v-model="createForm.device">
                    <option value="cpu">cpu（本机 CPU）</option>
                  </select>
                </div>
              </div>
              <div class="modal-row">
                <label>结果导出</label>
                <div class="job-export-options">
                  <label class="job-check">
                    <input v-model="createForm.noPlots" type="checkbox" />
                    <span>跳过训练图表</span>
                  </label>
                  <label class="job-check">
                    <input v-model="createForm.exportOnnx" type="checkbox" />
                    <span>导出 ONNX 并替换线上模型（自动备份旧模型）</span>
                  </label>
                </div>
              </div>
              <p class="job-form-hint">基于预训练权重 yolov8n.pt 微调 disaster-v2；本机 CPU 约 1 分钟/epoch，建议先用 1 epoch、imgsz 160 验证流程。</p>
            </template>

            <div class="modal-row">
              <label>备注</label>
              <input v-model="createForm.remark" placeholder="可选，描述本次训练的用途" />
            </div>
          </div>
          <div class="drawer-footer training-drawer-footer">
            <button class="secondary-btn" @click="showCreateDialog = false">取消</button>
            <button class="primary-btn" :disabled="createLoading" @click="submitCreateJob">
              <Cpu v-if="!createLoading" :size="13" />
              {{ createLoading ? '创建中...' : '创建任务' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* ---- 页面框架 ---- */
.model-manage-page {
  /* 日志控制台是「固定深色」的终端面板，不随浅色/深色主题反转；
     这里集中声明其专用色，避免在深色底上套用会反转的浅色令牌。 */
  --mm-log-bg: #0e1e22;
  --mm-log-head: #163038;
  --mm-log-text: #97aead;
  --mm-log-strong: #dce8e4;
  --mm-log-dim: #6c8084;
  --mm-log-time: #7a9094;
  --mm-log-msg: #cfd8d8;
  --mm-log-warn: #f0d8b3;
  --mm-log-err: #f1b4ad;
  --mm-log-thumb: rgb(255 255 255 / 12%);

  padding: 0 30px 40px;
  min-height: 100%;
}

/* ---- v7 页面头 / 扁平页签 / 工具栏 ---- */
.mm-page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding: 6px 0 16px;
}

.mm-page-head h1 {
  margin: 0;
  color: var(--c-text);
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.01em;
}

.mm-page-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0 0;
  color: var(--c-text-2);
  font-size: 12.5px;
  line-height: 1.5;
}

.mm-page-meta i {
  font-style: normal;
  color: var(--c-text-3-ink);
  opacity: 0.55;
}

.mm-page-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}

.mm-tabs {
  display: flex;
  align-items: center;
  gap: 24px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--c-separator);
}

.mm-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: -1px;
  padding: 0 0 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--c-text-3-ink);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}

.mm-tabs button:hover {
  color: var(--c-text);
}

.mm-tabs button.active {
  color: var(--c-text);
  font-weight: 600;
  border-bottom-color: var(--c-brand);
}

.mm-tabs button span {
  padding: 1px 6px;
  border-radius: 9px;
  background: var(--c-border-2);
  color: var(--c-text-3-ink);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.mm-tabs button.active span {
  background: var(--c-brand-mist);
  color: var(--c-brand-hover);
}

.filter-bar.mm-toolbar {
  gap: 10px;
  padding: 0;
  margin-bottom: 12px;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.filter-bar.mm-toolbar .mm-filter-select {
  min-width: 148px;
  padding: 7px 28px 7px 11px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12.5px;
  outline: none;
}

.filter-bar.mm-toolbar .mm-filter-select:focus {
  border-color: var(--c-brand);
}

.mm-toolbar-info {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  line-height: 1.4;
}

.mm-toolbar-info span {
  opacity: 0.45;
}

.mm-table-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  border-top: 1px solid var(--c-border-2);
  color: var(--c-text-3-ink);
  font-size: 12px;
}

/* 新建训练抽屉：沿用详情抽屉语法，右侧单工作面，不做居中弹窗 */
.drawer-panel.training-drawer {
  width: min(520px, 100vw);
}

.training-drawer .drawer-header {
  align-items: flex-start;
  padding: 18px 22px 15px;
}

.training-drawer .drawer-header h3 {
  font-size: 16px;
  letter-spacing: 0.02em;
}

.training-drawer .drawer-header p {
  max-width: 360px;
  margin-top: 5px;
  color: var(--c-text-2);
  font-size: 12px;
  line-height: 1.5;
}

.drawer-body.training-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 22px 14px;
}

.drawer-footer.training-drawer-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 22px 16px;
  border-top: 1px solid var(--c-border-2);
}

.training-drawer-overlay.drawer-overlay {
  background: rgb(3 7 8 / 72%);
  backdrop-filter: none;
}

.stat-icon {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: var(--radius-inner);
  flex: 0 0 auto;
}

/* KPI 图标底色（原为模板内联 style，改为语义 class 以支持暗色主题） */
.stat-icon--mint {
  background: var(--c-brand-mist);
  color: var(--c-brand-hover);
}

.stat-icon--violet {
  background: var(--sys-purple-soft);
  color: var(--c-brand);
}

.stat-icon--amber {
  background: var(--c-warning-bg);
  color: var(--c-warning);
}

.stat-icon--lime {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

/* 统计接口不可用时的诚实提示（不把 0 伪装成真实指标） */
.kpi-unavailable-note {
  margin: -4px 0 4px;
  padding: 8px 12px;
  border-radius: var(--r-md);
  border: 1px solid var(--c-border-2);
  background: var(--c-border-2);
  color: var(--c-text-2);
  font-size: 12px;
}

.drift-unavailable {
  border-color: var(--c-warning);
  color: var(--c-warning-ink);
}

.drift-unavailable p {
  max-width: 420px;
  line-height: 1.6;
}

.stat-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.stat-body strong {
  display: block;
  color: var(--c-text);
  font-size: 22px;
  font-weight: 700;
  line-height: 1;
}

.stat-body span {
  display: block;
  color: var(--c-text-3-ink);
  font-size: 10px;
}

.tab-bar {
  display: flex;
  gap: 4px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--c-separator);
}

.tab-bar button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 18px;
  color: var(--c-text-3-ink);
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    color 0.2s,
    border-color 0.2s;
  margin-bottom: -1px;
}

.tab-bar button:hover {
  color: var(--c-brand);
}

.tab-bar button.active {
  color: var(--c-brand);
  border-bottom-color: var(--c-brand);
}

.filter-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 16px;
  margin-bottom: 12px;
  background: var(--c-surface);
  border: 1px solid var(--c-separator);
  border-radius: var(--r-lg);
}

.filter-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.filter-group label {
  color: var(--c-text-3-ink);
  font-size: 10px;
  white-space: nowrap;
}

.filter-group select {
  padding: 6px 10px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-border-2);
  color: var(--c-ink-1);
  font-size: 11px;
  outline: none;
}

.filter-spacer {
  flex: 1;
}

.table-scroll {
  overflow-x: auto;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.data-table th {
  padding: 11px 14px;
  color: var(--c-text-2);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  background: var(--c-border-2);
  border-bottom: 1px solid var(--c-separator);
  white-space: nowrap;
}

.data-table td {
  padding: 13px 14px;
  color: var(--c-ink-1);
  font-size: 13px;
  border-bottom: 1px solid var(--c-border-2);
  vertical-align: middle;
}

.data-table td:first-child {
  color: var(--c-text);
}

.model-version-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.model-version-cell strong {
  color: var(--c-text);
  font-size: 13px;
  font-weight: 600;
}

.model-version-cell span {
  color: var(--c-text-3-ink);
  font-size: 11.5px;
}

.table-row-hover:hover td:first-child {
  box-shadow: inset 2px 0 0 var(--c-brand);
}

.table-row-hover {
  cursor: pointer;
  transition: background 0.15s;
}

.table-row-hover:hover td {
  background: var(--c-border-2);
}

.table-empty {
  text-align: center;
  color: var(--c-text-3-ink);
  padding: 24px 0;
  font-size: 11px;
}

code {
  display: inline-block;
  padding: 2px 7px;
  background: var(--c-border-2);
  border-radius: var(--r-sm);
  font-size: 10px;
  color: var(--c-brand);
}

.family-badge {
  display: inline-block;
  font-weight: 600;
  font-size: 12.5px;
}

.f1-chip {
  display: inline-block;
  padding: 3px 8px;
  background: var(--c-brand-mist);
  border-radius: var(--r-sm);
  color: var(--c-brand-hover);
  font-size: 12px;
  font-weight: 600;
}

.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: var(--r-pill);
  font-size: 12px;
  font-weight: 600;
}

.status-badge::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}

.status-success {
  background: var(--c-success-bg);
  color: var(--c-brand-hover);
}

.status-pending {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.status-failed {
  background: var(--c-danger-bg);
  color: var(--c-danger);
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-text-2);
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s;
}

.icon-btn:hover {
  border-color: var(--c-brand);
  color: var(--c-brand);
}

.icon-btn.green {
  color: var(--c-brand-hover);
  border-color: var(--c-brand-tint);
}

.icon-btn.green:hover {
  background: var(--c-brand-mist);
}

.icon-btn.yellow {
  color: var(--c-warning-ink);
  border-color: var(--c-warning-bg);
}

.icon-btn.yellow:hover {
  background: var(--c-warning-bg);
}

.icon-btn.red {
  color: var(--c-danger);
  border-color: var(--c-danger-bg);
}

.icon-btn.red:hover {
  background: var(--c-danger-bg);
}

.icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.progress-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.progress-cell .pie-track {
  flex: 1;
  min-width: 60px;
}

.progress-label {
  font-size: 10px;
  color: var(--c-text-3-ink);
  min-width: 30px;
  text-align: right;
}

.log-expand-row > td {
  padding: 0;
  background: var(--mm-log-bg);
}

.log-panel {
  margin: 8px 16px 12px;
  border-radius: var(--r-md);
  overflow: hidden;
}

.log-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  background: var(--mm-log-head);
  border-radius: var(--r-md) 10px 0 0;
  font-size: 11px;
  color: var(--mm-log-text);
}

.log-panel-header strong {
  color: var(--mm-log-strong);
}

.log-panel-header small {
  margin-left: 6px;
  color: var(--mm-log-dim);
}

.log-panel-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.log-loading-hint {
  color: var(--c-brand);
  font-size: 10px;
}

.log-scroller-mini {
  max-height: 220px;
  overflow-y: auto;
  padding: 10px 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  line-height: 1.6;
}

.log-scroller-mini::-webkit-scrollbar {
  width: 5px;
}

.log-scroller-mini::-webkit-scrollbar-thumb {
  background: var(--mm-log-thumb);
  border-radius: 3px;
}

.log-empty-mini {
  color: var(--mm-log-dim);
  text-align: center;
  padding: 16px;
}

.log-line {
  display: grid;
  grid-template-columns: 90px 50px 1fr;
  gap: 8px;
  padding: 1px 0;
  white-space: pre-wrap;
  word-break: break-all;
}

.log-time {
  color: var(--mm-log-time);
}

.log-level {
  font-weight: 700;
}

.log-msg {
  color: var(--mm-log-msg);
}

.log-line.log-info .log-level {
  color: var(--c-brand);
}

.log-line.log-warn .log-level {
  color: var(--c-warning);
}

.log-line.log-warn .log-msg {
  color: var(--mm-log-warn);
}

.log-line.log-err .log-level {
  color: var(--c-danger);
}

.log-line.log-err .log-msg {
  color: var(--mm-log-err);
}

.drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: var(--c-overlay);
  backdrop-filter: blur(2px);
  display: flex;
  justify-content: flex-end;
}

.drawer-panel {
  width: min(480px, 100vw);
  height: 100%;
  background: var(--c-surface);
  display: flex;
  flex-direction: column;
  box-shadow: -8px 0 30px rgb(20 60 56 / 15%);
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px;
  border-bottom: 1px solid var(--c-separator);
}

.drawer-header h3 {
  margin: 0;
  color: var(--c-text);
  font-size: 15px;
}

.drawer-header p {
  margin: 3px 0 0;
  color: var(--c-text-3-ink);
  font-size: 10px;
}

.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 18px 20px;
}

.drawer-body::-webkit-scrollbar {
  width: 5px;
}

.drawer-body::-webkit-scrollbar-thumb {
  background: var(--c-separator);
  border-radius: 3px;
}

.loading-row {
  color: var(--c-text-3-ink);
  font-size: 11px;
  text-align: center;
  padding: 24px;
}

.drawer-section {
  margin-bottom: 22px;
}

.drawer-section h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
}

.meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.meta-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  background: var(--c-border-2);
  border: 1px solid var(--c-border-2);
  border-radius: var(--r-md);
}

.meta-item span {
  color: var(--c-text-3-ink);
  font-size: 9px;
}

.meta-item strong {
  color: var(--c-ink-1);
  font-size: 11px;
  font-weight: 600;
}

.path-text {
  font-size: 10px !important;
  word-break: break-all;
}

.eval-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}

.eval-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px 8px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-md);
  background: linear-gradient(180deg, var(--c-surface), var(--c-border-2));
  text-align: center;
}

.eval-card small {
  color: var(--c-text-3-ink);
  font-size: 9px;
}

.eval-card strong {
  color: var(--c-text);
  font-size: 18px;
  font-weight: 700;
}

.feature-bars {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.feature-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.feature-name {
  flex: 0 0 90px;
  color: var(--c-ink-2);
  font-size: 10px;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.feature-track {
  flex: 1;
  height: 8px;
  background: var(--c-brand-mist);
  border-radius: var(--r-pill);
  overflow: hidden;
}

.feature-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  transition: width 0.4s ease;
}

.feature-val {
  flex: 0 0 50px;
  color: var(--c-text-3-ink);
  font-size: 9px;
  text-align: right;
}

.chart-empty-mini {
  color: var(--c-text-3-ink);
  font-size: 10px;
  text-align: center;
  padding: 12px;
}

.curves-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 10px;
}

.curve-card {
  padding: 12px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-md);
  background: linear-gradient(180deg, var(--c-surface), var(--c-border-2));
}

.curve-card span {
  display: block;
  margin-bottom: 6px;
  color: var(--c-text-3-ink);
  font-size: 9px;
}

.drawer-footer {
  padding: 16px 0 8px;
  border-top: 1px solid var(--c-border-2);
  display: flex;
  justify-content: flex-end;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  background: rgb(3 7 8 / 74%);
}

.modal {
  width: min(560px, 92vw);
  max-height: calc(100vh - 36px);
  display: flex;
  flex-direction: column;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-lg);
  background: var(--c-surface);
  box-shadow: 0 24px 60px rgb(0 0 0 / 45%);
}

.modal-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 15px 22px 12px;
  border-bottom: 1px solid var(--c-border-2);
}

.modal-head strong {
  color: var(--c-text);
  font-size: 16px;
  letter-spacing: 0.02em;
}

.modal-head p {
  margin: 4px 0 0;
  color: var(--c-text-2);
  font-size: 12px;
}

.modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 13px 22px 6px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.modal-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.modal-row label {
  color: var(--c-text-2);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.modal-row input,
.modal-row select {
  width: 100%;
  padding: 8px 11px;
  color: var(--c-text);
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  outline: none;
  background: var(--c-border-2);
  font-size: 13px;
  transition: border-color 0.2s;
}

.modal-row input:focus,
.modal-row select:focus {
  border-color: var(--c-brand);
}

.modal-row.three-col {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.modal-row.two-col {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}

.job-export-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 18px;
  padding: 8px 12px;
  border: 1px solid var(--c-border-2);
  border-radius: 6px;
  background: rgb(255 255 255 / 1.5%);
}

.modal-row .job-check {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  color: var(--c-text-2);
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.5;
  letter-spacing: 0;
  cursor: pointer;
}

.modal-row .job-check input[type='checkbox'] {
  appearance: none;
  flex: 0 0 15px;
  width: 15px;
  height: 15px;
  margin: 2px 0 0;
  padding: 0;
  border: 1px solid #3b4848;
  border-radius: 3px;
  background: #12191a;
  position: relative;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.modal-row .job-check input[type='checkbox']:hover {
  border-color: var(--c-brand);
}

.modal-row .job-check input[type='checkbox']:checked {
  background: var(--c-brand);
  border-color: var(--c-brand);
}

.modal-row .job-check input[type='checkbox']:checked::after {
  content: '';
  position: absolute;
  left: 4px;
  top: 1px;
  width: 5px;
  height: 9px;
  border: solid #06110f;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.job-form-hint {
  margin: 0;
  padding-left: 10px;
  border-left: 2px solid var(--c-border-2);
  font-size: 12px;
  line-height: 1.55;
  color: var(--c-text-3-ink);
}

.modal-foot {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 10px 22px 12px;
  border-top: 1px solid var(--c-border-2);
}

@media (width <= 900px) {
  .eval-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (width <= 640px) {
  .model-manage-page {
    padding: 0 14px 30px;
  }

  .stats-grid {
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
  }

  .filter-bar {
    flex-wrap: wrap;
  }

  .data-table {
    font-size: 10px;
  }

  .meta-grid {
    grid-template-columns: 1fr;
  }

  .modal-row.three-col {
    grid-template-columns: 1fr;
  }

  .eval-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* ===== 漂移监控样式 ===== */
.drift-layout {
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 16px;
  min-height: 400px;
}

.drift-model-list {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  overflow: hidden;
}

.drift-model-list .panel-header {
  padding: 14px 16px;
  border-bottom: 1px solid var(--c-brand-mist);
  background: var(--c-surface-2);
}

.model-items {
  padding: 8px;
}

.model-item {
  display: block;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: all 0.15s;
  margin-bottom: 4px;
}

.model-item:hover {
  background: var(--c-surface-2);
}

.model-item.active {
  background: var(--c-brand-mist);
  border-color: var(--c-separator);
}

.model-item-info strong {
  display: block;
  color: var(--c-text);
  font-size: 13px;
  margin-bottom: 2px;
}

.model-item-info small {
  color: var(--c-text-3-ink);
  font-size: 11px;
}

.drift-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.drift-status-card {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.drift-status-card.level-normal {
  border-left: 4px solid var(--c-success);
  background: linear-gradient(135deg, var(--c-brand-mist) 0%, var(--c-surface) 80%);
}

.drift-status-card.level-slight {
  border-left: 4px solid var(--c-warning-strong);
  background: linear-gradient(135deg, var(--c-warning-bg) 0%, var(--c-surface) 80%);
}

.drift-status-card.level-significant {
  border-left: 4px solid var(--c-danger);
  background: linear-gradient(135deg, var(--c-danger-bg) 0%, var(--c-surface) 80%);
}

/* 无基线 / 样本不足 / 未知：不是"正常"，用中性灰，避免假绿 */
.drift-status-card.level-no-baseline,
.drift-status-card.level-insufficient,
.drift-status-card.level-unknown {
  border-left: 4px solid var(--c-text-3);
  background: linear-gradient(135deg, var(--c-surface) 0%, var(--c-surface) 80%);
}

.drift-status-note {
  margin: 0;
  font-size: 12px;
  color: var(--c-text-3-ink);
  line-height: 1.6;
}

.drift-status-header {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--c-brand-deep);
  font-size: 12px;
  font-weight: 600;
}

.drift-model-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.drift-model-info strong {
  font-size: 16px;
  color: var(--c-text);
}

.drift-model-info span {
  font-size: 12px;
  color: var(--c-text-3-ink);
  background: var(--c-brand-mist);
  padding: 3px 10px;
  border-radius: var(--r-lg);
}

.drift-status-badge {
  display: inline-block;
  padding: 6px 14px;
  border-radius: var(--r-sm);
  font-size: 13px;
  font-weight: 600;
  width: fit-content;
}

.drift-status-badge.status-normal {
  background: var(--c-success-bg);
  color: var(--c-success-strong);
}

.drift-status-badge.status-slight {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.drift-status-badge.status-significant {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.drift-status-badge.status-no-baseline,
.drift-status-badge.status-insufficient,
.drift-status-badge.status-unknown {
  background: var(--c-surface);
  color: var(--c-text-3-ink);
  border: 1px solid var(--c-border);
}

.drift-trend-empty {
  margin: 0;
  padding: 12px 0;
  font-size: 12px;
  color: var(--c-text-3-ink);
  text-align: center;
}

.drift-features {
  padding: 12px 16px;
}

.drift-feature-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--c-brand-mist);
}

.drift-feature-item:last-child {
  border-bottom: none;
}

.feat-name {
  flex: 0 0 120px;
  font-size: 12px;
  color: var(--c-ink-1);
  font-weight: 500;
}

.feat-psi-wrap {
  flex: 1;
  height: 8px;
  background: var(--c-brand-mist);
  border-radius: var(--r-xs);
  overflow: hidden;
}

.feat-psi-bar {
  height: 100%;
  border-radius: var(--r-xs);
  transition: width 0.3s;
}

.drift-feature-item.level-normal .feat-psi-bar {
  background: var(--c-success);
}

.drift-feature-item.level-slight .feat-psi-bar {
  background: var(--c-warning-strong);
}

.drift-feature-item.level-significant .feat-psi-bar {
  background: var(--c-danger);
}

.feat-psi-val {
  flex: 0 0 80px;
  font-size: 11px;
  color: var(--c-text-3-ink);
  font-family: monospace;
}

.feat-level {
  flex: 0 0 70px;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--r-xs);
  text-align: center;
}

.feat-level.level-normal {
  background: var(--c-brand-mist);
  color: var(--c-success-strong);
}

.feat-level.level-slight {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.feat-level.level-significant {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.drift-trend-chart {
  padding: 12px 16px;
}

.mini-svg {
  width: 100%;
  height: 50px;
}

.drift-recommendation {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  padding: 18px 20px;
}

.recommendation-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  color: var(--c-warning-ink);
}

.recommendation-header h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.drift-recommendation p {
  margin: 0 0 14px;
  color: var(--c-ink-1);
  font-size: 13px;
  line-height: 1.6;
}

.recommendation-actions {
  display: flex;
  gap: 10px;
}

.retrain-list {
  padding: 8px 12px;
}

.retrain-item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 0;
  border-bottom: 1px solid var(--c-brand-mist);
}

.retrain-item:last-child {
  border-bottom: none;
}

.retrain-info {
  flex: 0 0 150px;
}

.retrain-info strong {
  display: block;
  font-size: 12px;
  color: var(--c-text);
}

.retrain-info small {
  font-size: 10px;
  color: var(--c-text-3-ink);
}

.retrain-progress {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 10px;
}

.progress-bar {
  flex: 1;
  height: 6px;
  background: var(--c-brand-mist);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--c-brand);
  border-radius: 3px;
  transition: width 0.3s;
}

.retrain-progress span {
  font-size: 11px;
  color: var(--c-text-3-ink);
  min-width: 35px;
}

.retrain-status {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--r-xs);
}

.retrain-status.status-running {
  background: var(--c-brand-mist);
  color: var(--c-brand);
}

.retrain-status.status-completed {
  background: var(--c-brand-mist);
  color: var(--c-success-strong);
}

.drift-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 20px;
  color: var(--c-text-3-ink);
  text-align: center;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
}

.drift-empty p {
  margin: 12px 0 0;
  font-size: 13px;
}

.text-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border: none;
  background: transparent;
  color: var(--c-brand);
  font-size: 12px;
  cursor: pointer;
}

.text-btn:hover {
  background: var(--c-brand-mist);
  border-radius: var(--r-xs);
}

.text-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.primary-btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 8px 14px;
  border: 0;
  background: var(--c-brand);
  color: var(--c-on-brand);
  border-radius: var(--r-sm);
  font-size: 13px;
  cursor: pointer;
}

.primary-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ghost-btn {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 6px 10px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  color: var(--c-text);
  font-size: 12px;
  cursor: pointer;
}

.ghost-btn:hover {
  background: var(--c-bg);
}

@media (width <= 900px) {
  .drift-layout {
    grid-template-columns: 1fr;
  }
}
</style>
