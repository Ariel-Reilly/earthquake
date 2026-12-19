<template>
  <!-- 10 审计日志（v7 设计稿 + 真实操作日志 / 筛选 / 导出） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>审计日志</h1>
          <p>{{ rangeLabel }} {{ fmtNum(total) }} 条　·　保留 180 天　·　最近写入 {{ latestText }}　·　只读　·　不可篡改</p>
        </div>
        <div class="sp"></div>
        <div class="seg">
          <span v-for="r in RANGES" :key="r.value" :class="{ on: range === r.value }" style="cursor:pointer" @click="setRange(r.value)">{{ r.label }}</span>
        </div>
        <span class="btn gh" @click="openFilter">筛选</span><span class="btn" @click="exportReport">导出审计报表</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 300px;gap:16px">
        <!-- 时间流 -->
        <div class="panel">
          <div class="ph2">
            <b>操作流水</b><s>按时间倒序{{ activeFilterText ? ' · ' + activeFilterText : '' }}</s>
            <div class="r" style="display:flex;gap:6px">
              <span class="bd" :class="viewFilter === 'all' ? 'g' : 'k'" style="cursor:pointer" @click="viewFilter = 'all'">全部</span>
              <span class="bd" :class="viewFilter === 'sensitive' ? 'g' : 'k'" style="cursor:pointer" @click="viewFilter = 'sensitive'">敏感操作</span>
              <span class="bd" :class="viewFilter === 'failed' ? 'g' : 'k'" style="cursor:pointer" @click="viewFilter = 'failed'">失败</span>
              <a v-if="activeFilterText" class="lnk k" style="cursor:pointer" @click="clearFilter">清除筛选</a>
            </div>
          </div>
          <div class="scrolly" style="flex:1;min-height:0;padding:4px 20px 8px;position:relative">
            <div style="position:absolute;left:122px;top:12px;bottom:12px;width:1px;background:var(--line)"></div>
            <div v-if="loading && !logs.length" class="v7load" style="height:160px">正在加载审计日志…</div>
            <div v-else-if="!visibleLogs.length" class="v7empty" style="height:180px"><b>该条件下暂无审计记录</b><span>可切换时间范围或清除筛选条件</span></div>
            <div
              v-for="l in visibleLogs"
              :key="l.id"
              style="display:flex;align-items:center;gap:14px;height:66px;position:relative;border-top:1px solid #191E21"
              :style="rowBg(l)"
            >
              <span class="mono" style="width:64px;text-align:right;font-size:12px;flex:none" :style="{ color: timeColor(l) }">{{ fmtHms(l.createdAt) }}</span>
              <span style="width:9px;height:9px;border-radius:50%;position:relative;z-index:1;flex:none;margin-left:-4px" :style="dotStyle(l)"></span>
              <span :style="avatarStyle(userOf(l.operator))" style="width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-size:12px;flex:none">{{ (userOf(l.operator)?.realName || l.operator || '系')[0] }}</span>
              <div style="flex:1;min-width:0">
                <div style="font-size:13px">
                  <b style="font-weight:500">{{ userOf(l.operator)?.realName || (l.operator === 'anonymous' ? '匿名访问' : l.operator) }}</b>
                  <span v-if="userOf(l.operator)" style="color:var(--ink3);font-size:12px;margin-left:7px">{{ roleName(userOf(l.operator).roleCode) }}</span>
                  <span style="margin-left:12px;color:var(--ink2)">{{ moduleLabel(l.moduleName) }} · {{ l.actionName }}</span>
                  <span v-if="isSensitive(l)" class="bd y" style="margin-left:9px;height:20px;font-size:11px">敏感</span>
                </div>
                <div style="font-size:12px;color:var(--ink3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                  <span class="mono" style="color:var(--green2)">{{ l.requestMethod }} {{ l.requestPath }}</span>
                  <template v-if="l.costMs != null"> · {{ l.costMs }} ms</template>
                  <template v-if="l.operator === 'anonymous'"> · 未登录会话</template>
                </div>
              </div>
              <span class="mono" style="font-size:11.5px;color:var(--ink3);width:88px;text-align:right">{{ l.ipAddress || '—' }}</span>
              <span class="bd" :class="isFail(l) ? 'r' : 'g'" style="width:50px;text-align:center">{{ isFail(l) ? '失败' : '成功' }}</span>
            </div>
            <div style="text-align:center;font-size:12px;color:var(--ink3);padding:14px 0 8px;border-top:1px dashed var(--line2)">
              <template v-if="logs.length < total">
                已显示 {{ logs.length }} / {{ fmtNum(total) }} 条 ·
                <a class="lnk" @click="loadMore">{{ loading ? '加载中…' : '加载更早记录 →' }}</a>
              </template>
              <template v-else>已显示全部 {{ logs.length }} 条记录</template>
            </div>
          </div>
        </div>

        <!-- 右 -->
        <div style="display:flex;flex-direction:column;gap:16px;min-height:0">
          <div class="panel" style="flex:none">
            <div class="ph2"><b>异常提示</b><s>{{ sampleFailed.length }} 条</s></div>
            <div style="padding:14px;display:flex;flex-direction:column;gap:10px">
              <div v-if="!sampleFailed.length" style="padding:12px 14px;border-radius:8px;background:#111A17;border:1px solid rgba(46,196,166,.24);font-size:12.5px;color:var(--ink2)">当前时间范围内未发现失败或越权的操作记录</div>
              <div v-for="l in sampleFailed.slice(0, 3)" :key="l.id" style="padding:12px 14px;border-radius:8px;background:#1A1513;border:1px solid rgba(242,114,93,.35)">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <b style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ moduleLabel(l.moduleName) }} · {{ l.actionName }} · {{ userOf(l.operator)?.realName || l.operator }}</b>
                  <span class="bd r" style="flex:none">失败</span>
                </div>
                <div style="font-size:12px;color:var(--ink3);margin-top:5px">{{ fmtMdHms(l.createdAt) }} · {{ l.requestMethod }} {{ l.requestPath }}</div>
              </div>
            </div>
          </div>
          <div class="panel" style="flex:1;min-height:0">
            <div class="ph2"><b>高频动作</b><s>{{ rangeLabel }} · 样本 {{ sample.length }} 条</s></div>
            <div class="scrolly" style="flex:1;min-height:0;padding:16px 18px;display:flex;flex-direction:column;gap:14px">
              <div v-if="!topModules.length" class="v7empty" style="min-height:100px"><b>样本不足</b></div>
              <div v-for="m in topModules" :key="m.name" style="display:flex;align-items:center;gap:10px;font-size:13px">
                <span style="width:72px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ m.name }}</span>
                <div style="flex:1;height:6px;border-radius:3px;background:#1E2326;overflow:hidden"><u :style="{ width: m.pct + '%', background: m.color }" style="display:block;height:100%;border-radius:3px"></u></div>
                <span class="mono" style="width:44px;text-align:right">{{ m.count }}</span>
              </div>
            </div>
            <div style="flex:none;display:flex;justify-content:space-between;padding:13px 18px;border-top:1px solid var(--line);font-size:12px;color:var(--ink3)">
              <span>统计口径</span><span class="mono">最近 {{ sample.length }} 条按模块聚合</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 筛选 -->
    <V7Modal :open="filterOpen" title="筛选审计日志" :width="480" @close="filterOpen = false">
      <div class="v7ov-row"><span>关键字</span><input v-model.trim="draft.keyword" class="v7ov-in" placeholder="操作人 / 模块 / 动作 / 路径" /></div>
      <div class="v7ov-row"><span>动作分组</span>
        <select v-model="draft.action">
          <option value="">全部</option>
          <option value="auth">认证登录</option>
          <option value="warning">预警</option>
          <option value="hazard">隐患</option>
          <option value="task">任务</option>
          <option value="device">设备</option>
          <option value="emergency">应急</option>
          <option value="user">用户与权限</option>
          <option value="settings">系统设置</option>
        </select>
      </div>
      <p class="v7ov-note">筛选条件由服务端执行，统计与流水同步更新。</p>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="resetDraft">重置</button>
        <button class="v7ov-btn" type="button" @click="applyFilter">应用筛选</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, reactive, ref, onMounted } from 'vue'
import { dashboardApi } from '../../services/dashboardApi'
import V7Modal from '../../components/v7/V7Modal.vue'
import { fmtHms, fmtMdHms, fmtNum, fmtAgo } from '../../utils/v7Format'

const emit = defineEmits(['notify'])

const RANGES = [
  { label: '今日', value: '24h' },
  { label: '近 7 天', value: '7' },
  { label: '近 30 天', value: '30' },
  { label: '全部', value: '' },
]
const MODULE_LABEL = {
  auth: '认证登录', warning: '预警', warnings: '预警', hazard: '隐患点', hazards: '隐患点', task: '任务', tasks: '任务',
  device: '设备', devices: '设备', emergency: '应急', user: '用户与权限', users: '用户与权限', role: '角色权限', roles: '角色权限',
  settings: '系统设置', setting: '系统设置', system: '系统管理', confirmation: '会签核验', event: '事件', events: '事件',
  ai: 'AI 研判', sync: '数据同步', datasource: '数据源', resource: '应急资源', audit: '审计', message: '消息', messages: '消息',
  notification: '通知', approval: '审批', inspection: '巡检', common: '业务操作', zone: '区域专项', overview: '综合概览',
}
const SENSITIVE_MODULES = new Set(['users', 'user', 'roles', 'role', 'settings', 'setting', 'system', 'backup', 'audit', 'auth'])

const range = ref('24h')
const keyword = ref('')
const action = ref('')
const pageSize = ref(25)
const logs = ref([])
const total = ref(0)
const loading = ref(false)
const error = ref('')
const viewFilter = ref('all')
const sample = ref([])
const users = ref([])
const roles = ref([])

const filterOpen = ref(false)
const draft = reactive({ keyword: '', action: '' })

function moduleLabel(m) {
  return MODULE_LABEL[m] || m || '系统'
}
function roleName(code) {
  return roles.value.find((r) => r.code === code)?.name || code || '成员'
}
function userOf(name) {
  return users.value.find((u) => u.username === name) || null
}
function isFail(l) {
  return String(l.resultStatus || '').toUpperCase() !== 'SUCCESS'
}
function isSensitive(l) {
  return SENSITIVE_MODULES.has(String(l.moduleName || '').toLowerCase())
}
function rowBg(l) {
  if (isFail(l)) return { background: 'linear-gradient(90deg,rgba(242,114,93,.1),transparent 75%)', margin: '0 -20px', padding: '0 20px' }
  if (isSensitive(l)) return { background: 'linear-gradient(90deg,rgba(226,174,88,.08),transparent 75%)', margin: '0 -20px', padding: '0 20px' }
  return {}
}
function timeColor(l) {
  if (isFail(l)) return 'var(--red)'
  if (isSensitive(l)) return 'var(--amber)'
  return 'var(--ink2)'
}
function dotStyle(l) {
  if (isFail(l)) return { background: 'var(--red)', boxShadow: '0 0 0 3px rgba(242,114,93,.2)' }
  if (isSensitive(l)) return { background: 'var(--amber)', boxShadow: '0 0 0 3px rgba(226,174,88,.18)' }
  return { background: 'var(--green2)', boxShadow: '0 0 0 3px rgba(46,196,166,.18)' }
}
function avatarStyle(u) {
  const colors = [
    ['var(--tint)', 'var(--green2)'],
    ['rgba(132,160,238,.16)', '#AFC0F5'],
    ['rgba(226,174,88,.16)', 'var(--amber)'],
    ['#1C2226', 'var(--ink2)'],
  ]
  const c = colors[(u?.id || 0) % colors.length]
  return { background: c[0], color: c[1] }
}

const rangeLabel = computed(() => {
  if (range.value === '24h') return '今日'
  if (range.value === '7') return '近 7 天'
  if (range.value === '30') return '近 30 天'
  return '全部时段'
})
const activeFilterText = computed(() => {
  const arr = []
  if (keyword.value) arr.push(`关键字「${keyword.value}」`)
  if (action.value) arr.push(`动作 ${MODULE_LABEL[action.value] || action.value}`)
  return arr.join(' · ')
})
const latestText = computed(() => {
  const first = logs.value[0] || sample.value[0]
  return first ? fmtAgo(first.createdAt) : '—'
})
const visibleLogs = computed(() => {
  if (viewFilter.value === 'sensitive') return logs.value.filter(isSensitive)
  if (viewFilter.value === 'failed') return logs.value.filter(isFail)
  return logs.value
})
const sampleFailed = computed(() => sample.value.filter(isFail))
const topModules = computed(() => {
  const map = new Map()
  for (const l of sample.value) {
    const k = l.moduleName || 'system'
    map.set(k, (map.get(k) || 0) + 1)
  }
  const arr = [...map.entries()].map(([k, count]) => ({ name: moduleLabel(k), count, key: k })).sort((a, b) => b.count - a.count).slice(0, 6)
  const max = arr[0]?.count || 1
  const palette = ['var(--green2)', 'var(--green2)', 'var(--blue)', 'var(--amber)', 'var(--amber)', 'var(--red)']
  return arr.map((m, i) => ({ ...m, pct: Math.max(4, Math.round((m.count / max) * 100)), color: palette[Math.min(i, palette.length - 1)] }))
})

function baseParams() {
  const p = { page: 1, size: pageSize.value }
  if (range.value) p.range = range.value
  if (keyword.value) p.keyword = keyword.value
  if (action.value) p.action = action.value
  return p
}

async function fetchSample() {
  try {
    const p = { page: 1, size: 200 }
    if (range.value) p.range = range.value
    const res = await dashboardApi.getAuditLogs(p)
    sample.value = res?.items ?? res?.records ?? []
  } catch {
    sample.value = []
  }
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    const res = await dashboardApi.getAuditLogs(baseParams())
    logs.value = res?.items ?? res?.records ?? []
    total.value = Number(res?.total ?? logs.value.length)
    await fetchSample()
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (loading.value) return
  loading.value = true
  try {
    pageSize.value += 25
    const res = await dashboardApi.getAuditLogs(baseParams())
    logs.value = res?.items ?? res?.records ?? []
    total.value = Number(res?.total ?? logs.value.length)
  } catch (e) {
    emit('notify', `加载失败：${e?.message || e}`)
  } finally {
    loading.value = false
  }
}

function setRange(v) {
  if (range.value === v) return
  range.value = v
  pageSize.value = 25
  reload()
}

function openFilter() {
  draft.keyword = keyword.value
  draft.action = action.value
  filterOpen.value = true
}
function resetDraft() {
  draft.keyword = ''
  draft.action = ''
}
function applyFilter() {
  keyword.value = draft.keyword
  action.value = draft.action
  filterOpen.value = false
  pageSize.value = 25
  viewFilter.value = 'all'
  reload()
}
function clearFilter() {
  keyword.value = ''
  action.value = ''
  pageSize.value = 25
  reload()
}

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
async function exportReport() {
  try {
    const res = await dashboardApi.getAuditLogs({ ...baseParams(), page: 1, size: 500 })
    const rows = res?.items ?? res?.records ?? []
    if (!rows.length) return emit('notify', '当前筛选下没有可导出的审计记录')
    const head = ['时间', '操作人', '模块', '动作', '方法', '路径', '结果', '耗时(ms)', 'IP']
    const lines = [head.join(',')].concat(
      rows.map((l) => [l.createdAt, l.operator, l.moduleName, l.actionName, l.requestMethod, l.requestPath, l.resultStatus, l.costMs, l.ipAddress].map(csvCell).join(','))
    )
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `audit-report-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    emit('notify', `已导出 ${rows.length} 条审计记录`)
  } catch (e) {
    emit('notify', `导出失败：${e?.message || e}`)
  }
}

onMounted(async () => {
  try {
    const [us, rl] = await Promise.all([dashboardApi.getUsers({ page: 1, size: 200 }), dashboardApi.getRoles()])
    users.value = us?.items ?? us?.records ?? []
    roles.value = Array.isArray(rl) ? rl : []
  } catch {
    /* 用户名称映射失败不影响日志展示 */
  }
  reload()
})
</script>