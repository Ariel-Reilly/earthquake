<script setup>
/**
 * AI 推理结果管理（独立页面 /dashboard/ai-results）。
 *
 * 查看 AI 模型推理出的疑似灾害结果，按置信度排序后可一键推送至人工确认或归档为误报。
 */
import { computed, onMounted, reactive, ref, watch } from "vue"
import { BarChart3, Cpu, Eye, Filter, Send, TrendingUp, X } from "lucide-vue-next"
import { dashboardApi } from "../../services/dashboardApi"
import AiHealthBadge from "../../components/AiHealthBadge.vue"
import HeroChart from "../../components/chart/HeroChart.vue"
import { waitForSkeleton } from "../../utils/uiTiming"

const props = defineProps({
  searchTerm: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
})
const emit = defineEmits(["notify", "open-task-modal"])

const loading = ref(true)
/** 空态「立即触发综合推理」按钮的进行中状态 */
const triggering = ref(false)
const submittingId = ref(null)
const results = ref({ items: [], total: 0 })
const selected = ref(null)
const detailDialog = ref(false)
const dismissDialog = ref(false)
const dismissTarget = ref(null)
const dismissReason = ref("")
const filter = reactive({
  minConfidence: 0.5,
  type: "",
})

const confidenceBuckets = computed(() => {
  const buckets = [
    { range: "0.5-0.6", count: 0, color: "#9aab9f" },
    { range: "0.6-0.7", count: 0, color: "#658fc1" },
    { range: "0.7-0.8", count: 0, color: "#c4a86e" },
    { range: "0.8-0.9", count: 0, color: "#c7553b" },
    { range: "0.9-1.0", count: 0, color: "#9b761e" },
  ]
  for (const r of results.value.items ?? []) {
    const c = r.confidence
    if (typeof c !== "number") continue
    if (c >= 0.9) buckets[4].count++
    else if (c >= 0.8) buckets[3].count++
    else if (c >= 0.7) buckets[2].count++
    else if (c >= 0.6) buckets[1].count++
    else if (c >= 0.5) buckets[0].count++
  }
  return buckets
})

const totalResults = computed(() => results.value.items?.length ?? 0)
// 用当前最大桶做相对高度，避免只有 1-2 条结果时柱子贴在底部、整张图看起来是空的。
const maxBucketCount = computed(() => Math.max(1, ...confidenceBuckets.value.map((b) => b.count)))
/** 主角图序列：5 个置信度区间 × 条数（category 让 HeroChart 走「分类 ≥3 → 分类条」） */
const confidenceSeries = computed(() =>
  confidenceBuckets.value.map((b) => ({ label: b.range, category: b.range, value: b.count })),
)
/** 已评估 = 后端给了 detection_confidence；null 表示该点从未被模型打过置信度，不能编一个。 */
const evaluatedCount = computed(() =>
  (results.value.items ?? []).filter((r) => typeof r.confidence === "number").length,
)
const highConfidenceCount = computed(() =>
  (results.value.items ?? []).filter((r) => typeof r.confidence === "number" && r.confidence >= 0.8).length,
)
const highScoreCount = computed(() =>
  (results.value.items ?? []).filter((r) => typeof r.aiScore === "number" && r.aiScore >= 60).length,
)

const filteredResults = computed(() => {
  let list = results.value.items ?? []
  if (filter.type) list = list.filter((r) => r.type === filter.type)
  list = list.filter((r) => typeof r.confidence === "number" && r.confidence >= filter.minConfidence)
  return list.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
})

/** 灾害点类型选项来自真实返回结果，不再写死灾种清单。 */
const typeOptions = computed(() => {
  const set = new Set()
  for (const r of results.value.items ?? []) {
    if (r.type) set.add(r.type)
  }
  return [...set]
})

/**
 * 后端 /hazards/ai-monitor 返回 HazardDto，真实可用字段是：
 * detectionConfidence（模型置信度）、aiScore（综合风险分）、aiLevelLabel、
 * aiDisasterType、aiAnalyzedAt、aiDeviceAvailable、eventCode / eventState。
 * 缺失字段一律保留 null，由 UI 显示"—"，不再用 Math.random 或写死文案填充。
 */
function normalizeResult(item, index) {
  return {
    id: item.id ?? index,
    hazardCode: item.hazardCode ?? "",
    name: item.name ?? "未命名",
    type: item.aiDisasterType ?? item.type ?? "",
    level: item.aiLevelLabel ?? item.level ?? "",
    confidence: typeof item.detectionConfidence === "number" ? item.detectionConfidence : null,
    aiScore: typeof item.aiScore === "number" ? item.aiScore : null,
    analyzedAt: item.aiAnalyzedAt ?? null,
    deviceAvailable: item.aiDeviceAvailable,
    source: item.source ?? "",
    discoveredAt: item.discoveredAt ?? null,
    regionCode: item.regionCode ?? "",
    eventCode: item.eventCode ?? "",
    eventState: item.eventState ?? "",
  }
}

/**
 * 空态里的「立刻产生一次结果」入口。
 *
 * 不是装饰按钮：它真的调 POST /api/ai/comprehensive-analysis/refresh，
 * 让模型对全部灾害点跑一遍综合推理，成功后重新拉列表；失败如实报错。
 */
async function triggerAnalysis() {
  triggering.value = true
  try {
    const res = await dashboardApi.refreshAiComprehensive?.()
    emit("notify", res?.message ?? "已触发综合推理，稍候刷新即可看到结果")
    await loadResults()
  } catch (e) {
    emit("notify", `触发失败：${e?.message ?? e}`)
  } finally {
    triggering.value = false
  }
}

async function loadResults() {
  const skeletonStart = performance.now()
  loading.value = true
  try {
    const data = await dashboardApi.getAiMonitorHazards?.() ?? []
    const items = (data ?? []).map(normalizeResult)
    results.value = { items, total: items.length }
  } catch (e) {
    results.value = { items: [], total: 0 }
    emit("notify", e.message ?? "加载推理结果失败")
  } finally {
    await waitForSkeleton(skeletonStart)
    loading.value = false
  }
}

/** 风险等级 → .b-tag 语义色（参考稿纯文字，不做底块） */
function levelTone(level) {
  const t = String(level ?? '')
  if (t.includes('高') || t.includes('红') || t.includes('橙')) return 'is-red'
  if (t.includes('中') || t.includes('黄') || t.includes('关注')) return 'is-yellow'
  if (t.includes('低') || t.includes('绿') || t.includes('蓝') || t.includes('正常')) return 'is-green'
  return 'is-muted'
}

function openDetail(item) {
  selected.value = item
  detailDialog.value = true
}

/** 提交人工确认：真实调用后端，成功与否以后端返回为准。 */
async function pushToConfirmation(item) {
  if (!item.hazardCode) {
    emit("notify", "该记录缺少灾害点编号，无法提交确认")
    return
  }
  submittingId.value = item.id
  try {
    const res = await dashboardApi.submitHazardConfirmation(item.hazardCode)
    emit("notify", res?.message ?? `${item.hazardCode} 已提交人工确认`)
    results.value.items = results.value.items.filter((r) => r.id !== item.id)
  } catch (e) {
    emit("notify", `提交失败：${e?.message ?? e}`)
  } finally {
    submittingId.value = null
  }
}

function openDismiss(item) {
  dismissTarget.value = item
  dismissReason.value = ""
  dismissDialog.value = true
}

/** 归档误报：原因必填，后端执行 DISMISS → CLOSED。 */
async function confirmDismiss() {
  const reason = dismissReason.value.trim()
  if (!reason) {
    emit("notify", "请填写误报原因")
    return
  }
  if (!dismissTarget.value?.hazardCode) {
    emit("notify", "该记录缺少灾害点编号，无法归档")
    return
  }
  submittingId.value = dismissTarget.value.id
  try {
    const res = await dashboardApi.dismissHazard(dismissTarget.value.hazardCode, reason)
    emit("notify", `${dismissTarget.value.name} 已归档为误报（${res?.state ?? "CLOSED"}）`)
    results.value.items = results.value.items.filter((r) => r.id !== dismissTarget.value.id)
    dismissDialog.value = false
  } catch (e) {
    emit("notify", `归档失败：${e?.message ?? e}`)
  } finally {
    submittingId.value = null
  }
}

watch(filter, () => {}, { deep: true })
onMounted(() => loadResults())
</script>

<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>推理结果</h1>
      <span class="b-head-meta">
        共 {{ totalResults }} 条 · 已评估 {{ evaluatedCount }} 条 · 高置信度 {{ highConfidenceCount }} 条 · 综合分 ≥60 {{ highScoreCount }} 条
      </span>
      <div class="b-head-actions">
        <AiHealthBadge />
        <button type="button" class="b-btn" :disabled="loading" @click="loadResults">
          <TrendingUp :size="14" aria-hidden="true" />刷新
        </button>
      </div>
    </header>

    <div v-if="loading" class="b-empty">正在加载推理结果…</div>

    <template v-else>
      <div class="b-strip" aria-label="推理结果指标">
        <div class="b-stat">
          <div class="b-stat-k"><i></i>推理结果总数</div>
          <div class="b-stat-v">{{ totalResults }}<u>条</u></div>
        </div>
        <div class="b-stat">
          <div class="b-stat-k"><i></i>已评估（有置信度）</div>
          <div class="b-stat-v">{{ evaluatedCount }}<u>条</u></div>
        </div>
        <div class="b-stat">
          <div class="b-stat-k"><i class="is-red"></i>高置信度 ≥0.8</div>
          <div class="b-stat-v" :class="{ 'is-red': highConfidenceCount > 0 }">{{ highConfidenceCount }}<u>条</u></div>
        </div>
        <div class="b-stat">
          <div class="b-stat-k"><i class="is-yellow"></i>AI 综合分 ≥60</div>
          <div class="b-stat-v" :class="{ 'is-yellow': highScoreCount > 0 }">{{ highScoreCount }}<u>条</u></div>
        </div>
      </div>

      <div class="ar-chart">
        <HeroChart
          :series="confidenceSeries"
          title="置信度分布"
          :summary="totalResults ? `5 个区间 · 共 ${totalResults} 条` : ''"
          aria-label="推理结果置信度分布，按 0.5-1.0 分五档"
          value-suffix="条"
          empty-text="还没有推理结果，暂时没有置信度分布可画"
        />
      </div>

      <div class="b-bar">
        最小置信度
        <input
          type="range"
          min="0.5"
          max="1"
          step="0.05"
          v-model.number="filter.minConfidence"
          class="ar-range"
          aria-label="最小置信度"
        />
        <code class="ar-code">{{ filter.minConfidence.toFixed(2) }}</code>
        <select v-model="filter.type" class="b-select" aria-label="按灾种筛选">
          <option value="">全部灾种</option>
          <option v-for="t in typeOptions" :key="t" :value="t">{{ t }}</option>
        </select>
        <span class="b-bar-spacer" aria-hidden="true"></span>
        <span class="ar-count">{{ filteredResults.length }} / {{ totalResults }} 条</span>
      </div>

      <!-- 空态 -->
      <div v-if="totalResults === 0" class="b-empty ar-empty" role="status">
        <Cpu :size="24" aria-hidden="true" />
        <strong>还没有 AI 监测命中的灾害点</strong>
        <span>本页只列 AI 监测建档的点（source='AI_MONITOR'），手工建档与政务公开的点不进这张表。</span>
        <div class="ar-empty-acts">
          <RouterLink class="b-btn is-primary" to="/dashboard/ai-tasks">派一次 AI 巡检任务</RouterLink>
          <RouterLink class="b-btn" to="/dashboard/system-monitor">核对 AI 服务状态</RouterLink>
          <button type="button" class="b-btn" :disabled="triggering" @click="triggerAnalysis">
            <Cpu :size="14" aria-hidden="true" />{{ triggering ? '正在触发…' : '重算综合评分' }}
          </button>
        </div>
      </div>

      <div v-else-if="filteredResults.length === 0" class="b-empty">
        当前筛选下没有推理结果（共 {{ totalResults }} 条，试试放宽最小置信度）
      </div>

      <div v-else class="b-table-wrap">
        <table class="b-table">
          <thead>
            <tr>
              <th>灾害点 / 编号</th>
              <th style="width: 140px">灾种 · 区域</th>
              <th style="width: 82px">风险等级</th>
              <th class="ar-num" style="width: 76px">综合分</th>
              <th style="width: 112px">置信度</th>
              <th style="width: 150px">分析时间</th>
              <th class="ar-ops">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in filteredResults" :key="r.id" @click="openDetail(r)">
              <td>
                <span class="b-cell-main">
                  <i
                    class="b-bar-mark"
                    :class="r.confidence != null && r.confidence >= 0.85 ? 'is-red' : r.confidence != null && r.confidence >= 0.7 ? 'is-yellow' : 'is-green'"
                    aria-hidden="true"
                  ></i>
                  <span>
                    <span class="b-cell-title">{{ r.name }}</span>
                    <span class="b-cell-sub">
                      {{ r.hazardCode || '—' }}
                      <template v-if="r.deviceAvailable === false"> · 无设备数据</template>
                    </span>
                  </span>
                </span>
              </td>
              <td class="b-muted">{{ r.type || '未分类' }}{{ r.regionCode ? ` · ${r.regionCode}` : '' }}</td>
              <td>
                <span v-if="r.level" class="b-tag" :class="levelTone(r.level)">{{ r.level }}</span>
                <span v-else class="b-muted">—</span>
              </td>
              <td class="ar-num b-muted">{{ r.aiScore !== null ? r.aiScore.toFixed(0) : '—' }}</td>
              <td>
                <span v-if="r.confidence !== null" class="b-tag" :class="r.confidence >= 0.85 ? 'is-red' : r.confidence >= 0.7 ? 'is-yellow' : 'is-muted'">
                  {{ (r.confidence * 100).toFixed(0) }}%
                </span>
                <span v-else class="b-tag is-muted">未评估</span>
              </td>
              <td class="b-time">{{ r.analyzedAt ? r.analyzedAt.slice(0, 16).replace('T', ' ') : '—' }}</td>
              <td class="ar-ops" @click.stop>
                <button type="button" class="b-link" :disabled="submittingId === r.id" @click="pushToConfirmation(r)">
                  {{ submittingId === r.id ? '提交中…' : '提交人工确认' }}
                </button>
                <button type="button" class="b-link is-danger" :disabled="submittingId === r.id" @click="openDismiss(r)">误报</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <!-- 推理详情 -->
    <Teleport to="body">
      <div v-if="detailDialog && selected" class="b-modal-mask" @click.self="detailDialog = false">
        <div class="b-modal ar-dialog ar-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="ar-detail-title">
          <div class="b-modal-h" id="ar-detail-title">
            {{ selected.name }} 推理详情
            <button type="button" class="b-btn is-ghost is-icon is-sm ar-x" title="关闭推理详情弹窗" aria-label="关闭推理详情弹窗" @click="detailDialog = false">
              <X :size="14" aria-hidden="true" />
            </button>
          </div>
          <div class="b-modal-b ar-detail">
            <section class="ar-dcol">
              <h3 class="ar-h">灾害点信息</h3>
              <dl class="b-kv">
                <div><dt>编号</dt><dd>{{ selected.hazardCode || '—' }}</dd></div>
                <div><dt>灾种</dt><dd>{{ selected.type || '未分类' }}</dd></div>
                <div><dt>区域</dt><dd>{{ selected.regionCode || '—' }}</dd></div>
                <div><dt>来源</dt><dd>{{ selected.source || '—' }}</dd></div>
                <div class="is-wide"><dt>发现时间</dt><dd>{{ selected.discoveredAt ? selected.discoveredAt.slice(0, 19).replace('T', ' ') : '—' }}</dd></div>
              </dl>
            </section>

            <section class="ar-dcol">
              <h3 class="ar-h">模型评估结果</h3>
              <div class="ar-metric">
                <span>检测置信度</span>
                <div class="b-progress" :class="(selected.confidence ?? 0) >= 0.8 ? '' : 'is-yellow'">
                  <i :style="{ width: (selected.confidence ?? 0) * 100 + '%' }"></i>
                </div>
                <code>{{ selected.confidence !== null ? selected.confidence.toFixed(2) : '未评估' }}</code>
              </div>
              <div class="ar-metric">
                <span>AI 综合分</span>
                <div class="b-progress">
                  <i :style="{ width: (selected.aiScore ?? 0) + '%' }"></i>
                </div>
                <code>{{ selected.aiScore !== null ? selected.aiScore.toFixed(0) : '—' }}</code>
              </div>
              <p class="ar-meta">
                风险等级 {{ selected.level || '—' }} · 分析时间 {{ selected.analyzedAt ? selected.analyzedAt.slice(0, 19).replace('T', ' ') : '—' }}
              </p>
              <p v-if="selected.deviceAvailable === false" class="ar-meta is-warn">无在线监测设备，仅使用遥感与气象数据</p>

              <h3 class="ar-h">事件关联</h3>
              <dl class="b-kv">
                <div><dt>统一事件</dt><dd>{{ selected.eventCode || '尚未生成' }}</dd></div>
                <div><dt>当前状态</dt><dd>{{ selected.eventState || '—' }}</dd></div>
              </dl>
              <p class="ar-meta">提交后进入确认工作台，由值班员复核。</p>
            </section>
          </div>
          <div class="b-modal-f">
            <button type="button" class="b-btn" @click="detailDialog = false">关闭</button>
            <button type="button" class="b-btn is-primary" :disabled="submittingId === selected.id" @click="pushToConfirmation(selected); detailDialog = false">
              <Send :size="14" aria-hidden="true" />提交人工确认
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 误报归档 -->
    <Teleport to="body">
      <div v-if="dismissDialog && dismissTarget" class="b-modal-mask" @click.self="dismissDialog = false">
        <div class="b-modal ar-dialog" role="dialog" aria-modal="true" aria-labelledby="ar-dismiss-title">
          <div class="b-modal-h" id="ar-dismiss-title">
            归档为误报
            <button type="button" class="b-btn is-ghost is-icon is-sm ar-x" title="关闭误报归档弹窗" aria-label="关闭误报归档弹窗" @click="dismissDialog = false">
              <X :size="14" aria-hidden="true" />
            </button>
          </div>
          <div class="b-modal-b ar-dform">
            <p class="ar-meta">归档后事件状态变为「已关闭」并记录原因；已发布预警或已启动应急的事件不能按误报关闭。</p>
            <label class="b-field">
              <span class="b-field-k">误报原因（必填）</span>
              <textarea v-model="dismissReason" class="b-input" rows="3" placeholder="例如：现场核实为施工扬尘，非滑坡形变"></textarea>
            </label>
          </div>
          <div class="b-modal-f">
            <button type="button" class="b-btn" @click="dismissDialog = false">取消</button>
            <button type="button" class="b-btn is-danger" :disabled="submittingId === dismissTarget.id" @click="confirmDismiss">
              {{ submittingId === dismissTarget.id ? '提交中…' : '确认归档' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ar-chart {
  flex: 0 0 auto;
  padding: 8px 18px 10px;
  border-bottom: 1px solid var(--dg-line);
  --hero-h: 108px;
}

.ar-range {
  width: 130px;
  accent-color: var(--dg-green-400);
}

.ar-code {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--dg-ink-2);
}

.ar-count {
  font-size: 11.5px;
  color: var(--dg-ink-3);
  font-variant-numeric: tabular-nums;
}

.ar-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.ar-ops {
  white-space: nowrap;
  text-align: right;
}

.ar-ops .b-link + .b-link {
  margin-left: 12px;
}

.b-link.is-danger {
  color: #ff8f8f;
}

.b-link.is-danger:hover {
  color: var(--dg-red-bright);
}

.ar-empty {
  gap: 8px;
}

.ar-empty strong {
  font-size: 14px;
  font-weight: 600;
  color: var(--dg-ink-1);
}

.ar-empty span {
  max-width: 460px;
  line-height: 1.55;
}

.ar-empty-acts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}

.ar-dialog {
  width: min(460px, 100%);
}

.ar-dialog--wide {
  width: min(720px, 100%);
}

.ar-x {
  margin-left: auto;
}

.ar-detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
}

.ar-dcol {
  min-width: 0;
}

.ar-h {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dg-ink-2);
}

.ar-dcol > .ar-h:not(:first-child) {
  margin-top: 18px;
}

.ar-metric {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--dg-ink-2);
}

.ar-metric code {
  text-align: right;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--dg-ink-1);
}

.ar-meta {
  margin: 8px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--dg-ink-3);
}

.ar-meta.is-warn {
  color: var(--dg-yellow-bright);
}

.ar-dform {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

@media (width <= 900px) {
  .ar-detail {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
