<script setup>
/**
 * 实时监测地图（独立页面 /dashboard/real-time-map）。
 *
 * 把感知层全部要素放在一张可交互大地图上：
 *   - 多底图切换（矢量 / 卫星 / 地形）
 *   - 多图层叠加（气象 / 设备 / 灾害 / 预警 / AI 实时监测）
 *   - 时间轴回放
 *   - 空间查询与测距
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"
import {
  Calendar,
  Circle,
  Clock,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  Ruler,
  Satellite,
  Cpu,
  Target,
  X,
  AlertCircle,
  Map,
} from "lucide-vue-next"
import { createOpenLayersController } from "../../services/mapService"
import { dashboardApi } from "../../services/dashboardApi"
import { onRealtimeUpdate, startRealtimeSync, stopRealtimeSync } from "../../services/realtimeService"
import RealTimeMapSkeleton from "../../components/common/RealTimeMapSkeleton.vue"
import { bindPageVisibility, bindElementVisibility } from "../../components/map/visibility.js"
import { waitForSkeleton } from "../../utils/uiTiming"
import { formatDateTimeText } from "../../utils/dateText"

defineProps({
  currentTime: { type: String, default: "" },
  searchTerm: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
})
const emit = defineEmits(["notify"])

const mapContainer = ref(null)
let mapController = null
const mapReady = ref(false)
const mapStyle = ref("vector")
const loading = ref(true)
const mapError = ref(null)
const refreshing = ref(false)
const showLayers = ref(true)
const showLegend = ref(true)

const layerState = reactive({
  hazard: true,
  device: true,
  warning: true,
  aiMonitor: true,
  weather: false,
  personnel: false,
})

const timeline = ref([])
const timelineIndex = ref(0)
const isPlaying = ref(false)
/**
 * 历史回放可用性：后端目前没有按时间维度查询地图数据（历史快照/轨迹）的接口，
 * 因此时间轴只能做"演示刻度"，不能真正回放。这里显式禁用播放与拖动，
 * 避免把"只弹提示不换数据"的假交互当成功能交付。
 */
const timelineAvailable = false
let playTimer = null

const stats = reactive({ hazards: 0, devices: 0, warnings: 0, ai: 0, total: 0 })
const aiMonitorCount = ref(0)
/** 数据分支是否已落定（成功或失败）。空状态只在数据落定后才显示，避免「地图空一会儿再冒出点」的闪动。 */
const dataSettled = ref(false)
/** 最近一次拉到的点位数据；地图可能后于数据就绪，所以缓冲一帧，谁先到都行。 */
let overlaysPayload = null

/**
 * 先出地图外壳（底图 + 控件 + 比例尺），不等任何接口。
 * 数据由 loadAllOverlays() 并行拉取，后到再铺点；这里全程无 await：
 * 骨架计时结束就让位，用户立刻可以缩放/拖动，而不是等四个视口接口全部返回。
 */
function bootstrapMap() {
  if (!mapContainer.value) return
  const skeletonStart = performance.now()
  mapError.value = null
  try {
    // createOpenLayersController 是同步构造；旧代码 await 它只是白多一轮微任务
    mapController = createOpenLayersController(mapContainer.value, {
      baseMap: mapStyle.value,
    })
    // 瓦片加载失败如实提示，并由 mapService 自动切换到备用影像源
    mapController.onTileError?.((message) => emit("notify", message))
    mapReady.value = true
    buildTimeline()
    // 数据可能已经先到（接口比瓦片快时），到点就铺，不需要等下一次轮询
    applyOverlays()
  } catch (e) {
    mapError.value = e?.message || "地图初始化失败"
    emit("notify", mapError.value)
  } finally {
    // 骨架最短展示时间用 then 收尾、不 await：首屏可交互不被骨架计时器绑住
    Promise.resolve(waitForSkeleton(skeletonStart))
      .catch(() => {})
      .finally(() => {
        loading.value = false
      })
  }
}

/** 地图就绪 + 数据就绪后铺点；两侧谁后到谁调用一次，重复调用是幂等的。 */
function applyOverlays() {
  if (!mapController || !overlaysPayload) return
  const { hazards, devices, warnings, ai } = overlaysPayload
  // 真实 API：setHazards / setDevices / setWarnings（mapService.js 返回的 controller）
  mapController.setHazards?.(hazards)
  mapController.setDevices?.(devices)
  mapController.setWarnings?.(warnings)
  // AI 监控点没有专用 setter，复用 hazards 层（数据源不同，靠 source 字段区分样式）
  if (ai.length) {
    mapController.setHazards?.([...hazards, ...ai])
  }
}

/** 四个视口接口互相独立 → 一条 Promise.all 并行拉齐，只有 1 次等待。 */
async function loadAllOverlays() {
  try {
    const [hazards, devices, warnings, ai] = await Promise.all([
      dashboardApi.getHazardsByViewport?.({}).catch(() => []),
      dashboardApi.getDevicesByViewport?.({}).catch(() => []),
      dashboardApi.getWarningsByViewport?.({}).catch(() => []),
      dashboardApi.getAiMonitorHazards?.().catch(() => []),
    ])
    const hz = hazards ?? []
    const dv = devices ?? []
    const wn = warnings ?? []
    const am = ai ?? []
    stats.hazards = hz.length
    stats.devices = dv.length
    stats.warnings = wn.length
    stats.ai = am.length
    stats.total = hz.length + dv.length + wn.length
    aiMonitorCount.value = am.length

    overlaysPayload = { hazards: hz, devices: dv, warnings: wn, ai: am }
    // 地图已就绪则立刻铺点；未就绪则由 bootstrapMap 在完成时补铺
    applyOverlays()
  } catch (e) {
    emit("notify", e?.message ?? "加载地图数据失败")
  } finally {
    dataSettled.value = true
  }
}

/** 失败态重试：地图与数据两个分支一起重来（原先只重试地图，数据失败后永远空白）。 */
function retryBootstrap() {
  void bootstrapMap()
  if (!dataSettled.value) {
    void loadAllOverlays()
  }
}

async function refresh() {
  refreshing.value = true
  try {
    await loadAllOverlays()
    emit("notify", "地图已刷新")
  } finally {
    refreshing.value = false
  }
}

function changeMapStyle(style) {
  if (style === mapStyle.value) return
  mapStyle.value = style
  // 真实 API：setMode；getMode 也存在；旧名 setBaseStyle/setBaseMap 都不存在
  mapController?.setMode?.(style)
  emit("notify", style === "satellite" ? "卫星影像：纯影像模式" : "卫星影像：已开启地名注记")
}

function toggleLayer(key) {
  layerState[key] = !layerState[key]
  if (key === "hazard") mapController?.setLayerVisible?.("hazard", layerState.hazard)
  else if (key === "device") mapController?.setLayerVisible?.("device", layerState.device)
  else if (key === "warning") mapController?.setLayerVisible?.("warning", layerState.warning)
  else if (key === "aiMonitor") mapController?.setLayerVisible?.("aiMonitor", layerState.aiMonitor)
  else if (key === "weather") {
    layerState.weather ? mapController?.showWeatherOverlay?.() : mapController?.hideWeatherOverlay?.()
  }
}

function zoomIn() { mapController?.zoomIn?.() }
function zoomOut() { mapController?.zoomOut?.() }
// 真实 API：fitItems；旧名 fitAllHazards 不存在
function fitView() { mapController?.fitItems?.(mapController.getItems ? mapController.getItems() : []) }

function buildTimeline() {
  const now = Date.now()
  timeline.value = Array.from({ length: 24 }, (_, i) => {
    const t = new Date(now - (23 - i) * 60 * 60 * 1000)
    return { ts: t.toISOString(), label: `${t.getHours()}:00` }
  })
  timelineIndex.value = timeline.value.length - 1
}

function applyTimeline() {
  const frame = timeline.value[timelineIndex.value]
  if (!frame) return
  emit("notify", `时间轴已跳转到 ${frame.label}（演示刻度，历史回放待后端接口）`)
}

function togglePlay() {
  if (!timelineAvailable) {
    emit("notify", "历史回放暂未开放：后端尚未提供按时间维度的地图数据接口")
    return
  }
  if (isPlaying.value) {
    clearInterval(playTimer)
    playTimer = null
    isPlaying.value = false
  } else {
    isPlaying.value = true
    playTimer = setInterval(() => {
      timelineIndex.value = (timelineIndex.value + 1) % timeline.value.length
      applyTimeline()
    }, 1500)
  }
}

watch(timelineIndex, applyTimeline)

let stopRealtime = null
function onRealtime(payload) {
  if (payload?.type === "hazard" && payload.data) {
    loadAllOverlays()
  } else if (payload?.type === "poll") {
    loadAllOverlays()
  }
}

// 可见性清理句柄
let stopPageVisibility = null
let stopMapVisibility = null

/** 停掉本页自己的 UI 定时器（时间轴回放 + 设备轨迹回放）。 */
function pauseLocalTimers() {
  if (playTimer) {
    clearInterval(playTimer)
    playTimer = null
    isPlaying.value = false
  }
  stopTrackPlayback()
}

onMounted(() => {
  // 底图与数据是两条互不等待的分支：并发启动，谁先到谁先渲染。
  // 骨架在底图就绪后收起；数据后到只补点，不阻塞缩放/拖拽等首屏交互。
  // （串行深度从 6 降到 1：onMounted 自身 0 次 await，数据分支只有 1 次 Promise.all）
  void bootstrapMap()
  void loadAllOverlays()
  startRealtimeSync()
  stopRealtime = onRealtimeUpdate(onRealtime)

  // 标签页不可见时暂停回放定时器。数据轮询不在这里管：realtimeService 已有
  // P4 可见性治理（隐藏即清定时器、恢复补一轮），重复停机反而会漏数据。
  stopPageVisibility = bindPageVisibility({ onHide: pauseLocalTimers })

  // 切到「设备轨迹回放」Tab 或加载/错误/空态时，地图容器 class="hidden"
  // （display:none）；IntersectionObserver 捕获后暂停地图，切回来再 updateSize 重绘。
  stopMapVisibility = bindElementVisibility(mapContainer.value, {
    onHide: () => mapController?.pause?.(),
    onShow: () => mapController?.resume?.(),
  })
})

onBeforeUnmount(() => {
  if (typeof stopPageVisibility === "function") {
    stopPageVisibility()
  }
  stopPageVisibility = null
  if (typeof stopMapVisibility === "function") {
    stopMapVisibility()
  }
  stopMapVisibility = null
  if (stopRealtime) stopRealtime()
  stopRealtimeSync()
  pauseLocalTimers()
  // 包装层 destroy 会额外解绑 pointermove 命中检测守卫、可见性监听、
  // IntersectionObserver，并释放图层图源，避免切页后仍在下载瓦片。
  if (mapController?.destroy) mapController.destroy()
  if (trackMapCtrl?.destroy) trackMapCtrl.destroy()
  mapController = null
  trackMapCtrl = null
})

// 底图只有合规卫星影像一种数据源；两个模式分别控制是否叠加地名注记。
// 旧的「地形」选项是假选项（setBaseMap 会把它当成矢量处理，UI 却提示已切地形），已移除。
const mapStyleOptions = [
  { id: "vector", label: "影像+注记", icon: MapPin },
  { id: "satellite", label: "纯影像", icon: Satellite },
]

const layerMeta = [
  { key: "hazard", label: "灾害点", color: "#c7553b" },
  { key: "device", label: "监测设备", color: "#6f9e7f" },
  { key: "warning", label: "预警事件", color: "#c4a86e" },
  { key: "aiMonitor", label: "AI 实时监测", color: "#9b761e" },
  { key: "weather", label: "气象叠加", color: "#5d95c1" },
  { key: "personnel", label: "值守人员", color: "#2c7a3f" },
]

// 设备轨迹回放 Tab 状态
const trackTabActive = ref(false)
const trackDevices = ref([])
const trackDeviceId = ref(null)
const trackFrom = ref("")
const trackTo = ref("")
const trackSpeed = ref("1")
const trackPlaying = ref(false)
const trackProgress = ref(0) // 0-100
const trackLoading = ref(false)
const trackError = ref(null)
const trackPoints = ref([])
let trackPlayTimer = null
let trackMapCtrl = null
const trackMapContainer = ref(null)

async function loadTrackDevices() {
  try {
    const data = await dashboardApi.getDevices({ page: 1, size: 200 })
    trackDevices.value = data.list ?? []
    if (trackDevices.value.length && !trackDeviceId.value) {
      trackDeviceId.value = trackDevices.value[0].id
    }
  } catch {
    trackDevices.value = []
  }
}

function initDefaultTrackRange() {
  const now = new Date()
  const yesterday = new Date(now.getTime() - 20 * 60 * 1000)
  const fmt = (d) => d.toISOString().slice(0, 16)
  trackFrom.value = fmt(yesterday)
  trackTo.value = fmt(now)
}

async function loadTrackData() {
  if (!trackDeviceId.value || !trackFrom.value || !trackTo.value) return
  trackLoading.value = true
  trackError.value = null
  try {
    const data = await dashboardApi.getDeviceTrack(trackDeviceId.value, {
      from: trackFrom.value,
      to: trackTo.value,
    })
    trackPoints.value = Array.isArray(data) ? data : []
    if (trackPoints.value.length === 0) {
      const device = trackDevices.value.find((d) => d.id === trackDeviceId.value)
      trackError.value = `该设备${device?.state ? `（${device.state}）` : ''}在所选时间范围内没有轨迹（可能离线或未上报），请切换设备或调整时间范围`
    }
  } catch (e) {
    const msg = String(e?.message || '')
    // 后端 500/超时时不要显示模糊的「系统繁忙」；明确告诉值班员下一步怎么做。
    trackError.value = /系统繁忙|50[0-9]|timeout|network|failed/i.test(msg)
      ? '轨迹服务暂时不可用（设备可能离线），请切换设备或稍后重试'
      : `轨迹加载失败：${msg || '未知错误'}`
    trackPoints.value = []
  } finally {
    trackLoading.value = false
  }
}

function startTrackPlayback() {
  if (trackPoints.value.length < 2) return
  trackPlaying.value = true
  const interval = 2000 / Number(trackSpeed.value)
  let idx = 0
  trackProgress.value = 0
  clearInterval(trackPlayTimer)
  trackPlayTimer = setInterval(() => {
    idx++
    trackProgress.value = Math.min(100, Math.round((idx / (trackPoints.value.length - 1)) * 100))
    if (idx >= trackPoints.value.length - 1) {
      clearInterval(trackPlayTimer)
      trackPlayTimer = null
      trackPlaying.value = false
    }
  }, interval)
}

function stopTrackPlayback() {
  clearInterval(trackPlayTimer)
  trackPlayTimer = null
  trackPlaying.value = false
}

function toggleTrackPlay() {
  if (trackPlaying.value) {
    stopTrackPlayback()
  } else {
    if (trackProgress.value >= 100) trackProgress.value = 0
    startTrackPlayback()
  }
}

function onTrackScrub(e) {
  const val = Number(e.target.value)
  trackProgress.value = val
}

function exportTrackGeoJSON() {
  if (!trackPoints.value.length) return
  const geo = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: trackPoints.value.map((p) => [p.lon, p.lat]),
        },
        properties: {
          deviceId: trackDeviceId.value,
          from: trackFrom.value,
          to: trackTo.value,
          pointCount: trackPoints.value.length,
        },
      },
    ],
  }
  const blob = new Blob([JSON.stringify(geo, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `device-${trackDeviceId.value}-track.geojson`
  a.click()
  URL.revokeObjectURL(url)
}

watch(trackDeviceId, loadTrackData)
watch([trackFrom, trackTo], () => {
  if (trackDeviceId.value) loadTrackData()
})
</script>

<template>
  <div class="real-time-map-shell">
    <header class="page-header">
      <div class="header-left">
        <!-- Tab 切换：地图 / 设备轨迹回放 -->
        <div class="inline-tabs">
          <button
            class="inline-tab dg-press"
            :class="{ active: !trackTabActive }"
            @click="trackTabActive = false"
          >地图视图</button>
          <button
            class="inline-tab dg-press"
            :class="{ active: trackTabActive }"
            @click="trackTabActive = true; loadTrackDevices(); initDefaultTrackRange()"
          >设备轨迹回放</button>
        </div>
      </div>
      <div class="actions">
        <div class="map-style-switch">
          <button
            v-for="opt in mapStyleOptions"
            :key="opt.id"
            class="dg-press"
            :class="{ active: mapStyle === opt.id }"
            @click="changeMapStyle(opt.id)"
          >
            <component :is="opt.icon" :size="13" />{{ opt.label }}
          </button>
        </div>
        <button class="op-btn dg-press" :disabled="refreshing" @click="refresh">
          <RefreshCw :size="14" :class="refreshing ? 'spin' : ''" />刷新
        </button>
      </div>
    </header>

    <div class="map-layout">
      <aside v-if="showLayers" class="layer-panel">
        <div class="layer-header">
          <Layers :size="14" />图层管理
          <button class="icon-btn" type="button" aria-label="关闭图层管理面板" title="关闭图层管理面板" @click="showLayers = false"><X :size="12" /></button>
        </div>
        <ul class="dg-stagger">
          <li v-for="m in layerMeta" :key="m.key" :class="{ disabled: !layerState[m.key] }">
            <label>
              <input type="checkbox" :checked="layerState[m.key]" @change="toggleLayer(m.key)" />
              <span class="dot" :style="{ background: m.color }"></span>
              <span class="lbl">{{ m.label }}</span>
              <span class="count dg-nums">{{ stats[m.key] ?? 0 }}</span>
            </label>
          </li>
        </ul>

        <div class="layer-header sub">
          <Target :size="14" />空间工具
        </div>
        <div class="tool-row">
          <button class="op-btn dg-press" type="button" aria-label="放大地图" title="放大地图" @click="zoomIn"><Plus :size="14" /></button>
          <button class="op-btn dg-press" type="button" aria-label="缩小地图" title="缩小地图" @click="zoomOut"><Minus :size="14" /></button>
          <button class="op-btn dg-press" @click="fitView"><Maximize2 :size="14" />全图</button>
        </div>

        <div class="legend" v-if="showLegend">
          <div class="layer-header sub"><Circle :size="14" />图例</div>
          <ul class="legend-list">
            <li><span class="dot dot--hazard"></span>高风险灾害</li>
            <li><span class="dot dot--warning"></span>关注灾害</li>
            <li><span class="dot dot--brand"></span>正常状态</li>
            <li><span class="dot dot--brand"></span>监测设备</li>
            <li><span class="dot dot--ai"></span>AI 实时监测</li>
          </ul>
        </div>
      </aside>
      <button v-else class="layer-toggle dg-press" title="展开图层管理面板" aria-label="展开图层管理面板" @click="showLayers = true"><Layers :size="14" /></button>

      <div class="map-stage" v-if="!trackTabActive">
        <!-- 加载中状态 -->
        <RealTimeMapSkeleton v-if="loading" />
        <!-- 加载失败状态 -->
        <div v-else-if="mapError" class="map-error">
          <AlertCircle :size="28" />
          <strong>地图加载失败</strong>
          <p>{{ mapError }}</p>
          <button class="op-btn dg-press" @click="retryBootstrap">
            <RefreshCw :size="14" />重试
          </button>
        </div>
        <!-- 空状态：数据落定后才显示，避免地图先空一下再冒点的闪动 -->
        <div v-else-if="dataSettled && stats.total === 0" class="map-empty">
          <Map :size="32" />
          <strong>暂无监测数据</strong>
          <p>当前区域暂无灾害点、设备或预警信息</p>
        </div>
        <div ref="mapContainer" class="ol-map" :class="{ hidden: loading || mapError || (dataSettled && stats.total === 0) }"></div>

        <div class="ai-banner" v-if="aiMonitorCount > 0">
          <Cpu :size="14" />
          AI 实时监测：<strong>{{ aiMonitorCount }}</strong> 个疑似灾害
        </div>
        <!-- AI 监测数据为空时的提示 -->
        <div v-else class="ai-banner ai-banner-empty">
          <Cpu :size="14" />
          <span>AI 实时监测：暂无疑似灾害</span>
        </div>
      </div>

      <!-- 设备轨迹回放视图（替换地图视图） -->
      <div class="track-stage" v-else>
        <div class="track-toolbar">
          <label class="track-label">
            设备
            <select v-model="trackDeviceId" :disabled="trackLoading || !trackDevices.length">
              <option :value="null" disabled>选择设备</option>
              <option v-for="d in trackDevices" :key="d.id" :value="d.id">{{ d.name }} ({{ d.state ?? '未知' }})</option>
            </select>
          </label>
          <label class="track-label">
            开始时间
            <input type="datetime-local" v-model="trackFrom" :disabled="trackLoading" />
          </label>
          <label class="track-label">
            结束时间
            <input type="datetime-local" v-model="trackTo" :disabled="trackLoading" />
          </label>
          <label class="track-label">
            速度
            <select v-model="trackSpeed">
              <option value="1">1x</option>
              <option value="2">2x</option>
              <option value="5">5x</option>
              <option value="10">10x</option>
            </select>
          </label>
          <button class="op-btn dg-press" @click="toggleTrackPlay" :disabled="trackPoints.length < 2">
            <span v-if="trackPlaying">暂停</span>
            <span v-else>播放</span>
          </button>
          <button class="op-btn dg-press" @click="exportTrackGeoJSON" :disabled="!trackPoints.length">
            导出轨迹 GeoJSON
          </button>
        </div>

        <div class="track-map-wrap">
          <!-- 加载中状态 -->
          <div v-if="trackLoading" class="track-map-status track-loading">
            <Loader2 :size="24" class="spin" />
            <span>加载轨迹数据...</span>
          </div>
          <!-- 错误/空状态 -->
          <div v-else-if="trackError || trackPoints.length === 0" class="track-map-status track-empty">
            <Map :size="28" />
            <strong>{{ trackError ? '暂无可用轨迹' : '暂无轨迹' }}</strong>
            <p>{{ trackError || '请选择设备与时间范围后重新加载' }}</p>
            <button v-if="trackError" class="op-btn dg-press" @click="loadTrackData">
              <RefreshCw :size="14" />重试
            </button>
          </div>
          <div ref="trackMapContainer" class="track-ol-map" :class="{ hidden: trackLoading || trackError || trackPoints.length === 0 }"></div>

          <!-- 轨迹进度时间轴 -->
          <div v-if="trackPoints.length > 1" class="track-timeline">
            <div class="track-timeline-labels">
              <span>{{ formatDateTimeText(trackFrom, undefined, '--') }}</span>
              <span class="track-progress-text">当前: {{ Math.round(trackProgress / 100 * (trackPoints.length - 1)) + 1 }} / {{ trackPoints.length }}</span>
              <span>{{ formatDateTimeText(trackTo, undefined, '--') }}</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              :value="trackProgress"
              @input="onTrackScrub"
              class="track-scrubber"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- 时间轴（仅地图视图时显示；历史回放接口未接入，故禁用交互并明确标注） -->
    <footer class="timeline-bar" v-if="!trackTabActive">
      <div class="timeline-head">
        <Clock :size="14" />
        <span class="timeline-title">最近 24h</span>
        <button
          class="ghost-btn dg-press"
          :disabled="!timelineAvailable"
          :title="timelineAvailable ? '播放历史回放' : '后端尚未提供历史快照接口，暂不可用'"
          @click="togglePlay"
        >
          <span v-if="isPlaying">⏸ 暂停</span>
          <span v-else>▶ 播放</span>
        </button>
      </div>
      <input
        type="range"
        min="0"
        :max="timeline.length - 1"
        v-model.number="timelineIndex"
        class="timeline-slider"
        :disabled="!timelineAvailable"
        :title="timelineAvailable ? '' : '历史回放暂未开放'"
      />
      <div class="timeline-labels">
        <span v-for="(f, i) in timeline" :key="i" :class="{ active: i === timelineIndex }">{{ f.label }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.real-time-map-shell {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 60px);
  background: var(--c-surface);
  border-radius: var(--r-lg);
  overflow: hidden;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 24px 12px;
  border-bottom: 1px solid var(--c-brand-soft);
  gap: 16px;
  flex-wrap: wrap;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 20px;
}

.page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--c-text);
}

.inline-tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  background: var(--c-bg);
  border-radius: var(--r-md);
}

.inline-tab {
  padding: 6px 16px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--c-brand-deep);
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.inline-tab.active {
  background: var(--c-brand);
  color: var(--c-on-brand);
}

.page-header .actions {
  display: flex;
  gap: 10px;
  align-items: center;
}

.map-style-switch {
  display: flex;
  gap: 6px;
  background: var(--c-bg);
  padding: 4px;
  border-radius: var(--r-md);
}

.map-style-switch button {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 5px 10px;
  border: 0;
  background: transparent;
  border-radius: var(--r-sm);
  color: var(--c-brand-deep);
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    color var(--motion-fast) var(--motion-ease-standard),
    box-shadow var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.map-style-switch button.active {
  background: var(--c-surface);
  color: var(--c-text);
  box-shadow: 0 1px 4px rgb(0 0 0 / 6%);
}

.op-btn {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 7px 12px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  color: var(--c-text);
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    border-color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.op-btn:hover {
  background: var(--c-bg);
}

.op-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.map-layout {
  display: flex;
  flex: 1;
  min-height: 0;
  position: relative;
}

.layer-panel {
  width: 240px;
  padding: 16px;
  border-right: 1px solid var(--c-brand-soft);
  overflow-y: auto;
}

.layer-header {
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--c-text);
  font-weight: 600;
  font-size: 13px;
}

.layer-header.sub {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px dashed var(--c-separator);
}

.layer-header .icon-btn {
  margin-left: auto;
  padding: 2px;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--c-text-2);
}

.layer-panel ul {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.layer-panel li label {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 7px 10px;
  border-radius: var(--r-sm);
  cursor: pointer;
  font-size: 12px;
  color: var(--c-text);
}

.layer-panel li label:hover {
  background: var(--c-bg);
}

.layer-panel li.disabled label {
  opacity: 0.5;
}

.layer-panel li .dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: 0 0 auto;
}

.layer-panel li .lbl {
  flex: 1;
}

.layer-panel li .count {
  color: var(--c-text-2);
  font-size: 11px;
}

.tool-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.tool-row .op-btn {
  flex: 1;
  justify-content: center;
}

.legend-list {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--c-text);
}

.legend-list .dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 8px;
  vertical-align: middle;
}

.layer-toggle {
  position: absolute;
  left: 8px;
  top: 8px;
  z-index: 5;
  padding: 8px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.map-stage {
  flex: 1;
  position: relative;
}

.ol-map {
  position: absolute;
  inset: 0;
}

.ol-map.hidden {
  display: none;
}

.map-loading {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  background: var(--c-surface);
  color: var(--c-brand-deep);
  z-index: 4;
}

.map-loading span {
  font-size: 13px;
}

.map-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  background: var(--c-surface);
  color: var(--c-danger-strong);
  z-index: 4;
}

.map-error strong {
  font-size: 15px;
}

.map-error p {
  color: var(--c-danger-strong);
  font-size: 12px;
  margin: 0;
}

/* 图例圆点：颜色与 JS 图层定义（hazard/device/warning/aiMonitor）对应，
   属「有意区分」的图层标识色，故跟随同一套语义令牌而非合并成单一色。 */
.dot--hazard {
  background: var(--c-danger-strong);
}

.dot--warning {
  background: var(--c-warning);
}

.dot--brand {
  background: var(--c-brand);
}

.dot--ai {
  background: var(--c-warning-ink);
}

.map-error .op-btn {
  margin-top: 8px;
}

.map-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  justify-content: center;
  background: var(--c-surface);
  color: var(--c-text-2);
  z-index: 4;
}

.map-empty strong {
  font-size: 15px;
  color: var(--c-ink-1);
}

.map-empty p {
  font-size: 12px;
  margin: 0;
}

.map-loading .spin,
.map-error .spin {
  animation: spin 1s linear infinite;
}

.ai-banner {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 3;
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 14px;
  border-radius: var(--r-pill);
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12px;
  box-shadow: 0 4px 12px rgb(0 0 0 / 6%);
}

.ai-banner small {
  color: var(--c-text-2);
}

.ai-banner-empty {
  background: var(--glass-regular);
  color: var(--c-text-2);
}

.timeline-bar {
  padding: 10px 24px 14px;
  border-top: 1px solid var(--c-brand-soft);
  background: var(--c-surface-2);
}

.timeline-head {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--c-text);
  margin-bottom: 6px;
}

.timeline-title {
  flex-shrink: 0;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.timeline-head .ghost-btn {
  margin-left: auto;
  padding: 4px 10px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  cursor: pointer;
  font-size: 11px;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.timeline-slider {
  width: 100%;
}

.timeline-labels {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: var(--c-text-2);
  margin-top: 2px;

  /* 限制最多显示 9 个标签，每 3 小时一个 */
  max-width: 400px;
  margin-left: auto;
  margin-right: 0;
}

.timeline-labels span {
  flex: 1;
  text-align: center;
  min-width: 32px;
}

.timeline-labels span:nth-child(odd):not(:first-child, :last-child) {
  /* 每 3 小时显示一个主要标签 */
  display: none;
}

.timeline-labels span:first-child,
.timeline-labels span:nth-child(7),
.timeline-labels span:nth-child(13),
.timeline-labels span:nth-child(19),
.timeline-labels span:last-child {
  display: block;
}

.timeline-labels .active {
  color: var(--c-brand);
  font-weight: 600;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

/* 设备轨迹回放视图 */
.track-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.track-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--c-brand-soft);
  background: var(--c-surface-2);
  flex-wrap: wrap;
}

.track-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--c-text);
}

.track-label select,
.track-label input {
  padding: 5px 8px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  font-size: 12px;
  color: var(--c-text);
}

.track-map-wrap {
  flex: 1;
  position: relative;
  min-height: 0;
}

.track-ol-map {
  position: absolute;
  inset: 0;
}

.track-ol-map.hidden {
  display: none;
}

.track-map-status {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  z-index: 3;
}

.track-loading {
  background: var(--c-surface);
  color: var(--c-brand-deep);
}

.track-loading span {
  font-size: 13px;
}

.track-empty {
  background: var(--c-surface);
  color: var(--c-text-2);
}

.track-empty strong {
  font-size: 14px;
  color: var(--c-ink-1);
}

.track-empty p {
  font-size: 12px;
  margin: 0;
}

.track-empty .op-btn {
  margin-top: 8px;
}

.track-timeline {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 10px 16px;
  background: var(--c-surface-3);
  border-top: 1px solid var(--c-brand-soft);
}

.track-scrubber {
  width: 100%;
}

.track-timeline-labels {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--c-text-2);
  margin-bottom: 8px;
}

.track-progress-text {
  color: var(--c-brand);
  font-weight: 600;
}
</style>
