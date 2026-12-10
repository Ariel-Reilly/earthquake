<script setup>
/**
 * 设备地图与轨迹回放（v1.9.0 / P1）。
 *
 * 三栏布局：
 *   - 左：设备列表（按状态/移动性过滤）
 *   - 中：OpenLayers 地图 + 设备标记 + 选中设备的轨迹线
 *   - 右：选中设备详情 + 轨迹时间轴 + 回放控制
 *
 * 数据流：
 *   fetchDeviceMap()  → 设备列表 + 当前快照位置
 *   fetchDeviceTrajectory(code) → 单设备轨迹
 *
 * 自动回放：选中移动设备后，"播放" 按时间正序逐点移动地图上的"当前位置"标记。
 */

import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { wgs84ToGcj02 } from '../../utils/coordTransform.js'
import { bindPageVisibility } from '../../components/map/visibility.js'
import {
  Radar,
  AlertCircle,
  Battery,
  BatteryCharging,
  Car,
  ChevronRight,
  CircleHelp,
  Compass,
  Crosshair,
  Cpu,
  Eye,
  EyeOff,
  Filter,
  Hand,
  Loader2,
  MapPin,
  Pause,
  Plane,
  Play,
  Radio,
  RefreshCw,
  Search,
  Signal,
  Wand2,
  Trash2,
  X,
} from 'lucide-vue-next'
import {
  fetchDeviceMap,
  fetchDeviceTrajectory,
  regenerateTrajectories,
  statusColor,
  deviceMarkerVisual,
} from '../../services/_architecture/domain/deviceMapService'

const emit = defineEmits(['notify'])
const loading = ref(true)
const mapRef = ref(null)
const searchKeyword = ref('')
const statusFilter = ref('全部')  // 全部 | 在线 | 离线 | 故障
const mobilityFilter = ref('全部') // 全部 | 固定 | 移动

const deviceMap = ref(null)
// 真实接口失败时展示显式错误态；演示数据仅在显式开启时允许，且必须有横幅标识。
const loadError = ref('')
const demoMode = ref(false)
const selectedCode = ref('')
const trajectory = ref(null)
const trajectoryLoading = ref(false)
const isPlaying = ref(false)
const playProgress = ref(0)
const playSpeed = ref(4)  // 0.5x | 1x | 2x | 4x | 8x
const showTrajectory = ref(true)
const showHeatmap = ref(false)

const timeRange = ref('24h')  // 1h | 6h | 24h | 7d

// OpenLayers 模块（懒加载）
const ol = reactive({
  loaded: false,
  Map: null,
  View: null,
  TileLayer: null,
  OSM: null,
  VectorLayer: null,
  VectorSource: null,
  Feature: null,
  Point: null,
  LineString: null,
  fromLonLat: null,
  Style: null,
  CircleStyle: null,
  Fill: null,
  Stroke: null,
  Text: null,
  defaults: null,
})

let map = null
let mapView = null
let deviceSource = null
let trajectorySource = null
let currentPosFeature = null
let playTimer = null
let resizeObserver = null

const filteredDevices = computed(() => {
  if (!deviceMap.value) return []
  let list = deviceMap.value.devices
  if (statusFilter.value !== '全部') list = list.filter((d) => d.onlineStatus === statusFilter.value)
  if (mobilityFilter.value === '固定') list = list.filter((d) => !d.mobile)
  if (mobilityFilter.value === '移动') list = list.filter((d) => d.mobile)
  if (searchKeyword.value && searchKeyword.value.trim()) {
    const kw = searchKeyword.value.toLowerCase()
    list = list.filter((d) =>
      (d.deviceName || '').toLowerCase().includes(kw) ||
      (d.deviceCode || '').toLowerCase().includes(kw) ||
      (d.deviceType || '').toLowerCase().includes(kw)
    )
  }
  return list
})

const stats = computed(() => deviceMap.value?.stats || { total: 0, online: 0, offline: 0, fault: 0, mobile: 0, fixed: 0, trajectoryDevices: 0 })

const selectedDevice = computed(() => {
  if (!selectedCode.value) return null
  return deviceMap.value?.devices.find((d) => d.deviceCode === selectedCode.value) || null
})

const trajectoryPoints = computed(() => trajectory.value?.points || [])

// OpenLayers 懒加载
async function loadOpenLayers() {
  if (ol.loaded) return
  const [
    { default: olMap },
    { default: olView },
    { default: Tile },
    { default: XYZ },
    { default: VectorLayer },
    { default: VectorSource },
    { default: Feature },
    { default: Point },
    { default: LineString },
    proj,
    styleMod,
    controlMod,
  ] = await Promise.all([
    import('ol/Map'),
    import('ol/View'),
    import('ol/layer/Tile'),
    import('ol/source/XYZ'),
    import('ol/layer/Vector'),
    import('ol/source/Vector'),
    import('ol/Feature'),
    import('ol/geom/Point'),
    import('ol/geom/LineString'),
    import('ol/proj'),
    import('ol/style'),
    import('ol/control'),
  ])
  ol.Map = olMap
  ol.View = olView
  ol.TileLayer = Tile
  ol.XYZ = XYZ
  ol.VectorLayer = VectorLayer
  ol.VectorSource = VectorSource
  ol.Feature = Feature
  ol.Point = Point
  ol.LineString = LineString
  // 卫星影像瓦片为 GCJ-02，业务点位存 WGS-84；在统一入口做偏移，避免 50–500m 系统性错位。
  // 所有 fromLonLat 调用点因此无需逐个改动。
  ol.fromLonLat = (coord, projection) => {
    const [lng, lat] = wgs84ToGcj02(Number(coord[0]), Number(coord[1]))
    return proj.fromLonLat([lng, lat], projection)
  }
  ol.Style = styleMod.Style
  ol.CircleStyle = styleMod.Circle
  ol.Fill = styleMod.Fill
  ol.Stroke = styleMod.Stroke
  ol.Text = styleMod.Text
  ol.defaults = controlMod.defaults
  ol.loaded = true
}

async function initMap() {
  await loadOpenLayers()
  if (!mapRef.value) return
  // 默认中心：重庆（真实设备集中在 106.4 / 29.5）。历史值 104.065 / 30.575
  // 是成都 mock 数据坐标，修完 500 后列表已是真实设备，但地图首屏看不到 marker。
  mapView = new ol.View({
    center: ol.fromLonLat([106.55, 29.56]),
    zoom: 11,
    minZoom: 4,
    maxZoom: 19,
  })
  deviceSource = new ol.VectorSource()
  trajectorySource = new ol.VectorSource()

  map = new ol.Map({
    target: mapRef.value,
    layers: [
      // 合规卫星影像瓦片（国内源，非境外 OSM，非矢量底图）
      new ol.TileLayer({
        source: new ol.XYZ({
          url: 'https://webst01.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
          crossOrigin: 'anonymous',
          maxZoom: 19,
        }),
      }),
      new ol.VectorLayer({
        source: trajectorySource,
        zIndex: 5,
      }),
      new ol.VectorLayer({
        source: deviceSource,
        zIndex: 10,
      }),
    ],
    view: mapView,
    controls: ol.defaults({ attribution: false }),
  })
  // 仅开发环境暴露只读诊断句柄，供 CDP 回归脚本断言「视野已 fit 到真实设备范围」；
  // 生产构建不包含此分支。
  if (import.meta.env.DEV) {
    window.__dgDeviceMap = { view: mapView, source: deviceSource }
  }
  // 地图与数据现在并发：地图先就绪时，数据可能已经先到 → 立刻补铺一次点位。
  // 数据后到则由 loadAll() 自己 buildDeviceFeatures()，两侧都幂等。
  buildDeviceFeatures()
}

function buildDeviceFeatures() {
  if (!deviceSource || !ol.loaded) return
  deviceSource.clear()
  if (!deviceMap.value) return
  for (const d of deviceMap.value.devices) {
    const isSelected = d.deviceCode === selectedCode.value
    const v = deviceMarkerVisual(d, isSelected)

    const feature = new ol.Feature({
      geometry: new ol.Point(ol.fromLonLat([d.longitude, d.latitude])),
      deviceCode: d.deviceCode,
      deviceName: d.deviceName,
    })
    feature.setId(d.deviceCode)
    // 可读性改造（2026-11-14 演示 polish，不改核心逻辑）：
    //   ① 白色光晕底圈 → 卫星影像上"浮起来"；② 深色对比描边（选中态品牌橙）；
    //   ③ 设备名称标签，文字加白色光晕保证在深色影像上可读。
    feature.setStyle([
      new ol.Style({
        image: new ol.CircleStyle({
          radius: v.haloRadius,
          fill: new ol.Fill({ color: v.haloFill }),
        }),
      }),
      new ol.Style({
        image: new ol.CircleStyle({
          radius: v.radius,
          fill: new ol.Fill({ color: v.color }),
          stroke: new ol.Stroke({ color: v.ringColor, width: v.ringWidth }),
        }),
        text: new ol.Text({
          text: v.label,
          font: '600 11px "Segoe UI", system-ui, sans-serif',
          fill: new ol.Fill({ color: '#1f2937' }),
          stroke: new ol.Stroke({ color: 'rgba(255,255,255,0.92)', width: 3 }),
          offsetY: -(v.radius + 9),
          textAlign: 'center',
          overflow: true,
        }),
      }),
    ])
    deviceSource.addFeature(feature)
  }
  fitToDevices()
}

/**
 * 首次拿到真实设备后把视野适配到设备范围。
 *
 * 历史缺陷：接口 500 被修好后页面仍以成都 demo 坐标为中心，16 台重庆设备全在视野外，
 * 看起来像「地图没有 marker」。这里用投影后的坐标算 bounding extent 调 fit；
 * 无有效坐标时回退到重庆默认中心。只自动执行一次，避免刷新覆盖用户手动缩放。
 */
let deviceExtentFitted = false
function fitToDevices() {
  if (deviceExtentFitted || !mapView || !ol.loaded) return
  // 数据分支可能与地图初始化并行：数据还没到时不要先按默认中心"锁定" fitted，
  // 否则真实设备回来时视野不会自动适配（表现为"地图有数据但看不到 marker"）。
  if (!deviceMap.value) return
  const coords = (deviceMap.value.devices || [])
    .filter((d) => Number.isFinite(Number(d.longitude)) && Number.isFinite(Number(d.latitude)))
    .map((d) => ol.fromLonLat([Number(d.longitude), Number(d.latitude)]))
  deviceExtentFitted = true
  if (!coords.length) {
    mapView.setCenter(ol.fromLonLat([106.55, 29.56]))
    mapView.setZoom(11)
    return
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of coords) {
    minX = Math.min(minX, x); minY = Math.min(minY, y)
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
  }
  mapView.fit([minX, minY, maxX, maxY], {
    padding: [70, 70, 70, 70], duration: 600, maxZoom: 14,
  })
}

function selectDevice(code, { fitView = true } = {}) {
  selectedCode.value = code
  if (!code) {
    trajectorySource.clear()
    if (currentPosFeature) {
      currentPosFeature = null
    }
    return
  }
  const device = deviceMap.value?.devices.find((d) => d.deviceCode === code)
  if (device && fitView) {
    mapView.animate({
      center: ol.fromLonLat([device.longitude, device.latitude]),
      zoom: Math.max(mapView.getZoom(), 13),
      duration: 600,
    })
  }
  buildDeviceFeatures()
  loadTrajectory(code)
}

async function loadTrajectory(code) {
  if (!code) return
  trajectoryLoading.value = true
  try {
    const trj = await fetchDeviceTrajectory(code, {
      maxPoints: 500,
    })
    trajectory.value = trj
    drawTrajectory(trj.points || [])
  } finally {
    trajectoryLoading.value = false
  }
}

function drawTrajectory(points) {
  if (!trajectorySource || !ol.loaded) return
  trajectorySource.clear()
  if (!points.length) return
  const line = new ol.Feature({
    geometry: new ol.LineString(points.map((p) => ol.fromLonLat([p.longitude, p.latitude]))),
  })
  line.setStyle(new ol.Style({
    stroke: new ol.Stroke({ color: '#f97316', width: 3, lineDash: [6, 4] }),
  }))
  trajectorySource.addFeature(line)

  // 在轨迹上画起点 + 终点标记
  const start = points[0]
  const end = points[points.length - 1]
  trajectorySource.addFeature(new ol.Feature({
    geometry: new ol.Point(ol.fromLonLat([start.longitude, start.latitude])),
  }).setStyle(new ol.Style({
    image: new ol.CircleStyle({ radius: 6, fill: new ol.Fill({ color: '#10b981' }), stroke: new ol.Stroke({ color: '#ffffff', width: 2 }) }),
  })))
  trajectorySource.addFeature(new ol.Feature({
    geometry: new ol.Point(ol.fromLonLat([end.longitude, end.latitude])),
  }).setStyle(new ol.Style({
    image: new ol.CircleStyle({ radius: 6, fill: new ol.Fill({ color: '#dc2626' }), stroke: new ol.Stroke({ color: '#ffffff', width: 2 }) }),
  })))

  // 当前播放位置 feature（默认隐藏）
  currentPosFeature = new ol.Feature({
    geometry: new ol.Point(ol.fromLonLat([end.longitude, end.latitude])),
  })
  currentPosFeature.setStyle(new ol.Style({
    image: new ol.CircleStyle({ radius: 9, fill: new ol.Fill({ color: '#facc15' }), stroke: new ol.Stroke({ color: '#20343a', width: 2 }) }),
    text: new ol.Text({
      text: '当前',
      font: 'bold 10px sans-serif',
      fill: new ol.Fill({ color: '#20343a' }),
      offsetY: -16,
    }),
  }))
  trajectorySource.addFeature(currentPosFeature)

  // 自动 zoom 适配到整条轨迹
  const extent = trajectorySource.getExtent()
  if (extent && extent.every(Number.isFinite)) {
    mapView.fit(extent, { padding: [60, 60, 60, 60], duration: 600, maxZoom: 16 })
  }

  playProgress.value = 1
}

// 数据加载
async function loadAll() {
  loading.value = true
  loadError.value = ''
  try {
    const data = await fetchDeviceMap()
    deviceMap.value = data
    demoMode.value = data.demo === true
    buildDeviceFeatures()
  } catch (e) {
    // 失败时清空真实/演示数据，绝不保留上一帧或静默塞入 mock 假设备。
    deviceMap.value = null
    demoMode.value = false
    buildDeviceFeatures()
    loadError.value = e?.message || '设备地图数据加载失败'
    emit?.('notify', loadError.value)
  } finally {
    loading.value = false
  }
}

async function refreshTrajectories() {
  const result = await regenerateTrajectories()
  if (result && result.generated > 0) {
    emit?.('notify', `已生成 ${result.generated} 条轨迹采样点`)
  }
  await loadAll()
}

// 回放控制
function togglePlay() {
  if (!trajectoryPoints.value.length) return
  if (isPlaying.value) {
    pausePlay()
  } else {
    startPlay()
  }
}

function startPlay() {
  if (!trajectoryPoints.value.length) return
  if (playProgress.value >= 1) playProgress.value = 0
  isPlaying.value = true
  const speedMap = { 0.5: 600, 1: 300, 2: 150, 4: 75, 8: 40 }
  const stepMs = speedMap[playSpeed.value] || 200
  const totalSteps = trajectoryPoints.value.length
  let step = Math.floor(playProgress.value * totalSteps)
  const tick = () => {
    if (!isPlaying.value) return
    if (step >= totalSteps) {
      pausePlay()
      return
    }
    const p = trajectoryPoints.value[step]
    if (currentPosFeature && ol.loaded) {
      currentPosFeature.getGeometry().setCoordinates(ol.fromLonLat([p.longitude, p.latitude]))
    }
    step++
    playProgress.value = step / totalSteps
    playTimer = setTimeout(tick, stepMs)
  }
  tick()
}

function pausePlay() {
  isPlaying.value = false
  if (playTimer) {
    clearTimeout(playTimer)
    playTimer = null
  }
}

function resetPlay() {
  pausePlay()
  playProgress.value = 0
  if (currentPosFeature && trajectoryPoints.value[0] && ol.loaded) {
    const p = trajectoryPoints.value[0]
    currentPosFeature.getGeometry().setCoordinates(ol.fromLonLat([p.longitude, p.latitude]))
  }
}

function seekTo(progress) {
  playProgress.value = progress
  if (!trajectoryPoints.value.length || !currentPosFeature || !ol.loaded) return
  const totalSteps = trajectoryPoints.value.length
  const step = Math.floor(progress * totalSteps)
  const p = trajectoryPoints.value[Math.min(step, totalSteps - 1)]
  currentPosFeature.getGeometry().setCoordinates(ol.fromLonLat([p.longitude, p.latitude]))
  if (isPlaying.value) {
    pausePlay()
    startPlay()
  }
}

// 时间范围选择
const timeRangeLabel = computed(() => {
  return {
    '1h': '最近 1 小时',
    '6h': '最近 6 小时',
    '24h': '最近 24 小时',
    '7d': '最近 7 天',
  }[timeRange.value] || '最近 24 小时'
})

function setTimeRange(range) {
  timeRange.value = range
  if (selectedCode.value) loadTrajectory(selectedCode.value)
}

function mobilityBadge(mobile, kind) {
  if (!mobile) return { label: '固定', icon: Radio, color: '#0ea5e9' }
  if (kind === 'drone') return { label: '无人机', icon: Plane, color: '#7c3aed' }
  if (kind === 'vehicle') return { label: '车辆', icon: Car, color: '#ea580c' }
  if (kind === 'handheld') return { label: '手持', icon: Hand, color: '#16a34a' }
  return { label: '移动', icon: Compass, color: '#6b7f7c' }
}

// 设备类型图例：色点 + 图标 + 类型名。颜色/图标与列表项同源（mobilityBadge），
// 不再用「紫色 = 无人机…」这类句子解释颜色；颜色也不单独表意（WCAG 1.4.1）。
// 含固定设备（Radio 图标）才能覆盖列表里出现的全部图标配色。
const deviceTypeLegend = computed(() => [
  mobilityBadge(false, null),
  ...['drone', 'vehicle', 'handheld'].map((kind) => mobilityBadge(true, kind)),
])

function fmtTime(iso) {
  if (!iso) return '—'
  try {
    const d = new Date(iso)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch (_e) { return iso }
}

function batteryColor(level) {
  if (level == null) return '#8a9c90'
  if (level >= 60) return '#16a34a'
  if (level >= 30) return '#f59e0b'
  return '#dc2626'
}

// 生命周期
let stopPageVisibility = null

onMounted(() => {
  // 两条 fire-and-forget 分支并发启动，互不等待：
  //   ① initMap()：懒加载 OL 的 12 个模块（同一 Promise.all）+ 建底图外壳
  //   ② loadAll()：设备数据（1 次接口）
  // 谁先到谁先渲染；骨架/加载态各自收尾，首屏不被数据接口阻塞。
  // 串行深度 5 → 2（两条分支各自 1~2 次 await，13 次调用全部落在这两条并发分支里）。
  // initMap 是 fire-and-forget，必须自己兜住 reject：动态 import 失败时
  // 不能让异常溜到 window.unhandledrejection（main.js 会当未知错误上报）。
  void initMap().catch((e) => {
    // 地图壳失败时用页面内错误条提示，不抛出未处理 Promise
    loadError.value = e?.message || '地图初始化失败'
    emit?.('notify', loadError.value)
  })
  void loadAll()
  // 自动适应地图大小
  if (window.ResizeObserver && mapRef.value) {
    resizeObserver = new ResizeObserver(() => map?.updateSize())
    resizeObserver.observe(mapRef.value)
  }
  // 标签页不可见时暂停轨迹回放：回放只是「给现场看的动画」，
  // 后台继续跑只会让 setTimeout 链在大屏/投影机上持续唤醒主线程。
  stopPageVisibility = bindPageVisibility({ onHide: pausePlay })
})

onBeforeUnmount(() => {
  if (typeof stopPageVisibility === 'function') {
    stopPageVisibility()
  }
  stopPageVisibility = null
  pausePlay()
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  // 释放顺序：先清图源（停掉瓦片队列），再摘 target，最后 dispose 渲染器。
  // 旧实现只 setTarget(null)，图层、图源与 DEV 诊断句柄会一直留在内存里。
  if (deviceSource) {
    deviceSource.clear()
    deviceSource = null
  }
  if (trajectorySource) {
    trajectorySource.clear()
    trajectorySource = null
  }
  currentPosFeature = null
  if (map) {
    try {
      map.getLayers().forEach((layer) => {
        if (layer && typeof layer.setSource === 'function') layer.setSource(null)
      })
      map.getLayers().clear()
      map.setTarget(null)
      map.dispose()
    } catch (_e) {
      /* ignore */
    }
    map = null
  }
  mapView = null
  if (import.meta.env.DEV && typeof window !== 'undefined' && window.__dgDeviceMap) {
    delete window.__dgDeviceMap
  }
})
</script>

<template>
  <div class="devicemap-page">
    <!-- Header -->
    <header class="dm-header">
      <div class="dm-title">
        <MapPin :size="22" />
        <h1>设备地图</h1>
      </div>
      <div class="dm-actions">
        <button class="dm-btn dg-press" :disabled="loading" @click="loadAll">
          <RefreshCw v-if="loading" :size="14" class="spin" />
          <RefreshCw v-else :size="14" />
          <span>刷新</span>
        </button>
        <button class="dm-btn dm-btn-ghost dg-press" @click="refreshTrajectories">
          <Wand2 :size="14" />
          <span>回填轨迹</span>
        </button>
      </div>
    </header>

    <!-- 真实接口失败 / 演示数据 的诚实标识（避免与总览页真实库数据矛盾） -->
    <div v-if="loadError" class="dm-notice dm-notice-error" role="alert">
      <AlertCircle :size="16" />
      <span>{{ loadError }}。为避免与真实设备库矛盾，此处不展示演示设备。</span>
      <button class="dm-btn dm-btn-sm dg-press" :disabled="loading" @click="loadAll">重新加载</button>
    </div>
    <div v-else-if="demoMode" class="dm-notice dm-notice-demo">
      <AlertCircle :size="16" />
      <span><strong>演示数据</strong>：当前为内置 mock 设备，不代表真实设备库。</span>
    </div>

    <!-- Stat cards -->
    <section class="dm-stats dg-stagger">
      <article class="dm-stat" v-for="card in [
        { label: '总设备数', value: stats.total,           icon: Cpu,         color: '#0ea5e9' },
        { label: '在线',     value: stats.online,          icon: Radar,        color: '#16a34a' },
        { label: '离线',     value: stats.offline,         icon: X,           color: '#8a9c90' },
        { label: '故障',     value: stats.fault,           icon: AlertCircle, color: '#dc2626' },
        { label: '移动设备', value: stats.mobile,          icon: Plane,       color: '#7c3aed' },
        { label: '已记录轨迹', value: stats.trajectoryDevices, icon: Compass, color: '#ea580c' },
      ]" :key="card.label">
        <div class="dm-stat-icon" :style="{ background: card.color + '1a', color: card.color }">
          <component :is="card.icon" :size="18" />
        </div>
        <div class="dm-stat-body">
          <span class="dm-stat-label">{{ card.label }}</span>
          <strong class="dm-stat-value dg-nums">{{ card.value }}</strong>
        </div>
      </article>
    </section>

    <!-- Main 3-column layout -->
    <div class="dm-main">
      <!-- 设备列表 -->
      <aside class="dm-device-list">
        <header class="dm-list-header">
          <h2>
            <Filter :size="14" />
            <span>设备列表</span>
            <span class="dm-pill dg-nums">{{ filteredDevices.length }}</span>
          </h2>
          <div class="dm-search">
            <Search :size="12" />
            <input v-model="searchKeyword" type="text" placeholder="名称/编码/类型" />
          </div>
          <div class="dm-filter-row">
            <select v-model="statusFilter" class="dm-select">
              <option>全部</option>
              <option>在线</option>
              <option>离线</option>
              <option>故障</option>
            </select>
            <select v-model="mobilityFilter" class="dm-select">
              <option>全部</option>
              <option>固定</option>
              <option>移动</option>
            </select>
          </div>
          <!-- 设备类型图例：色点 + 图标 + 类型名，颜色不单独表意（WCAG 1.4.1） -->
          <ul class="dm-type-legend" aria-label="设备类型图例">
            <li v-for="legend in deviceTypeLegend" :key="legend.label">
              <span class="dm-type-dot" :style="{ background: legend.color }"></span>
              <component :is="legend.icon" :size="12" :color="legend.color" />
              <span>{{ legend.label }}</span>
            </li>
          </ul>
        </header>
        <ul class="dm-devices dg-stagger" v-if="filteredDevices.length">
          <li
            v-for="d in filteredDevices"
            :key="d.deviceCode"
            class="dm-device-item dg-press"
            :class="{ active: d.deviceCode === selectedCode }"
            @click="selectDevice(d.deviceCode)"
          >
            <span class="dm-device-dot" :style="{ background: statusColor(d.onlineStatus) }"></span>
            <div class="dm-device-info">
              <div class="dm-device-name">
                <span>{{ d.deviceName }}</span>
                <component
                  :is="mobilityBadge(d.mobile, d.mobilityKind).icon"
                  :size="12"
                  :color="mobilityBadge(d.mobile, d.mobilityKind).color"
                />
              </div>
              <div class="dm-device-meta">
                <code>{{ d.deviceCode }}</code>
                <span>{{ d.deviceType }}</span>
                <span class="dm-device-status">{{ d.onlineStatus }}</span>
              </div>
            </div>
            <div class="dm-device-tail">
              <span class="dm-battery" v-if="d.batteryLevel != null" :style="{ color: batteryColor(d.batteryLevel) }">
                <Battery :size="11" />
                <span>{{ d.batteryLevel }}%</span>
              </span>
              <ChevronRight :size="12" />
            </div>
          </li>
        </ul>
        <div v-else class="dm-empty">
          <CircleHelp :size="20" />
          <p>没有匹配的设备</p>
        </div>
      </aside>

      <!-- Map -->
      <section class="dm-canvas-section">
        <div ref="mapRef" class="dm-map"></div>
        <div class="dm-map-legend">
          <div><span class="dm-dot dm-dot--online"></span>在线</div>
          <div><span class="dm-dot dm-dot--offline"></span>离线</div>
          <div><span class="dm-dot dm-dot--fault"></span>故障</div>
          <div><span class="dm-dash"></span>轨迹线</div>
          <div><span class="dm-dot dm-dot--current"></span>当前位置</div>
        </div>
        <div v-if="trajectoryPoints.length" class="dm-trajectory-meta">
          <Compass :size="14" />
          <template v-if="showTrajectory">
            <span>{{ trajectoryPoints.length }} 个采样点</span>
            <span v-if="trajectory?.mock" class="dm-mock-tag">MOCK</span>
          </template>
          <button
            class="dm-btn dm-btn-sm dg-press"
            :title="showTrajectory ? '收起轨迹信息' : '展开轨迹信息'"
            :aria-label="showTrajectory ? '收起轨迹信息' : '展开轨迹信息'"
            :aria-expanded="showTrajectory"
            @click="showTrajectory = !showTrajectory"
          >
            <component :is="showTrajectory ? Eye : EyeOff" :size="12" />
          </button>
        </div>
      </section>

      <!-- 右侧：选中详情 + 轨迹回放 -->
      <aside class="dm-detail">
        <article class="dm-card" v-if="selectedDevice">
          <header class="dm-card-header">
            <h3>{{ selectedDevice.deviceName }}</h3>
            <span class="dm-status-chip" :style="{ background: statusColor(selectedDevice.onlineStatus) + '24', color: statusColor(selectedDevice.onlineStatus) }">
              {{ selectedDevice.onlineStatus }}
            </span>
          </header>
          <div class="dm-card-body dm-detail-grid">
            <div><span>编码</span><strong><code>{{ selectedDevice.deviceCode }}</code></strong></div>
            <div><span>类型</span><strong>{{ selectedDevice.deviceType }}</strong></div>
            <div>
              <span>归属</span>
              <strong>{{ selectedDevice.mobilityKind ? mobilityBadge(true, selectedDevice.mobilityKind).label : '固定' }}</strong>
            </div>
            <div>
              <span>电量</span>
              <strong :style="{ color: batteryColor(selectedDevice.batteryLevel) }">
                <BatteryCharging :size="12" v-if="selectedDevice.batteryLevel > 80" />
                <Battery :size="12" v-else />
                {{ selectedDevice.batteryLevel ?? '—' }}%
              </strong>
            </div>
            <div><span>信号</span><strong><Signal :size="11" /> {{ selectedDevice.signalLevel || '—' }}</strong></div>
            <div><span>最近上报</span><strong>{{ fmtTime(selectedDevice.lastReportAt) }}</strong></div>
            <div v-if="selectedDevice.speedKmh != null"><span>速度</span><strong>{{ selectedDevice.speedKmh }} km/h</strong></div>
            <div v-if="selectedDevice.headingDeg != null"><span>方向</span><strong>{{ selectedDevice.headingDeg }}°</strong></div>
            <div class="dm-span"><span>当前位置</span><strong><code>{{ selectedDevice.longitude.toFixed(4) }}, {{ selectedDevice.latitude.toFixed(4) }}</code></strong></div>
          </div>
        </article>

        <article class="dm-card" v-if="selectedDevice && selectedDevice.mobile">
          <header class="dm-card-header">
            <Compass :size="14" />
            <h3>轨迹回放</h3>
            <select v-model="timeRange" class="dm-select dm-select-sm" @change="setTimeRange(timeRange)">
              <option value="1h">1h</option>
              <option value="6h">6h</option>
              <option value="24h">24h</option>
              <option value="7d">7d</option>
            </select>
          </header>

          <div class="dm-card-body">
            <div v-if="trajectoryLoading" class="dm-loading">
              <Loader2 :size="20" class="spin" />
              <span>正在加载轨迹…</span>
            </div>
            <div v-else-if="!trajectoryPoints.length" class="dm-empty">
              <CircleHelp :size="20" />
              <p>暂无轨迹</p>
            </div>
            <div v-else>
              <div class="dm-progress-wrap">
                <input
                  type="range"
                  min="0"
                  max="1000"
                  :value="Math.round(playProgress * 1000)"
                  @input="seekTo($event.target.value / 1000)"
                  class="dm-progress"
                />
                <div class="dm-progress-labels">
                  <span>{{ fmtTime(trajectoryPoints[0].recordedAt) }}</span>
                  <span>{{ fmtTime(trajectoryPoints[trajectoryPoints.length - 1].recordedAt) }}</span>
                </div>
              </div>

              <div class="dm-controls">
                <button class="dm-btn dm-btn-primary dg-press" @click="togglePlay">
                  <component :is="isPlaying ? Pause : Play" :size="14" />
                  <span>{{ isPlaying ? '暂停' : '播放' }}</span>
                </button>
                <button class="dm-btn dg-press" @click="resetPlay">
                  <Trash2 :size="14" />
                  <span>重置</span>
                </button>
                <div class="dm-speed">
                  <span class="dm-control-label">速度</span>
                  <select v-model.number="playSpeed" class="dm-select dm-select-sm">
                    <option :value="0.5">0.5x</option>
                    <option :value="1">1x</option>
                    <option :value="2">2x</option>
                    <option :value="4">4x</option>
                    <option :value="8">8x</option>
                  </select>
                </div>
              </div>

              <!-- 当前点信息 -->
              <div class="dm-current-point" v-if="trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)]">
                <h4>当前位置</h4>
                <div class="dm-current-grid">
                  <div><span>经纬度</span><strong><code>{{ trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].longitude.toFixed(4) }}, {{ trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].latitude.toFixed(4) }}</code></strong></div>
                  <div><span>时间</span><strong>{{ fmtTime(trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].recordedAt) }}</strong></div>
                  <div v-if="trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].speedKmh != null"><span>速度</span><strong>{{ trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].speedKmh }} km/h</strong></div>
                  <div v-if="trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].batteryLevel != null"><span>电量</span><strong>{{ trajectoryPoints[Math.floor(playProgress * trajectoryPoints.length)].batteryLevel }}%</strong></div>
                </div>
              </div>
            </div>
          </div>
        </article>

        <article class="dm-card" v-if="!selectedDevice">
          <div class="dm-empty">
            <Crosshair :size="32" />
            <p>未选择设备</p>
          </div>
        </article>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.devicemap-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  background: var(--c-surface-2);
  min-height: 100%;
  height: 100%;
  box-sizing: border-box;
}

/* ===== 数据状态提示（错误态 / 演示数据） ===== */
.dm-notice {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--r-lg);
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  color: var(--c-ink-1);
  font-size: 13px;
  line-height: 1.5;
}
.dm-notice span { flex: 1; }
.dm-notice code { font-size: 12px; }

.dm-notice-error {
  border-color: var(--c-danger-soft);
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.dm-notice-demo {
  border-color: var(--c-warning);
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

/* ===== Header ===== */
.dm-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: var(--c-surface);
  border-radius: var(--r-lg);
  padding: 14px 18px;
  box-shadow: var(--shadow-xs);
}

.dm-title {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--c-ink-1);
}

.dm-title h1 {
  font-size: 18px;
  font-weight: 600;
  margin: 0;
}

.dm-actions {
  display: flex;
  gap: 8px;
}

.dm-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: var(--r-sm);
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  color: var(--c-ink-1);
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    border-color var(--motion-fast) var(--motion-ease-standard),
    color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.dm-btn:hover:not(:disabled) {
  border-color: var(--c-brand-deep);
  color: var(--c-brand-deep);
}

.dm-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dm-btn-primary {
  background: var(--c-brand-deep);
  color: var(--c-on-brand);
  border-color: transparent;
}

.dm-btn-primary:hover:not(:disabled) {
  color: var(--c-on-brand);
}

.dm-btn-ghost {
  background: transparent;
}

.dm-btn-sm {
  padding: 3px 8px;
  font-size: 11px;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0);
  }

  to {
    transform: rotate(360deg);
  }
}

/* ===== Stats ===== */
.dm-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.dm-stat {
  background: var(--c-surface);
  border-radius: var(--r-md);
  padding: 12px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  box-shadow: var(--shadow-xs);
}

.dm-stat-icon {
  width: 36px;
  height: 36px;
  border-radius: var(--r-sm);
  display: flex;
  align-items: center;
  justify-content: center;
}

.dm-stat-body {
  display: flex;
  flex-direction: column;
}

.dm-stat-label {
  font-size: 11px;
  color: var(--c-text-3-ink);
  font-weight: 600;
}

.dm-stat-value {
  font-size: 18px;
  font-weight: 700;
  color: var(--c-ink-1);
}

/* ===== Main 3-column ===== */
.dm-main {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr) 340px;
  gap: 12px;
  flex: 1;
  min-height: 0;
}

@media (width <= 1280px) {
  .dm-main {
    grid-template-columns: 280px minmax(0, 1fr) 300px;
  }
}

@media (width <= 1024px) {
  .dm-main {
    grid-template-columns: 1fr;
    grid-template-rows: auto 400px auto;
  }
}

/* ===== 设备列表 ===== */
.dm-device-list {
  background: var(--c-surface);
  border-radius: var(--r-lg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: var(--shadow-xs);
}

.dm-list-header {
  padding: 12px 14px;
  border-bottom: 1px solid var(--c-brand-mist);
}

.dm-list-header h2 {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-ink-1);
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
}

.dm-pill {
  margin-left: auto;
  background: var(--c-brand-deep);
  color: var(--c-on-brand);
  font-size: 10px;
  padding: 2px 8px;
  border-radius: var(--r-md);
}

.dm-search {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--c-brand-mist);
  padding: 4px 8px;
  border-radius: var(--r-sm);
  margin-bottom: 6px;
  color: var(--c-text-3-ink);
}

.dm-search input {
  background: transparent;
  border: none;
  outline: none;
  font-size: 12px;
  flex: 1;
}

.dm-filter-row {
  display: flex;
  gap: 6px;
}

/* 设备类型图例：色点 + 图标 + 类型名（不单靠颜色区分类型） */
.dm-type-legend {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 8px 0 0;
  padding: 0;
}

.dm-type-legend li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  color: var(--c-text-3-ink);
}

.dm-type-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.dm-select {
  flex: 1;
  padding: 4px 6px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  font-size: 12px;
}

.dm-select-sm {
  padding: 2px 6px;
  font-size: 11px;
}

.dm-devices {
  list-style: none;
  margin: 0;
  padding: 8px;
  overflow-y: auto;
  flex: 1;
}

.dm-device-item {
  display: grid;
  grid-template-columns: 10px 1fr auto;
  gap: 8px;
  align-items: center;
  padding: 8px;
  border-radius: var(--r-sm);
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

.dm-device-item:hover {
  background: var(--c-brand-mist);
}

.dm-device-item.active {
  background: var(--sys-blue-soft);
  border-left: 3px solid var(--c-brand-deep);
}

.dm-device-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--c-surface);
}

.dm-device-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--c-ink-1);
  display: flex;
  align-items: center;
  gap: 6px;
}

.dm-device-meta {
  font-size: 10px;
  color: var(--c-text-3-ink);
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
}

.dm-device-meta code {
  background: var(--c-brand-soft);
  color: var(--c-ink-1);
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 10px;
}

.dm-device-tail {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--c-text-3-ink);
}

.dm-battery {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 10px;
}

.dm-empty {
  padding: 30px 12px;
  text-align: center;
  color: var(--c-text-3-ink);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

/* ===== Map ===== */
.dm-canvas-section {
  position: relative;
  background: var(--c-surface);
  border-radius: var(--r-lg);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
  min-height: 480px;
}

.dm-map {
  position: absolute;
  inset: 0;
}

.dm-map-legend {
  position: absolute;
  bottom: 12px;
  left: 12px;
  background: var(--c-surface);
  padding: 8px 12px;
  border-radius: var(--r-sm);
  font-size: 11px;
  color: var(--c-ink-1);
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  z-index: 1;
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}

.dm-map-legend > div {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dm-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
}

.dm-dash {
  display: inline-block;
  width: 18px;
  height: 2px;
  background: linear-gradient(to right, var(--c-warning-strong) 50%, transparent 50%);
  background-size: 6px 100%;
}

.dm-trajectory-meta {
  position: absolute;
  top: 12px;
  left: 12px;
  background: var(--c-surface);
  padding: 6px 10px;
  border-radius: var(--r-sm);
  font-size: 11px;
  color: var(--c-ink-1);
  display: flex;
  align-items: center;
  gap: 8px;
  z-index: 1;
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}

.dm-mock-tag {
  background: var(--c-warning-strong);
  color: var(--c-on-brand);
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 700;
}

/* ===== Detail ===== */
.dm-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  max-height: 100%;
}

.dm-card {
  background: var(--c-surface);
  border-radius: var(--r-lg);
  padding: 12px 14px;
  box-shadow: var(--shadow-xs);
}

.dm-card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  color: var(--c-ink-1);
}

.dm-card-header h3 {
  font-size: 13px;
  font-weight: 600;
  margin: 0;
}

.dm-status-chip {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: var(--r-xs);
  font-size: 11px;
  font-weight: 600;
}

.dm-detail-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 12px;
}

.dm-detail-grid > div {
  display: flex;
  flex-direction: column;
  font-size: 12px;
  color: var(--c-text-3-ink);
}

.dm-detail-grid > div span {
  font-size: 10px;
}

.dm-detail-grid > div strong {
  color: var(--c-ink-1);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.dm-detail-grid > div code {
  background: var(--c-brand-mist);
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 11px;
}

.dm-span {
  grid-column: 1 / -1;
}

.dm-loading {
  padding: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.dm-progress-wrap {
  margin: 12px 0;
}

.dm-progress {
  width: 100%;
  height: 6px;
  appearance: none;
  background: var(--c-brand-mist);
  border-radius: 3px;
  outline: none;
}

.dm-progress::-webkit-slider-thumb {
  appearance: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--c-warning-strong);
  cursor: pointer;
}

.dm-progress-labels {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: var(--c-text-3-ink);
  margin-top: 4px;
}

.dm-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.dm-speed {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dm-control-label {
  font-size: 11px;
  color: var(--c-text-3-ink);
}

.dm-current-point {
  background: var(--c-warning-bg);
  border-radius: var(--r-sm);
  padding: 8px 10px;
  margin-top: 8px;
}

.dm-current-point h4 {
  font-size: 11px;
  color: var(--c-warning-ink);
  margin: 0 0 6px;
  font-weight: 700;
}

.dm-current-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 12px;
  font-size: 11px;
}

.dm-current-grid > div {
  display: flex;
  flex-direction: column;
  color: var(--c-text-3-ink);
}

.dm-current-grid > div span {
  font-size: 10px;
}

.dm-current-grid > div strong {
  color: var(--c-ink-1);
  font-size: 11px;
}

.dm-current-grid code {
  background: var(--c-border-2);
  padding: 1px 3px;
  border-radius: 3px;
  font-size: 10px;
}

/* 地图图例圆点：与设备状态/当前位置语义一一对应（原为模板内联 style） */
.dm-dot--online {
  background: var(--c-success);
}

.dm-dot--offline {
  background: var(--c-text-3);
}

.dm-dot--fault {
  background: var(--c-danger-strong);
}

.dm-dot--current {
  background: var(--c-warning);
}
</style>
