<script setup>
/**
 * 会签与转派页面 /dashboard/confirmation-sign[/:id]。
 * 支持 3 个 Tab：待我确认 / 我发起的会签 / 抄送我的
 * 单事件详情侧栏：发起会签 / 转派
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Clock,
  FileSignature,
  Inbox,
  Plus,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-vue-next'
import SignForm from '../../components/confirmation/SignForm.vue'
import SignTimeline from '../../components/confirmation/SignTimeline.vue'
import { dashboardApi } from '../../services/dashboardApi'
// SIGN_MODE_OPTIONS 是纯 UI 枚举（并行/串行），非业务数据，保留静态定义。
import { SIGN_MODE_OPTIONS } from '../../services/mock/runtime'
import { getAuthUser, hasPermission } from '../../stores/auth'
import SkeletonBar from '../../components/common/SkeletonBar.vue'
import SkeletonSlowHint from '../../components/common/SkeletonSlowHint.vue'
import { waitForSkeleton } from '../../utils/uiTiming'
import { createVisibilityAwareInterval } from '../../utils/visibilityPolling'
import { formatDateTimeText } from '../../utils/dateText'

const emit = defineEmits(['notify'])
defineProps({ searchTerm: { type: String, default: '' }, userRole: { type: String, default: 'admin' } })

const router = useRouter()
const route = useRoute()
const operator = computed(() => getAuthUser() ?? { name: 'system', role: 'admin', id: 'u-admin' })
const canSign = computed(() => hasPermission(operator.value.role, 'sign:create'))

/**
 * 当前登录用户在本会签中的 signerId。
 *
 * 历史问题：发起会签时 signers 存的是 sys_user.id，但确认/驳回按钮传的是
 * operator.name（username），后端只能同时兼容两种写法。这里统一从会签记录里
 * 取当前用户的真实 signerId（与发起时写入的值一致），彻底消除语义歧义。
 */
function currentSignerId() {
  const me = operator.value
  const pending = selectedRecord.value?.signers?.find(
    (s) => s.signerName === me.name && s.status === 'PENDING',
  )
  return pending?.signerId ?? (me.id != null ? String(me.id) : me.name)
}

const tab = ref('inbox')
const events = ref([])
const records = ref([])
const loading = ref(true)
const detailLoading = ref(false)
const selectedRecord = ref(null)
const dialog = ref(false)
const transferDialog = ref(false)
const transferTarget = ref('')
const transferReason = ref('')
const opinionDraft = ref('')
let tabTimer = null

// ── 专家池：从真实用户系统按 roleCode=expert 拉取，不再使用硬编码假专家 ──
const expertPool = ref([])

async function loadExperts() {
  // 领域专家没有 users:view，不能再请求 /api/users 触发 403；
  // 无用户管理权限时退化为仅本人可选，仍可完成会签发起。
  if (!hasPermission(operator.value.role, 'users:view')) {
    expertPool.value = [{
      id: String(operator.value.id ?? operator.value.username ?? operator.value.name ?? 'self'),
      name: operator.value.realName ?? operator.value.name ?? operator.value.username ?? '当前用户',
      specialty: '当前登录专家',
      org: '本人',
    }]
    return
  }
  try {
    // 后端 GET /api/users?role=expert 返回 { items:[{id,realName,phone,roleCode,...}], total,... }
    const page = await dashboardApi.getUsers({ role: 'expert', page: 1, size: 200 })
    const items = page?.items ?? page?.records ?? []
    expertPool.value = items.map((u) => ({
      id: String(u.id ?? u.username),
      name: u.realName ?? u.username ?? '未命名',
      specialty: u.regionCode ? `辖区 ${u.regionCode}` : '地质灾害',
      org: u.roleCode === 'expert' ? '专家库' : (u.roleCode ?? ''),
    }))
  } catch (e) {
    expertPool.value = []
    emit('notify', `专家库加载失败：${e.message ?? e}`)
  }
}

const TABS = [
  { id: 'inbox',   label: '待我确认', icon: Inbox },
  { id: 'mine',    label: '我发起的会签', icon: FileSignature },
  { id: 'cc',      label: '抄送我的',   icon: Users },
]

const draftsEvents = computed(() => events.value)
const mySignRecords = computed(() => records.value.filter((r) => r.initiator === operator.value.name))
const inboxRecords = computed(() => records.value.filter((r) => r.signers?.some((s) => s.signerName === operator.value.name && s.status === 'PENDING')))
const ccRecords = computed(() => records.value.filter((r) => r.cc?.includes(operator.value.name)))

/** 风险等级 → 语义文字色 */
function levelTone(level) {
  const t = String(level ?? '')
  if (t.includes('高') || t.includes('红') || t.includes('橙')) return 'is-red'
  if (t.includes('中') || t.includes('黄') || t.includes('关注')) return 'is-yellow'
  if (t.includes('低') || t.includes('绿') || t.includes('蓝')) return 'is-green'
  return 'is-muted'
}

/** 会签状态 → 语义文字色 */
function signTone(status) {
  const t = String(status ?? '')
  if (t === 'RUNNING' || t.includes('进行') || t.includes('待')) return 'is-yellow'
  if (t === 'APPROVED' || t === 'DONE' || t.includes('通过') || t.includes('完成')) return 'is-green'
  if (t === 'REJECTED' || t.includes('驳回')) return 'is-red'
  return 'is-muted'
}

async function loadEvents() {
  try {
    const queue = await dashboardApi.getConfirmationQueue({})
    events.value = queue?.items ?? []
  } catch {
    events.value = []
  }
}

async function loadRecords() {
  const skeletonStart = performance.now()
  loading.value = true
  try {
    const queue = await dashboardApi.getConfirmationQueue({})
    const ids = (queue?.items ?? []).map((it) => it.id ?? it.hazardCode)
    const all = []
    for (const id of ids) {
      try {
        const list = await dashboardApi.listSignRecords(id)
        if (Array.isArray(list)) all.push(...list)
      } catch (_) { /* 忽略无记录的event */ }
    }
    // 加载本地持久化
    try {
      const local = JSON.parse(window.localStorage.getItem('disasterguard_sign_records') ?? '[]')
      all.unshift(...local)
    } catch { /* ignore */ }
    records.value = all
  } finally {
    await waitForSkeleton(skeletonStart)
    loading.value = false
  }
}

async function reloadAll() {
  await Promise.all([loadEvents(), loadRecords()])
}

function selectEvent(eventItem) {
  router.replace({ path: `/dashboard/confirmation-sign/${eventItem.id ?? eventItem.hazardCode}` })
}

function selectRecord(record) {
  selectedRecord.value = record
}

watch(
  () => route.params.id,
  async (id) => {
    if (!id) return
    const detailStart = performance.now()
    detailLoading.value = true
    try {
      const list = await dashboardApi.listSignRecords(id)
      if (Array.isArray(list) && list.length) {
        selectedRecord.value = list[0]
        tab.value = 'mine'
      }
    } catch { /* ignore */ }
    finally {
      await waitForSkeleton(detailStart)
      detailLoading.value = false
    }
  },
  { immediate: true },
)

function openNewSign() {
  selectedRecord.value = null
  dialog.value = true
}

async function submitSign(payload) {
  const eventId = selectedRecord.value?.eventId ?? route.params.id ?? events.value[0]?.id ?? `E${Date.now()}`
  const rec = {
    eventId,
    ...payload,
    initiator: operator.value.name,
  }
  try {
    const saved = await dashboardApi.createSign(rec)
    emit('notify', '已发起会签并通知会签人')
    dialog.value = false
    selectedRecord.value = saved
    // 显式塞回本地缓存
    try {
      const local = JSON.parse(window.localStorage.getItem('disasterguard_sign_records') ?? '[]')
      local.unshift(saved)
      window.localStorage.setItem('disasterguard_sign_records', JSON.stringify(local))
    } catch { /* ignore */ }
    await reloadAll()
  } catch (e) {
    emit('notify', e?.message ?? '发起会签失败')
  }
}

async function handleConfirm(signerId, opinion) {
  if (!selectedRecord.value) return
  if (!signerId) {
    emit('notify', '未找到当前用户的会签身份，请刷新页面后重试。')
    return
  }
  // ⚠️ 严格使用 selectedRecord.eventId，不允许 route.params.id 兜底——
  // 路由 :id 可能是 signId（嵌套路由变化时），fallback 会把 signId 误用作 eventId。
  const eventId = selectedRecord.value.eventId
  if (!eventId) {
    emit('notify', '会签记录缺少 eventId，无法确认。请刷新页面后重试。')
    return
  }
  try {
    const r = await dashboardApi.confirmSign({
      eventId,
      signId: selectedRecord.value.id,
      signerId,
      opinion,
    })
    selectedRecord.value = r
    emit('notify', '已确认')
    await reloadAll()
  } catch (e) {
    emit('notify', e?.message ?? '确认失败')
  }
}

async function handleReject(signerId, opinion) {
  if (!selectedRecord.value) return
  if (!signerId) {
    emit('notify', '未找到当前用户的会签身份，请刷新页面后重试。')
    return
  }
  const eventId = selectedRecord.value.eventId
  if (!eventId) {
    emit('notify', '会签记录缺少 eventId，无法驳回。请刷新页面后重试。')
    return
  }
  try {
    const r = await dashboardApi.rejectSign({
      eventId,
      signId: selectedRecord.value.id,
      signerId,
      opinion,
    })
    selectedRecord.value = r
    emit('notify', '已驳回，会签终止')
    await reloadAll()
  } catch (e) {
    emit('notify', e?.message ?? '驳回失败')
  }
}

function openTransfer() {
  transferTarget.value = ''
  transferReason.value = ''
  transferDialog.value = true
}

async function submitTransfer() {
  if (!transferTarget.value.trim() || !transferReason.value.trim()) {
    emit('notify', '请填写接收人和原因')
    return
  }
  try {
    await dashboardApi.transferEvent({
      eventId: route.params.id ?? selectedRecord.value?.eventId,
      toUser: transferTarget.value,
      reason: transferReason.value,
    })
    transferDialog.value = false
    emit('notify', '已转派')
    await reloadAll()
  } catch (e) {
    emit('notify', e?.message ?? '转派失败')
  }
}

const fmt = (iso) => formatDateTimeText(iso, undefined, '')

onMounted(async () => {
  await Promise.all([reloadAll(), loadExperts()])
  // 首次进入没有 :id 时默认打开待我确认的第一条事件，避免右侧详情整块空白。
  if (!route.params.id && !selectedRecord.value && draftsEvents.value.length) {
    selectEvent(draftsEvents.value[0])
  }
  tabTimer = createVisibilityAwareInterval(reloadAll, 15_000)
})
onBeforeUnmount(() => {
  tabTimer?.stop()
  tabTimer = null
})
</script>

<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>会签转派</h1>
      <span class="b-head-meta">
        待我确认 {{ inboxRecords.length }} · 我发起 {{ mySignRecords.length }} · 抄送我 {{ ccRecords.length }}
      </span>
      <div class="b-head-actions">
        <button v-if="canSign" type="button" class="b-btn is-primary" @click="openNewSign">
          <Plus :size="14" aria-hidden="true" />发起会签
        </button>
      </div>
    </header>

    <div class="b-bar">
      <div class="b-tabs" role="tablist" aria-label="会签队列">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          role="tab"
          class="b-tab"
          :class="{ 'is-active': tab === t.id }"
          :aria-selected="tab === t.id"
          @click="tab = t.id"
        >
          <component :is="t.icon" :size="13" aria-hidden="true" />
          {{ t.label }}
          <em v-if="t.id === 'inbox' && inboxRecords.length">{{ inboxRecords.length }}</em>
          <em v-else-if="t.id === 'mine' && mySignRecords.length">{{ mySignRecords.length }}</em>
        </button>
      </div>
    </div>

    <div class="b-split cs-split">
      <!-- 左：队列 -->
      <section class="b-sec">
        <div class="b-sec-h">
          队列
          <span class="d">{{ tab === 'inbox' ? `${draftsEvents.length} 条待二次确认` : tab === 'mine' ? `${mySignRecords.length} 条我发起` : `${ccRecords.length} 条抄送` }}</span>
        </div>

        <div class="b-sec-b is-flush cs-list">
          <div v-if="loading" class="cs-skeleton" aria-label="会签队列加载中">
            <div v-for="i in 6" :key="i" class="cs-skeleton-row">
              <SkeletonBar width="48%" height="13px" />
              <SkeletonBar width="64%" height="10px" />
              <SkeletonBar width="40%" height="10px" />
            </div>
          </div>

          <template v-else>
            <template v-if="tab === 'inbox'">
              <div v-if="!draftsEvents.length" class="b-empty">暂无待二次确认事件</div>
              <button
                v-for="ev in draftsEvents"
                v-else
                :key="ev.id ?? ev.hazardCode"
                type="button"
                class="b-row cs-row"
                :class="{ 'is-selected': selectedRecord?.eventId === (ev.id ?? ev.hazardCode) }"
                @click="selectEvent(ev)"
              >
                <span class="b-dot" :class="levelTone(ev.level)" aria-hidden="true"></span>
                <span class="b-row-main">
                  <span class="cs-row-t">
                    <strong class="b-row-t">{{ ev.name ?? ev.hazardCode }}</strong>
                    <span class="b-tag" :class="levelTone(ev.level)">{{ ev.level }}</span>
                  </span>
                  <span class="b-row-s">
                    AI 置信度 {{ Math.round((ev.confidence ?? ev.aiScore ?? 0.85) * 100) }}% · {{ ev.location ?? fmt(ev.discoveredAt) }}
                  </span>
                </span>
              </button>
            </template>

            <template v-if="tab === 'mine'">
              <div v-if="!mySignRecords.length" class="b-empty">你还没有发起过会签</div>
              <button
                v-for="r in mySignRecords"
                v-else
                :key="r.id"
                type="button"
                class="b-row cs-row"
                :class="{ 'is-selected': selectedRecord?.id === r.id }"
                @click="selectRecord(r)"
              >
                <span class="b-dot" :class="signTone(r.status)" aria-hidden="true"></span>
                <span class="b-row-main">
                  <span class="cs-row-t">
                    <strong class="b-row-t">{{ r.eventId }}</strong>
                    <span class="b-tag" :class="signTone(r.status)">{{ r.status }}</span>
                  </span>
                  <span class="b-row-s">
                    发起于 {{ fmt(r.createdAt) }} · {{ r.mode === 'SEQUENTIAL' ? '串行' : '并行' }} · {{ r.signers?.length ?? 0 }} 人
                  </span>
                </span>
              </button>
            </template>

            <template v-if="tab === 'cc'">
              <div v-if="!ccRecords.length" class="b-empty">暂无抄送记录</div>
              <button
                v-for="r in ccRecords"
                v-else
                :key="r.id"
                type="button"
                class="b-row cs-row"
                :class="{ 'is-selected': selectedRecord?.id === r.id }"
                @click="selectRecord(r)"
              >
                <span class="b-dot is-muted" aria-hidden="true"></span>
                <span class="b-row-main">
                  <span class="cs-row-t">
                    <strong class="b-row-t">{{ r.eventId }}</strong>
                    <span class="b-tag" :class="signTone(r.status)">{{ r.status }}</span>
                  </span>
                  <span class="b-row-s">{{ r.comment || '—' }}</span>
                </span>
              </button>
            </template>
          </template>
        </div>
      </section>

      <!-- 右：会签详情 -->
      <section class="b-sec cs-detail">
        <div class="b-sec-h">
          会签详情
          <span class="d">{{ selectedRecord?.eventId ?? '未选择会签事件' }}</span>
          <span v-if="selectedRecord" class="act">
            <button type="button" class="b-link" @click="openTransfer">
              <UserPlus :size="13" aria-hidden="true" />转派
            </button>
          </span>
        </div>

        <div v-if="detailLoading" class="b-sec-b cs-skeleton" aria-label="会签详情加载中">
          <SkeletonBar width="140px" height="16px" />
          <SkeletonBar width="72%" height="11px" />
          <SkeletonBar width="100%" height="52px" />
          <SkeletonSlowHint />
        </div>

        <div v-else-if="!selectedRecord" class="b-empty">
          <Inbox :size="22" aria-hidden="true" /><span>选择左侧会签查看详情</span>
        </div>

        <div v-else class="b-sec-b cs-detail-body">
          <header class="cs-d-head">
            <strong>{{ selectedRecord.eventId }}</strong>
            <span class="b-tag" :class="signTone(selectedRecord.status)">{{ selectedRecord.status }}</span>
          </header>
          <p v-if="selectedRecord.comment" class="cs-comment">{{ selectedRecord.comment }}</p>

          <SignTimeline :sign="selectedRecord" />

          <div
            v-if="selectedRecord.status === 'RUNNING' && selectedRecord.signers?.some((s) => s.signerName === operator.name && s.status === 'PENDING')"
            class="cs-sign"
          >
            <label class="b-field">
              <span class="b-field-k">确认意见（可填）</span>
              <textarea v-model="opinionDraft" class="b-input" rows="2" placeholder="请留下你的确认意见"></textarea>
            </label>
            <div class="cs-sign-btns">
              <button type="button" class="b-btn is-outline-danger" @click="handleReject(currentSignerId(), opinionDraft); opinionDraft = ''">
                <X :size="14" aria-hidden="true" />我要驳回
              </button>
              <button type="button" class="b-btn is-primary" @click="handleConfirm(currentSignerId(), opinionDraft); opinionDraft = ''">
                <Check :size="14" aria-hidden="true" />我已确认
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- 发起会签弹窗 -->
    <Teleport to="body">
      <div v-if="dialog" class="b-modal-mask" @click.self="dialog = false">
        <div class="b-modal cs-modal" role="dialog" aria-modal="true" aria-labelledby="cs-new-title">
          <div class="b-modal-h" id="cs-new-title">
            <Users :size="15" aria-hidden="true" />发起会签
            <button type="button" class="b-btn is-ghost is-icon is-sm cs-x" title="关闭发起会签弹窗" aria-label="关闭发起会签弹窗" @click="dialog = false">
              <X :size="14" aria-hidden="true" />
            </button>
          </div>
          <div class="b-modal-b">
            <SignForm
              :experts="expertPool"
              :mode-options="SIGN_MODE_OPTIONS"
              :record="selectedRecord"
              @submit="submitSign"
              @cancel="dialog = false"
            />
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 转派弹窗 -->
    <Teleport to="body">
      <div v-if="transferDialog" class="b-modal-mask" @click.self="transferDialog = false">
        <div class="b-modal cs-modal cs-modal--sm" role="dialog" aria-modal="true" aria-labelledby="cs-transfer-title">
          <div class="b-modal-h" id="cs-transfer-title">
            <ArrowLeftRight :size="15" aria-hidden="true" />转派事件
            <button type="button" class="b-btn is-ghost is-icon is-sm cs-x" title="关闭转派事件弹窗" aria-label="关闭转派事件弹窗" @click="transferDialog = false">
              <X :size="14" aria-hidden="true" />
            </button>
          </div>
          <form class="cs-transfer" @submit.prevent="submitTransfer">
            <div class="b-modal-b cs-form">
              <label class="b-field">
                <span class="b-field-k">接收人</span>
                <input v-model="transferTarget" class="b-input" placeholder="如 张三 / 现场指挥组" />
              </label>
              <label class="b-field">
                <span class="b-field-k">原因</span>
                <textarea v-model="transferReason" class="b-input" rows="3" placeholder="请说明转派原因"></textarea>
              </label>
            </div>
            <div class="b-modal-f">
              <button type="button" class="b-btn" @click="transferDialog = false">取消</button>
              <button type="submit" class="b-btn is-primary"><Send :size="14" aria-hidden="true" />确认转派</button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.cs-split {
  grid-template-columns: 420px minmax(0, 1fr);
}

.cs-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.cs-row {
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

.cs-row-t {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cs-row-t .b-row-t {
  flex: 1;
}

.cs-skeleton {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px;
}

.cs-skeleton-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 0;
  border-bottom: 1px solid var(--dg-line-soft);
}

.cs-detail {
  min-height: 0;
}

.cs-detail-body {
  padding: 16px 20px 22px;
  overflow: auto;
}

.cs-d-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.cs-d-head strong {
  font-size: 14px;
  font-weight: 600;
  color: var(--dg-ink-1);
  font-variant-numeric: tabular-nums;
}

.cs-comment {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dg-ink-2);
}

.cs-sign {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--dg-line);
}

.cs-sign-btns {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}

.cs-modal {
  width: min(560px, 100%);
}

.cs-modal--sm {
  width: min(440px, 100%);
}

.cs-x {
  margin-left: auto;
}

.cs-transfer {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.cs-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

@media (width <= 1180px) {
  .cs-split {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
