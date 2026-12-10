<script setup>
/**
 * 灾种 / 区域专项大屏（/dashboard/zone/:kind?[/region?]）。
 *
 * 视觉与 OverviewPage 同源：4 KPI + 灾害点列表 + 14 天折线 + Top 5 风险表 + 关联预警 / 应急小列表。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Activity, AlertTriangle, ChevronLeft, ChevronRight, Crosshair, Filter, Layers3, ListChecks, Loader2, MapPin, Mountain, MountainSnow, Pause, Play, Radio, RefreshCcw, Send, TrendingUp } from 'lucide-vue-next';
import { dashboardApi } from "../../services/dashboardApi";
import { formatWarningTime } from "../../utils/warningTime";
import ZoneDashboardSkeleton from "../../components/common/ZoneDashboardSkeleton.vue";
import { waitForSkeleton } from "../../utils/uiTiming";
import { warningLevelTone } from "../../utils/warningLevel";
import { bindPageVisibility } from "../../components/map/visibility.js";

const props = defineProps({
  currentTime: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
});
const emit = defineEmits(["notify"]);

const route = useRoute();
const router = useRouter();

const KIND_OPTIONS = [
  { key: "all",      label: "全部",   icon: Filter },
  { key: "滑坡",     label: "滑坡",   icon: MountainSnow },
  { key: "崩塌",     label: "崩塌",   icon: Layers3 },
  { key: "泥石流",   label: "泥石流", icon: Activity },
  { key: "地裂缝",   label: "地裂缝", icon: Crosshair },
  { key: "沉降",     label: "沉降",   icon: TrendingUp },
];

const REGION_OPTIONS = [
  { key: "all",     label: "全部" },
  { key: "龙安镇", label: "龙安镇" },
  { key: "石桥镇", label: "石桥镇" },
  { key: "清河镇", label: "清河镇" },
];

const activeKind = ref("all");
const activeRegion = ref("all");
const activeRange = ref("7d");

const RANGE_OPTIONS = [
  { value: "24h", label: "近 24 小时" },
  { value: "7d",  label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "60d", label: "近 60 天" },
];

const autoPlay = ref(false);
const carouselIndex = ref(0);
const carouselItems = computed(() => {
  const items = [];
  KIND_OPTIONS.forEach((k) => {
    REGION_OPTIONS.filter((r) => r.key !== "all").forEach((r) => {
      items.push({ kind: k.key, region: r.key, label: `${k.label} · ${r.label}` });
    });
  });
  return items.length ? items : [{ kind: "all", region: "all", label: "全部 · 全部" }];
});
let carouselTimer = null;
// 可见性清理句柄：轮播是「给现场看」的动画，标签页隐藏时应当停表。
let stopPageVisibility = null;

function startCarouselTimer() {
  if (carouselTimer || !autoPlay.value) {
    return;
  }
  carouselTimer = window.setInterval(() => {
    carouselIndex.value = (carouselIndex.value + 1) % carouselItems.value.length;
    const cur = carouselItems.value[carouselIndex.value];
    activeKind.value = cur.kind;
    activeRegion.value = cur.region;
    syncRoute();
  }, 8000);
}

function stopCarouselTimer() {
  if (carouselTimer) {
    window.clearInterval(carouselTimer);
    carouselTimer = null;
  }
}

function toggleCarousel() {
  autoPlay.value = !autoPlay.value;
  if (autoPlay.value) {
    startCarouselTimer();
  } else {
    stopCarouselTimer();
  }
}

onBeforeUnmount(() => {
  if (typeof stopPageVisibility === "function") {
    stopPageVisibility();
  }
  stopPageVisibility = null;
  stopCarouselTimer();
});

const summary = ref(null);
const trend = ref({ points: [] });
const hazards = ref([]);
const warnings = ref([]);
const incidents = ref([]);
const loading = ref(true);
const loadError = ref("");

const kindLabel = computed(() => {
  return KIND_OPTIONS.find((k) => k.key === activeKind.value)?.label ?? "全部";
});
const regionLabel = computed(() => {
  return REGION_OPTIONS.find((r) => r.key === activeRegion.value)?.label ?? "全部";
});

const stats = computed(() => {
  const s = summary.value;
  if (!s) {
    return [
      { label: "灾害点数", value: "—", color: "teal",   icon: Mountain },
      { label: "在线设备", value: "—", color: "blue",   icon: Radio },
      { label: "预警数",   value: "—", color: "orange", icon: AlertTriangle },
      { label: "待处置",   value: "—", color: "purple", icon: ListChecks },
    ];
  }
  return [
    {
      label: "灾害点数",
      value: String(s.hazardCount ?? 0),
      suffix: "处",
      change: `区域 ${regionLabel.value} · 灾种 ${kindLabel.value}`,
      color: "teal",
      icon: Mountain,
    },
    {
      label: "在线设备",
      value: String(s.onlineDeviceCount ?? 0),
      suffix: "台",
      change: "本专项关联监测设备",
      color: "blue",
      icon: Radio,
    },
    {
      label: "预警数",
      value: String(s.warningCount ?? 0),
      suffix: "起",
      change: "本专项关联活跃预警",
      color: "orange",
      icon: AlertTriangle,
    },
    {
      label: "待处置",
      value: String(s.pendingCount ?? 0),
      suffix: "项",
      change: "待办巡检 / 应急任务",
      color: "purple",
      icon: ListChecks,
    },
  ];
});

const topHazards = computed(() => {
  const list = summary.value?.topHazards ?? hazards.value;
  return list.slice(0, 5);
});

const trendPath = computed(() => {
  const points = trend.value?.points ?? [];
  if (!points.length) return { line: "", area: "", values: [], dates: [] };
  const max = 100;
  const min = 0;
  const width = 540;
  const height = 180;
  const stepX = points.length > 1 ? width / (points.length - 1) : width;
  const coords = points.map((p, i) => {
    const x = i * stepX;
    const y = height - ((p.value - min) / (max - min)) * height;
    return { x, y, value: p.value, date: p.date };
  });
  const line = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L ${width.toFixed(1)} ${height} L 0 ${height} Z`;
  return {
    line,
    area,
    coords,
    values: points.map((p) => p.value),
    dates: points.map((p) => p.date),
  };
});

const trendLatest = computed(() => {
  const pts = trend.value?.points ?? [];
  return pts[pts.length - 1]?.value ?? 0;
});

const trendPrev = computed(() => {
  const pts = trend.value?.points ?? [];
  return pts[pts.length - 2]?.value ?? 0;
});

const trendDelta = computed(() => {
  const a = trendLatest.value;
  const b = trendPrev.value;
  if (!a || !b) return 0;
  return Math.round(((a - b) / b) * 100);
});

function selectKind(kind) {
  if (kind === activeKind.value) return;
  activeKind.value = kind;
  syncRoute();
}

function selectRegion(event) {
  activeRegion.value = event.target.value;
  syncRoute();
}

function syncRoute() {
  const next = { kind: activeKind.value, range: activeRange.value };
  if (activeRegion.value && activeRegion.value !== "all") {
    next.region = activeRegion.value;
  } else {
    delete next.region;
  }
  router.replace({ path: `/dashboard/zone`, query: next }).catch(() => {});
}

function backToOverview() {
  router.push({ name: "overview" });
}

/**
 * 关联预警统一成列表卡片需要的形状。
 *
 * /dashboard/zone/related-warnings 返回 `RelatedWarning`
 * (code/title/level/status/region/triggeredAt)，**没有** id / point / desc / time；
 * 早期模板直接读这些字段，导致位置、描述、时间全空且点击无 id 可跳转。
 * 降级路径的 /warnings/preview 返回 `WarningDto`，字段又不同。这里收敛一次。
 */
function normalizeRelatedWarning(w) {
  return {
    ...w,
    // code 只用作列表 key：详情接口只接受数字 id，不能拿 code 去拼路由
    code: w.code ?? w.warningCode,
    point: w.point ?? w.region ?? "",
    desc: w.desc ?? w.triggerValue ?? "",
    // time 仅作为 formatWarningTime 的兼容回退；正常路径一律走 triggeredAt
    time: w.time,
  };
}

async function loadAll() {
  const skeletonStart = performance.now();
  loading.value = true;
  loadError.value = "";
  try {
    const filter = { kind: activeKind.value, region: activeRegion.value, range: activeRange.value };
    const [sum, tr, haz] = await Promise.all([
      dashboardApi.getZoneSummary(filter).catch((e) => {
        loadError.value = e?.message ?? "加载专项汇总失败";
        return null;
      }),
      dashboardApi.getZoneRiskTrend(filter).catch(() => ({ points: [] })),
      dashboardApi
        .getHazards({ kind: activeKind.value, region: activeRegion.value })
        .catch(() => ({ list: [] })),
    ]);

    summary.value = sum;
    trend.value = tr ?? { points: [] };
    hazards.value = Array.isArray(haz?.list) ? haz.list : [];

    // 关联预警与应急：优先使用 summary 返回的关联列表；否则尝试预览接口
    warnings.value = (sum?.relatedWarnings ?? []).map(normalizeRelatedWarning);
    incidents.value = sum?.relatedIncidents ?? [];

    if (!warnings.value.length) {
      try {
        const preview = await dashboardApi.getWarningsPreview();
        const all = preview?.list ?? [];
        warnings.value = all
          .filter((w) => {
            const hazard = hazards.value.find(
              (h) => String(h.id) === String(w.hazardId) || h.code === w.hazardCode,
            );
            return Boolean(hazard);
          })
          .map(normalizeRelatedWarning);
      } catch (_) {
        warnings.value = [];
      }
    }
    if (!incidents.value.length) {
      try {
        const em = await dashboardApi.getEmergency();
        incidents.value = (em?.incidents ?? []).filter((i) =>
          warnings.value.some(
            (w) => String(w.id) === String(i.warningId),
          ),
        );
      } catch (_) {
        incidents.value = [];
      }
    }
  } catch (error) {
    loadError.value =
      error instanceof Error ? error.message : "加载专项大屏失败";
  } finally {
    await waitForSkeleton(skeletonStart);
    loading.value = false;
  }
}

function reload() {
  loadAll();
}

/**
 * 等级 → 色调。入参可能是预警文案（红/橙/黄/蓝预警）或风险/健康等级（极高/高/中/低），
 * 两类词表都在此处消费，预警部分统一走 utils/warningLevel。
 */
function levelClass(level) {
  const l = String(level ?? "");
  if (!l) return "neutral";
  if (/[红橙黄蓝]/.test(l)) return warningLevelTone(l);
  if (l.includes("极高")) return "red";
  if (l.includes("高")) return "orange";
  if (l.includes("中")) return "yellow";
  if (l.includes("低")) return "blue";
  return "neutral";
}

function viewHazard(item) {
  if (!item?.id) return;
  router.push(`/dashboard/hazards/${item.id}`);
}

function viewWarning(item) {
  // related-warnings 只给 code（非数字），详情接口 @PathVariable Long 会 400
  if (!item?.id || !/^\d+$/.test(String(item.id))) return;
  router.push(`/dashboard/warnings/${item.id}`);
}

onMounted(() => {
  const kindParam = String(route.params.kind ?? "all");
  activeKind.value =
    KIND_OPTIONS.some((k) => k.key === kindParam) ? kindParam : "all";
  const regionParam = String(route.params.region ?? route.query.region ?? "all");
  activeRegion.value = REGION_OPTIONS.some((r) => r.key === regionParam)
    ? regionParam
    : "all";
  loadAll();
  // 标签页切走时停轮播；恢复可见若仍在自动播放则续上
  stopPageVisibility = bindPageVisibility({
    onHide: stopCarouselTimer,
    onShow: () => {
      if (autoPlay.value) {
        startCarouselTimer();
      }
    },
  });
});

watch(
  () => [route.params.kind, route.params.region, route.query.region],
  () => {
    const kindParam = String(route.params.kind ?? "all");
    activeKind.value =
      KIND_OPTIONS.some((k) => k.key === kindParam) ? kindParam : "all";
    const regionParam = String(route.params.region ?? route.query.region ?? "all");
    activeRegion.value = REGION_OPTIONS.some((r) => r.key === regionParam)
      ? regionParam
      : "all";
    loadAll();
  },
);
</script>

<template>
  <div class="zone-page">
    <!-- 顶部固定过滤条 -->
    <div class="zone-toolbar panel">
      <div class="toolbar-left">
        <div class="kind-tabs">
          <button
            v-for="opt in KIND_OPTIONS"
            :key="opt.key"
            class="kind-tab"
            :class="{ active: activeKind === opt.key }"
            @click="selectKind(opt.key)"
          >
            <component :is="opt.icon" :size="13" />
            {{ opt.label }}
          </button>
        </div>
        <label class="region-select">
          <MapPin :size="13" />
          <span>区域</span>
          <select :value="activeRegion" @change="selectRegion">
            <option v-for="opt in REGION_OPTIONS" :key="opt.key" :value="opt.key">
              {{ opt.label }}
            </option>
          </select>
        </label>
        <label class="region-select">
          <span>时间</span>
          <select :value="activeRange" @change="(e) => { activeRange = e.target.value; syncRoute(); loadAll(); }">
            <option v-for="opt in RANGE_OPTIONS" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </option>
          </select>
        </label>
      </div>
      <div class="toolbar-right">
        <span class="current-tag">
          当前：{{ kindLabel }} · {{ regionLabel }} · {{ RANGE_OPTIONS.find(r => r.value === activeRange)?.label ?? activeRange }}
        </span>
        <button class="secondary-btn dg-press" @click="toggleCarousel">
          <Pause v-if="autoPlay" :size="13" /> 
          <Play v-else :size="13" />
          {{ autoPlay ? '暂停轮播' : '开始轮播' }}
        </button>
        <button class="secondary-btn" @click="reload">
          <RefreshCcw :size="13" />刷新
        </button>
        <button class="primary-btn" @click="backToOverview">
          <Crosshair :size="13" />返回总览大屏
        </button>
      </div>
    </div>

    <ZoneDashboardSkeleton v-if="loading" />

    <div v-else-if="loadError && !summary" class="panel error-panel">
      <strong>加载失败</strong>
      <p>{{ loadError }}</p>
      <button class="primary-btn" @click="reload">
        <RefreshCcw :size="13" />重试
      </button>
    </div>

    <template v-else>
      <!-- 4 KPI -->
      <section class="stats-grid dg-stagger">
        <div v-for="stat in stats" :key="stat.label" class="stat-card">
          <div class="stat-icon" :class="stat.color">
            <component :is="stat.icon" :size="19" />
          </div>
          <div class="stat-copy">
            <span>{{ stat.label }}</span>
            <strong>{{ stat.value }} <small>{{ stat.suffix }}</small></strong>
            <em class="positive">{{ stat.change }}</em>
          </div>
        </div>
      </section>

      <!-- 主体内容 -->
      <section class="content-grid zone-grid">
        <!-- 折线趋势图 -->
        <section class="panel system-panel chart-panel" :class="{ 'chart-empty': !trendPath.line }">
          <div class="panel-header compact">
            <div>
              <h2>{{ kindLabel }}专项 · 近 14 天风险趋势</h2>
              <p>每日综合风险评分均值（区域：{{ regionLabel }}）</p>
            </div>
            <div v-if="trendPath.line" class="trend-stat">
              <strong>{{ trendLatest }}</strong>
              <span :class="trendDelta >= 0 ? 'trend-up' : 'trend-down'">
                {{ trendDelta >= 0 ? '+' : '' }}{{ trendDelta }}%
              </span>
            </div>
          </div>
          <div class="chart-body">
            <svg v-if="trendPath.line" viewBox="0 0 560 200" preserveAspectRatio="none" class="trend-svg">
              <defs>
                <linearGradient id="trend-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#6f9e7f" stop-opacity="0.32" />
                  <stop offset="100%" stop-color="#6f9e7f" stop-opacity="0" />
                </linearGradient>
              </defs>
              <g>
                <path :d="trendPath.area" fill="url(#trend-area)" />
                <path
                  :d="trendPath.line"
                  stroke="#6f9e7f"
                  stroke-width="2"
                  fill="none"
                  stroke-linecap="round"
                />
                <g v-for="(c, i) in trendPath.coords" :key="i">
                  <circle :cx="c.x" :cy="c.y" r="3" fill="#fff" stroke="#6f9e7f" stroke-width="1.6" />
                </g>
              </g>
            </svg>
            <div v-if="trendPath.line" class="trend-axis">
              <span v-for="(c, i) in trendPath.coords" :key="i" :title="c.date">
                {{ i === 0 || i === trendPath.coords.length - 1 || i % 3 === 0 ? c.date : '' }}
              </span>
            </div>
            <div v-else class="trend-empty-compact">
              <Activity :size="18" />
              <span>当前筛选范围暂无每日风险评分</span>
              <small>可扩大时间范围，或直接查看右侧风险点</small>
            </div>
          </div>
        </section>

        <!-- 区域内灾害点列表 -->
        <section class="panel warning-panel hazard-panel">
          <div class="panel-header compact">
            <div>
              <h2>区域内灾害点</h2>
              <p>{{ kindLabel }} · {{ regionLabel }}（{{ hazards.length }} 处）</p>
            </div>
          </div>
          <div v-if="!hazards.length" class="panel-empty">
            <MountainSnow :size="20" />
            <p>当前过滤条件下暂无灾害点</p>
            <small>尝试切换灾种或区域，或在「总览大屏」新增灾害点</small>
          </div>
          <ul v-else class="hazard-list">
            <li v-for="item in hazards" :key="item.id" @click="viewHazard(item)">
              <span class="dot" :class="levelClass(item.level)"></span>
              <div class="hazard-info">
                <strong>{{ item.name }}</strong>
                <small>
                  <span>{{ item.type }}</span>
                  <span><MapPin :size="11" />{{ item.owner }}</span>
                  <span>{{ item.status }}</span>
                </small>
              </div>
              <span class="hazard-level" :class="levelClass(item.level)">
                {{ item.level }}
              </span>
            </li>
          </ul>
        </section>
      </section>

      <!-- Top 5 风险灾害点表 -->
      <section class="panel system-panel top-panel">
        <div class="panel-header compact">
          <div>
            <h2>{{ kindLabel }}专项 · Top 5 风险灾害点</h2>
          </div>
        </div>
        <div v-if="!topHazards.length" class="panel-empty">
          <ListChecks :size="20" />
          <p>暂无风险较高的灾害点</p>
        </div>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width: 60px">排名</th>
                <th>灾害点</th>
                <th>类型</th>
                <th>区域</th>
                <th>风险等级</th>
                <th>当前状态</th>
                <th>处置</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, idx) in topHazards" :key="item.id ?? item.code">
                <td><strong>NO.{{ idx + 1 }}</strong></td>
                <td><strong>{{ item.name }}</strong></td>
                <td>{{ item.type }}</td>
                <td>{{ item.owner }}</td>
                <td>
                  <span class="status-badge" :class="levelClass(item.level)">
                    {{ item.level }}
                  </span>
                </td>
                <td>{{ item.status }}</td>
                <td>
                  <button class="text-btn" @click="viewHazard(item)">查看</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 关联预警 + 应急事件小列表 -->
      <section class="content-grid bottom-zone-grid">
        <section class="panel warning-panel">
          <div class="panel-header compact">
            <div>
              <h2>关联预警</h2>
              <p>{{ kindLabel }}专项触发的活跃预警（{{ warnings.length }} 起）</p>
            </div>
          </div>
          <div v-if="!warnings.length" class="panel-empty">
            <AlertTriangle :size="20" />
            <p>暂无关联预警</p>
          </div>
          <ul v-else class="warning-list">
            <li v-for="w in warnings" :key="w.code ?? w.id" class="warning-item" @click="viewWarning(w)">
              <span class="warning-symbol" :class="w.cssClass ?? w.class ?? 'orange'">!</span>
              <div class="warning-body">
                <div class="warning-title">
                  <strong>{{ w.title }}</strong>
                  <span :class="w.cssClass ?? w.class ?? 'orange'">{{ w.level }}</span>
                </div>
                <p>{{ w.desc }}</p>
                <small><MapPin :size="11" />{{ w.point }}<time class="warning-time">{{ formatWarningTime(w) }}</time></small>
              </div>
            </li>
          </ul>
        </section>

        <section class="panel system-panel">
          <div class="panel-header compact">
            <div>
              <h2>关联应急事件</h2>
              <p>联动应急值守与处置（{{ incidents.length }} 项）</p>
            </div>
          </div>
          <div v-if="!incidents.length" class="panel-empty">
            <Send :size="20" />
            <p>暂无应急联动事件</p>
          </div>
          <div v-else class="system-list">
            <div v-for="i in incidents" :key="i.id">
              <span><AlertTriangle :size="14" />{{ i.title }}</span>
              <strong>{{ i.level ?? '应急响应' }}</strong>
            </div>
            <div v-for="i in incidents" :key="`step-${i.id}`">
              <span><ListChecks :size="14" />当前步骤</span>
              <strong>{{ i.step ?? '待派发' }}</strong>
            </div>
            <div v-for="i in incidents" :key="`owner-${i.id}`">
              <span><Layers3 :size="14" />负责组</span>
              <strong>{{ i.owner ?? '—' }}</strong>
            </div>
          </div>
        </section>
      </section>
    </template>
  </div>
</template>

<style scoped>
.zone-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.zone-toolbar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  background: var(--c-surface);
  backdrop-filter: blur(8px);
  flex-wrap: wrap;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  min-width: 0;
}

.kind-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  flex-wrap: nowrap;
}

.kind-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 11px;
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-pill);
  background: var(--c-surface);
  color: var(--c-ink-2);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    color 0.2s,
    border-color 0.2s,
    background 0.2s;
}

.kind-tab:hover {
  color: var(--c-brand);
  border-color: var(--c-separator);
}

.kind-tab.active {
  color: var(--c-brand);
  border-color: var(--c-brand);
  background: var(--c-brand-light);
  font-weight: 600;
}

.region-select {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
  background: var(--c-border-2);
  color: var(--c-ink-2);
  font-size: 12px;
}

.region-select select {
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--c-brand-deeper);
  font-size: 12px;
  padding: 4px 6px;
  border-radius: var(--r-sm);
  cursor: pointer;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.current-tag {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: var(--r-pill);
  background: var(--c-brand-mist);
  color: var(--c-brand);
  font-size: 11px;
}

.loading-panel {
  padding: 28px;
  text-align: center;
  color: var(--c-text-3-ink);
}

.loading-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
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

.error-panel {
  padding: 28px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  border: 1px dashed var(--c-separator);
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.zone-grid {
  grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
}

.bottom-zone-grid {
  margin-top: 15px;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
}

.chart-panel {
  display: flex;
  flex-direction: column;
}

/* 无趋势数据时不再撑满整行，避免 2K 演示屏出现大面积空白。 */
.chart-panel.chart-empty {
  align-self: start;
}

.chart-panel.chart-empty .chart-body {
  padding-bottom: 16px;
}

.trend-empty-compact {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 22px 12px;
  border: 1px dashed var(--c-separator);
  border-radius: var(--r-md);
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.trend-empty-compact small {
  color: var(--c-text-4-ink);
  font-size: 11px;
}

.chart-body {
  padding: 6px 19px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.trend-svg {
  width: 100%;
  height: 200px;
  display: block;
}

.trend-axis {
  display: flex;
  justify-content: space-between;
  color: var(--c-text-3-ink);
  font-size: 10px;
  padding: 0 4px;
}

.trend-axis span {
  flex: 1;
  text-align: center;
}

.trend-stat {
  display: flex;
  align-items: center;
  gap: 8px;
}

.trend-stat strong {
  color: var(--c-brand);
  font-size: 16px;
}

.trend-up {
  color: var(--c-warning-ink);
  font-size: 11px;
}

.trend-down {
  color: var(--c-brand);
  font-size: 11px;
}

.hazard-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.hazard-list {
  list-style: none;
  margin: 0;
  padding: 0 19px 18px;
  max-height: 360px;
  overflow-y: auto;
}

.hazard-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 0;
  border-top: 1px solid var(--c-border-2);
  cursor: pointer;
}

.hazard-list li:first-child {
  border-top: 0;
}

.hazard-list li:hover {
  background: var(--c-border-2);
}

.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
  flex: 0 0 auto;
}

.dot.red {
  background: var(--c-danger);
}

.dot.orange {
  background: var(--c-warning);
}

.dot.yellow {
  background: var(--c-warning-strong);
}

.dot.blue {
  background: var(--c-brand-hover);
}

.dot.neutral {
  background: var(--c-text-3);
}

.hazard-info {
  flex: 1;
  min-width: 0;
}

.hazard-info strong {
  color: var(--c-text);
  font-size: 12px;
}

.hazard-info small {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  color: var(--c-text-3-ink);
  font-size: 10px;
  margin-top: 4px;
}

.hazard-info small span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.hazard-level {
  padding: 3px 9px;
  border-radius: var(--r-pill);
  font-size: 10px;
  font-weight: 600;
  flex: 0 0 auto;
}

.hazard-level.red {
  color: var(--c-danger-strong);
  background: var(--c-danger-bg);
}

.hazard-level.orange {
  color: var(--c-warning-ink);
  background: var(--c-warning-bg);
}

.hazard-level.yellow {
  color: var(--c-warning-ink);
  background: var(--c-warning-bg);
}

.hazard-level.blue {
  color: var(--c-brand);
  background: var(--c-brand-light);
}

.hazard-level.neutral {
  color: var(--c-text-3-ink);
  background: var(--c-border-2);
}

.top-panel {
  padding-bottom: 6px;
}

.table-wrap {
  width: 100%;
  overflow-x: auto;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  min-width: 600px;
}

.data-table th,
.data-table td {
  padding: 10px 14px;
  text-align: left;
  border-bottom: 1px solid var(--c-border-2);
}

.data-table th {
  background: var(--c-border-2);
  color: var(--c-text-3-ink);
  font-weight: 600;
  font-size: 11px;
}

.data-table td strong {
  color: var(--c-text);
}

.text-btn {
  padding: 4px 10px;
  color: var(--c-brand);
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  font-size: 11px;
  cursor: pointer;
}

.text-btn:hover {
  color: var(--c-on-brand);
  background: var(--c-brand);
  border-color: var(--c-brand);
}

.status-badge {
  display: inline-block;
  padding: 2px 9px;
  border-radius: var(--r-pill);
  font-size: 11px;
  font-weight: 600;
}

.status-badge.red {
  color: var(--c-danger-strong);
  background: var(--c-danger-bg);
}

.status-badge.orange {
  color: var(--c-warning-ink);
  background: var(--c-warning-bg);
}

.status-badge.yellow {
  color: var(--c-warning-ink);
  background: var(--c-warning-bg);
}

.status-badge.blue {
  color: var(--c-brand);
  background: var(--c-brand-light);
}

.status-badge.neutral {
  color: var(--c-text-3-ink);
  background: var(--c-border-2);
}

.warning-list {
  padding: 6px 19px 16px;
  flex: 1;
}

.warning-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid var(--c-border-2);
  cursor: pointer;
}

.warning-item:first-child {
  border-top: 0;
}

.warning-item:hover {
  background: var(--c-border-2);
}

.warning-symbol {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  color: var(--c-on-brand);
  border-radius: 50%;
  font-weight: 700;
  font-size: 14px;
}

.warning-symbol.red {
  background: var(--c-danger);
}

.warning-symbol.orange {
  background: var(--c-warning);
}

.warning-symbol.yellow {
  background: var(--c-warning-strong);
}

.warning-symbol.blue {
  background: var(--c-brand-hover);
}

.warning-body {
  flex: 1;
  min-width: 0;
}

.warning-title {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.warning-title strong {
  color: var(--c-text);
  font-size: 13px;
}

.warning-title span {
  padding: 1px 8px;
  border-radius: var(--r-pill);
  font-size: 10px;
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.warning-title span.blue {
  background: var(--sys-blue-soft);
  color: var(--sys-blue);
}

.warning-title span.red {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.warning-title span.yellow {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.warning-body p {
  margin: 4px 0 0;
  color: var(--c-text-2);
  font-size: 11px;
}

.warning-body small {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  color: var(--c-text-3-ink);
  font-size: 10px;
  margin-top: 5px;
}

.warning-body small span,
.warning-body small time {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.panel-empty {
  text-align: center;
  padding: 30px 18px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.panel-empty p {
  color: var(--c-ink-2);
  font-size: 13px;
  margin: 4px 0 0;
}

.panel-empty small {
  color: var(--c-text-3-ink);
  font-size: 11px;
}

@media (width <= 1100px) {
  .zone-grid,
  .bottom-zone-grid {
    grid-template-columns: 1fr;
  }
}

@media (width <= 720px) {
  .zone-toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .toolbar-right {
    justify-content: flex-end;
  }

  .stats-grid {
    grid-template-columns: 1fr 1fr;
  }

  .chart-body {
    padding: 0 12px 12px;
  }

  .trend-svg {
    height: 160px;
  }
}

@media (width <= 480px) {
  .stats-grid {
    grid-template-columns: 1fr;
  }

  .toolbar-left {
    width: 100%;
  }
}
</style>
