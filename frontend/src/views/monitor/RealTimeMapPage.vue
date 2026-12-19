<template>
  <!-- 02 实时监测（v7 设计稿 + 真实设备 / 指标时序） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>实时监测</h1>
          <p>{{ devices.length }} 路接入通道　·　在线 {{ deviceStats.online ?? 0 }}　·　离线 {{ deviceStats.offline ?? 0 }}　·　最近心跳 {{ latestText }}</p>
        </div>
        <div class="sp"></div>
        <div class="seg">
          <span v-for="f in filters" :key="f" :class="{ on: filter === f }" @click="filter = f">{{ f }}</span>
        </div>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div style="flex:1;min-height:0;display:grid;grid-template-columns:240px 1fr 276px;gap:16px">
        <!-- 通道 -->
        <div class="panel">
          <div class="ph2"><b>监测通道</b><s>{{ filteredDevices.length }} / {{ devices.length }}</s></div>
          <div class="scrolly" style="flex:1;min-height:0">
            <div v-if="!filteredDevices.length" class="v7empty" style="min-height:160px">
              <b>{{ devices.length ? '该状态下无通道' : '暂无接入通道' }}</b>
            </div>
            <div
              v-for="d in filteredDevices"
              :key="d.id"
              style="height:52px;padding:0 16px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #1B1F22;cursor:pointer"
              :style="sel && sel.id === d.id ? 'background:#16211F;border-left:3px solid var(--green2);padding-left:13px' : 'padding-left:18px'"
              @click="select(d)"
            >
              <div style="min-width:0">
                <div style="font-size:13.5px;font-weight:600" :class="{ 'mono': false }">{{ deviceTypeName(d.type) }} · {{ d.deviceCode }}</div>
                <div style="font-size:12px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ d.name }}</div>
              </div>
              <span class="mono" style="font-size:13.5px;flex:none" :style="{ color: d.state === '在线' ? 'var(--ink)' : 'var(--ink3)' }">{{ latestOf(d) }}</span>
            </div>
          </div>
        </div>

        <!-- 主图 -->
        <div class="panel">
          <div class="ph2">
            <b>{{ sel ? metricMeta(chartMetric).label + '时序 · ' + sel.name : '指标时序' }}</b>
            <s>{{ sel ? sel.deviceCode : '—' }}</s>
            <div class="r" style="display:flex;gap:16px;font-size:12px;color:var(--ink2)">
              <span v-if="chartMetric" style="display:flex;align-items:center;gap:6px"><i style="width:12px;height:2px;background:#45D4B8;display:block"></i>{{ metricMeta(chartMetric).label }}</span>
              <span v-if="thresholdOf(chartMetric) != null" style="display:flex;align-items:center;gap:6px"><i style="width:12px;height:0;border-top:1.5px dashed var(--amber);display:block"></i>阈值 {{ thresholdOf(chartMetric) }}{{ metricMeta(chartMetric).unit }}</span>
            </div>
          </div>
          <div style="padding:18px 22px 0;flex:none">
            <div v-if="sel && chartMetric" style="display:flex;align-items:baseline;gap:10px">
              <span class="mono" style="font-size:42px;font-weight:600;letter-spacing:-.015em;line-height:1">{{ fmtVal(chartValue) }}</span>
              <span style="font-size:15px;color:var(--ink2)">{{ metricMeta(chartMetric).unit }}</span>
              <span v-if="overThreshold" class="bd r" style="margin-left:6px;height:24px">超阈值 {{ overPct }}%</span>
              <span v-if="delta != null" class="mono" :class="delta > 0 ? 'c-r' : ''" style="font-size:13px;margin-left:4px;color:delta > 0 ? '' : 'var(--ink3)'">{{ delta > 0 ? '+' : '' }}{{ delta.toFixed(2) }} {{ metricMeta(chartMetric).unit }}/期</span>
              <span style="font-size:12.5px;color:var(--ink3);margin-left:8px">{{ sel.last || '' }}上报 · {{ sel.point || regionName(sel.regionCode) }}</span>
            </div>
          </div>
          <div style="flex:1;min-height:0;padding:12px 22px 0;position:relative">
            <svg id="chart-k3" style="width:100%;height:100%;display:block"></svg>
          </div>
          <div style="flex:none;display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--line);margin-top:8px">
            <div v-for="(k, i) in bottomCells" :key="i" style="padding:13px 22px" :style="i < 3 ? 'border-right:1px solid var(--line)' : ''">
              <div style="font-size:12px;color:var(--ink3)">{{ k.label }}</div>
              <div class="mono" style="font-size:19px;font-weight:600;margin-top:4px">
                {{ k.value }} <small v-if="k.unit" style="font-size:11px;color:var(--ink3);font-weight:400">{{ k.unit }}</small>
              </div>
            </div>
          </div>
        </div>

        <!-- 右栏 -->
        <div style="display:flex;flex-direction:column;gap:16px;min-height:0">
          <div class="panel" style="flex:none">
            <div class="ph2"><b>通道健康度</b><div class="r"><span class="st" :class="onlinePct === 100 ? 'g' : ''"><i></i>{{ deviceStats.online ?? 0 }} / {{ deviceStats.total ?? 0 }} 在线</span></div></div>
            <div style="padding:16px 18px 18px">
              <div style="display:flex;align-items:baseline;gap:6px">
                <span class="mono" style="font-size:36px;font-weight:600;line-height:1">{{ onlinePct }}</span>
                <span style="font-size:14px;color:var(--ink2)">%</span>
                <span style="font-size:12px;color:var(--ink3);margin-left:auto">当前在线率</span>
              </div>
              <div style="height:5px;background:#1E2326;border-radius:3px;margin-top:14px;overflow:hidden"><u :style="{ width: onlinePct + '%' }" style="display:block;height:100%;background:linear-gradient(90deg,#22A98C,#45D4B8);border-radius:3px"></u></div>
              <div style="display:flex;justify-content:space-between;margin-top:14px;font-size:12.5px;color:var(--ink3)">
                <span>在线通道 <b class="mono" style="font-weight:500;color:var(--ink)">{{ deviceStats.online ?? 0 }}</b></span>
                <span>离线通道 <b class="mono" style="font-weight:500;color:var(--ink)">{{ deviceStats.offline ?? 0 }}</b></span>
              </div>
            </div>
          </div>
          <div class="panel" style="flex:1;min-height:0">
            <div class="ph2"><b>最近上报</b><s>最近 {{ feed.length }} 条</s></div>
            <div class="scrolly" style="flex:1;min-height:0">
              <div v-if="!feed.length" class="v7empty" style="min-height:140px"><b>暂无上报记录</b></div>
              <div
                v-for="f in feed"
                :key="f.id"
                style="display:flex;gap:10px;padding:11px 16px;border-bottom:1px solid #1B1F22;cursor:pointer"
                @click="select(f.device)"
              >
                <span class="mono" style="color:var(--ink3);font-size:11.5px;width:62px;flex:none;padding-top:2px">{{ f.time }}</span>
                <div style="min-width:0">
                  <div style="font-size:13px;color:var(--ink)">{{ deviceTypeName(f.device.type) }} {{ f.device.deviceCode }} · {{ f.device.state }}</div>
                  <div class="mono" style="font-size:12px;margin-top:3px" :style="{ color: f.tone }">{{ f.detail }}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { dashboardApi } from '../../services/dashboardApi'
import { drawSeriesChart, bindChartResize } from '../../utils/v7Charts'
import { deviceTypeName, fmtHms, fmtMd, regionName } from '../../utils/v7Format'
import { getAuthUser, hasPermission } from '../../stores/auth'

const emit = defineEmits(['notify'])

const filters = ['全部', '在线', '离线']
const filter = ref('全部')
const loading = ref(true)
const error = ref('')
const devices = ref([])
const deviceStats = ref({})
const details = ref({}) // id -> metrics[]
const settings = ref({})
const selId = ref(null)
let stopResize = null

const METRIC_META = {
  displacement_rate: { label: '位移速率', unit: 'mm/d' },
  displacement_total: { label: '累计位移', unit: 'mm' },
  tilt_angle: { label: '倾角', unit: '°' },
  crack_width: { label: '裂缝宽度', unit: 'mm' },
  soil_moisture: { label: '土壤含水率', unit: '%' },
  pore_pressure: { label: '孔隙水压力', unit: 'kPa' },
  water_level: { label: '水位', unit: 'm' },
  flow_rate: { label: '流量', unit: 'm³/s' },
  rainfall: { label: '雨量', unit: 'mm/h' },
  rainfall_1h: { label: '1h 雨量', unit: 'mm' },
  vibration: { label: '振动', unit: 'mm/s' },
}
function metricMeta(code) {
  return METRIC_META[code] || { label: code || '最新读数', unit: '' }
}

function thresholdOf(code) {
  if (code === 'displacement_rate' && settings.value.displacementThreshold != null) return Number(settings.value.displacementThreshold)
  if ((code === 'rainfall' || code === 'rainfall_1h') && settings.value.rainfallThreshold != null) return Number(settings.value.rainfallThreshold)
  return null
}

const filteredDevices = computed(() =>
  filter.value === '全部' ? devices.value : devices.value.filter((d) => d.state === filter.value)
)
const sel = computed(() => devices.value.find((d) => d.id === selId.value) || null)
const metrics = computed(() => (sel.value ? details.value[sel.value.id] || [] : []))
const chartMetric = computed(() => metrics.value[0]?.metricCode || null)
const chartSeries = computed(() => metrics.value[0]?.series || [])
const chartValue = computed(() => {
  const m = metrics.value[0]
  if (!m) return null
  const s = m.series || []
  return s.length ? s[s.length - 1] : m.value
})
function fmtVal(v) {
  if (v == null) return '—'
  const n = Number(v)
  return Math.abs(n) >= 100 ? n.toFixed(1) : n.toFixed(2)
}
const threshold = computed(() => thresholdOf(chartMetric.value))
const overThreshold = computed(() => threshold.value != null && chartValue.value != null && Number(chartValue.value) > threshold.value)
const overPct = computed(() => (overThreshold.value ? (((Number(chartValue.value) - threshold.value) / threshold.value) * 100).toFixed(1) : ''))
const delta = computed(() => {
  const s = chartSeries.value
  if (!Array.isArray(s) || s.length < 2) return null
  return Number(s[s.length - 1]) - Number(s[s.length - 2])
})

const onlinePct = computed(() => {
  const total = Number(deviceStats.value.total ?? 0)
  return total ? Math.round((Number(deviceStats.value.online ?? 0) / total) * 100) : 0
})
const latestText = computed(() => {
  const times = devices.value.map((d) => d.lastReportAt).filter(Boolean).sort()
  return times.length ? fmtHms(times[times.length - 1]) : '—'
})

function latestOf(d) {
  const ms = details.value[d.id]
  if (!ms || !ms.length) return d.state === '在线' ? '在线' : '—'
  const m = ms[0]
  const s = m.series || []
  const v = s.length ? s[s.length - 1] : m.value
  if (v == null) return '—'
  const n = Number(v)
  return Math.abs(n) >= 100 ? n.toFixed(1) : n.toFixed(2)
}

const bottomCells = computed(() => {
  const cells = metrics.value.slice(0, 4).map((m) => ({
    label: metricMeta(m.metricCode).label,
    value: fmtVal(m.value),
    unit: metricMeta(m.metricCode).unit,
  }))
  if (sel.value) {
    const extra = [
      { label: '设备电量', value: sel.value.battery != null ? sel.value.battery : '—', unit: '%' },
      { label: '信号强度', value: sel.value.signal || '—', unit: '' },
      { label: '运行状态', value: sel.value.state || '—', unit: '' },
      { label: '最近上报', value: sel.value.last || fmtMd(sel.value.lastReportAt), unit: '' },
    ]
    for (const e of extra) {
      if (cells.length >= 4) break
      cells.push(e)
    }
  }
  while (cells.length < 4) cells.push({ label: '—', value: '—', unit: '' })
  return cells
})

const feed = computed(() => {
  const sorted = [...devices.value].filter((d) => d.lastReportAt).sort((a, b) => String(b.lastReportAt).localeCompare(String(a.lastReportAt)))
  return sorted.slice(0, 8).map((d) => {
    const ms = details.value[d.id] || []
    const m = ms[0]
    let detail = `${d.state || '未知'} · 电量 ${d.battery ?? '—'}% · 信号 ${d.signal || '—'}`
    let tone = 'var(--ink3)'
    if (m) {
      const s = m.series || []
      const v = s.length ? s[s.length - 1] : m.value
      detail = `${metricMeta(m.metricCode).label} ${fmtVal(v)}${metricMeta(m.metricCode).unit} · ${d.state}`
      const th = thresholdOf(m.metricCode)
      if (th != null && Number(v) > th) tone = 'var(--red)'
      else if (th != null && Number(v) > th * 0.8) tone = 'var(--amber)'
    }
    return { id: d.id, device: d, time: fmtHms(d.lastReportAt), detail, tone }
  })
})

function redraw() {
  const s = chartSeries.value
  if (!s || s.length < 2) {
    drawSeriesChart('chart-k3', { series: [], emptyText: sel.value ? '该设备暂无时序读数' : '请选择左侧监测通道' })
    return
  }
  const labels = s.map((_, i) => (i === 0 ? '前' + (s.length - 1) + '期' : i === s.length - 1 ? '最新' : ''))
  drawSeriesChart('chart-k3', {
    series: [{ values: s, color: '#55DFC4' }],
    threshold: threshold.value != null ? { value: threshold.value, label: `阈值 ${Number(threshold.value).toFixed(2)}${metricMeta(chartMetric.value).unit}` } : null,
    unit: metricMeta(chartMetric.value).unit,
    xLabels: labels,
    valueDigits: Math.abs(Number(chartValue.value)) >= 100 ? 1 : 2,
  })
}

function select(d) {
  selId.value = d.id
}

watch([selId, chartSeries, settings], () => {
  // 等 DOM 更新后重绘
  requestAnimationFrame(redraw)
})

async function loadDetail(id) {
  try {
    const d = await dashboardApi.getDeviceDetail(id)
    details.value = { ...details.value, [id]: d?.metrics || [] }
  } catch {
    details.value = { ...details.value, [id]: [] }
  }
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    const [dv, st, cfg] = await Promise.all([
      dashboardApi.getDevices({ page: 1, size: 100 }),
      dashboardApi.getDeviceStats(),
      hasPermission(getAuthUser()?.role, 'settings:view')
        ? dashboardApi.getSystemSettings().catch(() => ({}))
        : Promise.resolve({}),
    ])
    devices.value = dv?.list ?? dv?.items ?? dv?.records ?? []
    deviceStats.value = st || {}
    settings.value = cfg || {}
    await Promise.all(devices.value.map((d) => loadDetail(d.id)))
    if (!selId.value || !devices.value.some((d) => d.id === selId.value)) {
      // 默认选中带时序数据的第一台传感器
      const withData = devices.value.find((d) => (details.value[d.id] || []).length > 0)
      selId.value = (withData || devices.value[0])?.id ?? null
    }
    redraw()
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await reload()
  stopResize = bindChartResize(redraw)
})
onBeforeUnmount(() => {
  if (stopResize) {
    stopResize()
    stopResize = null
  }
})
</script>