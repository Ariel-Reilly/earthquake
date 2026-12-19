<template>
  <!-- 08 数据管理（v7 设计稿 + 真实数据源 / 同步任务 / 质量报告） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>数据管理</h1>
          <p>数据管道　·　数据源 {{ sources.length }} 个（在线 {{ connectedCount }}）　·　同步任务 {{ syncStats.totalTasks ?? tasks.length }} 个　·　累计记录 {{ fmtNum(syncStats.totalRecords ?? 0) }} 条　·　覆盖率 {{ Number(integrity.coverage ?? 0).toFixed(1) }}%</p>
        </div>
        <div class="sp"></div>
        <span v-if="canSync" class="btn gh" @click="openHistory">同步记录</span>
        <span v-if="canSourceCreate" class="btn" @click="openCreate">＋ 接入数据源</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div class="tabs" style="flex:none">
        <span v-if="canSources" :class="{ on: tab === 'sources' }" @click="tab = 'sources'">数据源 <em>{{ sources.length }}</em></span>
        <span v-if="canSync" :class="{ on: tab === 'sync' }" @click="tab = 'sync'">同步任务 <em>{{ tasks.length }}</em></span>
        <span v-if="canOpenCatalog" @click="go('/dashboard/data-catalog')">数据目录 →</span>
      </div>

      <!-- 管道 -->
      <div class="panel" style="flex:none;padding:16px 20px 18px">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
          <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
          <b style="font-size:14px;font-weight:600">数据管道</b>
          <span class="mono" style="font-size:11.5px;color:var(--ink3)">INGEST → SYNC → QUALITY</span>
          <a v-if="canSyncManage" class="lnk" style="margin-left:auto" @click="syncAll">{{ syncing ? '同步中…' : '立即同步' }}</a>
        </div>
        <div style="display:flex;align-items:stretch">
          <div style="flex:1;padding:14px 16px;border-radius:4px;background:var(--raised);border:1px solid var(--line);box-shadow:0 1px 0 rgba(255,255,255,.04) inset">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="width:30px;height:30px;border-radius:7px;background:rgba(92,192,223,.14);display:grid;place-items:center;font-size:12.5px;color:#7FD4EC">源</span>
              <b style="font-size:13.5px;font-weight:600">数据源</b>
              <span class="mono" style="margin-left:auto;font-size:24px;font-weight:600">{{ sources.length }}</span>
            </div>
            <div style="font-size:12px;color:var(--ink3);margin-top:10px">已连接 {{ connectedCount }} · 停用 {{ sources.length - connectedCount }}<template v-if="errorSourcesText"> · {{ errorSourcesText }}</template></div>
          </div>
          <div style="width:76px;display:flex;align-items:center;position:relative"><div style="flex:1;height:1px;background:linear-gradient(90deg,rgba(85,223,196,.25),var(--green2))"></div><span style="width:0;height:0;border-left:7px solid var(--green2);border-top:5px solid transparent;border-bottom:5px solid transparent"></span></div>
          <div :style="(syncStats.errorTasks || 0) > 0 ? 'flex:1.15;padding:14px 16px;border-radius:4px;background:var(--raised);border:1px solid rgba(226,174,88,.3)' : 'flex:1.15;padding:14px 16px;border-radius:4px;background:var(--raised);border:1px solid var(--line)'">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="width:30px;height:30px;border-radius:7px;background:rgba(226,174,88,.14);display:grid;place-items:center;font-size:12.5px;color:var(--amber)">同</span>
              <b style="font-size:13.5px;font-weight:600">同步管道</b>
              <span v-if="(syncStats.errorTasks || 0) > 0" class="bd r" style="margin-left:auto">{{ syncStats.errorTasks }} 异常</span>
              <span v-else class="bd g" style="margin-left:auto">运行正常</span>
            </div>
            <div style="display:flex;gap:6px;margin-top:10px;font-size:12px">
              <span class="bd g">进行 {{ syncStats.runningTasks ?? 0 }}</span>
              <span class="bd y">暂停 {{ syncStats.pausedTasks ?? 0 }}</span>
              <span class="bd r">失败 {{ syncStats.errorTasks ?? 0 }}</span>
              <span class="bd k">成功 {{ doneTasks }}</span>
            </div>
          </div>
          <div style="width:76px;display:flex;align-items:center"><div style="flex:1;height:1px;background:linear-gradient(90deg,var(--green2),rgba(85,223,196,.25))"></div><span style="width:0;height:0;border-left:7px solid rgba(85,223,196,.7);border-top:5px solid transparent;border-bottom:5px solid transparent"></span></div>
          <div style="flex:1;padding:14px 16px;border-radius:4px;background:var(--raised);border:1px solid var(--line)">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="width:30px;height:30px;border-radius:7px;background:rgba(46,196,166,.14);display:grid;place-items:center;font-size:12.5px;color:var(--green2)">质</span>
              <b style="font-size:13.5px;font-weight:600">数据质量</b>
              <span class="mono" style="margin-left:auto;font-size:24px;font-weight:600;color:var(--green2)">{{ Number(integrity.coverage ?? 0).toFixed(1) }}</span>
            </div>
            <div style="font-size:12px;color:var(--ink3);margin-top:10px">缺失字段 {{ integrity.missingFields ?? 0 }} · 重复 {{ integrity.duplicates ?? 0 }} · 异常 {{ integrity.anomalies ?? 0 }}</div>
          </div>
          <div style="width:64px;display:flex;align-items:center"><div style="flex:1;height:1px;background:rgba(85,223,196,.3)"></div><span style="width:0;height:0;border-left:7px solid rgba(85,223,196,.6);border-top:5px solid transparent;border-bottom:5px solid transparent"></span></div>
          <div style="width:170px;padding:14px 16px;border-radius:4px;background:var(--raised);border:1px solid var(--line);display:flex;flex-direction:column;justify-content:center">
            <div style="font-size:12px;color:var(--ink3)">累计同步</div>
            <div class="mono" style="font-size:22px;font-weight:600;margin-top:5px">{{ fmtNum(syncStats.totalRecords ?? 0) }}<small style="font-size:12px;color:var(--ink3);margin-left:4px;font-weight:400">条</small></div>
            <div style="font-size:11.5px;color:var(--ink3);margin-top:3px">最近 {{ syncStats.lastSyncAt ? fmtMd(syncStats.lastSyncAt) : '—' }}</div>
          </div>
        </div>
      </div>

      <!-- 数据源视图 -->
      <div v-if="tab === 'sources'" style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 312px;gap:16px">
        <div class="panel">
          <div class="ph2">
            <b>数据源</b><s>{{ sources.length }} 个 · 按最近同步</s>
            <div class="r" style="display:flex;gap:6px">
              <span class="bd" :class="srcFilter === 'all' ? 'g' : 'k'" style="cursor:pointer" @click="srcFilter = 'all'">全部</span>
              <span class="bd" :class="srcFilter === 'bad' ? 'g' : 'k'" style="cursor:pointer" @click="srcFilter = 'bad'">异常 / 停用</span>
              <span class="bd" :class="srcFilter === 'iot' ? 'g' : 'k'" style="cursor:pointer" @click="srcFilter = 'iot'">物联</span>
            </div>
          </div>
          <div class="scrolly" style="flex:1;min-height:0">
            <table>
              <colgroup><col style="width:24%"><col style="width:14%"><col style="width:12%"><col style="width:15%"><col style="width:11%"><col style="width:11%"><col style="width:13%"></colgroup>
              <thead><tr><th>数据源 / 编号</th><th>分类</th><th>频率</th><th>最近同步</th><th>状态</th><th>记录数</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-if="!filteredSources.length"><td colspan="7" style="text-align:center;color:var(--ink3);padding:30px 0">该筛选下暂无数据源</td></tr>
                <tr v-for="s in filteredSources" :key="s.code">
                  <td>
                    <span :class="isOk(s) ? '' : 'c-k'" style="color:var(--ink)">{{ s.name }}</span>
                    <div class="mono" style="font-size:11px;color:var(--ink3);margin-top:2px;font-weight:400">{{ s.code }}</div>
                  </td>
                  <td>{{ sourceTypeLabel(s.type) }}</td>
                  <td>{{ intervalText(s.syncInterval) }}</td>
                  <td class="mono">{{ s.lastSyncAt ? fmtMd(s.lastSyncAt) : '—' }}</td>
                  <td>
                    <span class="st" :class="isOk(s) ? 'g' : 'r'"><i></i>{{ isOk(s) ? '正常' : (s.enabled ? '异常' : '停用') }}</span>
                  </td>
                  <td class="mono">{{ fmtNum(recordsOf(s.code)) }}</td>
                  <td style="white-space:nowrap">
                    <a class="lnk" @click="testSource(s)">测试</a>
                    <a v-if="canSourceEdit" class="lnk k" style="margin-left:8px" @click="toggleSource(s)">{{ s.enabled ? '停用' : '启用' }}</a>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div style="margin-top:auto;flex:none;display:flex;align-items:center;gap:10px;margin:0 16px 14px;padding:11px 14px;border-radius:4px;font-size:12.5px" :style="alertTask ? 'background:var(--raised);border:1px solid rgba(242,114,88,.28)' : 'background:var(--raised);border:1px solid rgba(46,196,166,.24)'">
            <span class="st" :class="alertTask ? 'r' : 'g'"><i></i></span>
            <span style="color:var(--ink2)">{{ alertTask ? `同步任务 ${alertTask.taskId}（${sourceName(alertTask.source)}）失败 · 错误 ${alertTask.errorCount} 次 · 最近同步 ${fmtMd(alertTask.lastSyncAt)}` : '全部数据源连接正常，暂无失败任务' }}</span>
            <a class="lnk" style="margin-left:auto" @click="openHistory">查看日志 →</a>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:16px;min-height:0">
          <div class="panel" style="flex:1;min-height:0">
            <div class="ph2"><b>同步任务</b><s>{{ tasks.length }} 个</s><a class="lnk" style="margin-left:auto" @click="tab = 'sync'">全部 →</a></div>
            <div class="scrolly" style="flex:1;min-height:0;padding:6px 16px 12px;display:flex;flex-direction:column">
              <div v-if="!tasks.length" class="v7empty" style="min-height:100px"><b>暂无同步任务</b></div>
              <div
                v-for="t in tasks"
                :key="t.taskId"
                style="display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid #1B2023;cursor:pointer"
                :title="t.status === 'RUNNING' ? '点击暂停该任务' : '点击立即触发该任务'"
                @click="quickTask(t)"
              >
                <span class="st" :class="taskTone(t.status)"><i></i></span>
                <div style="flex:1;min-width:0">
                  <b style="font-size:13px;font-weight:500;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ sourceName(t.source) }} · {{ t.taskId }}</b>
                  <div style="font-size:11.5px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ t.lastSyncAt ? fmtMd(t.lastSyncAt) : '—' }} · {{ fmtNum(t.recordsSynced ?? 0) }} 条 · 错误 {{ t.errorCount ?? 0 }}</div>
                </div>
                <span class="bd" :class="taskBadgeTone(t.status)">{{ taskStatusLabel(t.status) }}</span>
              </div>
            </div>
          </div>
          <div class="panel" style="flex:none">
            <div class="ph2"><b>数据质量</b><s>{{ integrity.lastCheckedAt ? fmtMd(integrity.lastCheckedAt) + ' 检查' : '实时' }}</s></div>
            <div style="padding:16px 18px 18px;display:flex;flex-direction:column;gap:14px">
              <div v-for="q in qualityRows" :key="q.label" style="display:flex;align-items:center;gap:10px;font-size:13px">
                <span style="width:64px;color:var(--ink2)">{{ q.label }}</span>
                <div style="flex:1;height:6px;border-radius:3px;background:#1E2326;overflow:hidden"><u :style="{ width: q.pct + '%', background: q.color }" style="display:block;height:100%;border-radius:3px"></u></div>
                <span class="mono" style="width:52px;text-align:right">{{ q.text }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 同步任务视图 -->
      <div v-else class="panel" style="flex:1;min-height:0">
        <div class="ph2"><b>同步任务</b><s>{{ tasks.length }} 个 · 点击行内操作可触发 / 暂停</s></div>
        <div class="scrolly" style="flex:1;min-height:0">
          <table>
            <colgroup><col style="width:110px"><col style="width:22%"><col style="width:110px"><col style="width:140px"><col style="width:90px"><col style="width:150px"><col style="width:150px"></colgroup>
            <thead><tr><th>任务号</th><th>数据源</th><th>状态</th><th>已同步记录</th><th>错误数</th><th>最近同步</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-if="!tasks.length"><td colspan="7" style="text-align:center;color:var(--ink3);padding:30px 0">暂无同步任务</td></tr>
              <tr v-for="t in tasks" :key="t.taskId">
                <td class="mono">{{ t.taskId }}</td>
                <td><span style="color:var(--ink)">{{ sourceName(t.source) }}</span><div class="mono" style="font-size:11px;color:var(--ink3);margin-top:2px">{{ t.source }}</div></td>
                <td><span class="bd" :class="taskBadgeTone(t.status)">{{ taskStatusLabel(t.status) }}</span></td>
                <td class="mono">{{ fmtNum(t.recordsSynced ?? 0) }}</td>
                <td class="mono" :class="t.errorCount ? 'c-r' : ''">{{ t.errorCount ?? 0 }}</td>
                <td class="mono">{{ t.lastSyncAt ? fmtMd(t.lastSyncAt) : '—' }}</td>
                <td style="white-space:nowrap">
                  <a v-if="canSyncManage && t.status === 'RUNNING'" class="lnk k" @click="pauseTask(t)">暂停</a>
                  <a v-if="canSyncManage && t.status !== 'RUNNING'" class="lnk" @click="triggerTask(t)">立即触发</a>
                  <a class="lnk k" style="margin-left:10px" @click="openHistory(t)">记录</a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- 同步记录 -->
    <V7Modal :open="historyOpen" :title="historyTitle" :width="620" @close="historyOpen = false">
      <div v-if="historyLoading" class="v7ov-note">正在加载同步记录…</div>
      <div v-else-if="!history.length" class="v7ov-note">暂无同步记录</div>
      <table v-else style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead><tr style="color:#7F8990;text-align:left"><th style="padding:6px 4px">任务</th><th style="padding:6px 4px">数据源</th><th style="padding:6px 4px">状态</th><th style="padding:6px 4px">记录数</th><th style="padding:6px 4px">时间</th></tr></thead>
        <tbody>
          <tr v-for="h in history" :key="h.id" style="border-top:1px solid #222A2E">
            <td style="padding:7px 4px">{{ h.taskName || h.taskId }}</td>
            <td style="padding:7px 4px;color:#BAC3C9">{{ h.sourceName || h.source }}</td>
            <td style="padding:7px 4px">{{ historyStatusLabel(h.status) }}</td>
            <td style="padding:7px 4px" class="mono">{{ fmtNum(h.recordsProcessed ?? 0) }}</td>
            <td style="padding:7px 4px" class="mono">{{ fmtMd(h.finishedAt || h.startedAt) }}</td>
          </tr>
        </tbody>
      </table>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="historyOpen = false">关闭</button>
      </template>
    </V7Modal>

    <!-- 接入数据源 -->
    <V7Modal :open="createOpen" title="接入数据源" :width="540" @close="createOpen = false">
      <div class="v7ov-grid">
        <div class="v7ov-row"><span>数据源名称</span><input v-model="form.name" class="v7ov-in" placeholder="如：区县水务 API" /></div>
        <div class="v7ov-row"><span>编号</span><input v-model="form.code" class="v7ov-in" placeholder="如：ds_water_api" /></div>
        <div class="v7ov-row"><span>分类</span>
          <select v-model="form.type">
            <option value="satellite">卫星影像</option><option value="weather">气象</option><option value="mqtt">物联接入</option><option value="terrain">地形</option><option value="hydrology">水文</option>
          </select>
        </div>
        <div class="v7ov-row"><span>认证方式</span>
          <select v-model="form.authType"><option value="TOKEN">TOKEN</option><option value="API_KEY">API_KEY</option><option value="OAuth2">OAuth2</option><option value="BASIC">BASIC</option></select>
        </div>
      </div>
      <div class="v7ov-row"><span>接入地址</span><input v-model="form.endpoint" class="v7ov-in" placeholder="https:// 或 tcp://" /></div>
      <div class="v7ov-row"><span>同步间隔（秒）</span><input v-model.number="form.syncInterval" class="v7ov-in" type="number" min="10" /></div>
      <p v-if="formError" style="color:#FF9785;font-size:12.5px;margin:4px 0 0">{{ formError }}</p>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="createOpen = false">取消</button>
        <button class="v7ov-btn" type="button" :disabled="busy" @click="submitCreate">{{ busy ? '提交中…' : '接入' }}</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, reactive, ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthRole, hasPermission, canAccessPath } from '../../stores/auth'
import V7Modal from '../../components/v7/V7Modal.vue'
import { fmtMd, fmtNum } from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const route = useRoute()
const router = useRouter()
const role = getAuthRole()
/* 数据管理是数据源 / 同步 / 目录三段合并页，按角色权限只加载/展示对应段。
 * 例如系统管理员只有 sync:view：从 /dashboard/data-sync 进入后只显示同步任务，不请求数据源与目录接口。 */
const canSources = hasPermission(role, 'datasource:view')
const canSync = hasPermission(role, 'sync:view')
const canCatalog = hasPermission(role, 'data:catalog:view')
const canOpenCatalog = canCatalog && canAccessPath(role, '/dashboard/data-catalog') && canAccessPath(role, '/dashboard/data-manage')
const canSourceCreate = hasPermission(role, 'datasource:create')
const canSourceEdit = hasPermission(role, 'datasource:edit')
const canSyncManage = hasPermission(role, 'sync:manage')
const wantedTab = String(route.query.tab || '')
const initialTab = wantedTab === 'sync' && canSync
  ? 'sync'
  : wantedTab === 'sources' && canSources
    ? 'sources'
    : canSources ? 'sources' : canSync ? 'sync' : 'sources'

const error = ref('')
const tab = ref(initialTab)
const srcFilter = ref('all')
const sources = ref([])
const syncStats = ref({})
const tasks = ref([])
const integrity = ref({})
const syncing = ref(false)
const busy = ref(false)

const historyOpen = ref(false)
const historyLoading = ref(false)
const history = ref([])
const historyTitle = ref('同步记录')
const historySource = ref('')
const historyTaskId = ref('')

const createOpen = ref(false)
const formError = ref('')
const form = reactive({ name: '', code: '', type: 'weather', authType: 'TOKEN', endpoint: '', syncInterval: 300 })

function go(p) {
  router.push(p)
}

const SOURCE_TYPE = {
  satellite: '卫星 / 影像', weather: '气象 / 降雨', mqtt: '物联 / 接入', terrain: '地形 / 高程', hydrology: '水文 / 水位',
}
function sourceTypeLabel(t) {
  return SOURCE_TYPE[t] || t || '其他'
}
function intervalText(sec) {
  const n = Number(sec) || 0
  if (n >= 86400) return n % 86400 === 0 ? `每 ${n / 86400} 日` : `${(n / 86400).toFixed(1)} 日`
  if (n >= 3600) return `每 ${n / 3600} 小时`
  if (n >= 60) return `${n / 60} 分钟`
  return `${n} 秒`
}
function isOk(s) {
  return s.enabled !== false && s.status === 'CONNECTED'
}
const connectedCount = computed(() => sources.value.filter(isOk).length)
const errorSourcesText = computed(() => {
  const bad = sources.value.filter((s) => !isOk(s))
  if (!bad.length) return ''
  return bad.length === 1 ? `${bad[0].name} ${bad[0].enabled === false ? '已停用' : '连接异常'}` : `${bad.length} 个异常`
})
const filteredSources = computed(() => {
  let list = [...sources.value]
  if (srcFilter.value === 'bad') list = list.filter((s) => !isOk(s))
  if (srcFilter.value === 'iot') list = list.filter((s) => s.type === 'mqtt')
  return list
})
function sourceName(code) {
  return sources.value.find((s) => s.code === code)?.name || code || '—'
}
function recordsOf(sourceCode) {
  return tasks.value.filter((t) => t.source === sourceCode).reduce((a, t) => a + (Number(t.recordsSynced) || 0), 0)
}
const doneTasks = computed(() => tasks.value.filter((t) => t.status === 'COMPLETED').length)
const alertTask = computed(() => tasks.value.find((t) => t.status === 'ERROR') || null)

const TASK_LABEL = { RUNNING: '进行中', COMPLETED: '成功', PAUSED: '已暂停', ERROR: '失败' }
function taskStatusLabel(s) {
  return TASK_LABEL[s] || s || '—'
}
function taskBadgeTone(s) {
  return { RUNNING: 'g', COMPLETED: 'k', PAUSED: 'y', ERROR: 'r' }[s] || 'k'
}
function taskTone(s) {
  return { RUNNING: 'g', COMPLETED: '', PAUSED: 'y', ERROR: 'r' }[s] || ''
}
function historyStatusLabel(s) {
  return { RUNNING: '进行中', SUCCESS: '成功', COMPLETED: '成功', FAILED: '失败', ERROR: '失败', PAUSED: '已暂停' }[s] || s || '—'
}

const qualityRows = computed(() => {
  const cov = Number(integrity.value.coverage ?? 0)
  const missing = Number(integrity.value.missingFields ?? 0)
  const dup = Number(integrity.value.duplicates ?? 0)
  const anom = Number(integrity.value.anomalies ?? 0)
  return [
    { label: '数据覆盖率', pct: cov, text: cov.toFixed(1) + '%', color: cov >= 99 ? 'var(--green2)' : 'var(--amber)' },
    { label: '字段完整性', pct: missing === 0 ? 100 : Math.max(0, 100 - Math.min(missing, 100)), text: missing === 0 ? '100%' : missing + ' 缺失', color: missing === 0 ? 'var(--green2)' : 'var(--amber)' },
    { label: '记录唯一性', pct: dup === 0 ? 100 : Math.max(0, 100 - Math.min(dup, 100)), text: dup === 0 ? '100%' : dup + ' 重复', color: dup === 0 ? 'var(--green2)' : 'var(--amber)' },
    { label: '异常记录', pct: anom === 0 ? 100 : Math.max(0, 100 - Math.min(anom, 100)), text: anom === 0 ? '0 条' : anom + ' 条', color: anom === 0 ? 'var(--green2)' : 'var(--red)' },
  ]
})

async function openHistory(task) {
  // 模板里 `@click="openHistory"` 会把 MouseEvent 传进来；只有带 taskId 的对象才是任务
  const t = task && typeof task === 'object' && task.taskId ? task : null
  historyOpen.value = true
  historyLoading.value = true
  history.value = []
  historyTaskId.value = t?.taskId || ''
  historySource.value = t?.source || ''
  historyTitle.value = t ? `同步记录 · ${t.taskId}` : '同步记录'
  try {
    const res = await dashboardApi.getSyncHistory({ page: 1, size: 30 })
    let rows = res?.items ?? res?.records ?? []
    if (historySource.value) {
      const bySource = rows.filter((r) => String(r.source || '') === String(historySource.value))
      const byName = rows.filter((r) => String(r.sourceName || '') === String(historySource.value))
      const f = bySource.length ? bySource : byName
      if (f.length) rows = f
    } else if (historyTaskId.value) {
      const f = rows.filter((r) => String(r.taskId) === String(historyTaskId.value).replace('SYNC-', ''))
      if (f.length) rows = f
    }
    history.value = rows
  } catch (e) {
    emit('notify', `加载同步记录失败：${e?.message || e}`)
  } finally {
    historyLoading.value = false
  }
}

async function quickTask(t) {
  if (t.status === 'RUNNING') await pauseTask(t)
  else await triggerTask(t)
}

async function triggerTask(t) {
  try {
    await dashboardApi.triggerSyncTask(t.taskId)
    emit('notify', `已触发同步任务 ${t.taskId}`)
    await reload()
  } catch (e) {
    emit('notify', `触发失败：${e?.message || e}`)
  }
}

async function pauseTask(t) {
  try {
    await dashboardApi.pauseSyncTask(t.taskId)
    emit('notify', `已暂停同步任务 ${t.taskId}`)
    await reload()
  } catch (e) {
    emit('notify', `暂停失败：${e?.message || e}`)
  }
}

async function syncAll() {
  if (syncing.value) return
  const targets = tasks.value.filter((t) => t.status !== 'RUNNING')
  if (!targets.length) return emit('notify', '所有同步任务均在运行中')
  syncing.value = true
  let ok = 0
  for (const t of targets) {
    try {
      await dashboardApi.triggerSyncTask(t.taskId)
      ok++
    } catch {
      /* 单个失败不影响其它 */
    }
  }
  syncing.value = false
  emit('notify', `已触发 ${ok} / ${targets.length} 个同步任务`)
  await reload()
}

async function testSource(s) {
  try {
    const res = await dashboardApi.testDataSource(s.code)
    emit('notify', res?.message || `「${s.name}」连接测试通过`)
  } catch (e) {
    emit('notify', `「${s.name}」连接测试失败：${e?.message || e}`)
  }
}

async function toggleSource(s) {
  try {
    await dashboardApi.toggleDataSource(s.code, !s.enabled)
    emit('notify', `已${s.enabled ? '停用' : '启用'}数据源：${s.name}`)
    await reload()
  } catch (e) {
    emit('notify', `操作失败：${e?.message || e}`)
  }
}

function openCreate() {
  Object.assign(form, { name: '', code: '', type: 'weather', authType: 'TOKEN', endpoint: '', syncInterval: 300 })
  formError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  if (!form.name.trim()) return (formError.value = '请输入数据源名称')
  if (!/^[a-z0-9_]+$/i.test(form.code.trim())) return (formError.value = '编号仅支持字母、数字和下划线')
  if (!form.endpoint.trim()) return (formError.value = '请输入接入地址')
  busy.value = true
  formError.value = ''
  try {
    await dashboardApi.createDataSource({
      name: form.name.trim(),
      code: form.code.trim(),
      type: form.type,
      authType: form.authType,
      endpoint: form.endpoint.trim(),
      syncInterval: Number(form.syncInterval) || 300,
      enabled: true,
    })
    emit('notify', `已接入数据源：${form.name.trim()}`)
    createOpen.value = false
    await reload()
  } catch (e) {
    formError.value = e?.message || '接入失败'
  } finally {
    busy.value = false
  }
}

async function reload() {
  error.value = ''
  try {
    const [ds, st, tk, ig] = await Promise.all([
      canSources ? dashboardApi.getDataSources().catch(() => []) : Promise.resolve([]),
      canSync ? dashboardApi.getSyncStats().catch(() => ({})) : Promise.resolve({}),
      canSync ? dashboardApi.getSyncTasks().catch(() => []) : Promise.resolve([]),
      canSync ? dashboardApi.getIntegrityReport().catch(() => ({})) : Promise.resolve({}),
    ])
    sources.value = Array.isArray(ds) ? ds : ds?.items ?? []
    syncStats.value = st || {}
    tasks.value = Array.isArray(tk) ? tk : tk?.items ?? []
    integrity.value = ig || {}
  } catch (e) {
    error.value = e?.message || '未知错误'
  }
}

onMounted(reload)
</script>