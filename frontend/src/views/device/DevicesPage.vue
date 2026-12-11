<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { AlertTriangle, Gauge, Layers3, MapPin, MessageSquareText, Radio, Cpu, Stethoscope, PencilLine, Trash2, Wrench } from 'lucide-vue-next'
import PermissionButton from '../../components/PermissionButton.vue'
import SkeletonTable from '../../components/common/SkeletonTable.vue'
import DetailOverlay from '../../components/common/DetailOverlay.vue'
import HeroChart from '../../components/chart/HeroChart.vue'
import SignalBars from '../../components/ui/SignalBars.vue'
import BatteryRing from '../../components/ui/BatteryRing.vue'
import AiHealthMatrix from '../../components/ui/AiHealthMatrix.vue'
import IconDisasterGateway from '../../components/icons/IconDisasterGateway.vue'
import IconDisasterCamera from '../../components/icons/IconDisasterCamera.vue'
import { dashboardApi } from '../../services/dashboardApi'
import { formatDateTimeText } from '../../utils/dateText'
import { hourlyPeak } from '../../utils/stepTrend'

const emit = defineEmits(['notify'])
const router = useRouter()
const devices = ref([])
const selectedDeviceId = ref(null)
/** 主角图数据：近 24h 整点在线率（GET /dashboard/devices/online-trend，真实接口） */
const onlineTrendPoints = ref([])
/** 趋势接口失败时显式报错：不画假曲线，也不静默吞掉 */
const onlineTrendError = ref('')
const loading = ref(true)
const paging = ref({ page: 1, size: 10, total: 0, totalPages: 0, pages: 0 })
const aiHealthMap = ref(new Map())
const newDialog = ref(false)
const newForm = ref(null)
const submittingNew = ref(false)

const deviceTypeOptions = ['传感器', '摄像头', '基站', '网关', '其他']
const deviceStatusOptions = ['在线', '离线']

const selectedDevice = computed(() => devices.value.find((item) => item.id === selectedDeviceId.value) ?? devices.value[0] ?? null)
/** 全量统计（GET /api/devices/stats）：分页列表只反映当前页，在线/离线必须取全量口径 */
const deviceStats = ref({ total: 0, online: 0, offline: 0 })
const onlineCount = computed(() => deviceStats.value.online)
const offlineCount = computed(() => deviceStats.value.offline)
/** AI 健康分布（GET /api/devices/ai-health-stats）：全量口径，不数当前页的设备数组。
    `null` 表示接口没拿到 —— 宁可显示「—」，也不拿分页数组凑一个看起来合理的数字。 */
const aiStats = ref({ critical: null, attention: null })
/** AI 标 CRITICAL 的设备数 —— 需立即处置 */
const aiCriticalCount = computed(() => aiStats.value.critical)
/** AI 标 WARN/ATTENTION 的设备数 —— 关注 */
const aiAttentionCount = computed(() => aiStats.value.attention)

/**
 * 主角图数据：24h 在线率（**阶梯/趋势形态由 HeroChart 按量级自动选**）。
 *
 * 为什么不是页面自己画折线（规范 §13.8）：整点快照在样本稀疏时线性插值会把
 * 「这一小时没观测」画成「掉线又恢复」。HeroChart 的非零桶 <12 规则会自动降成
 * 阶梯线；样本稠密时才允许平滑。页面只负责把小时峰值序列交出去。
 */
const heroSeries = computed(() =>
  hourlyPeak(onlineTrendPoints.value).map((row) => ({
    label: `${String(((Number(row.hour) % 24) + 24) % 24).padStart(2, '0')}:00`,
    value: Number(row.onlineRate ?? 0),
  })),
)

const heroSummary = computed(() => {
  const last = heroSeries.value[heroSeries.value.length - 1]
  if (!last) return ''
  return `截至 ${last.label} · 当前 ${Number(last.value.toFixed(1))}%`
})

/** 等级 → 中文 + 颜色 */
function aiHealthLabel(level) {
  return { HEALTHY: '健康', ATTENTION: '注意', WARN: '预警', CRITICAL: '严重' }[level] || '—'
}
function aiHealthClass(level) {
  return { HEALTHY: 'teal', ATTENTION: 'blue', WARN: 'yellow', CRITICAL: 'orange' }[level] || 'blue'
}

/** 信号值（可能为 "85%" / "85"）→ SignalBars 三格等级 0–3；无值返回 null 走组件回落 */
function signalLevel(device) {
  const n = Number(String(device.signal ?? '').replace(/[^\d.]/g, ''))
  if (!Number.isFinite(n)) return null
  return n >= 80 ? 3 : n >= 60 ? 2 : n >= 30 ? 1 : 0
}

/** AI 健康分完整文本（含小数与分母），点阵旁必须可见 */
function scoreText(device) {
  const n = Number(device?.aiHealthScore)
  return Number.isFinite(n) ? `${n.toFixed(1)}/100` : '--'
}

/** 状态色点 + 文字双编码 */
function stateClass(device) {
  return device.state === '在线' ? 'is-online' : 'is-offline'
}

/** 统一 fallback 图标：仅「网关」类型先用真实类型图标，其余下行用色点占位（便于占位/就位同屏对照） */
function iconFor(device) {
  // Phase 3 占位/就位对照：已接入真实类型图标的两种类型先上线，其余仍用色点占位。
  // 图标定稿后只需扩这张映射表，不动布局与结构。
  const text = String(device.type ?? '').toLowerCase()
  if (text.includes('gateway') || text.includes('网关')) return IconDisasterGateway
  if (text.includes('camera') || text.includes('摄像头')) return IconDisasterCamera
  return null
}

/** AI 指标细轨色调（只用语义 class，不写死颜色） */
function meterTone(score) {
  const n = Number(score)
  return n > 50 ? 'is-high' : n > 20 ? 'is-mid' : 'is-low'
}

/* ── §13.5 详情区字段上限 ──
   详情区最多 8 行字段：超出部分不裁切、不在详情区滚动，统一收进「查看全部」覆盖层
   （DetailOverlay，§13 第四类）。字段数量本身由数据决定，模板不写死行数。 */
const DETAIL_ROW_CAP = 8
const detailOverlayOpen = ref(false)

const detailFields = computed(() => {
  const d = selectedDevice.value
  if (!d) return []
  return [
    { key: 'code', label: '设备编号', value: d.name ?? '—', icon: Radio },
    { key: 'type', label: '设备类型', value: d.type ?? '—', icon: Layers3 },
    { key: 'point', label: '绑定点位', value: d.point ?? '—', icon: MapPin },
    { key: 'last', label: '最近上报', value: d.last ?? '—', icon: MessageSquareText },
    {
      key: 'score',
      label: 'AI 健康分',
      value: d.aiHealthScore != null ? `${scoreText(d)} · ${aiHealthLabel(d.aiHealthLevel)}` : '—',
      icon: Gauge,
    },
    {
      key: 'anomaly',
      label: '异常分',
      value: d.aiAnomalyScore != null ? Number(d.aiAnomalyScore).toFixed(1) : '—',
      icon: AlertTriangle,
    },
    {
      key: 'risk',
      label: '预测风险',
      value: d.aiForecastRisk != null ? Number(d.aiForecastRisk).toFixed(1) : '—',
      icon: Gauge,
    },
    {
      key: 'at',
      label: 'AI 分析时间',
      value: d.aiAnalyzedAt ? formatDateTimeText(d.aiAnalyzedAt) : '—',
      icon: Radio,
    },
  ]
})

/** 明细记录（AI 研判理由 / 处置建议）：长数据一律走覆盖层，避免把详情区撑开或裁切 */
const detailRecords = computed(() => {
  const d = selectedDevice.value
  if (!d) return []
  const rows = []
  ;(d.aiReasoning ?? []).forEach((r, i) => {
    rows.push({ key: `reason-${i}`, label: `研判理由 ${i + 1}`, value: r })
  })
  ;(d.aiSuggestedActions ?? []).forEach((a, i) => {
    rows.push({ key: `action-${i}`, label: `处置建议 ${i + 1}`, value: a })
  })
  return rows
})

/**
 * 详情区可见行预算：4 行基础字段（本组件 kv-grid）+ 3 行 AI 指标（矩阵/异常分/预测风险）
 * + 分析时间刻度，合计 7 行 ≤ 上限 8；其余明细记录一律进覆盖层。
 */
const detailBaseFields = computed(() => detailFields.value.slice(0, 4))
/** 超出上限、需进覆盖层的行数 */
const detailOverflowCount = computed(() => detailFields.value.length - 4 + detailRecords.value.length)
/** 覆盖层展示全量字段 + 全量明细记录 */
const detailOverlayFields = computed(() => [...detailFields.value, ...detailRecords.value])

async function loadData(page = 1) {
  loading.value = true
  try {
    // 1) 拉 AI 健康评分（先拉，避免和设备数据时序错位）
    let aiList = []
    try {
      aiList = await dashboardApi.getAiDeviceHealthAll()
    } catch (_) {
      aiList = []
    }
    const aiMap = new Map()
    aiList.forEach((s) => aiMap.set(s.deviceCode, s))
    aiHealthMap.value = aiMap

    // 2) 拉设备列表
    const data = await dashboardApi.getDevices({ page, size: paging.value.size })
    let list = data.list ?? []
    // 3) 合并 AI 评分
    list = dashboardApi.attachAiDeviceHealth(list, aiList)
    // 4) 排序：AI CRITICAL > WARN > ATTENTION > HEALTHY，再按 online
    const levelOrder = { CRITICAL: 0, WARN: 1, ATTENTION: 2, HEALTHY: 3, undefined: 4 }
    list.sort((a, b) => {
      const la = levelOrder[a.aiHealthLevel] ?? 4
      const lb = levelOrder[b.aiHealthLevel] ?? 4
      if (la !== lb) return la - lb
      return (a.aiHealthScore ?? 100) - (b.aiHealthScore ?? 100)
    })
    devices.value = list
    paging.value = {
      page: data.page ?? page,
      size: data.size ?? paging.value.size,
      total: data.total ?? list.length,
      pages: data.pages ?? 1,
    }
    selectedDeviceId.value = list[0]?.id ?? null

    // 全量统计（独立于分页列表）：指标带「在线/离线」必须 = 全库，而非当前页
    try {
      deviceStats.value = await dashboardApi.getDeviceStats()
    } catch (err) {
      deviceStats.value = { total: 0, online: 0, offline: 0 }
      console.error('[DevicesPage] 加载设备全量统计失败：', err)
    }

    // AI 健康分布同样取全量接口；失败就显示「—」，不退回数当前页
    try {
      const stats = await dashboardApi.getAiHealthStats()
      // 评分表为空（AI 服务没跑）时 scored=0：这时候显示「0 台严重」会让人以为设备全健康，
      // 实际是「没评过」——统一显示「—」。
      const hasScores = stats.scored > 0
      aiStats.value = {
        critical: hasScores ? stats.critical : null,
        attention: hasScores ? stats.attention : null,
      }
    } catch (err) {
      aiStats.value = { critical: null, attention: null }
      console.error('[DevicesPage] 加载 AI 健康分布失败：', err)
    }

    // 主角图取数：整点在线率趋势（真实接口；失败显式报错，不兜底假曲线）
    try {
      const { points } = await dashboardApi.getDeviceOnlineTrend()
      onlineTrendPoints.value = points
      onlineTrendError.value = ''
    } catch (err) {
      onlineTrendPoints.value = []
      onlineTrendError.value = '在线率趋势暂不可用'
      console.error('[DevicesPage] 加载设备在线率趋势失败：', err)
    }
  } finally {
    loading.value = false
  }
}

async function changePage(step) {
  const nextPage = Math.min(Math.max(paging.value.page + step, 1), paging.value.pages || 1)
  if (nextPage !== paging.value.page) await loadData(nextPage)
}

function openDetail(device) {
  const target = device ?? selectedDevice.value
  if (target) router.push(`/dashboard/devices/${target.id}`)
}

async function deleteDevice() {
  if (!selectedDevice.value) return
  try {
    await dashboardApi.deleteDevice(selectedDevice.value.id)
    devices.value = devices.value.filter((item) => item.id !== selectedDevice.value.id)
    selectedDeviceId.value = devices.value[0]?.id ?? null
    emit('notify', `已删除 ${selectedDevice.value.name}`)
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : '删除失败')
  }
}

async function diagnoseDevice() {
  if (!selectedDevice.value) return
  try {
    const result = await dashboardApi.diagnoseDevice(selectedDevice.value.id)
    devices.value = devices.value.map((item) => (String(item.id) === String(result.id) ? result : item))
    emit('notify', `已完成 ${selectedDevice.value.name} 诊断`)
  } catch (error) {
    emit('notify', error instanceof Error ? error.message : '诊断失败')
  }
}

function openNewDialog() {
  newForm.value = {
    code: '',
    name: '',
    type: '传感器',
    location: '',
    lng: '',
    lat: '',
    status: '在线',
  }
  newDialog.value = true
}

async function submitNew() {
  if (!newForm.value) return
  if (!newForm.value.code.trim()) return emit('notify', '设备编码不能为空')
  if (!newForm.value.name.trim()) return emit('notify', '设备名称不能为空')

  submittingNew.value = true
  try {
    const payload = {
      code: newForm.value.code.trim(),
      name: newForm.value.name.trim(),
      type: newForm.value.type,
      point: newForm.value.location.trim(),
      lon: newForm.value.lng ? Number(newForm.value.lng) : null,
      lat: newForm.value.lat ? Number(newForm.value.lat) : null,
      state: newForm.value.status,
      battery: 100,
      signal: '强',
      last: '刚刚',
    }
    const created = await dashboardApi.createDevice(payload)
    emit('notify', `已新增设备 ${newForm.value.name}`)
    newDialog.value = false
    await loadData()
    if (created?.id) selectedDeviceId.value = created.id
  } catch (error) {
    emit('notify', `新增设备失败：${error?.message ?? error}`)
  } finally {
    submittingNew.value = false
  }
}

onMounted(loadData)
</script>

<template>
  <!-- §13 视口锁定：页面自身是 flex 列，指标带/详情在不动层，列表卡是唯一滚动容器 -->
  <div class="page-shell">
    <div v-if="loading" class="panel loading-container">
      <SkeletonTable :rows="5" :columns="6" />
    </div>
    <template v-else>
      <!-- 槽 3：四联指标合并为一条连续材质带（4 格 + 1px 竖分隔线） -->
      <div class="stats-grid stat-strip" data-tier="m2" aria-label="设备统计">
        <div class="stat-cell">
          <span class="stat-cell-head"><i class="kpi-dot is-teal"></i>在线设备</span>
          <strong class="stat-value">{{ onlineCount }}<small>台</small></strong>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-head"><i class="kpi-dot is-orange"></i>离线设备</span>
          <strong class="stat-value">{{ offlineCount }}<small>台</small></strong>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-head"><i class="kpi-dot is-red"></i>AI 标严重</span>
          <strong class="stat-value">{{ aiCriticalCount ?? '—' }}<small v-if="aiCriticalCount != null">台</small></strong>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-head"><i class="kpi-dot is-yellow"></i>AI 关注</span>
          <strong class="stat-value">{{ aiAttentionCount ?? '—' }}<small v-if="aiAttentionCount != null">台</small></strong>
        </div>
      </div>

      <!-- 主角图：24h 在线率。无 panel / 无 data-tier / 无材质，直接画在页面底色上；
           形态由 HeroChart 按量级自动选（空态 / 阶梯 / 趋势），页面不写死图表类型 -->
      <HeroChart
        :series="heroSeries"
        :title="'24h 在线率'"
        :summary="heroSummary"
        :aria-label="'近24小时设备在线率趋势'"
        :value-suffix="'%'"
        :empty-text="onlineTrendError || '24h 无在线率上报'"
      />

      <div class="content-grid">
        <section class="panel warning-panel dg-scroll" data-scroll="main" data-tier="m2">
          <div class="panel-header compact">
            <div>
              <h2>设备列表（按 AI 健康分）</h2>
            </div>
            <div class="heading-actions">
              <PermissionButton permission="ai:insight:refresh" :icon="Cpu" @click="async ({ allowed, reason }) => {
                if (!allowed) return emit('notify', reason)
                emit('notify', '正在重新评估所有设备 AI 健康...')
                try {
                  const r = await dashboardApi.refreshAiDeviceHealth()
                  emit('notify', `AI 健康已重算：${r.analyzedCount} 台更新 / ${r.failedCount} 失败 / ${r.elapsedMs ?? 0}ms`)
                  await loadData(paging.value.page)
                } catch (e) {
                  emit('notify', e instanceof Error ? e.message : '重算失败')
                }
              }">AI 重算</PermissionButton>
              <PermissionButton permission="devices:create" :icon="PencilLine" @click="({ allowed, reason }) => allowed ? openNewDialog() : emit('notify', reason)">新增</PermissionButton>
            </div>
          </div>
          <!-- 槽 2：全页唯一材质卡 + 三列固定栅格（身份 min320 / 状态 88 / 分值 96 右对齐） -->
          <div class="device-rows">
            <article
              v-for="device in devices"
              :key="device.id"
              class="device-row"
              :class="{ 'is-selected': selectedDevice?.id === device.id }"
              @click="openDetail(device)"
            >
              <div class="device-identity">
                <span class="device-glyph" :class="{ 'is-fallback': !iconFor(device) }" aria-hidden="true">
                  <component v-if="iconFor(device)" :is="iconFor(device)" :size="20" />
                  <span v-else class="glyph-dot"></span>
                </span>
                <div class="device-copy">
                  <div class="device-title">
                    <strong>{{ device.name }}</strong>
                    <span class="device-type">{{ device.type }}</span>
                  </div>
                  <p>
                    {{ device.point }} · {{ device.last }}
                    <span class="battery-inline"><BatteryRing :value="device.battery" /><small>{{ device.battery }}%</small></span>
                  </p>
                </div>
              </div>
              <div class="device-status">
                <SignalBars :value="signalLevel(device)" />
                <i class="state-dot" :class="stateClass(device)"></i>
                <span>{{ device.state }}</span>
              </div>
              <div class="device-score">
                <strong>{{ device.aiHealthScore != null ? Number(device.aiHealthScore).toFixed(1) : '—' }}</strong>
                <small>AI 分</small>
              </div>
            </article>
          </div>
          <div class="panel-footer pagination-bar">
            <span>共 {{ paging.total }} 条 · 第 {{ paging.page }}/{{ paging.pages || 1 }} 页</span>
            <div class="detail-utility">
              <button class="secondary-btn" :disabled="paging.page <= 1" @click="changePage(-1)">上一页</button>
              <button class="secondary-btn" :disabled="paging.page >= (paging.pages || 1)" @click="changePage(1)">下一页</button>
            </div>
          </div>
        </section>

        <!-- 槽外：详情区恒为组（`.is-group` 去材质，区头 20/600 + 上留白 32） -->
        <section class="panel system-panel is-group">
          <div class="panel-header compact">
            <div>
              <h2>设备详情</h2>
            </div>
            <span class="health-label"><i class="state-dot" :class="selectedDevice ? stateClass(selectedDevice) : 'is-offline'"></i>{{ selectedDevice?.state }}</span>
            <button
              v-if="selectedDevice && detailOverflowCount > 0"
              type="button"
              class="system-head-more"
              @click="detailOverlayOpen = true"
            >全部字段</button>
          </div>
          <div v-if="selectedDevice" class="system-list kv-grid">
            <div v-for="f in detailBaseFields" :key="f.key">
              <span><component :is="f.icon" :size="16" />{{ f.label }}</span>
              <strong>{{ f.value }}</strong>
            </div>
          </div>

          <!-- AI 设备健康研判：无底无框 + 左 3px 色条 + 2px 细轨 + 圆点理由 -->
          <div v-if="selectedDevice" class="ai-health-card ai-health-sect">
            <div class="ai-card-head">
              <div class="ai-head-main">
                <small><Cpu :size="12" />AI 设备健康研判</small>
                <div class="ai-score-row">
                  <AiHealthMatrix
                    v-if="selectedDevice.aiHealthScore != null"
                    :value="scoreText(selectedDevice)"
                    class="detail-matrix"
                    style="width: 120px"
                  />
                  <strong v-if="selectedDevice.aiHealthScore != null" class="ai-tag ai-tag-alpha">
                    {{ aiHealthLabel(selectedDevice.aiHealthLevel) }}
                  </strong>
                  <strong v-else class="ai-no-score" aria-label="AI 暂未评分">—</strong>
                </div>
              </div>
              <span v-if="selectedDevice.aiAnalyzedAt" class="ai-card-time">{{ formatDateTimeText(selectedDevice.aiAnalyzedAt) }}</span>
            </div>
            <div v-if="selectedDevice.aiAnomalyScore != null" class="ai-health-meters">
              <div class="ai-meter">
                <small>异常分</small>
                <div class="ai-bar-track">
                  <i :class="meterTone(selectedDevice.aiAnomalyScore)" :style="{ width: selectedDevice.aiAnomalyScore + '%' }"></i>
                </div>
                <strong>{{ Number(selectedDevice.aiAnomalyScore).toFixed(1) }}</strong>
              </div>
              <div class="ai-meter">
                <small>预测风险</small>
                <div class="ai-bar-track">
                  <i :class="meterTone(selectedDevice.aiForecastRisk)" :style="{ width: selectedDevice.aiForecastRisk + '%' }"></i>
                </div>
                <strong>{{ Number(selectedDevice.aiForecastRisk).toFixed(1) }}</strong>
              </div>
            </div>
          </div>

          <div class="heading-actions" style="padding: 0 20px 18px; justify-content: flex-end;">
            <PermissionButton permission="devices:edit" :icon="Wrench" @click="async ({ allowed, reason }) => {
              if (!allowed) return emit('notify', reason)
              await diagnoseDevice()
            }">诊断</PermissionButton>
            <PermissionButton permission="devices:delete" :icon="Trash2" @click="async ({ allowed, reason }) => {
              if (!allowed) return emit('notify', reason)
              await deleteDevice()
            }">删除</PermissionButton>
            <button class="primary-btn" @click="openDetail">查看详情页</button>
          </div>
        </section>
      </div>
    </template>

    <!-- 新增设备弹窗：portal 到 body，确保 fixed 弹层不进入页面滚动容器 -->
    <Teleport to="body">
    <div v-if="newDialog && newForm" class="modal-mask" @click.self="newDialog = false">
      <div class="modal-card" data-tier="m2">
        <h3><PencilLine :size="16" />新增设备</h3>
        <div class="modal-row">
          <label>设备编码 <span class="required">*</span>
            <input v-model="newForm.code" placeholder="如：SENSOR-001" />
          </label>
          <label>设备名称 <span class="required">*</span>
            <input v-model="newForm.name" placeholder="如：青龙坡位移监测站" />
          </label>
        </div>
        <div class="modal-row">
          <label>设备类型
            <select v-model="newForm.type">
              <option v-for="t in deviceTypeOptions" :key="t" :value="t">{{ t }}</option>
            </select>
          </label>
          <label>状态
            <select v-model="newForm.status">
              <option v-for="s in deviceStatusOptions" :key="s" :value="s">{{ s }}</option>
            </select>
          </label>
        </div>
        <label>安装位置
          <input v-model="newForm.location" placeholder="如：青龙坡 · 龙安镇" />
        </label>
        <div class="modal-row">
          <label>经度
            <input v-model="newForm.lng" type="number" step="0.0001" placeholder="如：107.21" />
          </label>
          <label>纬度
            <input v-model="newForm.lat" type="number" step="0.0001" placeholder="如：30.61" />
          </label>
        </div>
        <div class="modal-actions">
          <button class="ghost-btn" :disabled="submittingNew" @click="newDialog = false">取消</button>
          <button class="primary-btn" :disabled="submittingNew" @click="submitNew">
            <span v-if="submittingNew" class="btn-spinner" />
            {{ submittingNew ? '提交中...' : '确认新增' }}
          </button>
        </div>
      </div>
    </div>
    </Teleport>

    <!-- §13 第四类「覆盖层」：详情字段超 8 行的部分在此展开，不进页面滚动容器 -->
    <DetailOverlay
      :open="detailOverlayOpen"
      title="设备全部字段"
      :subtitle="selectedDevice?.name ?? ''"
      :fields="detailOverlayFields"
      @close="detailOverlayOpen = false"
    />
  </div>
</template>

<style scoped>
/* §13 视口锁定：不动层（指标带 / 详情） + 唯一滚动层（列表卡） */
.page-shell {
  display: flex;
  flex: 1;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
  overflow: hidden;

  /* 与 WarningsPage 一致：本页是高度容器，主角图档位与矮屏降级都按可用高度判定 */
  container-type: size;
  container-name: page;
}

.page-shell > .stat-strip,
.page-shell > .hero-chart,
.page-shell > .loading-container {
  flex: 0 0 auto;
}

/* 主角图下留白 16 → 12：固定层 421 → 417，落进 §13.4 的 380–420 预算 */
.page-shell > .hero-chart {
  margin-bottom: var(--space-sm, 12px);
}

/* 趋势接口失败：只留一句状态，不画假曲线；高度由 --hero-h 撑住，固定栈不跳 */
.hero-chart-note {
  margin: 0;
  padding: 8px 0;
  color: var(--c-text-3-ink);
  font-size: 13px;
}

.page-shell > .content-grid {
  flex: 1 1 auto;
  min-block-size: var(--stack-gutter, 240px);
  grid-template-rows: minmax(0, 1fr);

  /* §13.6 断点语义：基准双列由本页声明，压过全局 @media(width<=1180)/(<=1024) 的 1fr。
     单列只在「可用宽度不足」时出现 —— 判定走容器查询，不再按视口写补丁。 */
  grid-template-columns: minmax(0, 1.65fr) minmax(280px, 0.85fr);
  container-type: inline-size;
  container-name: content;
}

/* 容器查询不能作用于容器自身：列切换声明在等宽的父容器 page 上（两者 inline-size 相同）。
   660px ≈ 1180 视口减去 260 侧栏与 48 内边距后仍能放下 280px 详情列的下限。 */
@container page (width < 660px) {
  .page-shell > .content-grid {
    grid-template-columns: 1fr;
  }
}

/* 列表卡 = 本页唯一 overflow-y:auto 容器；表头（含操作区）与分页条 sticky 固定在容器内 */
.warning-panel.dg-scroll {
  min-block-size: 0;
  overflow-x: hidden;
}

.warning-panel .panel-header.compact {
  position: sticky;
  top: 0;
  z-index: var(--z-sticky, 20);
  flex: 0 0 auto;
  background: var(--c-surface);
}

.warning-panel .pagination-bar {
  position: sticky;
  bottom: 0;
  z-index: var(--z-sticky, 20);
  flex: 0 0 auto;
  background: var(--c-surface);
}

.page-shell svg,
.page-shell img {
  min-width: 0;
}

@media (width <= 900px) {
  .page-shell,
  .page-shell > .content-grid,
  .warning-panel.dg-scroll {
    block-size: auto;
    min-block-size: 0;
    overflow: visible;
  }

  /* 解锁后父链（content-slot）在 auto 高度里塌成 0，page-shell 跟着 0。
     两个修法叠加：flex-basis 回到 auto + 给一屏下限，页面才有可滚动的高度。
     900×900 实测：修复前 shell=0 / list=0 / detail=16，修复后 shell≥900 / list=1187 / detail=383。 */
  .page-shell {
    flex: 0 0 auto;
    min-block-size: 100dvh;
  }

  /* 解锁态唯一布局：单列整页滚动（视口语义，容器查询管不到「是否锁定」）。
     flex 必须回到 0 0 auto：锁定态用 1 1 auto 把网格钉在剩余高度里，
     而网格项带 overflow:hidden 时自动最小尺寸为 0，行会被压到装不下内容
     （900×900 实测：详情面板 549 的内容被压成 304 并裁切）。 */
  .page-shell > .content-grid {
    flex: 0 0 auto;
    grid-template-columns: 1fr;
    grid-template-rows: auto;
  }

  .warning-panel .panel-header.compact,
  .warning-panel .pagination-bar {
    position: static;
  }

}

.loading-container {
  padding: 24px;
}

.modal-mask {
  position: fixed;
  inset: 0;
  background: rgb(15 32 38 / 45%);
  display: grid;
  place-items: center;
  z-index: 100;
}

.modal-card {
  width: min(480px, 92vw);
  background: var(--c-surface);
  border-radius: var(--radius-container);
  padding: 22px;
  box-shadow: 0 24px 60px rgb(0 0 0 / 24%);
}

.modal-card h3 {
  margin: 0 0 16px;
  color: var(--c-text);
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 16px;
}

.modal-card label {
  display: block;
  margin-bottom: 14px;
  color: var(--c-brand-deep);
  font-size: 12px;
  font-weight: 600;
}

.modal-card input,
.modal-card select {
  display: block;
  width: 100%;
  margin-top: 6px;
  padding: 8px 10px;
  border: 1px solid rgb(60 60 67 / 10%);
  border-radius: var(--radius-inner);
  background: var(--c-surface-2);
  color: var(--c-ink-1);
  font-size: 12px;
  outline: none;
  transition: border-color 0.2s;
  box-sizing: border-box;
}

.modal-card input:focus,
.modal-card select:focus {
  border-color: var(--c-brand);
}

.modal-card .required {
  color: var(--c-danger-strong);
}

.modal-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.modal-row label {
  margin-bottom: 14px;
}

.modal-actions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
  margin-top: 18px;
}

.ghost-btn {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 6px 14px;
  border: 1px solid rgb(60 60 67 / 10%);
  background: var(--c-surface);
  color: var(--c-brand-deep);
  border-radius: var(--radius-inner);
  cursor: pointer;
  font-size: 12px;
  transition: background 0.2s;
}

.ghost-btn:hover {
  background: var(--c-bg);
}

.ghost-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.primary-btn {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 6px 14px;
  border: 0;
  background: var(--c-brand);
  color: var(--c-on-brand);
  border-radius: var(--radius-inner);
  cursor: pointer;
  font-size: 12px;
  transition: background 0.2s;
}

.primary-btn:hover {
  background: #256b6c;
}

.primary-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  border: 2px solid rgb(255 255 255 / 30%);
  border-top-color: var(--c-surface);
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

/* ═══ Phase 3 · 槽 3：四联 KPI 合并为一条连续材质带 ═══ */
.stat-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  min-height: 60px;

  /* 24 → 20：把固定层压进 §13.4 的 380–420 预算（1440×900 实测 429 → 417） */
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

.kpi-dot.is-orange {
  color: var(--c-warning-ink);
}

.kpi-dot.is-red {
  color: var(--c-danger-ink);
}

.kpi-dot.is-yellow {
  color: var(--c-warning-strong);
}

.stat-value {
  color: var(--c-ink-1);
  font-size: 30px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.stat-value small {
  margin-left: 4px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  font-weight: 400;
}

/* ═══ Phase 3 · 槽 2：全页唯一材质卡（列表）═══ */
.device-rows {
  display: flex;
  flex-direction: column;
}

.device-row {
  position: relative;
  display: grid;
  grid-template-columns: minmax(320px, 1fr) 88px 96px;
  align-items: center;
  min-height: 88px;
  padding: 0 20px;
  border-bottom: 1px solid var(--c-border-2);
  cursor: pointer;
}

.device-row:first-child {
  border-top: 1px solid var(--c-border-2);
}

.device-row:hover {
  background: var(--c-brand-mist);
}

.device-row.is-selected {
  box-shadow: inset 3px 0 0 var(--c-brand);
}

.device-identity {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.device-glyph {
  display: inline-flex;
  flex: 0 0 20px;
  align-items: center;
  justify-content: center;
  color: var(--c-text-3-ink);
}

.glyph-dot {
  width: 8px;
  height: 8px;
  background: var(--c-text-3-ink);
  border-radius: 50%;
}

.device-copy {
  min-width: 0;
}

.device-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.device-title strong {
  color: var(--c-ink-1);
  font-size: 14px;
  font-weight: 600;
}

.device-type {
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.device-copy p {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin: 4px 0 0;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.battery-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
}

/* 状态贴状态列左缘；色点 + 文字双编码 */
.device-status {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.state-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.state-dot.is-online {
  background: var(--c-brand);
}

.state-dot.is-offline {
  background: var(--c-warning-ink);
}

.device-score {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.device-score strong {
  color: var(--c-ink-1);
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.device-score small {
  color: var(--c-text-3-ink);
  font-size: 12px;
}

/* ═══ Phase 3 · 详情区（.is-group 去材质）═══
   §13：详情区在不动层，本身不滚动，内容以 kv-grid 两列铺开 */
.system-panel.is-group {
  overflow: hidden;
  padding-top: 32px;
  background: none;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.system-panel.is-group h2 {
  color: var(--c-ink-1);
  font-size: 20px;
  font-weight: 600;
}

.system-panel {
  container-type: size;
  container-name: system-panel;
}

.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 24px;
}

.kv-grid > div {
  display: flex;
  height: 40px;
  align-items: center;
  justify-content: space-between;
  border: 0;
}

.kv-grid span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  white-space: nowrap;
}

.kv-grid strong {
  color: var(--c-ink-1);
  font-size: 14px;
  font-weight: 500;
}

/* AI 研判块：无底无框 + 左 3px 色条 + 2px 细轨 + 圆点理由 */
.ai-health-sect {
  padding: 24px 0 0 20px;
  background: none;
  border: 0;
  border-left: 3px solid var(--c-brand);
  border-radius: 0;
  box-shadow: none;
}

.ai-head-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-score-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.ai-tag-alpha {
  padding: 2px 8px;
  border-radius: var(--radius-inner, 10px);
  background: color-mix(in srgb, var(--c-brand) 8%, transparent);
  color: var(--c-brand-deep);
  font-size: 12px;
  font-weight: 500;
}

.ai-no-score {
  color: var(--c-text-3-ink);
}

.ai-bar-track {
  height: 2px;
  background: var(--c-border-2);
  border-radius: 0;
}

.ai-bar-track i {
  display: block;
  height: 2px;
}

.ai-bar-track i.is-low {
  background: var(--c-brand);
}

.ai-bar-track i.is-mid {
  background: var(--c-warning-ink);
}

.ai-bar-track i.is-high {
  background: var(--c-danger-ink);
}

/* §13.5 详情「全部字段」入口：放在区头，不占字段行高 */
.system-head-more {
  padding: 2px 6px;
  color: var(--c-text-3-ink);
  font-size: 12px;
  background: none;
  border: 0;
  border-radius: var(--r-sm, 8px);
  cursor: pointer;
}

.system-head-more:hover {
  background: var(--c-brand-mist);
  color: var(--c-ink-1);
}

/* 矮屏压实（§13.5）：详情面板高度不足时收紧行高与留白，
   被收起的字段与明细仍在覆盖层可达 —— 不裁切、不出现第二个滚动容器。 */
@container system-panel (height < 560px) {
  .system-panel.is-group {
    padding-top: 16px;
  }

  .kv-grid > div {
    height: 30px;
  }

  .ai-health-sect {
    padding-top: 8px;
  }
}

/* 更矮（含 900 / 768 视口装下主角图后）：优先收细则与后两行字段 */
@container system-panel (height < 520px) {
  .ai-health-meters {
    display: none;
  }

  .kv-grid > div:nth-child(n + 3) {
    display: none;
  }
}


/* 列表卡自身是宽度容器：窄列时三列栅格按比例收，不让内容把行撑破 */
.warning-panel {
  container-type: inline-size;
  container-name: list-panel;
}

@container list-panel (width < 560px) {
  .device-row {
    grid-template-columns: minmax(0, 1fr) 64px 68px;
    padding: 0 14px;
  }

  .device-title strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

/* 详情面板窄于 380px 时，kv 两列会把标签挤成两行 —— 降为一行一字段 */
@container system-panel (width < 380px) {
  .kv-grid {
    grid-template-columns: 1fr;
  }
}

/* §13 解锁态（≤900）：详情面板在锁定态是 size 容器（供「矮屏压实」的高度查询）。
   size containment 会让 auto 高度「当作没有内容」来算 —— 解锁态没有可分配高度，
   面板只剩 padding+区头（实测 92 / 32px），内容被 overflow:hidden 裁掉。
   解锁态不需要高度查询，直接取消容器化；配合上面网格的 flex 0 0 auto，
   面板才回到内容高度（实测 583 / 526，内容 549 / 480 不再裁切）。
   **必须写在 .system-panel 基类之后**：同特异性下靠源序取胜，写前面会被覆盖。 */
@media (width <= 900px) {
  .system-panel {
    container-type: normal;
  }
}
</style>