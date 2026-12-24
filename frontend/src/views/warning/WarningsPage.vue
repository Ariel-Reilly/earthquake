<template>
  <!-- 04 预警处置（v7 设计稿 + 真实预警 / 设备 / 事件数据） -->
  <div class="v7page">
    <div class="stage" style="gap:14px">
      <div class="ph">
        <div>
          <h1>预警处置</h1>
          <p>预警通道正常　·　{{ pendingCount }} 条待处置　·　今日新增 {{ todayCount }} 条　·　累计 {{ stats.total ?? 0 }} 条</p>
        </div>
        <div class="sp"></div>
        <span class="btn gh" @click="exportReport">导出</span>
        <span class="btn" @click="openCreate">＋ 新建预警</span>
      </div>
      <div class="tabs" style="flex:none">
        <span class="on">预警列表 <em>{{ stats.total ?? 0 }}</em></span>
        <span @click="go('/dashboard/events')">事件中心 <em>{{ eventsTotal }}</em></span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <!-- 单一工作面：队列与附属 / 处置详情 / 影响范围 -->
      <div class="panel" style="flex:1;min-height:0;display:grid;grid-template-columns:276px 1fr 300px;gap:0;overflow:hidden">
        <!-- 左：队列 + 周边设备 + 历史相似 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line)">
          <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 16px 9px">
            <b style="font-size:13px;font-weight:600">预警队列</b>
            <span style="font-size:11.5px;color:var(--ink3)">{{ queueFiltered.length }} 条 · 按时间倒序</span>
          </div>
          <div style="flex:none;padding:0 16px 10px;border-bottom:1px solid var(--line)">
            <div class="seg sm" style="display:inline-flex">
              <span v-for="f in queueTabs" :key="f.k" :class="{ on: queueFilter === f.k }" @click="queueFilter = f.k">{{ f.label }}</span>
            </div>
          </div>
          <div class="scrolly" style="flex:1;min-height:120px">
            <div v-if="!queueFiltered.length" class="v7empty" style="min-height:140px"><b>该筛选下暂无预警</b></div>
            <div
              v-for="w in queueFiltered"
              :key="w.id"
              style="padding:11px 16px;border-bottom:1px solid #1B2023;cursor:pointer"
              :style="selectedId === w.id ? { background: 'linear-gradient(90deg,rgba(242,114,93,.14),rgba(242,114,93,.02) 70%)', borderLeft: '3px solid ' + gradeColor(w.level), paddingLeft: '13px' } : (isClosed(w) ? { opacity: 0.68 } : {})"
              @click="selectedId = w.id"
            >
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <b style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" :style="{ fontWeight: selectedId === w.id ? 600 : 500 }">{{ w.title }}</b>
                <span class="bd" :class="warnGrade(w.level).tone">{{ warnGrade(w.level).grade }}</span>
              </div>
              <div style="display:flex;justify-content:space-between;margin-top:4px;font-size:12px;color:var(--ink3)">
                <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:170px">{{ w.status }} · {{ w.triggerValue || w.desc || w.level }}</span>
                <span class="mono">{{ fmtMd(w.triggeredAt) }}</span>
              </div>
            </div>
          </div>

          <!-- 周边设备 -->
          <div style="flex:none;padding:11px 16px 2px;border-top:1px solid var(--line)">
            <div style="font-size:11.5px;color:var(--ink3)">周边设备 · {{ nearbyDevices.length }} 台</div>
          </div>
          <div style="flex:none;padding:0 16px;max-height:112px;overflow:hidden">
            <div v-if="!nearbyDevices.length" style="font-size:12.5px;color:var(--ink3);padding:8px 0 10px">该点位暂无关联设备</div>
            <div v-for="d in nearbyDevices" :key="d.id" style="display:flex;justify-content:space-between;align-items:center;height:36px;border-bottom:1px solid #1B2023;font-size:13px;cursor:pointer" @click="go('/dashboard/devices')">
              <span style="color:var(--ink2)">{{ deviceTypeName(d.type) }} {{ d.deviceCode }}</span>
              <span class="st" :class="d.state === '在线' ? 'g' : ''"><i></i>{{ d.state }}</span>
            </div>
          </div>

          <!-- 历史相似 -->
          <div style="margin-top:auto;flex:none;padding:11px 16px 12px;border-top:1px solid var(--line)">
            <div style="font-size:11.5px;color:var(--ink3);margin-bottom:2px">同点位其他预警 · {{ similarWarnings.length }} 条</div>
            <div v-if="!similarWarnings.length" style="font-size:12.5px;color:var(--ink3);padding:8px 0 2px">暂无其他预警记录</div>
            <div
              v-for="s in similarWarnings.slice(0, 2)"
              :key="s.id"
              style="padding:7px 0;border-bottom:1px solid #1B2023;cursor:pointer"
              @click="selectedId = s.id"
            >
              <div style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ s.title }}</div>
              <div style="font-size:12px;color:var(--ink3);margin-top:2px">{{ s.status }} · {{ fmtMd(s.triggeredAt) }}</div>
            </div>
          </div>
        </div>

        <!-- 中：处置工作区 -->
        <div style="display:flex;flex-direction:column;min-height:0;min-width:0">
          <div v-if="!selected" class="v7empty"><b>请选择左侧预警</b><span>查看预警详情并执行确认、派单、解除等处置动作</span></div>
          <template v-else>
            <div style="flex:none;padding:18px 22px 14px">
              <div style="display:flex;align-items:center;gap:8px">
                <span class="bd" :class="warnGrade(selected.level).tone">{{ warnGrade(selected.level).grade }} · {{ selected.level }}</span>
                <span class="bd k">{{ selected.ruleCode || '人工上报' }}</span>
                <span class="mono" style="margin-left:auto;font-size:11.5px;color:var(--ink3)">{{ selected.warningCode }} · {{ fmtMdHms(selected.triggeredAt) }} 触发</span>
              </div>
              <h2 style="font-size:21px;font-weight:600;margin-top:10px;letter-spacing:.01em">{{ selected.title }}</h2>
              <p style="font-size:12.5px;color:var(--ink3);margin-top:6px">
                {{ selHazard ? selHazard.name : (selected.point || selected.hazardCode || '—') }} · {{ regionName(selHazard?.regionCode) }} · 风险等级 {{ selHazard?.level || '—' }} · 状态 {{ selected.status }}
              </p>
            </div>
            <!-- 指标带 -->
            <div style="flex:none;display:grid;grid-template-columns:1.4fr 1.1fr .85fr .95fr;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:#0E1214">
              <div style="padding:13px 22px">
                <div style="font-size:11.5px;color:var(--ink3)">触发规则</div>
                <div style="font-size:13px;color:var(--ink2);margin-top:5px">{{ selected.ruleCode ? '规则 ' + selected.ruleCode : '人工上报' }}</div>
                <div class="mono" style="font-size:11.5px;color:var(--ink3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ selected.triggerValue || selected.desc || '—' }}</div>
              </div>
              <div style="padding:13px 18px;border-left:1px solid #1B2023">
                <div style="font-size:11.5px;color:var(--ink3)">当前值</div>
                <div style="display:flex;align-items:baseline;gap:5px;margin-top:3px">
                  <span class="mono" :class="overVal ? 'c-r' : ''" style="font-size:30px;font-weight:600;line-height:1.1">{{ curValue != null ? curValue : '—' }}</span>
                  <span style="font-size:11.5px;color:var(--ink3)">{{ metricLabel.unit }}</span>
                </div>
              </div>
              <div style="padding:13px 18px;border-left:1px solid #1B2023">
                <div style="font-size:11.5px;color:var(--ink3)">阈值</div>
                <div class="mono" style="font-size:22px;font-weight:500;margin-top:7px;line-height:1.1">{{ thresholdVal != null ? thresholdVal : '—' }}</div>
              </div>
              <div style="padding:13px 18px;border-left:1px solid #1B2023">
                <div style="font-size:11.5px;color:var(--ink3)">超限</div>
                <div class="mono" :class="overVal ? 'c-r' : ''" style="font-size:22px;font-weight:500;margin-top:7px;line-height:1.1">{{ overPct != null ? (overPct > 0 ? '+' : '') + overPct + '%' : '—' }}</div>
              </div>
            </div>
            <!-- 协同比对（来自 AI 研判推理） -->
            <div style="flex:none;display:flex;align-items:center;gap:24px;padding:11px 22px;border-bottom:1px solid var(--line);overflow:hidden">
              <span style="font-size:12px;color:var(--ink3);flex:none">协同比对</span>
              <span v-for="(r, i) in reasoning" :key="i" style="font-size:12.5px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px" :title="r">{{ r }}</span>
              <span v-if="!reasoning.length" style="font-size:12.5px;color:var(--ink3)">暂无 AI 研判推理</span>
              <span style="margin-left:auto;font-size:11.5px;color:var(--ink3);flex:none">{{ aiInfo ? `${aiInfo.model || 'AI'} · 风险 ${aiInfo.riskLevel || '—'}` : '' }}</span>
            </div>
            <!-- 处置记录 -->
            <div class="scrolly" style="flex:1;min-height:0;padding:14px 22px 0">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;position:sticky;top:0;background:#101416;z-index:1;padding-bottom:4px">
                <b style="font-size:13px;font-weight:600">处置记录</b><span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ timeline.length }} 条</span>
              </div>
              <div style="position:relative;padding-left:0">
                <div style="position:absolute;left:4px;top:10px;bottom:16px;width:1px;background:var(--line)"></div>
                <div v-for="(t, i) in timeline" :key="i" style="display:flex;gap:12px;padding:0 0 13px;position:relative">
                  <span :style="{ width: '9px', height: '9px', borderRadius: '50%', background: t.color, marginTop: '5px', flex: 'none', position: 'relative', zIndex: 1, boxShadow: '0 0 0 3px #101416' }"></span>
                  <div>
                    <div style="font-size:13px"><b style="font-weight:500">{{ t.title }}</b><span class="mono" style="font-size:11.5px;color:var(--ink3);margin-left:8px">{{ t.time }}</span></div>
                    <div style="font-size:12px;color:var(--ink3);margin-top:3px">{{ t.desc }}</div>
                  </div>
                </div>
              </div>
            </div>
            <!-- 动作条 -->
            <div style="flex:none;display:flex;align-items:center;gap:10px;padding:13px 22px;border-top:1px solid var(--line)">
              <template v-if="selected.status === '待确认'">
                <span class="btn" @click="confirmAndDispatch">确认并派单</span>
                <span class="btn gh" @click="dismissSelected">忽略</span>
              </template>
              <template v-else-if="selected.status === '已确认'">
                <span class="btn" @click="dispatchSelected">派单到现场</span>
                <span class="btn gh" @click="dismissSelected">忽略</span>
              </template>
              <template v-else-if="selected.status === '已派单' || selected.status === '处理中'">
                <span class="btn" @click="resolveSelected">解除预警</span>
                <span class="btn gh" @click="closeSelected">关闭预警</span>
              </template>
              <template v-else>
                <span class="bd g" style="height:28px;padding:0 12px;font-size:12.5px">已闭环 · {{ selected.status }}</span>
                <span v-if="selected.closeReason" style="font-size:12px;color:var(--ink3)">原因：{{ selected.closeReason }}</span>
              </template>
              <span style="margin-left:auto;font-size:12px;color:var(--ink3)">当前状态 {{ selected.status }}<template v-if="selected.closedBy"> · 处置人 {{ selected.closedBy }}</template></span>
            </div>
          </template>
        </div>

        <!-- 右：影响范围地图 + 关联事件 -->
        <div style="display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--line)">
          <div style="flex:1;min-height:0;position:relative;overflow:hidden">
            <div style="position:absolute;inset:0;background:url('/v7-terrain.webp') 46% 52%/cover no-repeat"></div>
            <div style="position:absolute;left:0;right:0;top:0;padding:12px 14px;display:flex;align-items:center;gap:8px">
              <span class="bd k" style="background:rgba(10,13,15,.85)">影响范围 · 200m</span>
              <span class="mono" style="font-size:11px;color:rgba(255,255,255,.92);text-shadow:0 1px 3px #000">{{ selected && selected.lat != null ? Number(selected.lat).toFixed(4) + 'N ' + Number(selected.lon).toFixed(4) + 'E' : '—' }}</span>
            </div>
            <template v-if="selected">
              <div class="map-alert-point map-mini-alert" style="left:32%;top:54%">
                <HazardAlertMarker
                  :severity="mapSeverity"
                  :name="selHazard?.name || selected.title"
                  :sub="`${selected.triggerValue || selected.level} · ${warnGrade(selected.level).grade}预警`"
                />
              </div>
              <div v-if="selHazard?.threatObject" class="pt c" style="left:16%;top:30%;max-width:46%">
                <span class="d"></span>
                <div><b>受威胁对象</b><s style="white-space:normal">{{ selHazard.threatObject }}</s></div>
              </div>
            </template>
            <div style="position:absolute;left:0;right:0;bottom:0;padding:10px 14px;background:linear-gradient(0deg,rgba(0,0,0,.82),transparent);display:flex;justify-content:space-between;font-size:11.5px;color:rgba(255,255,255,.88)">
              <span>卫星影像 · 原图 · 无蒙层</span><span class="mono">{{ updatedText }}</span>
            </div>
          </div>
          <div style="flex:none;padding:13px 16px;border-top:1px solid var(--line)">
            <div style="font-size:11.5px;color:var(--ink3);margin-bottom:7px">关联事件</div>
            <template v-if="relEvent">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <b style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ relEvent.title }}</b>
                <span class="bd" :class="eventStateInfo(relEvent.state).tone">{{ eventStateInfo(relEvent.state).label }}</span>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:5px">
                <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ relEvent.eventCode }} · {{ fmtMd(relEvent.discoveredAt) }}</span>
                <a class="lnk" @click="go('/dashboard/events/' + relEvent.eventCode)">查看事件 →</a>
              </div>
            </template>
            <div v-else style="font-size:12.5px;color:var(--ink3)">暂无关联事件</div>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建预警 -->
    <V7Modal :open="createOpen" title="新建预警" :width="560" @close="createOpen = false">
      <div class="v7ov-row"><span>预警标题</span><input v-model="form.title" class="v7ov-in" placeholder="如：佛图关危岩裂缝扩展预警" /></div>
      <div class="v7ov-grid">
        <div class="v7ov-row"><span>预警等级</span>
          <select v-model="form.level">
            <option value="red">红色（一级）</option>
            <option value="orange">橙色（二级）</option>
            <option value="yellow">黄色（三级）</option>
            <option value="blue">蓝色（四级）</option>
          </select>
        </div>
        <div class="v7ov-row"><span>关联灾害点</span>
          <select v-model="form.hazardCode">
            <option value="">请选择灾害点</option>
            <option v-for="h in hazards" :key="h.hazardCode" :value="h.hazardCode">{{ h.name }}</option>
          </select>
        </div>
      </div>
      <div class="v7ov-row"><span>预警内容</span><textarea v-model="form.content" class="v7ov-in" rows="3" placeholder="说明险情、影响范围与建议措施"></textarea></div>
      <div class="v7ov-row"><span>发布通道</span>
        <div style="display:flex;gap:14px;font-size:12.5px">
          <label v-for="c in channelOptions" :key="c.k" style="display:flex;align-items:center;gap:5px"><input type="checkbox" v-model="form.channels[c.k]" />{{ c.label }}</label>
        </div>
      </div>
      <p v-if="formError" style="color:#FF9785;font-size:12.5px;margin:4px 0 0">{{ formError }}</p>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="createOpen = false">取消</button>
        <button class="v7ov-btn" type="button" :disabled="saving" @click="submitCreate">{{ saving ? '提交中…' : '发布预警' }}</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { suppressWarningAlarm, suppressWarningAlarmMatch } from '../../composables/useWarningAlarm'
import { dashboardApi } from '../../services/dashboardApi'
import { v7Confirm, v7Ask } from '../../composables/useV7Ui'
import V7Modal from '../../components/v7/V7Modal.vue'
import HazardAlertMarker from '../../components/alarm/HazardAlertMarker.vue'
import { getAuthUser, hasPermission } from '../../stores/auth'
import { severityFromLevel } from '../../utils/alarmWarning'
import { fmtMd, fmtMdHms, fmtHms, regionName, deviceTypeName, warnGrade, eventStateInfo, hazardTypeName } from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const router = useRouter()

const loading = ref(true)
const error = ref('')
const warnings = ref([])
const stats = ref({})
const eventsTotal = ref(0)
const hazards = ref([])
const devices = ref([])
const events = ref([])
const settings = ref({})
const selectedId = ref(null)
const detail = ref(null)
const analysis = ref(null)
const queueFilter = ref('all')
const updatedAt = ref(null)
const busy = ref(false)

const queueTabs = [
  { k: 'all', label: '全部' },
  { k: 'open', label: '待处置' },
  { k: 'closed', label: '已闭环' },
]

function go(p) {
  router.push(p)
}
function isClosed(w) {
  return ['已关闭', '已解除', '已忽略'].includes(w.status)
}

const GRADE_COLOR = { 一级: '#F2725D', 二级: '#F2725D', 三级: '#E2AE58', 四级: '#7F8990' }
function gradeColor(level) {
  return GRADE_COLOR[warnGrade(level).grade] || '#7F8990'
}
const mapSeverity = computed(() => severityFromLevel(selected.value?.level) || 'info')

const pendingCount = computed(() => warnings.value.filter((w) => !isClosed(w)).length)
const todayCount = computed(() => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return warnings.value.filter((w) => {
    const t = new Date(w.triggeredAt)
    return !isNaN(t) && `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}` === today
  }).length
})
const updatedText = computed(() => fmtHmLocal(updatedAt.value))
function fmtHmLocal(v) {
  const d = v ? new Date(v) : null
  if (!d || isNaN(d)) return nowMd()
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${fmtHms(d)}`
}
function nowMd() {
  const d = new Date()
  return `${d.getMonth() + 1}-${d.getDate()} ${fmtHms(d)}`
}

const sorted = computed(() =>
  [...warnings.value].sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')))
)
const queueFiltered = computed(() => {
  if (queueFilter.value === 'open') return sorted.value.filter((w) => !isClosed(w))
  if (queueFilter.value === 'closed') return sorted.value.filter(isClosed)
  return sorted.value
})
const selected = computed(() => warnings.value.find((w) => w.id === selectedId.value) || null)
const selHazard = computed(() => hazards.value.find((h) => h.hazardCode === selected.value?.hazardCode) || null)
const nearbyDevices = computed(() => devices.value.filter((d) => selected.value && d.hazardCode === selected.value.hazardCode).slice(0, 4))
const similarWarnings = computed(() =>
  selected.value ? warnings.value.filter((w) => w.id !== selected.value.id && w.hazardCode === selected.value.hazardCode).sort((a, b) => String(b.triggeredAt).localeCompare(String(a.triggeredAt))) : []
)
const relEvent = computed(() => {
  if (!selected.value) return null
  return events.value.find((e) => (selected.value.hazardCode && e.hazardCode === selected.value.hazardCode) || (selected.value.warningCode && e.warningCode === selected.value.warningCode)) || null
})

const aiInfo = computed(() => analysis.value?.ai || null)
const reasoning = computed(() => {
  const r = aiInfo.value?.reasoning
  if (Array.isArray(r)) return r.slice(0, 3)
  if (typeof r === 'string') return [r]
  return []
})

const METRIC_UNITS = {
  tilt_angle: { label: '倾角', unit: '°' },
  displacement_rate: { label: '位移速率', unit: 'mm/d' },
  displacement_total: { label: '累计位移', unit: 'mm' },
  crack_width: { label: '裂缝宽度', unit: 'mm' },
  soil_moisture: { label: '土壤含水率', unit: '%' },
  pore_pressure: { label: '孔隙水压力', unit: 'kPa' },
  water_level: { label: '水位', unit: 'm' },
  flow_rate: { label: '流量', unit: 'm³/s' },
  rainfall: { label: '雨量', unit: 'mm/h' },
  rainfall_1h: { label: '1h 雨量', unit: 'mm' },
  rainfall_24h: { label: '24h 雨量', unit: 'mm' },
}
const triggerText = computed(() => selected.value?.triggerValue || selected.value?.desc || detail.value?.item?.triggerValue || '')
const metricCode = computed(() => {
  const m = /^\s*([a-zA-Z_]+)\s*=/.exec(String(triggerText.value))
  return m ? m[1] : null
})
const metricLabel = computed(() => METRIC_UNITS[metricCode.value] || { label: metricCode.value || '当前值', unit: '' })
const curValue = computed(() => {
  const m = /=\s*(-?\d+(?:\.\d+)?)/.exec(String(triggerText.value))
  return m ? Number(m[1]) : null
})
const thresholdVal = computed(() => {
  if (metricCode.value === 'displacement_rate' && settings.value.displacementThreshold != null) return Number(settings.value.displacementThreshold)
  if ((metricCode.value === 'rainfall' || metricCode.value === 'rainfall_1h') && settings.value.rainfallThreshold != null) return Number(settings.value.rainfallThreshold)
  return null
})
const overPct = computed(() => {
  if (curValue.value == null || thresholdVal.value == null || !thresholdVal.value) return null
  return Number((((curValue.value - thresholdVal.value) / thresholdVal.value) * 100).toFixed(1))
})
const overVal = computed(() => overPct.value != null && overPct.value > 0)

const timeline = computed(() => {
  const w = selected.value
  if (!w) return []
  const list = []
  list.push({ title: '预警触发', time: fmtMdHms(w.triggeredAt), desc: `${w.triggerValue || w.desc || w.title}${w.ruleCode ? '，命中规则 ' + w.ruleCode : ''}`, color: '#F2725D' })
  if (w.confirmedAt) list.push({ title: '值班确认', time: fmtMdHms(w.confirmedAt), desc: `状态流转为 已确认 · ${w.status === '待确认' ? '' : '可派发到现场'}`, color: '#E2AE58' })
  if (w.dispatchedAt) list.push({ title: '已派发到现场', time: fmtMdHms(w.dispatchedAt), desc: '预警已下发至属地处置力量', color: '#2EC4A6' })
  if (w.closedAt) {
    const c = w.status === '已解除' ? '#2EC4A6' : w.status === '已忽略' ? '#7F8990' : '#E2AE58'
    list.push({ title: w.status, time: fmtMdHms(w.closedAt), desc: `${w.closeReason || '无附加说明'}${w.closedBy ? ' · 操作人 ' + w.closedBy : ''}`, color: c })
  }
  if (list.length === 1 && w.status !== '待确认') list.push({ title: `当前状态：${w.status}`, time: '', desc: w.closeReason || '暂无更多处置记录', color: '#E2AE58' })
  return list
})

function hydrateDetail(d) {
  detail.value = d || null
  analysis.value = null
}

async function loadSelected(id) {
  if (!id) return
  try {
    const [d, a] = await Promise.all([
      dashboardApi.getWarningDetail(id).catch(() => null),
      dashboardApi.getWarningAnalysisDetail(id).catch(() => null),
    ])
    if (selectedId.value !== id) return
    hydrateDetail(d)
    analysis.value = a || null
  } catch {
    hydrateDetail(null)
  }
}

watch(selectedId, (id) => loadSelected(id))

async function reload(keepSel = true) {
  loading.value = true
  error.value = ''
  try {
    const [wr, ws, st, hz, dv, ev, cfg] = await Promise.all([
      dashboardApi.getWarnings({ page: 1, size: 200 }),
      dashboardApi.getWarningStats().catch(() => ({})),
      dashboardApi.getUnifiedEventStats().catch(() => ({})),
      dashboardApi.getHazards({ page: 1, size: 200 }).catch(() => ({})),
      dashboardApi.getDevices({ page: 1, size: 100 }).catch(() => ({})),
      dashboardApi.listUnifiedEvents({ page: 1, size: 200 }).catch(() => ({})),
      hasPermission(getAuthUser()?.role, 'settings:view')
        ? dashboardApi.getSystemSettings().catch(() => ({}))
        : Promise.resolve({}),
    ])
    warnings.value = wr?.list ?? wr?.items ?? wr?.records ?? []
    stats.value = ws || {}
    eventsTotal.value = st?.total ?? Object.values(st || {}).reduce((a, b) => a + (Number(b) || 0), 0)
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? []
    devices.value = dv?.list ?? dv?.items ?? dv?.records ?? []
    events.value = ev?.items ?? []
    settings.value = cfg || {}
    updatedAt.value = new Date()
    if (!keepSel || !selectedId.value || !warnings.value.some((w) => w.id === selectedId.value)) {
      const pending = warnings.value.find((w) => w.status === '待确认')
      selectedId.value = (pending || sorted.value[0])?.id ?? null
    }
    if (selectedId.value) await loadSelected(selectedId.value)
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

async function confirmAndDispatch() {
  const w = selected.value
  if (!w || busy.value) return
  busy.value = true
  try {
    if (w.status === '待确认') await dashboardApi.confirmWarning(w.id)
    await dashboardApi.dispatchWarning(w.id)
    emit('notify', `已确认并派单：${w.title}`)
  } catch (e) {
    emit('notify', `操作失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
  await reload()
}

async function dispatchSelected() {
  const w = selected.value
  if (!w || busy.value) return
  busy.value = true
  try {
    await dashboardApi.dispatchWarning(w.id)
    emit('notify', `已派发：${w.title}`)
  } catch (e) {
    emit('notify', `派发失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
  await reload()
}

async function dismissSelected() {
  const w = selected.value
  if (!w || busy.value) return
  const ok = await v7Confirm({ title: '忽略预警', text: `确认忽略「${w.title}」？该预警将标记为已忽略。`, ok: '忽略', danger: true })
  if (!ok) return
  busy.value = true
  try {
    await dashboardApi.dismissWarning(w.id)
    emit('notify', `已忽略：${w.title}`)
  } catch (e) {
    emit('notify', `忽略失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
  await reload()
}

async function resolveSelected() {
  const w = selected.value
  if (!w || busy.value) return
  const reason = await v7Ask({ title: '解除预警', label: '解除说明', placeholder: '如：现场核实险情已稳定', value: '现场核实险情已稳定', ok: '解除' })
  if (reason == null) return
  busy.value = true
  try {
    await dashboardApi.resolveWarning(w.id, { reason, operator: getAuthUser()?.realName || getAuthUser()?.username || 'admin' })
    emit('notify', `已解除：${w.title}`)
  } catch (e) {
    emit('notify', `解除失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
  await reload()
}

async function closeSelected() {
  const w = selected.value
  if (!w || busy.value) return
  const reason = await v7Ask({ title: '关闭预警', label: '关闭原因（含「误报」将标记为已忽略，「解除」标记为已解除）', placeholder: '请填写关闭原因', ok: '关闭', required: true })
  if (reason == null) return
  busy.value = true
  try {
    await dashboardApi.closeWarning(w.id, { reason })
    emit('notify', `已关闭：${w.title}`)
  } catch (e) {
    emit('notify', `关闭失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
  await reload()
}

async function exportReport() {
  try {
    const res = await dashboardApi.exportWarningReport()
    emit('notify', `已导出 ${res?.fileName || '预警报告'}`)
  } catch (e) {
    emit('notify', `导出失败：${e?.message || e}`)
  }
}

/* ── 新建预警 ── */
const createOpen = ref(false)
const saving = ref(false)
const formError = ref('')
const channelOptions = [
  { k: 'station', label: '站点广播' },
  { k: 'sms', label: '短信' },
  { k: 'email', label: '邮件' },
  { k: 'phone', label: '电话' },
]
const form = reactive({ title: '', level: 'blue', hazardCode: '', content: '', channels: { station: true, sms: true, email: false, phone: false } })

function openCreate() {
  form.title = ''
  form.level = 'blue'
  form.hazardCode = ''
  form.content = ''
  form.channels = { station: true, sms: true, email: false, phone: false }
  formError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  const h = hazards.value.find((x) => x.hazardCode === form.hazardCode)
  if (!form.title.trim()) return (formError.value = '请填写预警标题')
  if (!h) return (formError.value = '请选择关联灾害点')
  if (!form.content.trim()) return (formError.value = '请填写预警内容')
  const channels = Object.entries(form.channels).filter(([, v]) => v).map(([k]) => k)
  if (!channels.length) return (formError.value = '请至少选择一个发布通道')
  saving.value = true
  formError.value = ''
  try {
    const u = getAuthUser()
    suppressWarningAlarmMatch({ title: form.title.trim(), hazardCode: h.hazardCode })
    const res = await dashboardApi.createWarning({
      title: form.title.trim(),
      level: form.level,
      hazardCode: h.hazardCode,
      hazardName: h.name,
      hazardType: hazardTypeName(h.type, '滑坡'),
      region: regionName(h.regionCode, '重庆市'),
      lon: h.lon,
      lat: h.lat,
      bufferKm: 0.2,
      channels,
      content: form.content.trim(),
      validUntil: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      operator: u?.realName || u?.username || 'admin',
    })
    if (res?.id) suppressWarningAlarm(res.id)
    emit('notify', `预警创建成功${res?.warningCode ? '（' + res.warningCode + '）' : ''}`)
    createOpen.value = false
    saving.value = false
    if (res?.id) selectedId.value = res.id
    await reload(true)
  } catch (e) {
    formError.value = e?.message || '创建失败'
  } finally {
    saving.value = false
  }
}

onMounted(() => reload())
</script>