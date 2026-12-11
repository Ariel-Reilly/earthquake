<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { AlertTriangle, Gauge, Layers3, MapPin, MessageSquareText, Radio, Cpu, Stethoscope, PencilLine, Trash2, Wrench } from 'lucide-vue-next'
import PermissionButton from '../../components/PermissionButton.vue'
import SkeletonTable from '../../components/common/SkeletonTable.vue'
import SignalBars from '../../components/ui/SignalBars.vue'
import BatteryRing from '../../components/ui/BatteryRing.vue'
import AiHealthMatrix from '../../components/ui/AiHealthMatrix.vue'
import IconDisasterGateway from '../../components/icons/IconDisasterGateway.vue'
import IconDisasterCamera from '../../components/icons/IconDisasterCamera.vue'
import { dashboardApi } from '../../services/dashboardApi'
import { formatDateTimeText } from '../../utils/dateText'

const emit = defineEmits(['notify'])
const router = useRouter()
const devices = ref([])
const selectedDeviceId = ref(null)
const loading = ref(true)
const paging = ref({ page: 1, size: 10, total: 0, totalPages: 0, pages: 0 })
const aiHealthMap = ref(new Map())
const newDialog = ref(false)
const newForm = ref(null)
const submittingNew = ref(false)

const deviceTypeOptions = ['传感器', '摄像头', '基站', '网关', '其他']
const deviceStatusOptions = ['在线', '离线']

const selectedDevice = computed(() => devices.value.find((item) => item.id === selectedDeviceId.value) ?? devices.value[0] ?? null)
const onlineCount = computed(() => devices.value.filter((item) => item.state === '在线').length)
const offlineCount = computed(() => devices.value.filter((item) => item.state === '离线').length)
/** AI 标 CRITICAL 的设备数 —— 需立即处置 */
const aiCriticalCount = computed(() => devices.value.filter((d) => d.aiHealthLevel === 'CRITICAL').length)
/** AI 标 WARN/ATTENTION 的设备数 —— 关注 */
const aiAttentionCount = computed(() => devices.value.filter((d) => d.aiHealthLevel === 'WARN' || d.aiHealthLevel === 'ATTENTION').length)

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
  <div>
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
          <strong class="stat-value">{{ aiCriticalCount }}<small>台</small></strong>
        </div>
        <div class="stat-cell">
          <span class="stat-cell-head"><i class="kpi-dot is-yellow"></i>AI 关注</span>
          <strong class="stat-value">{{ aiAttentionCount }}<small>台</small></strong>
        </div>
      </div>

      <div class="content-grid">
        <section class="panel warning-panel" data-tier="m2">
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
          </div>
          <div v-if="selectedDevice" class="system-list kv-grid">
            <div><span><Radio :size="16" />设备编号</span><strong>{{ selectedDevice.name }}</strong></div>
            <div><span><Layers3 :size="16" />设备类型</span><strong>{{ selectedDevice.type }}</strong></div>
            <div><span><MapPin :size="16" />绑定点位</span><strong>{{ selectedDevice.point }}</strong></div>
            <div><span><MessageSquareText :size="16" />最近上报</span><strong>{{ selectedDevice.last }}</strong></div>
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
            <ul v-if="selectedDevice.aiReasoning?.length" class="ai-health-reasons">
              <li v-for="(r, i) in selectedDevice.aiReasoning.slice(0, 3)" :key="i">{{ r }}</li>
            </ul>
            <div v-if="selectedDevice.aiSuggestedActions?.length" class="ai-health-actions">
              <small>建议：</small>
              <span v-for="(a, i) in selectedDevice.aiSuggestedActions.slice(0, 2)" :key="i" class="ai-action-pill">{{ a }}</span>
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

    <!-- 新增设备弹窗 -->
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
  </div>
</template>

<style scoped>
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
  padding: 24px;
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

/* ═══ Phase 3 · 详情区（.is-group 去材质）═══ */
.system-panel.is-group {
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

.ai-health-reasons li::before {
  content: '';
  display: inline-block;
  width: 4px;
  height: 4px;
  margin-right: 6px;
  background: currentcolor;
  border-radius: 50%;
  vertical-align: 2px;
}

.ai-health-actions .ai-action-pill {
  background: color-mix(in srgb, var(--c-brand) 8%, transparent);
}
</style>
