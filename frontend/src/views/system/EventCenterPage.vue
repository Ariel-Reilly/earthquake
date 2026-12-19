<template>
  <!-- 14 事件中心（v7 设计稿 + 真实统一事件 / 状态流转 / 台账导出） -->
  <div class="v7page">
    <div class="stage" style="gap:14px">
      <div class="ph">
        <div>
          <h1>事件中心</h1>
          <p>事件库　·　共 {{ total }} 起　·　在办 {{ statActive }} 起　·　已闭环 {{ statClosed }} 起　·　已驳回 {{ statRejected }} 起</p>
        </div>
        <div class="sp"></div>
        <div class="seg">
          <span v-for="r in RANGES" :key="r.label" :class="{ on: rangeDays === r.days }" style="cursor:pointer" @click="rangeDays = r.days">{{ r.label }}</span>
        </div>
        <span class="btn gh" @click="exportLedger">导出事件台账</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div class="tabs" style="flex:none">
        <span @click="go('/dashboard/warnings')">预警列表 <em>{{ warningTotal }}</em></span>
        <span class="on">事件中心 <em>{{ total }}</em></span>
      </div>

      <!-- 单一工作面：事件台账 + 右侧详情 -->
      <div class="panel" style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 316px;gap:0;overflow:hidden">
        <!-- 左：台账 -->
        <div style="display:flex;flex-direction:column;min-height:0;min-width:0">
          <div style="flex:none;display:flex;align-items:center;gap:16px;padding:0 18px;height:46px;border-bottom:1px solid var(--line)">
            <b style="font-size:13px;font-weight:600">事件台账</b>
            <span style="font-size:12.5px;color:var(--ink3)">共 {{ ranged.length }} 起</span>
            <div style="margin-left:auto;display:flex;align-items:center;gap:18px;font-size:12.5px">
              <span v-for="t in tableTabs" :key="t.key" style="cursor:pointer;display:inline-flex;align-items:center;height:44px" :style="tableFilter === t.key ? { color: 'var(--ink)', borderBottom: '2px solid var(--green2)' } : { color: 'var(--ink3)' }" @click="tableFilter = t.key; page = 1">
                {{ t.label }} <em class="mono" style="font-style:normal;margin-left:5px;font-size:11.5px;color:var(--ink3)">{{ t.count }}</em>
              </span>
            </div>
          </div>
          <div class="scrolly" style="flex:1;min-height:0">
            <table>
              <colgroup><col style="width:29%"><col style="width:8%"><col style="width:10%"><col style="width:11%"><col style="width:15%"><col style="width:11%"><col style="width:16%"></colgroup>
              <thead><tr><th>事件 / 编号</th><th>类型</th><th>等级</th><th>状态</th><th>责任人</th><th>时长</th><th>发生时间</th></tr></thead>
              <tbody>
                <tr v-if="loading && !items.length"><td colspan="7" style="text-align:center;color:var(--ink3);padding:30px 0">正在加载事件台账…</td></tr>
                <tr v-else-if="!paged.length"><td colspan="7" style="text-align:center;color:var(--ink3);padding:30px 0">该条件下暂无事件</td></tr>
                <tr v-for="e in paged" :key="e.eventCode" :class="{ sel: selCode === e.eventCode }" style="cursor:pointer" @click="select(e.eventCode)">
                  <td>
                    <span class="pri">{{ e.title || e.eventCode }}</span>
                    <div class="mono" style="font-size:11px;color:var(--ink3);margin-top:2px;font-weight:400">{{ e.eventCode }}</div>
                  </td>
                  <td>{{ hazardTypeName(e.hazardType, '其他') }}</td>
                  <td><span class="bd" :class="riskTone(e.riskLevel)">{{ e.riskLevel || '—' }}</span></td>
                  <td><span class="st" :class="stateInfo(e.state).dot"><i></i>{{ stateInfo(e.state).label }}</span></td>
                  <td style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:0" :title="e.owner">{{ e.owner || '—' }}</td>
                  <td class="mono">{{ durationText(e) }}</td>
                  <td class="mono c-k">{{ fmtMd(e.discoveredAt || e.createdAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div style="margin-top:auto;flex:none;display:flex;align-items:center;justify-content:space-between;padding:12px 18px;border-top:1px solid var(--line);font-size:12px;color:var(--ink3)">
            <span>显示第 {{ ranged.length ? (page - 1) * pageSize + 1 : 0 }} – {{ Math.min(page * pageSize, filtered.length) }} 条 · 共 {{ filtered.length }} 起</span>
            <span style="display:inline-flex;gap:14px">
              <a class="lnk" :class="{ k: page <= 1 }" style="cursor:pointer" @click="prevPage">上一页</a>
              <a class="lnk" :class="{ k: page >= totalPages }" style="cursor:pointer" @click="nextPage">下一页 →</a>
            </span>
          </div>
        </div>

        <!-- 右：事件详情 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--line)">
          <template v-if="detail">
            <div style="flex:none;padding:14px 18px 12px;border-bottom:1px solid var(--line)">
              <div style="display:flex;align-items:center;gap:8px">
                <span class="bd" :class="riskTone(detail.riskLevel)">{{ detail.riskLevel || '未分级' }}</span>
                <b class="mono" style="font-size:13px;font-weight:600">{{ detail.eventCode }}</b>
                <span class="bd" :class="stateInfo(detail.state).tone" style="margin-left:auto">{{ stateInfo(detail.state).label }}</span>
              </div>
              <h3 style="font-size:17px;font-weight:600;margin-top:10px;line-height:1.4">{{ detail.title || detail.eventCode }}</h3>
              <div style="font-size:12.5px;color:var(--ink3);margin-top:4px">{{ regionName(detail.regionCode) }} · {{ hazardTypeName(detail.hazardType, '未分类') }} · {{ detail.name || '—' }}</div>
            </div>
            <div style="flex:none;padding:8px 18px 10px;border-bottom:1px solid var(--line);display:grid;grid-template-columns:auto 1fr;gap:8px 14px;font-size:13px">
              <span style="color:var(--ink3)">关联隐患</span><span>{{ detail.hazardCode || '—' }}</span>
              <span style="color:var(--ink3)">关联预警</span><span class="mono">{{ detail.warningCode || '—' }}</span>
              <span style="color:var(--ink3)">关联应急</span><span class="mono">{{ detail.emergencyCode || '—' }}</span>
              <span style="color:var(--ink3)">责任单位</span><span>{{ detail.owner || '—' }}</span>
              <span style="color:var(--ink3)">数据来源</span><span>{{ sourceLabel(detail.source) }}</span>
              <span style="color:var(--ink3)">处置时长</span><span class="mono">{{ durationText(detail) }}</span>
            </div>
            <div class="scrolly" style="flex:1;min-height:0;padding:12px 18px 0">
              <div style="font-size:13px;font-weight:600;margin-bottom:8px">流转记录 <span class="mono" style="font-weight:400;color:var(--ink3);margin-left:5px;font-size:12px">{{ timeline.length }} 条</span></div>
              <div v-for="(t, i) in timeline" :key="i" style="display:flex;gap:10px;padding:0 0 9px">
                <span style="width:7px;height:7px;border-radius:50%;margin-top:5px;flex:none" :style="{ background: t.color }"></span>
                <div>
                  <div style="font-size:13px"><b style="font-weight:500">{{ t.title }}</b><span class="mono" style="font-size:11.5px;color:var(--ink3);margin-left:8px">{{ fmtMd(t.time) }}</span></div>
                  <div style="font-size:12px;color:var(--ink3);margin-top:1px">{{ t.desc }}</div>
                </div>
              </div>
            </div>
            <div style="flex:none;padding:14px 18px 16px;border-top:1px solid var(--line);display:flex;gap:10px;flex-wrap:wrap">
              <template v-if="triggers.length">
                <span v-for="(t, i) in triggers" :key="t.trigger" class="btn" :class="{ gh: i > 0 }" :style="i === 0 ? 'flex:1' : 'flex:1'" @click="doTransition(t)">{{ t.label }}</span>
              </template>
              <span v-else style="font-size:12.5px;color:var(--ink3)">当前状态「{{ stateInfo(detail.state).label }}」暂无可用流转操作</span>
            </div>
          </template>
          <div v-else class="v7empty" style="flex:1"><b>请选择左侧事件查看详情</b><span>支持按状态筛选与状态流转</span></div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthUser } from '../../stores/auth'
import { v7Confirm, v7Ask } from '../../composables/useV7Ui'
import { fmtMd, hoursBetween, regionName, hazardTypeName, riskTone, eventStateInfo } from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const router = useRouter()
const me = getAuthUser() || {}

const RANGES = [
  { label: '全部', days: 0 },
  { label: '近 7 天', days: 7 },
  { label: '近 30 天', days: 30 },
]
const SOURCE_LABEL = { AI_AUTO: 'AI 自动识别', MANUAL_REPORT: '人工上报', DEVICE: '设备触发', SYSTEM: '系统生成', MANUAL: '人工录入' }
const TRIGGER_LABEL = {
  AI_DETECT: 'AI 识别', MANUAL_REPORT: '人工上报', START_CONFIRM: '开始确认', CONFIRM: '人工确认', REJECT: '驳回', DISMISS: '忽略',
  ISSUE_WARNING: '发布预警', TRIGGER_EMERGENCY: '启动应急', CLOSE: '关闭', REOPEN: '重新打开',
}

const error = ref('')
const loading = ref(false)
const items = ref([])
const total = ref(0)
const stats = ref({})
const warningTotal = ref(0)
const rangeDays = ref(0)
const tableFilter = ref('all')
const page = ref(1)
const pageSize = 10
const selCode = ref('')
const detail = ref(null)
const detailLoading = ref(false)

function go(p) {
  router.push(p)
}
function stateInfo(s) {
  return eventStateInfo(s)
}
function sourceLabel(s) {
  return SOURCE_LABEL[s] || s || '—'
}
function triggerLabel(t) {
  return TRIGGER_LABEL[t] || t || '—'
}
function durationText(e) {
  if (!e) return '—'
  const end = ['CLOSED', 'REJECTED'].includes(e.state) ? (e.currentStateSince || e.updatedAt) : Date.now()
  const h = hoursBetween(e.discoveredAt || e.createdAt, end)
  if (h == null) return '—'
  return h >= 1 ? h.toFixed(1) + ' h' : Math.max(1, Math.round(h * 60)) + ' min'
}

const IN_ACTIVE = new Set(['DETECTED', 'CONFIRMING', 'CONFIRMED', 'WARNING_ISSUED', 'EMERGENCY_ACTIVE'])
const statActive = computed(() => IN_ACTIVE ? Object.entries(stats.value || {}).filter(([k]) => IN_ACTIVE.has(k)).reduce((a, [, v]) => a + (Number(v) || 0), 0) : 0)
const statClosed = computed(() => Number(stats.value?.CLOSED || 0))
const statRejected = computed(() => Number(stats.value?.REJECTED || 0))

const ranged = computed(() => {
  if (!rangeDays.value) return items.value
  const cutoff = Date.now() - rangeDays.value * 86400000
  return items.value.filter((e) => {
    const t = new Date(e.discoveredAt || e.createdAt).getTime()
    return !isNaN(t) && t >= cutoff
  })
})
const tableTabs = computed(() => {
  const arr = ranged.value
  return [
    { key: 'all', label: '全部', count: arr.length },
    { key: 'active', label: '在办', count: arr.filter((e) => IN_ACTIVE.has(e.state)).length },
    { key: 'closed', label: '已闭环', count: arr.filter((e) => e.state === 'CLOSED').length },
    { key: 'rejected', label: '已驳回', count: arr.filter((e) => e.state === 'REJECTED').length },
  ]
})
const filtered = computed(() => {
  const arr = ranged.value
  if (tableFilter.value === 'active') return arr.filter((e) => IN_ACTIVE.has(e.state))
  if (tableFilter.value === 'closed') return arr.filter((e) => e.state === 'CLOSED')
  if (tableFilter.value === 'rejected') return arr.filter((e) => e.state === 'REJECTED')
  return arr
})
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)))
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))

const triggers = computed(() => (detail.value ? dashboardApi.computeAvailableTriggers(detail.value.state) : []))

const timeline = computed(() => {
  const d = detail.value
  if (!d) return []
  const list = []
  list.push({
    title: '事件生成', time: d.discoveredAt || d.createdAt, color: '#F2725D',
    desc: `${sourceLabel(d.source)} · ${d.title || d.eventCode}${d.detectionConfidence ? ' · 检测置信度 ' + Number(d.detectionConfidence).toFixed(2) : ''}`,
  })
  if (d.lastTransitionAt || d.currentStateSince) {
    const st = stateInfo(d.state)
    const color = st.dot === 'r' ? '#F2725D' : st.dot === 'g' ? '#2EC4A6' : st.dot === 'y' ? '#E2AE58' : '#5CC0DF'
    list.push({ title: `进入「${st.label}」`, time: d.currentStateSince || d.lastTransitionAt, color, desc: `触发动作：${triggerLabel(d.lastTrigger)}` })
  }
  if (['CLOSED', 'REJECTED'].includes(d.state)) {
    list.push({ title: '闭环处理', time: d.currentStateSince || d.updatedAt || d.lastTransitionAt, color: '#2EC4A6', desc: `处理人 ${d.closedBy || '系统'}${d.closeReason ? ' · 原因 ' + d.closeReason : ''}` })
  }
  const av = dashboardApi.computeAvailableTriggers(d.state).map((t) => t.label).join(' / ')
  list.push({ title: av ? '待流转' : '终态', time: d.updatedAt || d.lastTransitionAt || d.createdAt, color: av ? '#E2AE58' : '#7F8990', desc: av ? `可用操作：${av}` : '当前状态无可用流转' })
  return list.filter((t) => t.time)
})

function prevPage() {
  if (page.value > 1) page.value--
}
function nextPage() {
  if (page.value < totalPages.value) page.value++
}

async function select(code) {
  selCode.value = code
  detailLoading.value = true
  try {
    detail.value = await dashboardApi.getUnifiedEventDetail(code)
  } catch (e) {
    detail.value = items.value.find((i) => i.eventCode === code) || null
    emit('notify', `加载事件详情失败：${e?.message || e}`)
  } finally {
    detailLoading.value = false
  }
}

async function doTransition(t) {
  const d = detail.value
  if (!d) return
  const danger = ['REJECT', 'DISMISS', 'CLOSE'].includes(t.trigger)
  let reason = ''
  if (danger) {
    const r = await v7Ask({ title: `${t.label}事件`, label: `事件 ${d.eventCode} · ${d.title}`, placeholder: '请输入原因（必填）', ok: t.label })
    if (r == null) return
    reason = String(r).trim()
    if (!reason) return emit('notify', '请填写原因')
  } else {
    const ok = await v7Confirm({ title: `${t.label}事件`, text: `确认对事件「${d.title || d.eventCode}」执行「${t.label}」？`, ok: t.label, danger: t.trigger === 'TRIGGER_EMERGENCY' })
    if (!ok) return
  }
  try {
    await dashboardApi.transitionUnifiedEvent(d.eventCode, { trigger: t.trigger, operator: me.username || me.realName || 'admin', reason: reason || t.label })
    emit('notify', `事件 ${d.eventCode} 已执行「${t.label}」`)
    await reload()
    await select(d.eventCode)
  } catch (e) {
    emit('notify', `流转失败：${e?.message || e}`)
  }
}

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
function exportLedger() {
  const rows = filtered.value
  if (!rows.length) return emit('notify', '当前筛选下没有可导出的事件')
  const head = ['事件编号', '标题', '隐患点', '类型', '风险等级', '状态', '区域', '责任单位', '来源', '发生时间', '处置时长']
  const lines = [head.join(',')].concat(rows.map((e) => [
    e.eventCode, e.title, e.name, hazardTypeName(e.hazardType, ''), e.riskLevel, stateInfo(e.state).label, regionName(e.regionCode, ''), e.owner, sourceLabel(e.source), fmtMd(e.discoveredAt || e.createdAt), durationText(e),
  ].map(csvCell).join(',')))
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `event-ledger-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  emit('notify', `已导出事件台账（${rows.length} 起）`)
}

watch([rangeDays, tableFilter], () => { page.value = 1 })
watch(totalPages, (n) => { if (page.value > n) page.value = n })

async function reload() {
  loading.value = true
  error.value = ''
  const keep = selCode.value
  try {
    const [res, st, ws] = await Promise.all([
      dashboardApi.listUnifiedEvents({ page: 1, size: 200 }),
      dashboardApi.getUnifiedEventStats().catch(() => ({})),
      dashboardApi.getWarningStats().catch(() => ({})),
    ])
    const list = res?.items ?? []
    items.value = list
    total.value = Number(res?.total ?? list.length)
    stats.value = st || {}
    warningTotal.value = Number(ws?.total ?? 0)
    const code = keep && list.some((i) => i.eventCode === keep) ? keep : list[0]?.eventCode
    if (code) await select(code)
    else { selCode.value = ''; detail.value = null }
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

onMounted(reload)
</script>