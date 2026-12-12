<script setup>
/**
 * 我的工作台（B1 第二轮，2026-12-12）
 *
 * 本轮三件事：
 *   1. **待办口径统一**：全页只有一个「我的待办」总数，来源是 `GET /api/todo/status-stats?scope=mine`
 *      （`user_todo WHERE user_id = 当前登录用户`）。摘要条、主角图标题、左栏分类、队列行
 *      全部落在同一个 `total` 上——上一版摘要条走 `/todo/summary`（跨模块 + 全员），
 *      主角图走全表 `user_todo`，同屏出现「待我处理 6 项」与「清单 40 项」两个数，读者无法判断
 *      哪个才是"我要干的活"。
 *   2. **全表排队量降级为脚注**：`scope=all` 只以一行小字出现在队列卡底部，明确标注「全员排队」，
 *      不进入「我的」清单，也不参与任何主数字。
 *   3. **主角图**：我的待办 N 项 → 按状态分类分布（真库 1 类 → 单值；demo 4 类 → 分类条）。
 *
 * 版式继承 REFERENCE-PATTERN.md：左身份栏（我是谁 / 我的计数 / 快捷入口）+ 右摘要条 + 内容区。
 * §13 视口锁定：页头与身份栏不动，右列是唯一滚动层。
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
import { statusCategoryCount, toTodoStatusSeries, toTodoTypeRows } from '../../utils/b1HeroSeries'

const router = useRouter()
const emit = defineEmits(['notify'])

const loading = ref(true)
/** 数据是否成功加载过：区分"真实为 0"与"没有拿到数据" */
const dataLoaded = ref(false)
const loadError = ref('')
const tasks = ref([])
/** 我的待办（scope=mine）：页面唯一待办数字来源 */
const myTodo = ref(null)
/** 全员排队（scope=all）：只用于底部脚注，不参与主数字 */
const allTodo = ref(null)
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

/** 我的待办总数：摘要条、主角图、左栏都读这一个数（页面唯一）。 */
const myTodoTotal = computed(() => myTodo.value?.total ?? 0)
/** 未闭环 = PENDING + OVERDUE（后端算，前端不重新定义口径）。 */
const myTodoOpen = computed(() => myTodo.value?.open ?? 0)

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
      key: 'open',
      label: '未闭环待办',
      value: loaded ? String(myTodoOpen.value) : '—',
      unit: loaded ? '项' : '',
      note: '状态 待处理 / 已逾期',
      icon: AlertCircle,
      tint: false,
    },
  ]
})

/** 左栏与队列共用：我的待办按类型（数量降序，四类各有入口）。 */
const todoTypeRows = computed(() => toTodoTypeRows(myTodo.value?.byType ?? {}))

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
 * 主角图数据：按状态分布，只搬后端计数。
 * 真库（只有 PENDING）→ 1 类 → HeroChart 落 single；demo 四类 → bar。
 */
const todoSeries = computed(() => toTodoStatusSeries(myTodo.value?.byStatus ?? {}))
const todoSummary = computed(() => {
  const series = todoSeries.value
  if (series.length === 0) {
    return ''
  }
  if (series.length === 1) {
    return `${series[0].label} · 占我的待办全部`
  }
  const categories = statusCategoryCount(myTodo.value?.byStatus ?? {})
  return `${categories} 类状态 · 共 ${myTodoTotal.value} 项`
})
/** 标题里的数字与摘要条同源，保证「两处数字必须相等」。 */
const todoChartTitle = computed(() => `我的待办 ${dataLoaded.value ? myTodoTotal.value : '—'} 项`)

/** 全员排队脚注：只在拿到 all 数据且确实多于「我的」时才显示，避免两行数字打架。 */
const allScopeNote = computed(() => {
  const all = allTodo.value
  if (!all || !dataLoaded.value) return ''
  if (all.total <= myTodoTotal.value) return ''
  return `全员排队 ${all.total} 项 · ${statusCategoryCount(all.byType ?? {})} 类（不在我的清单内）`
})

/** 拉取工作台数据：任务、我的待办、全员排队并行；任一失败都降级为 “—” 并提示。 */
async function loadData() {
  loading.value = true
  loadError.value = ''
  try {
    const [taskData, mine, all] = await Promise.all([
      dashboardApi.getTasks({ page: 1, size: 200 }).catch(() => null),
      dashboardApi.getTodoStatusStats('mine').catch(() => null),
      dashboardApi.getTodoStatusStats('all').catch(() => null),
    ])
    tasks.value = taskData?.list ?? taskData?.records ?? []
    myTodo.value = mine
    allTodo.value = all
    dataLoaded.value = Boolean(taskData) || Boolean(mine)
    if (!taskData && !mine) {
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

/** 点击待办类型：进入对应队列页；路径不可达时提示而不是静默。 */
function openTodo(item) {
  if (!item.path) {
    emit('notify', `「${item.label}」暂未配置处理页`)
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
        <span class="ref-rail-label">我的待办 · 按类型</span>
        <div v-if="todoTypeRows.length" class="ref-rail-pair">
          <button
            v-for="row in todoTypeRows"
            :key="row.key"
            type="button"
            class="ref-rail-stat ref-rail-stat--link"
            @click="openTodo(row)"
          >
            <span class="ref-rail-stat__value">{{ row.value }}</span>
            <span class="ref-rail-stat__label">{{ row.label }}</span>
          </button>
        </div>
        <div v-else class="ref-rail-empty">
          {{ dataLoaded ? '暂无待办' : '—' }}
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
          <span class="ref-summary__label">我的待办</span>
          <span class="ref-summary__value">
            {{ dataLoaded ? myTodoTotal : '—' }}
            <span v-if="dataLoaded" class="ref-summary__unit">项</span>
          </span>
          <span class="ref-summary__note">未闭环 {{ dataLoaded ? myTodoOpen : '—' }} 项</span>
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

      <!-- 主角图：我的待办 → 状态分布。无材质，画在页面底色上；形态由数据量级决定 -->
      <HeroChart
        :series="todoSeries"
        :title="todoChartTitle"
        :summary="todoSummary"
        :aria-label="'我的待办按状态分布'"
        value-suffix="项"
        empty-text="当前账号没有待办；待办由事件确认 / 预警审批 / 应急处置自动派发"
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

      <!-- M2 #3：我的队列（类型行 + 任务明细，同一张卡两段） -->
      <section class="ref-panel" data-tier="m2">
        <div class="ref-panel__head ref-queue-header">
          <h2 class="ref-panel__title">我的队列</h2>
          <span class="ref-count">{{ dataLoaded ? `${myTodoTotal} 项` : '—' }}</span>
        </div>

        <div class="ref-subhead">
          <span>按类型处理</span>
          <span class="ref-row__meta">{{ todoTypeRows.length }} 类</span>
        </div>
        <div v-if="todoTypeRows.length" class="ref-rows">
          <button
            v-for="item in todoTypeRows"
            :key="item.key"
            type="button"
            class="ref-row ref-row--link"
            @click="openTodo(item)"
          >
            <span class="ref-row__main">
              <span class="ref-row__title">{{ item.label }}</span>
            </span>
            <span class="ref-row__value">{{ item.value }}</span>
            <ArrowRight class="ref-row__arrow" :size="16" aria-hidden="true" />
          </button>
        </div>
        <div v-else class="ref-empty">
          <CheckCircle2 :size="22" aria-hidden="true" />
          {{ loading ? '加载中' : dataLoaded ? '当前账号没有待办' : '数据不可用' }}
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

        <!-- 全员排队：次要信息，明确标注范围，不参与上面的任何主数字 -->
        <p v-if="allScopeNote" class="ref-footnote">{{ allScopeNote }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* ═══ §13 视口锁定：页头 + 身份栏不动，右列滚动 ═══ */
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

/* 滚动列的每个子块都按内容定高（flex-shrink: 0），否则摘要条会被压到一行高 */
.ref-workspace__main > * {
  flex: 0 0 auto;
}

/* 队列段头 sticky：滚到这一段时标题留在滚动层顶部（类名含 header，闸门据此识别） */
.ref-queue-header {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky, 20);
  background: var(--color-card);
}

/* 队列第二段的段头：1px 分隔线断开，不再另起一张卡 */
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

/* 摘要条第一格的副标注：未闭环数量（与总数区分开，不与总数抢位置） */
.ref-summary__note {
  display: block;
  margin-top: 2px;
  color: var(--ref-summary-note, rgb(255 255 255 / 62%));
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

/* 左栏分类可点击（原来的 4 个静态数现在有了入口） */
.ref-rail-stat--link {
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  background: none;
  border: 0;
  cursor: pointer;
}

.ref-rail-stat--link:hover .ref-rail-stat__value,
.ref-rail-stat--link:focus-visible .ref-rail-stat__value {
  color: var(--color-primary);
}

.ref-rail-empty {
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}

/* 全员排队脚注：小字、弱色、虚线分隔，明确"不属于我的清单" */
.ref-footnote {
  margin: var(--space-md) 0 0;
  padding-top: var(--space-sm);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  border-top: 1px dashed var(--color-border);
}

.ref-row__meta {
  font-variant-numeric: tabular-nums;
}

@media (width <= 1180px) {
  .page-shell.ref-workspace {
    grid-template-columns: minmax(228px, 260px) minmax(0, 1fr);
  }
}

/* ≤900：解锁锁定，恢复整页滚动 */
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

  .ref-queue-header {
    position: static;
  }

  .ref-summary__value {
    font-size: var(--text-2xl);
  }
}
</style>
