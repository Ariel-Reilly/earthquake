<template>
  <!-- 07 设备台账（v7 设计稿 + 真实设备数据） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>设备台账</h1>
          <p>在册 {{ allDevices.length }} 台　·　在线 {{ stats.online ?? 0 }}　·　离线 {{ stats.offline ?? 0 }}　·　告警 {{ stats.alarm ?? 0 }}　·　低电量 {{ lowBatteryCount }}　·　故障 {{ faultCount }}</p>
        </div>
        <div class="sp"></div>
        <span class="btn gh" @click="exportList">导出</span>
        <span class="btn" @click="openCreate">＋ 接入设备</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div style="flex:none;display:flex;gap:10px;align-items:center">
        <div class="inp ph" style="width:250px">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input v-model.trim="keyword" type="text" placeholder="搜索设备名称 / 编号" />
        </div>
        <select v-model="typeFilter" class="v7sel" style="width:132px">
          <option value="">全部类型</option>
          <option v-for="t in typeOptions" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>
        <select v-model="stateFilter" class="v7sel" style="width:132px">
          <option value="">全部状态</option>
          <option v-for="s in stateOptions" :key="s" :value="s">{{ s }}</option>
        </select>
        <select v-model="hazardFilter" class="v7sel" style="width:190px;max-width:220px">
          <option value="">全部点位</option>
          <option v-for="h in hazardOptions" :key="h.hazardCode" :value="h.hazardCode">{{ h.name }}</option>
        </select>
        <div style="flex:1"></div>
        <span style="font-size:12.5px;color:var(--ink3)">按最近上报时间倒序</span>
      </div>

      <div class="panel" style="flex:1;min-height:0">
        <div class="scrolly" style="flex:1;min-height:0">
          <table>
            <colgroup><col style="width:116px"><col style="width:168px"><col style="width:112px"><col style="width:186px"><col style="width:84px"><col style="width:100px"><col style="width:64px"><col style="width:84px"><col style="width:128px"><col style="width:60px"></colgroup>
            <thead>
              <tr>
                <th>设备编号</th><th>设备名称</th><th>类型</th><th>安装点位</th><th>状态</th><th>电量</th><th>信号</th><th>AI 健康</th><th>最近上报<span class="sort">▾</span></th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!paged.length">
                <td colspan="10" style="text-align:center;color:var(--ink3);padding:36px 0">{{ allDevices.length ? '没有符合筛选条件的设备' : '暂无接入设备' }}</td>
              </tr>
              <tr v-for="d in paged" :key="d.id" :class="{ sel: detailOpen && detailItem?.id === d.id }">
                <td class="mono">{{ d.deviceCode }}</td>
                <td :class="d.state === '离线' ? 'c-k' : 'pri'">{{ deviceTypeName(d.type) }} · {{ d.name }}</td>
                <td :class="d.state === '离线' ? 'c-k' : ''">{{ deviceTypeName(d.type) }}</td>
                <td :class="d.state === '离线' ? 'c-k' : ''" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ locationOf(d) }}</td>
                <td><span class="st" :class="stateTone(d.state)"><i></i>{{ d.state }}</span></td>
                <td>
                  <div v-if="d.state === '离线' || d.battery == null" class="mono c-k">—</div>
                  <div v-else style="display:flex;align-items:center;gap:8px">
                    <span style="width:40px;height:4px;background:#1E2326;display:block;border-radius:2px"><u :style="{ width: Math.max(4, d.battery) + '%', background: d.battery <= 20 ? 'var(--red)' : 'var(--green2)' }" style="display:block;height:100%;border-radius:2px"></u></span>
                    <span class="mono" :class="d.battery <= 20 ? 'c-r' : ''" style="font-size:12.5px">{{ d.battery }}%</span>
                  </div>
                </td>
                <td class="mono" :class="d.state === '离线' ? 'c-k' : ''">{{ d.signal || '—' }}</td>
                <td><span class="bd" :class="aiTone(d.aiLevel)">{{ d.aiLevelLabel || '未评估' }}</span></td>
                <td class="mono" :class="d.state === '离线' ? 'c-k' : ''">{{ d.lastReportAt ? fmtMd(d.lastReportAt) : '—' }}</td>
                <td><a class="lnk" :class="{ k: d.state === '离线' }" @click="openDetail(d)">详情</a></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style="flex:none;height:48px;margin-top:auto;display:flex;align-items:center;padding:0 18px;border-top:1px solid var(--line)">
          <span style="font-size:12.5px;color:var(--ink3)">第 {{ rangeText }} 条，共 {{ filtered.length }} 条</span>
          <div style="margin-left:auto;display:flex;gap:6px;align-items:center">
            <span class="btn gh sm" style="width:30px;padding:0" :style="page <= 1 ? 'color:var(--ink4);pointer-events:none' : ''" @click="page > 1 && (page = page - 1)">‹</span>
            <span v-for="p in pages" :key="p" class="btn sm" :class="{ gh: p !== page }" style="width:30px;padding:0" @click="page = p">{{ p }}</span>
            <span class="btn gh sm" style="width:30px;padding:0" :style="page >= pages ? 'color:var(--ink4);pointer-events:none' : ''" @click="page < pages && (page = page + 1)">›</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 设备详情 -->
    <V7Modal :open="detailOpen" :title="detailItem ? deviceTypeName(detailItem.type) + ' · ' + detailItem.name : '设备详情'" :width="560" @close="detailOpen = false">
      <template v-if="detailItem">
        <div class="v7ov-kv">
          <span>设备编号</span><span class="mono">{{ detailItem.deviceCode }}</span>
          <span>安装点位</span><span>{{ locationOf(detailItem) }}</span>
          <span>运行状态</span><span><span class="st" :class="stateTone(detailItem.state)"><i></i>{{ detailItem.state }}</span>　电量 {{ detailItem.battery ?? '—' }}%　信号 {{ detailItem.signal || '—' }}</span>
          <span>最近上报</span><span>{{ detailItem.lastReportAt ? fmtFull(detailItem.lastReportAt) + '（' + (detailItem.last || fmtAgo(detailItem.lastReportAt)) + '）' : '—' }}</span>
          <span>AI 健康</span><span>{{ detailItem.aiLevelLabel || '未评估' }}<template v-if="detailItem.aiScore != null"> · 评分 {{ Number(detailItem.aiScore).toFixed(1) }}</template><template v-if="detailItem.aiAnalyzedAt"> · {{ fmtMd(detailItem.aiAnalyzedAt) }} 评估</template></span>
        </div>
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid #222A2E">
          <b style="font-size:13px">最新指标读数</b>
          <div v-if="detailLoading" class="v7ov-note" style="margin-top:8px">正在加载…</div>
          <div v-else-if="!detailMetrics.length" class="v7ov-note" style="margin-top:8px">该设备暂无指标读数（离线设备或非传感器类设备）</div>
          <div v-else :style="{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px', marginTop: '8px' }">
            <div v-for="m in detailMetrics" :key="m.metricCode" style="display:flex;justify-content:space-between;border-bottom:1px solid #222A2E;padding-bottom:6px">
              <span style="color:#7F8990">{{ m.metricCode }}</span>
              <span class="mono">{{ m.value }} <small style="color:#7F8990">{{ m.recordedAt ? fmtMd(m.recordedAt) : '' }}</small></span>
            </div>
          </div>
        </div>
      </template>
      <template #footer>
        <button class="v7ov-btn gh" type="button" :disabled="busy" @click="diagnoseCurrent">{{ busy ? '处理中…' : '在线诊断' }}</button>
        <button class="v7ov-btn danger" type="button" :disabled="busy" @click="deleteCurrent">删除设备</button>
        <button class="v7ov-btn gh" type="button" @click="detailOpen = false">关闭</button>
      </template>
    </V7Modal>

    <!-- 接入设备 -->
    <V7Modal :open="createOpen" title="接入设备" :width="540" @close="createOpen = false">
      <div class="v7ov-grid">
        <div class="v7ov-row"><span>设备名称</span><input v-model="form.name" class="v7ov-in" placeholder="如：佛图关雨量计-02" /></div>
        <div class="v7ov-row"><span>设备类型</span>
          <select v-model="form.type">
            <option v-for="(label, value) in DEVICE_TYPES" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>
        <div class="v7ov-row"><span>安装点位</span>
          <select v-model="form.hazardCode">
            <option value="">不绑定灾害点</option>
            <option v-for="h in hazards" :key="h.hazardCode" :value="h.hazardCode">{{ h.name }}</option>
          </select>
        </div>
        <div class="v7ov-row"><span>在线状态</span>
          <select v-model="form.state"><option value="在线">在线</option><option value="离线">离线</option></select>
        </div>
        <div class="v7ov-row"><span>电量（%）</span><input v-model.number="form.battery" class="v7ov-in" type="number" min="0" max="100" /></div>
        <div class="v7ov-row"><span>信号</span>
          <select v-model="form.signal"><option value="强">强</option><option value="中">中</option><option value="弱">弱</option></select>
        </div>
      </div>
      <div class="v7ov-row"><span>安装位置描述</span><input v-model="form.point" class="v7ov-in" placeholder="如：B 区坡体中段" /></div>
      <p v-if="formError" style="color:#FF9785;font-size:12.5px;margin:4px 0 0">{{ formError }}</p>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="createOpen = false">取消</button>
        <button class="v7ov-btn" type="button" :disabled="busy" @click="submitCreate">{{ busy ? '提交中…' : '接入设备' }}</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch, onMounted } from 'vue'
import { dashboardApi } from '../../services/dashboardApi'
import { v7Confirm } from '../../composables/useV7Ui'
import V7Modal from '../../components/v7/V7Modal.vue'
import { fmtMd, fmtFull, fmtAgo, fmtHm, regionName, deviceTypeName, DEVICE_TYPES } from '../../utils/v7Format'

const emit = defineEmits(['notify'])

const error = ref('')
const allDevices = ref([])
const stats = ref({})
const hazards = ref([])
const keyword = ref('')
const typeFilter = ref('')
const stateFilter = ref('')
const hazardFilter = ref('')
const page = ref(1)
const pageSize = 10
const busy = ref(false)

const detailOpen = ref(false)
const detailItem = ref(null)
const detailMetrics = ref([])
const detailLoading = ref(false)

const createOpen = ref(false)
const formError = ref('')
const form = reactive({ name: '', type: 'rain_gauge', hazardCode: '', state: '在线', battery: 100, signal: '强', point: '' })

function stateTone(s) {
  if (s === '在线') return 'g'
  if (s === '告警' || s === '故障') return 'r'
  if (s === '低电量') return 'y'
  return ''
}
function aiTone(level) {
  if (level === 'HIGH') return 'r'
  if (level === 'MEDIUM') return 'y'
  if (level === 'LOW') return 'g'
  return 'k'
}
function locationOf(d) {
  const h = hazards.value.find((x) => x.hazardCode === d.hazardCode)
  const loc = h ? h.name : d.point || '未绑定点位'
  return `${regionName(d.regionCode)} · ${loc}`
}

const lowBatteryCount = computed(() => allDevices.value.filter((d) => d.battery != null && d.battery <= 20).length)
const faultCount = computed(() => allDevices.value.filter((d) => d.state === '故障' || d.state === '告警').length)
const typeOptions = computed(() => {
  const seen = new Map()
  for (const d of allDevices.value) if (!seen.has(d.type)) seen.set(d.type, deviceTypeName(d.type))
  return [...seen.entries()].map(([value, label]) => ({ value, label }))
})
const stateOptions = computed(() => [...new Set(allDevices.value.map((d) => d.state).filter(Boolean))])
const hazardOptions = computed(() => {
  const codes = new Set(allDevices.value.map((d) => d.hazardCode).filter(Boolean))
  return hazards.value.filter((h) => codes.has(h.hazardCode) || !codes.size)
})

const filtered = computed(() => {
  const kw = keyword.value.toLowerCase()
  return allDevices.value
    .filter((d) => {
      if (typeFilter.value && d.type !== typeFilter.value) return false
      if (stateFilter.value && d.state !== stateFilter.value) return false
      if (hazardFilter.value && d.hazardCode !== hazardFilter.value) return false
      if (!kw) return true
      return [d.name, d.deviceCode, d.point].some((x) => String(x || '').toLowerCase().includes(kw))
    })
    .sort((a, b) => String(b.lastReportAt || '').localeCompare(String(a.lastReportAt || '')))
})
watch([keyword, typeFilter, stateFilter, hazardFilter], () => { page.value = 1 })
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)))
watch(pages, (n) => { if (page.value > n) page.value = n })
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const rangeText = computed(() => {
  const total = filtered.value.length
  if (!total) return '0'
  const from = (page.value - 1) * pageSize + 1
  const to = Math.min(total, page.value * pageSize)
  return `${from} – ${to}`
})

async function openDetail(d) {
  detailItem.value = d
  detailMetrics.value = []
  detailOpen.value = true
  detailLoading.value = true
  try {
    const res = await dashboardApi.getDeviceDetail(d.id)
    if (detailItem.value?.id !== d.id) return
    detailItem.value = { ...d, ...(res?.item || {}) }
    detailMetrics.value = res?.metrics || []
  } catch (e) {
    detailMetrics.value = []
  } finally {
    detailLoading.value = false
  }
}

async function diagnoseCurrent() {
  const d = detailItem.value
  if (!d || busy.value) return
  busy.value = true
  try {
    const res = await dashboardApi.diagnoseDevice(d.id)
    emit('notify', `已完成 ${d.name} 在线诊断`)
    if (res) detailItem.value = { ...detailItem.value, ...res }
    await reload()
  } catch (e) {
    emit('notify', `诊断失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
}

async function deleteCurrent() {
  const d = detailItem.value
  if (!d || busy.value) return
  const ok = await v7Confirm({ title: '删除设备', text: `确认删除设备「${d.name}」（${d.deviceCode}）？该操作不可撤销。`, ok: '删除', danger: true })
  if (!ok) return
  busy.value = true
  try {
    await dashboardApi.deleteDevice(d.id)
    emit('notify', `已删除设备：${d.name}`)
    detailOpen.value = false
    await reload()
  } catch (e) {
    emit('notify', `删除失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
}

function openCreate() {
  Object.assign(form, { name: '', type: 'rain_gauge', hazardCode: '', state: '在线', battery: 100, signal: '强', point: '' })
  formError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  if (!form.name.trim()) return (formError.value = '请输入设备名称')
  if (!form.type) return (formError.value = '请选择设备类型')
  busy.value = true
  formError.value = ''
  try {
    const h = hazards.value.find((x) => x.hazardCode === form.hazardCode)
    await dashboardApi.createDevice({
      name: form.name.trim(),
      type: form.type,
      hazardCode: form.hazardCode || null,
      regionCode: h?.regionCode || null,
      state: form.state,
      battery: form.battery === '' || form.battery == null ? 100 : Number(form.battery),
      signal: form.signal,
      point: form.point.trim(),
    })
    emit('notify', `已接入设备：${form.name.trim()}`)
    createOpen.value = false
    await reload()
  } catch (e) {
    formError.value = e?.message || '接入失败'
  } finally {
    busy.value = false
  }
}

async function exportList() {
  try {
    const res = await dashboardApi.exportDeviceReport()
    emit('notify', `已导出 ${res?.fileName || '设备台账'}`)
  } catch (e) {
    emit('notify', `导出失败：${e?.message || e}`)
  }
}

async function reload() {
  error.value = ''
  try {
    const [dv, st, hz] = await Promise.all([
      dashboardApi.getDevices({ page: 1, size: 200 }),
      dashboardApi.getDeviceStats().catch(() => ({})),
      dashboardApi.getHazards({ page: 1, size: 200 }).catch(() => ({})),
    ])
    allDevices.value = dv?.list ?? dv?.items ?? dv?.records ?? []
    stats.value = st || {}
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? []
  } catch (e) {
    error.value = e?.message || '未知错误'
  }
}

onMounted(reload)
</script>