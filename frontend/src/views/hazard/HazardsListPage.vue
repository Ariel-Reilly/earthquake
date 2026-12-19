<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  Database,
  GitBranch,
  MapPin,
  Trash2,
  X,
  PencilLine,
  AlertTriangle,
  Bot,
  Check,
  ChevronRight,
  History,
  Loader2,
  RefreshCw,
  Search as SearchIcon,
  Send,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  UserPlus,
  Wind,
} from 'lucide-vue-next'
import PermissionButton from '../../components/PermissionButton.vue'
import ConfirmDialog from '../../components/common/ConfirmDialog.vue'
import { useHazardList } from '../../composables/useHazardList'
import { getRealtimeState, onRealtimeUpdate } from '../../services/realtimeService'
import { useEscapeClose } from '../../composables/useEscapeClose'
import { dashboardApi } from '../../services/dashboardApi'
import { hasPermission, getAuthUser } from '../../stores/auth'
import { normalizeHazardType, hazardTypeLabel } from '../../utils/hazardTypes'
import { warningLevelTone } from '../../utils/warningLevel'
import { createVisibilityAwareInterval } from '../../utils/visibilityPolling'

const props = defineProps({
  searchTerm: { type: String, default: '' },
  userRole: { type: String, default: 'admin' },
})

const emit = defineEmits(['notify', 'create-task'])
const router = useRouter()

// ============ Tab 控制与状态隔离 ============
const currentTab = ref('all') // 'all' | 'pending' | 'ai-monitor'
const confirmDialogRef = ref(null)

// ============ 全部灾害 Tab 的状态 ============
const {
  levelFilter,
  selected,
  drawerOpen,
  loading,
  hazards,
  filteredHazards,
  paging,
  loadData,
  openDetail,
  closeDrawer,
  setLevelFilter,
} = useHazardList(props)

const sourceFilter = ref('all')  // 'all' | 'AI_MONITOR' | 'MANUAL'
const aiMonitorCount = ref(0)
const lastAiDetectedAt = ref(null)

// ESC 键关闭抽屉
useEscapeClose(closeDrawer, drawerOpen)

const filteredBySource = computed(() => {
  if (sourceFilter.value === 'all') return filteredHazards.value
  return filteredHazards.value.filter((h) => (h.source || 'MANUAL') === sourceFilter.value)
})

// ============ 待确认 Tab 的状态（独立隔离） ============
const confirmationState = reactive({
  filterStatus: '待确认',
  filterType: '',
  filterLevel: '',
  searchKeyword: '',
  loading: false,
  queue: { items: [], total: 0, pending: 0 },
  selected: null,
  detailLoading: false,
  detailContent: null,
  detailAnalysis: null,
  claimAction: { loading: false },
  confirmAction: { loading: false },
  rejectAction: { loading: false, reason: '' },
  transferAction: { loading: false, toUser: '', reason: '' },
  transferDialog: false,
  rejectDialog: false,
  availableOperators: [], // 可用的值守人员列表
})

// 待确认队列 30s 轮询句柄（页面隐藏时暂停）
let confirmationPollTimer = null

const statusTabs = [
  { value: '待确认', label: '待确认', color: 'orange' },
  { value: '已认领', label: '我已认领', color: 'blue' },
  { value: '已确认', label: '已确认', color: 'green' },
  { value: '已驳回', label: '已驳回', color: 'gray' },
  { value: '已转派', label: '已转派', color: 'purple' },
  { value: '',       label: '全部',   color: 'gray' },
]

const operator = getAuthUser() ?? { name: '李晨曦', role: 'admin' }
const has = (perm) => hasPermission(operator.role, perm)

const filteredConfirmationItems = computed(() => {
  let items = confirmationState.queue.items ?? []
  const tab = confirmationState.filterStatus
  if (tab === '待确认') {
    // 保持原有逻辑
  } else if (tab === '已认领') {
    items = items.filter((i) => i.status === '已认领' && i.assignee === operator.name)
  } else if (tab) {
    items = items.filter((i) => i.status === tab)
  }
  // R11 P1-F2：filterType 是 reactive 上的字符串字段，旧写法 .value 恒为 undefined，
  // 导致"按类型筛选"整组失效（任何选择都返回全量）。
  // 下拉值为中文标签，队列项的 type 是英文码，需归一再比较。
  if (confirmationState.filterType) {
    const wanted = normalizeHazardType(confirmationState.filterType)
    items = items.filter((i) => normalizeHazardType(i.type) === wanted)
  }
  if (confirmationState.filterLevel) {
    const wanted = confirmationState.filterLevel
    const same = (lv) => {
      if (!lv) return false
      if (lv === wanted) return true
      if (wanted === '关注') return lv === '中风险'
      if (wanted === '正常') return lv === '低风险'
      if (wanted === '中风险') return lv === '关注'
      return false
    }
    items = items.filter((i) => same(i.level))
  }
  return items
})

const selectedHazard = computed(() => confirmationState.detailContent ?? confirmationState.selected)

function canShowConfirmBtn(item) {
  return has('confirmation:confirm') && (!item.assignee || item.assignee === operator.name)
}
function canClaim(item) {
  return has('confirmation:claim') && !item.assignee && item.status === '待确认'
}
function canTransfer(item) {
  return has('confirmation:transfer') && item.status === '待确认'
}
function canReject(item) {
  return has('confirmation:reject') && (!item.assignee || item.assignee === operator.name)
}

// ============ 全部灾害 Tab 的方法 ============
async function changePage(step) {
  const nextPage = Math.min(Math.max(paging.value.page + step, 1), paging.value.pages || 1)
  if (nextPage !== paging.value.page) await loadData(nextPage)
}

function openRouteDetail() {
  if (!selected.value) return
  router.push(`/dashboard/hazards/${selected.value.id}`)
}

function openEventOverview() {
  if (!selected.value) return
  const code = selected.value.eventCode
  if (!code) {
    emit('notify', '该灾害点尚未关联统一事件（可能未走 AI / 人工新建流程）')
    return
  }
  router.push({ path: '/dashboard/events', query: { code } })
}

function createTaskForSelected() {
  if (!selected.value) return
  emit('create-task', {
    name: `${selected.value.name} 巡检`,
    scope: selected.value.name,
    hazardId: selected.value.id,
    hazardCode: selected.value.hazardCode ?? `HZ-${String(selected.value.id).padStart(3, '0')}`,
    hazardLon: selected.value.lon,
    hazardLat: selected.value.lat,
  })
}

function aiLevelLabel(level) {
  return { CRITICAL: '极高', HIGH: '高', MEDIUM: '中', LOW: '低' }[level] || '—'
}

function refreshAiMonitorStats() {
  const all = getRealtimeState().hazards || []
  const aiOnly = all.filter((h) => h.source === 'AI_MONITOR')
  aiMonitorCount.value = aiOnly.length
  if (aiOnly.length) {
    const ts = aiOnly.map((h) => h.discoveredAt || h.updatedAt || '').filter(Boolean).sort()
    if (ts.length) lastAiDetectedAt.value = ts[ts.length - 1]
  }
}

const stopRealtime = ref(null)

// ============ 待确认 Tab 的方法 ============
async function loadConfirmationQueue() {
  confirmationState.loading = true
  try {
    const [data, aiList] = await Promise.all([
      dashboardApi.getConfirmationQueue({
        status: confirmationState.filterStatus || undefined,
        keyword: confirmationState.searchKeyword || undefined,
      }),
      dashboardApi.getAiComprehensiveAll?.().catch(() => []),
    ])
    const items = dashboardApi.attachAiScores(data?.items ?? [], aiList ?? [])
    confirmationState.queue = { ...(data ?? {}), items, total: data?.total ?? items.length }
    if (!confirmationState.selected && items.length) {
      selectConfirmationItem(items[0])
    } else if (confirmationState.selected) {
      const fresh = items.find((i) => i.id === confirmationState.selected?.id)
      if (fresh) confirmationState.selected = fresh
    }
  } catch (e) {
    emit('notify', e.message ?? '加载待确认队列失败')
  } finally {
    confirmationState.loading = false
  }
}

let detailRequestId = 0

/**
 * 按业务编码取灾害详情：GET /api/hazards/{id} 只接受数字主键，而确认队列项只有
 * hazardCode（id 是统一事件主键，不能当灾害 id 用）。这里先按编码反查数字 id 再取详情，
 * 查不到返回 null，由 selectConfirmationItem 回退到队列项自带字段。
 */
async function fetchHazardDetailByCode(code) {
  if (!code) return null
  const value = String(code).trim()
  // 后端 keyword 只匹配名称/类型/负责人/状态，不匹配 hazardCode。
  // 「按 keyword 查」与「整页兜底」互不依赖 → 并发发出，命中哪一个都能精确匹配；
  // 之后（有依赖的）取详情仍串行。最大深度从 3 降到 2。
  const [byKeyword, byPage] = await Promise.allSettled([
    dashboardApi.getHazards({ keyword: value, page: 1, size: 200 }),
    dashboardApi.getHazards({ page: 1, size: 200 }),
  ])
  const candidates = [byKeyword, byPage]
    .filter((result) => result.status === 'fulfilled')
    .flatMap((result) => result.value?.list ?? [])
  const hit = candidates.find((it) => it.hazardCode === value)
  return hit?.id != null ? dashboardApi.getHazardDetail(hit.id) : null
}

async function selectConfirmationItem(item) {
  const requestId = ++detailRequestId
  confirmationState.selected = item
  confirmationState.detailContent = item
  confirmationState.detailAnalysis = null
  confirmationState.detailLoading = true
  const [assessment, hazard] = await Promise.allSettled([
    dashboardApi.getDisasterAssessment(item.hazardCode, { allowMock: false }),
    fetchHazardDetailByCode(item.hazardCode),
  ])
  if (requestId !== detailRequestId || confirmationState.selected?.id !== item.id) return
  confirmationState.detailAnalysis = assessment.status === 'fulfilled' ? assessment.value : null
  confirmationState.detailContent = hazard.status === 'fulfilled' ? hazard.value ?? item : item
  confirmationState.detailLoading = false
}

async function runConfirmationAction(apiCall, actionLabel) {
  try {
    const res = await apiCall()
    if (res === undefined || res === null) {
      emit('notify', `${actionLabel}失败：接口未返回结果`)
      return null
    }
    return res
  } catch (e) {
    emit('notify', `${actionLabel}失败：${e?.message ?? e}`)
    return null
  }
}

async function claim(item) {
  if (!item) return
  confirmationState.claimAction.loading = true
  try {
    const res = await runConfirmationAction(
      () => dashboardApi.claimConfirmation(item.id, operator.name),
      '认领'
    )
    if (!res) return
    item.assignee = res.assignedTo ?? operator.name
    item.status = '已认领'
    emit('notify', `已认领 ${item.name}`)
  } finally {
    confirmationState.claimAction.loading = false
  }
}

async function confirm(item) {
  if (!item) return
  const ok = await confirmDialogRef.value?.show({
    title: '确认灾害',
    message: `确认将"${item.name}"纳入正式灾害事件？确认后将进入预警创建环节。`,
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  confirmationState.confirmAction.loading = true
  try {
    const res = await runConfirmationAction(
      () => dashboardApi.confirmHazard(item.id, { operator: operator.name }),
      '确认'
    )
    if (!res) return
    item.status = '已确认'
    emit('notify', `已确认 ${item.name}，可创建预警`)
  } finally {
    confirmationState.confirmAction.loading = false
  }
}

function openReject(item) {
  if (!item) return
  confirmationState.rejectAction.reason = ''
  confirmationState.rejectDialog = true
}

async function submitReject() {
  if (!confirmationState.selected) return
  if (!confirmationState.rejectAction.reason.trim()) return emit('notify', '请填写驳回原因')
  confirmationState.rejectAction.loading = true
  try {
    const res = await runConfirmationAction(
      () => dashboardApi.rejectHazard(confirmationState.selected.id, { reason: confirmationState.rejectAction.reason, operator: operator.name }),
      '驳回'
    )
    if (!res) return
    emit('notify', '已驳回该 AI 推断')
    confirmationState.rejectDialog = false
    // 交互闭环：刷新队列列表，清空选中状态
    confirmationState.selected = null
    confirmationState.detailContent = null
    confirmationState.detailAnalysis = null
    await loadConfirmationQueue()
  } finally {
    confirmationState.rejectAction.loading = false
  }
}

function openTransfer(item) {
  if (!item) return
  confirmationState.transferAction.toUser = ''
  confirmationState.transferAction.reason = ''
  confirmationState.transferDialog = true
  // 异步加载可用的操作员列表
  if (!confirmationState.availableOperators.length) {
    loadAvailableOperators().then(list => {
      confirmationState.availableOperators = list
    })
  }
}

async function submitTransfer() {
  if (!confirmationState.selected) return
  if (!confirmationState.transferAction.toUser.trim()) return emit('notify', '请选择转派对象')
  confirmationState.transferAction.loading = true
  try {
    const res = await runConfirmationAction(
      () => dashboardApi.transferConfirmation(confirmationState.selected.id, confirmationState.transferAction.toUser, confirmationState.transferAction.reason),
      '转派'
    )
    if (!res) return
    emit('notify', `已转派给 ${confirmationState.transferAction.toUser}`)
    confirmationState.transferDialog = false
    // 交互闭环：刷新队列列表，清空选中状态
    confirmationState.selected = null
    confirmationState.detailContent = null
    confirmationState.detailAnalysis = null
    await loadConfirmationQueue()
  } finally {
    confirmationState.transferAction.loading = false
  }
}

/**
 * 从系统加载可用的值守人员列表
 * 用于转派选择时的下拉菜单填充
 */
async function loadAvailableOperators() {
  // 无用户查看权限的角色（值班员/专家/运维等）不请求 /api/users，避免必然的 403
  if (!has('users:view')) return []
  try {
    const data = await dashboardApi.getUsers({})
    const raw = Array.isArray(data) ? data : (data?.records ?? data?.items ?? data?.list ?? [])
    return (Array.isArray(raw) ? raw : []).map((u) => ({
      id: u.id ?? u.userId ?? u.username,
      name: u.name ?? u.username ?? '未命名用户',
      role: u.role ?? '',
      expertise: u.org ?? u.department ?? '',
    }))
  } catch (e) {
    emit('notify', `加载值守人员列表失败：${e?.message ?? e}`)
    return []
  }
}

function goCreateWarning(item) {
  router.push({ path: '/dashboard/warnings', query: { create: '1', hazardCode: item.hazardCode, name: item.name } })
}

function viewFullDetail(item) {
  // 队列项的 id 是统一事件主键，不是灾害主键；优先取 hazardId（后端若补充），
  // 否则传业务编码 hazardCode，由 HazardDetailPage 反查数字 id，避免 400。
  const target = item?.hazardId ?? item?.hazardCode
  if (!target) return emit('notify', '缺少灾害点标识，无法查看完整详情')
  router.push({ path: `/dashboard/hazards/${target}`, query: { from: 'workbench' } })
}

function relativeTime(iso) {
  if (!iso) return '—'
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 60_000) return `${Math.floor(diff / 1000)} 秒前`
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

function severityColor(level) {
  if (!level) return 'gray'
  const text = String(level)
  // 预警等级（红/橙/黄/蓝预警）与风险/健康等级（极高/高/中/低）是两套词表，
  // 先按预警等级精确判定，避免「橙色预警」被 '高' 分支误判成 red。
  if (/[红橙黄蓝]/.test(text)) return warningLevelTone(text)
  if (text.includes('高')) return 'red'
  if (text.includes('中')) return 'yellow'
  if (text.includes('低') || text.includes('关注')) return 'blue'
  return 'gray'
}

/** 行点击只切换右侧详情，不再弹遮罩（参考稿：列表常驻 + 右侧 rail） */
function selectHazard(point) {
  selected.value = point
  drawerOpen.value = false
}

/** 等级 / 状态 → .b-tag 语义色（纯文字） */
function toneTag(level) {
  const c = severityColor(level)
  if (c === 'red' || c === 'orange') return 'is-red'
  if (c === 'yellow') return 'is-yellow'
  if (c === 'blue' || c === 'teal' || c === 'green') return 'is-green'
  return 'is-muted'
}

function toneDot(level) {
  const t = toneTag(level)
  if (t === 'is-red') return 'is-red'
  if (t === 'is-yellow') return 'is-yellow'
  if (t === 'is-muted') return 'is-muted'
  return ''
}

function toneBar(level) {
  const t = toneTag(level)
  if (t === 'is-red') return 'is-red'
  if (t === 'is-yellow') return 'is-yellow'
  if (t === 'is-muted') return ''
  return 'is-green'
}

function fmtRelTime(iso) {
  if (!iso) return ''
  const ms = Date.now() - Date.parse(iso)
  if (!Number.isFinite(ms) || ms < 0) return iso
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s 前`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m 前`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h 前`
  return `${Math.floor(ms / 86_400_000)}d 前`
}

// ============ Tab 切换时的数据防抖 ============
watch(currentTab, async (newTab, oldTab) => {
  if (newTab === oldTab) return
  if (newTab === 'all' && !hazards.value.length) {
    await loadData(1)
  } else if (newTab === 'pending') {
    await loadConfirmationQueue()
  }
})

watch(() => confirmationState.filterStatus, () => {
  if (currentTab.value === 'pending') loadConfirmationQueue()
})

// ============ 生命周期 ============
onMounted(async () => {
  // 监听实时更新（仅全部灾害 Tab 适用）：先挂上，首屏数据在路上时的推送也不会丢
  stopRealtime.value = onRealtimeUpdate((payload) => {
    if (currentTab.value !== 'all') return
    if (payload.type === 'hazard' && payload.data) {
      const next = payload.data
      const existingIdx = hazards.value.findIndex((h) => h.id === next.id || h.hazardCode === next.hazardCode)
      if (existingIdx >= 0) {
        hazards.value.splice(existingIdx, 1, { ...hazards.value[existingIdx], ...next })
      } else {
        hazards.value.unshift(next)
        if (next.source === 'AI_MONITOR') {
          emit('notify', `AI 实时监测发现：${next.name}`)
        }
      }
      refreshAiMonitorStats()
    } else if (payload.type === 'poll') {
      refreshAiMonitorStats()
    }
  })
  refreshAiMonitorStats()

  // 待确认队列 30s 自动刷新；页面隐藏时暂停，恢复后补一次
  confirmationPollTimer = createVisibilityAwareInterval(() => {
    if (currentTab.value === 'pending') loadConfirmationQueue()
  }, 30_000)

  // 「全部灾害列表」与「可用操作员列表」互不依赖 → 并发发出：
  // onMounted 的串行往返（列表 → 操作员）合成一轮，切页可交互时间明显前移。
  const [operatorsResult, hazardsResult] = await Promise.allSettled([
    loadAvailableOperators(),
    loadData(),
  ])
  confirmationState.availableOperators =
    operatorsResult.status === 'fulfilled' ? operatorsResult.value ?? [] : []
  if (hazardsResult.status === 'rejected') {
    // 保持原有可见性：列表失败不静默吞掉（骨架已由 useHazardList 的 finally 收起）
    console.warn('[HazardsListPage] 灾害列表加载失败:', hazardsResult.reason)
  }
})

onBeforeUnmount(() => {
  if (stopRealtime.value) stopRealtime.value()
  confirmationPollTimer?.stop()
  confirmationPollTimer = null
})
</script>

<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>灾害事件</h1>
      <span class="b-head-meta">
        <template v-if="currentTab === 'pending'">
          待确认 {{ confirmationState.queue.pending ?? 0 }} 条 · 队列 {{ confirmationState.queue.total ?? confirmationState.queue.items.length }} 条
        </template>
        <template v-else>
          共 {{ paging.total }} 处 · 当前筛选 {{ filteredBySource.length }} 处 · 第 {{ paging.page }}/{{ paging.pages || 1 }} 页
        </template>
      </span>
      <div class="b-head-actions">
        <template v-if="currentTab === 'pending'">
          <button type="button" class="b-btn is-icon" title="刷新" aria-label="刷新队列" :disabled="confirmationState.loading" @click="loadConfirmationQueue">
            <RefreshCw :size="14" :class="{ spin: confirmationState.loading }" aria-hidden="true" />
          </button>
        </template>
        <template v-else>
          <PermissionButton v-if="userRole !== 'maintenance'" permission="hazards:create" :icon="PencilLine" @click="({ allowed, reason }) => allowed ? emit('notify', '新增灾害点表单已打开') : emit('notify', reason)">新增</PermissionButton>
          <PermissionButton permission="hazards:export" :icon="Database" @click="({ allowed, reason }) => allowed ? emit('notify', '已同步灾害点数据') : emit('notify', reason)">同步数据</PermissionButton>
        </template>
      </div>
    </header>

    <!-- 视图切换 + 筛选 -->
    <div class="b-bar">
      <div class="b-tabs" role="tablist" aria-label="灾害事件视图">
        <button
          v-for="tab in [{ key: 'all', label: '全部灾害' }, { key: 'pending', label: '待确认' }, { key: 'ai-monitor', label: 'AI 监测' }]"
          :key="tab.key"
          type="button"
          role="tab"
          class="b-tab"
          :class="{ 'is-active': currentTab === tab.key }"
          :aria-selected="currentTab === tab.key"
          @click="currentTab = tab.key"
        >{{ tab.label }}</button>
      </div>
      <span class="b-bar-spacer" aria-hidden="true"></span>

      <!-- 全部灾害 / AI 监测：等级 + 来源 -->
      <template v-if="currentTab !== 'pending'">
        <div class="b-tabs" role="tablist" aria-label="按风险等级筛选">
          <button
            v-for="item in ['全部', '高风险', '关注', '正常']"
            :key="item"
            type="button"
            role="tab"
            class="b-tab"
            :class="{ 'is-active': levelFilter === item }"
            :aria-selected="levelFilter === item"
            @click="setLevelFilter(item); loadData(1)"
          >{{ item }}</button>
        </div>
        <select class="b-select" :value="sourceFilter" aria-label="按来源筛选" @change="sourceFilter = $event.target.value">
          <option value="all">全部来源</option>
          <option value="AI_MONITOR">AI 监测</option>
          <option value="MANUAL">人工新增</option>
        </select>
      </template>

      <!-- 待确认：状态下拉 + 类型 + 等级 + 搜索 -->
      <template v-else>
        <select v-model="confirmationState.filterStatus" class="b-select" aria-label="按状态筛选">
          <option v-for="t in statusTabs" :key="t.label" :value="t.value">{{ t.label }}</option>
        </select>
        <select v-model="confirmationState.filterType" class="b-select" aria-label="按灾害类型筛选">
          <option value="">全部类型</option>
          <option>滑坡</option><option>崩塌</option><option>泥石流</option><option>地裂缝</option><option>地面沉降</option>
        </select>
        <select v-model="confirmationState.filterLevel" class="b-select" aria-label="按风险等级筛选">
          <option value="">全部等级</option>
          <option>高风险</option><option>关注</option><option>正常</option>
        </select>
        <label class="b-search">
          <SearchIcon :size="14" aria-hidden="true" />
          <input v-model="confirmationState.searchKeyword" class="b-input" placeholder="搜索灾害名 / 编号" />
        </label>
      </template>
    </div>

    <!-- 全部灾害 / AI 监测 -->
    <template v-if="currentTab !== 'pending'">
      <div v-if="(currentTab === 'ai-monitor' || sourceFilter === 'AI_MONITOR') && (aiMonitorCount > 0 || sourceFilter === 'AI_MONITOR')" class="b-ribbon">
        <i aria-hidden="true" />
        <strong>AI 实时监测</strong>
        <span>已发现 {{ aiMonitorCount }} 个灾害点</span>
        <span v-if="lastAiDetectedAt">最新 {{ fmtRelTime(lastAiDetectedAt) }}</span>
      </div>

      <div class="b-split hz-split">
        <section class="b-sec">
          <div class="b-sec-h">
            灾害点列表
            <span class="d">{{ filteredBySource.length }} 处 · 共 {{ paging.total }} 处</span>
          </div>

          <div class="b-table-wrap">
            <div v-if="loading" class="b-empty">正在加载灾害点…</div>
            <table v-else class="b-table">
              <thead>
                <tr>
                  <th>灾害点</th>
                  <th style="width: 140px">所属辖区</th>
                  <th style="width: 84px">类型</th>
                  <th style="width: 76px">等级</th>
                  <th style="width: 64px">AI</th>
                  <th style="width: 92px">当前状态</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="!filteredBySource.length">
                  <td colspan="6">
                    <div class="b-empty">{{ currentTab === 'ai-monitor' ? '暂无 AI 监测灾害' : '当前条件下没有匹配的灾害点' }}</div>
                  </td>
                </tr>
                <tr
                  v-for="point in filteredBySource"
                  v-else
                  :key="point.id"
                  :class="{ 'is-selected': point.id === selected?.id }"
                  @click="selectHazard(point)"
                >
                  <td>
                    <span class="b-cell-main">
                      <i class="b-bar-mark" :class="toneBar(point.level)" aria-hidden="true"></i>
                      <span>
                        <span class="b-cell-title">{{ point.name }}</span>
                        <span class="b-cell-sub">
                          {{ point.id ? `#${point.id}` : hazardTypeLabel(point.type) }}<template v-if="point.source === 'AI_MONITOR'"> · AI 实时</template>
                        </span>
                      </span>
                    </span>
                  </td>
                  <td class="b-muted">{{ point.owner }}</td>
                  <td class="b-muted">{{ hazardTypeLabel(point.type) }}</td>
                  <td><span class="b-tag" :class="toneTag(point.level)">{{ point.level }}</span></td>
                  <td class="b-num b-muted">{{ point.aiScore != null ? Number(point.aiScore).toFixed(0) : '—' }}</td>
                  <td><span class="b-tag" :class="toneTag(point.status)">{{ point.status }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>

          <footer class="b-sec-f">
            <span>共 {{ paging.total }} 条 · 第 {{ paging.page }}/{{ paging.pages || 1 }} 页</span>
            <span class="hz-pager">
              <button type="button" class="b-btn is-sm" :disabled="paging.page <= 1" @click="changePage(-1)">上一页</button>
              <button type="button" class="b-btn is-sm" :disabled="paging.page >= (paging.pages || 1)" @click="changePage(1)">下一页</button>
            </span>
          </footer>
        </section>

        <!-- 右：灾害点详情 -->
        <aside class="b-sec hz-detail">
          <div class="b-sec-h">
            灾害点详情
            <span class="d">{{ selected?.name ?? '未选择' }}</span>
            <span class="act">
              <button v-if="selected" type="button" class="b-link" @click="openRouteDetail">完整档案 →</button>
            </span>
          </div>

          <div v-if="selected" class="b-sec-b hz-detail-body">
            <div class="hz-title">
              <strong>{{ selected.name }}</strong>
              <span class="b-tag" :class="toneTag(selected.level)">{{ selected.level }}</span>
              <span class="b-tag" :class="toneTag(selected.status)">{{ selected.status }}</span>
            </div>

            <dl class="b-kv">
              <div><dt>灾害类型</dt><dd>{{ hazardTypeLabel(selected.type) }}</dd></div>
              <div><dt>所属辖区</dt><dd>{{ selected.owner }}</dd></div>
              <div><dt>当前状态</dt><dd>{{ selected.status }}</dd></div>
              <div><dt>经纬度</dt><dd>{{ selected.lon }}, {{ selected.lat }}</dd></div>
              <div v-if="selected.eventCode" class="is-wide">
                <dt>统一事件号</dt>
                <dd>{{ selected.eventCode }} <span class="b-tag is-muted">{{ selected.eventState || '—' }}</span></dd>
              </div>
            </dl>

            <div class="hz-progress">
              <div class="hz-progress-h">
                <span>风险处置进度</span>
                <strong>{{ selected.level === '高风险' ? '86' : selected.level === '关注' ? '63' : '41' }}%</strong>
              </div>
              <div class="b-progress" :class="toneBar(selected.level)">
                <i :style="{ width: (selected.level === '高风险' ? 86 : selected.level === '关注' ? 63 : 41) + '%' }"></i>
              </div>
              <p>距离值守中心 {{ selected.distance || '—' }} · 最近巡检 {{ selected.lastInspect || '今天 09:30' }}</p>
            </div>

            <div class="hz-actions">
              <button
                v-if="selected.eventCode"
                type="button"
                class="b-btn is-sm"
                title="查看完整事件全貌（血缘、状态机）"
                @click="openEventOverview"
              ><GitBranch :size="13" aria-hidden="true" />事件全貌</button>
              <button type="button" class="b-btn is-sm" @click="createTaskForSelected">创建任务</button>
              <PermissionButton permission="hazards:export" :icon="Database" @click="({ allowed, reason }) => allowed ? emit('notify', '已生成灾害点巡检记录') : emit('notify', reason)">巡检</PermissionButton>
              <PermissionButton permission="hazards:delete" :icon="Trash2" @click="({ allowed, reason }) => allowed ? emit('notify', `已删除 ${selected?.name}`) : emit('notify', reason)">删除</PermissionButton>
            </div>
          </div>
          <div v-else class="b-empty">
            <MapPin :size="20" aria-hidden="true" /><span>选择左侧灾害点查看详情</span>
          </div>
        </aside>
      </div>
    </template>

    <!-- 待确认 -->
    <template v-else>
      <div class="b-split hz-split hz-split--queue">
        <section class="b-sec">
          <div class="b-sec-h">
            待确认队列
            <span class="d">共 {{ confirmationState.queue.total ?? confirmationState.queue.items.length }} 条 · 待确认 {{ confirmationState.queue.pending ?? 0 }} 条</span>
            <span class="act">每 30 秒自动刷新</span>
          </div>

          <div class="b-sec-b is-flush hz-queue">
            <div v-if="confirmationState.loading && !confirmationState.queue.items.length" class="b-empty">
              <Loader2 :size="18" class="spin" aria-hidden="true" /><span>正在加载待确认事件…</span>
            </div>
            <div v-else-if="!filteredConfirmationItems.length" class="b-empty">
              <ShieldCheck :size="20" aria-hidden="true" /><span>队列已清空</span>
            </div>
            <button
              v-for="item in filteredConfirmationItems"
              v-else
              :key="item.id"
              type="button"
              class="b-row hz-qrow"
              :class="{ 'is-selected': confirmationState.selected?.id === item.id }"
              :title="`${item.hazardCode} · ${item.type} · 发现于 ${relativeTime(item.discoveredAt)}`"
              @click="selectConfirmationItem(item)"
            >
              <span class="b-dot" :class="toneDot(item.level)" aria-hidden="true"></span>
              <span class="b-row-main">
                <span class="hz-qrow-t">
                  <strong class="b-row-t">{{ item.name }}</strong>
                  <span class="b-tag" :class="toneTag(item.level)">{{ item.level }}</span>
                </span>
                <span class="b-row-s">
                  {{ item.hazardCode }} · {{ item.type }} · 发现于 {{ relativeTime(item.discoveredAt) }}
                </span>
                <span class="hz-qrow-meta">
                  <span class="b-tag is-green">{{ Math.round((item.confidence ?? 0) * 100) }}% 置信</span>
                  <span class="b-tag is-muted">{{ item.assignee || item.status }}</span>
                </span>
              </span>
            </button>
          </div>
        </section>

        <section v-if="confirmationState.selected" class="b-sec hz-detail">
          <div class="b-sec-h">
            AI 初筛证据链
            <span class="d">{{ confirmationState.selected.hazardCode }} · {{ confirmationState.selected.name }}</span>
            <span class="act">
              <button type="button" class="b-link" @click="viewFullDetail(confirmationState.selected)">
                查看完整灾害页<ChevronRight :size="13" aria-hidden="true" />
              </button>
            </span>
          </div>

          <div class="b-sec-b hz-pending-body">
            <div class="hz-pcol">
              <h3 class="hz-h">基本信息</h3>
              <dl class="b-kv">
                <div><dt>编号</dt><dd>{{ confirmationState.selected.hazardCode }}</dd></div>
                <div><dt>类型</dt><dd>{{ confirmationState.selected.type }}</dd></div>
                <div><dt>等级</dt><dd><span class="b-tag" :class="toneTag(confirmationState.selected.level)">{{ confirmationState.selected.level }}</span></dd></div>
                <div><dt>认领人</dt><dd>{{ confirmationState.selected.assignee ?? '尚未认领' }}</dd></div>
                <div><dt>AI 置信度</dt><dd class="hz-yellow">{{ Math.round((confirmationState.selected.confidence ?? 0) * 100) }}%</dd></div>
                <div><dt>AI 风险分数</dt><dd>{{ (confirmationState.selected.aiScore ?? 0).toFixed(1) }}</dd></div>
                <div><dt>发现时间</dt><dd>{{ relativeTime(confirmationState.selected.discoveredAt) }}</dd></div>
                <div><dt>当前状态</dt><dd>{{ confirmationState.selected.status }}</dd></div>
              </dl>

              <h3 class="hz-h"><ShieldAlert :size="13" aria-hidden="true" />AI 综合推理</h3>
              <ul v-if="confirmationState.detailAnalysis?.reasoning?.length" class="hz-reasons">
                <li v-for="r in confirmationState.detailAnalysis.reasoning" :key="r"><Bot :size="11" aria-hidden="true" /><span>{{ r }}</span></li>
              </ul>
              <p v-else class="hz-muted">{{ confirmationState.detailLoading ? '正在获取该灾害点的最新评估…' : '当前没有可用的 AI 推理结果。' }}</p>

              <h3 class="hz-h"><History :size="13" aria-hidden="true" />建议措施</h3>
              <ol v-if="confirmationState.detailAnalysis?.suggestedActions?.length" class="hz-suggest">
                <li v-for="(a, i) in confirmationState.detailAnalysis.suggestedActions" :key="i">{{ a }}</li>
              </ol>
              <p v-else class="hz-muted">暂无建议措施</p>
            </div>

            <div class="hz-pcol">
              <h3 class="hz-h">证据链</h3>
              <div class="hz-ev">
                <div class="hz-ev-row">
                  <s class="is-red" aria-hidden="true"></s>
                  <strong>InSAR 形变</strong>
                  <span>最近 30 天最大形变速率 {{ ((confirmationState.selected.aiScore ?? 0) / 4).toFixed(1) }} mm/年</span>
                </div>
                <div class="hz-ev-row">
                  <s class="is-blue" aria-hidden="true"></s>
                  <strong>卫星影像</strong>
                  <span>Sentinel-2 最近过境 9 月 9 日</span>
                </div>
                <div class="hz-ev-row">
                  <s aria-hidden="true"></s>
                  <strong>降雨数据</strong>
                  <span>过去 24h 累计降雨 {{ ((confirmationState.selected.aiScore ?? 0) / 1.8).toFixed(0) }} mm</span>
                </div>
                <div class="hz-ev-row">
                  <s class="is-yellow" aria-hidden="true"></s>
                  <strong>传感器</strong>
                  <span>点位位移 + 倾角双指标异常</span>
                </div>
              </div>

              <h3 class="hz-h">坐标 / 区域</h3>
              <dl class="b-kv">
                <div><dt>经度</dt><dd>{{ confirmationState.detailContent?.longitude ?? '107.21' }}</dd></div>
                <div><dt>纬度</dt><dd>{{ confirmationState.detailContent?.latitude ?? '30.61' }}</dd></div>
                <div><dt>所属区域</dt><dd>{{ confirmationState.detailContent?.region ?? '龙安镇' }}</dd></div>
                <div><dt>承灾人口</dt><dd>{{ confirmationState.detailContent?.exposurePopulation ?? '1,840' }}</dd></div>
              </dl>
            </div>
          </div>

          <footer class="hz-ops">
            <div class="hz-ops-notes">
              <p v-if="!confirmationState.selected.assignee && confirmationState.selected.status === '待确认'" class="hz-tip">
                <Wind :size="13" aria-hidden="true" />该事件当前未认领，先认领再处理可避免冲突。
              </p>
              <p v-if="confirmationState.selected.status === '已驳回'" class="hz-tip">
                <X :size="13" aria-hidden="true" />已驳回，原因为误报。
              </p>
              <p v-if="confirmationState.selected.status === '已转派'" class="hz-tip">
                <Send :size="13" aria-hidden="true" />已转派给 {{ confirmationState.selected.assignee }}。
              </p>
            </div>
            <div class="hz-ops-btns">
              <button
                v-if="canTransfer(confirmationState.selected)"
                type="button"
                class="b-btn"
                @click="openTransfer(confirmationState.selected)"
              ><Send :size="14" aria-hidden="true" />转派给专家</button>
              <button
                v-if="canReject(confirmationState.selected) && (!confirmationState.selected.assignee || confirmationState.selected.assignee === operator.name)"
                type="button"
                class="b-btn is-outline-danger"
                @click="openReject(confirmationState.selected)"
              ><ThumbsDown :size="14" aria-hidden="true" />驳回（误报归档）</button>
              <button
                v-if="canClaim(confirmationState.selected)"
                type="button"
                class="b-btn is-primary"
                :disabled="confirmationState.claimAction.loading"
                @click="claim(confirmationState.selected)"
              ><UserPlus :size="14" aria-hidden="true" />{{ confirmationState.claimAction.loading ? '认领中…' : '认领（锁定任务）' }}</button>
              <button
                v-if="canShowConfirmBtn(confirmationState.selected) && confirmationState.selected.assignee === operator.name"
                type="button"
                class="b-btn is-primary"
                :disabled="confirmationState.confirmAction.loading"
                @click="confirm(confirmationState.selected)"
              ><Check :size="14" aria-hidden="true" />{{ confirmationState.confirmAction.loading ? '确认中…' : '确认为正式灾害' }}</button>
              <button
                v-if="confirmationState.selected.status === '已确认'"
                type="button"
                class="b-btn is-primary"
                @click="goCreateWarning(confirmationState.selected)"
              ><AlertTriangle :size="14" aria-hidden="true" />创建预警</button>
            </div>
          </footer>
        </section>

        <section v-else class="b-sec hz-detail">
          <div class="b-empty"><AlertTriangle :size="20" aria-hidden="true" /><span>未选择事件</span></div>
        </section>
      </div>

      <!-- 转派弹窗 -->
      <Teleport to="body">
        <div v-if="confirmationState.transferDialog" class="b-modal-mask" @click.self="confirmationState.transferDialog = false">
          <div class="b-modal hz-dialog" role="dialog" aria-modal="true" aria-labelledby="hz-transfer-title">
            <div class="b-modal-h" id="hz-transfer-title">转派给专家</div>
            <div class="b-modal-b hz-form">
              <label class="b-field">
                <span class="b-field-k">接收人</span>
                <select v-model="confirmationState.transferAction.toUser" class="b-select">
                  <option value="">请选择</option>
                  <option v-for="op in confirmationState.availableOperators" :key="op.id" :value="op.name">
                    {{ op.name }}（{{ op.role }}{{ op.expertise ? ' / ' + op.expertise : '' }}）
                  </option>
                </select>
                <small v-if="!confirmationState.availableOperators.length" class="hz-muted">暂无可选值守人员</small>
              </label>
              <label class="b-field">
                <span class="b-field-k">转派说明</span>
                <textarea v-model="confirmationState.transferAction.reason" class="b-input" placeholder="例如：需要地质专家判读岩层结构" rows="3"></textarea>
              </label>
            </div>
            <div class="b-modal-f">
              <button type="button" class="b-btn" @click="confirmationState.transferDialog = false">取消</button>
              <button
                type="button"
                class="b-btn is-primary"
                :disabled="confirmationState.transferAction.loading || !confirmationState.transferAction.toUser || !confirmationState.availableOperators.length"
                @click="submitTransfer"
              >{{ confirmationState.transferAction.loading ? '转派中…' : '确认转派' }}</button>
            </div>
          </div>
        </div>
      </Teleport>

      <!-- 驳回弹窗 -->
      <Teleport to="body">
        <div v-if="confirmationState.rejectDialog" class="b-modal-mask" @click.self="confirmationState.rejectDialog = false">
          <div class="b-modal hz-dialog" role="dialog" aria-modal="true" aria-labelledby="hz-reject-title">
            <div class="b-modal-h" id="hz-reject-title">驳回 AI 推断</div>
            <div class="b-modal-b hz-form">
              <label class="b-field">
                <span class="b-field-k">驳回原因</span>
                <textarea v-model="confirmationState.rejectAction.reason" class="b-input" placeholder="例如：与现场复核一致、无新增迹象" rows="3"></textarea>
              </label>
            </div>
            <div class="b-modal-f">
              <button type="button" class="b-btn" @click="confirmationState.rejectDialog = false">取消</button>
              <button type="button" class="b-btn is-danger" :disabled="confirmationState.rejectAction.loading" @click="submitReject">
                {{ confirmationState.rejectAction.loading ? '处理中…' : '确认驳回' }}
              </button>
            </div>
          </div>
        </div>
      </Teleport>
    </template>

    <ConfirmDialog ref="confirmDialogRef" />
  </div>
</template>

<style scoped>
.hz-split {
  grid-template-columns: minmax(0, 1fr) 380px;
}

.hz-split--queue {
  grid-template-columns: 420px minmax(0, 1fr);
}

.hz-pager {
  display: inline-flex;
  gap: 6px;
}

.hz-detail {
  min-height: 0;
}

.hz-detail-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 18px 18px;
}

.hz-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.hz-title strong {
  font-size: 14px;
  font-weight: 600;
  color: var(--dg-ink-1);
}

.hz-progress {
  padding-top: 2px;
}

.hz-progress-h {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--dg-ink-3);
}

.hz-progress-h strong {
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--dg-ink-1);
}

.hz-progress p {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: var(--dg-ink-3);
}

.hz-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
}

.hz-queue {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.hz-qrow {
  width: 100%;
  align-items: flex-start;
  border: 0;
  border-bottom: 1px solid var(--dg-line-soft);
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
}

.hz-qrow-t {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.hz-qrow-t .b-row-t {
  flex: 0 1 auto;
}

.hz-qrow-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}

.hz-pending-body {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
  align-content: start;
  gap: 22px;
  padding: 16px 18px 20px;
}

.hz-pcol {
  min-width: 0;
}

.hz-h {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dg-ink-2);
}

.hz-pcol > .hz-h:not(:first-child) {
  margin-top: 18px;
}

.hz-yellow {
  color: var(--dg-yellow-bright) !important;
  font-weight: 600;
}

.hz-reasons {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dg-ink-2);
}

.hz-reasons li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.hz-reasons svg {
  margin-top: 4px;
  color: var(--dg-green-400);
  flex: none;
}

.hz-suggest {
  margin: 0;
  padding-left: 18px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dg-ink-1);
}

.hz-muted {
  margin: 0;
  font-size: 12px;
  color: var(--dg-ink-3);
}

.hz-ev {
  display: flex;
  flex-direction: column;
}

.hz-ev-row {
  display: grid;
  grid-template-columns: 6px 84px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 34px;
  border-bottom: 1px solid var(--dg-line-soft);
  font-size: 12px;
}

.hz-ev-row s {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--dg-green-400);
  text-decoration: none;
}

.hz-ev-row s.is-red {
  background: var(--dg-red);
}

.hz-ev-row s.is-yellow {
  background: var(--dg-yellow);
}

.hz-ev-row s.is-blue {
  background: #5b9bd5;
}

.hz-ev-row strong {
  font-weight: 500;
  color: var(--dg-ink-1);
}

.hz-ev-row span {
  color: var(--dg-ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hz-ops {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 10px 18px;
  border-top: 1px solid var(--dg-line);
}

.hz-ops-notes {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.hz-tip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  font-size: 12px;
  color: var(--dg-ink-3);
}

.hz-ops-btns {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-left: auto;
}

.hz-dialog {
  width: min(460px, 100%);
}

.hz-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.spin {
  animation: hz-rotate 1s linear infinite;
}

@keyframes hz-rotate {
  to {
    transform: rotate(360deg);
  }
}

@media (width <= 1180px) {
  .hz-split,
  .hz-split--queue {
    grid-template-columns: minmax(0, 1fr);
  }

  .hz-pending-body {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
