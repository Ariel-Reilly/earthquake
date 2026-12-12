<script setup>
/**
 * 数据分析页（B1 改造，2026-12-12）
 *
 * 页面契约（§13 视口锁定 + §12.3 材质预算）：
 *   · 不动层 = Tab 条 + 四联指标带 + 主角图；唯一滚动层 = `.content-grid[data-scroll="main"]`；
 *   · 材质预算 M2 ≤ 3：指标带（1）+ AI 排行卡（1）+ 巡检报告 Tab 的指标带（1，与主 Tab 互斥、不同时可见）；
 *     其余区块一律 `.is-group` 去材质，区头 20/600，靠留白分段，不靠再加一层白卡。
 *   · 主角是 HeroChart「近 7 个月预警触发」：形态由数据量级在运行时选
 *     （全 0 → 空态；7 个月 → 趋势），页面不写死图表类型，也不补假点。
 *
 * 本轮减法与信息去向（逐条见 reports/phase17-b1-analytics-workbench.md）：
 *   1. 四联 KPI（4 × .stat-card，4 个材质） → 一条 .stat-strip 指标带（1 个材质），字段与数值不变；
 *   2. 区域风险热力 4 × .heatmap-card（4 个材质） → 带内强度条形行（0 材质），region/level/intensity 三字段全保留；
 *   3. 风险区域图（x/y 由后端按数组下标合成的格子，不是真实地理配准）→ 删除，同一数据的真实表达留在热力条形与隐患点列表；
 *   4. 设备上报量（后端 deviceTrend = device_metric 按月上报数，旧标签却写「近 12 周在线率」）→ 删除：
 *      标的是错的、主题也与风险分析无关；设备侧趋势已由设备页主角图（24h 在线率）承担。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Radar,
  AlertTriangle,
  CalendarDays,
  Database,
  Gauge,
  BarChart3,
  PieChart,
  RefreshCcw,
  ShieldAlert,
  Loader2,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import { safeMax } from '../../utils/safeMinMax'
import AnalyticsSkeleton from '../../components/common/AnalyticsSkeleton.vue'
import HeroChart from '../../components/chart/HeroChart.vue'
import {
  recentMonthLabels,
  toNormalizedBars,
  toRiskTrendSeries,
  toWarningTypeBars,
} from '../../utils/b1HeroSeries'
import { waitForSkeleton } from '../../utils/uiTiming'

const router = useRouter()

const hazardPoints = ref([])
const charts = ref(null)
const loading = ref(true)
/** 主 Tab 取数失败原因：失败时指标带显示「—」、主角图走空态，绝不把失败画成平稳 */
const loadError = ref('')
/** AI 综合分排行。 */
const aiList = ref([])

// AI 巡检报告 Tab 状态
const inspectionTabActive = ref(false)
const inspectionDays = ref('7')
const inspectionCustomFrom = ref('')
const inspectionCustomTo = ref('')
const inspectionReport = ref(null)
const inspectionLoading = ref(false)
/** 后端是否明确标注该报告为演示（模拟）数据 */
const inspectionSynthetic = computed(() => inspectionReport.value?.synthetic === true)

async function loadInspectionReport() {
  const inspectionStart = performance.now()
  inspectionLoading.value = true
  try {
    const days = inspectionDays.value === 'custom' ? 0 : Number(inspectionDays.value)
    const params = days > 0 ? { days } : {}
    if (inspectionDays.value === 'custom' && inspectionCustomFrom.value && inspectionCustomTo.value) {
      params.from = inspectionCustomFrom.value
      params.to = inspectionCustomTo.value
    }
    const data = await dashboardApi.getInspectionReport(params)
    inspectionReport.value = data ?? {}
  } catch {
    inspectionReport.value = {}
  } finally {
    await waitForSkeleton(inspectionStart)
    inspectionLoading.value = false
  }
}

function exportInspectionPDF() {
  window.print()
}

function exportInspectionExcel() {
  const r = inspectionReport.value
  if (!r) return
  const headers = ['指标', '数值']
  const rows = [
    ['巡检覆盖率', `${r.coverage ?? 0}%`],
    ['发现事件数', r.discoveredEvents ?? 0],
    ['误报率', `${r.falsePositiveRate ?? 0}%`],
    ['漏报率', `${r.missRate ?? 0}%`],
  ]
  const csv = [headers, ...rows].map((row) => row.join(',')).join('\n')
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `巡检报告_${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

const riskTrend = computed(() => charts.value?.riskTrend ?? [])
const monthlyInspection = computed(() => charts.value?.monthlyInspection ?? [])
const warningTypes = computed(() => charts.value?.warningType ?? [])
const heatmap = computed(() => charts.value?.heatmap ?? [])

/** 指标带里的数据来源备注：没拿到值就说“暂无统计”，拿到模拟值才说“演示数据”。 */
const inspectionNote = computed(() => {
  if (inspectionReport.value?.coverage == null) return '暂无巡检统计'
  return inspectionSynthetic.value ? '演示数据 · 待接入真实统计' : 'AI 巡检报告'
})

// ── 主角图：近 7 个月预警触发数（后端按月 GROUP BY，缺失月补 0 是真实 0，不是造点）──
const riskSeries = computed(() => toRiskTrendSeries(riskTrend.value))
const riskSummary = computed(() => {
  const values = riskTrend.value
  if (!Array.isArray(values) || values.length === 0) return ''
  const peak = Math.round(safeMax(values.map((v) => Number(v) || 0)))
  const latest = Number(values[values.length - 1]) || 0
  return `峰值 ${peak} 起 · 最近 ${latest} 起`
})

// ── 构成类图表：后端给的是**条数**，条形高度必须按峰值归一，不能把条数当百分比 ──
const monthlyRows = computed(() => {
  const values = monthlyInspection.value
  if (!Array.isArray(values) || values.length === 0) return []
  const labels = recentMonthLabels(values.length).map((ym) => `${Number(ym.slice(5))}月`)
  return toNormalizedBars(values, labels)
})
const monthlyPeak = computed(() => Math.round(safeMax(monthlyInspection.value.map((v) => Number(v) || 0))))
const monthlyTotal = computed(() =>
  (Array.isArray(monthlyInspection.value) ? monthlyInspection.value : []).reduce(
    (sum, v) => sum + (Number(v) || 0),
    0,
  ),
)
const warningBars = computed(() => toWarningTypeBars(warningTypes.value))

/** 同一份 region/count 不再画两遍：强度排序条 = 真实计数派生，正序取前 6 个区域。 */
const regionRows = computed(() => heatmap.value.slice(0, 6))

// ── AI 巡检报告图表：直接绑定真实接口字段（/api/analytics/inspection-report）。
//    后端 AnalyticsController 已返回 coverageTrend / stackedBars / modelF1 / matrix，
//    字段缺失时落为空态，绝不伪造曲线。
const inspCoverageTrend = computed(() => inspectionReport.value?.coverageTrend ?? null)
const inspStackedBars = computed(() => inspectionReport.value?.stackedBars ?? null)
const inspModelF1 = computed(() => {
  const m = inspectionReport.value?.modelF1
  if (!m) return null
  return [m.xgboost, m.lstm, m.yolo].filter(Array.isArray)
})
const inspMatrix = computed(() => inspectionReport.value?.matrix ?? null)

/** AI 综合分最高分（用于概览卡片显示）。 */
const aiOverallScore = computed(() => {
  if (aiList.value.length === 0) return null
  // ⚠️ 不写 Math.max(...arr.map(...))：AI 列表长度无上限时抛 RangeError。
  // 用 safeMax，O(1) 栈深度。
  return Math.round(safeMax(aiList.value.map((s) => s.riskScore ?? 0)))
})
/** AI 综合风险等级分布。 */
const aiLevelDistribution = computed(() => {
  const dist = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 }
  aiList.value.forEach((s) => {
    if (dist[s.riskLevel] != null) dist[s.riskLevel]++
  })
  return dist
})

/** 等级 → 图形色（只用于条形填充，文字一律 --c-text，避免莫兰迪色当正文对比度不足）。 */
function riskTone(level) {
  switch (level) {
    case 'CRITICAL':
    case '严重':
      return 'var(--c-danger)'
    case 'HIGH':
    case '高':
      return 'var(--c-warning)'
    case 'MEDIUM':
    case '中':
      return 'var(--chart-3)'
    default:
      return 'var(--c-brand)'
  }
}

async function loadData() {
  const skeletonStart = performance.now()
  loading.value = true
  loadError.value = ''
  try {
    const data = await dashboardApi.getAnalytics()
    hazardPoints.value = data.hazardPoints ?? []
    charts.value = data.charts ?? {}
  } catch (error) {
    console.warn('[AnalyticsPage] 统计数据加载失败:', error)
    hazardPoints.value = []
    charts.value = {}
    loadError.value = '分析数据加载失败：后端服务不可用或当前账号无权限'
  } finally {
    await waitForSkeleton(skeletonStart)
    loading.value = false
  }
  try {
    aiList.value = await dashboardApi.getAiComprehensiveAll()
  } catch (_) {
    aiList.value = []
  }
}

onMounted(() => {
  loadData()
  // 首页的"巡检完成率"卡片取自巡检报告接口；进入页面即预取，避免先显示占位再跳变
  loadInspectionReport()
})
</script>

<template>
  <!-- §13 视口锁定：Tab 条 / 指标带 / 主角图在不动层，唯一滚动层是 content-grid -->
  <div class="page-shell analytics-shell">
    <!-- 页面 Tab 切换（不动层） -->
    <div class="analytics-tab-bar">
      <button
        class="analytics-tab-btn"
        :class="{ active: !inspectionTabActive }"
        @click="inspectionTabActive = false"
      >AI 综合分析</button>
      <button
        class="analytics-tab-btn"
        :class="{ active: inspectionTabActive }"
        @click="inspectionTabActive = true; loadInspectionReport()"
      >AI 巡检报告</button>
    </div>

    <!-- AI 综合分析 Tab -->
    <template v-if="!inspectionTabActive">
      <div v-if="loading" class="dg-scroll analytics-loading" data-scroll="main">
        <AnalyticsSkeleton mode="analysis" />
      </div>
      <template v-else>
        <!-- 指标带：四联并成一条连续材质（M2 #1），不再 4 张平权卡 -->
        <div class="stats-grid stat-strip" data-tier="m2" aria-label="分析指标">
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-teal"></i>AI 整体风险评分</span>
            <strong class="stat-value">{{ aiOverallScore ?? '—' }}<small>/100</small></strong>
            <span class="stat-cell-note">综合分析 · {{ aiList.length }} 个灾害点</span>
          </div>
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-blue"></i>巡检覆盖率</span>
            <strong class="stat-value">{{ inspectionReport?.coverage ?? '—' }}<small>%</small></strong>
            <span class="stat-cell-note">{{ inspectionNote }}</span>
          </div>
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-red"></i>高分风险点</span>
            <strong class="stat-value">{{ aiLevelDistribution.CRITICAL + aiLevelDistribution.HIGH }}<small>个</small></strong>
            <span class="stat-cell-note">综合分 ≥ 60</span>
          </div>
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-yellow"></i>中风险点</span>
            <strong class="stat-value">{{ aiLevelDistribution.MEDIUM }}<small>个</small></strong>
            <span class="stat-cell-note">综合分 35–60</span>
          </div>
        </div>

        <!-- 主角图：近 7 个月预警触发。无 panel / 无 data-tier / 无材质，直接画在页面底色上 -->
        <HeroChart
          :series="riskSeries"
          title="近 7 个月预警触发"
          :summary="riskSummary"
          :aria-label="'近 7 个月预警触发数趋势'"
          value-suffix="起"
          :empty-text="loadError || '当前窗口无预警触发记录'"
        />

        <!-- 唯一滚动层：主 Tab 的全部明细 -->
        <div class="content-grid analytics-grid dg-scroll" data-scroll="main">
          <!-- M2 #2：AI 风险评分排行（本 Tab 唯一的明细材质卡） -->
          <section class="panel warning-panel analytics-panel" data-tier="m2">
            <div class="panel-header compact">
              <div>
                <h2>AI 风险评分排行</h2>
              </div>
              <button class="text-btn" type="button" @click="loadData">
                <RefreshCcw :size="15" />刷新
              </button>
            </div>
            <div class="analytics-block">
              <div class="mini-chart-header">
                <strong><ShieldAlert :size="16" /> 综合分 TOP 12</strong>
                <span>{{ aiList.length }} 个灾害点纳入评分</span>
              </div>
              <div v-if="aiList.length === 0" class="chart-empty">暂无 AI 评分数据</div>
              <div v-else class="ai-rank-bars">
                <div v-for="s in aiList.slice(0, 12)" :key="s.hazardCode" class="ai-rank-bar">
                  <span class="ai-rank-code">{{ s.hazardCode }}</span>
                  <div class="ai-bar-track">
                    <i
                      :style="{ width: `${Math.min(100, s.riskScore ?? 0)}%`, background: riskTone(s.riskLevel) }"
                    ></i>
                  </div>
                  <strong>{{ (s.riskScore ?? 0).toFixed(1) }}</strong>
                  <span class="ai-rank-label" :class="`lvl-${s.riskLevel?.toLowerCase()}`">
                    {{ s.riskLevel === 'CRITICAL' ? '极高' : s.riskLevel === 'HIGH' ? '高' : s.riskLevel === 'MEDIUM' ? '中' : '低' }}
                  </span>
                </div>
              </div>
            </div>
          </section>

          <!-- 去材质组：预警类型分布 -->
          <section class="panel system-panel is-group">
            <div class="panel-header compact">
              <div>
                <h2>预警类型分布</h2>
              </div>
              <span class="health-label"><i></i>按等级计数</span>
            </div>
            <div class="analytics-block">
              <div class="mini-chart-header">
                <strong><PieChart :size="16" />当前未关闭预警</strong>
                <span>条数 · 条形按峰值归一</span>
              </div>
              <div v-if="warningBars.length === 0" class="chart-empty">暂无预警记录</div>
              <div v-else class="pie-list">
                <div v-for="item in warningBars" :key="item.label" class="pie-item">
                  <span>{{ item.label }}</span>
                  <div class="pie-track"><i :style="{ width: `${item.pct}%`, background: item.color }"></i></div>
                  <strong>{{ item.value }}<small>起</small></strong>
                </div>
              </div>
            </div>
          </section>

          <!-- 去材质组：月度巡检完成数（原「月度巡检趋势」线轨把条数当高度，已改为归一条形） -->
          <section class="panel warning-panel is-group">
            <div class="panel-header compact">
              <div>
                <h2>月度巡检完成数</h2>
              </div>
              <span class="health-label">峰值 {{ monthlyPeak }} 项 · 合计 {{ monthlyTotal }} 项</span>
            </div>
            <div class="analytics-block">
              <div class="mini-chart-header">
                <strong><BarChart3 :size="16" />近 12 个月已完成任务</strong>
                <span>条数 · 条形按峰值归一</span>
              </div>
              <div v-if="monthlyRows.length === 0 || monthlyPeak === 0" class="chart-empty">
                近 12 个月无已完成巡检任务
              </div>
              <div v-else class="bar-chart thin-chart">
                <div
                  v-for="row in monthlyRows"
                  :key="row.label"
                  class="bar-item"
                  :title="`${row.label} · ${row.value} 项`"
                >
                  <i :style="{ height: `${row.pct}%` }"></i>
                  <span>{{ row.label }}</span>
                </div>
              </div>
            </div>
          </section>

          <!-- 去材质组：区域风险热力（强度条 + 关联隐患点，同一份数据的两种读法） -->
          <section class="panel system-panel is-group">
            <div class="panel-header compact">
              <div>
                <h2>区域风险热力</h2>
              </div>
              <span class="health-label"><i></i>{{ regionRows.length }} 个区域</span>
            </div>
            <div class="analytics-block">
              <div class="mini-chart-header">
                <strong><Gauge :size="16" />区域风险强度</strong>
                <span>高强度 30 分 / 关注 15 分 / 基础 1 分</span>
              </div>
              <div v-if="regionRows.length === 0" class="chart-empty">暂无区域风险数据</div>
              <div v-else class="heatmap-rows">
                <div v-for="item in regionRows" :key="item.region" class="heatmap-row">
                  <strong>{{ item.region }}</strong>
                  <div class="pie-track"><i :style="{ width: `${item.intensity}%` }"></i></div>
                  <span class="heatmap-row__risk">{{ item.risk }}</span>
                  <strong>{{ item.intensity }}</strong>
                </div>
              </div>

              <div class="mini-chart-header heatmap-sublist">
                <strong><AlertTriangle :size="16" />关联隐患点</strong>
                <span>{{ hazardPoints.length }} 处</span>
              </div>
              <div v-if="hazardPoints.length === 0" class="chart-empty">暂无隐患点</div>
              <div v-else class="warning-list">
                <article
                  v-for="point in hazardPoints"
                  :key="point.id"
                  class="warning-item"
                  @click="router.push(`/dashboard/hazards/${point.id}`)"
                >
                  <div class="warning-symbol" :class="point.level === '高风险' ? 'orange' : point.level === '关注' ? 'yellow' : 'blue'">{{ point.id }}</div>
                  <div class="warning-body">
                    <div class="warning-title"><strong>{{ point.owner }}</strong><span>{{ point.level }}</span></div>
                    <p>{{ point.name }}</p>
                  </div>
                </article>
              </div>
            </div>
          </section>
        </div>
      </template>
    </template>

    <!-- ========== AI 巡检报告 Tab ========== -->
    <template v-if="inspectionTabActive">
      <div v-if="inspectionLoading && !inspectionReport" class="dg-scroll analytics-loading" data-scroll="main">
        <AnalyticsSkeleton mode="inspection" />
      </div>
      <div v-else class="inspection-report dg-scroll" data-scroll="main">
        <!-- 数据来源标注：后端未接入真实巡检统计时必须明确告知，避免误当真实运营指标 -->
        <p v-if="inspectionSynthetic" class="data-source-note">
          当前为演示数据：后端尚未接入真实巡检统计，以下指标按查询参数模拟生成，请勿用于真实考核。
        </p>
        <!-- KPI：四联并成一条连续材质（M2 #3，仅本 Tab 可见） -->
        <div class="stats-grid stat-strip inspection-kpi" data-tier="m2" aria-label="巡检报告指标">
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-teal"></i>巡检覆盖率</span>
            <strong class="stat-value">{{ inspectionReport?.coverage ?? '—' }}<small>%</small></strong>
            <span class="stat-cell-note">{{ inspectionDays === '7' ? '近 7 天' : inspectionDays === '30' ? '近 30 天' : inspectionDays === '90' ? '近 90 天' : '自定义区间' }}</span>
          </div>
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-red"></i>发现事件数</span>
            <strong class="stat-value">{{ inspectionReport?.discoveredEvents ?? '—' }}<small>起</small></strong>
          </div>
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-blue"></i>误报率</span>
            <strong class="stat-value">{{ inspectionReport?.falsePositiveRate ?? '—' }}<small>%</small></strong>
          </div>
          <div class="stat-cell">
            <span class="stat-cell-head"><i class="kpi-dot is-yellow"></i>漏报率</span>
            <strong class="stat-value">{{ inspectionReport?.missRate ?? '—' }}<small>%</small></strong>
          </div>
        </div>

        <!-- 主体两栏 -->
        <div class="inspection-body">
          <!-- 左：时间筛选（sticky，滚动时保持在视口内） -->
          <aside class="inspection-filter">
            <h3>时间范围</h3>
            <div class="filter-days-btns">
              <button
                v-for="d in [7, 30, 90]"
                :key="d"
                class="filter-days-btn"
                :class="{ active: inspectionDays === String(d) }"
                @click="inspectionDays = String(d); loadInspectionReport()"
              >最近 {{ d }} 天</button>
              <button
                class="filter-days-btn"
                :class="{ active: inspectionDays === 'custom' }"
                @click="inspectionDays = 'custom'"
              >自定义</button>
            </div>
            <template v-if="inspectionDays === 'custom'">
              <label class="date-range-label">
                开始日期
                <input type="date" v-model="inspectionCustomFrom" @change="loadInspectionReport" />
              </label>
              <label class="date-range-label">
                结束日期
                <input type="date" v-model="inspectionCustomTo" @change="loadInspectionReport" />
              </label>
            </template>
          </aside>

          <!-- 右：4 个图表 -->
          <div class="inspection-charts">
            <div class="inspection-chart-grid">
              <div class="insp-chart-card">
                <div class="insp-chart-header">
                  <strong>巡检覆盖率趋势</strong>
                  <span class="insp-chart-meta">折线图</span>
                </div>
                <div class="insp-chart-placeholder line-chart-placeholder">
                  <div v-if="inspCoverageTrend" class="insp-line-rail">
                    <div
                      v-for="(v, i) in inspCoverageTrend"
                      :key="i"
                      class="insp-line-node"
                      :style="{ left: `${(i / Math.max(inspCoverageTrend.length - 1, 1)) * 100}%`, bottom: `${v}%` }"
                    >
                      <b></b>
                    </div>
                    <div class="insp-line-path"></div>
                  </div>
                  <div v-else class="insp-chart-empty">暂无覆盖率趋势数据</div>
                </div>
              </div>
              <div class="insp-chart-card">
                <div class="insp-chart-header">
                  <strong>误报 / 漏报堆叠柱</strong>
                  <span class="insp-chart-meta">堆叠柱图</span>
                </div>
                <div class="insp-chart-placeholder bar-chart-placeholder">
                  <div v-if="inspStackedBars" class="insp-stacked-bars">
                    <div
                      v-for="(row, i) in inspStackedBars"
                      :key="i"
                      class="insp-stacked-bar"
                    >
                      <div class="insp-bar-seg" :style="{ height: `${row.fp * 4}%`, background: '#d9c040' }"></div>
                      <div class="insp-bar-seg" :style="{ height: `${row.miss * 4}%`, background: '#e06060' }"></div>
                    </div>
                  </div>
                  <div v-else class="insp-chart-empty">暂无误报 / 漏报数据</div>
                  <div class="insp-bar-legend">
                    <span class="leg-dot leg-dot--warn"></span>误报
                    <span class="leg-dot leg-dot--danger"></span>漏报
                  </div>
                </div>
              </div>
              <div class="insp-chart-card">
                <div class="insp-chart-header">
                  <strong>模型性能趋势（多模型 F1）</strong>
                  <span class="insp-chart-meta">多线折线图</span>
                </div>
                <div class="insp-chart-placeholder multi-line-placeholder">
                  <div v-if="inspModelF1" class="insp-multi-lines">
                    <div
                      v-for="(series, si) in inspModelF1"
                      :key="si"
                      class="insp-series-line"
                      :style="{ '--series-color': si === 0 ? '#6f9e7f' : si === 1 ? '#d9c040' : '#e06060' }"
                    >
                      <div
                        v-for="(v, i) in series"
                        :key="i"
                        class="insp-dot"
                        :style="{ left: `${(i / Math.max(series.length - 1, 1)) * 100}%`, bottom: `${v * 100}%` }"
                      ></div>
                    </div>
                  </div>
                  <div v-else class="insp-chart-empty">暂无模型性能数据</div>
                  <div class="insp-bar-legend">
                    <span class="leg-dot leg-dot--brand"></span>XGBoost Fusion
                    <span class="leg-dot leg-dot--warn"></span>LSTM
                    <span class="leg-dot leg-dot--danger"></span>YOLO
                  </div>
                </div>
              </div>
              <div class="insp-chart-card">
                <div class="insp-chart-header">
                  <strong>一致性矩阵（混淆矩阵 3x3）</strong>
                  <span class="insp-chart-meta">网格矩阵</span>
                </div>
                <div class="insp-chart-placeholder matrix-placeholder">
                  <div v-if="inspMatrix" class="insp-matrix">
                    <div
                      v-for="(cell, i) in inspMatrix"
                      :key="i"
                      class="insp-matrix-row"
                    >
                      <span
                        v-for="(val, j) in cell"
                        :key="j"
                        class="insp-matrix-cell"
                        :style="{ background: `color-mix(in srgb, var(--c-brand) ${val * 0.8}%, transparent)`, color: val > 70 ? 'var(--c-on-brand)' : 'var(--c-text)' }"
                      >{{ val }}</span>
                    </div>
                  </div>
                  <div v-else class="insp-chart-empty">暂无一致性矩阵数据</div>
                  <div class="insp-matrix-labels">
                    <span></span><span>预测低</span><span>预测中</span><span>预测高</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部导出按钮（sticky 到滚动层底部） -->
        <div class="inspection-export-bar">
          <button class="primary-btn" @click="exportInspectionPDF">导出 PDF（浏览器打印）</button>
          <button class="secondary-btn" @click="exportInspectionExcel">导出 Excel（CSV）</button>
          <span v-if="inspectionLoading" class="export-hint"><Loader2 :size="13" class="spin" />加载中…</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* ═══ §13 视口锁定：Tab 条 / 指标带 / 主角图不动，content-grid 是唯一滚动层 ═══ */
.page-shell {
  display: flex;
  flex: 1;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
  overflow: hidden;

  /* 高度容器：主角图档位与矮屏降级都按可用高度判定（与设备页同一口径） */
  container-type: size;
  container-name: page;
}

.analytics-tab-bar {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  width: fit-content;
  margin-bottom: var(--space-md);
  padding: 4px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
}

.page-shell > .stat-strip,
.page-shell > .hero-chart {
  flex: 0 0 auto;
}

.page-shell > .hero-chart {
  margin-bottom: var(--space-sm, 12px);
}

/* 唯一滚动层：两列明细整块滚动，卡内不再各自 overflow（避免第二个滚动容器） */
.page-shell > .content-grid.dg-scroll {
  flex: 1 1 auto;
  align-content: start;
  overflow: hidden auto;
  min-block-size: var(--stack-gutter, 240px);

  /* §13.6：基准双列由本页声明，单列只在可用宽度不足时出现（容器查询） */
  grid-template-columns: minmax(0, 1.65fr) minmax(280px, 0.85fr);

  /* 行为 max-content：默认 auto 行在有确定高度的网格里会被按比例压扁，
     结果「AI 排行卡」内容 242px 被塞进 201px 的格子并裁掉 41px（1440 实测）。
     明细块高度必须由内容决定，纵向溢出交给滚动层。 */
  grid-auto-rows: max-content;
  container-type: inline-size;
  container-name: content;
}

@container page (width < 660px) {
  .page-shell > .content-grid.dg-scroll {
    grid-template-columns: 1fr;
  }
}

.analytics-loading,
.inspection-report {
  flex: 1 1 auto;
  min-block-size: var(--stack-gutter, 240px);
  overflow: hidden auto;
}

.analytics-loading {
  padding: 4px;
}

/* 指标带：与设备页/预警页同一材质口径（连续一条、四格、1px 竖分隔） */
.stat-strip {
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  min-height: 60px;
  padding: 20px 24px;
  background: var(--c-surface);
  border: 1px solid var(--c-border-2);
  border-radius: var(--radius-container, 20px);
}

.stat-cell {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 24px;
  border-left: 1px solid var(--c-border-2);
}

.stat-cell:first-child {
  padding-left: 0;
  border-left: 0;
}

.stat-cell-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.kpi-dot {
  width: 6px;
  height: 6px;
  background: currentcolor;
  border-radius: 50%;
}

.kpi-dot.is-teal {
  color: var(--c-brand);
}

.kpi-dot.is-blue {
  color: var(--chart-3);
}

.kpi-dot.is-red {
  color: var(--c-danger-ink);
}

.kpi-dot.is-yellow {
  color: var(--c-warning-ink);
}

.stat-value {
  color: var(--c-ink-1);
  font-size: 26px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1.1;
}

.stat-value small {
  margin-left: 3px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  font-weight: 500;
}

.stat-cell-note {
  color: var(--c-text-3-ink);
  font-size: 11px;
}

/* ═══ 材质卡与去材质组 ═══ */
.analytics-panel {
  display: flex;
  flex-direction: column;
  min-block-size: 0;
}

.analytics-panel .panel-header.compact {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky, 20);
  flex: 0 0 auto;
  background: var(--c-surface);
}

/* 去材质组：材质两态都清掉（.is-group 的全局重置只在 glass 皮肤内，这里补齐非玻璃态） */
.system-panel.is-group,
.warning-panel.is-group {
  min-block-size: 0;
  padding: 0; /* 用 analytics-block 的内边距对齐，避免区头与内容左右错位 */
  overflow: visible;
  background: none;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.system-panel.is-group .panel-header,
.warning-panel.is-group .panel-header {
  padding: 0 0 var(--space-sm);
}

.system-panel.is-group h2,
.warning-panel.is-group h2 {
  color: var(--c-ink-1);
  font-size: 20px;
  font-weight: 600;
}

.analytics-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 20px 18px;
}

.mini-chart-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 2px;
}

.mini-chart-header strong {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--c-ink-1);
  font-size: 13px;
}

.mini-chart-header span {
  color: var(--c-text-3-ink);
  font-size: 11px;
}

.heatmap-sublist {
  margin-top: var(--space-sm);
  padding-top: var(--space-sm);
  border-top: 1px solid var(--c-border-2);
}

.chart-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 88px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  border: 1px dashed var(--c-brand-soft);
  border-radius: var(--r-sm);
}

/* 排行条 */
.ai-rank-bars {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ai-rank-bar {
  display: grid;
  grid-template-columns: 90px 1fr 56px 40px;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--c-text);
}

.ai-rank-code {
  color: var(--c-text);
  font-family: "JetBrains Mono", monospace;
  font-weight: 600;
}

.ai-bar-track {
  position: relative;
  height: 14px;
  overflow: hidden;
  background: var(--c-brand-mist);
  border-radius: var(--r-sm);
}

.ai-bar-track i {
  display: block;
  height: 100%;
  border-radius: var(--r-sm);
  transition: width 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}

.ai-rank-bar strong {
  font-family: "JetBrains Mono", monospace;
  text-align: right;
}

.ai-rank-label {
  padding: 2px 8px;
  border-radius: var(--r-sm);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
}

.ai-rank-label.lvl-critical {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.ai-rank-label.lvl-high {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.ai-rank-label.lvl-medium {
  background: var(--c-surface-2);
  color: var(--c-text-3-ink);
}

.ai-rank-label.lvl-low {
  background: var(--c-brand-mist);
  color: var(--c-brand-hover);
}

/* 构成条（预警类型 / 区域强度） */
.pie-list,
.heatmap-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pie-item,
.heatmap-row {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) 48px;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--c-text);
}

.heatmap-row {
  grid-template-columns: 88px minmax(0, 1fr) 32px 40px;
}

.pie-item strong,
.heatmap-row strong {
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.pie-item strong small {
  margin-left: 2px;
  color: var(--c-text-3-ink);
  font-size: 10px;
}

.pie-track {
  height: 8px;
  overflow: hidden;
  background: var(--chart-grid);
  border-radius: 4px;
}

.pie-track i {
  display: block;
  height: 100%;
  background: var(--chart-1);
  border-radius: 4px;
}

.heatmap-row__risk {
  color: var(--c-text-3-ink);
  font-size: 11px;
  text-align: center;
}

/* 12 个月柱：高度按峰值归一，底部标月份、顶部读真实条数 */
.thin-chart {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 4px;
  align-items: end;
  height: 116px;
}

.thin-chart .bar-item {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  height: 100%;
  min-width: 0;
}

.thin-chart .bar-item i {
  align-self: end;
  width: 100%;
  min-height: 2px;
  background: var(--chart-1);
  border-radius: 3px 3px 0 0;
}

.thin-chart .bar-item span {
  overflow: hidden;
  color: var(--c-text-3-ink);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 隐患点列表 */
.warning-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.warning-item {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid var(--c-border-2);
  cursor: pointer;
}

.warning-item:last-child {
  border-bottom: 0;
}

.warning-symbol {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 44px;
  height: 26px;
  color: var(--c-on-brand);
  font-family: "JetBrains Mono", monospace;
  font-size: 11px;
  border-radius: var(--r-sm);
  background: var(--c-brand);
}

.warning-symbol.orange {
  background: var(--c-warning);
  color: var(--c-warning-ink);
}

.warning-symbol.yellow {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.warning-symbol.blue {
  background: var(--chart-3);
}

.warning-body {
  min-width: 0;
}

.warning-title {
  display: flex;
  gap: 8px;
  align-items: baseline;
  color: var(--c-text);
  font-size: 12px;
}

.warning-body p {
  margin: 2px 0 0;
  overflow: hidden;
  color: var(--c-text-3-ink);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ═══ AI 巡检报告 Tab ═══ */
.data-source-note {
  margin: 0 0 14px;
  padding: 10px 14px;
  color: var(--c-warning-ink-deep, #8a4a05);
  background: var(--c-warning-light, #fdf3e3);
  border: 1px solid var(--c-warning, #d4b48b);
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
}

.inspection-kpi {
  margin-bottom: 14px;
}

.inspection-body {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 14px;
  margin-bottom: 14px;
}

.inspection-filter {
  position: sticky;
  top: 0;
  align-self: start;
  padding: 16px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
}

.inspection-filter h3 {
  margin: 0 0 12px;
  color: var(--c-text);
  font-size: 13px;
}

.filter-days-btns {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.filter-days-btn {
  padding: 8px 12px;
  color: var(--c-text);
  font-size: 12px;
  text-align: left;
  background: var(--c-surface);
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  cursor: pointer;
  transition:
    background 0.15s,
    border-color 0.15s,
    color 0.15s;
}

.filter-days-btn.active {
  color: var(--c-brand);
  font-weight: 600;
  background: var(--c-brand-mist);
  border-color: var(--c-brand);
}

.date-range-label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 10px;
  color: var(--c-brand-deep);
  font-size: 11px;
  font-weight: 600;
}

.date-range-label input {
  padding: 7px 10px;
  font-size: 12px;
  background: var(--c-surface-2);
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
}

.inspection-charts {
  min-width: 0;
}

.inspection-chart-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.insp-chart-card {
  padding: 16px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
}

.insp-chart-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.insp-chart-header strong {
  color: var(--c-text);
  font-size: 13px;
}

.insp-chart-meta {
  color: var(--c-text-2);
  font-size: 10px;
}

.insp-chart-placeholder {
  height: 160px;
  border-radius: var(--r-md);
  background: var(--c-border-2);
}

.line-chart-placeholder {
  padding: 16px;
}

.insp-line-rail {
  position: relative;
  height: 130px;
}

.insp-line-path {
  position: absolute;
  inset: 12px 0 28px;
  border-bottom: 2px solid var(--c-brand-tint);
  border-right: 2px solid transparent;
  border-left: 2px solid transparent;
}

.insp-line-node {
  position: absolute;
  display: grid;
  justify-items: center;
  transform: translateX(-50%);
}

.insp-line-node b {
  width: 8px;
  height: 8px;
  background: var(--c-brand);
  border-radius: 50%;
  box-shadow: var(--tech-ring-focus);
}

.bar-chart-placeholder {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
}

.insp-stacked-bars {
  display: flex;
  gap: 8px;
  align-items: flex-end;
  height: 110px;
}

.insp-stacked-bar {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  justify-content: flex-end;
  height: 100%;
}

.insp-bar-seg {
  width: 100%;
  border-radius: var(--r-xs) 4px 0 0;
  transition: height 0.3s;
}

.insp-bar-legend {
  display: flex;
  gap: 12px;
  align-items: center;
  color: var(--c-brand-deep);
  font-size: 11px;
}

.leg-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 4px;
  background: var(--c-text-3-ink);
  border-radius: 50%;
}

.multi-line-placeholder {
  position: relative;
  padding: 16px;
}

.insp-multi-lines {
  position: relative;
  height: 110px;
}

.insp-series-line {
  position: absolute;
  inset: 0;
}

.insp-dot {
  position: absolute;
  width: 7px;
  height: 7px;
  background: var(--series-color);
  border-radius: 50%;
  box-shadow: 0 0 0 2px rgb(0 0 0 / 8%);
  transform: translate(-50%, 50%);
}

.matrix-placeholder {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: center;
  padding: 16px;
}

.insp-matrix {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.insp-matrix-row {
  display: flex;
  gap: 4px;
}

.insp-matrix-cell {
  display: grid;
  width: 54px;
  height: 36px;
  place-items: center;
  border-radius: var(--r-sm);
  font-size: 12px;
  font-weight: 600;
  transition: background 0.3s;
}

.insp-matrix-labels {
  display: flex;
  gap: 4px;
  color: var(--c-text-2);
  font-size: 9px;
}

.insp-matrix-labels span:not(:first-child) {
  width: 54px;
  text-align: center;
}

/* 巡检报告图表：真实数据缺失时的诚实空态（替代原先的硬编码兜底曲线） */
.insp-chart-empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  height: 110px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  border: 1px dashed var(--c-brand-soft);
  border-radius: var(--r-sm);
}

.inspection-export-bar {
  position: sticky;
  bottom: 0;
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 14px 16px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
}

.export-hint {
  display: flex;
  gap: 5px;
  align-items: center;
  color: var(--c-text-2);
  font-size: 11px;
}

/* 设计令牌收尾：模板静态色内联样式 → 类 */
.leg-dot--warn {
  background: var(--c-warning-strong);
}

.leg-dot--danger {
  background: var(--c-danger);
}

.leg-dot--brand {
  background: var(--c-brand);
}

/* §13.6 窄屏解锁：整页滚动，卡内不再滚动 */
@media (width <= 900px) {
  .page-shell,
  .page-shell > .content-grid.dg-scroll,
  .analytics-loading,
  .inspection-report {
    block-size: auto;
    min-block-size: 0;
    overflow: visible;
  }

  .page-shell {
    flex: 0 0 auto;
    min-block-size: 100dvh;
  }

  .page-shell > .content-grid.dg-scroll {
    flex: 0 0 auto;
    grid-template-columns: 1fr;
  }

  .analytics-panel .panel-header.compact,
  .inspection-filter,
  .inspection-export-bar {
    position: static;
  }

  .inspection-body,
  .inspection-chart-grid {
    grid-template-columns: 1fr;
  }
}
</style>
