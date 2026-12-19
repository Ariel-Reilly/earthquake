<script setup>
/**
 * 灾区路径规划主页面 /dashboard/route-planning。
 * 顶部：起终点 + 避障参数 + 计算按钮（RouteForm）
 * 主体左侧：地图区域（SVG 渲染，多路径、避障多边形区分色）
 * 主体右侧：方案对比列表（RouteCompareCard）
 * 底部：导出与分享
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  Download,
  Layers,
  Loader2,
  Map as MapIcon,
  Share2,
} from 'lucide-vue-next'
import RouteForm from '../../components/route-planning/RouteForm.vue'
import RouteCompareCard from '../../components/route-planning/RouteCompareCard.vue'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthUser, hasPermission } from '../../stores/auth'
import { safeMin, safeMax } from '../../utils/safeMinMax'

const emit = defineEmits(['notify'])
defineProps({ searchTerm: { type: String, default: '' }, userRole: { type: String, default: 'admin' } })

const operator = computed(() => getAuthUser() ?? { name: 'system', role: 'admin' })
const canExport = computed(() => hasPermission(operator.value.role, 'route:export'))

const obstacles = ref([])
const resources = ref([])
const routes    = ref([])
const activeId  = ref('')
const loading   = ref(false)
const planError = ref('')
// 地图范围对齐项目主口径（重庆主城及北碚片区，覆盖 resource 表真实资源点经纬度）
const bbox = reactive({ minLng: 106.35, maxLng: 106.70, minLat: 29.45, maxLat: 29.90 })
const showRiskArea = ref(true)

const activeRoute = computed(() => routes.value.find((r) => r.id === activeId) ?? routes.value[0])

// 投影：把经纬度映射到 800 x 500 的 SVG 画布
const MAP_W = 880
const MAP_H = 520
function project(lng, lat) {
  const x = ((lng - bbox.minLng) / (bbox.maxLng - bbox.minLng)) * MAP_W
  const y = MAP_H - ((lat - bbox.minLat) / (bbox.maxLat - bbox.minLat)) * MAP_H
  return [x, y]
}

const styleByMode = {
  fastest:  { color: '#43a65a', dash: 'none', label: '最快' },
  safest:   { color: '#6cc283', dash: '6 4',  label: '最安全' },
  shortest: { color: '#f2b233', dash: '2 4',  label: '最短' },
}

const projectedRoutes = computed(() => {
  return routes.value.map((r) => {
    const pts = (r.geometry ?? []).map(([lng, lat]) => project(lng, lat))
    const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
    return { ...r, _line: line, _pts: pts }
  })
})

const projectedObstacles = computed(() => {
  return obstacles.value.map((o) => {
    const pts = (o.coordinates ?? []).map(([lng, lat]) => project(lng, lat))
    return { ...o, _points: pts.map((p) => p.join(',')).join(' ') }
  })
})

// 起点：优先取真实资源点中的救援队；无数据时回退到地图中心偏西。
// 终点（灾区）：后端规划请求由 RouteForm 提供，此处仅用于地图示意打点。
const startPoint = computed(() => {
  const team = resources.value.find((r) => r.type === 'rescue_team') ?? resources.value[0]
  if (team) {
    const [x, y] = project(team.lng, team.lat)
    return { x, y, label: team.name }
  }
  const [x, y] = project((bbox.minLng + bbox.maxLng) / 2, (bbox.minLat + bbox.maxLat) / 2)
  return { x, y, label: '起点' }
})
const endPoint = computed(() => {
  // 灾区示意点：位于当前视野北侧（与灾害常发片区一致）。
  const [x, y] = project((bbox.minLng + bbox.maxLng) / 2 + 0.08, (bbox.minLat + bbox.maxLat) / 2 + 0.12)
  return { x, y, label: '灾区' }
})

async function loadObstacles() {
  try {
    obstacles.value = await dashboardApi.getObstacleAreas()
  } catch (_e) {
    obstacles.value = []
  }
}

async function loadResources() {
  // 资源点来自后端 resource 表（GET /api/resources），非本地硬编码。
  // 仅取带经纬度的资源用于地图打点。
  try {
    const page = await dashboardApi.getResources({ page: 1, size: 200 })
    const list = page?.records ?? page?.items ?? []
    resources.value = list
      .filter((r) => r.longitude != null && r.latitude != null)
      .map((r) => ({
        id: String(r.id ?? r.resCode ?? r.res_code),
        name: r.resName ?? r.res_name ?? r.name ?? '未命名资源',
        lng: Number(r.longitude),
        lat: Number(r.latitude),
        type: r.resType ?? r.res_type ?? '',
        status: r.status ?? '',
      }))
  } catch (e) {
    resources.value = []
    emit('notify', `资源点加载失败：${e?.message ?? e}`)
  }
}

async function calculate(payload) {
  loading.value = true
  planError.value = ''
  try {
    const data = await dashboardApi.planRoutes(payload)
    routes.value = Array.isArray(data) ? data : (data?.routes ?? [])
    if (routes.value.length) activeId.value = routes.value[0].id
    emit('notify', `已生成 ${routes.value.length} 条路径`)
  } catch (e) {
    planError.value = e?.message ?? '路径计算失败'
    routes.value = []
    activeId.value = ''
  } finally {
    loading.value = false
  }
}

function exportRoute(route) {
  if (!canExport.value) {
    emit('notify', '当前角色无导出权限（需要 route:export）')
    return
  }
  const geojson = {
    type: 'Feature',
    properties: {
      name: route.id, mode: route.mode,
      distance: route.distance, duration: route.duration,
      riskLevel: route.riskLevel,
    },
    geometry: {
      type: 'LineString',
      coordinates: route.geometry ?? [],
    },
  }
  const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${route.id || 'route'}.geojson`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  emit('notify', `已导出 ${route.id}.geojson`)
}

async function shareRoute(route) {
  const data = encodeURIComponent(JSON.stringify(route.geometry))
  const url = `${window.location.origin}/dashboard/route-planning?share=${route.id}&geom=${data.slice(0, 256)}`
  try {
    await navigator.clipboard.writeText(url)
    emit('notify', '分享链接已复制到剪贴板')
  } catch {
    emit('notify', '当前浏览器不支持复制：' + url)
  }
}

function fitBbox() {
  if (!routes.value.length) return
  const allLng = []
  const allLat = []
  routes.value.forEach((r) => (r.geometry ?? []).forEach(([lng, lat]) => {
    allLng.push(lng); allLat.push(lat)
  }))
  if (!allLng.length) return
  const pad = 0.05
  // ⚠️ 不写 Math.min(...allLng)：路线节点 + 灾害点合并后可能上千点。
  // 用 safeMin/safeMax，O(1) 栈深度。
  bbox.minLng = safeMin(allLng) - pad
  bbox.maxLng = safeMax(allLng) + pad
  bbox.minLat = safeMin(allLat) - pad
  bbox.maxLat = safeMax(allLat) + pad
}

watch(activeId, () => fitBbox())

onMounted(async () => {
  await Promise.all([loadObstacles(), loadResources()])
})
</script>


<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>路径规划</h1>
      <span class="b-head-meta">
        {{ routes.length ? `${routes.length} 条方案 · 当前选中：${activeRoute?.mode ?? '—'}` : '尚未计算' }}{{ loading ? ' · 计算中…' : '' }}
      </span>
      <div class="b-head-actions">
        <label class="rp-toggle">
          <input type="checkbox" v-model="showRiskArea" />
          <Layers :size="13" aria-hidden="true" />显示避障区域
        </label>
        <button type="button" class="b-btn" :disabled="!activeRoute" @click="exportRoute(activeRoute)">
          <Download :size="13" aria-hidden="true" />导出 GeoJSON
        </button>
        <button type="button" class="b-btn" :disabled="!activeRoute" @click="shareRoute(activeRoute)">
          <Share2 :size="13" aria-hidden="true" />分享链接
        </button>
      </div>
    </header>

    <div class="rp-grid">
      <!-- 左：规划参数 -->
      <section class="b-sec rp-form">
        <div class="b-sec-h">规划参数</div>
        <div class="b-sec-b rp-scroll">
          <RouteForm
            :obstacles="obstacles"
            :resources="resources"
            :loading="loading"
            @add-obstacle="(o) => obstacles.push(o)"
            @calculate="calculate"
          />
          <p v-if="planError" class="rp-err" role="alert">{{ planError }}</p>
        </div>
      </section>

      <!-- 中：路径总览 -->
      <section class="b-sec rp-map-sec">
        <div class="b-sec-h">
          路径总览
          <span class="d">
            <template v-if="loading">计算中…</template>
            <template v-else>{{ routes.length }} 条方案 · 起点 {{ startPoint.label }} · 终点 {{ endPoint.label }}</template>
          </span>
        </div>
        <div class="rp-map">
          <svg :viewBox="`0 0 ${MAP_W} ${MAP_H}`" preserveAspectRatio="xMidYMid meet" role="img" aria-label="路径规划示意">
            <defs>
              <pattern id="rp-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255,255,255,0.045)" stroke-width="1" />
              </pattern>
              <radialGradient id="rp-bg" cx="50%" cy="50%" r="80%">
                <stop offset="0%" stop-color="#101815" />
                <stop offset="100%" stop-color="#070b09" />
              </radialGradient>
            </defs>
            <rect width="100%" height="100%" fill="url(#rp-bg)" />
            <rect width="100%" height="100%" fill="url(#rp-grid)" />

            <g v-if="showRiskArea">
              <polygon
                v-for="o in projectedObstacles"
                :key="o.id"
                :points="o._points"
                fill="rgba(229,72,77,0.16)"
                stroke="rgba(229,72,77,0.6)"
                stroke-width="1.5"
              />
              <text
                v-for="o in projectedObstacles"
                :key="`l-${o.id}`"
                :x="parseFloat(o._points.split(' ')[0].split(',')[0]) + 6"
                :y="parseFloat(o._points.split(' ')[0].split(',')[1]) - 6"
                fill="#ff8f8f"
                font-size="11"
              >⚠ {{ o.name }}</text>
            </g>

            <g>
              <g v-for="r in resources" :key="r.id">
                <circle :cx="project(r.lng, r.lat)[0]" :cy="project(r.lng, r.lat)[1]" r="5" fill="#43a65a" stroke="#0d1210" stroke-width="1.5" />
                <text :x="project(r.lng, r.lat)[0] + 9" :y="project(r.lng, r.lat)[1] + 4" fill="#a9b6b0" font-size="11">{{ r.name }}</text>
              </g>
            </g>

            <g v-if="!loading && routes.length">
              <path
                v-for="r in projectedRoutes"
                :key="r.id"
                :d="r._line"
                fill="none"
                :stroke="styleByMode[r.mode]?.color"
                :stroke-width="activeId === r.id ? 4 : 2"
                :stroke-dasharray="styleByMode[r.mode]?.dash"
                stroke-linecap="round"
                stroke-linejoin="round"
                opacity="0.92"
              />
            </g>

            <g v-if="activeRoute">
              <circle
                v-for="(w, i) in (activeRoute.waypoints ?? [])"
                :key="i"
                :cx="project(w.lng, w.lat)[0]"
                :cy="project(w.lng, w.lat)[1]"
                :r="w.type === 'start' || w.type === 'end' ? 7 : 4"
                :fill="w.type === 'start' ? '#43a65a' : w.type === 'end' ? '#e5484d' : '#f2b233'"
                stroke="#0d1210"
                stroke-width="1.5"
              />
              <text
                v-for="(w, i) in (activeRoute.waypoints ?? [])"
                :key="`t-${i}`"
                :x="project(w.lng, w.lat)[0] + 10"
                :y="project(w.lng, w.lat)[1] + 4"
                fill="#e9eeeb"
                font-size="11"
              >{{ w.name }}</text>
            </g>

            <g>
              <circle :cx="startPoint.x" :cy="startPoint.y" r="9" fill="#43a65a" stroke="#0d1210" stroke-width="2" />
              <text :x="startPoint.x + 12" :y="startPoint.y + 5" fill="#e9eeeb" font-size="13" font-weight="600">起点</text>
              <circle :cx="endPoint.x" :cy="endPoint.y" r="9" fill="#e5484d" stroke="#0d1210" stroke-width="2" />
              <text :x="endPoint.x + 12" :y="endPoint.y + 5" fill="#e9eeeb" font-size="13" font-weight="600">灾区</text>
            </g>

            <g transform="translate(20, 480)">
              <rect x="-8" y="-22" width="290" height="46" rx="4" fill="rgba(8,11,9,0.78)" stroke="rgba(255,255,255,0.08)" />
              <g v-for="(mode, key) in styleByMode" :key="key" :transform="`translate(${[0, 90, 180][Object.keys(styleByMode).indexOf(key)]}, 0)`">
                <line x1="0" y1="0" x2="22" y2="0" :stroke="mode.color" :stroke-dasharray="mode.dash" stroke-width="3" />
                <text x="28" y="4" fill="#a9b6b0" font-size="12">{{ mode.label }}</text>
              </g>
            </g>
          </svg>
          <div v-if="loading" class="rp-map-state"><Loader2 :size="16" class="rp-spin" aria-hidden="true" />计算中…</div>
          <div v-else-if="!routes.length" class="rp-map-state"><MapIcon :size="24" aria-hidden="true" /><span>填写起终点后计算路径</span></div>
        </div>
      </section>

      <!-- 右：方案列表 -->
      <section class="b-sec rp-compare">
        <div class="b-sec-h">
          方案列表
          <span class="d">{{ routes.length }} 条</span>
        </div>
        <div class="b-sec-b rp-scroll">
          <RouteCompareCard
            :routes="routes"
            :active-id="activeId"
            @select="(r) => activeId = r.id"
            @export="exportRoute"
            @share="shareRoute"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.rp-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--dg-ink-2);
  cursor: pointer;
  white-space: nowrap;
}

.rp-toggle input {
  accent-color: var(--dg-green-400);
}

.rp-grid {
  display: grid;
  flex: 1;
  grid-template-columns: 280px minmax(0, 1fr) 300px;
  min-height: 0;
}

.rp-grid > .b-sec + .b-sec {
  border-left: 1px solid var(--dg-line);
}

.rp-scroll {
  flex: 1;
  min-height: 0;
  padding: 14px 16px 18px;
  overflow: auto;
}

.rp-err {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--dg-red-bright);
}

.rp-map-sec {
  min-width: 0;
  min-height: 0;
}

.rp-map {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: #070b09;
}

.rp-map > svg {
  display: block;
  width: 100%;
  height: 100%;
}

.rp-map-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--dg-ink-3);
  font-size: 12px;
  pointer-events: none;
}

.rp-spin {
  animation: rp-rotate 1s linear infinite;
}

@keyframes rp-rotate {
  to {
    transform: rotate(360deg);
  }
}

@media (width <= 1200px) {
  .rp-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .rp-grid > .b-sec + .b-sec {
    border-left: 0;
    border-top: 1px solid var(--dg-line);
  }

  .rp-map {
    min-height: 320px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rp-spin {
    animation: none;
  }
}
</style>
