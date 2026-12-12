<script setup>
/**
 * 我的工作台（B1 改造，2026-12-12）
 *
 * 版式继承 REFERENCE-PATTERN.md：左侧身份栏承担「我是谁 / 我的计数 / 快捷入口」，
 * 右侧依次是深绿摘要条、待办状态主角图、今日/本周概况（字段瓦片）、我的队列。
 *
 * 本轮两件事：
 *   1. 材质预算 M2 ≤ 3：身份栏（1）+ 概况（1）+ 队列（1）。
 *      原「今日任务」是第 4 张 `.ref-panel`，现并入「我的队列」第二段——行结构与信息不变，
 *      少的只是那张白卡的材质（腾出的预算给主角图，主角图本身无材质）。
 *   2. 主角图从「无」变成 HeroChart「待办状态」：真库只有 PENDING 一类 → 单值大字；
 *      demo 库四类（PENDING/COMPLETED/CANCELLED/OVERDUE）→ 自动升级分类条。
 *      形态由 `utils/heroForm.js` 按量级判定，页面不写死「这一页是饼图还是单值」。
 *
 * 数据口径不变：
 *   - /api/tasks         → 今日 / 本周任务与完成率（首屏 200 条内）
 *   - /api/todo/summary  → 待确认、待审批、待处理预警、进行中应急
 *   - /api/todo/status-stats → 待办状态全量分布（主角图专用，后端 GROUP BY）
 * 未加载成功时统一显示 “—”，不把 0 当真实业务结果。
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
import { formatClockText } from '../../utils/dateText'
import HeroChart from '../../components/chart/HeroChart.vue'
import { statusCategoryCount, toTodoStatusSeries } from '../../utils/b1HeroSeries'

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
/** 待办状态全量分布（主角图数据源）：null = 没取到，{} = 真库为空 */
const todoStatus = ref(null)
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

/**
 * 主角图数据：`byStatus` 原样搬运，只做中文标签映射。
 * 真库（只有 PENDING）→ 1 类 → HeroChart 落 single；demo 四类 → bar。
 */
const todoSeries = computed(() => toTodoStatusSeries(todoStatus.value?.byStatus ?? {}))
const todoPendingCount = computed(() => {
  const series = todoSeries.value
  return series.reduce((sum, item) => sum + item.value, 0)
})
const todoSummary = computed(() => {
  const series = todoSeries.value
  if (series.length === 0) {
    return ''
  }
  if (series.length === 1) {
    return `${series[0].label} · 清单内共 ${todoPendingCount.value} 项`
  }
  const categories = statusCategoryCount(todoStatus.value?.byStatus ?? {})
  return `${categories} 类状态 · 共 ${todoPendingCount.value} 项`
})

/**
 * 标题写「我的待办清单」而不是「待办状态分布」：
 * 摘要条的「待我处理」是跨模块计数（确认+审批+预警+应急），这张图数是 user_todo 清单，
 * 两个口径不同。标题把范围写明，避免读者把 6 项和 40 项当成同一件事。
 */
const TODO_CHART_TITLE = '我的待办清单'
const todoChartTitle = computed(() => TODO_CHART_TITLE)

/** 拉取工作台数据：任务、待办汇总、待办状态分布并行；任一失败都降级为 “—” 并提示。 */
async function loadData() {
  loading.value = true
  loadError.value = ''
  try {
    const [taskData, todoData, statusData] = await Promise.all([
      dashboardApi.getTasks({ page: 1, size: 200 }).catch(() => null),
      dashboardApi.getTodoSummary().catch(() => null),
      dashboardApi.getTodoStatusStats().catch(() => null),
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
    todoStatus.value = statusData && typeof statusData === 'object' ? statusData : null
    dataLoaded.value = Boolean(taskData) || Boolean(todoData) || Boolean(statusData)
    if (!taskData && !todoData && !statusData) {
      loadError.value = '工作台数据加载失败：后端服务不可用或当前账号无权限'
    } else {
      lastUpdated.value = formatClockText(new Date())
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
  <!-- §13 视口锁定：页头 + 身份栏不动，右列是唯一滚动层 -->
  <div class="page-shell ref-workspace">
    <header class="ref-pagehead">
      <h1 class="ref-pagehead__title">我的工作台</h1>
      <div class="ref-pagehead__tools">
        <button type="button" class="ref-link" :disabled="loading" @click="loadData">
          <RefreshCw :size="13" aria-hidden="true" />
          {{ loading ? '刷新中' : '刷新' }}
        </button>
      </div>
    </header>

    <!-- ═══ 左：身份栏（我是谁 / 我的计数 / 快捷入口）═══ M2 #1 -->
    <aside class="ref-rail" data-tier="m2" aria-label="值守身份与快捷入口">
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

    <!-- ═══ 右：摘要条 + 主角图 + 概况 + 队列（唯一滚动层）═══ -->
    <div class="ref-workspace__main dg-scroll" data-scroll="main">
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

      <!-- 主角图：待办状态。无 panel / 无 data-tier / 无材质，直接画在页面底色上；
           形态由 HeroChart 按量级自动选（空态 / 单值 / 分类条），页面不写死图表类型 -->
      <HeroChart
        :series="todoSeries"
        :title="todoChartTitle"
        :summary="todoSummary"
        :aria-label="'待办状态分布'"
        value-suffix="项"
        empty-text="当前没有待办"
      />

      <!-- M2 #2：概况瓦片 -->
      <section class="ref-panel" data-tier="m2">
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

      <!-- M2 #3：我的队列（原「待我处理」+「今日任务」两张卡合并为一张，第二段是任务明细） -->
      <section class="ref-panel" data-tier="m2">
        <div class="ref-panel__head ref-queue-header">
          <h2 class="ref-panel__title">我的队列</h2>
          <span class="ref-count">{{ dataLoaded ? `${pendingTotal} 项` : '—' }}</span>
        </div>

        <div class="ref-subhead">
          <span>待我处理</span>
          <span class="ref-row__meta">确认 / 审批 / 预警 / 应急</span>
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

        <div class="ref-subhead ref-subhead--split">
          <span>{{ range === 'today' ? '今日任务' : '本周任务' }}</span>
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
/* ═══ §13 视口锁定：页头 + 身份栏不动，右列滚动 ═══
   .page-shell 提供高度容器（同设备页），这里把它的 flex 布局改成两列网格：
   页头跨两列，第二行左栏身份卡 / 右栏滚动区。 */
.page-shell.ref-workspace {
  display: grid;
  grid-template-columns: minmax(248px, 300px) minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: var(--space-md);
  align-items: stretch;
  block-size: 100%;
  min-block-size: 0;
  overflow: hidden;
  container-type: size;
  container-name: page;
}

.ref-pagehead {
  grid-column: 1 / -1;
}

.ref-rail {
  align-self: stretch;
  min-block-size: 0;
  overflow: hidden;
}

.ref-workspace__main {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  min-width: 0;
  min-block-size: 0;
  overflow: hidden auto;
}

/* 滚动列的每个子块都按内容定高（flex-shrink: 0）。
   默认 `flex: 0 1 auto` 会让摘要条被压到 32px（只剩一行），
   文字被 overflow:hidden 裁掉——1440 实测 scrollHeight 76 / clientHeight 32。 */
.ref-workspace__main > * {
  flex: 0 0 auto;
}

/* 队列段头 sticky：滚到这一段时标题留在滚动层顶部（§13 滚动契约，类名含 header 便于闸门识别）。
   概况段的段头不 sticky —— 一屏里只允许一个吸顶标题，否则两段会叠在一起。 */
.ref-queue-header {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky, 20);
  background: var(--color-card);
}

/* 队列第二段的段头：与上一段用 1px 分隔线断开，不再另起一张卡 */
.ref-subhead {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-top: var(--space-md);
  padding-top: var(--space-md);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  letter-spacing: 0.06em;
  border-top: 1px solid var(--color-border);
}

.ref-subhead--split {
  margin-top: var(--space-lg);
}

.ref-row__meta {
  font-variant-numeric: tabular-nums;
}

@media (width <= 1180px) {
  .page-shell.ref-workspace {
    grid-template-columns: minmax(228px, 260px) minmax(0, 1fr);
  }
}

/* ≤900：解锁锁定，恢复整页滚动（触屏需要地址栏收起/展开时整页跟随） */
@media (width <= 900px) {
  .page-shell.ref-workspace {
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
    block-size: auto;
    min-block-size: 100dvh;
    overflow: visible;
  }

  .ref-rail,
  .ref-workspace__main {
    overflow: visible;
  }

  .ref-panel__head {
    position: static;
  }

  .ref-queue-header {
    position: static;
  }

  .ref-summary__value {
    font-size: var(--text-2xl);
  }
}
</style>
