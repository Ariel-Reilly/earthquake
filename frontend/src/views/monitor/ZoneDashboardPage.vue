<template>
  <!-- 03 区域专项（v7 设计稿 + 真实灾害点 / 区域趋势 / 任务数据） -->
  <div class="v7page">
    <div class="stage" style="gap:14px">
      <div class="ph">
        <div>
          <h1>区域专项</h1>
          <p>{{ regionRows.length }} 个区县　·　监测点 {{ hazards.length }}　·　指数按 AI 综合风险分归算　·　更新时间 {{ updatedText }}</p>
        </div>
        <div class="sp"></div>
        <div class="seg">
          <span class="on">风险专题</span>
          <span @click="go('/dashboard/zone?tab=compare')">时相对比</span>
          <span @click="go('/dashboard/zone?tab=analytics')">历史回溯</span>
        </div>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <!-- 单一工作面：排行 / 热力矩阵与区县下钻 / 权重与专项 -->
      <div class="panel" style="flex:1;min-height:0;display:grid;grid-template-columns:268px 1fr 272px;gap:0;overflow:hidden">
        <!-- 左：区县排行 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line)">
          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 18px;border-bottom:1px solid var(--line)">
            <b style="font-size:13px;font-weight:600">区县风险排行</b><span style="font-size:11.5px;color:var(--ink3)">按综合指数</span>
          </div>
          <div class="scrolly" style="flex:1;min-height:0">
            <div v-if="!regionRows.length" class="v7empty" style="min-height:180px"><b>暂无监测点位数据</b></div>
            <div
              v-for="(r, i) in regionRows"
              :key="r.code"
              style="padding:14px 18px 12px;border-bottom:1px solid #1B2023;cursor:pointer"
              :style="r.code === drill.code
                ? { borderLeft: '3px solid ' + toneColor(r.index), paddingLeft: '15px', background: 'linear-gradient(90deg,' + toneBg(r.index) + ',rgba(0,0,0,0) 70%)' }
                : { paddingLeft: '18px' }"
              @click="drillCode = r.code"
            >
              <div style="display:flex;justify-content:space-between;align-items:center">
                <b style="font-size:14px;font-weight:600">{{ r.name }}</b>
                <span class="bd" :class="toneOf(r.index)">{{ levelText(r.index) }}</span>
              </div>
              <div style="display:flex;align-items:baseline;gap:8px;margin-top:6px">
                <span class="mono" :class="'c-' + toneOf(r.index)" style="font-size:32px;font-weight:600;line-height:1">{{ r.index.toFixed(2) }}</span>
                <span style="font-size:12px;color:var(--ink3)">最高 {{ r.topScore.toFixed(2) }}</span>
                <span style="font-size:12px;color:var(--ink3);margin-left:auto">点位 {{ r.items.length }}</span>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:12px">
                <div v-for="t in r.types.slice(0, 3)" :key="t.type" style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink2)">
                  <span style="width:40px">{{ hazardTypeName(t.type) }}</span>
                  <div style="flex:1;height:4px;border-radius:2px;background:#1E2326;overflow:hidden">
                    <u :style="{ width: Math.round(t.value * 100) + '%', background: toneColor(t.value) }" style="display:block;height:100%;border-radius:2px"></u>
                  </div>
                  <span class="mono" style="width:30px;text-align:right">{{ t.value.toFixed(2) }}</span>
                </div>
              </div>
            </div>
          </div>
          <div style="margin-top:auto;flex:none;padding:12px 18px;font-size:12px;color:var(--ink3);line-height:1.7;border-top:1px solid var(--line)">
            指数 = 该区县灾害点 AI 综合风险分（七维模型）均值 ÷ 100，实时计算。
          </div>
        </div>

        <!-- 中：热力矩阵 + 区县下钻 -->
        <div style="display:flex;flex-direction:column;min-height:0;min-width:0">
          <div style="flex:none;display:flex;align-items:center;gap:8px;padding:13px 22px;border-bottom:1px solid var(--line)">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13px;font-weight:600">风险热力矩阵</b>
            <span style="font-size:11.5px;color:var(--ink3)">区县 × 灾种 · 点击选中区县下钻</span>
            <a class="lnk" style="margin-left:auto" @click="exportMatrix">导出</a>
          </div>
          <div style="flex:1;min-height:0;padding:18px 22px 14px;display:flex;flex-direction:column;overflow:hidden">
            <div :style="{ gridTemplateColumns: '96px repeat(' + (matrixCols.length + 1) + ',1fr)' }" style="flex:none;display:grid;gap:8px">
              <div></div>
              <div v-for="c in matrixCols" :key="c.type" style="font-size:12px;color:var(--ink3);text-align:center">{{ c.label }}</div>
              <div style="font-size:12px;color:var(--ink3);text-align:center">综合指数</div>
            </div>
            <div
              :style="{ gridTemplateColumns: '96px repeat(' + (matrixCols.length + 1) + ',1fr)', gridTemplateRows: 'repeat(' + matrixRows.length + ',minmax(72px,1fr))' }"
              style="flex:1;min-height:0;max-height:340px;display:grid;gap:8px;margin-top:8px"
            >
              <template v-for="r in matrixRows" :key="r.code">
                <div style="display:flex;align-items:center;font-size:13.5px;font-weight:600;cursor:pointer" @click="drillCode = r.code">
                  {{ r.name }}
                </div>
                <div
                  v-for="c in matrixCols"
                  :key="c.type"
                  style="border-radius:4px;display:grid;place-items:center;cursor:pointer"
                  :style="cellStyle(r.types.find((x) => x.type === c.type)?.value)"
                  @click="drillCode = r.code"
                >
                  <span v-if="r.types.find((x) => x.type === c.type)" class="mono" style="font-size:25px;font-weight:600" :style="{ color: toneColor(r.types.find((x) => x.type === c.type).value) }">
                    {{ r.types.find((x) => x.type === c.type).value.toFixed(2) }}
                  </span>
                  <span v-else style="color:var(--ink4);font-size:13px">—</span>
                </div>
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer" @click="drillCode = r.code">
                  <span class="mono" :class="'c-' + toneOf(r.index)" style="font-size:27px;font-weight:600">{{ r.index.toFixed(2) }}</span>
                  <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ r.items.length }} 点位</span>
                </div>
              </template>
            </div>

            <!-- 区县下钻：扁平指标行，不分卡片 -->
            <div style="flex:none;display:flex;flex-direction:column;margin-top:auto;padding-top:14px;border-top:1px solid var(--line)">
              <div style="display:flex;align-items:center;gap:10px">
                <b style="font-size:13.5px;font-weight:600">区县下钻 · {{ drill.name }}</b>
                <span style="font-size:12px;color:var(--ink3)">{{ drill.items.length }} 个监测点位 · 按灾种</span>
                <span class="bd" :class="toneOf(drill.index)" style="margin-left:auto">综合 {{ drill.index.toFixed(2) }} · {{ levelText(drill.index) }}</span>
              </div>
              <div style="display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin-top:12px">
                <div v-for="(t, i) in drill.types.slice(0, 4)" :key="t.type" :style="i > 0 ? 'border-left:1px solid #1B2023;padding:12px 0 12px 18px' : 'padding:12px 0 12px 2px'">
                  <div style="display:flex;align-items:center;gap:7px">
                    <span style="font-size:12.5px;color:var(--ink2)">{{ hazardTypeName(t.type) }}</span>
                    <span class="bd" :class="i === 0 ? toneOf(t.value) : 'g'">{{ i === 0 ? '首要风险' : levelText(t.value) }}</span>
                  </div>
                  <div class="mono" :style="{ fontSize: '27px', fontWeight: 600, color: toneColor(t.value), lineHeight: 1.15, marginTop: '7px' }">{{ t.value.toFixed(2) }}</div>
                  <div style="font-size:11.5px;color:var(--ink3);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ t.count }} 处 · {{ t.top }}</div>
                </div>
              </div>
            </div>
            <div style="flex:none;display:flex;align-items:center;gap:8px;margin-top:12px;font-size:12px;color:var(--ink3)">
              <span>低</span><span style="width:160px;height:6px;border-radius:3px;background:linear-gradient(90deg,rgba(46,196,166,.35),rgba(226,174,88,.5),rgba(242,114,93,.65))"></span><span>高</span>
              <span style="margin-left:auto" class="mono">更新 {{ updatedText }} · {{ regionRows.length }} 个区县</span>
            </div>
          </div>
        </div>

        <!-- 右：灾种权重 + 专项在办 + 指数趋势 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--line)">
          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 18px;border-bottom:1px solid var(--line)">
            <b style="font-size:13px;font-weight:600">灾种权重</b><span style="font-size:11.5px;color:var(--ink3)">全区县均值</span>
          </div>
          <div style="flex:none;padding:16px 18px 18px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:14px">
            <div v-for="w in typeWeights" :key="w.type" style="display:flex;align-items:center;gap:10px;font-size:13px">
              <span style="width:40px;color:var(--ink2)">{{ hazardTypeName(w.type) }}</span>
              <div style="flex:1;height:6px;border-radius:3px;background:#1E2326;overflow:hidden"><u :style="{ width: Math.max(4, Math.round(w.value * 100)) + '%' }" style="display:block;height:100%;border-radius:3px;background:var(--green2)"></u></div>
              <span class="mono" style="width:34px;text-align:right">{{ w.value.toFixed(2) }}</span>
            </div>
            <div v-if="!typeWeights.length" style="font-size:12.5px;color:var(--ink3)">暂无灾种数据</div>
          </div>

          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 18px;border-bottom:1px solid var(--line)">
            <b style="font-size:13px;font-weight:600">专项在办</b><span style="font-size:11.5px;color:var(--ink3)">{{ openTasks.length }} 项</span>
          </div>
          <div class="scrolly" style="flex:none;max-height:200px">
            <div v-if="!openTasks.length" class="v7empty" style="padding:18px;min-height:0"><b>暂无在办任务</b></div>
            <div
              v-for="t in openTasks"
              :key="t.id"
              style="padding:13px 18px;border-bottom:1px solid #1B2023;cursor:pointer"
              @click="go('/dashboard/workbench')"
            >
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <b style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ regionName(t.regionCode) }} · {{ t.name }}</b>
                <span class="bd" :class="toneOfTask(t.status)">{{ t.status }}</span>
              </div>
              <div style="font-size:12px;color:var(--ink3);margin-top:5px">{{ t.type }} · 负责人 {{ t.owner || '—' }} · 进度 {{ t.progress ?? 0 }}%</div>
              <div style="font-size:12px;color:var(--ink2);margin-top:5px">截止 {{ fmtMd(t.dueTime) }}</div>
            </div>
          </div>

          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 18px;border-bottom:1px solid var(--line)">
            <b style="font-size:13px;font-weight:600">指数趋势</b><span style="font-size:11.5px;color:var(--ink3)">全域 · 近 7 日</span>
          </div>
          <div style="flex:1;min-height:96px;padding:10px 16px 10px"><svg id="chart-zidx" style="width:100%;height:100%;display:block"></svg></div>
          <div style="margin-top:auto;flex:none;padding:12px 18px;font-size:12px;color:var(--ink3);line-height:1.7;border-top:1px solid var(--line)">专项按区县立项，处置进度每日 18:00 汇总至调度会。</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { drawSeriesChart, bindChartResize } from '../../utils/v7Charts'
import { fmtHm, fmtMd, regionName, hazardTypeName } from '../../utils/v7Format'

const router = useRouter()
const emit = defineEmits(['notify'])

const loading = ref(true)
const error = ref('')
const hazards = ref([])
const tasks = ref([])
const trend = ref([])
const updatedAt = ref(null)
const drillCode = ref(null)
let stopResize = null

function go(p) {
  router.push(p)
}

const updatedText = computed(() => fmtHm(updatedAt.value))

function toneOf(v) {
  if (v >= 0.65) return 'r'
  if (v >= 0.5) return 'y'
  return 'g'
}
function levelText(v) {
  if (v >= 0.65) return '中高'
  if (v >= 0.5) return '中'
  return '低'
}
function toneColor(v) {
  const t = toneOf(v)
  return t === 'r' ? '#FF9785' : t === 'y' ? '#F0C070' : '#5AE3C8'
}
function toneBg(v) {
  const t = toneOf(v)
  return t === 'r' ? 'rgba(242,114,93,.1)' : t === 'y' ? 'rgba(226,174,88,.09)' : 'rgba(46,196,166,.07)'
}
function cellStyle(v) {
  if (v == null) return { background: '#111517', border: '1px solid #1E2428' }
  const t = toneOf(v)
  if (t === 'r') return { background: 'rgba(242,114,93,.16)', border: '1px solid rgba(242,114,93,.34)' }
  if (t === 'y') return { background: 'rgba(226,174,88,.13)', border: '1px solid rgba(226,174,88,.28)' }
  return { background: 'rgba(46,196,166,.08)', border: '1px solid rgba(46,196,166,.2)' }
}
function toneOfTask(status) {
  if (status === '执行中') return 'y'
  if (status === '已完成') return 'g'
  return 'k'
}

const regionRows = computed(() => {
  const map = new Map()
  for (const h of hazards.value) {
    const code = h.regionCode || '未知'
    if (!map.has(code)) map.set(code, { code, name: regionName(code), items: [] })
    map.get(code).items.push(h)
  }
  return [...map.values()]
    .map((r) => {
      const scores = r.items.map((h) => Number(h.aiScore) || 0)
      const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0
      const byType = {}
      for (const h of r.items) {
        const t = h.type || 'other'
        if (!byType[t]) byType[t] = { type: t, scores: [], top: h.name, topScore: -1 }
        const sc = Number(h.aiScore) || 0
        byType[t].scores.push(sc)
        if (sc > byType[t].topScore) {
          byType[t].topScore = sc
          byType[t].top = h.name
        }
      }
      const types = Object.values(byType)
        .map((t) => ({ type: t.type, value: t.scores.reduce((a, b) => a + b, 0) / t.scores.length / 100, count: t.scores.length, top: t.top }))
        .sort((a, b) => b.value - a.value)
      return { ...r, index: avg / 100, topScore: Math.max(...scores, 0) / 100, types }
    })
    .sort((a, b) => b.index - a.index)
})

const matrixRows = computed(() => regionRows.value.slice(0, 4))
const matrixCols = computed(() => {
  const count = {}
  for (const h of hazards.value) count[h.type] = (count[h.type] || 0) + 1
  return Object.entries(count)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([type]) => ({ type, label: hazardTypeName(type) }))
})

const drill = computed(() => {
  const rows = regionRows.value
  return rows.find((r) => r.code === drillCode.value) || rows[0] || { code: '', name: '—', index: 0, items: [], types: [] }
})

const typeWeights = computed(() => {
  const by = {}
  for (const h of hazards.value) {
    const t = h.type || 'other'
    ;(by[t] = by[t] || []).push(Number(h.aiScore) || 0)
  }
  return Object.entries(by)
    .map(([type, arr]) => ({ type, value: arr.reduce((a, b) => a + b, 0) / arr.length / 100 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 4)
})

const openTasks = computed(() => tasks.value.filter((t) => t.status !== '已完成').slice(0, 6))

const trendPoints = computed(() =>
  (Array.isArray(trend.value) ? trend.value : trend.value?.points || [])
    .filter((p) => p && p.value != null)
    .map((p) => ({ label: String(p.date || p.label || '').slice(5).replace('-', '/'), value: Number(p.value) }))
)

function redraw() {
  const pts = trendPoints.value
  if (pts.length < 2) {
    drawSeriesChart('chart-zidx', { series: [], emptyText: '暂无趋势数据' })
    return
  }
  drawSeriesChart('chart-zidx', {
    series: [{ values: pts.map((p) => p.value), color: '#55DFC4' }],
    xLabels: pts.map((p) => p.label),
    L: 26, R: 10, T: 14, B: 20,
    ticks: undefined,
    endLabel: false,
    valueDigits: 0,
  })
}

function exportMatrix() {
  const lines = [['区县', ...matrixCols.value.map((c) => c.label), '综合指数'].join(',')]
  for (const r of regionRows.value) {
    lines.push([r.name, ...matrixCols.value.map((c) => r.types.find((x) => x.type === c.type)?.value?.toFixed(2) ?? ''), r.index.toFixed(2)].join(','))
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `区域风险热力矩阵-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
  emit('notify', '已导出区域风险热力矩阵')
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    const [hz, tk, tr] = await Promise.all([
      dashboardApi.getHazards({ page: 1, size: 200 }),
      dashboardApi.getTasks({ page: 1, size: 100 }),
      dashboardApi.getZoneTrend({}).catch(() => []),
    ])
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? []
    tasks.value = tk?.list ?? tk?.items ?? tk?.records ?? []
    trend.value = tr || []
    updatedAt.value = new Date()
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