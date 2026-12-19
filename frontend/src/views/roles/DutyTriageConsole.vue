<script setup>
/**
 * 值班员 · 值班受理台
 * 偏高频受理：左侧队列、中间受理详情、右侧值守概况的三栏工作台。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Activity, Bell, ClipboardCheck, ClipboardList, MapPin, RefreshCw, Route, Shield, Sparkles, Siren, Zap,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import RoleConsoleSkeleton from '../../components/v7/RoleConsoleSkeleton.vue'
import { getRoleLabel, useAuthStore } from '../../stores/auth'
import { fmtDate, rowsOf, safeLoad, stateLabel, statusTone, textOf } from '../../utils/roleConsole'

const router = useRouter()
const auth = useAuthStore()

const loading = ref(true)
const error = ref('')
const activeTab = ref('warnings')
const selectedKey = ref(null)
const warnings = ref([])
const queue = ref([])
const warningStats = ref({})
const confirmStats = ref({})
const taskStats = ref({})
const messageStats = ref({})

const activeList = computed(() => (activeTab.value === 'warnings' ? warnings.value : queue.value))
const keyOf = (tab, item) => `${tab}:${item?.id}`
const selected = computed(() => activeList.value.find((it) => keyOf(activeTab.value, it) === selectedKey.value) || activeList.value[0] || null)

const stats = computed(() => [
  { label: '待确认预警', value: warningStats.value?.pending ?? 0, tone: 'amber', to: '/dashboard/warnings' },
  { label: '待核验事件', value: confirmStats.value?.pending ?? 0, tone: 'blue', to: '/dashboard/confirmation-workbench' },
  { label: '巡检任务执行中', value: taskStats.value?.inProgress ?? 0, tone: 'green', to: '/dashboard/workbench' },
  { label: '未读消息', value: messageStats.value?.unread ?? 0, tone: 'blue', to: '/dashboard/message-center' },
])

const quickLinks = [
  { to: '/dashboard/real-time-map', label: '盯屏地图', desc: '实时监测与测点分布', icon: Activity },
  { to: '/dashboard/confirmation-workbench', label: '初筛核验', desc: 'AI 初筛 → 人工确认', icon: Shield },
  { to: '/dashboard/warnings', label: '预警受理', desc: '确认 / 派发 / 解除', icon: Siren },
  { to: '/dashboard/ai-insight', label: 'AI 辅助', desc: '灾害评分与研判依据', icon: Sparkles },
  { to: '/dashboard/route-planning', label: '路径规划', desc: '现场核验路线', icon: Route },
  { to: '/dashboard/workbench', label: '我的工作台', desc: '待办与任务一屏', icon: ClipboardList },
]

function go(to) {
  router.push(to).catch(() => {})
}

function setTab(tab) {
  activeTab.value = tab
  const list = tab === 'warnings' ? warnings.value : queue.value
  selectedKey.value = list[0] ? keyOf(tab, list[0]) : null
}

function selectItem(item) {
  selectedKey.value = keyOf(activeTab.value, item)
}

function confirmAction() {
  go(activeTab.value === 'confirm' ? '/dashboard/confirmation-workbench' : '/dashboard/warnings')
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [warnRes, queueRes, wStat, cStat, tStat, mStat] = await Promise.all([
      safeLoad(dashboardApi.getWarnings({ page: 1, size: 8 }), null),
      safeLoad(dashboardApi.getConfirmationQueue({ page: 1, size: 8 }), null),
      safeLoad(dashboardApi.getWarningStats(), {}),
      safeLoad(dashboardApi.getConfirmationQueueStats(), {}),
      safeLoad(dashboardApi.getTaskStats(), {}),
      safeLoad(dashboardApi.getMessageStats?.(), {}),
    ])
    if (!warnRes && !queueRes) error.value = '值班队列加载失败，请检查后端服务'
    warnings.value = rowsOf(warnRes).filter((w) => !w.status || String(w.status).includes('待确认')).slice(0, 8)
    queue.value = rowsOf(queueRes).slice(0, 8)
    warningStats.value = wStat || {}
    confirmStats.value = cStat || {}
    taskStats.value = tStat || {}
    messageStats.value = mStat || {}
    if (!warnings.value.length && queue.value.length) activeTab.value = 'confirm'
    selectedKey.value = activeList.value[0] ? keyOf(activeTab.value, activeList.value[0]) : null
  } catch (e) {
    error.value = e?.message || '值班受理台加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="v7page role-console rp-duty">
    <header class="rp-head">
      <div>
        <div class="rp-kicker">DUTY DESK · 值班员</div>
        <h1>值班受理台</h1>
        <p>7×24 盯屏 · AI 初筛第一响应，预警初审、核验与协同派发</p>
      </div>
      <div class="rp-head-actions">
        <button class="rp-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="14" /> {{ loading ? '刷新中…' : '刷新队列' }}
        </button>
        <button class="rp-btn pri" type="button" @click="go('/dashboard/warnings')">
          <Siren :size="14" /> 进入预警处置
        </button>
      </div>
    </header>

    <div v-if="error" class="rp-err">
      <span>{{ error }}</span>
      <button class="rp-btn" type="button" @click="load">重试</button>
    </div>

    <RoleConsoleSkeleton v-if="loading" />

    <div v-else class="duty-grid">
      <!-- 左：受理队列 -->
      <div class="duty-queue rp-panel">
        <div class="duty-tabs">
          <button type="button" class="duty-tab" :class="{ on: activeTab === 'warnings' }" @click="setTab('warnings')">
            待确认预警 <em class="rp-mono">{{ warningStats.pending ?? warnings.length }}</em>
          </button>
          <button type="button" class="duty-tab" :class="{ on: activeTab === 'confirm' }" @click="setTab('confirm')">
            待核验事件 <em class="rp-mono">{{ confirmStats.pending ?? queue.length }}</em>
          </button>
        </div>
        <div class="rp-body">
          <button
            v-for="it in activeList"
            :key="keyOf(activeTab, it)"
            type="button"
            class="duty-item"
            :class="{ on: keyOf(activeTab, it) === selectedKey }"
            @click="selectItem(it)"
          >
            <div class="duty-item-top">
              <span class="duty-item-title rp-ellip">{{ activeTab === 'warnings' ? (it.title || '未命名预警') : (it.title || it.hazardName || '未命名核验事件') }}</span>
              <span class="rp-badge" :class="statusTone(activeTab === 'warnings' ? it.status : it.state)">
                {{ activeTab === 'warnings' ? textOf(it.status) : stateLabel(it.state) }}
              </span>
            </div>
            <div class="duty-item-meta">
              <span class="rp-badge dim">{{ activeTab === 'warnings' ? '预警' : '核验事件' }}</span>
              <span class="rp-mono">{{ activeTab === 'warnings' ? (it.warningCode || `#${it.id}`) : (it.eventCode || `#${it.id}`) }}</span>
              <span v-if="activeTab === 'warnings'">隐患 {{ it.hazardCode || '—' }}</span>
              <span v-else>关联隐患 {{ it.hazardCode || '—' }}</span>
              <span class="rp-mono">{{ fmtDate(it.triggeredAt || it.discoveredAt || it.time) }}</span>
            </div>
          </button>
          <div v-if="!activeList.length" class="rp-empty">
            <b>当前队列为空</b>
            <span>{{ activeTab === 'warnings' ? '暂无待确认预警' : '暂无待初筛事件' }}</span>
          </div>
        </div>
      </div>

      <!-- 中：受理详情 -->
      <div class="duty-detail rp-panel">
        <div class="rp-ph">
          受理详情 <small v-if="selected" class="rp-mono">{{ selected.warningCode || selected.eventCode }}</small>
          <div class="rp-ph-r">
            <button v-if="selected" type="button" class="rp-btn sm pri" @click="confirmAction">
              {{ activeTab === 'warnings' ? '去处置预警' : '进入核验工作台' }}
            </button>
          </div>
        </div>
        <div v-if="selected" class="rp-body duty-detail-body">
          <div class="duty-detail-head">
            <div>
              <h2>
                <span class="rp-badge" :class="activeTab === 'warnings' ? 'red' : 'blue'" style="margin-right:8px;vertical-align:2px">{{ activeTab === 'warnings' ? '预警' : '核验事件' }}</span>
                {{ activeTab === 'warnings' ? (selected.title || '未命名预警') : (selected.title || selected.hazardName || '未命名核验事件') }}
              </h2>
              <p>
                <span>{{ activeTab === 'warnings' ? (selected.warningCode || '—') : (selected.eventCode || '—') }}</span>
                <span>·</span>
                <span>隐患 {{ selected.hazardCode || '—' }}</span>
                <span>·</span>
                <span>{{ activeTab === 'warnings' ? textOf(selected.level) : selected.riskLevel || '未分级' }}</span>
                <span>·</span>
                <span>{{ activeTab === 'warnings' ? textOf(selected.status) : stateLabel(selected.state) }}</span>
              </p>
            </div>
            <span class="rp-badge" :class="activeTab === 'warnings' ? statusTone(selected.status) : statusTone(selected.state)">
              {{ activeTab === 'warnings' ? textOf(selected.status) : stateLabel(selected.state) }}
            </span>
          </div>

          <div class="duty-kv">
            <template v-if="activeTab === 'warnings'">
              <div><span>预警编号</span><b class="rp-mono">{{ selected.warningCode || '—' }}</b></div>
              <div><span>触发规则</span><b class="rp-mono">{{ selected.ruleCode || '—' }}</b></div>
              <div><span>触发值</span><b class="rp-mono">{{ selected.triggerValue || selected.desc || '—' }}</b></div>
              <div><span>触发时间</span><b class="rp-mono">{{ fmtDate(selected.triggeredAt) }}</b></div>
              <div><span>关联隐患</span><b>{{ selected.hazardCode || '—' }}</b></div>
              <div><span>坐标</span><b class="rp-mono">{{ selected.lon ?? '—' }}, {{ selected.lat ?? '—' }}</b></div>
              <div><span>AI 风险</span><b>{{ selected.aiLevelLabel || '待评估' }}</b></div>
              <div><span>确认时间</span><b class="rp-mono">{{ fmtDate(selected.confirmedAt) }}</b></div>
            </template>
            <template v-else>
              <div><span>事件编号</span><b class="rp-mono">{{ selected.eventCode || '—' }}</b></div>
              <div><span>来源</span><b>{{ selected.source === 'AI_AUTO' ? 'AI 自动发现' : textOf(selected.source) }}</b></div>
              <div><span>隐患点</span><b>{{ selected.hazardName || selected.hazardCode || '—' }}</b></div>
              <div><span>隐患类型</span><b>{{ selected.hazardType || '待补充' }}</b></div>
              <div><span>风险等级</span><b>{{ selected.riskLevel || '未分级' }}</b></div>
              <div><span>优先级</span><b class="rp-mono">P{{ selected.priority ?? '—' }}</b></div>
              <div><span>处置人</span><b>{{ selected.assignee || '待领取' }}</b></div>
              <div><span>发现时间</span><b class="rp-mono">{{ fmtDate(selected.discoveredAt) }}</b></div>
            </template>
          </div>

          <div class="duty-next">
            <div class="duty-next-title">建议下一步</div>
            <div class="duty-next-row">
              <span class="rp-mono">01</span>
              <p>核对 AI 初筛依据与设备触发值，确认是否达到人工确认条件。</p>
            </div>
            <div class="duty-next-row">
              <span class="rp-mono">02</span>
              <p>需要现场佐证时发起核验；确认后进入预警处置或上报指挥协同。</p>
            </div>
            <div class="duty-next-actions">
              <button type="button" class="rp-btn sm" @click="go('/dashboard/ai-insight')"><Sparkles :size="13" /> AI 研判依据</button>
              <button type="button" class="rp-btn sm" @click="go('/dashboard/field-inspection')"><MapPin :size="13" /> 现场核验</button>
              <button type="button" class="rp-btn sm" @click="go('/dashboard/emergency')"><Zap :size="13" /> 协同处置</button>
            </div>
          </div>
        </div>
        <div v-else class="rp-empty">
          <b>选择左侧一条记录</b>
          <span>查看受理详情与建议下一步</span>
        </div>
      </div>

      <!-- 右：值守概况与快捷入口 -->
      <aside class="duty-side">
        <div class="duty-stats rp-panel">
          <div class="rp-ph">值守概况</div>
          <div class="duty-stat-grid">
            <button v-for="s in stats" :key="s.label" type="button" class="duty-stat" @click="go(s.to)">
              <span>{{ s.label }}</span>
              <b class="rp-mono" :class="s.tone">{{ s.value }}</b>
            </button>
          </div>
        </div>

        <div class="duty-quick rp-panel">
          <div class="rp-ph">受理快捷入口</div>
          <div class="rp-body">
            <button v-for="q in quickLinks" :key="q.to" type="button" class="duty-quick-row" @click="go(q.to)">
              <span class="duty-quick-ico"><component :is="q.icon" :size="14" /></span>
              <span class="duty-quick-txt"><b>{{ q.label }}</b><small>{{ q.desc }}</small></span>
              <span class="rp-dim">→</span>
            </button>
          </div>
        </div>

        <div class="duty-me">
          <div class="duty-me-avatar">{{ (auth.user?.realName || auth.user?.username || '值').slice(0, 1) }}</div>
          <div>
            <b>{{ auth.user?.realName || auth.user?.username || '值班员' }}</b>
            <small>{{ getRoleLabel(auth.role) || '值班员' }} · 当前值班</small>
          </div>
          <button type="button" class="rp-btn sm" @click="go('/dashboard/workbench')">我的工作台</button>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.duty-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 286px minmax(0, 1fr) 268px;
  gap: 12px;
}
.duty-tabs { flex: none; display: flex; border-bottom: 1px solid var(--line); background: #0F1315; }
.duty-tab {
  flex: 1;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink3);
  cursor: pointer;
  border-bottom: 2px solid transparent;
}
.duty-tab em { font-style: normal; font-size: 11px; color: var(--ink4); }
.duty-tab.on { color: var(--ink); font-weight: 600; border-bottom-color: var(--green2); }
.duty-tab.on em { color: var(--green2); }
.duty-queue .rp-body { padding: 2px 0; }
.duty-item {
  width: 100%;
  padding: 11px 14px;
  border-bottom: 1px solid #1B2125;
  cursor: pointer;
  text-align: left;
  position: relative;
}
.duty-item:hover { background: rgba(255, 255, 255, .03); }
.duty-item.on { background: rgba(46, 196, 166, .08); }
.duty-item.on::before { content: ''; position: absolute; left: 0; top: 8px; bottom: 8px; width: 2.5px; background: var(--green2); border-radius: 2px; }
.duty-item-top { display: flex; align-items: center; gap: 8px; }
.duty-item-title { flex: 1; font-size: 12.5px; font-weight: 500; color: var(--ink); }
.duty-item-meta { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 10.5px; color: var(--ink3); white-space: nowrap; overflow: hidden; }
.duty-item-meta span:last-child { margin-left: auto; }

.duty-detail .rp-body { display: flex; flex-direction: column; }
.duty-detail-body { padding: 18px 20px 16px; }
.duty-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
.duty-detail-head h2 { font-size: 19px; font-weight: 600; color: var(--ink); line-height: 1.35; letter-spacing: .01em; }
.duty-detail-head p { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; font-size: 12px; color: var(--ink3); }
.duty-kv { display: grid; grid-template-columns: 1fr 1fr; gap: 0 22px; padding: 8px 0 10px; }
.duty-kv > div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 8px 0; border-bottom: 1px dashed #1E2529; min-width: 0; }
.duty-kv span { font-size: 11.5px; color: var(--ink3); flex: none; }
.duty-kv b { font-size: 12.5px; font-weight: 500; color: var(--ink); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.duty-next { margin-top: auto; padding-top: 14px; }
.duty-next-title { font-size: 11px; letter-spacing: .12em; color: var(--ink3); margin-bottom: 9px; }
.duty-next-row { display: flex; gap: 10px; align-items: flex-start; padding: 6px 0; }
.duty-next-row span { font-size: 10.5px; color: var(--green2); margin-top: 2px; flex: none; }
.duty-next-row p { font-size: 12.5px; color: var(--ink2); line-height: 1.55; }
.duty-next-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 12px; margin-top: 8px; border-top: 1px solid var(--line); }

.duty-side { min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.duty-stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: #1B2125; }
.duty-stat { background: #12171A; padding: 11px 13px; cursor: pointer; text-align: left; }
.duty-stat:hover { background: #172025; }
.duty-stat span { display: block; font-size: 11px; color: var(--ink3); }
.duty-stat b { display: block; margin-top: 5px; font-size: 22px; font-weight: 500; line-height: 1.1; color: var(--ink); }
.duty-stat b.amber { color: var(--amber); }
.duty-stat b.blue { color: #8FB4F0; }
.duty-stat b.green { color: var(--green2); }
.duty-quick { flex: 1; min-height: 0; }
.duty-quick .rp-body { padding: 2px 0; }
.duty-quick-row { width: 100%; display: flex; align-items: center; gap: 9px; padding: 8px 13px; border-bottom: 1px solid #1A2023; cursor: pointer; text-align: left; }
.duty-quick-row:hover { background: rgba(255, 255, 255, .03); }
.duty-quick-ico { width: 26px; height: 26px; display: grid; place-items: center; border-radius: 5px; background: rgba(46, 196, 166, .08); color: var(--green2); flex: none; }
.duty-quick-txt { flex: 1; min-width: 0; }
.duty-quick-txt b { display: block; font-size: 12px; font-weight: 500; color: var(--ink); }
.duty-quick-txt small { display: block; font-size: 10.5px; color: var(--ink3); margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.duty-me { flex: none; display: flex; align-items: center; gap: 9px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: #101416; }
.duty-me-avatar { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: #1A2828; border: 1px solid rgba(46, 196, 166, .28); color: var(--green2); font-size: 12px; flex: none; }
.duty-me > div:nth-child(2) { min-width: 0; flex: 1; }
.duty-me b { display: block; font-size: 12px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.duty-me small { display: block; font-size: 10.5px; color: var(--ink3); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

@media (max-width: 1280px) {
  .duty-grid { grid-template-columns: 260px minmax(0, 1fr); }
  .duty-side { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1.4fr auto; align-items: stretch; }
  .duty-me { align-self: stretch; }
}
@media (max-width: 900px) {
  .duty-grid { grid-template-columns: 1fr; overflow-y: auto; }
  .duty-queue, .duty-detail { min-height: 300px; }
  .duty-side { grid-template-columns: 1fr; }
  .duty-kv { grid-template-columns: 1fr; }
}
</style>