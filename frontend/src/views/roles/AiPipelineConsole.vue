<script setup>
/**
 * AI 工程师 · 模型工程控制台
 * 偏工程流水线：数据源 → 同步 → 模型仓库 → 任务 → 推理服务，一屏看全链路。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Activity, Bot, Cpu, Database, ListChecks, Monitor, Network, Radio, RefreshCw, Server,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import RoleConsoleSkeleton from '../../components/v7/RoleConsoleSkeleton.vue'
import { fmtDate, rowsOf, safeLoad, statusTone, textOf } from '../../utils/roleConsole'

const router = useRouter()
const loading = ref(true)
const error = ref('')
const modelFilter = ref('all')
const models = ref([])
const sources = ref([])
const syncStats = ref({})
const taskStats = ref({})
const tasks = ref([])
const rules = ref([])
const monitor = ref(null)

const onlineModels = computed(() => models.value.filter((m) => String(m.status || '').toUpperCase() === 'ONLINE'))
const filteredModels = computed(() => {
  if (modelFilter.value === 'online') return onlineModels.value
  if (modelFilter.value === 'warn') return models.value.filter((m) => String(m.status || '').toUpperCase() !== 'ONLINE')
  return models.value
})
const onlineSources = computed(() => sources.value.filter((s) => String(s.status || '').toUpperCase() === 'CONNECTED' && s.enabled !== false))
const activeRules = computed(() => rules.value.filter((r) => r.enabled !== false && r.warningRuleActive !== false))

const pipeline = computed(() => {
  const s = syncStats.value || {}
  const t = taskStats.value || {}
  const m = monitor.value || {}
  const up = (m.services || []).filter((svc) => svc.state === 'UP').length
  const totalSvc = (m.services || []).length
  return [
    { no: '01', to: '/dashboard/data-sources', label: '数据源接入', value: `${onlineSources.value.length}/${sources.value.length}`, sub: '在线通道 / 全部来源', icon: Database, tone: onlineSources.value.length ? 'green' : 'amber' },
    { no: '02', to: '/dashboard/data-sync', label: '同步管道', value: `${s.runningTasks ?? 0}/${s.totalTasks ?? 0}`, sub: s.errorTasks ? `${s.errorTasks} 个同步异常` : '运行中 / 任务总数', icon: Radio, tone: s.errorTasks ? 'amber' : 'green' },
    { no: '03', to: '/dashboard/ai-models', label: '模型仓库', value: `${onlineModels.value.length}/${models.value.length}`, sub: '在线版本 / 版本总数', icon: Network, tone: 'green' },
    { no: '04', to: '/dashboard/ai-tasks', label: 'AI 巡检任务', value: `${t.inProgress ?? 0}`, sub: `待处理 ${t.pending ?? 0} · 完成 ${t.done ?? 0}`, icon: Activity, tone: t.pending ? 'blue' : 'green' },
    { no: '05', to: '/dashboard/rule-engine', label: '规则引擎', value: `${activeRules.value.length}/${rules.value.length}`, sub: '已启用 / 规则总数', icon: ListChecks, tone: rules.value.length && activeRules.value.length < rules.value.length ? 'amber' : 'green' },
    { no: '06', to: '/dashboard/system-monitor', label: '推理服务', value: `${up}/${totalSvc}`, sub: '服务探针在线', icon: Monitor, tone: up === totalSvc && totalSvc > 0 ? 'green' : 'amber' },
  ]
})

function go(to) {
  router.push(to).catch(() => {})
}

function modelScore(m) {
  const metrics = m.metrics || {}
  const raw = m.accuracy ?? m.f1Score ?? metrics.f1 ?? metrics.accuracy ?? metrics.r2 ?? metrics.map
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

function permissionLabel(s) {
  if (!s) return '同步中'
  if (s.runningTasks > 0 && s.errorTasks > 0) return '部分异常'
  if (s.runningTasks > 0) return '同步中'
  if (s.online === false) return '离线'
  return '正常'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [mRes, srcRes, syncRes, tsRes, taskRes, ruleRes, monRes] = await Promise.all([
      safeLoad(dashboardApi.listModels(), null),
      safeLoad(dashboardApi.getDataSources(), []),
      safeLoad(dashboardApi.getSyncStats(), {}),
      safeLoad(dashboardApi.getTaskStats(), {}),
      safeLoad(dashboardApi.getTasks({ page: 1, size: 6 }), null),
      safeLoad(dashboardApi.listRules({ page: 1, size: 200 }), null),
      safeLoad(dashboardApi.getSystemMonitor(), null),
    ])
    if (!mRes && !srcRes) error.value = 'AI 工程数据加载失败，请检查后端服务'
    models.value = rowsOf(mRes)
    sources.value = rowsOf(srcRes)
    syncStats.value = syncRes || {}
    taskStats.value = tsRes || {}
    tasks.value = rowsOf(taskRes).slice(0, 6)
    rules.value = rowsOf(ruleRes)
    monitor.value = monRes || null
  } catch (e) {
    error.value = e?.message || '模型工程控制台加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="v7page role-console rp-ai">
    <header class="rp-head">
      <div>
        <div class="rp-kicker">AI ENGINEERING · AI 工程师</div>
        <h1>模型工程控制台</h1>
        <p>造模型不管业务 · 数据源、同步管道、模型仓库与推理任务全链路</p>
      </div>
      <div class="rp-head-actions">
        <button class="rp-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="14" /> {{ loading ? '刷新中…' : '刷新工程链路' }}
        </button>
        <button class="rp-btn pri" type="button" @click="go('/dashboard/ai-models')">
          <Bot :size="14" /> 模型仓库
        </button>
      </div>
    </header>

    <div v-if="error" class="rp-err">
      <span>{{ error }}</span>
      <button class="rp-btn" type="button" @click="load">重试</button>
    </div>

    <RoleConsoleSkeleton v-if="loading" />

    <template v-else>
      <!-- 工程流水线：6 段横向链路 -->
      <div class="ai-flow">
        <button
          v-for="(step, idx) in pipeline"
          :key="step.no"
          type="button"
          class="ai-step"
          :class="{ edge: idx > 0 }"
          @click="go(step.to)"
        >
          <span class="ai-step-no rp-mono">{{ step.no }}</span>
          <component :is="step.icon" :size="15" class="ai-step-ico" />
          <span class="ai-step-txt">
            <small>{{ step.label }}</small>
            <b class="rp-mono" :class="step.tone">{{ step.value }}</b>
            <em>{{ step.sub }}</em>
          </span>
        </button>
      </div>

      <div class="ai-grid">
        <!-- 左：模型仓库表 -->
        <div class="ai-models rp-panel">
          <div class="rp-ph">
            模型仓库 <small>{{ models.length }} 个版本</small>
            <div class="rp-ph-r">
              <button type="button" class="ai-mini-tab" :class="{ on: modelFilter === 'all' }" @click="modelFilter = 'all'">全部</button>
              <button type="button" class="ai-mini-tab" :class="{ on: modelFilter === 'online' }" @click="modelFilter = 'online'">在线</button>
              <button type="button" class="ai-mini-tab" :class="{ on: modelFilter === 'warn' }" @click="modelFilter = 'warn'">其他</button>
            </div>
          </div>
          <div class="ai-model-head">
            <span>模型 / 家族</span><span>版本</span><span>核心指标</span><span>状态</span><span>上线时间</span>
          </div>
          <div class="rp-body">
            <button
              v-for="m in filteredModels"
              :key="m.versionId || m.family"
              type="button"
              class="ai-model-row"
              @click="go('/dashboard/ai-models')"
            >
              <span class="ai-model-name">
                <b>{{ m.name || m.family }}</b>
                <small class="rp-mono">{{ m.family }} · {{ m.modelType || '—' }}</small>
              </span>
              <span class="rp-mono ai-model-ver">{{ m.version || '—' }}</span>
              <span class="ai-model-metric">
                <i class="ai-score-bar"><em :style="{ width: `${Math.min(100, Math.max(4, (modelScore(m) || 0) * 100))}%` }"></em></i>
                <span class="rp-mono">{{ modelScore(m) !== null ? modelScore(m).toFixed(2) : '—' }}</span>
              </span>
              <span><i class="rp-badge" :class="String(m.status || '').toUpperCase() === 'ONLINE' ? 'green' : 'amber'">{{ String(m.status || '').toUpperCase() === 'ONLINE' ? '在线' : textOf(m.status) }}</i></span>
              <span class="rp-mono rp-muted">{{ fmtDate(m.deployedAt, false) }}</span>
            </button>
            <div v-if="!filteredModels.length" class="rp-empty"><b>该筛选下暂无模型</b></div>
          </div>
        </div>

        <!-- 右：数据通道 + 任务进度 -->
        <div class="ai-side">
          <div class="ai-sources rp-panel">
            <div class="rp-ph">
              数据源通道 <small>{{ onlineSources.length }}/{{ sources.length }} 在线</small>
              <div class="rp-ph-r"><span class="rp-link" @click="go('/dashboard/data-sources')">管理 →</span></div>
            </div>
            <div class="rp-body ai-source-list">
              <button v-for="s in sources" :key="s.code || s.id" type="button" class="ai-source-row" @click="go('/dashboard/data-sources')">
                <span class="ai-src-dot" :class="String(s.status || '').toUpperCase() === 'CONNECTED' ? 'on' : 'off'"></span>
                <span class="ai-src-name"><b>{{ s.name || s.code }}</b><small>{{ s.type || '—' }} · {{ fmtDate(s.lastSyncAt) }}</small></span>
                <span class="rp-badge" :class="statusTone(s.status)">{{ String(s.status || '').toUpperCase() === 'CONNECTED' ? '已连接' : textOf(s.status) }}</span>
              </button>
              <div v-if="!sources.length" class="rp-empty"><b>暂无数据源</b></div>
            </div>
          </div>

          <div class="ai-tasks rp-panel">
            <div class="rp-ph">
              AI 巡检任务队列 <small>{{ permissionLabel(syncStats) }}</small>
              <div class="rp-ph-r"><span class="rp-link" @click="go('/dashboard/ai-tasks')">任务中心 →</span></div>
            </div>
            <div class="rp-body">
              <button v-for="t in tasks" :key="t.id || t.taskCode" type="button" class="ai-task-row" @click="go('/dashboard/ai-tasks')">
                <span class="ai-task-head">
                  <b class="rp-ellip">{{ t.name || t.title || '未命名任务' }}</b>
                  <span class="rp-badge" :class="statusTone(t.status)">{{ t.status || '—' }}</span>
                </span>
                <span class="ai-task-meta"><span class="rp-mono">{{ t.taskCode || `#${t.id}` }}</span><span>{{ t.type || '巡检任务' }} · {{ t.owner || '系统' }}</span><span class="rp-mono">{{ Number(t.progress) || 0 }}%</span></span>
                <span class="ai-task-bar"><i :style="{ width: `${Math.min(100, Math.max(2, Number(t.progress) || 0))}%` }"></i></span>
              </button>
              <div v-if="!tasks.length" class="rp-empty"><b>暂无任务记录</b></div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.ai-flow {
  flex: none;
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #0E1214;
  overflow: hidden;
}
.ai-step {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 12px 13px;
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: background .14s ease;
}
.ai-step:hover { background: #151D21; }
.ai-step.edge { border-left: 1px solid var(--line); }
.ai-step-no { position: absolute; right: 9px; top: 8px; font-size: 9.5px; color: #3C464D; letter-spacing: .06em; }
.ai-step-ico { color: var(--green2); flex: none; margin-top: 1px; }
.ai-step-txt { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.ai-step-txt small { font-size: 11px; color: var(--ink3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ai-step-txt b { font-size: 19px; line-height: 1.15; font-weight: 500; color: var(--ink); }
.ai-step-txt b.green { color: var(--green2); }
.ai-step-txt b.amber { color: var(--amber); }
.ai-step-txt b.blue { color: #8FB4F0; }
.ai-step-txt em { font-style: normal; font-size: 10px; color: var(--ink4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.ai-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(300px, .9fr); gap: 12px; }
.ai-mini-tab { height: 24px; padding: 0 8px; border-radius: 4px; font-size: 11px; color: var(--ink3); cursor: pointer; }
.ai-mini-tab:hover { color: var(--ink2); }
.ai-mini-tab.on { background: #1C2529; color: var(--ink); box-shadow: 0 0 0 1px rgba(46, 196, 166, .24) inset; }
.ai-model-head,
.ai-model-row {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) 74px minmax(90px, .9fr) 62px 82px;
  gap: 10px;
  align-items: center;
  padding: 0 16px;
  text-align: left;
}
.ai-model-head { flex: none; height: 30px; background: #0F1315; border-bottom: 1px solid var(--line); font-size: 11px; color: var(--ink3); letter-spacing: .05em; }
.ai-model-row { width: 100%; min-height: 54px; padding-top: 8px; padding-bottom: 8px; border-bottom: 1px solid #1B2125; cursor: pointer; font-size: 12px; color: var(--ink2); }
.ai-model-row:hover { background: rgba(255, 255, 255, .03); }
.ai-model-name { min-width: 0; }
.ai-model-name b { display: block; font-size: 12.5px; font-weight: 500; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ai-model-name small { display: block; margin-top: 2px; font-size: 10px; color: var(--ink4); }
.ai-model-ver { color: var(--ink2); }
.ai-model-metric { display: flex; align-items: center; gap: 7px; min-width: 0; }
.ai-score-bar { flex: 1; height: 3px; background: rgba(255, 255, 255, .08); position: relative; display: block; min-width: 24px; }
.ai-score-bar em { position: absolute; left: 0; top: 0; bottom: 0; background: var(--green2); }
.ai-model-metric > span { font-size: 11px; color: var(--ink2); flex: none; width: 30px; text-align: right; }

.ai-side { min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.ai-sources { flex: none; max-height: 44%; }
.ai-source-list { padding: 2px 0; }
.ai-source-row { width: 100%; display: flex; align-items: center; gap: 9px; padding: 8px 14px; border-bottom: 1px solid #1A2023; cursor: pointer; text-align: left; }
.ai-source-row:hover { background: rgba(255, 255, 255, .03); }
.ai-src-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
.ai-src-dot.on { background: var(--green2); }
.ai-src-dot.off { background: var(--ink4); }
.ai-src-name { flex: 1; min-width: 0; }
.ai-src-name b { display: block; font-size: 12px; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ai-src-name small { display: block; margin-top: 2px; font-size: 10px; color: var(--ink3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ai-tasks { flex: 1; min-height: 0; }
.ai-task-row { width: 100%; display: block; padding: 10px 14px 11px; border-bottom: 1px solid #1A2023; cursor: pointer; text-align: left; }
.ai-task-row:hover { background: rgba(255, 255, 255, .03); }
.ai-task-head { display: flex; align-items: center; gap: 8px; }
.ai-task-head b { flex: 1; font-size: 12.5px; font-weight: 500; color: var(--ink); }
.ai-task-meta { display: flex; align-items: center; gap: 8px; margin-top: 5px; font-size: 10.5px; color: var(--ink3); white-space: nowrap; }
.ai-task-meta span:last-child { margin-left: auto; }
.ai-task-bar { display: block; height: 2px; background: rgba(255, 255, 255, .08); margin-top: 7px; position: relative; }
.ai-task-bar i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--green2); }

@media (max-width: 1240px) {
  .ai-flow { grid-template-columns: repeat(3, 1fr); }
  .ai-step:nth-child(4) { border-left: 0; }
  .ai-step:nth-child(n+4) { border-top: 1px solid var(--line); }
  .ai-grid { grid-template-columns: 1fr; overflow-y: auto; }
  .ai-models { min-height: 320px; }
  .ai-side { min-height: 320px; }
  .ai-sources { max-height: none; }
}
@media (max-width: 760px) {
  .ai-flow { grid-template-columns: repeat(2, 1fr); }
  .ai-step:nth-child(3), .ai-step:nth-child(5) { border-left: 0; }
  .ai-step:nth-child(n+3) { border-top: 1px solid var(--line); }
  .ai-model-head { display: none; }
  .ai-model-row { grid-template-columns: minmax(0, 1fr) 62px; }
  .ai-model-row span:nth-child(2), .ai-model-row span:nth-child(5) { display: none; }
}
</style>