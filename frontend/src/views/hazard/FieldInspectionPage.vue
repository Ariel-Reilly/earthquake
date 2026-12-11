<script setup>
/**
 * 现场巡检页（/dashboard/field-inspection）。
 *
 * v1.9.0 P1：现场巡检与移动端联调。
 *
 * 数据流：
 *   - 待巡检任务列表   GET /api/tasks?status=PENDING
 *   - 单任务巡检记录   GET /api/inspection/task/{taskCode}
 *   - GPS 围栏校验     POST /api/inspection/gps-check
 *   - 提交巡检记录     POST /api/inspection/submit
 *   - 轨迹回放         GET /api/device-map/trajectory/{deviceCode}
 *   - 示例 payload     GET /api/inspection/example
 */
import { computed, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  Gauge,
  HardHat,
  Info,
  Loader2,
  MapPin,
  Navigation,
  PencilLine,
  Play,
  Plus,
  RefreshCw,
  Ruler,
  Send,
  Smartphone,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { safeMin, safeMax } from '../../utils/safeMinMax'
import InspectionSkeleton from '../../components/common/InspectionSkeleton.vue'
import { waitForSkeleton } from '../../utils/uiTiming'
import { formatDateTimeText, formatClockText } from '../../utils/dateText'

// Tab
const activeTab = ref('tasks') // tasks | fence | record | example

// Tasks
const loading = ref(true)
const errorMsg = ref('')
const tasks = ref([])
const selectedTaskCode = ref('')
const selectedTask = computed(() =>
  tasks.value.find((t) => (t.taskCode ?? t.code) === selectedTaskCode.value) ?? null,
)

async function loadTasks() {
  const skeletonStart = performance.now()
  loading.value = true
  try {
    // 后端分页参数是 page/size（不认 pageSize），巡检任务取 100 条
    const resp = await dashboardApi.getTasks({ page: 1, size: 100 })
    tasks.value = resp.list ?? []
    if (tasks.value.length > 0 && !selectedTaskCode.value) {
      selectedTaskCode.value = tasks.value[0].taskCode ?? tasks.value[0].code
    }
  } catch (e) {
    errorMsg.value = '任务加载失败：' + (e?.message || '后端不可达')
    tasks.value = []
  } finally {
    await waitForSkeleton(skeletonStart)
    loading.value = false
  }
  // 指标带全量口径：任务超过 100 条时，上面那个分页数组数出来的「待执行」会少算
  try {
    taskStats.value = await dashboardApi.getTaskStats()
  } catch (e) {
    taskStats.value = { total: null, pending: null, inProgress: null, done: null }
    console.error('[FieldInspection] 加载任务统计失败：', e)
  }
}

// GPS Fence Demo
const fenceResult = ref(null)
const fenceLoading = ref(false)
const fenceForm = ref({
  taskCode: '',
  hazardCode: '',
  lon: '',
  lat: '',
  allowedRadius: 100,
  inspector: '',
})
const fenceDemoHazardCenter = ref({ lon: 118.5421, lat: 30.1284 })

/**
 * 巡检上报唯一 ID：时间戳 + 设备/任务编码（不再调用原生随机数 API）。
 * 同一毫秒内连续生成用自增序号兜底，避免 ID 碰撞。
 */
let inspectionSeq = 0
function buildInspectionId(task) {
  const deviceCode =
    task?.deviceCode ?? task?.taskCode ?? task?.code ?? selectedTaskCode.value ?? 'DEV'
  inspectionSeq += 1
  return `INSP-${Date.now()}-${deviceCode}-${inspectionSeq}`
}

/** 由上报 ID 派生稳定的签到偏移：同一 ID 永远得到同一坐标，可复现、不造随机数。 */
function offsetFromInspectionId(id) {
  let h = 0
  for (let i = 0; i < id.length; i += 1) {
    h = ((h << 5) - h + id.charCodeAt(i)) | 0
  }
  return ((h >>> 0) / 0x100000000 - 0.5) * 0.005
}

function fillFenceFromTask() {
  if (!selectedTaskCode.value) return
  const t = tasks.value.find((tk) => (tk.taskCode ?? tk.code) === selectedTaskCode.value)
  if (!t) return
  fenceForm.value.taskCode = t.taskCode ?? t.code ?? ''
  fenceForm.value.hazardCode = t.hazardCode ?? t.relatedHazardCode ?? 'HZ-LA-001'
  fenceForm.value.allowedRadius = t.radiusMeters ?? 100
  // 默认在灾害点中心做一次偏移模拟"签到位置"，偏移由本次上报 ID 确定性派生
  const offset = offsetFromInspectionId(buildInspectionId(t))
  fenceForm.value.lon = (fenceDemoHazardCenter.value.lon + offset).toFixed(6)
  fenceForm.value.lat = (fenceDemoHazardCenter.value.lat + offset * 0.8).toFixed(6)
}

async function runGpsCheck() {
  if (!fenceForm.value.taskCode || !fenceForm.value.hazardCode) {
    errorMsg.value = '请先填写任务号和灾害点编号'
    return
  }
  fenceLoading.value = true
  errorMsg.value = ''
  try {
    fenceResult.value = await dashboardApi.gpsCheck({
      taskCode: fenceForm.value.taskCode,
      hazardCode: fenceForm.value.hazardCode,
      lon: parseFloat(fenceForm.value.lon),
      lat: parseFloat(fenceForm.value.lat),
      allowedRadius: parseFloat(fenceForm.value.allowedRadius),
      inspector: fenceForm.value.inspector || currentUser.value,
    })
  } catch (e) {
    errorMsg.value = 'GPS 围栏校验失败：' + (e?.message ?? '')
    fenceResult.value = null
  } finally {
    fenceLoading.value = false
  }
}

// Submit Inspection
const records = ref([])
const recordsLoading = ref(false)
const submitResult = ref(null)
// 最近一次上报的客户端流水号（时间戳 + 任务编码），仅用于前端留痕与签到坐标派生。
// 它不随请求体发给后端，因此不参与服务端幂等/去重；后端记录编号以返回的 recordCode 为准。
const lastReportId = ref('')
const submitForm = ref({
  taskCode: '',
  hazardCode: '',
  reportId: '',
  lon: '',
  lat: '',
  allowedRadius: 200,
  inspector: '',
  abnormalFlag: false,
  note: '',
  photoIds: '',
  displacement_mm: '',
  crack_width_mm: '',
  rainfall_mm: '',
})

async function loadRecords(taskCode) {
  if (!taskCode) {
    records.value = []
    return
  }
  recordsLoading.value = true
  try {
    const data = await dashboardApi.getInspectionByTask(taskCode)
    records.value = Array.isArray(data) ? data : []
  } catch (e) {
    records.value = []
  } finally {
    recordsLoading.value = false
  }
}

function fillSubmitFromTask() {
  if (!selectedTaskCode.value) return
  const t = tasks.value.find((tk) => (tk.taskCode ?? tk.code) === selectedTaskCode.value)
  if (!t) return
  submitForm.value.taskCode = t.taskCode ?? t.code ?? ''
  submitForm.value.hazardCode = t.hazardCode ?? t.relatedHazardCode ?? 'HZ-LA-001'
  submitForm.value.allowedRadius = t.radiusMeters ?? 200
  // 本次预填对应的唯一上报 ID，签到坐标由它确定性派生，避免随机数造成不可复现
  const inspectionId = buildInspectionId(t)
  submitForm.value.reportId = inspectionId
  const offset = offsetFromInspectionId(inspectionId)
  submitForm.value.lon = (fenceDemoHazardCenter.value.lon + offset).toFixed(6)
  submitForm.value.lat = (fenceDemoHazardCenter.value.lat + offset * 0.8).toFixed(6)
  submitForm.value.inspector = currentUser.value
}

async function submitInspection() {
  if (!submitForm.value.taskCode || !submitForm.value.hazardCode) {
    errorMsg.value = '请先选择关联的任务和灾害点'
    return
  }
  const formData = {}
  if (submitForm.value.displacement_mm !== '')
    formData.displacement_mm = parseFloat(submitForm.value.displacement_mm)
  if (submitForm.value.crack_width_mm !== '')
    formData.crack_width_mm = parseFloat(submitForm.value.crack_width_mm)
  if (submitForm.value.rainfall_mm !== '')
    formData.rainfall_mm = parseFloat(submitForm.value.rainfall_mm)

  // 每份填报绑定一个客户端流水号（时间戳 + 任务编码 + 自增序号），替代原先的随机数。
  // 同一份填报（含提交失败后的重试）沿用同一 ID，成功后清空以便下一笔重新生成；
  // 该 ID 只用于前端留痕，不改变后端 /api/inspection/submit 的请求契约。
  if (!submitForm.value.reportId) {
    submitForm.value.reportId = buildInspectionId({ code: submitForm.value.taskCode })
  }
  lastReportId.value = submitForm.value.reportId

  submitResult.value = null
  try {
    submitResult.value = await dashboardApi.submitInspection({
      taskCode: submitForm.value.taskCode,
      hazardCode: submitForm.value.hazardCode,
      lon: parseFloat(submitForm.value.lon),
      lat: parseFloat(submitForm.value.lat),
      allowedRadius: parseFloat(submitForm.value.allowedRadius),
      inspector: submitForm.value.inspector || currentUser.value,
      abnormalFlag: submitForm.value.abnormalFlag,
      note: submitForm.value.note,
      photoIds: submitForm.value.photoIds
        ? submitForm.value.photoIds.split(',').map((s) => s.trim()).filter(Boolean)
        : [],
      formData,
    })
    // 提交后刷新记录列表；清空流水号，保证下一笔上报重新生成唯一 ID
    await loadRecords(submitForm.value.taskCode)
    submitForm.value.reportId = ''
  } catch (e) {
    errorMsg.value = '巡检记录提交失败：' + (e?.message ?? '')
  }
}

// Example Payload
const examplePayload = ref(null)
async function loadExample() {
  try {
    examplePayload.value = await dashboardApi.getInspectionExample()
  } catch (e) {
    examplePayload.value = null
  }
}

// Trajectory Replay
const trajectoryLoading = ref(false)
const trajectoryData = ref(null)
async function loadTrajectory(deviceCode) {
  if (!deviceCode) return
  trajectoryLoading.value = true
  try {
    const data = await dashboardApi.getDeviceTrack(deviceCode, {
      from: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
      to: new Date().toISOString(),
    })
    trajectoryData.value = data
  } catch (e) {
    trajectoryData.value = []
  } finally {
    trajectoryLoading.value = false
  }
}

const currentUser = ref('admin')

// Stats
/**
 * 指标带计数：任务数走 /api/tasks/stats（全量），不再数分页数组。
 * 全为 null 表示接口没拿到 —— 模板显示「—」，不拿当前 100 条冒充全量。
 */
const taskStats = ref({ total: null, pending: null, inProgress: null, done: null })
const stats = computed(() => ({
  ...taskStats.value,
  // 异常签到是「当前选中任务的巡检记录」维度，不是全库概念，保留在本地计算
  abnormal: records.value.filter((r) => r.abnormalFlag).length,
}))

const TRAJECTORY_SVG = computed(() => {
  if (!trajectoryData.value?.length) return null
  const pts = trajectoryData.value
  // ⚠️ 不写 Math.min(...lons)：24h × 30s 采样 = 8640 点时抛 RangeError（调用栈溢出）。
  // 用 safeMin/safeMax，O(1) 栈深度。
  const lons = pts.map((p) => p.lon)
  const lats = pts.map((p) => p.lat)
  const minLon = safeMin(lons)
  const maxLon = safeMax(lons)
  const minLat = safeMin(lats)
  const maxLat = safeMax(lats)
  // 全部点经纬度相同时退化为一个极小范围，避免后面 toX/toY 除零
  const rangeLon = maxLon - minLon || 0.001
  const rangeLat = maxLat - minLat || 0.001
  const pad = 0.15
  const paddedLon = rangeLon * pad
  const paddedLat = rangeLat * pad
  const W = 600
  const H = 240
  const PAD = { top: 14, right: 14, bottom: 22, left: 36 }
  const cw = W - PAD.left - PAD.right
  const ch = H - PAD.top - PAD.bottom
  const toX = (lon) => PAD.left + ((lon - minLon + paddedLon) / (rangeLon + 2 * paddedLon)) * cw
  const toY = (lat) => PAD.top + ch - ((lat - minLat + paddedLat) / (rangeLat + 2 * paddedLat)) * ch

  const path = `M ${pts.map((p) => `${toX(p.lon)},${toY(p.lat)}`).join(' L ')}`
  const start = { x: toX(pts[0].lon), y: toY(pts[0].lat) }
  const end = { x: toX(pts[pts.length - 1].lon), y: toY(pts[pts.length - 1].lat) }
  return { W, H, PAD, path, start, end, points: pts.map((p) => ({ ...p, x: toX(p.lon), y: toY(p.lat) })) }
})

watch(selectedTaskCode, (code) => {
  if (code && activeTab.value === 'record') loadRecords(code)
})

onMounted(() => {
  // 任务列表是首屏主数据；示例 payload 只影响「示例」面板，两者互不依赖 → 同时发出，
  // 入口不再串行等待（骨架最短展示时序仍由 loadTasks 内部的 waitForSkeleton 保证）。
  // 两个函数内部都有 try/catch，不会产生未处理的 rejection。
  loadTasks()
  loadExample()
})
</script>

<template>
  <div class="fip-root">
    <!-- Header -->
    <header class="fip-header">
      <button class="fip-refresh-btn" @click="loadTasks">
        <RefreshCw :size="14" :class="{ spin: loading }" />
        刷新任务
      </button>
    </header>

    <!-- Error -->
    <div v-if="errorMsg" class="fip-error">
      <AlertTriangle :size="14" />
      {{ errorMsg }}
    </div>

    <!-- 计数指标：构图层 v1 · 一条横向 strip（非卡承载体），5 段等分 -->
    <div class="stat-strip" data-tier="m2" aria-label="巡检统计">
      <div class="stat-item">
        <ClipboardCheck :size="20" class="stat-icon" />
        <span class="stat-label">总任务数</span>
        <strong class="stat-value">{{ stats.total ?? '—' }}</strong>
      </div>
      <div class="stat-item">
        <Clock :size="20" class="stat-icon" />
        <span class="stat-label">待执行</span>
        <strong class="stat-value">{{ stats.pending ?? '—' }}</strong>
      </div>
      <div class="stat-item">
        <Play :size="20" class="stat-icon" />
        <span class="stat-label">进行中</span>
        <strong class="stat-value">{{ stats.inProgress ?? '—' }}</strong>
      </div>
      <div class="stat-item">
        <CheckCircle2 :size="20" class="stat-icon" />
        <span class="stat-label">已完成</span>
        <strong class="stat-value">{{ stats.done ?? '—' }}</strong>
      </div>
      <div class="stat-item">
        <AlertTriangle :size="20" class="stat-icon" />
        <span class="stat-label">异常签到</span>
        <strong class="stat-value">{{ stats.abnormal }}</strong>
      </div>
    </div>

    <!-- Tabs -->
    <div class="fip-tabs">
      <button class="fip-tab" :class="{ active: activeTab === 'tasks' }" @click="activeTab = 'tasks'">
        <ClipboardCheck :size="15" /> 巡检任务
      </button>
      <button class="fip-tab" :class="{ active: activeTab === 'fence' }" @click="activeTab = 'fence'">
        <Gauge :size="15" /> GPS 围栏
      </button>
      <button class="fip-tab" :class="{ active: activeTab === 'record' }" @click="activeTab = 'record'">
        <PencilLine :size="15" /> 上报记录
      </button>
      <button class="fip-tab" :class="{ active: activeTab === 'trajectory' }" @click="activeTab = 'trajectory'">
        <Navigation :size="15" /> 轨迹回放
      </button>
      <button class="fip-tab" :class="{ active: activeTab === 'example' }" @click="activeTab = 'example'">
        <FileText :size="15" /> 接口示例
      </button>
    </div>

    <!-- ═══ TASKS ═══ -->
    <div v-if="activeTab === 'tasks'" class="fip-section">
      <InspectionSkeleton v-if="loading" />
      <div v-else-if="tasks.length === 0" class="fip-empty">
        <ClipboardCheck :size="40" class="fip-empty-icon" />
        <p>暂无巡检任务</p>
      </div>
      <div v-else class="fip-rows">
        <article
          v-for="t in tasks"
          :key="t.taskCode ?? t.code"
          class="fip-row"
          :class="{
            'is-active': selectedTaskCode === (t.taskCode ?? t.code),
            'is-progress':
              (t.status ?? '').includes('进行') || t.status === 'IN_PROGRESS',
          }"
          @click="selectedTaskCode = t.taskCode ?? t.code"
        >
          <span class="fip-row-glyph" aria-hidden="true">
            <ClipboardCheck :size="20" />
          </span>
          <div class="fip-row-main">
            <div class="fip-row-title">
              <span class="fip-row-name">{{ t.name ?? '巡检任务' }}</span>
              <span
                class="fip-status-tag"
                :class="{
                  pending: t.status === 'PENDING' || (t.status ?? '').includes('待'),
                  progress: (t.status ?? '').includes('进行') || t.status === 'IN_PROGRESS',
                  done: (t.status ?? '').includes('完成') || t.status === 'DONE',
                }"
              >{{ t.status ?? '待执行' }}</span>
            </div>
            <div class="fip-row-meta">
              <span class="fip-row-code">{{ t.taskCode ?? t.code }}</span>
              <span><MapPin :size="12" /> {{ t.hazardCode ?? t.relatedHazardCode ?? '—' }}</span>
              <span><HardHat :size="12" /> {{ t.executor ?? t.inspector ?? '未分配' }}</span>
              <span><Clock :size="12" /> {{ t.scheduledAt ? formatDateTimeText(t.scheduledAt).slice(0, 16) : t.dueDate ?? '未排期' }}</span>
            </div>
          </div>
          <button class="fip-row-action" @click.stop="() => { activeTab = 'fence'; fillFenceFromTask() }">
            <Gauge :size="13" /> 去定位
          </button>
        </article>
      </div>

      <!-- 选中任务摘要：构图层 v1 · 无边框 .sect 分区（不再套卡片） -->
      <section v-if="selectedTask" class="fip-sect fip-current-task">
        <h3 class="fip-sect-title">当前任务</h3>
        <div class="fip-task-detail">
          <div class="fip-task-detail-main">
            <div class="fip-task-detail-head">
              <span class="fip-task-detail-badge">当前任务</span>
              <strong>{{ selectedTask.name ?? '巡检任务' }}</strong>
              <span class="fip-task-detail-code">{{ selectedTask.taskCode ?? selectedTask.code }}</span>
            </div>
            <div class="fip-task-detail-meta">
              <span><MapPin :size="12" />{{ selectedTask.hazardCode ?? selectedTask.relatedHazardCode ?? '—' }}</span>
              <span><HardHat :size="12" />{{ selectedTask.executor ?? selectedTask.inspector ?? '未分配' }}</span>
              <span><Clock :size="12" />{{ selectedTask.scheduledAt ? formatDateTimeText(selectedTask.scheduledAt).slice(0, 16) : selectedTask.dueDate ?? '未排期' }}</span>
            </div>
          </div>
          <div class="fip-task-detail-actions">
            <button class="fip-task-detail-btn" @click="activeTab = 'fence'; fillFenceFromTask()">
              <Gauge :size="13" />GPS 围栏
            </button>
            <button class="fip-task-detail-btn" @click="activeTab = 'record'; loadRecords(selectedTaskCode)">
              <PencilLine :size="13" />上报记录
            </button>
            <button class="fip-task-detail-btn" @click="activeTab = 'trajectory'">
              <Navigation :size="13" />轨迹回放
            </button>
          </div>
        </div>
      </section>
    </div>

    <!-- ═══ GPS FENCE ═══ -->
    <div v-if="activeTab === 'fence'" class="fip-section">
      <div class="fip-fence-layout">
        <form class="fip-card fip-fence-form" @submit.prevent="runGpsCheck">
          <div class="fip-card-header">
            <strong><Smartphone :size="14" /> 移动端 GPS 围栏校验</strong>
            <button class="fip-fill-btn" type="button" @click="fillFenceFromTask" :disabled="!selectedTaskCode">
              <ChevronRight :size="12" /> 从当前任务填充
            </button>
          </div>

          <div class="fip-form-grid">
            <div class="fip-form-row">
              <label class="fip-form-label">任务编号 *</label>
              <input v-model="fenceForm.taskCode" type="text" class="fip-input" placeholder="例：TK-001" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">灾害点编号 *</label>
              <input v-model="fenceForm.hazardCode" type="text" class="fip-input" placeholder="例：HZ-LA-001" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">签到经度 *</label>
              <input v-model="fenceForm.lon" type="number" step="0.000001" class="fip-input" placeholder="118.5421" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">签到纬度 *</label>
              <input v-model="fenceForm.lat" type="number" step="0.000001" class="fip-input" placeholder="30.1284" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">允许半径（米）</label>
              <input v-model="fenceForm.allowedRadius" type="number" step="10" class="fip-input" placeholder="100" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">巡检员</label>
              <input v-model="fenceForm.inspector" type="text" class="fip-input" :placeholder="currentUser" />
            </div>
          </div>

          <button class="fip-run-btn" type="submit" :disabled="fenceLoading">
            <Loader2 v-if="fenceLoading" :size="15" class="spin" />
            <Gauge v-else :size="15" />
            {{ fenceLoading ? '校验中…' : '开始 GPS 围栏校验' }}
          </button>
        </form>

        <div class="fip-card fip-fence-result">
          <div class="fip-card-header">
            <strong><Ruler :size="14" /> 校验结果</strong>
          </div>
          <div v-if="fenceResult" class="fip-fence-content">
            <div
              class="fip-fence-banner"
              :class="{ ok: fenceResult.withinFence, err: !fenceResult.withinFence }"
            >
              <CheckCircle2 v-if="fenceResult.withinFence" :size="32" />
              <XCircle v-else :size="32" />
              <div>
                <div class="fip-fence-status">{{ fenceResult.fenceStatus ?? (fenceResult.withinFence ? '已进入围栏' : '超出围栏') }}</div>
                <div class="fip-fence-distance">实际距离 <b>{{ Number(fenceResult.distanceM).toFixed(1) }}</b> 米 / 允许 {{ fenceResult.allowedRadius }} 米</div>
              </div>
            </div>

            <div class="fip-kv-list">
              <div class="fip-kv"><span>任务编号</span><b>{{ fenceResult.taskCode }}</b></div>
              <div class="fip-kv"><span>灾害点</span><b>{{ fenceResult.hazardCode }}</b></div>
              <div class="fip-kv"><span>签到经度</span><b>{{ fenceResult.lon }}</b></div>
              <div class="fip-kv"><span>签到纬度</span><b>{{ fenceResult.lat }}</b></div>
              <div class="fip-kv"><span>校验时间</span><b>{{ formatClockText(fenceResult.checkedAt, { second: '2-digit' }) }}</b></div>
            </div>
          </div>
          <div v-else class="fip-empty">
            <Ruler :size="36" class="fip-empty-icon" />
            <p>填写参数后点击「开始 GPS 围栏校验」</p>
          </div>
        </div>
      </div>
    </div>

    <!-- ═══ SUBMIT RECORD ═══ -->
    <div v-if="activeTab === 'record'" class="fip-section">
      <div class="fip-record-layout">
        <form class="fip-card fip-submit-form" @submit.prevent="submitInspection">
          <div class="fip-card-header">
            <strong><Send :size="14" /> 提交巡检记录</strong>
            <button class="fip-fill-btn" type="button" @click="fillSubmitFromTask" :disabled="!selectedTaskCode">
              <ChevronRight :size="12" /> 从当前任务填充
            </button>
          </div>

          <div class="fip-form-grid">
            <div class="fip-form-row">
              <label class="fip-form-label">任务编号 *</label>
              <input v-model="submitForm.taskCode" type="text" class="fip-input" placeholder="TK-001" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">灾害点 *</label>
              <input v-model="submitForm.hazardCode" type="text" class="fip-input" placeholder="HZ-LA-001" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">签到经度 *</label>
              <input v-model="submitForm.lon" type="number" step="0.000001" class="fip-input" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">签到纬度 *</label>
              <input v-model="submitForm.lat" type="number" step="0.000001" class="fip-input" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">允许半径</label>
              <input v-model="submitForm.allowedRadius" type="number" step="10" class="fip-input" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">巡检员</label>
              <input v-model="submitForm.inspector" type="text" class="fip-input" />
            </div>
          </div>

          <div class="fip-form-section-title">现场观测数据</div>
          <div class="fip-form-grid">
            <div class="fip-form-row">
              <label class="fip-form-label">地表位移 (mm)</label>
              <input v-model="submitForm.displacement_mm" type="number" step="0.1" class="fip-input" placeholder="0.0" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">裂缝宽度 (mm)</label>
              <input v-model="submitForm.crack_width_mm" type="number" step="0.1" class="fip-input" placeholder="0.0" />
            </div>
            <div class="fip-form-row">
              <label class="fip-form-label">累计降雨 (mm)</label>
              <input v-model="submitForm.rainfall_mm" type="number" step="0.1" class="fip-input" placeholder="0.0" />
            </div>
            <div class="fip-form-row fip-form-full">
              <label class="fip-form-label">照片编号（逗号分隔）</label>
              <input v-model="submitForm.photoIds" type="text" class="fip-input" placeholder="photo-001, photo-002" />
            </div>
            <div class="fip-form-row fip-form-full">
              <label class="fip-form-label">备注</label>
              <textarea v-model="submitForm.note" class="fip-input" rows="2" placeholder="现场情况描述..." />
            </div>
            <label class="fip-checkbox-row">
              <input v-model="submitForm.abnormalFlag" type="checkbox" />
              <span>标记为异常签到（地表裂缝、冒水、塌陷等）</span>
            </label>
          </div>

          <button class="fip-run-btn" type="submit">
            <Send :size="14" />
            提交巡检记录
          </button>

          <div v-if="submitResult" class="fip-submit-result">
            <CheckCircle2 :size="14" />
            记录已上报 — 编号 <code>{{ submitResult.recordCode }}</code>
            <span v-if="lastReportId"> · 客户端流水号 <code>{{ lastReportId }}</code></span>
            <span v-if="submitResult.abnormalFlag" class="fip-flag-tag">异常</span>
          </div>
        </form>

        <div class="fip-card fip-records">
          <div class="fip-card-header">
            <strong>
              <FileText :size="14" /> 该任务的巡检记录
              <span v-if="records.length" class="fip-tag-count">{{ records.length }}</span>
            </strong>
            <button class="fip-fill-btn" type="button" :disabled="!selectedTaskCode" @click="loadRecords(selectedTaskCode)">
              <RefreshCw :size="12" /> 刷新
            </button>
          </div>

          <div v-if="recordsLoading" class="fip-loading">
            <Loader2 :size="18" class="spin" />
          </div>
          <div v-else-if="!selectedTaskCode" class="fip-empty">
            <Info :size="36" class="fip-empty-icon" />
            <p>先选择一个巡检任务</p>
          </div>
          <div v-else-if="records.length === 0" class="fip-empty">
            <FileText :size="36" class="fip-empty-icon" />
            <p>该任务暂无巡检记录</p>
          </div>
          <div v-else class="fip-records-list">
            <article
              v-for="r in records"
              :key="r.recordCode ?? r.id"
              class="fip-record"
              :class="{ abnormal: r.abnormalFlag }"
            >
              <div class="fip-record-head">
                <span class="fip-record-code">{{ r.recordCode }}</span>
                <span
                  class="fip-status-tag"
                  :class="r.abnormalFlag ? 'abnormal' : 'done'"
                >
                  {{ r.abnormalFlag ? '异常' : '正常' }}
                </span>
              </div>
              <div class="fip-record-grid">
                <div><span>巡检员</span><b>{{ r.inspector ?? '—' }}</b></div>
                <div><span>距离灾害点</span><b>{{ r.distanceM ? `${Number(r.distanceM).toFixed(1)} m` : '—' }}</b></div>
                <div><span>签到经度</span><b>{{ r.signInLon ?? '—' }}</b></div>
                <div><span>签到纬度</span><b>{{ r.signInLat ?? '—' }}</b></div>
                <div class="fip-record-full"><span>上报时间</span><b>{{ formatDateTimeText(r.inspectAt) }}</b></div>
                <div v-if="r.note" class="fip-record-full"><span>备注</span><b>{{ r.note }}</b></div>
                <div v-if="r.formData && Object.keys(r.formData).length" class="fip-record-full">
                  <span>观测数据</span>
                  <b class="fip-formdata">
                    <span v-for="(v, k) in r.formData" :key="k">{{ k }}: {{ v }}</span>
                  </b>
                </div>
              </div>
            </article>
          </div>
        </div>
      </div>
    </div>

    <!-- ═══ TRAJECTORY ═══ -->
    <div v-if="activeTab === 'trajectory'" class="fip-section">
      <div class="fip-card fip-trajectory">
        <div class="fip-card-header">
          <strong><Navigation :size="14" /> 设备轨迹回放</strong>
          <div class="fip-trajectory-form">
            <label>设备编号</label>
            <input
              type="text"
              :value="selectedTaskCode"
              @input="selectedTaskCode = $event.target.value"
              class="fip-input"
              placeholder="DEV-001"
              style="width:200px"
            />
            <button class="fip-fill-btn" @click="loadTrajectory(selectedTaskCode)">
              <Play :size="12" /> 加载 24h 轨迹
            </button>
          </div>
        </div>

        <div v-if="trajectoryLoading" class="fip-loading"><Loader2 :size="20" class="spin" /></div>
        <div v-else-if="!TRAJECTORY_SVG" class="fip-empty">
          <Navigation :size="40" class="fip-empty-icon" />
          <p>暂无轨迹数据</p>
        </div>
        <div v-else class="fip-trajectory-content">
          <div class="fip-trajectory-stats">
            <span><b>{{ TRAJECTORY_SVG.points.length }}</b> 个点</span>
            <span>起点：<b>{{ TRAJECTORY_SVG.points[0].lon.toFixed(4) }}, {{ TRAJECTORY_SVG.points[0].lat.toFixed(4) }}</b></span>
            <span>终点：<b>{{ TRAJECTORY_SVG.points[TRAJECTORY_SVG.points.length - 1].lon.toFixed(4) }}, {{ TRAJECTORY_SVG.points[TRAJECTORY_SVG.points.length - 1].lat.toFixed(4) }}</b></span>
            <span v-if="TRAJECTORY_SVG.points[0].speed">速度：<b>{{ TRAJECTORY_SVG.points[0].speed.toFixed(1) }} m/s</b></span>
          </div>
          <svg :viewBox="`0 0 ${TRAJECTORY_SVG.W} ${TRAJECTORY_SVG.H}`" class="fip-trajectory-svg">
            <line
              v-for="i in 4"
              :key="i"
              :x1="TRAJECTORY_SVG.PAD.left"
              :x2="TRAJECTORY_SVG.W - TRAJECTORY_SVG.PAD.right"
              :y1="TRAJECTORY_SVG.PAD.top + ((TRAJECTORY_SVG.H - TRAJECTORY_SVG.PAD.top - TRAJECTORY_SVG.PAD.bottom) / 4) * (i - 1)"
              :y2="TRAJECTORY_SVG.PAD.top + ((TRAJECTORY_SVG.H - TRAJECTORY_SVG.PAD.top - TRAJECTORY_SVG.PAD.bottom) / 4) * (i - 1)"
              stroke="rgba(111,158,127,.1)" stroke-width="1"
            />
            <path :d="TRAJECTORY_SVG.path" fill="none" stroke="var(--c-brand)" stroke-width="2" stroke-linejoin="round" />
            <circle :cx="TRAJECTORY_SVG.start.x" :cy="TRAJECTORY_SVG.start.y" r="6" fill="var(--c-brand)" />
            <text :x="TRAJECTORY_SVG.start.x" :y="TRAJECTORY_SVG.start.y - 10" text-anchor="middle" class="fip-traj-label">起点</text>
            <circle :cx="TRAJECTORY_SVG.end.x" :cy="TRAJECTORY_SVG.end.y" r="6" fill="var(--c-danger-ink)" />
            <text :x="TRAJECTORY_SVG.end.x" :y="TRAJECTORY_SVG.end.y + 18" text-anchor="middle" class="fip-traj-label">终点</text>
            <circle
              v-for="(p, i) in TRAJECTORY_SVG.points"
              :key="i"
              :cx="p.x"
              :cy="p.y"
              r="3"
              fill="var(--c-brand)"
              opacity="0.5"
            />
          </svg>
        </div>
      </div>
    </div>

    <!-- ═══ EXAMPLE ═══ -->
    <div v-if="activeTab === 'example'" class="fip-section">
      <div class="fip-card fip-example">
        <div class="fip-card-header">
          <strong><Info :size="14" /> 移动端上报接口示例</strong>
          <a class="fip-fill-btn" href="/api/inspection/example" target="_blank">
            <Download :size="12" /> 原始 JSON
          </a>
        </div>
        <p class="fip-example-desc">
          <Info :size="13" />
          <span>提交 <code>{{ examplePayload?.submitUrl }}</code></span>
          <span>方法 <b>{{ examplePayload?.method }}</b></span>
        </p>
        <pre v-if="examplePayload" class="fip-code">{{ JSON.stringify(examplePayload, null, 2) }}</pre>
        <div v-else class="fip-empty"><Loader2 :size="24" class="spin" /></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fip-root {
  padding: 20px 24px;
}

/* Header */
.fip-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 20px;
  gap: 12px;
}

.fip-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 18px;
  font-weight: 700;
  color: var(--c-text);
  margin: 0 0 4px;
}

.fip-subtitle {
  font-size: 13px;
  color: var(--c-text-2);
  margin: 0;
}

.fip-refresh-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  background: var(--c-brand-mist);
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  font-size: 13px;
  color: var(--c-brand-deep);
  cursor: pointer;
}

.fip-refresh-btn:hover {
  border-color: var(--c-brand);
  color: var(--c-brand);
}

.fip-error {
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

/* ── 构图层 v1 · strip：5 项计数合并为一条横向指标条（非卡承载体）──
   复用资源调度页的承载方式：单层底 + 1px 细描边 + 小圆角，5 段等分、
   段间 1px 竖分隔线、整条 60px 高（56–64 区间）。 */
.stat-strip {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  min-height: 60px;
  margin-bottom: var(--space-md);
  padding: var(--sp-md, 16px) var(--sp-lg, 24px);
  background: var(--c-surface);
  border: 1px solid var(--c-border-2);
  border-radius: var(--radius-md);
}

.stat-item {
  display: flex;
  align-items: baseline;
  gap: var(--sp-sm, 8px);
  min-width: 0;
  padding-left: var(--sp-lg, 24px);
  border-left: 1px solid var(--c-border-2);
}

.stat-item:first-child {
  padding-left: 0;
  border-left: 0;
}

.stat-icon {
  flex: 0 0 auto;
  align-self: center;
  color: var(--c-text-3-ink);
}

.stat-label {
  font-size: 12px;
  color: var(--c-text-2);
  white-space: nowrap;
}

.stat-value {
  color: var(--c-ink-1);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

/* ── 构图层 v1 · rows：任务列表（56px 行高、发丝线分隔、选中左侧 3px 色条）── */
.fip-rows {
  border-top: 1px solid var(--c-border-2);
}

.fip-row {
  position: relative;
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 4px 8px 12px;
  border-bottom: 1px solid var(--c-border-2);
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--motion-ease-standard);
}

.fip-row::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3px;
  background: transparent;
}

.fip-row:hover {
  background: var(--c-brand-mist);
}

.fip-row.is-progress::before {
  background: var(--c-warning-ink);
}

.fip-row.is-active::before {
  background: var(--c-brand);
}

.fip-row-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--c-text-3-ink);
}

.fip-row-glyph :deep(svg) {
  stroke-width: 1.75;
}

/* 进行中有语义色、但仍不加底不加描边 */
.fip-row.is-progress .fip-row-glyph {
  color: var(--c-warning-ink);
}

.fip-row.is-active .fip-row-glyph {
  color: var(--c-brand);
}

.fip-row-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.fip-row-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.fip-row-name {
  overflow: hidden;
  color: var(--c-ink-1);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fip-row-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.fip-row-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.fip-row-code {
  font-family: monospace;
}

.fip-row-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-text-2);
  font-size: 12px;
  cursor: pointer;
}

.fip-row-action:hover {
  border-color: var(--c-brand);
  color: var(--c-brand-deep);
}

/* ── 构图层 v1 · sect：无边框分区（只靠留白 + 发丝下划线分组）── */
.fip-sect {
  margin-top: var(--space-lg);
}

.fip-sect-title {
  margin: 0 0 var(--space-sm);
  padding-bottom: 8px;
  border-bottom: 1px solid var(--c-border-2);
  color: var(--c-ink-1);
  font-size: 14px;
  font-weight: 600;
}

/* 当前任务：保留内容与操作，只去掉卡片外观 */
.fip-task-detail {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-top: 0;
  padding: 8px 0 0;
}

/* Tabs */
.fip-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
  border-bottom: 2px solid var(--c-brand-soft);
}

.fip-tab {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border: none;
  background: none;
  cursor: pointer;
  font-size: 13px;
  color: var(--c-text-2);
  border-bottom: 2px solid transparent;
  margin-bottom: -2px;
}

.fip-tab:hover {
  color: var(--c-ink-1);
  background: var(--c-brand-mist);
}

.fip-tab.active {
  color: var(--c-brand);
  border-bottom-color: var(--c-brand);
  font-weight: 600;
}

/* Loading/Empty */
.fip-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 60px;
  color: var(--c-text-2);
  font-size: 13px;
}

.fip-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 60px 20px;
  color: var(--c-text-2);
  text-align: center;
}

.fip-empty p {
  margin: 0;
  font-size: 14px;
  color: var(--c-brand-deep);
}

/* 空态图标：统一走令牌色（不再逐处内联写死色值） */
.fip-empty-icon {
  color: var(--c-text-3-ink);
  opacity: 0.5;
}

.fip-empty-sub {
  font-size: 12px;
  color: var(--c-text-4-ink);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.fip-task-detail-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}

.fip-task-detail-badge {
  padding: 2px 7px;
  border-radius: var(--r-pill);
  background: var(--c-brand-mist);
  color: var(--c-brand-deep);
  font-size: 10px;
  font-weight: 700;
}

.fip-task-detail-head strong {
  font-size: 14px;
  color: var(--c-text);
}

.fip-task-detail-code {
  font-family: monospace;
  font-size: 11px;
  color: var(--c-text-3-ink);
}

.fip-task-detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 12px;
  color: var(--c-text-3-ink);
}

.fip-task-detail-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.fip-task-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}

.fip-task-detail-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-text-2);
  font-size: 12px;
  cursor: pointer;
}

.fip-task-detail-btn:hover {
  border-color: var(--c-brand);
  color: var(--c-brand-deep);
}

@media (width <= 720px) {
  .fip-task-detail {
    align-items: flex-start;
    flex-direction: column;
  }

  .fip-task-detail-actions {
    width: 100%;
  }
}

.fip-status-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--radius-inner);
  font-size: 11px;
  font-weight: 600;
  background: var(--c-brand-soft);
  color: var(--c-brand-deep);
}

.fip-status-tag.pending {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.fip-status-tag.progress {
  background: var(--c-brand-mist);
  color: var(--c-brand);
}

.fip-status-tag.done {
  background: var(--sys-mint-soft);
  color: var(--c-brand-ink);
}

.fip-status-tag.abnormal {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

/* Cards */
.fip-card {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  padding: 16px;
}

.fip-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
  gap: 8px;
  flex-wrap: wrap;
}

.fip-card-header strong {
  font-size: 13px;
  color: var(--c-text);
  display: flex;
  align-items: center;
  gap: 6px;
}

.fip-tag-count {
  background: var(--c-brand);
  color: var(--c-on-brand);
  padding: 0 8px;
  border-radius: var(--radius-inner);
  font-size: 11px;
  font-weight: 700;
}

/* Forms */
.fip-form-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px 12px;
}

.fip-form-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.fip-form-full {
  grid-column: 1 / -1;
}

.fip-form-label {
  font-size: 11px;
  color: var(--c-text-2);
  font-weight: 600;
}

.fip-input {
  padding: 7px 10px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  font-size: 13px;
  background: var(--c-brand-mist);
  color: var(--c-ink-1);
  font-family: inherit;
  resize: vertical;
}

.fip-input:focus {
  outline: none;
  border-color: var(--c-brand);
  background: var(--c-surface);
}

.fip-form-section-title {
  font-size: 12px;
  color: var(--c-text-2);
  font-weight: 600;
  margin: 12px 0 4px;
  padding-top: 8px;
  border-top: 1px solid var(--c-brand-soft);
}

.fip-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
  color: var(--c-brand-deep);
  cursor: pointer;
  grid-column: 1 / -1;
  margin-top: 4px;
}

.fip-checkbox-row input {
  margin-top: 2px;
}

.fip-fill-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  background: var(--c-brand-mist);
  border: 1px solid var(--c-brand);
  border-radius: var(--r-sm);
  font-size: 11px;
  cursor: pointer;
  color: var(--c-brand);
}

.fip-fill-btn:hover:not(:disabled) {
  background: var(--c-brand-mist);
}

.fip-fill-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.fip-run-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px;
  background: var(--c-brand);
  color: var(--c-on-brand);
  border: none;
  border-radius: var(--r-sm);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  margin-top: 12px;
}

.fip-run-btn:hover:not(:disabled) {
  background: var(--sys-blue-deep);
}

.fip-run-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.fip-submit-result {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px;
  background: var(--sys-mint-soft);
  border-radius: var(--r-sm);
  font-size: 12px;
  color: var(--c-brand-ink);
  margin-top: 10px;
}

.fip-submit-result code {
  font-family: monospace;
  background: var(--c-surface);
  padding: 2px 6px;
  border-radius: var(--r-xs);
  color: var(--c-text);
}

.fip-flag-tag {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
  padding: 1px 6px;
  border-radius: var(--r-sm);
  font-size: 11px;
  font-weight: 700;
}

/* Fence layout */
.fip-fence-layout {
  display: grid;
  grid-template-columns: 380px 1fr;
  gap: 16px;
}

.fip-fence-banner {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
  border-radius: var(--r-md);
}

.fip-fence-banner.ok {
  background: var(--sys-mint-soft);
  color: var(--c-brand-ink);
}

.fip-fence-banner.err {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.fip-fence-status {
  font-size: 16px;
  font-weight: 700;
  margin-bottom: 4px;
}

.fip-fence-distance {
  font-size: 12px;
}

.fip-fence-distance b {
  font-size: 18px;
  font-weight: 800;
}

.fip-kv-list {
  margin-top: 16px;
}

.fip-kv {
  display: flex;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid var(--c-brand-mist);
  font-size: 12px;
}

.fip-kv span {
  color: var(--c-text-2);
}

.fip-kv b {
  color: var(--c-text);
  font-family: monospace;
  font-weight: 600;
}

/* Record layout */
.fip-record-layout {
  display: grid;
  grid-template-columns: 380px 1fr;
  gap: 16px;
}

.fip-records-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 600px;
  overflow-y: auto;
}

.fip-record {
  background: var(--c-brand-mist);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
  padding: 12px;
}

.fip-record.abnormal {
  border-left: 3px solid var(--c-danger);
  background: var(--c-surface-2);
}

.fip-record-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.fip-record-code {
  font-family: monospace;
  font-size: 12px;
  color: var(--c-text);
  font-weight: 600;
}

.fip-record-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 4px 12px;
  font-size: 12px;
}

.fip-record-grid > div {
  display: flex;
  gap: 6px;
}

.fip-record-grid span {
  color: var(--c-text-2);
  min-width: 60px;
}

.fip-record-grid b {
  color: var(--c-text);
  font-family: monospace;
  font-weight: 600;
  font-size: 11px;
}

.fip-record-full {
  grid-column: 1 / -1;
}

.fip-formdata {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.fip-formdata span {
  background: var(--c-brand-mist);
  color: var(--c-brand);
  padding: 2px 8px;
  border-radius: var(--r-md);
  font-size: 11px;
  font-family: monospace;
  min-width: 0;
}

/* Trajectory */
.fip-trajectory-form {
  display: flex;
  gap: 8px;
  align-items: center;
}

.fip-trajectory-form label {
  font-size: 12px;
  color: var(--c-text-2);
}

.fip-trajectory-content {
  margin-top: 12px;
}

.fip-trajectory-stats {
  display: flex;
  gap: 16px;
  font-size: 12px;
  color: var(--c-brand-deep);
  padding: 8px 0;
  flex-wrap: wrap;
}

.fip-trajectory-stats span b {
  color: var(--c-text);
  font-family: monospace;
}

.fip-trajectory-svg {
  width: 100%;
  height: 280px;
  background: var(--c-brand-mist);
  border-radius: var(--r-sm);
}

.fip-traj-label {
  font-size: 11px;
  fill: var(--c-text);
  font-weight: 600;
}

/* Example */
.fip-example-desc {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--c-brand-deep);
  margin-bottom: 12px;
}

.fip-example-desc code {
  background: var(--c-brand-mist);
  color: var(--c-brand);
  padding: 2px 6px;
  border-radius: var(--r-xs);
}

.fip-code {
  background: #1a2a2a;
  color: #c8e6e0;
  padding: 16px;
  border-radius: var(--r-sm);
  font-size: 12px;
  font-family: "Cascadia Code", monospace;
  line-height: 1.5;
  overflow: auto;
  max-height: 480px;
}

@media (width <= 1024px) {
  .fip-fence-layout,
  .fip-record-layout {
    grid-template-columns: 1fr;
  }
}

@media (width <= 720px) {
  .fip-root {
    padding: 12px;
  }

  /* strip 窄屏折 2 列，分隔线改「左 + 上」，避免横向滚动 */
  .stat-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: var(--sp-sm, 8px);
    padding: var(--sp-md, 16px);
  }

  .stat-item {
    padding-left: var(--sp-md, 16px);
  }

  .stat-item:nth-child(odd) {
    padding-left: 0;
    border-left: 0;
  }

  .stat-item:nth-child(n + 3) {
    padding-top: var(--sp-sm, 8px);
    border-top: 1px solid var(--c-border-2);
  }

  /* rows 窄屏：glyph + 主文一行，操作按钮落到第二行 */
  .fip-row {
    grid-template-columns: 20px minmax(0, 1fr);
  }

  .fip-row-action {
    grid-column: 2;
    justify-self: start;
    margin-top: 4px;
  }

  .fip-form-grid {
    grid-template-columns: 1fr;
  }

  .fip-record-grid {
    grid-template-columns: 1fr;
  }
}
</style>
