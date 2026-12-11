<script setup>
/**
 * 主角图形统一入口（规范 §13.8，2026-12-12）。
 *
 * 页面只负责给数据和 aria-label，**形态由数据量级在运行时决定**：
 * 同一份代码，5 个灾害点时画分类条，96 台设备时画热力矩阵，没有上报时走空态。
 * 判定表在 `utils/heroForm.js`（常量表 + 单测），组件只做渲染。
 *
 * 形态：
 *   empty  空态（全零不画 0 线）
 *   single 单值 + 文字
 *   bar    分类条
 *   step   阶梯趋势（稀疏序列，禁止平滑）
 *   trend  平滑趋势（稠密序列）
 *   heat   二维热力（分类 ≥3 且时间桶 ≥12 且格子 ≥8px）
 *
 * 2026-12-12 heat 判据改写：不再用「点位 ≥20」这种与画布无关的阈值，
 * 而是**先在当前宽高上量格子**——8px 以下读不清就按 6h/12h 聚合时间轴，
 * 绝不截断（少一段时间的图比小格子更容易骗人）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId } from 'vue'
import {
  HERO_FORM,
  aggregateSeries,
  buildCategoryBars,
  buildHeatMatrix,
  buildTrendGeometry,
  measureHeatGrid,
  profileSeries,
  resolveHeatAggregation,
  resolveHeroScale,
  selectHeroForm,
} from '../../utils/heroForm.js'

const props = defineProps({
  /** 归一化序列：`[{ label, value, category? }]`，label 按时间/空间顺序传入。 */
  series: { type: Array, required: true },
  /** 无障碍名称；图表本身没有可读文本，必须由这里提供。 */
  ariaLabel: { type: String, required: true },
  /** 左上角标题（内容，不参与形态判定）。 */
  title: { type: String, default: '' },
  /** 右上角摘要（内容，不参与形态判定）。 */
  summary: { type: String, default: '' },
  /** 空态文案。 */
  emptyText: { type: String, default: '当前窗口无上报数据' },
  /** 数值后缀（`%` / `起`），同时用于判定百分比轴。 */
  valueSuffix: { type: String, default: '' },
})

const gradientId = `hero-area-${useId().replace(/[^\w-]/g, '')}`

/**
 * 主角区实测尺寸。热力要按像素判可读性，就必须知道这块画布到底多宽多高；
 * 用 ResizeObserver 而不是窗口 resize：容器受列布局 / 容器查询影响，未必跟窗口同步。
 */
const hostRef = ref(null)
const box = reactive({ width: 0, height: 0 })
let observer = null

function measure() {
  const el = hostRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const width = Math.round(rect.width)
  const height = Math.round(rect.height)
  // ResizeObserver 回调里改样式会再触发回调：只在真的变了才写，避免抖动
  if (Math.abs(width - box.width) > 1) box.width = width
  if (Math.abs(height - box.height) > 1) box.height = height
}

onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && hostRef.value) {
    observer = new ResizeObserver(measure)
    observer.observe(hostRef.value)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})

const rawProfile = computed(() => profileSeries(props.series))

/** 只有「多分类 + 足够时间桶」才值得考虑热力；其余形态与像素无关。 */
const heatCandidate = computed(
  () => rawProfile.value.categoryCount >= 3 && rawProfile.value.pointCount >= 12,
)

/** 列数超出画布能容纳的上限时，按 6h / 12h 聚合（不截断）。 */
const aggregation = computed(() =>
  heatCandidate.value && box.width > 0
    ? resolveHeatAggregation(rawProfile.value.pointCount, box.width)
    : { stepHours: null, columns: rawProfile.value.pointCount, cap: 0 },
)

const renderedSeries = computed(() =>
  aggregation.value.stepHours ? aggregateSeries(props.series, aggregation.value.stepHours) : props.series,
)

const profile = computed(() => profileSeries(renderedSeries.value))

/** 量格子：宽高都 ≥8px 才认定热力可读，否则退回分类条。 */
const metrics = computed(() =>
  measureHeatGrid(profile.value, { width: box.width, height: Math.max(0, box.height - 52) }),
)

const baseForm = computed(() => selectHeroForm(profile.value, metrics.value))
/** 二维降级：形态 × 高度档位 + 折叠策略（点数稀疏时折叠 / 换形态） */
const scale = computed(() => resolveHeroScale(baseForm.value, profile.value))
const form = computed(() => scale.value.form)
const tier = computed(() => scale.value.tier)
const collapse = computed(() => scale.value.collapse)
const isPercent = computed(() => props.valueSuffix === '%')
/** 聚合口径写进标题，避免「格子里是什么时间段」靠猜。 */
const aggregateNote = computed(() =>
  aggregation.value.stepHours ? `按 ${aggregation.value.stepHours} 小时聚合` : '',
)

const geometry = computed(() => {
  if (form.value !== HERO_FORM.STEP && form.value !== HERO_FORM.TREND) return null
  const values = profile.value.totals
  if (!values.length) return null
  const domain = isPercent.value
    ? { min: Math.max(0, Math.floor((Math.min(...values) - 2) / 5) * 5), max: 100 }
    : { min: 0, max: Math.max(1, profile.value.peak) }
  return buildTrendGeometry(profile.value, { step: form.value === HERO_FORM.STEP, domain })
})

const bars = computed(() => {
  if (form.value !== HERO_FORM.BAR) return []
  const all = buildCategoryBars(profile.value)
  if (collapse.value !== 'top3') return all
  // top3 + 其他：分类太多时只保留前 3，其余合并，避免条形图变成一长串读不懂
  if (all.length <= 4) return all
  const top = all.slice(0, 3)
  const rest = all.slice(3).reduce((sum, r) => sum + r.value, 0)
  return rest > 0 ? [...top, { label: '其他', value: rest, pct: Math.round((rest / Math.max(1, all[0].value)) * 100) }] : top
})

const heat = computed(() => {
  if (form.value !== HERO_FORM.HEAT) return null
  // 列数已在 renderedSeries 阶段聚合成画布放得下的粒度，这里不再做任何裁剪
  return buildHeatMatrix(profile.value)
})
/** 热力横轴：最多 6 个刻度，避免 24 个「09:00」挤成一条黑线。 */
const heatTicks = computed(() => {
  const columns = heat.value?.columns ?? []
  const every = Math.max(1, Math.ceil(columns.length / 6))
  return columns.map((label, index) => ({ label, index })).filter((t) => t.index % every === 0)
})
</script>

<template>
  <section ref="hostRef" class="hero-chart" :data-hero-form="form" :data-hero-tier="tier" :aria-label="ariaLabel">
    <div class="hero-chart-head">
      <strong>{{ title }}</strong>
      <span v-if="form === HERO_FORM.EMPTY">{{ emptyText }}</span>
      <span v-else-if="summary"
        >{{ summary }}<template v-if="aggregateNote"> · {{ aggregateNote }}</template></span
      >
    </div>

    <p v-if="form === HERO_FORM.EMPTY" class="hero-chart-note" role="status">{{ emptyText }}</p>

    <div v-else-if="form === HERO_FORM.SINGLE" class="hero-single" role="img" :aria-label="ariaLabel">
      <strong>{{ profile.total }}<i v-if="valueSuffix">{{ valueSuffix }}</i></strong>
      <span v-if="summary">{{ summary }}</span>
    </div>

    <div v-else-if="form === HERO_FORM.HEAT" class="hero-heat" role="img" :aria-label="ariaLabel">
      <div class="hero-heat-body" :style="{ '--hero-cols': heat.columns.length }">
        <div v-for="row in heat.rows" :key="row.label" class="hero-heat-row">
          <span class="hero-heat-rowlabel" aria-hidden="true">{{ row.label }}</span>
          <span
            v-for="cell in row.cells"
            :key="cell.label"
            class="hero-heat-cell"
            :style="{ '--heat-alpha': cell.alpha }"
            :title="`${cell.label} · ${cell.category} · ${cell.value}${valueSuffix}`"
            aria-hidden="true"
          />
        </div>
      </div>
      <div class="hero-heat-axis" :style="{ '--hero-cols': heat.columns.length }" aria-hidden="true">
        <span
          v-for="tick in heatTicks"
          :key="tick.label"
          class="hero-tick"
          :style="{ gridColumn: tick.index + 2 }"
          >{{ tick.label }}</span
        >
      </div>
    </div>

    <ul v-else-if="form === HERO_FORM.BAR" class="hero-bars" role="img" :aria-label="ariaLabel">
      <li v-for="row in bars" :key="row.label">
        <span class="hero-bar-label">{{ row.label }}</span>
        <span class="hero-bar-track" aria-hidden="true">
          <span class="hero-bar-fill" :style="{ width: `${row.pct}%` }" />
        </span>
        <span class="hero-bar-value">{{ row.value }}{{ valueSuffix }}</span>
      </li>
    </ul>

    <svg
      v-else-if="geometry"
      class="hero-chart-svg"
      viewBox="0 0 1200 220"
      preserveAspectRatio="none"
      role="img"
      :aria-label="ariaLabel"
    >
      <defs>
        <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" class="hero-area-stop" />
          <stop offset="100%" class="hero-area-stop-end" />
        </linearGradient>
      </defs>
      <path class="hero-area" :d="geometry.area" :fill="`url(#${gradientId})`" />
      <polyline
        :points="geometry.line"
        fill="none"
        stroke="var(--chart-1)"
        stroke-width="var(--chart-line-w)"
        stroke-linejoin="round"
      />
      <text
        v-for="tick in geometry.yTicks"
        :key="`y-${tick.label}`"
        class="hero-tick"
        x="38"
        :y="tick.y + 4"
        text-anchor="end"
        >{{ tick.label }}</text
      >
      <text
        v-for="tick in geometry.xTicks"
        :key="`x-${tick.label}`"
        class="hero-tick"
        :x="tick.x"
        y="205"
        text-anchor="middle"
        >{{ tick.label }}</text
      >
    </svg>
  </section>
</template>

<style scoped>
.hero-chart[data-hero-form='empty'] {
  height: auto;
}

/* 稀疏趋势（<80 点）→ 48px sparkline：不占满主角区，只给一条迷你走势。
   注意这里连**容器高度**一起收：只把 svg 压到 48px、容器还留 200px，
   会得到「顶部一条线 + 下面一大片空白」（1366/1440 实测），比铺满更难看。 */
.hero-chart[data-hero-tier='sparkline'] {
  height: auto;
  margin-bottom: var(--space-sm);
}

.hero-chart[data-hero-tier='sparkline'] .hero-chart-svg {
  height: 48px;
}

/* 折线描边走 CSS 而不是 presentation attribute：`stroke="var(--chart-1)"`
   这种写在属性里的变量在 Chrome 里不生效（computed 为 none），
   结果是只看到面积块的边、看不到线；放到样式里才吃得到主题令牌。 */
.hero-chart-svg polyline {
  stroke: var(--chart-1);
  stroke-width: var(--chart-line-w);
}

/* 折叠档（heat 近6h / bar top3）时高度收窄，给列表留出空间。
   用 min() 而不是写死 132px：矮屏下全局 --hero-h 已降到 132px，
   写死会把 4 行条形重新塞回 132px 与标题抢高度（1366×768 实测重叠）。 */
.hero-chart[data-hero-tier='compact'] .hero-heat,
.hero-chart[data-hero-tier='compact'] .hero-bars {
  height: min(132px, calc(var(--hero-h, 200px) - 30px));
}

.hero-single {
  display: flex;
  align-items: baseline;
  gap: var(--space-sm);
  padding-block: var(--space-md);
}

.hero-single strong {
  color: var(--c-ink-1);
  font-size: 40px;
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-semibold, 600);
  line-height: 1;
}

.hero-single i {
  margin-left: 4px;
  color: var(--chart-axis-label);
  font-size: 14px;
  font-style: normal;
}

.hero-single span {
  color: var(--chart-axis-label);
  font-size: 12px;
}

.hero-heat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: calc(var(--hero-h, 200px) - 30px);
}

.hero-heat-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-height: 0;
}

.hero-heat-row {
  display: grid;
  flex: 1;
  grid-template-columns: 76px repeat(var(--hero-cols), minmax(2px, 1fr));
  gap: 2px;
  min-height: 0;
}

.hero-heat-rowlabel {
  overflow: hidden;
  color: var(--chart-axis-label);
  font-size: 11px;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hero-heat-cell {
  background: color-mix(in srgb, var(--chart-1) calc(var(--heat-alpha) * 100%), transparent);
  border-radius: 2px;
}

.hero-heat-axis {
  display: grid;
  grid-template-columns: 76px repeat(var(--hero-cols), minmax(2px, 1fr));
  gap: 2px;
}

.hero-bars {
  display: flex;
  flex-direction: column;
  gap: var(--space-2xs, 6px);
  height: calc(var(--hero-h, 200px) - 30px);
  margin: 0;
  padding: 0;
  list-style: none;
}

.hero-bars li {
  display: grid;
  flex: 1;
  grid-template-columns: 96px minmax(0, 1fr) 56px;
  align-items: center;
  gap: var(--space-sm);
  min-height: 0;
}

.hero-bar-label {
  overflow: hidden;
  color: var(--c-ink-2);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hero-bar-track {
  height: 8px;
  background: var(--chart-grid);
  border-radius: 4px;
}

.hero-bar-fill {
  display: block;
  height: 100%;
  background: var(--chart-1);
  border-radius: 4px;
}

.hero-bar-value {
  color: var(--chart-axis-label);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

/*
 * 矮屏收紧：只对「单序列折线」去掉面积与刻度（48px 趋势条）。
 * bar / heat 是多行图形，矮屏改由 styles.css 保底 132px 而非隐藏标签——
 * 隐藏标签会让 4 行条形只剩色块，等于把可读性问题藏进 CSS 里。
 */
@container page (height < 700px) {
  .hero-chart[data-hero-form='trend'] .hero-area,
  .hero-chart[data-hero-form='step'] .hero-area,
  .hero-chart[data-hero-form='trend'] .hero-tick,
  .hero-chart[data-hero-form='step'] .hero-tick {
    display: none;
  }
}
</style>
