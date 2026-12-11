<script setup>
import SegmentControl from "../components/ui/SegmentControl.vue";
import HeroChart from "../components/chart/HeroChart.vue";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown, ChevronRight, CloudRain, Crosshair, Database, Download, Gauge, GitCompareArrows, Landmark, Layers, ListChecks, Loader2, MapPin, Printer, Radar, Radio, RefreshCw, Route, Search, ShieldAlert, SlidersHorizontal, UsersRound, Waves, X } from "lucide-vue-next";
import { dashboardApi } from "../services/dashboardApi";
import {
  getRealtimeWeather,
  getWeatherAlertLevel,
} from "../services/_architecture/domain/weatherApi";
import {
  getAllWeatherProductsLatest,
  getProductLatest,
} from "../services/_architecture/domain/weatherService";
import { createOpenLayersController, gradeAccuracy } from "../services/mapService";
import {
  onRealtimeUpdate,
  startRealtimeSync,
  stopRealtimeSync,
} from "../services/realtimeService";
import { useOverviewSearch } from "../composables/useOverviewSearch";
import PersonnelTooltip from "../components/PersonnelTooltip.vue";
import PersonnelRouteDrawer from "../components/PersonnelRouteDrawer.vue";
import WeatherOverlayLegend from "../components/WeatherOverlayLegend.vue";
import OverviewSkeleton from "../components/common/OverviewSkeleton.vue";
import { formatWarningTime } from "../utils/warningTime";
import { waitForSkeleton } from "../utils/uiTiming";
import { formatDateTimeText, formatClockText } from "../utils/dateText";

const props = defineProps({
  currentTime: { type: String, default: () => formatDateTimeText(new Date()) },
  userRole: { type: String, default: "admin" },
});

const emit = defineEmits(["notify", "open-task-modal", "open-notification-drawer"]);
const router = useRouter();

// 处理路由查询参数：?openNotification=true 时自动打开抽屉
watch(
  () => router.currentRoute.value.query.openNotification,
  (openNotification) => {
    if (openNotification === 'true') {
      nextTick(() => {
        emit('open-notification-drawer')
        // 清除查询参数，避免多次触发
        router.replace({ query: {} })
      })
    }
  },
  { immediate: true }
)

// 我的位置：localStorage 缓存键
// 关闭浏览器再打开也能复用上次定位结果；只有用户主动"清除定位"或精度严重过期才会触发新的浏览器权限请求。
const USER_LOCATION_KEY = "disasterguard_user_location";
// 缓存有效时长：24 小时。过期后视为过期定位，进入页面会自动重新触发一次 GPS。
const USER_LOCATION_TTL_MS = 24 * 60 * 60 * 1000;

function persistUserLocation(location) {
  if (!location) {
    try {
      window.localStorage.removeItem(USER_LOCATION_KEY);
    } catch (_) {
      /* localStorage 在隐私模式可能被禁 */
    }
    return;
  }
  try {
    window.localStorage.setItem(
      USER_LOCATION_KEY,
      JSON.stringify({
        lon: location.lon,
        lat: location.lat,
        accuracy: location.accuracy,
        timestamp: location.timestamp ?? Date.now(),
      }),
    );
  } catch (_) {
  }
}

function restoreUserLocation() {
  try {
    const raw = window.localStorage.getItem(USER_LOCATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Number.isFinite(parsed?.lon) || !Number.isFinite(parsed?.lat)) {
      return null;
    }
    const ts = Number(parsed.timestamp) || 0;
    if (ts && Date.now() - ts > USER_LOCATION_TTL_MS) {
      // 缓存超过 24h，作废
      window.localStorage.removeItem(USER_LOCATION_KEY);
      return null;
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

const overviewStats = ref([]);
/** 全量统计（KPI 口径）：设备在线/离线、预警未闭环必须取全量，而非 size=200 截断后的数组 */
const deviceStats = ref({ total: 0, online: 0, offline: 0 });
const warningStats = ref(null);
const healthStats = ref([]);
const warnings = ref([]);
const hazards = ref([]);
const devices = ref([]);
const personnel = ref([]);
/** 巡检任务（用于底部"巡检任务进度"面板，数据全部来自 /tasks，不再写死） */
const tasks = ref([]);
/** hazardCode -> { riskLevel, riskScore, ... }，来自 /api/ai/comprehensive-analysis/all（5 分钟落库一次） */
const aiScoreMap = ref(new Map());
const loading = ref(true);
/** 首屏加载是否成功过：用于区分"真实 0 条"与"还没加载到数据" */
const dataLoaded = ref(false);
/** 加载失败原因：失败时展示错误卡片 + 重试，而不是永久 loading / 0 值 */
const loadError = ref("");
const riskFilter = ref("全部");
const activeWarnings = computed(() =>
  warnings.value.filter(
    (warning) => !["已关闭", "已忽略", "已解除"].includes(warning.status),
  ),
);
const selectedPoint = ref(null);
const showAllWarnings = ref(false);

/**
 * 主角图数据：近 24h 新增预警，**按小时 × 等级**给到 HeroChart。
 *
 * 为什么带等级这一维（规范 §13.8）：只有一条总量曲线时，5 个灾害点与
 * 800 条预警画出来长得一样；带上等级后，数据稠密时组件会自动升级成
 * 「等级 × 小时」热力矩阵，稀疏时仍退回阶梯线。形态由量级决定，页面不做判断。
 *
 * 数据源 = 已加载的 warnings[].triggeredAt / level（GET /api/warnings），前端派生。
 * 零事件返回空数组，由组件走空态，不画一条没有语义的平线。
 */
const HERO_LEVEL_ORDER = ['红色预警', '橙色预警', '黄色预警', '蓝色预警']

const heroBuckets = computed(() => {
  const end = new Date()
  end.setMinutes(0, 0, 0)
  const startMs = end.getTime() - 23 * 3600 * 1000
  /** label -> level -> count（只保留窗口内的） */
  const buckets = new Map()
  const hourLabels = []
  for (let i = 0; i < 24; i += 1) {
    const hour = new Date(startMs + i * 3600 * 1000).getHours()
    hourLabels.push(`${String(hour).padStart(2, '0')}:00`)
  }
  const seenLevels = new Set()
  for (const warning of warnings.value) {
    const iso = warning?.triggeredAt
    if (!iso) continue
    const time = new Date(iso).getTime()
    if (Number.isNaN(time)) continue
    const index = Math.floor((time - startMs) / 3600000)
    if (index < 0 || index >= 24) continue
    const label = hourLabels[index]
    const level = String(warning.level ?? warning.warningLevel ?? '未分级')
    seenLevels.add(level)
    if (!buckets.has(label)) buckets.set(label, new Map())
    const row = buckets.get(label)
    row.set(level, (row.get(level) ?? 0) + 1)
  }
  return { hourLabels, buckets, levels: [...seenLevels] }
})

const heroSeries = computed(() => {
  const { hourLabels, buckets, levels } = heroBuckets.value
  if (!levels.length) return []
  const ordered = [
    ...HERO_LEVEL_ORDER.filter((level) => levels.includes(level)),
    ...levels.filter((level) => !HERO_LEVEL_ORDER.includes(level)),
  ]
  const out = []
  for (const label of hourLabels) {
    const row = buckets.get(label)
    for (const level of ordered) {
      out.push({ label, category: level, value: row?.get(level) ?? 0 })
    }
  }
  return out
})

const heroSummary = computed(() => {
  const { buckets } = heroBuckets.value
  let total = 0
  for (const row of buckets.values()) for (const n of row.values()) total += n
  if (total === 0) return ''
  const perHour = [...buckets.values()].map((row) => [...row.values()].reduce((a, b) => a + b, 0))
  return `共 ${total} 起 · 峰值 ${Math.max(...perHour)} 起/小时`
})
const weather = ref(null);
const weatherLoading = ref(true);
const weatherError = ref("");
const mapContainer = ref(null);
const mapController = ref(null);
const mapMode = ref("vector");
/** v2.0：当前卫星影像底图元数据（源名称 / 坐标系 / 是否已切备源），由 getBaseMapMeta() 填充 */
const sentinelMeta = ref(null);
/** v1.7.2：图层下拉弹窗的开关状态 */
const layerPanelOpen = ref(false);
/** v1.7.2：业务图层显隐状态（与 mapController.setLayerVisible 双向同步） */
const businessLayers = reactive({
  hazard: true,
  device: true,
  warning: true,
  personnel: true,
  trail: true,
});

/** 业务图层中文标签，用于"图层"弹窗渲染 checkbox。 */
const LAYER_LABELS = {
  hazard: "灾害点",
  device: "监测设备",
  warning: "预警事件",
  personnel: "值守人员",
  trail: "人员轨迹",
};
const locating = ref(false);
const userLocation = ref(null);
const hoveredPersonnel = ref(null);
const activePersonnel = ref(null);
const personnelTooltipVisible = ref(false);
const personnelRouteVisible = ref(false);
const refreshingViewport = ref(false);
const viewportCache = ref({ bbox: "", zoom: null });
const viewportState = ref({ hazards: [], devices: [], warnings: [] });

const weatherLocation = ref(null);

// 搜索面板状态机、AbortController 已下沉到 composables/useOverviewSearch.js
const {
  searchTerm,
  searchPanelOpen,
  searchPanelState,
  searchResults,
  searchError,
  searchMarker,
  onSearchInput,
  onSearchSubmit,
  selectSearchResult,
  closeSearchPanel,
  clearSearch,
  dispose: disposeSearch,
} = useOverviewSearch({
  mapController,
  hazards,
  emit,
  onSelect: (point) => { weatherLocation.value = { ...point, source: "search" }; },
});

const weatherTarget = computed(() => {
  const point = weatherLocation.value ?? userLocation.value ?? selectedPoint.value;
  if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) return null;
  return {
    lat: point.lat,
    lon: point.lon,
    accuracy: point.accuracy,
    location: point.name || "当前位置",
  };
});

watch(searchMarker, (point) => {
  if (!point && weatherLocation.value?.source === "search") {
    weatherLocation.value = null;
  }
});

const filteredPoints = computed(() =>
  hazards.value.filter(
    (point) => riskFilter.value === "全部" || point.level === riskFilter.value,
  ),
);
// 与「当前预警事件 N 起」卡片、地图预警图层保持同一口径：只展示活跃预警。
// 之前用全量 warnings，活跃数不足 3 时会把已解除/已关闭的历史预警补进列表。
const visibleWarnings = computed(() =>
  activeWarnings.value.slice(0, showAllWarnings.value ? activeWarnings.value.length : 3),
);
const weatherAlertLevel = computed(() => getWeatherAlertLevel(weather.value));

/** 取灾害点的 AI 综合分（无则 null）。 */
function aiOf(hazardCode) {
  if (!hazardCode) return null;
  return aiScoreMap.value.get(hazardCode) ?? null;
}

/** AI 综合分中文等级。 */
function aiLevelLabel(level) {
  return (
    { CRITICAL: "极高", HIGH: "高", MEDIUM: "中", LOW: "低" }[level] || "—"
  );
}

/** 按 AI 综合分重排灾害点（分高在前），并挂上 aiScore/aiLevel 字段。 */
function applyAiToHazards() {
  hazards.value = hazards.value
    .map((p) => {
      const ai = aiOf(p.hazardCode);
      return {
        ...p,
        aiScore: ai?.riskScore ?? null,
        aiLevel: ai?.riskLevel ?? null,
      };
    })
    .sort((a, b) => (b.aiScore ?? -1) - (a.aiScore ?? -1));
}

// 国家气象 overlay 状态：kind -> { enabled, loading, status, timestamp, error }
const weatherOverlayKinds = ["satellite", "radar", "precip24h", "snow24h", "drought"];
const weatherOverlayLabels = {
  satellite: "卫星云图",
  radar: "雷达回波",
  precip24h: "24h 降水",
  snow24h: "24h 降雪",
  drought: "干旱监测",
};
const weatherOverlayLoaders = {
  // T-N ORB 修复：后端模式下走 /api/weather/products/latest（服务端探测，浏览器零图片请求）。
  // 旧实现直连 NMC：image.nmc.cn 返回 404 HTML 时，每个 overlay 切换会产生最多 96 次
  // net::ERR_BLOCKED_BY_ORB。仅当后端不可用时 getProductLatest 才回退到前端直连（已限流）。
  satellite: () => getProductLatest("satellite"),
  radar: () => getProductLatest("radar"),
  precip24h: () => getProductLatest("precip24h"),
  snow24h: () => getProductLatest("snow24h"),
  drought: () => getProductLatest("drought"),
};
const weatherOverlays = reactive(
  weatherOverlayKinds.reduce((acc, kind) => {
    acc[kind] = {
      enabled: false,
      loading: false,
      ok: false,
      timestamp: "",
      error: "",
      url: "",
    };
    return acc;
  }, {}),
);
const peopleModalOpen = ref(false);
const weatherRefreshingAll = ref(false);
const weatherOpacities = reactive({
  satellite: 0.65,
  radar: 0.65,
  precip24h: 0.65,
  snow24h: 0.65,
  drought: 0.65,
});
const onlinePersonnel = computed(() =>
  personnel.value.filter((person) => person.state === "在线"),
);
const offlinePersonnel = computed(() =>
  personnel.value.filter((person) => person.state !== "在线"),
);
const sortedPersonnel = computed(() => [
  ...onlinePersonnel.value,
  ...offlinePersonnel.value,
]);
const dutyAvatarList = computed(() => sortedPersonnel.value.slice(0, 3));
const dutyMoreCount = computed(() =>
  Math.max(0, personnel.value.length - dutyAvatarList.value.length),
);
const dutyTeamStats = computed(() => {
  const groups = {};
  for (const person of personnel.value) {
    const team = person.team || "综合巡查组";
    groups[team] = (groups[team] ?? 0) + 1;
  }
  return Object.entries(groups).map(([name, count]) => ({ name, count }));
});

const roleOverview = computed(() => {
  if (props.userRole === "maintenance") {
    // 全量口径：用 /api/devices/stats，而非 size=200 截断后的 devices 数组
    const total = deviceStats.value.total;
    const online = deviceStats.value.online;
    const offline = deviceStats.value.offline;
    return [
      {
        label: "在线监测设备",
        value: dataLoaded.value ? String(online).padStart(3, "0") : "—",
        suffix: "台",
        change: dataLoaded.value ? `共 ${total} 台设备` : "加载中",
        color: "blue",
      },
      {
        label: "离线设备",
        value: dataLoaded.value ? String(offline).padStart(2, "0") : "—",
        suffix: "台",
        change: dataLoaded.value ? (offline > 0 ? "需巡检" : "全部在线") : "加载中",
        color: "orange",
      },
      {
        label: "设备工单",
        value: "—",
        suffix: "单",
        change: "接口暂未接入",
        color: "teal",
      },
      {
        label: "今日维护完成率",
        value: "—",
        suffix: "%",
        change: "接口暂未接入",
        color: "purple",
      },
    ];
  }
  if (props.userRole === "attendant") {
    // 全量口径：灾害点取后端 overview 卡片 / 预警取 warningStats.pending，而非截断数组
    const hazardValue = overviewStats.value.find((c) => c.label === "监测灾害点")?.value;
    const hazardTotal = hazardValue != null ? Number(String(hazardValue).replace(/[^\d]/g, "") || 0) : hazards.value.length;
    const warningCount = warningStats.value?.pending != null
      ? Number(warningStats.value.pending)
      : activeWarnings.value.length;
    return [
      {
        label: "监测灾害点",
        value: dataLoaded.value ? String(hazardTotal).padStart(3, "0") : "—",
        suffix: "处",
        change: dataLoaded.value ? `共 ${hazardTotal} 处` : "加载中",
        color: "teal",
      },
      {
        label: "当前预警事件",
        value: dataLoaded.value ? String(warningCount).padStart(2, "0") : "—",
        suffix: "起",
        change: dataLoaded.value ? `共 ${warningCount} 起` : "加载中",
        color: "orange",
      },
      {
        label: "待处理任务",
        value: "—",
        suffix: "项",
        change: "接口暂未接入",
        color: "blue",
      },
      {
        label: "今日巡检完成率",
        value: "—",
        suffix: "%",
        change: "接口暂未接入",
        color: "purple",
      },
    ];
  }
  return overviewStats.value;
});

const taskProgress = computed(() => {
  const list = tasks.value;
  const total = list.length;
  const done = list.filter(
    (task) => task.status === "已完成" || Number(task.progress) >= 100,
  ).length;
  const pending = Math.max(0, total - done);
  const percent = total > 0 ? Math.round((done / total) * 100) : null;
  return {
    done,
    total,
    pending,
    percent,
    label: "巡检任务已完成",
  };
});

/** 底部任务面板的三个分类统计：按任务类型取前 3 类，全部来自真实任务列表 */
const taskTypeStats = computed(() => {
  const groups = new Map();
  for (const task of tasks.value) {
    const type = task.type || "其他任务";
    groups.set(type, (groups.get(type) ?? 0) + 1);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([label, count]) => ({ label, count }));
});

let weatherRequest;
let weatherTimer;

async function loadWeather(target = weatherTarget.value) {
  weatherRequest?.abort();
  weatherError.value = "";
  weatherLoading.value = Boolean(target);
  if (!target) return false;

  const controller = new AbortController();
  weatherRequest = controller;
  try {
    const result = await getRealtimeWeather({
      ...target,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
    });
    if (controller.signal.aborted) return false;
    weather.value = result;
    return true;
  } catch {
    if (!controller.signal.aborted) weatherError.value = "该位置的天气暂时无法获取";
    return false;
  } finally {
    if (!controller.signal.aborted) weatherLoading.value = false;
  }
}

watch(
  () => [weatherTarget.value?.lat, weatherTarget.value?.lon],
  ([lat, lon], [oldLat, oldLon] = []) => {
    if (lat === oldLat && lon === oldLon && !weatherLoading.value) return;
    weather.value = null;
    loadWeather();
  },
  { immediate: true },
);

function syncMapLayers() {
  if (!mapController.value?.map) return;
  mapController.value.setHazards(filteredPoints.value);
  mapController.value.setDevices(devices.value);
  mapController.value.setWarnings(activeWarnings.value);
  mapController.value.setPersonnel(personnel.value);
}

async function createOrResizeMap() {
  if (!mapContainer.value) return;
  if (!mapController.value) {
    mapController.value = createOpenLayersController(mapContainer.value, {
      center: [107.21, 30.61],
      zoom: 10,
      baseMap: "vector",
    });
    // 卫星影像瓦片加载失败不再静默白屏：由 mapService 自动切备源，同时如实提示用户
    mapController.value.onTileError?.((message) => emit("notify", message));
    syncSentinelMeta();
  }
  bindMapEvents();
  if (hasPositiveSize(mapContainer.value)) {
    mapController.value.map.updateSize();
    syncMapLayers();
  }
}

/**
 * 监听 map 容器尺寸变化（侧栏折叠 / 浏览器缩放 / 父级 flex 重排都会触发）。
 * 用 ResizeObserver 比监听 window.resize 更精准：仅当真实 DOM 尺寸变化时才 updateSize。
 * 关键修复：第一次 observer 回调时容器可能仍是 0×0（父级 layout 还没完成），
 * 此时调用 updateSize 会让 OL 触发 "No map visible because the map container's
 * width or height are 0" 警告；这里用 hasPositiveSize() 过滤，宽度或高度为 0
 * 时直接跳过，等真正有像素尺寸后再校准。
 */
let _mapResizeObserver = null;
function ensureMapResizeObserver() {
  if (_mapResizeObserver || !mapContainer.value || !window.ResizeObserver) return;
  _mapResizeObserver = new ResizeObserver(() => {
    if (!mapContainer.value || !mapController.value?.map) return;
    if (!hasPositiveSize(mapContainer.value)) return;
    mapController.value.map.updateSize();
    syncMapLayers();
  });
  _mapResizeObserver.observe(mapContainer.value);
}

/**
 * 容器是否已经具有正像素尺寸（父级 layout 完成后）。
 * 用 clientWidth/clientHeight（不含 border）比 offsetWidth 更贴合 OL 的判定逻辑。
 */
function hasPositiveSize(el) {
  return el && el.clientWidth > 0 && el.clientHeight > 0;
}

/**
 * 强制重新校准地图尺寸。
 * 用一个轻量 poll（最多 8 帧 ≈ 130ms）等待父级 layout 真正完成后再 updateSize，
 * 避免 OpenLayers 在容器还是 0×0 时被反复调用 updateSize 而刷出 console warning。
 */
async function forceMapResize() {
  if (!mapController.value?.map) return;
  let attempt = 0;
  while (attempt < 8) {
    await nextTick();
    if (!mapContainer.value) return;
    if (hasPositiveSize(mapContainer.value)) {
      // 强制 reflow 后再 updateSize（OL 内部用 getBoundingClientRect）
      void mapContainer.value.offsetWidth;
      void mapContainer.value.offsetHeight;
      mapController.value.map.updateSize();
      syncMapLayers();
      return;
    }
    attempt += 1;
    await new Promise((r) => requestAnimationFrame(r));
  }
  // 容器仍然 0×0 时不再 updateSize，让后续 ResizeObserver 在有尺寸时自动校准。
  // 这样不会再产生 "No map visible" 的 console warning。
}

function bindMapEvents() {
  if (!mapController.value?.map) return;
  const map = mapController.value.map;
  map.on("moveend", requestViewportData);
  map.on("pointermove", handlePointerMove);
  map.on("click", handleMapClick);
}

function unbindMapEvents() {
  if (!mapController.value?.map) return;
  const map = mapController.value.map;
  map.un("moveend", requestViewportData);
  map.un("pointermove", handlePointerMove);
  map.un("click", handleMapClick);
}

function buildViewportParams() {
  if (!mapController.value?.map) return null;
  const map = mapController.value.map;
  const size = map.getSize();
  if (!size) return null;
  const extent = map.getView().calculateExtent(size);
  const bbox = `${extent[0].toFixed(6)},${extent[1].toFixed(6)},${extent[2].toFixed(6)},${extent[3].toFixed(6)}`;
  return { bbox, zoom: Math.round(map.getView().getZoom() ?? 10) };
}

async function requestViewportData() {
  const params = buildViewportParams();
  if (!params) return;
  const nextKey = `${params.bbox}:${params.zoom}:${riskFilter.value}`;
  if (viewportCache.value.bbox === nextKey) return;
  viewportCache.value = { bbox: nextKey, zoom: params.zoom };
  refreshingViewport.value = true;
  try {
    const [hazardData, deviceData, warningData] = await Promise.all([
      dashboardApi.getHazardsByViewport({
        bbox: params.bbox,
        zoom: params.zoom,
        level: riskFilter.value === "全部" ? "" : riskFilter.value,
      }),
      dashboardApi.getDevicesByViewport({
        bbox: params.bbox,
        zoom: params.zoom,
      }),
      dashboardApi.getWarningsByViewport({
        bbox: params.bbox,
        zoom: params.zoom,
        status: "",
      }),
    ]);
    viewportState.value = {
      hazards: hazardData,
      devices: deviceData,
      warnings: warningData,
    };
    hazards.value = hazardData.length ? hazardData : hazards.value;
    devices.value = deviceData.length ? deviceData : devices.value;
    warnings.value = warningData.length ? warningData : warnings.value;
    applyAiToHazards();
    if (
      !selectedPoint.value ||
      !hazards.value.some(
        (item) => String(item.id) === String(selectedPoint.value.id),
      )
    ) {
      selectedPoint.value = hazards.value[0] ?? null;
    }
    syncMapLayers();
  } finally {
    refreshingViewport.value = false;
  }
}

function locatePersonnel(person) {
  activePersonnel.value = person;
  personnelTooltipVisible.value = true;
  personnelRouteVisible.value = false;
  if (!person || !mapController.value?.map) return;
  mapController.value.setCenter(person.lon, person.lat, 14);
}

function openPersonnelRoute(person) {
  activePersonnel.value = person;
  personnelRouteVisible.value = true;
  personnelTooltipVisible.value = false;
  if (!person || !mapController.value?.map) return;
  mapController.value.setCenter(person.lon, person.lat, 14);
}

let lastHoverPixel = null;

function handlePointerMove(event) {
  if (!mapController.value?.map) return;
  const { pixel } = event;
  // 相同像素不重复做命中检测，减少 OL 画布 readback（getImageData）开销
  if (
    lastHoverPixel &&
    lastHoverPixel[0] === pixel[0] &&
    lastHoverPixel[1] === pixel[1]
  ) {
    return;
  }
  lastHoverPixel = pixel;
  const feature = mapController.value.map.forEachFeatureAtPixel(
    event.pixel,
    (item) => item,
  );
  const person =
    feature?.get?.("name") && feature?.get?.("role")
      ? {
          id: feature.get("id"),
          name: feature.get("name"),
          role: feature.get("role"),
          team: feature.get("team"),
          state: feature.get("state"),
          lon: feature.get("lon"),
          lat: feature.get("lat"),
          speed: feature.get("speed"),
          updatedAt: feature.get("updatedAt"),
          route: feature.get("route") ?? [],
        }
      : null;
  if (person) {
    hoveredPersonnel.value = person;
    personnelTooltipVisible.value = true;
  } else if (!personnelRouteVisible.value) {
    hoveredPersonnel.value = null;
    personnelTooltipVisible.value = false;
  }
}

function handleMapClick(event) {
  if (!mapController.value?.map) return;
  const hit = mapController.value.map.forEachFeatureAtPixel(
    event.pixel,
    (item) => item,
  );
  if (!hit) return;
  // 聚簇命中：取出被聚合的第一个真实点位，作为点击目标
  const clustered = hit.get?.("features");
  const feature = Array.isArray(clustered) && clustered.length ? clustered[0] : hit;
  if (!feature) return;
  // 值守人员：打开轨迹抽屉
  if (feature.get("role")) {
    openPersonnelRoute({
      id: feature.get("id"),
      name: feature.get("name"),
      role: feature.get("role"),
      team: feature.get("team"),
      state: feature.get("state"),
      lon: feature.get("lon"),
      lat: feature.get("lat"),
      speed: feature.get("speed"),
      updatedAt: feature.get("updatedAt"),
      route: feature.get("route") ?? [],
    });
    return;
  }
  // 预警点位：点击跳转预警详情（唯一带 title 的点位）
  if (feature.get("title") && feature.get("status")) {
    const warning = {
      id: feature.get("id"),
      title: feature.get("title"),
      level: feature.get("level"),
      status: feature.get("status"),
    };
    emit("notify", `${warning.level} · ${warning.title}`);
    router.push(`/dashboard/warnings/${warning.id}`);
    return;
  }
  // 灾害点：选中并弹出详情浮层，同时放大定位到该详细点（唯一带 distance/owner 的点位）
  if (feature.get("distance") && feature.get("name")) {
    const point = {
      id: feature.get("id"),
      name: feature.get("name"),
      type: feature.get("type"),
      level: feature.get("level"),
      status: feature.get("status"),
      distance: feature.get("distance"),
      owner: feature.get("owner"),
      lon: feature.get("lon"),
      lat: feature.get("lat"),
    };
    selectPoint(point);
    mapController.value.zoomToPoint?.(point.lon, point.lat, 16);
    return;
  }
  // 设备：定位并通知，跳转设备详情
  if (feature.get("battery") && feature.get("name")) {
    const device = {
      id: feature.get("id"),
      name: feature.get("name"),
      type: feature.get("type"),
      state: feature.get("state"),
      point: feature.get("point"),
      battery: feature.get("battery"),
    };
    emit("notify", `设备 ${device.name}（${device.state}）`);
    router.push(`/dashboard/devices/${device.id}`);
  }
}

async function loadData() {
  const skeletonStart = performance.now();
  loading.value = true;
  loadError.value = "";
  let loaded = false;
  try {
    // 分页显式传 size：后端默认 size=10，不传的话首屏地图/预警只能看到前 10 条
    const [overview, hazardData, deviceData, warningData, taskData, deviceStatsData, warningStatsData] = await Promise.all([
      dashboardApi.getOverview(),
      dashboardApi.getHazards({ page: 1, size: 200 }),
      dashboardApi.getDevices({ page: 1, size: 200 }),
      dashboardApi.getWarnings({ page: 1, size: 200 }),
      // 任务接口在部分角色下可能 403（权限修复前）→ 单独降级，不影响整页
      dashboardApi.getTasks({ page: 1, size: 200 }).catch(() => null),
      dashboardApi.getDeviceStats().catch(() => null),
      dashboardApi.getWarningStats().catch(() => null),
    ]);
    overviewStats.value = overview?.overviewStats ?? overview ?? [];
    healthStats.value = overview?.healthStats ?? [];
    warnings.value = warningData.list ?? warningData.records ?? [];
    hazards.value = hazardData.list ?? hazardData.records ?? [];
    devices.value = deviceData.list ?? deviceData.records ?? [];
    tasks.value = taskData?.list ?? taskData?.records ?? [];
    if (deviceStatsData) deviceStats.value = deviceStatsData;
    if (warningStatsData) warningStats.value = warningStatsData;
    selectedPoint.value = hazards.value[0] ?? null;
    dataLoaded.value = true;
    loaded = true;
  } catch (err) {
    console.warn("[OverviewPage] 态势数据加载失败:", err);
    loadError.value = err instanceof Error ? err.message : "态势数据加载失败";
  } finally {
    // 骨架最短展示时间：快请求不闪、慢请求稳定展示（原两处分支合并为 finally，行为等价）
    await waitForSkeleton(skeletonStart);
    loading.value = false;
  }
  if (!loaded) return;
  // 地图初始化/校准、首屏视口数据、AI 评分都只影响"增强展示"，不是页面可交互的硬依赖：
  // 不 await，交给下一帧异步完成，慢请求后到再补（地图内部已有自己的 loading/占位）。
  initMapAfterData();
}

/**
 * 主数据上屏后的"增强"链路：建图 → 尺寸校准 → 首屏视口数据 / AI 评分 / 自动定位。
 * 独立于首屏可交互，所以 loadData 不等待它；任何一步慢都不会拖慢页面点击。
 */
async function initMapAfterData() {
  await nextTick();
  createOrResizeMap();
  // 父级 layout 可能在 nextTick 之后还有一帧延迟（flex/grid 重排），再补一次 force resize
  // 并挂上 ResizeObserver 跟踪后续容器尺寸变化（侧栏折叠 / 浏览器缩放）
  ensureMapResizeObserver();
  await forceMapResize();
  // 再等一帧：父级动画 / sidebar 折叠完成后再校准一次，彻底消除 "width or height are 0" 警告
  requestAnimationFrame(() => forceMapResize());
  // AI 评分与首屏视口数据互不依赖：并发发出、慢请求后到再补
  loadAiScores();
  requestViewportData();
  // 地图建好后才能定位，放到这里避免与建图抢时序
  tryAutoLocateOnMount();
}

/**
 * 拉 AI 综合分析落库结果（后端每 5 分钟全量刷新一次）。
 * 概览页的灾害点排序 + 风险徽标都由它驱动 —— AI 模块是整个项目的后台。
 */
async function loadAiScores() {
  try {
    const list = await dashboardApi.getAiComprehensiveAll();
    const map = new Map();
    (Array.isArray(list) ? list : []).forEach((s) => {
      if (s?.hazardCode) map.set(s.hazardCode, s);
    });
    aiScoreMap.value = map;
    applyAiToHazards();
  } catch {
    // AI 模块不可用时静默降级：仍按原有 level 字段展示
  }
}

async function refreshWeather() {
  if (await loadWeather()) emit("notify", "实时天气已刷新");
}

/**
 * 切换气象 overlay（卫星云图/雷达/降水/降雪/干旱）：
 *   - 首次开启时拉最新一帧并落到地图；
 *   - 关闭时清除图片源；
 *   - 已开启状态下再次点击会重新拉最新一帧。
 */
async function toggleWeatherOverlay(kind) {
  const ctrl = mapController.value
  if (!ctrl) return
  const state = weatherOverlays[kind]
  if (!state) return
  // 如果开启中且已 ok，再次点击 = 强制刷新
  if (state.enabled && state.ok) {
    await refreshWeatherOverlay(kind)
    return
  }
  if (state.enabled && !state.ok) {
    state.enabled = false
    state.loading = false
    return
  }
  // 首次开启 → 拉数据
  state.loading = true
  state.error = ""
  try {
    await refreshWeatherOverlay(kind)
    state.enabled = true
    emit("notify", `${weatherOverlayLabels[kind]} 已叠加到地图`)
  } catch (err) {
    state.error = err?.message || "拉取失败"
    emit("notify", `${weatherOverlayLabels[kind]} 加载失败：${state.error}`)
  } finally {
    state.loading = false
  }
}

async function refreshWeatherOverlay(kind) {
  const ctrl = mapController.value
  if (!ctrl) return
  const state = weatherOverlays[kind]
  const loader = weatherOverlayLoaders[kind]
  if (!state || !loader) return
  state.loading = true
  state.error = ""
  try {
    const payload = await loader()
    if (!payload || !payload.url) {
      throw new Error("未获取到最新图源")
    }
    state.ok = true
    state.url = payload.url
    state.timestamp = payload.timestamp || payload.time || ""
    state.error = ""
    await ctrl.refreshWeatherOverlay(kind, () => payload)
    ctrl.setWeatherOverlay(kind, true)
    state.enabled = true
  } catch (err) {
    state.ok = false
    state.error = err?.message || "拉取失败"
    throw err
  } finally {
    state.loading = false
  }
}

/** 一次性拉全部 overlay（预热缓存），不强制开启。 */
async function preloadWeatherOverlays() {
  await getAllWeatherProductsLatest().catch(() => null)
}

async function onWeatherRefreshAll() {
  if (weatherRefreshingAll.value) return
  weatherRefreshingAll.value = true
  try {
    const kinds = Object.keys(weatherOverlays)
    await Promise.allSettled(
      kinds.map(async (kind) => {
        try {
          await refreshWeatherOverlay(kind)
        } catch (_) {
          // 单个失败不影响整体
        }
      }),
    )
    emit('notify', '已刷新全部气象 overlay')
  } finally {
    weatherRefreshingAll.value = false
  }
}

function onWeatherOpacity(kind, opacity) {
  weatherOpacities[kind] = opacity
  mapController.value?.setWeatherOverlayOpacity?.(kind, opacity)
}

function selectPoint(point) {
  selectedPoint.value = point;
  weatherLocation.value = point;
}

async function refreshMapData() {
  await loadData();
  emit("notify", "地图与点位数据已刷新");
  // 原工具栏「刷新卫星影像」按钮已并入「刷新」：一并重载卫星瓦片，不丢能力。
  startSentinelCompose();
}

function toggleMapMode() {
  if (!mapController.value) return;
  mapMode.value = mapMode.value === "vector" ? "satellite" : "vector";
  mapController.value.setMode(mapMode.value);
  emit(
    "notify",
    mapMode.value === "vector"
      ? "卫星影像：已开启地名注记"
      : "卫星影像：纯影像模式（无注记）",
  );
  nextTick(() => syncMapLayers());
}

/**
 * v2.0：卫星影像改为常驻的合规瓦片金字塔，不再有任何 AI 合成任务。
 *
 * 旧链路（Sentinel-1 SAR + Sentinel-2 真彩异步合成）已被移除，原因：
 *   - 切卫星模式先隐藏所有底图 + 1x1 透明占位 → 必然白屏
 *   - 合成结果常返回 file:// / mock:// / localhost:8001 等浏览器不可达地址
 *   - 依赖境外 Copernicus / AWS / NASA STAC，未配凭证时退化为 512x512 随机噪声
 *   - 任务状态存在进程内 dict，多 worker 轮询随机 404
 * 现在这个函数只做「切到纯卫星影像 + 重新拉取瓦片」，失败由 onTileError 如实反馈。
 */
function startSentinelCompose() {
  const controller = mapController.value;
  if (!controller) {
    emit("notify", "地图尚未初始化，请稍后重试");
    return;
  }
  mapMode.value = "satellite";
  controller.setMode("satellite");
  controller.baseLayers?.satellite?.getSource?.()?.refresh?.();
  const meta = controller.getBaseMapMeta?.();
  emit("notify", `卫星影像已加载：${meta?.source?.name || "高德卫星影像"}`);
  nextTick(() => syncMapLayers());
}

/** 从 mapController 拉取当前卫星影像底图元数据（历史变量名 sentinelMeta，保留兼容模板）。 */
function syncSentinelMeta() {
  if (!mapController.value?.getBaseMapMeta) return;
  sentinelMeta.value = mapController.value.getBaseMapMeta();
}

/**
 * v1.7.2：图层下拉弹窗的开关；同时把当前业务图层的可见性从 mapController 同步到本地状态，
 * 保证再次打开弹窗时 checkbox 反映真实情况。
 */
function toggleLayerPanel() {
  if (!mapController.value) return;
  if (!layerPanelOpen.value) {
    // 打开时同步真实可见性
    Object.keys(businessLayers).forEach((kind) => {
      businessLayers[kind] = mapController.value.getLayerVisible(kind);
    });
  }
  layerPanelOpen.value = !layerPanelOpen.value;
}

function toggleBusinessLayer(kind) {
  if (!mapController.value) return;
  const next = !businessLayers[kind];
  businessLayers[kind] = next;
  mapController.value.setLayerVisible(kind, next);
  emit("notify", `${LAYER_LABELS[kind] || kind} 图层已${next ? "显示" : "隐藏"}`);
}

/**
 * GPS 定位：委托给 mapController.locateUser()，统一处理 loading、toast、结果缓存。
 * - 浏览器必须处于 HTTPS 或 localhost（地理位置 API 的安全策略）
 * - 用户首次定位会被浏览器弹出权限请求，需要他们授权后才能继续
 * - options.silent = true 时不弹 toast（用于页面打开时静默自动定位）
 */
async function locateMe(options = {}) {
  if (!mapController.value) return null;
  if (locating.value) return null;
  locating.value = true;
  try {
    const result = await mapController.value.locateUser({ zoom: 16 });
    const location = {
      lon: result.lon,
      lat: result.lat,
      accuracy: Math.round(result.accuracy),
      timestamp: result.timestamp,
      grade: result.grade,
      zoom: result.zoom,
    };
    userLocation.value = location;
    if (!options.silent) weatherLocation.value = null;
    persistUserLocation(location);
    if (!options.silent) {
      // 用精度档位调整文案：>2km 提醒用户当前不是真实 GPS 而是网络定位
      const acc = location.accuracy;
      const gradeLabel = result.grade?.label || "定位";
      const tip =
        result.grade?.grade >= 2
          ? "（当前为网络/WiFi 定位，建议在开阔地带使用 GPS）"
          : "";
      emit(
        "notify",
        `${gradeLabel}定位（±${acc} 米）：${result.lon.toFixed(4)}, ${result.lat.toFixed(4)}${tip}`,
      );
    }
    return location;
  } catch (error) {
    if (!options.silent) {
      emit("notify", error?.message || "定位失败，请稍后重试");
    }
    return null;
  } finally {
    locating.value = false;
  }
}

/**
 * 用本地缓存的经纬度直接在地图上画定位点（不调用 navigator.geolocation）。
 * 用途：进入页面时从 localStorage 还原上次的定位结果，免去重复弹浏览器权限框。
 * 不会动 toast，全部静默。
 */
function applyUserLocation(cached) {
  if (!mapController.value || !cached) return null;
  const result = mapController.value.paintUserLocation({
    lon: cached.lon,
    lat: cached.lat,
    accuracy: cached.accuracy ?? 0,
    zoom: 16,
    animate: false,
  });
  if (!result) return null;
  const location = {
    lon: result.lon,
    lat: result.lat,
    accuracy: Math.round(result.accuracy ?? cached.accuracy ?? 0),
    timestamp: result.timestamp,
    grade: result.grade ?? gradeAccuracy(cached.accuracy ?? 0),
    zoom: result.zoom,
  };
  userLocation.value = location;
  return location;
}

/** 清除地图上的定位标记 + localStorage 缓存。 */
function clearMyLocation() {
  if (!mapController.value) return;
  mapController.value.clearUserLocation();
  userLocation.value = null;
  persistUserLocation(null);
  emit("notify", "已清除我的位置标记");
}

/**
 * 搜索面板的状态机、AbortController 已下沉到 composables/useOverviewSearch.js。
 * 这里保留 open3DView 等其他动作。
 */
function open3DView() {
  if (!selectedPoint.value) return;
  router.push(`/dashboard/hazards/${selectedPoint.value.id}`);
}

function bindRealtime() {
  startRealtimeSync({
    wsUrl: import.meta.env.VITE_WS_URL,
    pollingInterval: Number(
      import.meta.env.VITE_REALTIME_POLL_INTERVAL ?? 15000,
    ),
    warningInterval: Number(
      import.meta.env.VITE_WARNING_POLL_INTERVAL ?? 10000,
    ),
    personnelInterval: Number(
      import.meta.env.VITE_PERSONNEL_POLL_INTERVAL ?? 30000,
    ),
    snapshot: {
      warnings: warnings.value,
      devices: devices.value,
      personnel: personnel.value,
    },
  });
  const dispose = onRealtimeUpdate((payload) => {
    if (
      payload.type === "snapshot" ||
      payload.type === "poll" ||
      payload.type === "warning-poll"
    ) {
      // 用 Array.isArray 而非 ?.length：后端返回空数组是合法状态（已全部关闭/无设备），
      // 此时也要清空前端，不能用 truthy 守卫保留陈旧项。
      if (Array.isArray(payload.warnings)) warnings.value = payload.warnings;
      if (Array.isArray(payload.devices)) devices.value = payload.devices;
      if (Array.isArray(payload.personnel)) personnel.value = payload.personnel;
      if (Array.isArray(payload.hazards)) hazards.value = payload.hazards;
      applyAiToHazards();
      syncMapLayers();
      return;
    }
    // personnel 轮询 / 动画事件：之前未处理，导致人员点位不会按 30s/10s 节奏刷新
    if (payload.type === "personnel-poll" || payload.type === "personnel-motion") {
      if (Array.isArray(payload.personnel)) personnel.value = payload.personnel;
      syncMapLayers();
      return;
    }
    // AI 实时监测的灾害增量（WebSocket hazard 事件）
    if (payload.type === "hazard" && payload.data) {
      const incoming = payload.data;
      hazards.value = [
        incoming,
        ...hazards.value.filter(
          (item) => String(item.id) !== String(incoming.id),
        ),
      ];
      applyAiToHazards();
      syncMapLayers();
      return;
    }
    if (payload.type === "warning" && payload.data) {
      const incoming = payload.data;
      warnings.value = [
        incoming,
        ...warnings.value.filter(
          (item) => String(item.id) !== String(incoming.id),
        ),
      ];
      syncMapLayers();
      return;
    }
    if (payload.type === "device" && payload.data) {
      devices.value = [
        payload.data,
        ...devices.value.filter(
          (item) => String(item.id) !== String(payload.data.id),
        ),
      ];
      syncMapLayers();
      return;
    }
    if (payload.type === "personnel" && payload.data) {
      personnel.value = [
        payload.data,
        ...personnel.value.filter(
          (item) => String(item.id) !== String(payload.data.id),
        ),
      ];
      syncMapLayers();
    }
  });
  return () => {
    dispose();
    stopRealtimeSync();
  };
}

let disposeRealtime = null;

onMounted(async () => {
  weatherTimer = window.setInterval(() => {
    if (!document.hidden && !weatherLoading.value) loadWeather();
  }, 5 * 60 * 1000);
  // 只等首屏主数据：地图/视口/AI 评分/自动定位全部由 loadData 内的增强链路异步补齐
  await loadData();
  disposeRealtime = bindRealtime();
  // 气象 overlay 预热只为"首次切换不等待"，不参与首屏渲染，不 await
  preloadWeatherOverlays();
});

/**
 * 进入页面时尝试还原或触发定位：
 * - localStorage 命中 → 直接 paintUserLocation 到地图，零延迟；
 * - 未命中 → silent locateMe 调一次（带超时兜底，整体不阻塞首屏渲染）；
 * 任何失败都不弹 toast，让用户后续手动点按钮即可。
 *
 * 注意：用户要求"每次打开界面直接GPS定位，不进行手动定位" —— 这里做到：
 *   1) 缓存 < 5 分钟 → 直接复用，不弹任何提示
 *   2) 缓存存在但 > 5 分钟 → 复用 + 静默触发一次新定位（覆盖）
 *   3) 无缓存 → 立即触发定位
 *   4) 浏览器拒绝 → 留个温和提示"需要授权才能定位"，由用户点击"我的位置"再试一次
 */
async function tryAutoLocateOnMount() {
  await nextTick();
  if (!mapController.value) return;
  const cached = restoreUserLocation();
  const CACHE_FRESH_MS = 5 * 60 * 1000;
  const isFresh = cached && cached.timestamp && Date.now() - cached.timestamp < CACHE_FRESH_MS;
  if (cached) {
    const applied = applyUserLocation(cached);
    if (applied && isFresh) return;
  }
  // 缓存过期 / 不存在 → 静默触发一次新定位
  await locateMe({ silent: true });
}

onBeforeUnmount(() => {
  window.clearInterval(weatherTimer);
  weatherRequest?.abort();
  if (disposeRealtime) disposeRealtime();
  unbindMapEvents();
  disposeSearch();
  if (_mapResizeObserver) {
    _mapResizeObserver.disconnect();
    _mapResizeObserver = null;
  }
  if (mapController.value) {
    mapController.value.destroy();
    mapController.value = null;
  }
});

watch([riskFilter, personnel], () => {
  syncMapLayers();
});

// 选中的风险点变化时，同步地图上的高亮标记（点击放大后一眼可辨）
watch(selectedPoint, (point) => {
  mapController.value?.setSelectedHazard?.(point?.id ?? null);
});

// PRD 1.4 多时相对比 Tab
// 图元色一律走图表令牌（--chart-*）：浅/深主题与图元语义由令牌层统一裁决，
// 页面不再持有 hex 色值。形状（线宽 / 虚线 / 圆帽）仍按规范 §2.4 写在样式里。
const COMPARE_COLOR_BASE = "var(--chart-1)";
const COMPARE_COLOR_COMPARE = "var(--chart-2)";
const COMPARE_COLOR_RISE = "var(--chart-5)";
const COMPARE_COLOR_FALL = "var(--chart-1)";
const COMPARE_COLOR_NEUTRAL = "var(--chart-4)";
const COMPARE_COLOR_MUTE = "var(--chart-6)";
// 通用序列色板（灾种饼图 conic-gradient 与图例共用），顺序即取值顺序。
const COMPARE_SLICE_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];
const COMPARE_KPI_DEFS = [
  { key: "incidentTotal", label: "事件总数", unit: "起", higherIsBetter: false, nice: 0 },
  { key: "disposalRate", label: "处置率", unit: "%", higherIsBetter: true, nice: 1 },
  { key: "avgHandleMinutes", label: "平均处置时长", unit: "分钟", higherIsBetter: false, nice: 0 },
  { key: "onlineRate", label: "在线设备率", unit: "%", higherIsBetter: true, nice: 1 },
  { key: "falseAlarmRate", label: "误报率", unit: "%", higherIsBetter: false, nice: 1 },
  { key: "activeUsers", label: "用户活跃", unit: "人", higherIsBetter: true, nice: 0 },
];

const activeCompareTab = ref("overview"); // overview | compare
const compareBasePreset = ref("24h"); // 24h | 7d | 30d | custom
const compareBaseCustomStart = ref("");
const compareBaseCustomEnd = ref("");
const compareTarget = ref("previous"); // previous | lastYear | custom
const compareTargetCustomStart = ref("");
const compareTargetCustomEnd = ref("");
const compareMode = ref("side"); // side | overlay | delta
const compareLoading = ref(false);
const compareError = ref("");
const compareData = ref(null);
const compareExporting = ref(false);
const compareLegendVisible = ref({ base: true, compare: true });

function defaultCompareCustomRange() {
  // 默认给自定义输入一组合理的时间区间，避免首次切换时控件全空。
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const toLocalInput = (d) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  return { start: toLocalInput(start), end: toLocalInput(end) };
}

function buildComparePayload() {
  // 把 UI 选择归一化为 dashboardApi.getTimeRangeComparison 的入参。
  const baseStr =
    compareBasePreset.value === "custom"
      ? `custom:${compareBaseCustomStart.value || ""},${compareBaseCustomEnd.value || ""}`
      : compareBasePreset.value;
  const targetStr =
    compareTarget.value === "previous"
      ? "previous"
      : compareTarget.value === "lastYear"
        ? "lastYear"
        : `custom:${compareTargetCustomStart.value || ""},${compareTargetCustomEnd.value || ""}`;
  return { base: baseStr, compare: targetStr, mode: compareMode.value };
}

async function applyCompare() {
  // 仅追加：原 Tab 与既有 KPI 卡片不受影响；切换 / 点击"应用对比"才会触发请求。
  if (compareLoading.value) return;
  compareLoading.value = true;
  compareError.value = "";
  try {
    const payload = buildComparePayload();
    const result = await dashboardApi.getTimeRangeComparison(payload);
    compareData.value = result?.data ?? result ?? null;
  } catch (err) {
    compareError.value = err?.message || "对比数据加载失败";
    compareData.value = null;
  } finally {
    compareLoading.value = false;
  }
}

const overviewTabs = [
  { value: "overview", label: "总览", icon: BarChart3 },
  { value: "compare", label: "多时相对比", icon: GitCompareArrows },
];

function setCompareTab(tab) {
  activeCompareTab.value = tab;
  if (tab === "compare" && !compareData.value) {
    const seed = defaultCompareCustomRange();
    compareBaseCustomStart.value = compareBaseCustomStart.value || seed.start;
    compareBaseCustomEnd.value = compareBaseCustomEnd.value || seed.end;
    compareTargetCustomStart.value = compareTargetCustomStart.value || seed.start;
    compareTargetCustomEnd.value = compareTargetCustomEnd.value || seed.end;
    applyCompare();
  }
}

function formatCompareNumber(n, nice = 0) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "--";
  const num = Number(n);
  if (nice === 0) return Math.round(num).toLocaleString("zh-CN");
  return num.toFixed(nice);
}

function compareKpiByKey(key) {
  // 把 API 返回的 kpis 数组按 key 索引为对象，便于模板取数。
  const list = compareData.value?.kpis ?? [];
  return list.find((k) => k.key === key) || null;
}

const compareKpiCards = computed(() => {
  // 6 张 KPI 卡：基准 / 对比 / 变化 / 颜色 / sparkline。
  return COMPARE_KPI_DEFS.map((def) => {
    const kpi = compareKpiByKey(def.key);
    const base = Number(kpi?.base ?? 0);
    const cmp = Number(kpi?.compare ?? 0);
    const delta = cmp - base;
    const deltaRate = base === 0 ? 0 : (delta / base) * 100;
    const isUp = delta > 0.0001;
    const isDown = delta < -0.0001;
    const good =
      isUp === false && isDown === false
        ? null
        : (isUp && def.higherIsBetter) || (isDown && !def.higherIsBetter);
    const color = good === null ? COMPARE_COLOR_NEUTRAL : good ? COMPARE_COLOR_FALL : COMPARE_COLOR_RISE;
    return {
      ...def,
      base,
      compare: cmp,
      delta,
      deltaRate,
      direction: isUp ? "up" : isDown ? "down" : "flat",
      color,
      sparkBase: compareData.value?.spark?.base ?? [],
      sparkCompare: compareData.value?.spark?.compare ?? [],
    };
  });
});

function buildSparklinePath(values) {
  // 把 16 个点压成 SVG polyline points，丢给 CSS 背景层渲染。
  if (!Array.isArray(values) || values.length < 2) return "";
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = Math.max(max - min, 1);
  const width = 100;
  const height = 28;
  const step = width / (values.length - 1);
  return values
    .map((v, i) => {
      const x = i * step;
      const y = height - ((v - min) / range) * height;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

const compareSparkPointsBase = computed(() =>
  buildSparklinePath(compareData.value?.spark?.base ?? []),
);
const compareSparkPointsCompare = computed(() =>
  buildSparklinePath(compareData.value?.spark?.compare ?? []),
);

const compareTrendPoints = computed(() => {
  const base = compareData.value?.series?.base ?? [];
  const cmp = compareData.value?.series?.compare ?? [];
  const max = Math.max(...base, ...cmp, 1);
  const min = Math.min(...base, ...cmp, 0);
  const range = Math.max(max - min, 1);
  const width = 100;
  const height = 60;
  const len = Math.max(base.length, cmp.length, 1);
  const step = width / (len - 1 || 1);
  const toPath = (arr) =>
    arr
      .map((v, i) => {
        const x = i * step;
        const y = height - ((Number(v) - min) / range) * height;
        return `${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(" ");
  return {
    basePath: toPath(base),
    comparePath: toPath(cmp),
    xAxisCount: base.length,
    // 基线：取接口 GET /analytics/compare 返回体字段 `data.series.base`
    // （页面内路径 compareData.series.base）的算术均值，不是常量；
    // 按同一坐标映射落到 SVG 纵坐标（规范 §2.4.3 阈值/基线）。
    baselineY: base.length
      ? (
          height -
          ((base.reduce((sum, value) => sum + Number(value), 0) / base.length - min) / range) * height
        ).toFixed(2)
      : null,
  };
});

// 折线 tooltip：按鼠标横坐标吸附到最近的数据点，展示该段两序列读数。
// 数据来源：dashboardApi.getTimeRangeComparison 的 series.base / series.compare。
const compareTrendHover = ref(null);

function handleCompareTrendMove(event) {
  const base = compareData.value?.series?.base ?? [];
  const cmp = compareData.value?.series?.compare ?? [];
  const length = Math.max(base.length, cmp.length);
  const rect = event.currentTarget.getBoundingClientRect();
  if (!length || !rect.width) return;
  const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
  const index = Math.round(ratio * (length - 1));
  compareTrendHover.value = {
    left: length > 1 ? (index / (length - 1)) * 100 : 50,
    index,
    base: base[index] ?? null,
    compare: cmp[index] ?? null,
  };
}

function handleCompareTrendLeave() {
  compareTrendHover.value = null;
}

function buildConicGradient(slices) {
  // 把分类占比转成 CSS conic-gradient，前端纯 CSS 实现"饼图"。
  const total = slices.reduce((sum, s) => sum + (Number(s.value) || 0), 0);
  if (total <= 0) return "conic-gradient(var(--c-separator) 0deg 360deg)";
  const palette = COMPARE_SLICE_COLORS;
  let cursor = 0;
  const parts = [];
  slices.forEach((slice, idx) => {
    const value = Number(slice.value) || 0;
    const deg = (value / total) * 360;
    if (deg <= 0) return;
    const color = palette[idx % palette.length];
    parts.push(`${color} ${cursor.toFixed(2)}deg ${(cursor + deg).toFixed(2)}deg`);
    cursor += deg;
  });
  if (cursor < 360) {
    parts.push(`var(--c-separator) ${cursor.toFixed(2)}deg 360deg`);
  }
  return `conic-gradient(${parts.join(", ")})`;
}

const compareCategorySlices = computed(() => {
  const list = compareData.value?.categories ?? [];
  return {
    base: buildConicGradient(list.map((c) => ({ label: c.label, value: c.base }))),
    compare: buildConicGradient(list.map((c) => ({ label: c.label, value: c.compare }))),
    legend: list,
  };
});

function computeMaxBar(items, key) {
  const max = items.reduce((m, it) => Math.max(m, Number(it[key]) || 0), 0);
  return max || 1;
}

const compareRegionBaseMax = computed(() =>
  computeMaxBar(compareData.value?.regions ?? [], "base"),
);
const compareRegionCompareMax = computed(() =>
  computeMaxBar(compareData.value?.regions ?? [], "compare"),
);

const compareDiffRates = computed(() => {
  const list = compareData.value?.kpis ?? [];
  return list
    .map((kpi) => {
      const base = Number(kpi.base) || 0;
      const cmp = Number(kpi.compare) || 0;
      const diff = base === 0 ? 0 : ((cmp - base) / base) * 100;
      const def = COMPARE_KPI_DEFS.find((d) => d.key === kpi.key);
      const good =
        Math.abs(diff) < 0.05
          ? null
          : (diff > 0 && def?.higherIsBetter) || (diff < 0 && !def?.higherIsBetter);
      // 语义 tone 交给样式类（class + 令牌），模板不再内联颜色
      const tone = good === null ? "flat" : good ? "good" : "bad";
      return {
        key: kpi.key,
        label: kpi.label,
        base,
        compare: cmp,
        diff,
        tone,
        nice: def?.nice ?? 1,
        unit: kpi.unit,
      };
    })
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
});

const compareTopDiffs = computed(() => compareDiffRates.value.slice(0, 5));

function buildTrendSentence(card) {
  // 差异 Top 卡片：自动拼一段中文描述（基准→对比的差异方向 + 数值）。
  const directionLabel =
    Math.abs(card.diff) < 0.5
      ? "基本持平"
      : card.diff > 0
        ? "上升"
        : "下降";
  const rateText = `${Math.abs(card.diff).toFixed(1)}%`;
  if (card.key === "disposalRate") {
    return card.diff >= 0
      ? `处置率${directionLabel} ${rateText}，整体处置效率有所${card.diff >= 0 ? "提升" : "下滑"}`
      : `处置率${directionLabel} ${rateText}，需关注闭环环节`;
  }
  if (card.key === "avgHandleMinutes") {
    const minutes = Math.round(Math.abs(card.compare - card.base));
    return card.diff >= 0
      ? `平均处置时长${directionLabel} ${rateText}（约延长 ${minutes} 分钟），建议排查拥堵节点`
      : `平均处置时长${directionLabel} ${rateText}（约缩短 ${minutes} 分钟），效率改善`;
  }
  if (card.key === "incidentTotal") {
    return card.diff >= 0
      ? `事件总数${directionLabel} ${rateText}，关注新增风险点`
      : `事件总数${directionLabel} ${rateText}，风险面收窄`;
  }
  if (card.key === "onlineRate") {
    return card.diff >= 0
      ? `在线设备率${directionLabel} ${rateText}，设备健康度改善`
      : `在线设备率${directionLabel} ${rateText}，排查离线设备`;
  }
  if (card.key === "falseAlarmRate") {
    return card.diff >= 0
      ? `误报率${directionLabel} ${rateText}，复核识别规则`
      : `误报率${directionLabel} ${rateText}，识别更精准`;
  }
  return card.diff >= 0
    ? `${card.label}${directionLabel} ${rateText}`
    : `${card.label}${directionLabel} ${rateText}`;
}

function openCompareDeepAnalysis() {
  // 深入分析落到 AI 洞察页，带上当前对比维度，避免"敬请期待"式空响应。
  router.push({
    path: "/dashboard/ai-insight",
    query: { from: "overview-compare" },
  });
}

function buildCompareCsv() {
  // 拼接 CSV：KPI 明细 + 类别 + 区域，便于运维侧留档。
  const lines = [];
  lines.push("维度,基准值,对比值,差异率(%),单位,描述");
  compareDiffRates.value.forEach((row) => {
    lines.push(
      [
        row.label,
        formatCompareNumber(row.base, row.nice),
        formatCompareNumber(row.compare, row.nice),
        row.diff.toFixed(2),
        row.unit,
        buildTrendSentence(row).replace(/,/g, "，"),
      ].join(","),
    );
  });
  lines.push("");
  lines.push("类别,基准,对比");
  (compareData.value?.categories ?? []).forEach((c) => {
    lines.push(`${c.label},${c.base},${c.compare}`);
  });
  lines.push("");
  lines.push("区域,基准,对比");
  (compareData.value?.regions ?? []).forEach((r) => {
    lines.push(`${r.name},${r.base},${r.compare}`);
  });
  return "\uFEFF" + lines.join("\n");
}

async function exportCompareReport(format) {
  // 离线/在线统一入口：PDF 走 window.print；CSV 走 Blob 下载。
  if (compareExporting.value) return;
  compareExporting.value = true;
  try {
    if (!compareData.value) await applyCompare();
    if (format === "csv") {
      const csv = buildCompareCsv();
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      a.href = url;
      a.download = `compare-report-${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } else {
      // PDF 走打印：用户可在打印对话框中"另存为 PDF"。
      window.print();
    }
  } finally {
    compareExporting.value = false;
  }
}

function toggleCompareLegend(which) {
  compareLegendVisible.value = { ...compareLegendVisible.value, [which]: !compareLegendVisible.value[which] };
}
</script>

<template>
  <div class="overview-page page-shell">
    <OverviewSkeleton v-if="loading" />
    <div v-else-if="loadError" class="panel overview-load-error is-bare">
      <p class="overview-load-error-title">态势数据加载失败 · 不代表无预警</p>
      <p class="overview-load-error-desc">{{ loadError }}</p>
      <button type="button" class="text-btn" @click="loadData">重新加载</button>
    </div>
    <template v-else>
      <div class="overview-tab-bar">
        <SegmentControl
          :model-value="activeCompareTab"
          :options="overviewTabs"
          size="sm"
          aria-label="态势视图"
          @update:model-value="setCompareTab"
        />
      </div>

      <div v-show="activeCompareTab === 'overview'" class="overview-view">
        <div class="stats-grid stat-strip panel" data-tier="m2">
        <div v-for="stat in roleOverview" :key="stat.label" class="stat-card is-cell">
          <div class="stat-icon" :class="stat.color">
            <component
              :is="
                stat.color === 'teal'
                  ? Radar
                  : stat.color === 'blue'
                    ? Radio
                    : stat.color === 'orange'
                      ? ShieldAlert
                      : ListChecks
              "
              :size="20"
            />
          </div>
          <div class="stat-copy">
            <span>{{ stat.label }}</span>
            <strong
              >{{ stat.value }} <small>{{ stat.suffix }}</small></strong
            >
            <em class="positive"
              >{{ stat.change.split(" ")[0] }}
              <i>{{ stat.change.split(" ").slice(1).join(" ") }}</i></em
            >
          </div>
        </div>
      </div>

      <!-- 主角图：近 24h 新增预警（按小时 × 等级）。形态由 HeroChart 按量级自动选：
           稀疏 → 阶梯线；稠密 → 等级 × 小时热力。无 panel / 无 data-tier / 无材质 -->
      <HeroChart
        :series="heroSeries"
        :title="'24h 新增预警'"
        :summary="heroSummary"
        :aria-label="'近24小时新增预警趋势'"
        :value-suffix="'起'"
        :empty-text="'近 24h 暂无新增预警'"
      />

      <!-- 唯一主滚动容器：地图 / 列表 / 底部面板都在这里滚动 -->
      <div class="dash-scroll dg-scroll" data-scroll="main">
      <div class="content-grid">
        <section class="panel map-panel is-bare">
          <div class="panel-header">
            <div>
              <h2>风险态势总览</h2>
              <p>实时监测 · 更新于 {{ props.currentTime }}</p>
            </div>
            <div class="panel-tools">
              <button class="filter-btn" @click="refreshMapData">
                <ChevronDown :size="14" />刷新
              </button>
              <button
                class="filter-btn"
                :class="{
                  'is-locating': locating,
                  'is-active': userLocation && userLocation.grade?.color === 'teal',
                  'is-warning': userLocation && userLocation.grade?.color === 'amber',
                  'is-danger': userLocation && userLocation.grade?.color === 'red',
                }"
                :disabled="locating"
                :title="userLocation
                  ? `已定位（${userLocation.grade?.label || '精度未知'} ±${userLocation.accuracy} 米），点击重新定位`
                  : '定位到我的位置'"
                @click="locateMe"
              >
                <Loader2 v-if="locating" :size="14" class="spin" />
                <Crosshair v-else :size="14" />
                <span>{{ locating ? "定位中" : "我的位置" }}</span>
              </button>
              <button
                v-if="userLocation"
                class="filter-btn"
                title="关闭定位标记"
                @click="clearMyLocation"
              >
                <X :size="14" />清除定位
              </button>
              <button class="filter-btn" @click="toggleMapMode">
                <Landmark :size="14" />{{
                  mapMode === "vector" ? "切换纯影像" : "切换注记"
                }}
              </button>
              <button class="square-btn" type="button" aria-label="刷新实时天气" title="刷新实时天气" @click="refreshWeather">
                <CloudRain :size="17" />
              </button>
            </div>
          </div>

          <div class="map-toolbar">
            <div class="map-legend">
              <button
                v-for="item in ['全部', '高风险', '关注', '正常']"
                :key="item"
                :class="{ selected: riskFilter === item }"
                @click="
                  riskFilter = item;
                  requestViewportData();
                "
              >
                <span
                  :class="
                    item === '全部'
                      ? 'all-dot'
                      : item === '高风险'
                        ? 'danger-dot'
                        : item === '关注'
                          ? 'warn-dot'
                          : 'safe-dot'
                  "
                ></span
                >{{ item }}
              </button>
            </div>
            <div class="map-tools">
              <!-- 经纬度 / 地址搜索 -->
              <div
                class="map-search"
                :class="{ 'is-open': searchPanelOpen, 'is-loading': searchPanelState === 'loading' }"
              >
                <div class="map-search-input">
                  <Search :size="14" />
                  <input
                    v-model="searchTerm"
                    type="text"
                    placeholder="搜索经纬度（如 108.95,34.27）或地址"
                    spellcheck="false"
                    autocomplete="off"
                    @input="onSearchInput"
                    @keydown.enter="onSearchSubmit"
                    @keydown.esc="closeSearchPanel"
                    @focus="searchPanelOpen = !!searchTerm.trim()"
                  />
                  <button
                    v-if="searchTerm"
                    class="search-clear"
                    title="清空"
                    @click="clearSearch"
                  >
                    <X :size="12" />
                  </button>
                  <button
                    class="search-submit"
                    title="搜索"
                    @click="onSearchSubmit"
                  >
                    <ChevronRight :size="14" />
                  </button>
                </div>
                <div v-if="searchPanelOpen && searchPanelState !== 'idle'" class="map-search-panel">
                  <div v-if="searchPanelState === 'loading'" class="search-hint">
                    <Loader2 :size="13" class="spin" />搜索中…
                  </div>
                  <div v-else-if="searchPanelState === 'empty'" class="search-hint">
                    {{ searchError || "未找到匹配结果" }}
                  </div>
                  <div v-else-if="searchPanelState === 'results'" class="search-results">
                    <button
                      v-for="(item, idx) in searchResults"
                      :key="`${item.lon}-${item.lat}-${idx}`"
                      class="search-result-item"
                      @click="selectSearchResult(item)"
                    >
                      <span class="result-icon">
                        <MapPin :size="13" />
                      </span>
                      <div class="result-body">
                        <strong>{{ item.name }}</strong>
                        <span v-if="item.address">{{ item.address }}</span>
                        <small>{{ item.lon.toFixed(4) }}, {{ item.lat.toFixed(4) }}{{ item.source === 'coord' ? ' · 经纬度' : '' }}{{ item.source === 'osm' ? ' · OSM 兜底' : '' }}</small>
                      </div>
                      <ChevronRight :size="13" class="result-arrow" />
                    </button>
                  </div>
                  <div v-if="searchPanelState === 'results'" class="search-footer">
                    <a v-if="searchResults[0]?.source === 'osm'" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap 贡献者</a>
                    <span v-else-if="searchResults[0]?.source === 'amap'">高德地图</span>
                    <span v-else-if="searchResults[0]?.source === 'hazard'">项目内灾害点</span>
                  </div>
                </div>
              </div>
              <button @click="emit('notify', '已定位到当前监管区域')">
                <MapPin :size="15" />定位
              </button>
              <button
                class="layer-toggle-btn"
                :class="{ 'is-open': layerPanelOpen }"
                :title="layerPanelOpen ? '关闭图层弹窗' : '打开图层弹窗'"
                @click="toggleLayerPanel"
              >
                <SlidersHorizontal :size="15" />图层
              </button>
            </div>
          </div>

          <div class="map-canvas map-real-container">
            <div ref="mapContainer" class="real-map-view"></div>
            <transition name="layer-panel-fade">
              <div v-if="layerPanelOpen" class="layer-popup-panel" @click.stop>
                <header class="layer-popup-head">
                  <strong><SlidersHorizontal :size="14" />图层管理</strong>
                  <button class="layer-popup-close" title="关闭" @click="toggleLayerPanel"><X :size="14" /></button>
                </header>

                <section class="layer-popup-section">
                  <h6>卫星影像底图</h6>
                  <div class="basemap-row">
                    <button
                      class="basemap-pill"
                      :class="{ active: mapMode === 'vector' }"
                      @click="mapMode === 'vector' || toggleMapMode()"
                    >
                      影像 + 注记
                    </button>
                    <button
                      class="basemap-pill"
                      :class="{ active: mapMode === 'satellite' }"
                      @click="mapMode === 'satellite' || toggleMapMode()"
                    >
                      纯影像
                    </button>
                  </div>
                  <div class="sentinel-layer-info">
                    <p class="sentinel-info-text">
                      <Layers :size="12" />高德卫星影像
                    </p>
                    <p class="sentinel-loaded-badge">
                      <span class="badge-dot success"></span>
                      已就绪 · {{ sentinelMeta?.source?.name || "高德卫星影像" }}
                      <template v-if="sentinelMeta?.backupActive">（备用源）</template>
                    </p>
                    <button
                      class="basemap-pill sentinel-compose-btn"
                      @click="startSentinelCompose"
                    >
                      <Layers :size="11" />
                      重新加载影像瓦片
                    </button>
                  </div>
                </section>

                <section class="layer-popup-section">
                  <h6>业务图层</h6>
                  <ul class="layer-toggle-list">
                    <li v-for="(label, kind) in LAYER_LABELS" :key="kind">
                      <label class="layer-toggle-row">
                        <input
                          type="checkbox"
                          :checked="businessLayers[kind]"
                          @change="toggleBusinessLayer(kind)"
                        />
                        <span>{{ label }}</span>
                      </label>
                    </li>
                  </ul>
                </section>

                <section class="layer-popup-section weather-section">
                  <h6>国家气象 overlay</h6>
                  <WeatherOverlayLegend
                    :overlays="weatherOverlays"
                    :opacities="weatherOpacities"
                    :refreshing-all="weatherRefreshingAll"
                    @toggle="toggleWeatherOverlay"
                    @refresh="refreshWeatherOverlay"
                    @opacity="onWeatherOpacity"
                    @refresh-all="onWeatherRefreshAll"
                  />
                </section>
              </div>
            </transition>
            <div v-if="selectedPoint" class="point-popover real-map-popover">
              <button class="close-popover" type="button" aria-label="关闭点位详情" title="关闭点位详情" @click="selectedPoint = null">
                <X :size="15" />
              </button>
              <span class="point-type"
                >{{ selectedPoint.type }} · {{ selectedPoint.level }}</span
              >
              <h3>{{ selectedPoint.name }}</h3>
              <p>
                <Gauge :size="14" />{{ selectedPoint.status }}
                <span>实时数据</span>
              </p>
              <p v-if="selectedPoint.aiScore != null" class="ai-popover-score">
                <ShieldAlert :size="14" />AI 综合分
                <strong :class="`ai-tag-${(selectedPoint.aiLevel || '').toLowerCase()}`"
                  >{{ Number(selectedPoint.aiScore).toFixed(1) }} ·
                  {{ aiLevelLabel(selectedPoint.aiLevel) }}</strong
                >
              </p>
              <button @click="open3DView">
                打开 3D 详情 <ChevronRight :size="14" />
              </button>
            </div>
            <PersonnelTooltip
              :person="
                personnelTooltipVisible
                  ? hoveredPersonnel || activePersonnel
                  : null
              "
              :visible="personnelTooltipVisible"
              @close="personnelTooltipVisible = false"
            />
          </div>
        </section>

        <section class="side-column">
          <div class="panel warning-panel" data-tier="m2">
            <div class="panel-header compact">
              <div>
                <h2>实时预警</h2>
              </div>
              <button
                class="text-btn"
                @click="showAllWarnings = !showAllWarnings"
              >
                {{ showAllWarnings ? "收起" : "查看全部"
                }}<ChevronRight :size="14" />
              </button>
            </div>
            <div class="warning-list">
              <!-- 只列活跃预警后，全部关闭时是合法空态，不能留白让人误以为加载失败 -->
              <div v-if="!visibleWarnings.length" class="panel-empty warning-empty">
                <p>暂无活跃预警</p>
              </div>
              <article
                v-for="warning in visibleWarnings"
                :key="warning.id"
                class="warning-item"
                @click="router.push(`/dashboard/warnings/${warning.id}`)"
              >
                <div class="warning-symbol" :class="warning.cssClass ?? warning.class ?? 'orange'">!</div>
                <div class="warning-body">
                  <div class="warning-title">
                    <strong>{{ warning.title }}</strong
                    ><span :class="warning.cssClass ?? warning.class ?? 'orange'">{{ warning.level }}</span>
                  </div>
                  <p>{{ warning.desc }}</p>
                  <small
                    ><MapPin :size="12" />{{ warning.point
                    }}<time class="warning-time">{{ formatWarningTime(warning) }}</time></small
                  >
                </div>
              </article>
            </div>
          </div>

          <div class="panel weather-panel is-bare">
            <div class="panel-header compact">
              <div>
                <h2>区域环境</h2>
                <p v-if="weatherTarget">
                  {{ weatherTarget.location }} ·
                  {{ weatherTarget.lon.toFixed(4) }}, {{ weatherTarget.lat.toFixed(4) }}
                  <template v-if="weatherTarget.accuracy != null"> · ±{{ weatherTarget.accuracy }}m</template>
                </p>
                <p v-else>暂无定位</p>
              </div>
              <div class="weather-panel-tools">
                <button
                  class="filter-btn loc-mini"
                  :class="{
                    'is-locating': locating,
                    'is-active':
                      userLocation && userLocation.grade?.color === 'teal',
                    'is-warning':
                      userLocation && userLocation.grade?.color === 'amber',
                    'is-danger':
                      userLocation && userLocation.grade?.color === 'red',
                  }"
                  :disabled="locating"
                  :title="
                    locating
                      ? '正在定位…'
                      : userLocation
                        ? `已定位（${userLocation.grade?.label || '精度未知'} ±${userLocation.accuracy} 米），点击重新定位`
                        : '点击获取我的位置'
                  "
                  @click="locateMe()"
                >
                  <Loader2 v-if="locating" :size="13" class="spin" />
                  <Crosshair v-else :size="13" />
                  <span
                    v-if="userLocation && !locating"
                    class="loc-grade-pill"
                    :class="`grade-${userLocation.grade?.color || 'amber'}`"
                  >
                    {{ userLocation.grade?.label || "定位" }}
                  </span>
                  <span v-else>{{ locating ? "定位中" : "我的位置" }}</span>
                </button>
                <CloudRain :size="22" class="weather-cloud" />
              </div>
            </div>
            <div class="weather-main">
              <div>
                <strong v-if="weatherLoading">--<small>°C</small></strong>
                <strong v-else
                  >{{ weather?.temperature ?? "--" }}<small>°C</small></strong
                >
                <span v-if="weatherLoading">正在获取实时天气...</span>
                <span v-else>{{ weather?.description }}</span>
              </div>
              <div class="weather-detail">
                <p><Waves :size="14" />湿度 {{ weather?.humidity ?? "--" }}%</p>
                <p>
                  <CloudRain :size="14" />降雨概率
                  {{ weather?.precipitationProbability ?? "--" }}%
                </p>
                <p>
                  <Gauge :size="14" />气压 {{ weather?.pressure ?? "--" }} hPa
                </p>
              </div>
            </div>
            <div class="weather-alert" :class="`alert-${weatherAlertLevel}`">
              <b>天气风险参考：{{ weatherAlertLevel }}</b>
              <button :disabled="weatherLoading || !weatherTarget" @click="refreshWeather">刷新天气</button>
            </div>
            <div class="forecast">
              <span
                ><small>风速</small
                ><strong>{{
                  weather?.windSpeed != null ? `${weather.windSpeed} m/s` : "--"
                }}</strong></span
              >
              <span
                ><small>更新时间</small
                ><strong>{{ formatClockText(weather?.updatedAt, undefined, "--") }}</strong></span
              >
              <span
                ><small>站点</small
                ><strong>{{ weather?.location || "龙川县" }}</strong></span
              >
            </div>
            <p v-if="weatherError" class="weather-error">{{ weatherError }}</p>
          </div>
        </section>
      </div>

      <div class="bottom-grid">
        <section class="panel tasks-panel is-group">
          <div class="panel-header compact">
            <div>
              <h2>巡检任务进度</h2>
            </div>
            <button class="text-btn" @click="router.push('/dashboard/ai-tasks')">
              进入任务中心 <ChevronRight :size="14" />
            </button>
          </div>
          <div class="task-summary">
            <div
              class="progress-ring"
              :style="{ '--task-progress': (taskProgress.percent ?? 0) + '%' }"
            >
              <span>{{ taskProgress.percent ?? "—" }}<small v-if="taskProgress.percent !== null">%</small></span>
            </div>
            <div class="task-overview">
              <strong
                >{{ taskProgress.percent === null ? "—" : taskProgress.done }}
                <small v-if="taskProgress.percent !== null">/ {{ taskProgress.total }}</small></strong
              >
              <span>{{ taskProgress.label }}</span>
              <div class="task-bars">
                <i :style="{ width: `${taskProgress.percent ?? 0}%` }"></i>
              </div>
              <p>
                <b>{{ taskProgress.percent === null ? "—" : taskProgress.pending }}</b> 项任务待处理
              </p>
            </div>
            <div v-if="taskTypeStats.length" class="task-stats">
              <div v-for="item in taskTypeStats" :key="item.label">
                <strong>{{ item.count }}</strong><span>{{ item.label }}</span>
              </div>
            </div>
          </div>
        </section>

        <section class="panel system-panel is-group">
          <div class="panel-header compact">
            <div>
              <h2>系统运行状态</h2>
            </div>
            <span class="health-label"><i></i>运行良好</span>
          </div>
          <div class="system-list">
            <div v-for="item in healthStats" :key="item.label">
              <span><Database :size="16" />{{ item.label }}</span>
              <strong>{{ item.value }}</strong>
              <i class="healthy-bar"
                ><b :style="{ width: `${item.progress}%` }"></b
              ></i>
            </div>
          </div>
        </section>

        <section class="panel people-panel is-group">
          <div class="panel-header compact">
            <div>
              <h2>值班与响应</h2>
              <p>
                {{ onlinePersonnel.length }} 人在线 ·
                {{ offlinePersonnel.length }} 人离线
              </p>
            </div>
            <UsersRound :size="20" class="people-icon" />
          </div>
          <div class="people-main">
            <div class="avatars">
              <span
                v-for="person in dutyAvatarList"
                :key="person.id"
                :class="{ offline: person.state !== '在线' }"
                :title="person.name"
                >{{ person.name.charAt(0) }}</span
              >
              <b v-if="dutyMoreCount > 0">+{{ dutyMoreCount }}</b>
              <b v-else-if="!personnel.length" title="暂无值守人员">--</b>
            </div>
            <div>
              <strong>{{ onlinePersonnel.length }}<small> 人</small></strong>
              <span>在线值守 · 共 {{ personnel.length || 0 }} 人</span>
            </div>
            <button
              @click="emit('notify', '已打开值班人员通讯录')"
              @dblclick="peopleModalOpen = true"
            >
              通讯录 <ChevronRight :size="14" />
            </button>
          </div>
          <div class="people-list">
            <div
              v-for="person in sortedPersonnel.slice(0, 3)"
              :key="person.id"
              class="people-item"
              @click="locatePersonnel(person)"
            >
              <span
                class="p-status"
                :class="`${person.state === '在线' ? 'online' : 'offline'}`"
                ><i></i>{{ person.state }}</span
              >
              <span class="p-name">{{ person.name }}</span>
              <span class="p-role"
                >{{ person.role }} · {{ person.team
                }}<template v-if="person.region">
                  · {{ person.region }}</template
                ></span
              >
              <div class="p-actions">
                <button
                  :title="`定位 ${person.name}`"
                  @click.stop="locatePersonnel(person)"
                >
                  <MapPin :size="12" />
                </button>
                <button
                  :title="`查看 ${person.name} 轨迹`"
                  @click.stop="openPersonnelRoute(person)"
                >
                  <Route :size="12" />
                </button>
              </div>
            </div>
            <p v-if="!sortedPersonnel.length" class="people-empty">
              暂无值守人员在线
            </p>
          </div>
          <div class="people-hint">
            <button
              v-if="sortedPersonnel[0]"
              @click="locatePersonnel(sortedPersonnel[0])"
            >
              定位值守人员
            </button>
            <button
              v-for="item in dutyTeamStats"
              :key="item.name"
              :title="`${item.name} ${item.count} 人`"
            >
              {{ item.name }}·{{ item.count }}
            </button>
          </div>
        </section>
      </div>
      </div>
      </div>

      <!-- PRD 1.4：多时相对比 Tab 内容（顶部控制条 + KPI 矩阵 + 双图对比 + 差异分析） -->
      <div v-show="activeCompareTab === 'compare'" class="compare-tab-pane dg-scroll">
        <!-- 顶部控制条 -->
        <section class="chart-card compare-toolbar g-card is-bare">
          <div class="compare-toolbar-grid">
            <div class="compare-toolbar-group">
              <label class="compare-toolbar-label">基准时段</label>
              <div class="compare-toolbar-row">
                <select v-model="compareBasePreset" class="compare-select">
                  <option value="24h">最近 24 小时</option>
                  <option value="7d">最近 7 天</option>
                  <option value="30d">最近 30 天</option>
                  <option value="custom">自定义</option>
                </select>
                <template v-if="compareBasePreset === 'custom'">
                  <input
                    v-model="compareBaseCustomStart"
                    type="datetime-local"
                    class="compare-input"
                  />
                  <span class="compare-input-sep">至</span>
                  <input
                    v-model="compareBaseCustomEnd"
                    type="datetime-local"
                    class="compare-input"
                  />
                </template>
              </div>
            </div>

            <div class="compare-toolbar-group">
              <label class="compare-toolbar-label">对比时段</label>
              <div class="compare-toolbar-row">
                <select v-model="compareTarget" class="compare-select">
                  <option value="previous">上一同时段</option>
                  <option value="lastYear">去年同时段</option>
                  <option value="custom">自定义</option>
                </select>
                <template v-if="compareTarget === 'custom'">
                  <input
                    v-model="compareTargetCustomStart"
                    type="datetime-local"
                    class="compare-input"
                  />
                  <span class="compare-input-sep">至</span>
                  <input
                    v-model="compareTargetCustomEnd"
                    type="datetime-local"
                    class="compare-input"
                  />
                </template>
              </div>
            </div>

            <div class="compare-toolbar-group">
              <label class="compare-toolbar-label">对比模式</label>
              <div class="compare-toolbar-row">
                <select v-model="compareMode" class="compare-select">
                  <option value="side">并排</option>
                  <option value="overlay">叠加</option>
                  <option value="delta">差异率</option>
                </select>
              </div>
            </div>

            <div class="compare-toolbar-actions">
              <button
                class="compare-btn compare-btn-primary"
                :disabled="compareLoading"
                @click="applyCompare"
              >
                <RefreshCw v-if="compareLoading" :size="14" class="spin" />
                <GitCompareArrows v-else :size="14" />
                <span>{{ compareLoading ? "加载中" : "应用对比" }}</span>
              </button>
              <button
                class="compare-btn"
                :disabled="compareExporting || !compareData"
                @click="exportCompareReport('csv')"
              >
                <Download :size="14" />
                <span>导出 CSV</span>
              </button>
              <button
                class="compare-btn"
                :disabled="compareExporting || !compareData"
                @click="exportCompareReport('pdf')"
              >
                <Printer :size="14" />
                <span>导出对比报告 (PDF)</span>
              </button>
            </div>
          </div>
        </section>

        <p v-if="compareError" class="compare-error">{{ compareError }}</p>

        <!-- KPI 矩阵（并排模式） -->
        <section v-if="compareData" class="compare-kpi-grid">
          <article
            v-for="card in compareKpiCards"
            :key="card.key"
            class="compare-kpi-card g-tile"
            data-tier="m5"
          >
            <header class="compare-kpi-head">
              <span class="compare-kpi-label">{{ card.label }}</span>
              <span class="compare-kpi-unit">{{ card.unit }}</span>
            </header>
            <div class="compare-kpi-body">
              <div class="compare-kpi-base">
                <strong>{{ formatCompareNumber(card.base, card.nice) }}</strong>
                <em>基准</em>
              </div>
              <div class="compare-kpi-compare">
                <div class="compare-kpi-compare-line">
                  <ArrowUpRight v-if="card.direction === 'up'" :size="13" :color="card.color" />
                  <ArrowDownRight v-else-if="card.direction === 'down'" :size="13" :color="card.color" />
                  <span v-else class="compare-kpi-flat">—</span>
                  <strong>{{ formatCompareNumber(card.compare, card.nice) }}</strong>
                </div>
                <em>
                  {{ card.direction === 'flat' ? '持平' : (card.direction === 'up' ? '+' : '') + card.deltaRate.toFixed(1) + '%' }}
                </em>
              </div>
            </div>
            <div class="compare-kpi-spark">
              <svg
                class="compare-kpi-spark-line"
                viewBox="0 0 100 28"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <polyline
                  v-if="compareSparkPointsBase"
                  :points="compareSparkPointsBase"
                  fill="none"
                  :stroke="COMPARE_COLOR_BASE"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
                <polyline
                  v-if="compareSparkPointsCompare"
                  :points="compareSparkPointsCompare"
                  fill="none"
                  :stroke="COMPARE_COLOR_COMPARE"
                  stroke-width="1.5"
                  stroke-dasharray="3 3"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <div class="compare-kpi-spark-legend">
                <span class="dot dot-base"></span>基准
                <span class="dot dot-compare"></span>对比
              </div>
            </div>
          </article>
        </section>

        <!-- 双图对比 -->
        <section v-if="compareData" class="compare-charts-grid">
          <!-- 事件趋势 -->
          <article class="chart-card compare-chart-card g-card is-bare">
            <header class="panel-header compact">
              <div>
                <h2>事件趋势对比</h2>
              </div>
              <div class="compare-chart-legend">
                <button
                  type="button"
                  class="compare-legend-btn"
                  :class="{ off: !compareLegendVisible.base }"
                  @click="toggleCompareLegend('base')"
                >
                  <span class="line line-base"></span>基准
                </button>
                <button
                  type="button"
                  class="compare-legend-btn"
                  :class="{ off: !compareLegendVisible.compare }"
                  @click="toggleCompareLegend('compare')"
                >
                  <span class="line line-compare"></span>对比
                </button>
              </div>
            </header>
            <div
              class="compare-trend-chart"
              @mousemove="handleCompareTrendMove"
              @mouseleave="handleCompareTrendLeave"
            >
              <svg
                viewBox="0 0 100 60"
                preserveAspectRatio="none"
                aria-label="事件趋势对比折线"
              >
                <!-- 仅水平网格线：--chart-grid + 虚线只留给网格；不画轴线 / 纵网格 / 外框 -->
                <line class="compare-trend-grid" x1="0" y1="45" x2="100" y2="45" />
                <line class="compare-trend-grid" x1="0" y1="30" x2="100" y2="30" />
                <line class="compare-trend-grid" x1="0" y1="15" x2="100" y2="15" />
                <!-- 基线：100% 不透明 + 1px 实线 + 两端圆帽（--chart-threshold） -->
                <line
                  v-if="compareTrendPoints.baselineY"
                  class="compare-trend-baseline"
                  x1="0"
                  :y1="compareTrendPoints.baselineY"
                  x2="100"
                  :y2="compareTrendPoints.baselineY"
                />
                <polyline
                  v-if="compareTrendPoints.comparePath && compareLegendVisible.compare"
                  :points="compareTrendPoints.comparePath"
                  fill="none"
                  :stroke="COMPARE_COLOR_COMPARE"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  vector-effect="non-scaling-stroke"
                />
                <polyline
                  v-if="compareTrendPoints.basePath && compareLegendVisible.base"
                  :points="compareTrendPoints.basePath"
                  fill="none"
                  :stroke="COMPARE_COLOR_BASE"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
              <!-- 图表 tooltip：--chart-tooltip-blur 局部模糊，底色 --chart-tooltip-bg（≤900px 实色） -->
              <div
                v-if="compareTrendHover"
                class="compare-chart-tooltip"
                :style="{ left: compareTrendHover.left + '%' }"
              >
                <span>第 {{ compareTrendHover.index + 1 }} 段</span>
                <strong v-if="compareTrendHover.base !== null">
                  基准 {{ compareTrendHover.base }} 起
                </strong>
                <strong v-if="compareTrendHover.compare !== null">
                  对比 {{ compareTrendHover.compare }} 起
                </strong>
              </div>
              <div class="compare-trend-axis">
                <span>起始</span>
                <span>中段</span>
                <span>结束</span>
              </div>
            </div>
          </article>

          <!-- 灾种分布 -->
          <article class="chart-card compare-chart-card g-card is-bare">
            <header class="panel-header compact">
              <div>
                <h2>灾种分布对比</h2>
              </div>
            </header>
            <div class="compare-pie-row">
              <div class="compare-pie-block">
                <h4>基准时段</h4>
                <div
                  class="compare-pie"
                  :style="{ '--pie-fill': compareCategorySlices.base }"
                  aria-label="基准时段灾种分布"
                ></div>
                <ul class="compare-pie-legend">
                  <li v-for="(c, idx) in compareCategorySlices.legend" :key="`b-${c.key}`">
                    <span class="dot"></span>
                    <em>{{ c.label }}</em>
                    <strong>{{ c.base }}</strong>
                  </li>
                </ul>
              </div>
              <div class="compare-pie-block">
                <h4>对比时段</h4>
                <div
                  class="compare-pie"
                  :style="{ '--pie-fill': compareCategorySlices.compare }"
                  aria-label="对比时段灾种分布"
                ></div>
                <ul class="compare-pie-legend">
                  <li v-for="(c, idx) in compareCategorySlices.legend" :key="`c-${c.key}`">
                    <span class="dot"></span>
                    <em>{{ c.label }}</em>
                    <strong>{{ c.compare }}</strong>
                  </li>
                </ul>
              </div>
            </div>
          </article>

          <!-- 区域分布 -->
          <article class="chart-card compare-chart-card g-card is-bare">
            <header class="panel-header compact">
              <div>
                <h2>区域分布对比</h2>
              </div>
            </header>
            <div class="compare-region-grid">
              <div class="compare-region-col is-base">
                <h4>基准时段</h4>
                <ul class="compare-region-bars">
                  <li v-for="r in compareData.regions" :key="`rb-${r.name}`">
                    <span class="compare-region-label">{{ r.name }}</span>
                    <div class="compare-region-track">
                      <i
                        :style="{ width: ((r.base / compareRegionBaseMax) * 100).toFixed(1) + '%' }"
                      ></i>
                    </div>
                    <strong>{{ r.base }}</strong>
                  </li>
                </ul>
              </div>
              <div class="compare-region-col is-compare">
                <h4>对比时段</h4>
                <ul class="compare-region-bars">
                  <li v-for="r in compareData.regions" :key="`rc-${r.name}`">
                    <span class="compare-region-label">{{ r.name }}</span>
                    <div class="compare-region-track">
                      <i
                        :style="{ width: ((r.compare / compareRegionCompareMax) * 100).toFixed(1) + '%' }"
                      ></i>
                    </div>
                    <strong>{{ r.compare }}</strong>
                  </li>
                </ul>
              </div>
            </div>
          </article>

          <!-- KPI 差异率 -->
          <article class="chart-card compare-chart-card g-card is-bare">
            <header class="panel-header compact">
              <div>
                <h2>KPI 差异率</h2>
              </div>
            </header>
            <ul class="compare-diff-list">
              <li v-for="row in compareDiffRates" :key="row.key">
                <span class="compare-diff-label">{{ row.label }}</span>
                <div class="compare-diff-track">
                  <i
                    :class="`compare-bar-${row.tone}`"
                    :style="{ width: Math.min(100, Math.abs(row.diff) * 2).toFixed(1) + '%' }"
                  ></i>
                </div>
                <strong :class="`compare-tone-${row.tone}`">
                  {{ row.diff >= 0 ? '+' : '' }}{{ row.diff.toFixed(1) }}%
                </strong>
              </li>
            </ul>
          </article>
        </section>

        <!-- 差异分析 -->
        <section v-if="compareData" class="compare-diff-section">
          <header class="panel-header compact compare-diff-header">
            <div>
              <h2>差异 Top 5 卡片</h2>
            </div>
          </header>
          <div class="compare-diff-cards">
            <article v-for="card in compareTopDiffs" :key="card.key" class="compare-diff-card g-tile" data-tier="m5">
              <header>
                <strong>{{ card.label }}</strong>
                <em :class="`compare-tone-${card.tone}`">
                  {{ card.diff >= 0 ? '+' : '' }}{{ card.diff.toFixed(1) }}%
                </em>
              </header>
              <p class="compare-diff-numbers">
                <span>基准 {{ formatCompareNumber(card.base, card.nice) }} {{ card.unit }}</span>
                <span class="arrow">→</span>
                <span>对比 {{ formatCompareNumber(card.compare, card.nice) }} {{ card.unit }}</span>
              </p>
              <p class="compare-diff-sentence">{{ buildTrendSentence(card) }}</p>
              <button class="compare-diff-link" type="button" @click="openCompareDeepAnalysis">
                <span>深入分析</span>
                <ArrowUpRight :size="13" />
              </button>
            </article>
          </div>
        </section>

        <p v-if="!compareLoading && !compareData" class="compare-empty">
          尚未应用对比，点击右上角"应用对比"开始分析。
        </p>
      </div>

      <PersonnelRouteDrawer
        :person="activePersonnel"
        :visible="personnelRouteVisible"
        @close="personnelRouteVisible = false"
        @focus="locatePersonnel"
      />

      <transition name="modal">
        <div
          v-if="peopleModalOpen"
          class="modal-backdrop"
          @click.self="peopleModalOpen = false"
        >
          <div class="modal modal-wide people-directory">
            <div class="modal-head">
              <div>
                <h2>值班人员通讯录</h2>
                <p class="modal-subtitle">
                  在岗人员 {{ personnel.length || 0 }} 人 · 在线
                  {{ onlinePersonnel.length }} 人
                </p>
              </div>
              <button
                class="icon-btn"
                title="关闭"
                @click="peopleModalOpen = false"
              >
                <X :size="17" />
              </button>
            </div>
            <div class="people-dir-list">
              <div
                v-for="person in sortedPersonnel"
                :key="person.id"
                class="people-dir-item"
              >
                <span
                  class="dir-avatar"
                  :class="{ offline: person.state !== '在线' }"
                  >{{ person.name.charAt(0) }}</span
                >
                <div class="dir-info">
                  <strong
                    >{{ person.name }}
                    <small v-if="person.state === '在线'">在线</small
                    ><small v-else class="offline-tag">离线</small></strong
                  >
                  <p>
                    {{ person.role }} · {{ person.team
                    }}<template v-if="person.region">
                      · {{ person.region }}</template
                    ><template v-if="person.shift">
                      · {{ person.shift }}</template
                    ><template v-if="person.phone">
                      · {{ person.phone }}</template
                    >
                  </p>
                </div>
                <div class="dir-actions">
                  <button
                    @click="
                      locatePersonnel(person);
                      peopleModalOpen = false;
                    "
                  >
                    <MapPin :size="13" />定位
                  </button>
                  <button
                    @click="
                      openPersonnelRoute(person);
                      peopleModalOpen = false;
                    "
                  >
                    <Route :size="13" />轨迹
                  </button>
                </div>
              </div>
              <p v-if="!sortedPersonnel.length" class="people-empty">
                暂无值班人员
              </p>
            </div>
          </div>
        </div>
      </transition>
    </template>
    </div>
</template>

<style scoped>
/* §13 视口锁定：固定栈（视图切换 + 指标带 + 主角图）+ 唯一主滚动层。
   本页是地图型，列切换阈值取 980（地图与侧栏都需要宽度），仍只有「双列 / 单列」两态。 */
.overview-page {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
  overflow: hidden;
  container-type: size;
  container-name: page;
}

/* v-show 的视图容器：占满剩余高度，内部再分「固定」「滚动」两段 */
.overview-view {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

/* 唯一主滚动容器：地图 / 列表 / 底部面板都在这里滚动 */
.dash-scroll {
  flex: 1 1 auto;
  min-block-size: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* 槽 3：四联指标合并为一条连续 M2 材质带；格内无材质，只靠 1px 分隔线分区 */
.overview-page .stats-grid.stat-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  padding: 0;
  overflow: hidden;
  flex: 0 0 auto;
}

.overview-page .stats-grid.stat-strip .stat-card.is-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 18px;
  background: none;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.overview-page .stats-grid.stat-strip .stat-card.is-cell + .stat-card.is-cell {
  border-left: 1px solid var(--c-border-2);
}

.overview-page .stats-grid.stat-strip .stat-card strong {
  font-size: 24px;
  font-variant-numeric: tabular-nums;
}

/* 主角图固定在滚动层之上 */
.overview-page .overview-view > .hero-chart {
  flex: 0 0 auto;
  margin-bottom: var(--space-sm, 12px);
}

/* 概览页的视图切换与指标带同属固定层：都在滚动层之外 */
.overview-page .overview-tab-bar {
  flex: 0 0 auto;
}

/* 滚动层内的 sticky 表头：滚动时地图卡标题与刷新保持可见 */
.dash-scroll .map-panel > .panel-header {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky, 20);
  background: var(--c-surface);
}

/* §13 解锁态（≤900）：整页滚动、单列；size 容器在 auto 高度下会「当作没内容」算高度 */
@media (width <= 900px) {
  .overview-page {
    block-size: auto;
    min-block-size: 100dvh;
    overflow: visible;
    container-type: inline-size;
  }

  .overview-view,
  .dash-scroll {
    flex: 0 0 auto;
    overflow: visible;
  }

  .dash-scroll .map-panel > .panel-header {
    position: static;
  }
}

/* 「实时预警」全部关闭时的空态，边框/底色沿用全局 .panel-empty */
.warning-empty {
  margin: 12px 0 4px;
  padding: 18px 12px;
  color: var(--c-text-3-ink);
}

.warning-empty p {
  margin: 0 0 4px;
  font-size: 13px;
  font-weight: 600;
}

.warning-empty small {
  font-size: 11px;
}

/* 首屏加载失败态：明确告知 + 重试，避免"永久正在加载"或误判为无数据 */
.overview-load-error {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
  padding: 24px;
  border: 1px solid var(--c-danger, #c48b8b);
  background: var(--c-danger-mist, #fdf3f2);
}

.overview-load-error-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--c-danger-ink, #8c3b3b);
}

.overview-load-error-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-main, #16291f);
}

@container page (width < 980px) {
  .overview-page .content-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .compare-toolbar-actions {
    grid-column: 1 / -1;
    justify-content: flex-start;
  }
}

.overview-tab-bar {
  margin-bottom: var(--space-md);
}

/* 顶部 Tab 行 / KPI 行 / 下方内容区之间统一 16px 节奏 */
.overview-page .stats-grid {
  margin-bottom: var(--space-md);
}

.overview-page .content-grid {
  margin-bottom: var(--space-md);
}

/* 图标语法 v1：KPI 图标 20px、单一图标色、不再用彩色圆角气泡 */
.overview-page .stats-grid .stat-card .stat-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 0;
  background: none;
  color: var(--c-text-3-ink);
}

.overview-page .stats-grid .stat-card .stat-icon :deep(svg) {
  stroke-width: 1.75;
}

/* KPI 卡右下弧线装饰已移除：取消全局 116px 最小高度，让卡片随内容收紧 */
.overview-page .stats-grid .stat-card {
  min-height: 0;
}

/* =====================================================================
 * 多时相对比 Tab 样式 (PRD 1.4)
 * 颜色基调与 .chart-card / .panel 一致,采用 var(--c-brand) / var(--c-brand-hover) 作为强调色
 * ===================================================================== */

/* Tab 内容容器：与态势 tab 互斥挂载，任一时刻只有一层在滚 */
.compare-tab-pane {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 16px;
  min-block-size: 0;
  overflow-y: auto;
}

/* 顶部控制条:继承自 .chart-card,这里只补内部布局 */
.compare-toolbar-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: 14px 18px;
  align-items: end;
}

.compare-toolbar-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.compare-toolbar-label {
  font-size: 12px;
  color: var(--c-ink-2);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.compare-toolbar-row {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}

.compare-toolbar-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
}

.compare-select,
.compare-input {
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  padding: 7px 10px;
  font-size: 13px;
  background: var(--c-surface);
  color: var(--c-text);
  min-width: 120px;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.compare-select:focus,
.compare-input:focus {
  outline: none;
  border-color: var(--c-brand);
  box-shadow: var(--tech-ring-focus);
}

.compare-input-sep {
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.compare-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.18s ease;
}

.compare-btn:hover:not(:disabled) {
  border-color: var(--c-brand);
  color: var(--c-brand);
  background: color-mix(in srgb, var(--c-brand) 8%, transparent);
}

.compare-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.compare-btn-primary {
  background: linear-gradient(135deg, var(--c-brand), var(--c-brand-tint));
  color: var(--c-on-brand);
  border-color: transparent;
  font-weight: 600;
}

.compare-btn-primary:hover:not(:disabled) {
  background: linear-gradient(135deg, var(--c-brand-hover), var(--c-brand-hover));
  color: var(--c-on-brand);
  border-color: transparent;
}

/* 错误提示 */
.compare-error {
  background: var(--c-warning-bg);
  color: var(--c-danger-strong);
  border: 1px solid color-mix(in srgb, var(--c-danger) 30%, transparent);
  border-radius: var(--r-md);
  padding: 10px 14px;
  font-size: 13px;
  margin: 0;
}

/* 空状态 */
.compare-empty {
  margin: 0;
  padding: 48px 20px;
  text-align: center;
  color: var(--c-text-3-ink);
  font-size: 14px;
  border: 2px dashed var(--c-separator);
  border-radius: var(--r-lg);
  background: linear-gradient(180deg, var(--c-surface), color-mix(in srgb, var(--c-text) 4%, transparent));
}

/* KPI 矩阵 (并排模式)：材质由 .g-tile（M5）提供，页面只负责布局与悬停反馈。
   6 张 KPI 用均衡栅格：≥1024 三列（2×3）、640–1023 两列、<640 单列，同排等高。
   仅作用于「多时相对比」Tab（class 只在该 Tab 使用），不影响总览 4 卡。 */
.compare-kpi-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: stretch;
  gap: var(--space-md);
}

@media (width >= 640px) {
  .compare-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (width >= 1024px) {
  .compare-kpi-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.compare-kpi-card {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition:
    box-shadow 0.28s ease,
    border-color 0.28s ease;
}

.compare-kpi-card:hover {
  transform: none;
  border-color: var(--mat-3-border);
  box-shadow: var(--mat-3-shadow);
}

.compare-kpi-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.compare-kpi-label {
  font-size: 12px;
  color: var(--c-ink-2);
  font-weight: 600;
}

.compare-kpi-unit {
  font-size: 10px;
  color: var(--c-text-3-ink);
  background: var(--c-brand-mist);
  padding: 1px 6px;
  border-radius: var(--r-pill);
}

.compare-kpi-body {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.compare-kpi-base,
.compare-kpi-compare {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.compare-kpi-base strong,
.compare-kpi-compare strong {
  font-size: 20px;
  color: var(--c-text);
  font-weight: 700;
  line-height: 1.1;
}

.compare-kpi-base em,
.compare-kpi-compare em {
  font-style: normal;
  font-size: 11px;
  color: var(--c-text-3-ink);
}

.compare-kpi-compare-line {
  display: flex;
  align-items: center;
  gap: 4px;
}

.compare-kpi-flat {
  color: var(--c-text-3-ink);
  font-size: 14px;
}

.compare-kpi-spark {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 4px;
}

.compare-kpi-spark-line {
  width: 100%;
  height: 28px;
}

.compare-kpi-spark-legend {
  display: flex;
  gap: 12px;
  font-size: 10px;
  color: var(--c-text-3-ink);
  align-items: center;
}

.compare-kpi-spark-legend .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
  margin-right: 3px;
  vertical-align: middle;
}

.compare-kpi-spark-legend .dot-base {
  background: var(--chart-1);
}

.compare-kpi-spark-legend .dot-compare {
  background: var(--chart-2);
}

/* 图表区域 (并排 / 叠加 / 差异率) */
.compare-charts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
  gap: 14px;
}

.compare-pie-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

.compare-pie-block {
  flex: 1 1 240px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.compare-pie {
  width: 100%;
  height: 220px;
  background: var(--pie-fill, var(--c-separator));
}

.compare-pie-legend {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--c-ink-2);
}

/* 图例色点：按列表顺序取图表令牌（与 conic-gradient 的色板顺序一致），不再内联 style */
.compare-pie-legend li:nth-child(6n + 1) .dot {
  background: var(--chart-1);
}

.compare-pie-legend li:nth-child(6n + 2) .dot {
  background: var(--chart-2);
}

.compare-pie-legend li:nth-child(6n + 3) .dot {
  background: var(--chart-3);
}

.compare-pie-legend li:nth-child(6n + 4) .dot {
  background: var(--chart-4);
}

.compare-pie-legend li:nth-child(6n + 5) .dot {
  background: var(--chart-5);
}

.compare-pie-legend li:nth-child(6n) .dot {
  background: var(--chart-6);
}

.compare-trend-chart {
  position: relative;
  width: 100%;
  height: 240px;
}

/* 图表网格：仅水平线、1px、虚线只留给网格（规范 §2.4.3） */
.compare-trend-grid {
  stroke: var(--chart-grid);
  stroke-width: 1;
  stroke-dasharray: 2 4;
  vector-effect: non-scaling-stroke;
}

/* 基线：100% 不透明 + 1px 实线 + 两端圆帽 */
.compare-trend-baseline {
  stroke: var(--chart-threshold);
  stroke-width: 1;
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
}

/* 图表 tooltip：局部模糊 + 发丝边；窄屏（≤900px）由 --chart-tooltip-bg 切实色兜底 */
.compare-chart-tooltip {
  position: absolute;
  top: 8px;
  transform: translateX(-50%);
  pointer-events: none;
  display: grid;
  gap: 2px;
  min-width: 108px;
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-foreground);
  background: var(--chart-tooltip-bg);
  border: 1px solid var(--mat-3-border);
  border-radius: var(--radius-md);
  box-shadow: var(--mat-3-shadow);
  backdrop-filter: var(--chart-tooltip-blur);
  font-variant-numeric: tabular-nums;
  z-index: 2;
}

.compare-chart-tooltip span {
  color: var(--color-muted-foreground);
}

.compare-chart-tooltip strong {
  font-weight: 600;
}

.compare-trend-axis {
  stroke: var(--c-separator);
  stroke-width: 1;
}

.compare-chart-legend {
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: var(--c-ink-2);
  align-items: center;
  flex-wrap: wrap;
}

.compare-legend-btn {
  background: transparent;
  border: 1px dashed var(--c-brand-tint);
  border-radius: var(--r-sm);
  padding: 3px 8px;
  cursor: pointer;
  font-size: 11px;
  color: var(--c-ink-1);
}

.compare-legend-btn:hover {
  border-color: var(--c-brand);
  color: var(--c-brand);
}

/* 区域柱图 */
.compare-region-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
  gap: 12px;
}

.compare-region-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.compare-region-bars {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.compare-region-label {
  font-size: 12px;
  color: var(--c-ink-2);
  display: flex;
  justify-content: space-between;
}

.compare-region-track {
  height: 8px;
  background: var(--c-brand-mist);
  border-radius: var(--r-xs);
  overflow: hidden;
  position: relative;
}

/* 区域柱条 / 差异率条：<i> 为行内元素，宽度与背景需要块级盒子才可见 */
.compare-region-track i,
.compare-diff-track i {
  display: block;
  height: 100%;
}

/* 区域柱条：基准/对比两种序列色由 CSS 决定（类 + 图表令牌），模板只保留动态宽度 */
.compare-region-col.is-base .compare-region-track i {
  background: var(--chart-1);
}

.compare-region-col.is-compare .compare-region-track i {
  background: var(--chart-2);
}

/* 差异 Top 5 卡片：材质由 .g-tile（M5）提供，页面只负责布局 */
.compare-diff-section {
  /* 复用 .panel / .chart-card 的卡片外观 */
}

.compare-diff-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: 12px;
  margin-top: 10px;
}

.compare-diff-card {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.compare-diff-card header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.compare-diff-card header strong {
  color: var(--c-text);
  font-size: 13px;
  font-weight: 600;
}

.compare-diff-card header em {
  font-style: normal;
  font-size: 12px;
  font-weight: 600;
}

.compare-diff-numbers {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--c-ink-2);
  margin: 0;
}

.compare-diff-numbers .arrow {
  color: var(--c-brand);
  font-weight: 700;
}

.compare-diff-sentence {
  font-size: 12px;
  color: var(--c-text-3-ink);
  margin: 0;
}

.compare-diff-link {
  background: transparent;
  border: 0;
  color: var(--c-brand);
  font-size: 12px;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
}

.compare-diff-link:hover {
  color: var(--c-brand-hover);
  text-decoration: underline;
}

/* 差异维度列表 (Top N) */
.compare-diff-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.compare-diff-list li {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--c-brand-mist);
}

.compare-diff-list li:last-child {
  border-bottom: 0;
}

.compare-diff-label {
  font-size: 12px;
  color: var(--c-ink-2);
}

.compare-diff-track {
  height: 6px;
  background: var(--c-brand-mist);
  border-radius: 3px;
  overflow: hidden;
  position: relative;
}

/* ══════════════════════════════════════════════════════════
   深色指挥模式：本页样式基本已令牌化，这里只补仍然写死、
   在深色下掉到 AA 以下的几处文字色（浅色保持原样）。
   类选择器对应全局 styles.css 的天气/点位弹层/预警行。
   ══════════════════════════════════════════════════════════ */
html[data-theme='dark'] .weather-main strong,
html.theme-dark .weather-main strong {
  /* 全局写死 #244b50（深青），深底约 1.7:1 */
  color: var(--color-foreground);
}

html[data-theme='dark'] .weather-detail p,
html.theme-dark .weather-detail p {
  color: var(--color-muted-foreground);
}

html[data-theme='dark'] .forecast strong,
html.theme-dark .forecast strong {
  color: var(--color-muted-foreground);
}

/* 点位弹层：标题/正文/「打开 3D 详情」均为写死的深青绿 */
html[data-theme='dark'] .point-popover h3,
html.theme-dark .point-popover h3 {
  color: var(--color-foreground);
}

html[data-theme='dark'] .point-popover p,
html.theme-dark .point-popover p {
  color: var(--color-muted-foreground);
}

html[data-theme='dark'] .point-popover > button:last-child,
html.theme-dark .point-popover > button:last-child {
  color: var(--color-primary);
}

/* 预警等级蓝标：--sys-blue 未随深色重映射 */
html[data-theme='dark'] .warning-title span.blue,
html.theme-dark .warning-title span.blue {
  color: var(--color-info);
}

/* ── 内联色清零后由 class 承接的令牌样式（task-8）──────────────
   进度环 / 饼图 / 区域柱 / 差异率条与文字：颜色全部留在 CSS + 令牌，
   模板只传动态数值（宽度、百分比、conic-gradient 字符串）。 */

/* 巡检任务进度环：conic-gradient 用 --task-progress 接收百分比 */
.progress-ring {
  background: conic-gradient(
    var(--chart-1) 0 var(--task-progress, 0%),
    var(--c-separator) var(--task-progress, 0%) 100%
  );
}

/* KPI 差异率的语义色（good=改善 / bad=恶化 / flat=持平） */
.compare-tone-good {
  color: var(--chart-1);
}

.compare-tone-bad {
  color: var(--chart-5);
}

.compare-tone-flat {
  color: var(--chart-4);
}

.compare-bar-good {
  background: var(--chart-1);
}

.compare-bar-bad {
  background: var(--chart-5);
}

.compare-bar-flat {
  background: var(--chart-4);
}
</style>
