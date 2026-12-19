<script setup>
/**
 * OTA 与边缘计算（独立页面 /dashboard/devices/ota）。
 *
 * 角色：运维员 / 管理员
 * 固件包库 + 批量升级任务编排，支持断网续传 / 失败回滚。
 */
import { computed, onMounted, reactive, ref } from "vue"
import {
  ClipboardList,
  Download,
  FileSignature,
  GitBranch,
  Package,
  PlayCircle,
  Plus,
  RefreshCcw,
  Trash2,
  Upload,
  UserCheck,
  X,
} from "lucide-vue-next"
import { dashboardApi } from "../../services/dashboardApi"
import { normalizeList } from "../../api/client"
import { getAuthUser, hasPermission } from "../../stores/auth"
import ConfirmDialog from "../../components/common/ConfirmDialog.vue"
import { waitForSkeleton } from "../../utils/uiTiming"

const props = defineProps({
  searchTerm: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
})
const emit = defineEmits(["notify"])
const confirmDialogRef = ref(null)

const operator = getAuthUser() ?? { name: "李晨曦", role: "admin" }
const has = (perm) => hasPermission(operator.role, perm)

const loading = ref(false)
const loadError = ref("")
const activeTab = ref("firmware")
const firmwareList = ref([])
const taskList = ref([])
const uploadDialog = ref(false)
const newTaskDialog = ref(false)
const detailDrawer = ref(false)
const detailTask = ref(null)

const filter = reactive({
  status: "all",
})

const uploadForm = reactive({
  fileName: "",
  fileSize: 0,
  version: "",
  deviceType: "rain",
  remark: "",
  dragging: false,
})

// 保留 <input type=file> / 拖拽得到的真实 File 对象，用于 FormData 上传。
let selectedFile = null

const newTaskForm = reactive({
  firmwareId: "",
  deviceIds: [],
  resumeOnReconnect: true,
  rollbackOnFailure: true,
})

const deviceTypeOptions = [
  { value: "rain", label: "雨量计" },
  { value: "crack", label: "裂缝计" },
  { value: "tilt", label: "倾角仪" },
  { value: "gnss", label: "GNSS 监测站" },
  { value: "soil", label: "含水率传感器" },
  { value: "video", label: "视频监控" },
]

const statusMeta = {
  pending: { label: "待执行", color: "#76847a" },
  running: { label: "升级中", color: "#6f9e7f" },
  success: { label: "成功", color: "#87b096" },
  failed: { label: "失败", color: "#e06060" },
  canceled: { label: "已取消", color: "#76847a" },
}

const statusTabs = [
  { value: "all", label: "全部" },
  { value: "pending", label: "待执行" },
  { value: "running", label: "升级中" },
  { value: "success", label: "成功" },
  { value: "failed", label: "失败" },
]

// 固件 / 升级任务 / 设备全部来自真实 API，不再内置离线样例数据。
const devices = ref([])
const deviceOptions = computed(() =>
  devices.value.map((d) => ({
    id: d.id ?? d.deviceCode,
    name: d.name ?? d.deviceCode ?? String(d.id),
  }))
)

const kpis = computed(() => {
  const total = firmwareList.value.length
  const running = taskList.value.filter((t) => t.status === "running").length
  const failed = taskList.value.filter((t) => t.status === "failed").length
  const lastSuccess = taskList.value
    .filter((t) => t.status === "success")
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0]
  return [
    { label: "固件包数", value: total, color: "#6f9e7f", icon: Package },
    { label: "升级中设备", value: running, color: "#cbaa76", icon: RefreshCcw },
    { label: "失败回滚", value: failed, color: "#e06060", icon: Trash2 },
    {
      label: "最近一次成功",
      value: lastSuccess?.updatedAt ? String(lastSuccess.updatedAt).slice(5) : "—",
      color: "#87b096",
      icon: UserCheck,
    },
  ]
})

const filteredTasks = computed(() => {
  if (filter.status === "all") return taskList.value
  return taskList.value.filter((t) => t.status === filter.status)
})

// 三个接口（固件 / 升级任务 / 设备）历史形态不一，统一委托归一层。
function toRecords(data) {
  return normalizeList(data)
}

// 固件 / 升级任务 / 设备三个接口由一次 loadAll 统一加载（两个 tab 共用），
// try/catch/finally 保证任一失败都收起 loading，并给持久错误态 + 重试入口。
async function loadAll() {
  const skeletonStart = performance.now()
  loading.value = true
  loadError.value = ""
  try {
    const [fw, tk, dev] = await Promise.all([
      dashboardApi.listFirmware(),
      dashboardApi.listOtaTasks({ status: filter.status === "all" ? undefined : filter.status }),
      dashboardApi.getDevices({ size: 200 }),
    ])
    firmwareList.value = toRecords(fw)
    taskList.value = toRecords(tk)
    devices.value = toRecords(dev)
  } catch (e) {
    loadError.value = `加载 OTA 数据失败：${e?.message ?? e}`
    firmwareList.value = []
    taskList.value = []
    devices.value = []
    emit("notify", loadError.value)
  } finally {
    await waitForSkeleton(skeletonStart)
    loading.value = false
  }
}

function openUpload() {
  uploadForm.fileName = ""
  uploadForm.fileSize = 0
  uploadForm.version = ""
  uploadForm.deviceType = "rain"
  uploadForm.remark = ""
  uploadForm.dragging = false
  selectedFile = null
  uploadDialog.value = true
}

function handleDrop(e) {
  e.preventDefault()
  uploadForm.dragging = false
  const file = e.dataTransfer?.files?.[0]
  if (file) applyFile(file)
}

function handleFilePick(e) {
  const file = e.target.files?.[0]
  if (file) applyFile(file)
}

function applyFile(file) {
  selectedFile = file
  uploadForm.fileName = file.name
  uploadForm.fileSize = Math.round(file.size / 1024)
  if (!uploadForm.version) {
    // 根据文件名猜测版本号 vX.Y.Z
    const m = file.name.match(/v?(\d+\.\d+\.\d+)/i)
    if (m) uploadForm.version = `v${m[1]}`
  }
}

async function submitUpload() {
  if (!selectedFile) return emit("notify", "请选择固件文件")
  if (!uploadForm.version.trim()) return emit("notify", "请填写版本号")
  try {
    await dashboardApi.uploadFirmware({
      file: selectedFile,
      version: uploadForm.version.trim(),
      deviceType: uploadForm.deviceType,
      remark: uploadForm.remark.trim(),
    })
    emit("notify", `已上传固件 ${uploadForm.version}，待校验后入库存档`)
    uploadDialog.value = false
    await loadAll()
  } catch (e) {
    emit("notify", e.message ?? "上传失败")
  }
}

async function removeFirmware(fw) {
  const ok = await confirmDialogRef.value?.show({
    title: '删除固件',
    message: `确认删除固件 ${fw.version}？该操作不可恢复。`,
    confirmText: '删除',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  try {
    await dashboardApi.deleteFirmware(fw.id)
    emit("notify", `固件 ${fw.version} 已删除`)
    await loadAll()
  } catch (e) {
    emit("notify", e.message ?? "删除失败")
  }
}

// 后端 OtaController 仅提供固件列表 / 上传 / 删除，没有固件下载端点，
// dashboardApi 也没有对应下载方法，因此下载按钮禁用并在 UI 明确说明，
// 不再用"已生成下载链接（演示）"伪造成功。
function pushFromFirmware(fw) {
  newTaskForm.firmwareId = fw.id
  newTaskForm.deviceIds = []
  openNewTask()
}

function openNewTask() {
  if (!newTaskForm.firmwareId && firmwareList.value.length) {
    newTaskForm.firmwareId = firmwareList.value[0].id
  }
  if (!newTaskForm.deviceIds.length) newTaskForm.deviceIds = []
  newTaskDialog.value = true
}

function toggleDevice(id) {
  const idx = newTaskForm.deviceIds.indexOf(id)
  if (idx === -1) newTaskForm.deviceIds.push(id)
  else newTaskForm.deviceIds.splice(idx, 1)
}

function isDeviceSelected(id) {
  return newTaskForm.deviceIds.includes(id)
}

async function submitNewTask() {
  if (!newTaskForm.firmwareId) return emit("notify", "请选择固件版本")
  if (!newTaskForm.deviceIds.length) return emit("notify", "请至少选择一个目标设备")
  try {
    await dashboardApi.createOtaTask({
      firmwareId: newTaskForm.firmwareId,
      deviceIds: [...newTaskForm.deviceIds],
      resumeOnReconnect: newTaskForm.resumeOnReconnect,
      rollbackOnFailure: newTaskForm.rollbackOnFailure,
    })
    emit("notify", `已下发 ${newTaskForm.deviceIds.length} 台设备的升级任务`)
    newTaskDialog.value = false
    await loadAll()
  } catch (e) {
    emit("notify", e.message ?? "创建升级任务失败")
  }
}

async function cancelTask(task) {
  const ok = await confirmDialogRef.value?.show({
    title: '取消升级任务',
    message: `取消任务 ${task.id}？该设备的升级将立即终止。`,
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  try {
    await dashboardApi.cancelOtaTask(task.id)
    emit("notify", `任务 ${task.id} 已取消`)
    await loadAll()
  } catch (e) {
    emit("notify", e.message ?? "取消失败")
  }
}

async function retryTask(task) {
  try {
    await dashboardApi.retryOtaTask(task.id)
    emit("notify", `已重新触发任务 ${task.id}`)
    await loadAll()
  } catch (e) {
    emit("notify", e.message ?? "重试失败")
  }
}

async function openDetail(task) {
  detailTask.value = task
  detailDrawer.value = true
  try {
    const detail = await dashboardApi.getOtaTaskDetail(task.id)
    if (detail) detailTask.value = { ...task, ...detail }
  } catch (e) {
    emit("notify", `加载任务详情失败：${e?.message ?? e}`)
  }
}

const detailSteps = computed(() => {
  const t = detailTask.value
  if (!t) return []
  const progress = t.progress ?? 0
  const failed = t.status === "failed"
  return [
    { id: "download", label: "下载固件", at: t.updatedAt, done: progress >= 20 || failed },
    { id: "verify", label: "校验签名", at: progress >= 20 ? t.updatedAt : null, done: progress >= 40 || failed },
    { id: "flash", label: "写入 Flash", at: progress >= 40 ? t.updatedAt : null, done: progress >= 70 || failed },
    { id: "reboot", label: "设备重启", at: progress >= 70 ? t.updatedAt : null, done: progress >= 90 || failed },
    { id: "online", label: "重新上线", at: progress >= 100 ? t.updatedAt : null, done: t.status === "success" },
  ]
})

function deviceTypeLabel(t) {
  return deviceTypeOptions.find((o) => o.value === t)?.label ?? t
}

function statusColor(s) {
  return statusMeta[s]?.color ?? "#76847a"
}

function statusLabel(s) {
  return statusMeta[s]?.label ?? s
}

/** 任务状态 → 纯文字语义色（参考稿不做胶囊底块） */
function statusTone(s) {
  if (s === "failed") return "is-red"
  if (s === "running" || s === "pending") return "is-yellow"
  if (s === "success") return "is-green"
  return "is-muted"
}

function formatSize(kb) {
  if (kb == null || Number.isNaN(Number(kb))) return '—'
  if (kb >= 1024) return `${(kb / 1024).toFixed(2)} MB`
  return `${kb} KB`
}

/** 后端 ISO 时间 → 紧凑可读（2026-10-19 16:31） */
function fmtTime(t) {
  return t ? String(t).replace('T', ' ').slice(0, 16) : '—'
}

onMounted(loadAll)
</script>

<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>OTA 升级</h1>
      <span class="b-head-meta">
        固件包 {{ firmwareList.length }} 个 · 升级任务 {{ taskList.length }} 条
      </span>
      <div class="b-head-actions">
        <button v-if="has('devices:ota')" type="button" class="b-btn" :disabled="loading" @click="loadAll">
          <RefreshCcw :size="14" aria-hidden="true" />刷新
        </button>
        <button v-if="has('devices:ota')" type="button" class="b-btn" @click="openUpload">
          <Upload :size="14" aria-hidden="true" />上传固件
        </button>
        <button v-if="has('devices:ota')" type="button" class="b-btn is-primary" @click="openNewTask">
          <Plus :size="14" aria-hidden="true" />新建批量升级
        </button>
      </div>
    </header>

    <div class="b-strip">
      <div v-for="kpi in kpis" :key="kpi.label" class="b-stat">
        <div class="b-stat-k">
          <i :class="kpi.label === '失败回滚' ? 'is-red' : kpi.label === '升级中设备' ? 'is-yellow' : ''"></i>{{ kpi.label }}
        </div>
        <div
          class="b-stat-v"
          :class="kpi.label === '失败回滚' && kpi.value > 0 ? 'is-red' : kpi.label === '升级中设备' && kpi.value > 0 ? 'is-yellow' : ''"
        >{{ kpi.value }}</div>
        <div class="b-stat-f">
          {{ kpi.label === '固件包数' ? '已入库可下发' : kpi.label === '升级中设备' ? '正在传输 / 写入' : kpi.label === '失败回滚' ? '校验或写入失败' : '最近成功的任务' }}
        </div>
      </div>
    </div>

    <div class="b-bar">
      <div class="b-tabs ota-tabs" role="tablist" aria-label="OTA 视图">
        <button
          v-for="t in ['firmware', 'task']"
          :key="t"
          type="button"
          role="tab"
          class="b-tab"
          :class="{ 'is-active': activeTab === t }"
          :aria-selected="activeTab === t"
          @click="activeTab = t"
        >
          <component :is="t === 'firmware' ? FileSignature : ClipboardList" :size="13" aria-hidden="true" />
          {{ t === 'firmware' ? '固件包库' : '升级任务' }}
        </button>
      </div>
      <template v-if="activeTab === 'task'">
        <span class="b-bar-spacer" aria-hidden="true"></span>
        <div class="b-tabs" role="tablist" aria-label="按状态筛选">
          <button
            v-for="tab in statusTabs"
            :key="tab.value"
            type="button"
            role="tab"
            class="b-tab"
            :class="{ 'is-active': filter.status === tab.value }"
            :aria-selected="filter.status === tab.value"
            @click="filter.status = tab.value"
          >{{ tab.label }}</button>
        </div>
      </template>
    </div>

    <!-- 固件包库 -->
    <div v-if="activeTab === 'firmware'" class="b-table-wrap">
      <div v-if="loading && firmwareList.length === 0" class="b-empty ota-empty">正在加载固件包…</div>
      <div v-else-if="loadError && firmwareList.length === 0" class="b-empty ota-empty" role="alert">
        <span>{{ loadError }}</span>
        <button type="button" class="b-btn is-sm" @click="loadAll"><RefreshCcw :size="13" aria-hidden="true" />重试</button>
      </div>
      <div v-else-if="firmwareList.length === 0" class="b-empty ota-empty">暂无固件包，点击右上角「上传固件」开始</div>
      <table v-else class="b-table ota-table">
        <thead>
          <tr>
            <th style="width: 110px">版本号</th>
            <th style="width: 150px">适配设备类型</th>
            <th style="width: 100px">大小</th>
            <th style="width: 170px">SHA256</th>
            <th style="width: 200px">上传时间</th>
            <th>备注</th>
            <th class="ota-ops">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="fw in firmwareList" :key="fw.id">
            <td><strong class="ota-ver">{{ fw.version }}</strong></td>
            <td><span class="ota-type">{{ deviceTypeLabel(fw.deviceType) }}</span></td>
            <td class="b-muted">{{ formatSize(fw.sizeKb) }}</td>
            <td class="b-time">{{ (fw.sha256 || '').slice(0, 16) || '—' }}{{ fw.sha256 ? '…' : '' }}</td>
            <td class="b-time">{{ fmtTime(fw.uploadedAt) }}</td>
            <td class="b-muted">{{ fw.remark || '—' }}</td>
            <td class="ota-ops">
              <button
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                disabled
                title="后端暂未提供固件下载接口，暂不可用"
                aria-label="后端暂未提供固件下载接口，暂不可用"
              ><Download :size="13" aria-hidden="true" /></button>
              <button
                v-if="has('devices:ota')"
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                title="推升级任务"
                aria-label="推升级任务"
                @click="pushFromFirmware(fw)"
              ><PlayCircle :size="13" aria-hidden="true" /></button>
              <button
                v-if="has('devices:ota')"
                type="button"
                class="b-btn is-ghost is-icon is-sm ota-danger"
                title="删除"
                aria-label="删除"
                @click="removeFirmware(fw)"
              ><Trash2 :size="13" aria-hidden="true" /></button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 升级任务 -->
    <div v-else class="b-table-wrap">
      <div v-if="loading && taskList.length === 0" class="b-empty ota-empty">正在加载升级任务…</div>
      <div v-else-if="loadError && taskList.length === 0" class="b-empty ota-empty" role="alert">
        <span>{{ loadError }}</span>
        <button type="button" class="b-btn is-sm" @click="loadAll"><RefreshCcw :size="13" aria-hidden="true" />重试</button>
      </div>
      <div v-else-if="filteredTasks.length === 0" class="b-empty ota-empty">当前筛选下没有升级任务</div>
      <table v-else class="b-table ota-table">
        <thead>
          <tr>
            <th style="width: 130px">任务 ID</th>
            <th>目标设备</th>
            <th style="width: 110px">固件版本</th>
            <th style="width: 170px">进度</th>
            <th style="width: 92px">状态</th>
            <th style="width: 180px">更新时间</th>
            <th class="ota-ops">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in filteredTasks" :key="t.id" @click="openDetail(t)">
            <td class="b-time">#{{ t.id }}</td>
            <td>
              <span class="b-cell-title">{{ t.deviceName }}</span>
              <span class="b-cell-sub">{{ t.deviceId }}</span>
            </td>
            <td>{{ t.firmwareVersion }}</td>
            <td>
              <div class="ota-progress">
                <div class="b-progress" :class="t.status === 'failed' ? 'is-red' : t.status === 'running' ? 'is-yellow' : ''">
                  <i :style="{ width: `${t.progress ?? 0}%` }"></i>
                </div>
                <span>{{ t.progress ?? 0 }}%</span>
              </div>
            </td>
            <td>
              <span class="b-tag" :class="statusTone(t.status)">{{ statusLabel(t.status) }}</span>
            </td>
            <td class="b-time">{{ fmtTime(t.updatedAt) }}</td>
            <td class="ota-ops" @click.stop>
              <button
                v-if="t.status === 'running' || t.status === 'pending'"
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                title="取消"
                aria-label="取消"
                @click="cancelTask(t)"
              ><X :size="13" aria-hidden="true" /></button>
              <button
                v-if="t.status === 'failed'"
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                title="重试"
                aria-label="重试"
                @click="retryTask(t)"
              ><RefreshCcw :size="13" aria-hidden="true" /></button>
              <button
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                title="详情"
                aria-label="详情"
                @click="openDetail(t)"
              ><GitBranch :size="13" aria-hidden="true" /></button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="b-sec-f">
      <span v-if="activeTab === 'firmware'">共 {{ firmwareList.length }} 个固件包</span>
      <span v-else>共 {{ filteredTasks.length }} 条 · 全部 {{ taskList.length }} 条</span>
      <span>支持断网续传 / 失败回滚</span>
    </footer>

    <!-- 上传固件弹窗 -->
    <Teleport to="body">
      <div v-if="uploadDialog" class="b-modal-mask" @click.self="uploadDialog = false">
        <div class="b-modal ota-dialog" role="dialog" aria-modal="true" aria-labelledby="ota-up-title">
          <div class="b-modal-h" id="ota-up-title">上传固件包</div>
          <div class="b-modal-b ota-form">
            <div
              class="ota-drop"
              :class="{ 'is-drag': uploadForm.dragging }"
              @dragover.prevent="uploadForm.dragging = true"
              @dragleave="uploadForm.dragging = false"
              @drop="handleDrop"
            >
              <Upload :size="20" aria-hidden="true" />
              <p v-if="!uploadForm.fileName">将固件文件拖拽到此处，或点击下方按钮选择</p>
              <p v-else>
                已选择：<strong>{{ uploadForm.fileName }}</strong>
                <small>({{ formatSize(uploadForm.fileSize) }})</small>
              </p>
              <input id="fw-file" type="file" accept=".bin,.img,.fw,.zip" hidden @change="handleFilePick" />
              <label for="fw-file" class="b-btn is-sm">选择文件</label>
            </div>
            <div class="ota-form-row">
              <label class="b-field">
                <span class="b-field-k">版本号</span>
                <input v-model="uploadForm.version" class="b-input" placeholder="例如 v2.4.2" />
              </label>
              <label class="b-field">
                <span class="b-field-k">适配设备类型</span>
                <select v-model="uploadForm.deviceType" class="b-select">
                  <option v-for="o in deviceTypeOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
                </select>
              </label>
            </div>
            <label class="b-field">
              <span class="b-field-k">备注</span>
              <textarea v-model="uploadForm.remark" class="b-input" rows="2" placeholder="本次升级要点说明（可选）"></textarea>
            </label>
          </div>
          <div class="b-modal-f">
            <button type="button" class="b-btn" @click="uploadDialog = false">取消</button>
            <button type="button" class="b-btn is-primary" @click="submitUpload">上传并入库</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 新建批量升级弹窗 -->
    <Teleport to="body">
      <div v-if="newTaskDialog" class="b-modal-mask" @click.self="newTaskDialog = false">
        <div class="b-modal ota-dialog ota-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="ota-new-title">
          <div class="b-modal-h" id="ota-new-title">新建批量升级任务</div>
          <div class="b-modal-b ota-form">
            <label class="b-field">
              <span class="b-field-k">固件版本</span>
              <select v-model="newTaskForm.firmwareId" class="b-select">
                <option value="" disabled>请选择</option>
                <option v-for="fw in firmwareList" :key="fw.id" :value="fw.id">
                  {{ fw.version }}（{{ deviceTypeLabel(fw.deviceType) }}）
                </option>
              </select>
            </label>

            <div class="ota-picker">
              <div class="ota-picker-h">
                目标设备
                <span>{{ newTaskForm.deviceIds.length }} / {{ deviceOptions.length }}</span>
              </div>
              <div v-if="!deviceOptions.length" class="ota-picker-empty">暂无可选设备（请确认设备数据是否已加载）</div>
              <ul v-else class="ota-picker-list">
                <li v-for="d in deviceOptions" :key="d.id">
                  <label class="ota-check">
                    <input type="checkbox" :checked="isDeviceSelected(d.id)" @change="toggleDevice(d.id)" />
                    <span class="ota-check-name">{{ d.name }}</span>
                    <small>{{ d.id }}</small>
                  </label>
                </li>
              </ul>
            </div>

            <div class="ota-switches">
              <label class="ota-check">
                <input type="checkbox" v-model="newTaskForm.resumeOnReconnect" />
                <span>断网续传（设备离线时缓存包，恢复后自动续传）</span>
              </label>
              <label class="ota-check">
                <input type="checkbox" v-model="newTaskForm.rollbackOnFailure" />
                <span>失败回滚（校验/写入失败时自动回滚到原版本）</span>
              </label>
            </div>
          </div>
          <div class="b-modal-f">
            <button type="button" class="b-btn" @click="newTaskDialog = false">取消</button>
            <button type="button" class="b-btn is-primary" @click="submitNewTask">下发升级</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 任务详情抽屉 -->
    <Teleport to="body">
      <div v-if="detailDrawer" class="ota-drawer-mask" @click.self="detailDrawer = false">
        <aside class="ota-drawer" role="complementary" aria-label="升级任务详情">
          <header class="b-sec-h ota-drawer-h">
            升级任务详情
            <span class="d">{{ detailTask ? detailTask.firmwareVersion : '' }}</span>
            <span class="act">
              <button
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                title="关闭升级任务详情抽屉"
                aria-label="关闭升级任务详情抽屉"
                @click="detailDrawer = false"
              ><X :size="14" aria-hidden="true" /></button>
            </span>
          </header>
          <div v-if="detailTask" class="ota-drawer-body">
            <dl class="b-kv">
              <div><dt>任务 ID</dt><dd>#{{ detailTask.id }}</dd></div>
              <div><dt>固件版本</dt><dd>{{ detailTask.firmwareVersion }}</dd></div>
              <div class="is-wide"><dt>目标设备</dt><dd>{{ detailTask.deviceName }}（{{ detailTask.deviceId }}）</dd></div>
              <div>
                <dt>状态</dt>
                <dd><span class="b-tag" :class="statusTone(detailTask.status)">{{ statusLabel(detailTask.status) }}</span></dd>
              </div>
            </dl>

            <h3 class="ota-h">执行步骤</h3>
            <ol class="ota-steps">
              <li v-for="(s, i) in detailSteps" :key="s.id" :class="{ 'is-done': s.done }">
                <span class="ota-step-i">{{ i + 1 }}</span>
                <span class="ota-step-main">
                  <strong>{{ s.label }}</strong>
                  <small>{{ s.at || '等待执行' }}</small>
                </span>
                <span v-if="s.done" class="b-tag is-green">已完成</span>
              </li>
            </ol>

            <template v-if="detailTask.errorLog">
              <h3 class="ota-h">错误日志</h3>
              <pre class="ota-log">{{ detailTask.errorLog }}</pre>
            </template>
          </div>
        </aside>
      </div>
    </Teleport>

    <ConfirmDialog ref="confirmDialogRef" />
  </div>
</template>

<style scoped>
.ota-ops {
  white-space: nowrap;
  text-align: right;
}

.ota-ver {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.ota-type {
  font-size: 12px;
  color: var(--dg-ink-2);
}

.ota-danger:hover {
  color: var(--dg-red-bright) !important;
  background: var(--dg-red-soft) !important;
}

.ota-progress {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 36px;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--dg-ink-3);
}

.ota-dialog {
  width: min(500px, 100%);
}

.ota-dialog--wide {
  width: min(600px, 100%);
}

.ota-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ota-form-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 14px;
}

.ota-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 18px 12px;
  border: 1px dashed var(--dg-line-strong);
  border-radius: 4px;
  background: var(--dg-surface-2);
  color: var(--dg-ink-3);
  font-size: 12px;
  text-align: center;
}

.ota-drop.is-drag,
.ota-drop:hover {
  border-color: var(--dg-green-line);
  background: var(--dg-green-tint);
}

.ota-drop p {
  margin: 0;
}

.ota-drop strong {
  color: var(--dg-ink-1);
}

.ota-drop small {
  margin-left: 4px;
  color: var(--dg-ink-4);
}

.ota-picker {
  border: 1px solid var(--dg-line);
  border-radius: 4px;
  overflow: hidden;
}

.ota-picker-h {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--dg-line);
  font-size: 12px;
  color: var(--dg-ink-2);
}

.ota-picker-h span {
  font-variant-numeric: tabular-nums;
  color: var(--dg-ink-3);
}

.ota-picker-empty {
  padding: 16px 10px;
  font-size: 12px;
  color: var(--dg-ink-4);
  text-align: center;
}

.ota-picker-list {
  max-height: 180px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow: auto;
}

.ota-picker-list li + li {
  border-top: 1px solid var(--dg-line-soft);
}

.ota-check {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  font-size: 12.5px;
  color: var(--dg-ink-1);
  cursor: pointer;
}

.ota-check input {
  accent-color: var(--dg-green-400);
}

.ota-check-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ota-check small {
  color: var(--dg-ink-4);
  font-size: 11px;
}

.ota-switches {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  color: var(--dg-ink-2);
}

.ota-switches .ota-check {
  padding: 4px 0;
}

.ota-drawer-mask {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  justify-content: flex-end;
  background: rgb(3 5 4 / 62%);
}

.ota-drawer {
  display: flex;
  flex-direction: column;
  width: min(440px, 100vw);
  height: 100%;
  background: var(--dg-surface);
  border-left: 1px solid var(--dg-line-strong);
  box-shadow: -18px 0 48px rgb(0 0 0 / 55%);
}

.ota-drawer-h {
  height: 46px;
}

.ota-drawer-body {
  flex: 1;
  min-height: 0;
  padding: 14px 18px 20px;
  overflow: auto;
}

.ota-h {
  margin: 18px 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dg-ink-2);
}

.ota-steps {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ota-steps li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  border-bottom: 1px solid var(--dg-line-soft);
  font-size: 12.5px;
  color: var(--dg-ink-3);
}

.ota-step-i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 1px solid var(--dg-line-strong);
  border-radius: 50%;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  flex: none;
}

.ota-step-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.ota-step-main strong {
  font-weight: 500;
  color: var(--dg-ink-2);
}

.ota-step-main small {
  font-size: 11px;
  color: var(--dg-ink-4);
  font-variant-numeric: tabular-nums;
}

.ota-steps li.is-done .ota-step-i {
  border-color: var(--dg-green-line);
  color: var(--dg-green-300);
}

.ota-steps li.is-done .ota-step-main strong {
  color: var(--dg-ink-1);
}

.ota-log {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--dg-line);
  border-radius: 4px;
  background: var(--dg-surface-2);
  color: #ff8f8f;
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
