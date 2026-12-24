<template>
  <!-- 06 隐患核验（v7 设计稿 + 真实会签队列 / AI 研判 / 设备时序） -->
  <div class="v7page">
    <div class="stage" style="gap:14px">
      <div class="ph">
        <div>
          <h1>隐患核验</h1>
          <p>{{ pendingCount }} 条待核验　·　已核验 {{ verifiedCount }} 条　·　会签转派 {{ transferCount }} 条　·　AI 初筛置信度 ≥ 0.85 自动通过</p>
        </div>
        <div class="sp"></div>
        <div class="seg">
          <span :class="{ on: tab === 'pending' }" @click="tab = 'pending'">待核验 {{ pendingCount }}</span>
          <span :class="{ on: tab === 'verified' }" @click="tab = 'verified'">已核验 {{ verifiedCount }}</span>
          <span :class="{ on: tab === 'transfer' }" @click="tab = 'transfer'">会签转派 {{ transferCount }}</span>
        </div>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <!-- 单一工作面：队列 / 证据 / 结论 -->
      <div class="panel" style="flex:1;min-height:0;display:grid;grid-template-columns:264px 1fr 292px;gap:0;overflow:hidden">
        <!-- 左：核验队列 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line)">
          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 16px;border-bottom:1px solid var(--line)">
            <b style="font-size:13px;font-weight:600">{{ tabLabel }}队列</b><span style="font-size:11.5px;color:var(--ink3)">{{ queue.length }} 条 · 按风险排序</span>
          </div>
          <div class="scrolly" style="flex:1;min-height:0">
            <div v-if="!queue.length" class="v7empty" style="min-height:160px"><b>该状态下暂无记录</b></div>
            <div
              v-for="it in queue"
              :key="it.id"
              style="padding:12px 16px;border-bottom:1px solid #1B2023;cursor:pointer"
              :style="selectedId === it.id ? { borderLeft: '3px solid ' + riskColor(it.riskLevel), background: 'linear-gradient(90deg,rgba(242,114,93,.14),rgba(242,114,93,.02) 70%)', paddingLeft: '13px' } : {}"
              @click="selectedId = it.id"
            >
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <input
                  v-if="tab === 'pending'"
                  type="checkbox"
                  :checked="checkedIds.includes(it.id)"
                  style="flex:none;accent-color:#2EC4A6;cursor:pointer"
                  @click.stop="toggleCheck(it.id)"
                />
                <b style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1" :style="{ fontWeight: selectedId === it.id ? 600 : 500 }">{{ it.hazardName || it.title }}</b>
                <span class="bd" :class="riskTone(it.riskLevel)">{{ it.riskLevel || '关注' }}</span>
              </div>
              <div class="mono" style="font-size:11.5px;color:var(--ink3);margin-top:4px">{{ it.eventCode }}</div>
              <div style="display:flex;gap:6px;margin-top:7px;flex-wrap:wrap">
                <span class="bd" :class="stateBadge(it.state).tone">{{ stateBadge(it.state).label }}</span>
                <span class="bd" :class="it.assignee ? 'g' : 'k'">{{ it.assignee ? '已认领' : '待认领' }}</span>
                <span v-if="it.transferred" class="bd i">已转派 {{ it.transferredTo || '' }}</span>
              </div>
            </div>
          </div>
          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-top:1px solid var(--line)">
            <span style="font-size:12px;color:var(--ink3)">已勾选 {{ checkedIds.length }} 条</span>
            <a class="lnk" @click="batchConfirm">批量通过</a>
          </div>
        </div>

        <!-- 中：证据链 -->
        <div style="display:flex;flex-direction:column;min-height:0;min-width:0">
          <template v-if="!selected">
            <div class="v7empty"><b>请选择左侧核验项</b><span>查看证据链并提交核验结论</span></div>
          </template>
          <template v-else>
            <div style="flex:none;display:flex;align-items:center;gap:8px;padding:13px 18px;border-bottom:1px solid var(--line)">
              <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
              <b style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">证据链 · {{ selected.hazardName || selected.title }}</b>
              <span style="font-size:11.5px;color:var(--ink3);flex:none">4 类 · 已齐 {{ evidenceReady }} 项</span>
              <a class="lnk" style="margin-left:auto;flex:none" @click="openHazard">查看灾害点 →</a>
            </div>
            <div style="flex:1;min-height:0;display:grid;grid-template-columns:1.08fr 1fr">
              <!-- 现场影像 -->
              <div style="position:relative;overflow:hidden;border-right:1px solid var(--line)">
                <div style="position:absolute;inset:0;background:url('/v7-terrain.webp') 42% 50%/cover no-repeat"></div>
                <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(6,10,12,.25),rgba(6,10,12,.55))"></div>
                <div style="position:absolute;left:14px;top:14px;display:flex;gap:6px;flex-wrap:wrap">
                  <span class="bd g" style="background:rgba(9,18,16,.85)">现场照片 · {{ attachmentCount }} 张</span>
                  <span class="bd k" style="background:rgba(9,12,13,.75)">{{ selected.hazardCode }}</span>
                  <span class="bd k" style="background:rgba(9,12,13,.75)">{{ hazardTypeName(selected.hazardType) }}</span>
                </div>
                <div v-if="!attachmentCount" style="position:absolute;left:0;right:0;top:45%;text-align:center;font-size:12.5px;color:rgba(255,255,255,.72);text-shadow:0 1px 3px #000">该隐患点暂无已上传现场照片</div>
                <div style="position:absolute;left:0;right:0;bottom:0;padding:12px 14px;background:linear-gradient(0deg,rgba(0,0,0,.82),transparent);display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:12px;color:#fff;white-space:nowrap">
                  <span style="overflow:hidden;text-overflow:ellipsis">{{ hazard?.threatObject || selected.title }}</span>
                  <span class="mono" style="font-size:11px;opacity:.8">{{ fmtMd(selected.discoveredAt) }} 发现</span>
                </div>
              </div>
              <!-- 证据清单 -->
              <div class="scrolly" style="display:flex;flex-direction:column;min-height:0">
                <div style="flex:1;min-height:0;display:flex;flex-direction:column;padding:12px 18px 10px;border-bottom:1px solid #1B2023">
                  <div style="flex:none;display:flex;justify-content:space-between;align-items:center">
                    <b style="font-size:13px;font-weight:600">{{ metricLabel }}曲线</b>
                    <span class="bd" :class="metricSeries.length ? 'g' : 'k'">{{ metricSeries.length ? '已传' : '缺失' }}</span>
                  </div>
                  <svg id="chart-ev" style="width:100%;flex:1;min-height:140px;margin-top:6px"></svg>
                  <div class="mono" style="flex:none;font-size:11.5px;color:var(--ink3);white-space:nowrap">
                    <template v-if="metricSeries.length">最新 {{ metricSeries[metricSeries.length - 1] }} {{ metricUnit }} · 样本 {{ metricSeries.length }} 期<template v-if="threshold != null"> · 阈值 {{ threshold }}{{ metricUnit }}</template></template>
                    <template v-else>该点位暂未接入监测设备或无时序读数</template>
                  </div>
                  <div style="flex:none;display:grid;grid-template-columns:repeat(3,1fr);border-top:1px solid #1B2023;padding-top:10px;margin-top:10px">
                    <div><div style="font-size:11.5px;color:var(--ink3)">当前值</div><div class="mono" style="font-size:13px;font-weight:500;margin-top:2px">{{ metricSeries.length ? metricSeries[metricSeries.length - 1] + ' ' + metricUnit : '—' }}</div></div>
                    <div style="border-left:1px solid #1B2023;padding-left:12px"><div style="font-size:11.5px;color:var(--ink3)">序列均值</div><div class="mono" style="font-size:13px;font-weight:500;margin-top:2px">{{ metricAvg }}</div></div>
                    <div style="border-left:1px solid #1B2023;padding-left:12px"><div style="font-size:11.5px;color:var(--ink3)">超限状态</div><div class="mono" :class="metricOver ? 'c-r' : ''" style="font-size:13px;font-weight:500;margin-top:2px">{{ threshold == null ? '未设阈值' : metricOver ? '已超限' : '未超限' }}</div></div>
                  </div>
                </div>
                <div style="flex:none;display:flex;justify-content:space-between;align-items:center;padding:12px 18px;border-bottom:1px solid #1B2023">
                  <div>
                    <div style="display:flex;align-items:center;gap:8px"><b style="font-size:13px;font-weight:600">监测原始读数</b><span class="bd" :class="metricSeries.length ? 'g' : 'k'">{{ metricSeries.length ? '已传' : '缺失' }}</span></div>
                    <div style="font-size:11.5px;color:var(--ink3);margin-top:4px">{{ device ? deviceTypeName(device.type) + ' · ' + device.deviceCode : '无关联设备' }}<template v-if="device"> · {{ device.state }}</template></div>
                  </div>
                  <div class="mono" style="font-size:20px;font-weight:500;white-space:nowrap">{{ metricSeries.length }}<span style="font-size:11.5px;color:var(--ink3);margin-left:4px;font-weight:400">条</span></div>
                </div>
                <div style="flex:none;padding:11px 18px;border-bottom:1px solid #1B2023">
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <b style="font-size:13px;font-weight:600">认领与会签</b>
                    <span class="bd" :class="selected.assignee ? 'g' : 'y'">{{ selected.assignee ? '已认领' : '待认领' }}</span>
                  </div>
                  <div style="display:flex;gap:18px;margin-top:8px;font-size:12.5px;flex-wrap:wrap">
                    <span v-if="selected.assignee" style="display:inline-flex;align-items:center;gap:6px;color:var(--ink2)"><span style="width:20px;height:20px;border-radius:50%;background:var(--tint);color:var(--green2);display:inline-grid;place-items:center;font-size:10.5px">{{ (selected.assignee || '?')[0].toUpperCase() }}</span>{{ selected.assignee }} 已认领 <s class="mono" style="font-size:11px;color:var(--ink3);text-decoration:none">{{ fmtMd(selected.updatedAt) }}</s></span>
                    <span v-else style="display:inline-flex;align-items:center;gap:6px;color:var(--ink3)">尚无人员认领</span>
                    <span v-if="selected.transferred" style="color:var(--ink2)">已转派 → {{ selected.transferredTo }}</span>
                  </div>
                </div>
                <div style="flex:none;display:flex;justify-content:space-between;align-items:center;padding:11px 18px" :style="hazard?.lastInspectionAt ? '' : 'background:rgba(242,114,93,.05)'">
                  <div>
                    <div style="display:flex;align-items:center;gap:8px"><b style="font-size:13px;font-weight:600">历史巡检</b><span class="bd" :class="hazard?.lastInspectionAt ? 'g' : 'r'">{{ hazard?.lastInspectionAt ? '已有' : '缺失' }}</span></div>
                    <div style="font-size:11.5px;color:var(--ink3);margin-top:4px">{{ hazard?.lastInspectionAt ? '最近巡检 ' + fmtMd(hazard.lastInspectionAt) : '同点位历史巡检记录尚未上传' }}</div>
                  </div>
                  <a class="lnk" @click="openHazard">查看 →</a>
                </div>
              </div>
            </div>
            <!-- AI 初筛条 -->
            <div style="flex:none;display:flex;align-items:center;gap:14px;padding:11px 18px;border-top:1px solid var(--line)">
              <span style="width:30px;height:30px;border-radius:7px;background:linear-gradient(160deg,#2B3350,#1B2133);border:1px solid #3C4870;display:grid;place-items:center;font-size:11.5px;font-weight:600;color:#B9C6F5;flex:none">AI</span>
              <span style="font-size:12.5px;color:var(--ink3);flex:none">初筛结论</span>
              <b style="font-size:13px;font-weight:500;flex:none">建议 <span :class="aiRiskTone">{{ aiRiskText }}</span></b>
              <div style="flex:1;height:4px;border-radius:2px;background:#1E2326;overflow:hidden;margin-left:6px"><u :style="{ width: Math.round(aiConfidence * 100) + '%' }" style="display:block;height:100%;border-radius:2px;background:linear-gradient(90deg,#2BBEA0,#8AA6F0)"></u></div>
              <span class="mono" style="font-size:17px;font-weight:600;flex:none">{{ aiConfidence.toFixed(2) }}</span>
              <span class="mono" style="font-size:11px;color:var(--ink3);flex:none">{{ ai?.model || 'AI 未研判' }}<template v-if="ai?.riskScore != null"> · 分 {{ Number(ai.riskScore).toFixed(1) }}</template></span>
            </div>
          </template>
        </div>

        <!-- 右：核验结论 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--line)">
          <div style="flex:none;display:flex;align-items:center;gap:8px;padding:13px 18px;border-bottom:1px solid var(--line)">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13px;font-weight:600">核验结论</b>
            <span style="font-size:11.5px;color:var(--ink3)">{{ selected ? (selected.assignee ? '待提交' : '请先认领') : '—' }}</span>
          </div>
          <template v-if="selected">
            <div style="flex:none;padding:2px 18px 0">
              <div style="display:flex;justify-content:space-between;align-items:center;height:44px;border-bottom:1px solid #1B2023;font-size:13px;gap:10px"><span style="color:var(--ink3);flex:none">隐患</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ selected.hazardName || selected.title }}</span></div>
              <div style="display:flex;justify-content:space-between;align-items:center;height:44px;border-bottom:1px solid #1B2023;font-size:13px"><span style="color:var(--ink3)">上报等级</span><span class="bd" :class="riskTone(selected.riskLevel)">{{ selected.riskLevel || '关注' }}</span></div>
              <div style="display:flex;justify-content:space-between;align-items:center;height:44px;border-bottom:1px solid #1B2023;font-size:13px"><span style="color:var(--ink3)">来源</span><span>{{ selected.source === 'AI_AUTO' ? 'AI 自动识别' : '人工上报' }}</span></div>
              <div style="display:flex;justify-content:space-between;align-items:center;height:44px;border-bottom:1px solid #1B2023;font-size:13px"><span style="color:var(--ink3)">区县</span><span>{{ regionName(selected.regionCode) }}</span></div>
              <div style="display:flex;justify-content:space-between;align-items:center;height:44px;border-bottom:1px solid #1B2023;font-size:13px"><span style="color:var(--ink3)">最近更新</span><span class="mono">{{ fmtMd(selected.updatedAt) }}</span></div>
              <div style="display:flex;justify-content:space-between;align-items:center;height:44px;border-bottom:1px solid #1B2023;font-size:13px"><span style="color:var(--ink3)">会签人</span><span>{{ selected.assignee || '未认领' }}</span></div>
            </div>
            <div style="flex:1;min-height:0;padding:14px 18px 0;display:flex;flex-direction:column">
              <div style="font-size:12px;color:var(--ink3);margin-bottom:6px">核验意见</div>
              <textarea
                v-model="opinion"
                class="v7ov-in"
                rows="4"
                style="flex:none;resize:none;line-height:1.7"
                placeholder="填写核验意见（通过核验时一并写入）"
                :disabled="!isPendingSelected"
              ></textarea>
              <div v-if="!isPendingSelected" style="font-size:11.5px;color:var(--ink3);margin-top:8px">该记录已{{ stateBadge(selected.state).label }}，仅可查看。</div>
            </div>
            <div style="flex:none;padding:14px 18px 16px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:10px">
              <template v-if="isPendingSelected">
                <!-- 待确认（DETECTED）必须先认领进入确认中，才能通过/退回/转派；不能凭历史残留的 assignee 判断 -->
                <template v-if="selected.state === 'DETECTED'">
                  <span class="btn" style="width:100%" @click="claimSelected">认领并核验</span>
                </template>
                <template v-else>
                  <span class="btn" style="width:100%" @click="confirmSelected">通过核验</span>
                  <div style="display:flex;gap:10px">
                    <span class="btn gh" style="flex:1" @click="rejectSelected">退回补证</span>
                    <span class="btn gh" style="flex:1" @click="openTransfer">转派</span>
                  </div>
                </template>
              </template>
              <span v-else class="bd g" style="height:32px;padding:0 12px;font-size:12.5px;justify-content:center">已核验 · {{ stateBadge(selected.state).label }}</span>
              <div style="font-size:11.5px;color:var(--ink3);text-align:center;margin-top:2px">提交后写入审计日志并通知上报人</div>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- 转派 -->
    <V7Modal :open="transferOpen" title="转派核验" :width="440" @close="transferOpen = false">
      <div class="v7ov-row"><span>转派给</span>
        <select v-model="transferTo">
          <option value="">请选择核验人</option>
          <option v-for="u in users" :key="u.id" :value="u.username">{{ u.realName || u.username }}（{{ u.username }} · {{ u.roleCode }}）</option>
        </select>
      </div>
      <div class="v7ov-row"><span>转派说明</span><input v-model="transferReason" class="v7ov-in" placeholder="如：需属地核验员现场复核" /></div>
      <p v-if="transferError" style="color:#FF9785;font-size:12.5px;margin:4px 0 0">{{ transferError }}</p>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="transferOpen = false">取消</button>
        <button class="v7ov-btn" type="button" :disabled="saving" @click="submitTransfer">确认转派</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { v7Confirm, v7Ask } from '../../composables/useV7Ui'
import V7Modal from '../../components/v7/V7Modal.vue'
import { drawSeriesChart, bindChartResize } from '../../utils/v7Charts'
import { getAuthUser, hasPermission } from '../../stores/auth'
import { fmtMd, regionName, riskTone, hazardTypeName, deviceTypeName } from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const router = useRouter()

const loading = ref(true)
const error = ref('')
const allItems = ref([])
const tab = ref('pending')
const selectedId = ref(null)
const checkedIds = ref([])
const hazards = ref([])
const devices = ref([])
const users = ref([])
const settings = ref({})
const ai = ref(null)
const hazardDetail = ref(null)
const evidence = ref(null) // { device, metricCode, series }
const opinion = ref('')
const saving = ref(false)
let stopResize = null

const transferOpen = ref(false)
const transferTo = ref('')
const transferReason = ref('')
const transferError = ref('')

const operatorName = () => getAuthUser()?.realName || getAuthUser()?.username || 'admin'

const METRIC_META = {
  displacement_rate: { label: '位移速率', unit: 'mm/d' },
  displacement_total: { label: '累计位移', unit: 'mm' },
  tilt_angle: { label: '倾角', unit: '°' },
  crack_width: { label: '裂缝宽度', unit: 'mm' },
  soil_moisture: { label: '土壤含水率', unit: '%' },
  pore_pressure: { label: '孔隙水压力', unit: 'kPa' },
  water_level: { label: '水位', unit: 'm' },
  flow_rate: { label: '流量', unit: 'm³/s' },
  rainfall: { label: '雨量', unit: 'mm/h' },
}

function isPending(it) {
  return it.state === 'DETECTED' || it.state === 'CONFIRMING'
}
const pendingList = computed(() => allItems.value.filter(isPending))
const verifiedList = computed(() => allItems.value.filter((it) => !isPending(it)))
const transferList = computed(() => allItems.value.filter((it) => it.transferred))
const pendingCount = computed(() => pendingList.value.length)
const verifiedCount = computed(() => verifiedList.value.length)
const transferCount = computed(() => transferList.value.length)
const tabLabel = computed(() => ({ pending: '待核验', verified: '已核验', transfer: '会签转派' }[tab.value]))

const RISK_ORDER = { 高风险: 0, 中风险: 1, 低风险: 2, 关注: 3 }
const queue = computed(() => {
  const base = tab.value === 'pending' ? pendingList.value : tab.value === 'verified' ? verifiedList.value : transferList.value
  return [...base].sort((a, b) => {
    const ra = RISK_ORDER[a.riskLevel] ?? 9
    const rb = RISK_ORDER[b.riskLevel] ?? 9
    if (ra !== rb) return ra - rb
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  })
})
const selected = computed(() => allItems.value.find((it) => it.id === selectedId.value) || null)
const isPendingSelected = computed(() => selected.value && isPending(selected.value))
const hazard = computed(() => {
  if (!selected.value) return null
  return hazards.value.find((h) => h.hazardCode === selected.value.hazardCode) || null
})
const attachmentCount = computed(() => {
  const hd = hazardDetail.value
  if (!hd) return 0
  return (hd.attachments || []).length
})

function riskColor(level) {
  const t = riskTone(level)
  return t === 'r' ? '#F2725D' : t === 'y' ? '#E2AE58' : '#2EC4A6'
}
const STATE_BADGE = {
  DETECTED: { label: '待认领', tone: 'y' },
  CONFIRMING: { label: '核验中', tone: 'i' },
  CONFIRMED: { label: '已通过', tone: 'g' },
  CLOSED: { label: '已关闭', tone: 'g' },
  REJECTED: { label: '已驳回', tone: 'k' },
  WARNING_ISSUED: { label: '已发预警', tone: 'y' },
  EMERGENCY_ACTIVE: { label: '应急中', tone: 'r' },
}
function stateBadge(state) {
  return STATE_BADGE[state] || { label: state || '—', tone: 'k' }
}

const metricCode = computed(() => evidence.value?.metricCode || null)
const metricMeta = computed(() => METRIC_META[metricCode.value] || { label: metricCode.value || '监测', unit: '' })
const metricLabel = computed(() => metricMeta.value.label)
const metricUnit = computed(() => metricMeta.value.unit)
const metricSeries = computed(() => evidence.value?.series || [])
const metricAvg = computed(() => {
  const s = metricSeries.value
  if (!s.length) return '—'
  const avg = s.reduce((a, b) => a + Number(b), 0) / s.length
  return avg.toFixed(Math.abs(avg) >= 100 ? 1 : 2) + ' ' + metricUnit.value
})
const threshold = computed(() => {
  if (metricCode.value === 'displacement_rate' && settings.value.displacementThreshold != null) return Number(settings.value.displacementThreshold)
  if (metricCode.value === 'rainfall' && settings.value.rainfallThreshold != null) return Number(settings.value.rainfallThreshold)
  return null
})
const metricOver = computed(() => threshold.value != null && metricSeries.value.length && Number(metricSeries.value[metricSeries.value.length - 1]) > threshold.value)
const evidenceReady = computed(() => {
  let n = 0
  if (attachmentCount.value > 0) n++
  if (metricSeries.value.length) n++
  if (selected.value?.assignee) n++
  if (hazard.value?.lastInspectionAt) n++
  return n
})

const aiConfidence = computed(() => {
  const v = ai.value?.confidence
  return typeof v === 'number' && isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
})
const aiRiskTone = computed(() => {
  const lv = String(ai.value?.riskLevel || '')
  if (lv === 'HIGH') return 'c-r'
  if (lv === 'MEDIUM') return 'c-y'
  return ''
})
const aiRiskText = computed(() => {
  if (!ai.value) return `建议 ${selected.value?.riskLevel || '关注'} · 待人工核验`
  const lv = { HIGH: '高风险', MEDIUM: '中风险', LOW: '低风险' }[ai.value.riskLevel] || ai.value.riskLevel || '—'
  return `${lv} · ${ai.value.disasterType && ai.value.disasterType !== '待定' ? ai.value.disasterType : hazardTypeName(selected.value?.hazardType)}`
})

function redraw() {
  const s = metricSeries.value
  if (!s || s.length < 2) {
    drawSeriesChart('chart-ev', { series: [], compact: true, emptyText: '暂无时序读数' })
    return
  }
  drawSeriesChart('chart-ev', {
    series: [{ values: s.map(Number), color: '#55DFC4' }],
    threshold: threshold.value != null ? { value: threshold.value } : null,
    compact: true,
  })
}

function toggleCheck(id) {
  const i = checkedIds.value.indexOf(id)
  if (i >= 0) checkedIds.value.splice(i, 1)
  else checkedIds.value.push(id)
}

function openHazard() {
  if (hazard.value?.id) router.push(`/dashboard/hazards/${hazard.value.id}`)
  else emit('notify', '未找到对应的灾害点档案')
}

async function loadSelected(it) {
  if (!it) return
  ai.value = null
  hazardDetail.value = null
  evidence.value = null
  opinion.value = ''
  try {
    const [a, hd] = await Promise.all([
      dashboardApi.getDisasterAssessment(it.hazardCode, { allowMock: false }).catch(() => null),
      hazard.value ? dashboardApi.getHazardDetail(hazard.value.id).catch(() => null) : Promise.resolve(null),
    ])
    if (selectedId.value !== it.id) return
    if (a) {
      const ov = a.overall || {}
      ai.value = {
        ...a,
        riskLevel: a.riskLevel ?? ov.riskLevel ?? null,
        riskScore: a.riskScore ?? ov.riskScore ?? null,
        confidence: Number(a.confidence ?? ov.confidence ?? 0),
        model: a.model || ov.model || '',
        disasterType: typeof a.disasterType === 'string' ? a.disasterType : (a.disasterType?.disasterType || a.disasterType?.label || ''),
      }
    } else {
      ai.value = null
    }
    hazardDetail.value = hd || null
    opinion.value = (Array.isArray(a?.suggestedActions) && a.suggestedActions[0]) || ''
    // 找该点位关联设备并取真实时序
    const dev = devices.value.find((d) => d.hazardCode === it.hazardCode) || null
    if (dev) {
      const dd = await dashboardApi.getDeviceDetail(dev.id).catch(() => null)
      if (selectedId.value !== it.id) return
      const m = dd?.metrics?.[0] || null
      evidence.value = m ? { device: dev, metricCode: m.metricCode, series: (m.series || []).map(Number) } : { device: dev, metricCode: null, series: [] }
    }
    redraw()
  } catch {
    /* 证据缺失按空态展示 */
  }
}

watch(selectedId, (id) => {
  const it = allItems.value.find((x) => x.id === id)
  if (it) loadSelected(it)
})
watch(queue, (list) => {
  if (!list.length) {
    selectedId.value = null
    return
  }
  if (!list.some((x) => x.id === selectedId.value)) selectedId.value = list[0].id
})

async function reload() {
  loading.value = true
  error.value = ''
  try {
    const [q, hz, dv, us, cfg] = await Promise.all([
      dashboardApi.getConfirmationQueue({ status: '全部', page: 1, size: 100 }),
      dashboardApi.getHazards({ page: 1, size: 200 }).catch(() => ({})),
      dashboardApi.getDevices({ page: 1, size: 100 }).catch(() => ({})),
      hasPermission(getAuthUser()?.role, 'users:view')
        ? dashboardApi.getUsers({ page: 1, size: 100 }).catch(() => ({}))
        : Promise.resolve({}),
      hasPermission(getAuthUser()?.role, 'settings:view')
        ? dashboardApi.getSystemSettings().catch(() => ({}))
        : Promise.resolve({}),
    ])
    allItems.value = q?.items ?? q?.records ?? []
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? []
    devices.value = dv?.list ?? dv?.items ?? dv?.records ?? []
    users.value = us?.list ?? us?.items ?? us?.records ?? []
    settings.value = cfg || {}
    checkedIds.value = checkedIds.value.filter((id) => allItems.value.some((it) => it.id === id && isPending(it)))
    const cur = queue.value
    if (cur.length) {
      const focus = cur.find((x) => x.id === selectedId.value) || cur[0]
      selectedId.value = focus.id
      await loadSelected(focus)
    } else {
      selectedId.value = null
    }
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

async function claimSelected() {
  const it = selected.value
  if (!it || saving.value) return
  saving.value = true
  try {
    await dashboardApi.claimConfirmation(it.id, operatorName())
    emit('notify', `已认领：${it.hazardName || it.title}`)
  } catch (e) {
    emit('notify', `认领失败：${e?.message || e}`)
  } finally {
    saving.value = false
  }
  await reload()
}

async function confirmSelected() {
  const it = selected.value
  if (!it || saving.value) return
  const ok = await v7Confirm({ title: '通过核验', text: `确认「${it.hazardName || it.title}」核验通过？通过后可据此发布预警。`, ok: '通过核验' })
  if (!ok) return
  saving.value = true
  try {
    await dashboardApi.confirmHazard(it.id, { operator: operatorName(), opinion: opinion.value.trim() })
    emit('notify', `已通过核验：${it.hazardName || it.title}`)
  } catch (e) {
    emit('notify', `提交失败：${e?.message || e}`)
  } finally {
    saving.value = false
  }
  await reload()
}

async function rejectSelected() {
  const it = selected.value
  if (!it || saving.value) return
  const reason = await v7Ask({ title: '退回补证', label: '退回原因', placeholder: '请说明需要补充的证据', value: opinion.value, ok: '退回', multiline: true })
  if (reason == null) return
  saving.value = true
  try {
    await dashboardApi.rejectHazard(it.id, { reason, operator: operatorName() })
    emit('notify', `已退回：${it.hazardName || it.title}`)
  } catch (e) {
    emit('notify', `退回失败：${e?.message || e}`)
  } finally {
    saving.value = false
  }
  await reload()
}

function openTransfer() {
  transferTo.value = ''
  transferReason.value = ''
  transferError.value = ''
  transferOpen.value = true
}

async function submitTransfer() {
  const it = selected.value
  if (!it) return
  if (!transferTo.value) return (transferError.value = '请选择转派对象')
  saving.value = true
  transferError.value = ''
  try {
    await dashboardApi.transferConfirmation(it.id, transferTo.value, transferReason.value.trim() || '转派核验')
    emit('notify', `已转派给 ${transferTo.value}`)
    transferOpen.value = false
  } catch (e) {
    transferError.value = e?.message || '转派失败'
  } finally {
    saving.value = false
  }
  await reload()
}

async function batchConfirm() {
  const ids = [...checkedIds.value]
  if (!ids.length) return emit('notify', '请先在待核验队列中勾选要批量通过的记录')
  const ok = await v7Confirm({ title: '批量通过', text: `确认批量通过 ${ids.length} 条核验记录？`, ok: '批量通过' })
  if (!ok) return
  let success = 0
  let fail = 0
  for (const id of ids) {
    try {
      // 待确认记录需先认领进入「确认中」，否则后端会拒绝直接确认
      const it = allItems.value.find((x) => x.id === id)
      if (it && it.state === 'DETECTED') {
        await dashboardApi.claimConfirmation(id, operatorName())
      }
      await dashboardApi.confirmHazard(id, { operator: operatorName() })
      success++
    } catch {
      fail++
    }
  }
  emit('notify', `批量通过完成：成功 ${success} 条${fail ? '，失败 ' + fail + ' 条' : ''}`)
  checkedIds.value = []
  await reload()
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