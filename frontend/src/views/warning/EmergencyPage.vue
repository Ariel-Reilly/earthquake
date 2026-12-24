<template>
  <!-- 05 应急处置（v7 设计稿 + 真实应急事件 / 资源 / 人员 / 任务） -->
  <div class="v7page">
    <div class="stage" style="padding:0;gap:0">
      <div class="mapwrap">
        <div class="mapbg"></div>

        <!-- 顶部响应横幅 -->
        <div class="float" style="left:24px;right:24px;top:18px;height:58px;display:flex;align-items:center;gap:12px;padding:0 14px 0 0;border-left:3px solid var(--red);background:linear-gradient(180deg,#1E1413 0%,#150F0E 100%)">
          <div style="padding:0 16px;height:100%;display:flex;align-items:center;gap:9px;border-right:1px solid #32221F">
            <span style="width:8px;height:8px;border-radius:50%;background:var(--red);box-shadow:0 0 0 4px rgba(242,114,93,.2)"></span>
            <b style="font-size:14px;font-weight:600">{{ selected && isClosed(selected) ? '应急响应 已结束' : '应急响应 进行中' }}</b>
          </div>
          <select v-if="emergencies.length" v-model="selId" class="v7sel" style="max-width:280px" title="切换应急事件">
            <option v-for="e in emergencies" :key="e.id" :value="e.id">{{ e.eventCode }} · {{ e.title }}</option>
          </select>
          <span v-if="selected" class="bd" :class="isClosed(selected) ? 'g' : 'r'">{{ selected.status }}</span>
          <span v-if="selected" style="font-size:13px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
            {{ selHazard?.name || selected.hazardCode || '—' }}　·　阶段「{{ selected.stepName || '—' }}」　·　已持续 <b class="mono" style="color:var(--ink);font-weight:500">{{ elapsedText }}</b>
          </span>
          <div style="flex:1"></div>
          <span v-if="selected && !isClosed(selected)" class="btn gh sm" @click="dispatchSelected">派发处置</span>
          <span v-if="selected && !isClosed(selected)" class="btn sm danger" @click="openReinforce">申请增援</span>
          <span v-if="selected && isClosed(selected)" class="bd g">已闭环</span>
        </div>

        <div class="v7err" v-if="error" style="position:absolute;left:24px;right:24px;top:84px;z-index:9"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

        <!-- 左：事件摘要 -->
        <div class="float" style="left:24px;top:96px;width:264px">
          <div style="padding:12px 16px 10px;border-bottom:1px solid #262C30;display:flex;align-items:center;gap:8px">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13.5px;font-weight:600">事件摘要</b>
            <span class="mono" style="margin-left:auto;font-size:11px;color:var(--ink3)">{{ selected?.eventCode || '—' }}</span>
          </div>
          <div v-if="!selected" class="v7empty" style="min-height:120px"><b>暂无应急事件</b></div>
          <template v-else>
            <div style="padding:12px 16px;font-size:12.5px;color:var(--ink2);line-height:1.75">
              {{ selHazard ? regionName(selHazard.regionCode) + selHazard.name + '，' + (selHazard.threatObject || '受威胁对象待核实') + '；' + (selected.resultSummary || ('当前阶段：' + (selected.stepName || '处置中'))) : (selected.resultSummary || selected.title) }}
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;border-top:1px solid #22282C">
              <div style="padding:12px 16px;border-right:1px solid #22282C;border-bottom:1px solid #22282C">
                <div style="font-size:11.5px;color:var(--ink3)">指挥部</div>
                <div style="font-size:13px;margin-top:3px">{{ selected.commander || '—' }}</div>
              </div>
              <div style="padding:12px 16px;border-bottom:1px solid #22282C">
                <div style="font-size:11.5px;color:var(--ink3)">风险 / 等级</div>
                <div style="margin-top:3px"><span class="bd" :class="riskTone(selHazard?.level)">{{ selHazard?.level || selected.status }}</span></div>
              </div>
              <div style="padding:12px 16px;border-right:1px solid #22282C">
                <div style="font-size:11.5px;color:var(--ink3)">现场人员</div>
                <div class="mono" style="font-size:19px;font-weight:600;margin-top:3px">{{ nearPersonnel.length }} <small style="font-size:11.5px;color:var(--ink3);font-weight:400">人</small></div>
              </div>
              <div style="padding:12px 16px">
                <div style="font-size:11.5px;color:var(--ink3)">同区资源</div>
                <div class="mono" style="font-size:19px;font-weight:600;margin-top:3px">{{ nearResources.length }} <small style="font-size:11.5px;color:var(--ink3);font-weight:400">项</small></div>
              </div>
            </div>
          </template>
        </div>

        <!-- 右：队伍资源 -->
        <div class="float" style="right:24px;top:96px;width:300px">
          <div style="padding:12px 16px 10px;border-bottom:1px solid #262C30;display:flex;align-items:center;gap:8px">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13.5px;font-weight:600">队伍与资源</b>
            <span class="bd g" style="margin-left:auto">可用 {{ availableRes }} / {{ nearResources.length }} 项</span>
          </div>
          <div style="padding:0 16px;max-height:236px;overflow-y:auto">
            <div v-if="!nearResources.length" style="font-size:12.5px;color:var(--ink3);padding:14px 0">该区县暂无登记资源</div>
            <div v-for="r in nearResources.slice(0, 4)" :key="r.id" style="display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid #22282C">
              <span :style="resIconStyle(r.type)" style="width:30px;height:30px;border-radius:6px;display:grid;place-items:center;font-size:12px;flex:none">{{ resIconChar(r.type) }}</span>
              <div style="flex:1;min-width:0">
                <b style="font-size:13px;font-weight:600;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ r.name }}</b>
                <div style="font-size:11.5px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ r.capacity || r.contact || '—' }}</div>
              </div>
              <span class="bd" :class="resTone(r)">{{ resLabel(r) }}</span>
            </div>
          </div>
          <div style="display:flex;gap:10px;padding:12px 14px;border-top:1px solid #262C30">
            <span class="btn" style="flex:1" @click="openReinforce">调度增援</span>
            <a v-if="telHref" class="btn gh" style="flex:1" :href="telHref">现场通话</a>
            <span v-else class="btn gh" style="flex:1" @click="emit('notify', '该区县资源未登记联系电话')">现场通话</span>
          </div>
        </div>

        <!-- 点位（活跃预警使用红三角取景框，事件/资源/人员仍保留圆点） -->
        <template v-for="p in mapPoints" :key="p.key">
          <template v-if="p.alert">
            <span
              v-if="p.anchorLeft"
              class="map-alert-anchor"
              :style="{ left: p.anchorLeft, top: p.anchorTop }"
              aria-hidden="true"
            ></span>
            <div v-if="p.alert" class="map-alert-point" :style="{ left: p.left, top: p.top }" :title="p.alertTooltip">
              <HazardAlertMarker
                :severity="p.alert.severity"
                :name="p.title"
                :sub="p.sub"
                :count="p.alert.count"
                compact
                @select="openMapAlert(p)"
              />
            </div>
          </template>
          <div v-else class="pt" :class="p.tone" :style="{ left: p.left, top: p.top }">
            <span class="d"></span>
            <div><b>{{ p.title }}</b><s>{{ p.sub }}</s></div>
          </div>
        </template>

        <!-- 底部横向时间轴 -->
        <div class="float" style="left:24px;right:24px;bottom:24px;height:122px;padding:12px 20px 8px">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13.5px;font-weight:600">处置时间线</b>
            <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ timeline.length }} 个节点 · 当前 {{ selected?.stepName || selected?.status || '—' }}</span>
            <a class="lnk" style="margin-left:auto" @click="go('/dashboard/events')">查看事件中心 →</a>
          </div>
          <div style="position:relative;display:grid;height:64px" :style="{ gridTemplateColumns: 'repeat(' + Math.max(timeline.length, 1) + ', 1fr)' }">
            <div v-if="timeline.length > 1" :style="{ left: '5%', width: progressPct + '%' }" style="position:absolute;top:5px;height:2px;background:var(--green2)"></div>
            <div v-if="timeline.length > 1" style="position:absolute;left:5%;right:5%;top:5px;height:2px;background:#2A3136;z-index:-0"></div>
            <div v-for="(n, i) in timeline" :key="i" style="position:relative;min-width:0">
              <span v-if="n.state === 'active'" style="display:block;width:16px;height:16px;margin:-2px 0 0 -2px;border-radius:50%;background:var(--green2);box-shadow:0 0 0 4px rgba(85,223,196,.22);position:relative;z-index:1"></span>
              <span v-else :style="{ display: 'block', width: '12px', height: '12px', borderRadius: '50%', background: n.color, boxShadow: n.state === 'done' && n.glow ? '0 0 0 3px ' + n.glow : 'none', position: 'relative', zIndex: 1 }"></span>
              <b style="display:flex;align-items:center;gap:6px;font-size:12.5px;margin-top:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" :style="{ color: n.state === 'todo' ? 'var(--ink3)' : n.state === 'active' ? '#fff' : 'var(--ink)' }">
                {{ n.label }}<span v-if="n.state === 'active'" class="bd g" style="height:19px;font-size:11px;padding:0 6px">进行中</span>
              </b>
              <s class="mono" style="display:block;font-size:11px;text-decoration:none;margin-top:2px" :style="{ color: n.state === 'todo' ? 'var(--ink3)' : n.state === 'active' ? 'var(--green2)' : 'var(--ink3)' }">{{ n.time }}</s>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 调度增援 -->
    <V7Modal :open="reinforceOpen" title="调度增援" :width="560" @close="reinforceOpen = false">
      <p class="v7ov-note" style="margin:0 0 10px">选择要派往「{{ selHazard?.name || selected?.title || '当前事件' }}」的资源：</p>
      <div v-if="!nearResources.length" class="v7ov-note">该区县暂无可用资源</div>
      <div v-for="r in nearResources" :key="r.id" style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #222A2E">
        <div style="flex:1;min-width:0">
          <b style="font-size:13px">{{ r.name }}</b>
          <div style="font-size:12px;color:#7F8990;margin-top:2px">{{ r.capacity || '—' }} · {{ r.contact || '—' }}</div>
        </div>
        <span class="bd" :class="resTone(r)">{{ resLabel(r) }}</span>
        <button class="v7ov-btn" type="button" :disabled="assigning || r.statusCode === 'DEPLOYED'" @click="assign(r)">{{ r.statusCode === 'DEPLOYED' ? '已派出' : '调度' }}</button>
      </div>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="reinforceOpen = false">关闭</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { useRealtimeStore } from '../../stores/realtime'
import { v7Confirm, v7Ask } from '../../composables/useV7Ui'
import V7Modal from '../../components/v7/V7Modal.vue'
import HazardAlertMarker from '../../components/alarm/HazardAlertMarker.vue'
import { fmtHm, fmtMd, fmtMdHms, regionName, hazardTypeName, riskTone, eventStateInfo } from '../../utils/v7Format'
import { severityLabelOf } from '../../utils/alarmWarning'
import { buildWarningAlerts, isActiveMapWarning, mergeWarningEvent, normalizeMapWarning, spreadAlertMarkers, warningAlertSub } from '../../utils/warningMap'

const emit = defineEmits(['notify'])
const router = useRouter()
const realtimeStore = useRealtimeStore()

const loading = ref(true)
const error = ref('')
const emergencies = ref([])
const selId = ref(null)
const resources = ref([])
const personnel = ref([])
const hazards = ref([])
const warnings = ref([])
const liveWarnings = ref([])
const tasks = ref([])
const reinforceOpen = ref(false)
const assigning = ref(false)
const nowTick = ref(Date.now())
let timer = null

function go(p) {
  router.push(p)
}
function isClosed(e) {
  return e && (e.status === '已关闭' || e.status === '已结束' || e.closedAt)
}

const selected = computed(() => emergencies.value.find((e) => e.id === selId.value) || emergencies.value[0] || null)
const selHazard = computed(() => {
  const e = selected.value
  if (!e) return null
  const hz = hazards.value.find((h) => h.hazardCode === e.hazardCode)
  return hz || { hazardCode: e.hazardCode, name: e.title, regionCode: null, level: null, lon: null, lat: null }
})
const selWarning = computed(() => {
  const e = selected.value
  if (!e) return null
  return warnings.value.find((w) => (e.warningCode && w.warningCode === e.warningCode) || (e.hazardCode && w.hazardCode === e.hazardCode && w.status === '处理中')) || null
})
const nearResources = computed(() => {
  const reg = selHazard.value?.regionCode
  if (!reg) return resources.value.slice(0, 6)
  const same = resources.value.filter((r) => r.regionCode === reg)
  return same.length ? same : resources.value.slice(0, 6)
})
const availableRes = computed(() => nearResources.value.filter((r) => r.statusCode === 'AVAILABLE' || r.statusCode === 'OPEN' || r.status === '可用').length)
const nearPersonnel = computed(() => {
  const code = selected.value?.hazardCode
  return personnel.value.filter((p) => p.hazardCode === code)
})
const telHref = computed(() => {
  const c = nearResources.value.map((r) => r.contact || '').join(' ')
  const m = /1\d{10}/.exec(c)
  return m ? 'tel:' + m[0] : ''
})

const elapsedText = computed(() => {
  const e = selected.value
  if (!e?.startedAt) return '—'
  const end = e.closedAt ? new Date(e.closedAt).getTime() : nowTick.value
  const diff = Math.max(0, end - new Date(e.startedAt).getTime())
  const h = Math.floor(diff / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  const s = Math.floor((diff % 60000) / 1000)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
})

function resIconChar(type) {
  return { rescue_team: '队', shelter: '避', supplies: '库', vehicle: '车' }[type] || '资'
}
function resIconStyle(type) {
  const map = {
    rescue_team: { background: 'rgba(46,196,166,.14)', color: 'var(--green2)' },
    shelter: { background: 'rgba(92,192,223,.14)', color: '#7FD4EC' },
    supplies: { background: 'rgba(226,174,88,.14)', color: 'var(--amber)' },
    vehicle: { background: 'rgba(132,160,238,.14)', color: '#AFC0F5' },
  }
  return map[type] || { background: 'rgba(46,196,166,.14)', color: 'var(--green2)' }
}
function resLabel(r) {
  if (r.statusCode === 'DEPLOYED' || r.status === '已派出') return '已派出'
  if (r.statusCode === 'OPEN') return '开放中'
  return r.status || '可用'
}
function resTone(r) {
  return resLabel(r) === '已派出' ? 'y' : 'g'
}

/* 地图点位：真实经纬度按全部灾害点范围映射到中间可视区 */
function numCoord(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
const bounds = computed(() => {
  const pts = hazards.value
    .map((h) => ({ lon: numCoord(h.lon), lat: numCoord(h.lat) }))
    .filter((h) => h.lon != null && h.lat != null)
  if (!pts.length) return null
  const lons = pts.map((p) => p.lon)
  const lats = pts.map((p) => p.lat)
  return { minLon: Math.min(...lons), maxLon: Math.max(...lons), minLat: Math.min(...lats), maxLat: Math.max(...lats) }
})
function project(lon, lat) {
  const b = bounds.value
  const x = numCoord(lon)
  const y = numCoord(lat)
  if (!b || x == null || y == null) return null
  const rx = (x - b.minLon) / (b.maxLon - b.minLon || 1)
  const ry = (y - b.minLat) / (b.maxLat - b.minLat || 1)
  return { left: (26 + rx * 46).toFixed(1) + '%', top: (70 - ry * 46).toFixed(1) + '%' }
}
function openMapAlert(p) {
  if (p?.alert?.warningId != null) {
    go('/dashboard/warnings/' + p.alert.warningId)
  } else if (selected.value) {
    go('/dashboard/warnings')
  }
}
function alertPoint(alert, hz, hp) {
  const w = alert.warning
  return {
    key: 'warn-' + alert.key,
    ...hp,
    tone: 'r',
    title: hz?.name || w.title || '预警灾害点',
    sub: warningAlertSub(alert),
    alert: {
      severity: alert.severity,
      count: alert.count,
      warningId: w.id,
      warningCode: w.warningCode,
    },
    alertTooltip: `${hz?.name || w.title} · ${severityLabelOf(alert.severity)}${alert.count > 1 ? `（${alert.count} 条预警）` : ''}`,
  }
}
const mapPoints = computed(() => {
  const list = []
  const alerts = buildWarningAlerts(liveWarnings.value)
  const e = selected.value
  const seenAlertKeys = new Set()
  if (e) {
    const hz = selHazard.value
    const hp = hz?.lon != null && hz?.lat != null ? project(hz.lon, hz.lat) : { left: '44%', top: '44%' }
    const evAlert = alerts.get(e.hazardCode) || null
    if (evAlert) seenAlertKeys.add(evAlert.key)
    if (evAlert && hp) {
      list.push(alertPoint(evAlert, hz, hp))
    } else if (hp) {
      list.push({ key: 'ev', ...hp, tone: isClosed(e) ? '' : 'r', title: hz?.name || e.title, sub: `事件点 · ${e.status}` })
    }
    nearPersonnel.value.slice(0, 2).forEach((p, i) => {
      const pp = project(p.lon, p.lat)
      if (pp) list.push({ key: 'p' + i, ...pp, tone: '', title: `${p.name} · ${p.status}`, sub: p.taskName || p.role || '现场人员' })
    })
    nearResources.value.slice(0, 3).forEach((r, i) => {
      const rp = project(r.longitude ?? r.lon, r.latitude ?? r.lat)
      if (rp) list.push({ key: 'r' + i, ...rp, tone: resLabel(r) === '已派出' ? 'y' : 'c', title: `${r.name} · ${resLabel(r)}`, sub: r.capacity || r.contact || '' })
    })
  }
  // 所有活跃预警都落到地图上；即使当前没有选中的应急事件也显示灾害点标记
  for (const alert of alerts.values()) {
    if (seenAlertKeys.has(alert.key)) continue
    const hz = hazards.value.find((h) => h.hazardCode === alert.key)
    const hp = hz ? project(hz.lon, hz.lat) : project(alert.warning.lon, alert.warning.lat)
    if (!hp) continue
    seenAlertKeys.add(alert.key)
    list.push(alertPoint(alert, hz, hp))
  }
  return spreadAlertMarkers(list)
})

const timeline = computed(() => {
  const e = selected.value
  if (!e) return []
  const nodes = []
  const w = selWarning.value
  const reportAt = w?.triggeredAt || e.startedAt
  nodes.push({ label: '事件上报', time: fmtHm(reportAt), state: 'done', color: '#F2725D', glow: 'rgba(242,114,93,.22)' })
  nodes.push({ label: '启动响应', time: fmtHm(e.startedAt), state: 'done', color: '#E2AE58', glow: 'rgba(226,174,88,.2)' })
  if (w?.confirmedAt) nodes.push({ label: '值班确认', time: fmtHm(w.confirmedAt), state: 'done', color: '#2EC4A6' })
  if (w?.dispatchedAt) nodes.push({ label: '派发处置', time: fmtHm(w.dispatchedAt), state: 'done', color: '#2EC4A6' })
  if (isClosed(e)) {
    nodes.push({ label: e.resultSummary || '事件关闭', time: fmtHm(e.closedAt), state: 'done', color: '#2EC4A6' })
  } else {
    nodes.push({ label: e.stepName || '现场处置中', time: fmtHm(e.startedAt), state: 'active', color: '#2EC4A6' })
    // 同区县在办任务作为后续计划节点
    const reg = selHazard.value?.regionCode
    tasks.value.filter((t) => t.status !== '已完成' && (!reg || t.regionCode === reg)).slice(0, 2).forEach((t) => {
      nodes.push({ label: t.name, time: '截止 ' + fmtMd(t.dueTime), state: 'todo', color: '#39424A' })
    })
  }
  return nodes.slice(0, 7)
})
const progressPct = computed(() => {
  const n = timeline.value.length
  if (n < 2) return 0
  const activeIdx = timeline.value.findIndex((x) => x.state === 'active')
  const idx = activeIdx >= 0 ? activeIdx : n - 1
  return (idx / (n - 1)) * 90
})

function openReinforce() {
  if (!selected.value) return emit('notify', '当前没有可增援的应急事件')
  if (isClosed(selected.value)) return emit('notify', '事件已结束，无需增援')
  reinforceOpen.value = true
}

async function assign(r) {
  if (assigning.value) return
  assigning.value = true
  try {
    await dashboardApi.assignResource({ resourceId: r.id, hazardCode: selected.value.hazardCode })
    emit('notify', `已调度：${r.name}`)
    reinforceOpen.value = false
    await reload()
  } catch (e) {
    emit('notify', `调度失败：${e?.message || e}`)
  } finally {
    assigning.value = false
  }
}

async function dispatchSelected() {
  const e = selected.value
  if (!e) return
  const ok = await v7Confirm({ title: '派发处置', text: `将应急事件「${e.title}」派发到现场处置？`, ok: '派发' })
  if (!ok) return
  try {
    await dashboardApi.dispatchIncident(e.id)
    emit('notify', `已派发：${e.title}`)
    await reload()
  } catch (err) {
    emit('notify', `派发失败：${err?.message || err}`)
  }
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    const [em, rs, ps, hz, wr, tk] = await Promise.all([
      dashboardApi.getEmergency(),
      dashboardApi.getResources({ page: 1, size: 100 }).catch(() => ({})),
      dashboardApi.getPersonnel().catch(() => []),
      dashboardApi.getHazards({ page: 1, size: 200 }).catch(() => ({})),
      dashboardApi.getWarnings({ page: 1, size: 200 }).catch(() => ({})),
      dashboardApi.getTasks({ page: 1, size: 100 }).catch(() => ({})),
    ])
    emergencies.value = em?.incidents ?? em?.items ?? em?.records ?? em?.list ?? (Array.isArray(em) ? em : [])
    resources.value = rs?.items ?? rs?.records ?? (Array.isArray(rs) ? rs : [])
    personnel.value = ps?.list ?? ps?.records ?? ps?.items ?? (Array.isArray(ps) ? ps : [])
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? []
    warnings.value = wr?.list ?? wr?.items ?? wr?.records ?? []
    liveWarnings.value = warnings.value.filter(isActiveMapWarning).map(normalizeMapWarning)
    tasks.value = tk?.list ?? tk?.items ?? tk?.records ?? []
    if (!selId.value || !emergencies.value.some((e) => e.id === selId.value)) {
      selId.value = emergencies.value[0]?.id ?? null
    }
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

watch(selId, () => {})

watch(
  () => realtimeStore.lastEvent,
  (payload) => {
    if (!payload) return
    const next = mergeWarningEvent(liveWarnings.value, payload)
    if (next !== liveWarnings.value) {
      liveWarnings.value = next.filter(isActiveMapWarning).map(normalizeMapWarning)
    }
  },
)

onMounted(() => {
  reload()
  timer = window.setInterval(() => { nowTick.value = Date.now() }, 1000)
})
onBeforeUnmount(() => {
  if (timer !== null) {
    window.clearInterval(timer)
    timer = null
  }
})
</script>