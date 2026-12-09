<script setup>
/**
 * 我的工作台（参考版式）
 *
 * 版式来自 REFERENCE-PATTERN.md：左侧身份栏承担「我是谁 / 我的计数 / 快捷入口」，
 * 右侧依次是深绿摘要条、今日/本周概况（字段瓦片）、待我处理（列表行）、今日任务。
 * 本页只做视觉与信息组织，数据口径不变：
 *   - /api/tasks            → 今日任务 / 已完成 / 本周任务
 *   - /api/todo/summary     → 待确认、待审批、待处理预警、进行中应急
 *
 * 不写死任何示例数据：未加载成功时统一显示 “—”，避免把 0 当成真实业务结果。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertCircle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Gauge,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Siren,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthRole, getAuthUser, getRoleLabel } from '../../stores/auth'

const router = useRouter()
const emit = defineEmits(['notify'])

const loading = ref(true)
/** 数据是否成功加载过：区分"真实为 0"与"没有拿到数据" */
const dataLoaded = ref(false)
const loadError = ref('')
const tasks = ref([])
const todo = ref({
  confirmation: 0,
  approval: 0,
  pendingWarnings: 0,
  openEmergency: 0,
})
/** 统计范围：今日 / 本周，切换的是同一批任务的两个真实口径 */
const range = ref('today')
/** 最近一次成功刷新时间（HH:mm），未成功加载时为空 */
const lastUpdated = ref('')

const operatorName = computed(() => {
  const user = getAuthUser()
  return user?.name || user?.username || '当前账号'
})
const operatorRole = computed(() => getRoleLabel(getAuthRole()))

/** 解析任务时间（兼容 ISO 与后端格式化字符串），失败返回 null。 */
function toTime(value) {
  if (!value) {
    return null
  }
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}

/** 是否与今天同一天（本地时区）。 */
function isToday(value) {
  const time = toTime(value)
  if (time === null) {
    return false
  }
  const date = new Date(time)
  const now = new Date()
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}

/** 是否在最近 7 天内。 */
function isThisWeek(value) {
  const time = toTime(value)
  if (time === null) {
    return false
  }
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
  return time >= sevenDaysAgo
}

const todayTasks = computed(() =>
  tasks.value.filter((task) => isToday(task.startTime) || isToday(task.dueTime)),
)
const completedToday = computed(
  () => todayTasks.value.filter((task) => task.status === '已完成').length,
)
const weekTasks = computed(() =>
  tasks.value.filter((task) => isThisWeek(task.startTime) || isThisWeek(task.dueTime)),
)
const doneWeek = computed(
  () => weekTasks.value.filter((task) => task.status === '已完成').length,
)

/** 待办总数：四个分类之和，摘要条与左栏共用同一口径。 */
const pendingTotal = computed(
  () =>
    todo.value.confirmation +
    todo.value.approval +
    todo.value.pendingWarnings +
    todo.value.openEmergency,
)

/** 当前范围的任务集合与完成率；无任务时完成率为 null（显示 “—”，不显示 0%）。 */
const rangeTasks = computed(() => (range.value === 'today' ? todayTasks.value : weekTasks.value))
const rangeDone = computed(() => (range.value === 'today' ? completedToday.value : doneWeek.value))
const rangeRate = computed(() => {
  if (!dataLoaded.value || rangeTasks.value.length === 0) {
    return null
  }
  return Math.round((rangeDone.value / rangeTasks.value.length) * 100)
})

/** 字段瓦片：今日/本周两套真实口径，缺失数据统一 “—”。 */
const overviewTiles = computed(() => {
  const loaded = dataLoaded.value
  const isTodayRange = range.value === 'today'
  const total = rangeTasks.value.length
  const done = rangeDone.value
  return [
    {
      key: 'total',
      label: isTodayRange ? '今日任务' : '本周任务',
      value: loaded ? String(total) : '—',
      unit: loaded ? '项' : '',
      note: loaded ? (isTodayRange ? `本周 ${weekTasks.value.length} 项` : `今日 ${todayTasks.value.length} 项`) : '',
      icon: Clock,
      tint: false,
    },
    {
      key: 'done',
      label: isTodayRange ? '今日已完成' : '本周已完成',
      value: loaded ? String(done) : '—',
      unit: loaded ? '项' : '',
      note: loaded ? (isTodayRange ? `本周完成 ${doneWeek.value} 项` : `今日完成 ${completedToday.value} 项`) : '',
      icon: CheckCircle2,
      tint: false,
    },
    {
      key: 'rate',
      label: '完成率',
      value: rangeRate.value === null ? '—' : String(rangeRate.value),
      unit: rangeRate.value === null ? '' : '%',
      note: loaded && total > 0 ? `${done} / ${total}` : '',
      icon: Gauge,
      tint: true,
    },
    {
      key: 'pending',
      label: '待我处理',
      value: loaded ? String(pendingTotal.value) : '—',
      unit: loaded ? '项' : '',
      note: '确认 / 审批 / 预警 / 应急',
      icon: AlertCircle,
      tint: false,
    },
  ]
})

/** 待办四分类：点击直达对应处理页（无待办时仍可进入队列页）。 */
const todoItems = computed(() => [
  {
    key: 'confirmation',
    label: '待确认事件',
    value: todo.value.confirmation,
    path: '/dashboard/confirmation-workbench',
  },
  {
    key: 'approval',
    label: '待审批',
    value: todo.value.approval,
    path: '/dashboard/approvals',
  },
  {
    key: 'warnings',
    label: '待处理预警',
    value: todo.value.pendingWarnings,
    path: '/dashboard/warnings',
  },
  {
    key: 'emergency',
    label: '进行中应急',
    value: todo.value.openEmergency,
    path: '/dashboard/emergency',
  },
])

/** 快捷入口：指挥大屏 / 移动端是独立 public 页面，新窗口打开便于演示与投屏。 */
const quickLinks = [
  {
    key: 'screen',
    label: '指挥大屏',
    icon: Monitor,
    open: () => window.open('/screen', '_blank', 'noopener'),
  },
  {
    key: 'mobile',
    label: '移动指挥端',
    icon: Smartphone,
    open: () => window.open('/mobile', '_blank', 'noopener'),
  },
  {
    key: 'warnings',
    label: '预警中心',
    icon: Siren,
    open: () => router.push('/dashboard/warnings'),
  },
  {
    key: 'tasks',
    label: 'AI 巡检任务',
    icon: Bot,
    open: () => router.push('/dashboard/ai-tasks'),
  },
]

/** 拉取工作台数据：任务与待办汇总并行；任一失败都降级为 “—” 并提示。 */
async function loadData() {
  loading.value = true
  loadError.value = ''
  try {
    const [taskData, todoData] = await Promise.all([
      dashboardApi.getTasks({ page: 1, size: 200 }).catch(() => null),
      dashboardApi.getTodoSummary().catch(() => null),
    ])
    tasks.value = taskData?.list ?? taskData?.records ?? []
    if (todoData && typeof todoData === 'object') {
      todo.value = {
        confirmation: Number(todoData.confirmation) || 0,
        approval: Number(todoData.approval) || 0,
        pendingWarnings: Number(todoData.pendingWarnings) || 0,
        openEmergency: Number(todoData.openEmergency) || 0,
      }
    }
    dataLoaded.value = Boolean(taskData) || Boolean(todoData)
    if (!taskData && !todoData) {
      loadError.value = '工作台数据加载失败：后端服务不可用或当前账号无权限'
    } else {
      lastUpdated.value = new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    }
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '工作台数据加载失败'
  } finally {
    loading.value = false
  }
}

/** 点击待办分类：进入对应队列页；路径不可达时提示而不是静默。 */
function openTodo(item) {
  if (!item.path) {
    return
  }
  router.push(item.path).catch((err) => {
    emit('notify', err?.message ?? '页面跳转失败')
  })
}

onMounted(loadData)
</script>

<template>
  <div class="ref-workspace">
    <header class="ref-pagehead">
      <h1 class="ref-pagehead__title">我的工作台</h1>
      <div class="ref-pagehead__tools">
        <button type="button" class="ref-link" :disabled="loading" @click="loadData">
          <RefreshCw :size="13" aria-hidden="true" />
          {{ loading ? '刷新中' : '刷新' }}
        </button>
      </div>
    </header>
    <!-- ═══ 左：身份栏（我是谁 / 我的计数 / 快捷入口）═══ -->
    <aside class="ref-rail" aria-label="值守身份与快捷入口">
      <div class="ref-identity">
        <span class="ref-avatar"><ShieldCheck :size="22" aria-hidden="true" /></span>
        <div class="ref-identity__copy">
          <div class="ref-identity__name">{{ operatorName }}</div>
          <div class="ref-identity__role">{{ operatorRole }}</div>
        </div>
      </div>

      <div class="ref-rule"></div>

      <div class="ref-rail-block">
        <span class="ref-rail-label">待我处理</span>
        <div class="ref-rail-pair">
          <div v-for="item in todoItems" :key="item.key" class="ref-rail-stat">
            <span class="ref-rail-stat__value">{{ dataLoaded ? item.value : '—' }}</span>
            <span class="ref-rail-stat__label">{{ item.label }}</span>
          </div>
        </div>
      </div>

      <div class="ref-rail-block">
        <span class="ref-rail-label">快捷入口</span>
        <div class="ref-pills">
          <button
            v-for="link in quickLinks"
            :key="link.key"
            type="button"
            class="ref-pill"
            @click="link.open"
          >
            <component :is="link.icon" :size="13" aria-hidden="true" />
            {{ link.label }}
          </button>
        </div>
      </div>

      <div class="ref-rail-foot">
        <span class="ref-row__meta">{{ lastUpdated ? `更新于 ${lastUpdated}` : '尚未更新' }}</span>
      </div>
    </aside>

    <!-- ═══ 右：摘要条 + 数据面板 ═══ -->
    <div class="ref-workspace__main">
      <p v-if="loadError" class="ref-alert" role="alert">
        <AlertCircle :size="16" aria-hidden="true" />
        <span>{{ loadError }}</span>
      </p>

      <div class="ref-summary">
        <div class="ref-summary__stat">
          <span class="ref-summary__label">待我处理</span>
          <span class="ref-summary__value">
            {{ dataLoaded ? pendingTotal : '—' }}
            <span v-if="dataLoaded" class="ref-summary__unit">项</span>
          </span>
        </div>
        <div class="ref-summary__divider" aria-hidden="true"></div>
        <div class="ref-summary__stat">
          <span class="ref-summary__label">今日已完成</span>
          <span class="ref-summary__value">
            {{ dataLoaded ? completedToday : '—' }}
            <span class="ref-summary__unit">{{ dataLoaded ? `/ ${todayTasks.length}` : '' }}</span>
          </span>
        </div>
        <div class="ref-summary__spacer" aria-hidden="true"></div>
        <button type="button" class="ref-cta" @click="router.push('/dashboard/warnings')">
          进入预警中心
          <ArrowRight :size="16" aria-hidden="true" />
        </button>
      </div>

      <section class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">{{ range === 'today' ? '今日概况' : '本周概况' }}</h2>
        </div>
        <div class="ref-tabs" role="group" aria-label="统计范围">
          <button
            type="button"
            class="ref-tab"
            :aria-pressed="range === 'today'"
            :class="{ 'is-active': range === 'today' }"
            @click="range = 'today'"
          >
            今日
          </button>
          <button
            type="button"
            class="ref-tab"
            :aria-pressed="range === 'week'"
            :class="{ 'is-active': range === 'week' }"
            @click="range = 'week'"
          >
            本周
          </button>
        </div>

        <div class="ref-tiles">
          <div
            v-for="tile in overviewTiles"
            :key="tile.key"
            class="ref-tile"
            :class="{ 'ref-tile--tint': tile.tint }"
          >
            <div class="ref-tile__head">
              <span class="ref-tile__icon"><component :is="tile.icon" :size="13" aria-hidden="true" /></span>
              <span class="ref-tile__label">{{ tile.label }}</span>
            </div>
            <div class="ref-tile__figure">
              <span class="ref-tile__value">
                {{ tile.value }}<span v-if="tile.unit" class="ref-tile__unit">{{ tile.unit }}</span>
              </span>
              <span v-if="tile.note" class="ref-tile__note">{{ tile.note }}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">待我处理</h2>
          <span class="ref-count">{{ dataLoaded ? `${pendingTotal} 项` : '—' }}</span>
        </div>
        <div class="ref-rows">
          <button
            v-for="item in todoItems"
            :key="item.key"
            type="button"
            class="ref-row ref-row--link"
            @click="openTodo(item)"
          >
            <span class="ref-row__main">
              <span class="ref-row__title">{{ item.label }}</span>
            </span>
            <span class="ref-row__value">{{ dataLoaded ? item.value : '—' }}</span>
            <ArrowRight class="ref-row__arrow" :size="16" aria-hidden="true" />
          </button>
        </div>
      </section>

      <section class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">{{ range === 'today' ? '今日任务' : '本周任务' }}</h2>
          <RouterLink class="ref-link" to="/dashboard/ai-tasks">
            全部任务
            <ArrowRight :size="13" aria-hidden="true" />
          </RouterLink>
        </div>

        <div v-if="rangeTasks.length" class="ref-rows">
          <div v-for="task in rangeTasks" :key="task.id" class="ref-row">
            <span class="ref-row__main">
              <span class="ref-row__title">{{ task.name || task.title || '未命名任务' }}</span>
              <span class="ref-row__meta">
                {{ [task.type, task.owner].filter(Boolean).join(' · ') || '—' }}
              </span>
            </span>
            <span class="ref-tag" :class="{ 'ref-tag--outline': task.status !== '已完成' }">
              {{ task.status || '—' }}
            </span>
            <span class="ref-row__meta">{{ task.due || '—' }}</span>
          </div>
        </div>
        <div v-else class="ref-empty">
          <Clock :size="22" aria-hidden="true" />
          {{ loading ? '加载中' : dataLoaded ? '暂无任务' : '数据不可用' }}
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* 本页只保留无法用全局参考版式层表达的局部微调；圆角/阴影/间距一律走 ref-* 类。 */
.ref-workspace {
  min-height: 100%;
}

.ref-row__meta {
  font-variant-numeric: tabular-nums;
}

@media (width <= 640px) {
  .ref-summary__value {
    font-size: var(--text-2xl);
  }
}
</style>
