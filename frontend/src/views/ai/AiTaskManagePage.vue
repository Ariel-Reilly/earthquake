<script setup>
/**
 * AI 巡检任务管理（独立页面 /dashboard/ai-tasks）。
 *
 * 角色：AI 工程师 / 值班员
 * 编排 AI 自动巡查节奏 —— 周期调度 / 事件触发；启动后将持续 7x24h 无人值守。
 */
import { computed, onMounted, reactive, ref } from "vue"
import ConfirmDialog from '../../components/common/ConfirmDialog.vue'
import SkeletonList from '../../components/common/SkeletonList.vue'
import { useRouter } from "vue-router"
import {
  CalendarDays,
  Cpu,
  Edit,
  Loader2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  Zap,
} from 'lucide-vue-next'
import { dashboardApi } from "../../services/dashboardApi"
import { getAuthUser, hasPermission } from "../../stores/auth"
import AiHealthBadge from "../../components/AiHealthBadge.vue"

const props = defineProps({
  searchTerm: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
})
const emit = defineEmits(["notify"])
const confirmDialogRef = ref(null)

const router = useRouter()
const operator = getAuthUser() ?? { name: "李晨曦", role: "admin" }

const loading = ref(false)
const saving = ref(false)
const tasks = ref({ list: [], total: 0 })
const filter = reactive({ keyword: "", trigger: "", status: "" })

const createDialog = ref(false)
const newTask = reactive({
  name: "",
  scope: "",
  cron: "0 * * * *",
  trigger: "cron",
  enabled: true,
  description: "",
  modelId: "yolov8",
})

const triggerOptions = [
  { id: "cron", label: "周期调度", icon: CalendarDays, color: "#6f9e7f", ink: "var(--c-brand-ink)",
    desc: "按 cron 表达式自动执行（如每小时、每天凌晨、每周一）" },
  { id: "event-earthquake", label: "地震触发", icon: Zap, color: "#c7553b", ink: "var(--c-danger-ink)",
    desc: "USGS / 中国地震台网发布 M≥3.0 地震后立即启动" },
  { id: "event-rain", label: "暴雨触发", icon: Cpu, color: "#6f9e7f", ink: "var(--c-brand-ink)",
    desc: "区域内 24h 累计降水 ≥ 50mm 后立即启动" },
  { id: "event-device", label: "设备告警", icon: Radio, color: "#9b761e", ink: "var(--c-warning-ink)",
    desc: "监测设备离线 / 数据异常时触发紧急巡查" },
]

const cronPresets = [
  { id: "0 * * * *", label: "每小时" },
  { id: "0 0 * * *", label: "每天 0 点" },
  { id: "0 */6 * * *", label: "每 6 小时" },
  { id: "0 8 * * 1", label: "每周一 8 点" },
]

const filteredTasks = computed(() => {
  let list = tasks.value.list ?? []
  if (filter.trigger) list = list.filter((t) => (t.trigger ?? "cron") === filter.trigger)
  if (filter.status) list = list.filter((t) => t.status === filter.status)
  if (filter.keyword.trim()) {
    const k = filter.keyword.trim().toLowerCase()
    list = list.filter(
      (t) => (t.name ?? "").toLowerCase().includes(k) ||
             (t.scope ?? "").toLowerCase().includes(k),
    )
  }
  return list
})

async function loadTasks() {
  loading.value = true
  try {
    const data = await dashboardApi.getTasks({ page: 1, size: 50 })
    tasks.value = data ?? { list: [], total: 0 }
  } catch (e) {
    emit("notify", e.message ?? "加载任务失败")
  } finally {
    loading.value = false
  }
}

function openCreate() {
  Object.assign(newTask, {
    name: "",
    scope: "全部灾害点",
    cron: "0 * * * *",
    trigger: "cron",
    enabled: true,
    description: "",
    modelId: "yolov8",
  })
  createDialog.value = true
}

async function save() {
  if (!newTask.name.trim()) return emit("notify", "请输入任务名称")
  saving.value = true
  try {
    await dashboardApi.createTask({
      name: newTask.name,
      scope: newTask.scope,
      cron: newTask.cron,
      trigger: newTask.trigger,
      enabled: newTask.enabled,
      description: newTask.description,
      modelId: newTask.modelId,
      owner: operator.name,
    })
    emit("notify", "任务创建成功，下次调度周期将自动执行")
    createDialog.value = false
    await loadTasks()
  } catch (e) {
    emit("notify", e.message ?? "创建失败")
  } finally {
    saving.value = false
  }
}

async function toggleStatus(task) {
  const next = task.status === "运行中" ? "已暂停" : "运行中"
  try {
    await dashboardApi.updateTaskStatus(task.id, next)
    task.status = next
    emit("notify", `任务已${next}`)
  } catch (e) {
    emit("notify", e.message ?? "操作失败")
  }
}

async function runNow(task) {
  try {
    await dashboardApi.updateTaskStatus(task.id, "运行中")
    task.status = "运行中"
    emit("notify", `已触发立即执行：${task.name}`)
  } catch (e) {
    emit("notify", e.message ?? "触发失败")
  }
}

async function remove(task) {
  const ok = await confirmDialogRef.value?.show({
    title: '确认操作',
    message: `确认删除任务「${task.name}」？`,
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  try {
    await dashboardApi.deleteTask(task.id)
    emit("notify", "任务已删除")
    await loadTasks()
  } catch (e) {
    emit("notify", e.message ?? "删除失败")
  }
}

function openDetail(task) {
  router.push(`/dashboard/ai-tasks/${task.id}`)
}

function triggerLabel(t) {
  const item = triggerOptions.find((o) => o.id === (t.trigger ?? "cron"))
  return item ? item.label : "周期调度"
}

function triggerColor(t) {
  const item = triggerOptions.find((o) => o.id === (t.trigger ?? "cron"))
  return item ? item.color : "#6f9e7f"
}

// tag 文字用语义 ink 色（双主题达标），装饰色仍走 triggerColor
function triggerInk(t) {
  const item = triggerOptions.find((o) => o.id === (t.trigger ?? "cron"))
  return item ? item.ink : "var(--c-brand-ink)"
}

/** 触发方式 / 状态 → .b-tag 语义色（参考稿纯文字，不做底块） */
function triggerTone(id) {
  if (id === 'event-earthquake') return 'is-red'
  if (id === 'event-rain' || id === 'event-device') return 'is-yellow'
  return 'is-green'
}

function triggerDot(id) {
  const t = triggerTone(id)
  return t === 'is-red' ? 'is-red' : t === 'is-yellow' ? 'is-yellow' : ''
}

function statusTone(status) {
  const t = String(status ?? '')
  if (t.includes('失败')) return 'is-red'
  if (t.includes('运行') || t.includes('完成')) return 'is-green'
  if (t.includes('待') || t.includes('执行中')) return 'is-yellow'
  return 'is-muted'
}

function statusBar(status) {
  const t = statusTone(status)
  if (t === 'is-red') return 'is-red'
  if (t === 'is-yellow') return 'is-yellow'
  if (t === 'is-muted') return ''
  return 'is-green'
}

function statusColor(s) {
  return ({
    "运行中": "#6f9e7f",
    "已暂停": "#9aab9f",
    "已停止": "#76847a",
    "执行失败": "#c7553b",
  })[s] ?? "#2c7a3f"
}

const has = (perm) => hasPermission(operator.role, perm)

onMounted(() => loadTasks())
</script>

<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>AI 巡检任务</h1>
      <span class="b-head-meta">
        共 {{ tasks.total ?? filteredTasks.length }} 个任务 · 当前筛选 {{ filteredTasks.length }} 个
      </span>
      <div class="b-head-actions">
        <AiHealthBadge />
        <button v-if="has('ai:task:create')" type="button" class="b-btn is-primary" @click="openCreate">
          <Plus :size="14" aria-hidden="true" />新建任务
        </button>
      </div>
    </header>

    <div class="b-strip at-triggers" role="group" aria-label="按触发方式新建任务">
      <button
        v-for="opt in triggerOptions"
        :key="opt.id"
        type="button"
        class="b-stat at-trigger"
        @click="newTask.trigger = opt.id; openCreate()"
      >
        <div class="b-stat-k">
          <i :class="triggerDot(opt.id)" aria-hidden="true"></i>
          <component :is="opt.icon" :size="12" aria-hidden="true" />{{ opt.label }}
        </div>
        <div class="b-stat-f at-trigger-desc">{{ opt.desc }}</div>
      </button>
    </div>

    <div class="b-bar">
      <label class="b-search at-search">
        <Search :size="14" aria-hidden="true" />
        <input v-model="filter.keyword" class="b-input" placeholder="搜索任务名 / 范围" />
      </label>
      <select v-model="filter.trigger" class="b-select" aria-label="按触发方式筛选">
        <option value="">全部触发方式</option>
        <option v-for="opt in triggerOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
      </select>
      <select v-model="filter.status" class="b-select" aria-label="按任务状态筛选">
        <option value="">全部状态</option>
        <option value="运行中">运行中</option>
        <option value="已暂停">已暂停</option>
        <option value="执行失败">执行失败</option>
      </select>
      <span class="b-bar-spacer" aria-hidden="true"></span>
      <button type="button" class="b-btn is-sm" :disabled="loading" @click="loadTasks">
        <RefreshCw :size="13" :class="{ spin: loading }" aria-hidden="true" />刷新
      </button>
    </div>

    <div class="b-table-wrap">
      <div v-if="loading" class="b-empty">正在加载任务…</div>
      <div v-else-if="filteredTasks.length === 0" class="b-empty">暂无任务</div>
      <table v-else class="b-table">
        <thead>
          <tr>
            <th>任务名</th>
            <th style="width: 112px">触发方式</th>
            <th style="width: 120px">执行周期</th>
            <th style="width: 88px">状态</th>
            <th style="width: 150px">最近执行</th>
            <th style="width: 96px">负责人</th>
            <th class="at-ops">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in filteredTasks" :key="t.id" @click="openDetail(t)">
            <td>
              <span class="b-cell-main">
                <i class="b-bar-mark" :class="statusBar(t.status)" aria-hidden="true"></i>
                <span>
                  <span class="b-cell-title">{{ t.name }}</span>
                  <span v-if="t.description" class="b-cell-sub">{{ t.description }}</span>
                </span>
              </span>
            </td>
            <td><span class="b-tag" :class="triggerTone(t.trigger)">{{ triggerLabel(t) }}</span></td>
            <td class="b-time">{{ t.cron ?? '—' }}</td>
            <td><span class="b-tag" :class="statusTone(t.status)">{{ t.status }}</span></td>
            <td class="b-time">{{ t.lastRunAt || '—' }}</td>
            <td class="b-muted">{{ t.owner ?? '—' }}</td>
            <td class="at-ops" @click.stop>
              <button v-if="has('ai:task:edit')" type="button" class="b-btn is-ghost is-icon is-sm" title="立即执行" aria-label="立即执行" @click="runNow(t)">
                <Play :size="13" aria-hidden="true" />
              </button>
              <button v-if="has('ai:task:edit')" type="button" class="b-btn is-ghost is-icon is-sm" :title="t.status === '运行中' ? '暂停' : '启动'" :aria-label="t.status === '运行中' ? '暂停' : '启动'" @click="toggleStatus(t)">
                <Pause v-if="t.status === '运行中'" :size="13" aria-hidden="true" />
                <Play v-else :size="13" aria-hidden="true" />
              </button>
              <button v-if="has('ai:task:edit')" type="button" class="b-btn is-ghost is-icon is-sm" title="查看详情" aria-label="查看详情" @click="openDetail(t)">
                <Edit :size="13" aria-hidden="true" />
              </button>
              <button v-if="has('ai:task:delete')" type="button" class="b-btn is-ghost is-icon is-sm at-danger" title="删除" aria-label="删除" @click="remove(t)">
                <Trash2 :size="13" aria-hidden="true" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Teleport to="body">
      <div v-if="createDialog" class="b-modal-mask" @click.self="createDialog = false">
        <div class="b-modal at-dialog" role="dialog" aria-modal="true" aria-labelledby="at-new-title">
          <div class="b-modal-h" id="at-new-title">新建 AI 巡检任务</div>
          <div class="b-modal-b at-form">
            <label class="b-field">
              <span class="b-field-k">任务名称</span>
              <input v-model="newTask.name" class="b-input" placeholder="如：雨后重点灾害点巡查" />
            </label>
            <label class="b-field">
              <span class="b-field-k">巡查范围</span>
              <input v-model="newTask.scope" class="b-input" placeholder="如：龙安镇高风险灾害点" />
            </label>
            <label class="b-field">
              <span class="b-field-k">触发方式</span>
              <select v-model="newTask.trigger" class="b-select">
                <option v-for="opt in triggerOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
              </select>
            </label>
            <div v-if="newTask.trigger === 'cron'" class="at-cron">
              <label class="b-field">
                <span class="b-field-k">执行周期（Cron）</span>
                <input v-model="newTask.cron" class="b-input" />
              </label>
              <div class="at-presets">
                <button v-for="p in cronPresets" :key="p.id" type="button" class="b-tab" :class="{ 'is-active': newTask.cron === p.id }" @click="newTask.cron = p.id">
                  {{ p.label }}
                </button>
              </div>
            </div>
            <label class="b-field">
              <span class="b-field-k">使用模型</span>
              <select v-model="newTask.modelId" class="b-select">
                <option value="yolov8">YOLOv8（目标检测）</option>
                <option value="lstm">LSTM（形变预测）</option>
                <option value="xgboost">XGBoost（风险评分）</option>
                <option value="ensemble">模型融合（综合研判）</option>
              </select>
            </label>
            <label class="b-field">
              <span class="b-field-k">备注</span>
              <textarea v-model="newTask.description" class="b-input" rows="2" placeholder="可选"></textarea>
            </label>
            <label class="at-check">
              <input type="checkbox" v-model="newTask.enabled" />创建后立即启用
            </label>
          </div>
          <div class="b-modal-f">
            <button type="button" class="b-btn" @click="createDialog = false">取消</button>
            <button type="button" class="b-btn is-primary" :disabled="saving" @click="save">
              <Loader2 v-if="saving" :size="14" class="spin" aria-hidden="true" />创建
            </button>
          </div>
        </div>
      </div>
    </Teleport>
    <ConfirmDialog ref="confirmDialogRef" />
  </div>
</template>

<style scoped>
.at-triggers {
  grid-auto-columns: minmax(0, 1fr);
}

.at-trigger {
  border: 0;
  border-radius: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.at-trigger:hover {
  background: rgb(255 255 255 / 4%);
}

.at-trigger .b-stat-k {
  color: var(--dg-ink-1);
}

.at-trigger-desc {
  white-space: normal;
  line-height: 1.5;
}

.at-search {
  flex: 1;
  max-width: 280px;
}

.at-ops {
  white-space: nowrap;
  text-align: right;
}

.at-danger:hover {
  color: var(--dg-red-bright) !important;
  background: var(--dg-red-soft) !important;
}

.at-dialog {
  width: min(520px, 100%);
}

.at-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.at-cron {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.at-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.at-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--dg-ink-2);
  cursor: pointer;
}

.at-check input {
  accent-color: var(--dg-green-400);
}

.spin {
  animation: at-rotate 1s linear infinite;
}

@keyframes at-rotate {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
