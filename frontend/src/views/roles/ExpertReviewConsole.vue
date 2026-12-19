<script setup>
/**
 * 领域专家 · 专家复核台
 * 偏专业研判：左侧待复核队列、中间阅卷式复核材料、右侧会签台账与知识入口。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Activity, BarChart3, BookOpen, CheckCircle2, ClipboardCheck, FileCheck, FileText, RefreshCw,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import RoleConsoleSkeleton from '../../components/v7/RoleConsoleSkeleton.vue'
import { fmtDate, rowsOf, safeLoad, stateLabel, statusTone, textOf } from '../../utils/roleConsole'

const router = useRouter()
const loading = ref(true)
const error = ref('')
const filter = ref('all')
const queue = ref([])
const selectedId = ref(null)
const confirmStats = ref({})
const approvalStats = ref({})

const filtered = computed(() => {
  if (filter.value === 'high') {
    return queue.value.filter((it) => Number(it.priority) >= 4 || /高|重大|红/.test(String(it.riskLevel || '')))
  }
  if (filter.value === 'pending') {
    return queue.value.filter((it) => ['DETECTED', 'CONFIRMING'].includes(String(it.state || '')))
  }
  return queue.value
})

const selected = computed(() => filtered.value.find((it) => it.id === selectedId.value) || filtered.value[0] || null)

const evidence = computed(() => {
  const it = selected.value
  if (!it) return []
  return [
    { k: '事件来源', v: it.source === 'AI_AUTO' ? 'AI 自动发现（智能监测）' : textOf(it.source) },
    { k: '发现时间', v: fmtDate(it.discoveredAt) },
    { k: '隐患类型', v: it.hazardType || '待补充类型' },
    { k: '风险等级', v: it.riskLevel || '未分级' },
    { k: '所在区域', v: it.regionCode || '—' },
    { k: '空间坐标', v: `${it.longitude ?? '—'}, ${it.latitude ?? '—'}` },
    { k: '当前处置人', v: it.assignee || '待领取' },
    { k: '最近更新时间', v: fmtDate(it.updatedAt) },
  ]
})

const reviewPoints = computed(() => {
  const it = selected.value
  if (!it) return []
  const pts = [
    `核验「${it.title || it.hazardName || it.eventCode}」的触发条件与现场体征是否一致。`,
    '对照灾害类型与历史复核记录，判断是否存在 AI 误报或漏报风险。',
  ]
  if (Number(it.priority) >= 4) pts.push('该事件优先级较高，建议优先完成二次确认并给出会签意见。')
  if (String(it.state || '') === 'DETECTED') pts.push('事件尚处于已发现状态，可先进入核验工作台领取后再提交专业意见。')
  if (!it.assignee) pts.push('当前尚未指派处置人，可转交或签收后再流转。')
  return pts
})

function go(to) {
  router.push(to).catch(() => {})
}

function setFilter(f) {
  filter.value = f
  const list = f === 'high'
    ? queue.value.filter((it) => Number(it.priority) >= 4 || /高|重大|红/.test(String(it.riskLevel || '')))
    : f === 'pending'
      ? queue.value.filter((it) => ['DETECTED', 'CONFIRMING'].includes(String(it.state || '')))
      : queue.value
  selectedId.value = list[0]?.id ?? null
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [q, cStat, aStat] = await Promise.all([
      safeLoad(dashboardApi.getConfirmationQueue({ page: 1, size: 12 }), null),
      safeLoad(dashboardApi.getConfirmationQueueStats(), {}),
      safeLoad(dashboardApi.getApprovalStats(), {}),
    ])
    if (!q) error.value = '复核队列加载失败，请检查后端服务'
    queue.value = rowsOf(q).slice(0, 12)
    confirmStats.value = cStat || {}
    approvalStats.value = aStat || {}
    selectedId.value = queue.value[0]?.id ?? null
  } catch (e) {
    error.value = e?.message || '专家复核台加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="v7page role-console rp-expert">
    <header class="rp-head">
      <div>
        <div class="rp-kicker">EXPERT REVIEW · 领域专家</div>
        <h1>专家复核台</h1>
        <p>专业背书 · 二次确认、会签复核、误报拦截与研判证据调阅</p>
      </div>
      <div class="rp-head-actions">
        <button class="rp-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="14" /> {{ loading ? '刷新中…' : '刷新复核队列' }}
        </button>
        <button class="rp-btn pri" type="button" @click="go('/dashboard/confirmation-workbench')">
          <ClipboardCheck :size="14" /> 进入复核工作台
        </button>
      </div>
    </header>

    <div v-if="error" class="rp-err">
      <span>{{ error }}</span>
      <button class="rp-btn" type="button" @click="load">重试</button>
    </div>

    <RoleConsoleSkeleton v-if="loading" />

    <div v-else class="exp-grid">
      <!-- 左：待复核队列 -->
      <div class="exp-queue rp-panel">
        <div class="rp-ph">待复核核验事件 <small>{{ filtered.length }} 条</small></div>
        <div class="exp-filters">
          <button type="button" :class="{ on: filter === 'all' }" @click="setFilter('all')">全部</button>
          <button type="button" :class="{ on: filter === 'pending' }" @click="setFilter('pending')">待确认</button>
          <button type="button" :class="{ on: filter === 'high' }" @click="setFilter('high')">优先</button>
        </div>
        <div class="rp-body">
          <button
            v-for="it in filtered"
            :key="it.id"
            type="button"
            class="exp-item"
            :class="{ on: selected && it.id === selected.id }"
            @click="selectedId = it.id"
          >
            <div class="exp-item-top">
              <span class="rp-badge dim">核验事件</span>
              <span class="exp-item-code rp-mono">{{ it.eventCode || `#${it.id}` }}</span>
              <span class="rp-badge" :class="Number(it.priority) >= 4 ? 'amber' : 'dim'">P{{ it.priority ?? '—' }}</span>
            </div>
            <b class="exp-item-title">{{ it.title || it.hazardName || '未命名核验事件' }}</b>
            <div class="exp-item-meta">
              <span>隐患 {{ it.hazardCode || '—' }}</span>
              <span>·</span>
              <span>{{ it.riskLevel || '未分级' }}</span>
              <span>·</span>
              <span>{{ stateLabel(it.state) }}</span>
              <span class="exp-item-time rp-mono">{{ fmtDate(it.discoveredAt, false) }}</span>
            </div>
          </button>
          <div v-if="!filtered.length" class="rp-empty"><b>该筛选下暂无复核任务</b><span>切换其他状态查看</span></div>
        </div>
      </div>

      <!-- 中：复核材料（阅卷式纵向文档） -->
      <article class="exp-doc rp-panel">
        <div class="rp-ph">
          复核材料 <small v-if="selected" class="rp-mono">{{ selected.eventCode || `#${selected.id}` }}</small>
          <div class="rp-ph-r">
            <span v-if="selected" class="rp-badge dim">核验事件</span>
            <span v-if="selected" class="rp-badge" :class="statusTone(selected.state)">{{ stateLabel(selected.state) }}</span>
          </div>
        </div>
        <div v-if="selected" class="rp-body exp-doc-body">
          <header class="exp-doc-head">
            <div class="exp-doc-no rp-mono">EXPERT REVIEW SHEET / {{ selected.eventCode || `#${selected.id}` }} · 关联隐患 {{ selected.hazardCode || '—' }}</div>
            <h2>{{ selected.title || selected.hazardName || '未命名核验事件' }}</h2>
            <p>关联隐患 {{ selected.hazardCode || '—' }} · {{ selected.regionCode || '区域待补充' }} · 来源 {{ selected.source === 'AI_AUTO' ? 'AI 自动发现' : textOf(selected.source) }}</p>
          </header>

          <section class="exp-section">
            <h3><span class="rp-mono">01</span> 基础事实</h3>
            <div class="exp-facts">
              <div v-for="row in evidence" :key="row.k">
                <span>{{ row.k }}</span>
                <b>{{ row.v }}</b>
              </div>
            </div>
          </section>

          <section class="exp-section">
            <h3><span class="rp-mono">02</span> 复核要点</h3>
            <ol class="exp-points">
              <li v-for="(pt, i) in reviewPoints" :key="i">{{ pt }}</li>
            </ol>
          </section>

          <section class="exp-section">
            <h3><span class="rp-mono">03</span> 专业结论入口</h3>
            <p class="exp-note">专家意见、会签结论与转派动作在核验工作台中提交，本控制台只做证据调阅与研判入口聚合。</p>
            <div class="exp-actions">
              <button type="button" class="rp-btn pri" @click="go('/dashboard/confirmation-workbench')">
                <FileCheck :size="14" /> 打开人工确认台
              </button>
              <button type="button" class="rp-btn" @click="go('/dashboard/confirmation-workbench?tab=sign')">
                <ClipboardCheck :size="14" /> 会签中心
              </button>
              <button type="button" class="rp-btn" @click="go('/dashboard/ai-insight')">
                <Activity :size="14" /> AI 研判依据
              </button>
            </div>
          </section>
        </div>
        <div v-else class="rp-empty"><b>暂无复核材料</b><span>请从左侧选择一条复核事件</span></div>
      </article>

      <!-- 右：台账与知识入口 -->
      <aside class="exp-side">
        <div class="exp-ledger rp-panel">
          <div class="rp-ph">复核台账</div>
          <div class="exp-ledger-grid">
            <div class="exp-ledger-cell">
              <span>待复核事件</span>
              <b class="rp-mono">{{ confirmStats.pending ?? '—' }}</b>
            </div>
            <div class="exp-ledger-cell">
              <span>今日进入队列</span>
              <b class="rp-mono">{{ confirmStats.today ?? '—' }}</b>
            </div>
            <div class="exp-ledger-cell">
              <span>高风险事件</span>
              <b class="rp-mono amber">{{ confirmStats.highLevel ?? '—' }}</b>
            </div>
            <div class="exp-ledger-cell">
              <span>待审批事项</span>
              <b class="rp-mono">{{ approvalStats.pending ?? '—' }}</b>
            </div>
          </div>
          <div class="exp-ledger-foot">
            <span>累计已审批</span>
            <b class="rp-mono">{{ approvalStats.approved ?? 0 }} 条</b>
          </div>
        </div>

        <div class="exp-knowledge rp-panel">
          <div class="rp-ph">研判知识入口</div>
          <div class="rp-body">
            <button type="button" class="exp-k-row" @click="go('/dashboard/rule-engine')">
              <BookOpen :size="14" /><span><b>规则库</b><small>预警规则与阈值依据</small></span><em>→</em>
            </button>
            <button type="button" class="exp-k-row" @click="go('/dashboard/disaster-forecast')">
              <Activity :size="14" /><span><b>灾害预测</b><small>趋势预测与模型输出</small></span><em>→</em>
            </button>
            <button type="button" class="exp-k-row" @click="go('/dashboard/damage-assessment')">
              <BarChart3 :size="14" /><span><b>灾损评估</b><small>承灾体损失复核参考</small></span><em>→</em>
            </button>
            <button type="button" class="exp-k-row" @click="go('/dashboard/approvals')">
              <CheckCircle2 :size="14" /><span><b>审批中心</b><small>会签与审批记录</small></span><em>→</em>
            </button>
            <button type="button" class="exp-k-row" @click="go('/dashboard/analytics')">
              <FileText :size="14" /><span><b>趋势分析</b><small>历史复核与误报统计</small></span><em>→</em>
            </button>
          </div>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.exp-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr) 250px;
  gap: 12px;
}
.exp-queue .rp-body { padding: 2px 0; }
.exp-filters { flex: none; display: flex; gap: 4px; padding: 8px 12px; border-bottom: 1px solid var(--line); background: #0F1315; }
.exp-filters button { flex: 1; height: 26px; border-radius: 4px; font-size: 11.5px; color: var(--ink3); cursor: pointer; border: 1px solid transparent; }
.exp-filters button:hover { color: var(--ink2); }
.exp-filters button.on { color: var(--ink); background: #1C2529; border-color: rgba(46, 196, 166, .25); }
.exp-item { width: 100%; padding: 11px 14px 12px; border-bottom: 1px solid #1B2125; cursor: pointer; text-align: left; display: block; }
.exp-item:hover { background: rgba(255, 255, 255, .03); }
.exp-item.on { background: rgba(46, 196, 166, .07); box-shadow: 3px 0 0 var(--green2) inset; }
.exp-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.exp-item-code { font-size: 10.5px; color: var(--green2); letter-spacing: .03em; }
.exp-item-title { display: block; margin-top: 6px; font-size: 13px; font-weight: 500; color: var(--ink); line-height: 1.4; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.exp-item-meta { display: flex; align-items: center; gap: 5px; margin-top: 7px; font-size: 10.5px; color: var(--ink3); }
.exp-item-time { margin-left: auto; }

.exp-doc-body { padding: 22px 28px 24px; }
.exp-doc-head { padding-bottom: 16px; border-bottom: 1px solid var(--line); }
.exp-doc-no { font-size: 10px; letter-spacing: .12em; color: var(--green2); }
.exp-doc-head h2 { margin-top: 8px; font-size: 22px; line-height: 1.35; font-weight: 600; letter-spacing: .02em; color: var(--ink); }
.exp-doc-head p { margin-top: 8px; font-size: 12px; color: var(--ink3); line-height: 1.5; }
.exp-section { margin-top: 20px; }
.exp-section h3 { display: flex; align-items: center; gap: 9px; font-size: 13px; font-weight: 600; color: var(--ink); letter-spacing: .04em; }
.exp-section h3 span { color: var(--green2); font-size: 10.5px; letter-spacing: .06em; }
.exp-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 0 26px; margin-top: 6px; }
.exp-facts > div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 9px 0; border-bottom: 1px solid #1C2225; min-width: 0; }
.exp-facts span { font-size: 11.5px; color: var(--ink3); flex: none; }
.exp-facts b { font-size: 12.5px; font-weight: 500; color: var(--ink); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.exp-points { margin: 10px 0 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; }
.exp-points li { font-size: 13px; line-height: 1.7; color: var(--ink2); padding-left: 2px; }
.exp-points li::marker { color: var(--green2); font-family: var(--mono); font-size: 11px; }
.exp-note { margin-top: 10px; font-size: 12px; line-height: 1.7; color: var(--ink3); }
.exp-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }

.exp-side { min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.exp-ledger-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: #1B2125; }
.exp-ledger-cell { background: #12171A; padding: 12px 14px; }
.exp-ledger-cell span { display: block; font-size: 11px; color: var(--ink3); }
.exp-ledger-cell b { display: block; margin-top: 5px; font-size: 23px; font-weight: 500; line-height: 1.1; color: var(--ink); }
.exp-ledger-cell b.amber { color: var(--amber); }
.exp-ledger-foot { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; font-size: 11.5px; color: var(--ink3); border-top: 1px solid var(--line); }
.exp-ledger-foot b { color: var(--ink2); font-weight: 500; }
.exp-knowledge { flex: 1; min-height: 0; }
.exp-knowledge .rp-body { padding: 2px 0; }
.exp-k-row { width: 100%; display: flex; align-items: center; gap: 9px; padding: 9px 13px; border-bottom: 1px solid #1A2023; cursor: pointer; text-align: left; color: var(--green2); }
.exp-k-row:hover { background: rgba(255, 255, 255, .03); }
.exp-k-row > span { flex: 1; min-width: 0; }
.exp-k-row b { display: block; font-size: 12px; font-weight: 500; color: var(--ink); }
.exp-k-row small { display: block; margin-top: 1px; font-size: 10.5px; color: var(--ink3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.exp-k-row em { font-style: normal; color: var(--ink4); font-size: 12px; }

@media (max-width: 1280px) {
  .exp-grid { grid-template-columns: 250px minmax(0, 1fr); }
  .exp-side { grid-column: 1 / -1; display: grid; grid-template-columns: 280px 1fr; }
  .exp-doc { min-height: 440px; }
}
@media (max-width: 900px) {
  .exp-grid { grid-template-columns: 1fr; overflow-y: auto; }
  .exp-queue { min-height: 240px; }
  .exp-side { grid-template-columns: 1fr; }
  .exp-doc-body { padding: 16px; }
  .exp-facts { grid-template-columns: 1fr; }
}
</style>