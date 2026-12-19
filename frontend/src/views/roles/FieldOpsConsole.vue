<script setup>
/**
 * 现场运维 · 现场运维台
 * 偏一线设备保障：大号状态行、离线优先筛选、任务进度与现场快捷入口。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  BatteryCharging, ClipboardCheck, ClipboardList, Cpu, Map as MapIcon, MapPin, MessageSquare,
  RefreshCw, Route, Wrench, Zap,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import RoleConsoleSkeleton from '../../components/v7/RoleConsoleSkeleton.vue'
import { getAuthUser } from '../../stores/auth'
import { fmtDate, rowsOf, safeLoad, statusTone, textOf } from '../../utils/roleConsole'

const router = useRouter()
const me = getAuthUser() || {}
const loading = ref(true)
const error = ref('')
const filter = ref('all')
const devices = ref([])
const deviceStats = ref({})
const tasks = ref([])

const isOffline = (d) => !String(d.state || '').includes('在线')

/** 巡检任务按 executor=用户名 归属；这里只统计分配给当前现场运维本人的任务。 */
const myNames = computed(() => [me.realName, me.name, me.username].filter(Boolean).map(String))
const myTasks = computed(() => tasks.value.filter((t) => {
  const assignee = String(t.assignee || t.executor || t.owner || '').trim()
  return assignee && myNames.value.includes(assignee)
}))

const filteredDevices = computed(() => {
  if (filter.value === 'offline') return devices.value.filter(isOffline)
  if (filter.value === 'online') return devices.value.filter((d) => !isOffline(d))
  return devices.value
})

const summary = computed(() => {
  const total = Number(deviceStats.value.total ?? devices.value.length)
  const online = Number(deviceStats.value.online ?? devices.value.filter((d) => !isOffline(d)).length)
  const offline = Number(deviceStats.value.offline ?? devices.value.filter(isOffline).length)
  const lowBattery = devices.value.filter((d) => Number(d.battery) >= 0 && Number(d.battery) < 30).length
  return [
    { label: '设备总数', value: total, tone: 'default', to: '/dashboard/devices' },
    { label: '在线设备', value: online, tone: 'green', to: '/dashboard/devices' },
    { label: '离线待巡', value: offline, tone: offline ? 'amber' : 'default', to: '/dashboard/devices' },
    { label: '低电量', value: lowBattery, tone: lowBattery ? 'amber' : 'default', to: '/dashboard/devices' },
  ]
})

const openTasks = computed(() => myTasks.value.filter((t) => !String(t.status || '').includes('完成')).slice(0, 6))
const myTaskStats = computed(() => {
  const by = { pending: 0, inProgress: 0, done: 0 }
  for (const t of myTasks.value) {
    const status = String(t.status || '')
    if (status.includes('完成') || status === 'DONE') by.done += 1
    else if (status.includes('执行') || status.includes('进行') || status === 'IN_PROGRESS') by.inProgress += 1
    else if (status.includes('待') || status === 'PENDING') by.pending += 1
  }
  return by
})
const hints = computed(() => {
  const list = []
  const offline = summary.value.find((s) => s.label === '离线待巡')?.value || 0
  if (offline > 0) list.push({ tone: 'amber', text: `有 ${offline} 台设备离线，建议优先安排现场巡检` })
  if (myTaskStats.value.pending > 0) list.push({ tone: 'blue', text: `${myTaskStats.value.pending} 个分配给你的巡检任务待开始` })
  if (myTaskStats.value.inProgress > 0) list.push({ tone: 'green', text: `${myTaskStats.value.inProgress} 个分配给你的任务执行中，注意回报进度` })
  if (!list.length) list.push({ tone: 'green', text: '当前设备与我的任务状态正常，无待办风险' })
  return list
})

const quickActions = [
  { to: '/dashboard/devices', label: '设备台账', desc: '查看与维护全部设备', icon: Cpu },
  { to: '/dashboard/devices/ota', label: 'OTA 升级', desc: '固件版本与升级任务', icon: Wrench },
  { to: '/dashboard/field-inspection', label: '现场巡检', desc: '隐患点巡检与回报', icon: ClipboardCheck },
  { to: '/dashboard/real-time-map', label: '设备地图', desc: '测点分布与离线定位', icon: MapIcon },
  { to: '/dashboard/workbench', label: '我的任务', desc: '巡检工单与进度', icon: ClipboardList },
  { to: '/dashboard/todo', label: '待办中心', desc: '待处理与已逾期', icon: MapPin },
]

function go(to) {
  router.push(to).catch(() => {})
}

function deviceTone(d) {
  if (isOffline(d)) return 'amber'
  return statusTone(d.state)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [devRes, dStat, taskRes] = await Promise.all([
      safeLoad(dashboardApi.getDevices({ page: 1, size: 100 }), null),
      safeLoad(dashboardApi.getDeviceStats(), {}),
      safeLoad(dashboardApi.getTasks({ page: 1, size: 200 }), null),
    ])
    if (!devRes) error.value = '设备数据加载失败，请检查后端服务'
    devices.value = rowsOf(devRes)
    deviceStats.value = dStat || {}
    tasks.value = rowsOf(taskRes)
  } catch (e) {
    error.value = e?.message || '现场运维台加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="v7page role-console rp-field">
    <header class="rp-head">
      <div>
        <div class="rp-kicker">FIELD OPERATIONS · 现场运维</div>
        <h1>现场运维台</h1>
        <p>一线设备保障 · 离线优先、故障巡检、工单进度与 OTA 升级</p>
      </div>
      <div class="rp-head-actions">
        <button class="rp-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="14" /> {{ loading ? '刷新中…' : '刷新设备状态' }}
        </button>
        <button class="rp-btn pri" type="button" @click="go('/dashboard/devices')">
          <Cpu :size="14" /> 打开设备台账
        </button>
      </div>
    </header>

    <div v-if="error" class="rp-err">
      <span>{{ error }}</span>
      <button class="rp-btn" type="button" @click="load">重试</button>
    </div>

    <RoleConsoleSkeleton v-if="loading" />

    <template v-else>
      <!-- 设备状态横条：大号数字，适合现场快速扫读 -->
      <div class="fld-summary">
        <button v-for="s in summary" :key="s.label" type="button" class="fld-stat" @click="go(s.to)">
          <span>{{ s.label }}</span>
          <b class="rp-mono" :class="s.tone">{{ s.value }}</b>
        </button>
      </div>

      <div class="fld-grid">
        <!-- 左：设备清单（大行距、离线优先筛选） -->
        <div class="fld-devices rp-panel">
          <div class="rp-ph">
            设备状态清单 <small>{{ devices.length }} 台</small>
            <div class="rp-ph-r">
              <div class="fld-tabs">
                <button type="button" :class="{ on: filter === 'all' }" @click="filter = 'all'">全部</button>
                <button type="button" :class="{ on: filter === 'offline' }" @click="filter = 'offline'">离线</button>
                <button type="button" :class="{ on: filter === 'online' }" @click="filter = 'online'">在线</button>
              </div>
            </div>
          </div>
          <div class="fld-device-head">
            <span>设备</span><span>状态</span><span>电量 / 信号</span><span>最近上报</span><span>操作</span>
          </div>
          <div class="rp-body">
            <div v-for="d in filteredDevices" :key="d.id || d.deviceCode" class="fld-device-row">
              <div class="fld-dev-info">
                <span class="fld-dev-dot" :class="isOffline(d) ? 'off' : 'on'"></span>
                <div class="fld-dev-txt">
                  <b>{{ d.name || d.deviceCode }}</b>
                  <small><span class="rp-mono">{{ d.deviceCode }}</span> · {{ d.hazardCode || '未关联隐患' }} · {{ d.point || d.type || '现场设备' }}</small>
                </div>
              </div>
              <div><span class="rp-badge" :class="deviceTone(d)">{{ textOf(d.state) }}</span></div>
              <div class="fld-dev-power">
                <BatteryCharging :size="13" :class="Number(d.battery) < 30 ? 'low' : 'ok'" />
                <span class="rp-mono">{{ d.battery ?? '—' }}%</span>
                <span class="fld-signal">{{ d.signal || '—' }}</span>
              </div>
              <div class="fld-dev-time rp-mono">{{ fmtDate(d.lastReportAt) }}</div>
              <div><button type="button" class="rp-btn sm" @click="go('/dashboard/devices')">查看</button></div>
            </div>
            <div v-if="!filteredDevices.length" class="rp-empty">
              <b>{{ filter === 'offline' ? '当前没有离线设备' : '暂无设备数据' }}</b>
              <span>{{ filter === 'offline' ? '设备运行状态良好' : '请检查设备台账' }}</span>
            </div>
          </div>
        </div>

        <!-- 右：现场提示 + 任务进度 + 快捷动作 -->
        <aside class="fld-side">
          <div class="fld-hints rp-panel">
            <div class="rp-ph">现场提示</div>
            <div class="fld-hint-list">
              <div v-for="(h, i) in hints" :key="i" class="fld-hint" :class="h.tone">
                <span class="fld-hint-dot"></span>
                <p>{{ h.text }}</p>
              </div>
              <div class="fld-hint-meta">
                <span>我的待办 <b class="rp-mono">{{ myTaskStats.pending }}</b></span>
                <span>执行中 <b class="rp-mono">{{ myTaskStats.inProgress }}</b></span>
                <span>已完成 <b class="rp-mono">{{ myTaskStats.done }}</b></span>
              </div>
            </div>
          </div>

          <div class="fld-tasks rp-panel">
            <div class="rp-ph">
              我的现场任务 <small>{{ openTasks.length }} 个未完成</small>
              <div class="rp-ph-r"><span class="rp-link" @click="go('/dashboard/workbench')">全部任务 →</span></div>
            </div>
            <div class="rp-body">
              <button v-for="t in openTasks" :key="t.id || t.taskCode" type="button" class="fld-task-row" @click="go('/dashboard/workbench')">
                <div class="fld-task-top">
                  <b class="rp-ellip">{{ t.name || t.title || '未命名任务' }}</b>
                  <span class="rp-badge" :class="statusTone(t.status)">{{ t.status || '—' }}</span>
                </div>
                <div class="fld-task-meta">
                  <span class="rp-mono">{{ t.taskCode || `#${t.id}` }}</span>
                  <span>负责人 {{ t.owner || t.assignee || '—' }}</span>
                  <span class="rp-mono">{{ fmtDate(t.dueTime || t.dueDate) }}</span>
                </div>
                <div class="fld-task-progress"><i :style="{ width: `${Math.min(100, Math.max(2, Number(t.progress) || 0))}%` }"></i></div>
              </button>
              <div v-if="!openTasks.length" class="rp-empty"><b>暂无未完成任务</b><span>当前现场任务已清空</span></div>
            </div>
          </div>

          <div class="fld-actions">
            <button v-for="a in quickActions" :key="a.to" type="button" class="fld-action" @click="go(a.to)">
              <span class="fld-action-ico"><component :is="a.icon" :size="16" /></span>
              <span class="fld-action-txt"><b>{{ a.label }}</b><small>{{ a.desc }}</small></span>
              <span class="rp-dim">→</span>
            </button>
          </div>
        </aside>
      </div>
    </template>
  </section>
</template>

<style scoped>
.fld-summary {
  flex: none;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #0E1214;
  overflow: hidden;
}
.fld-stat { padding: 12px 16px; text-align: left; cursor: pointer; border-left: 1px solid var(--line); display: flex; flex-direction: column; gap: 4px; }
.fld-stat:first-child { border-left: 0; }
.fld-stat:hover { background: #151D21; }
.fld-stat span { font-size: 11.5px; color: var(--ink3); letter-spacing: .02em; }
.fld-stat b { font-size: 26px; font-weight: 500; line-height: 1.12; color: var(--ink); }
.fld-stat b.green { color: var(--green2); }
.fld-stat b.amber { color: var(--amber); }

.fld-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(280px, .8fr); gap: 12px; }
.fld-tabs { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--line2); border-radius: 5px; background: #0F1315; }
.fld-tabs button { height: 23px; padding: 0 9px; border-radius: 3px; font-size: 11.5px; color: var(--ink3); cursor: pointer; }
.fld-tabs button.on { background: #243036; color: var(--ink); font-weight: 500; }
.fld-device-head,
.fld-device-row {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) 64px 118px 92px 54px;
  gap: 10px;
  align-items: center;
  padding: 0 16px;
}
.fld-device-head { flex: none; height: 30px; background: #0F1315; border-bottom: 1px solid var(--line); font-size: 11px; color: var(--ink3); letter-spacing: .05em; }
.fld-device-row { min-height: 56px; padding-top: 8px; padding-bottom: 8px; border-bottom: 1px solid #1B2125; }
.fld-device-row:last-child { border-bottom: 0; }
.fld-dev-info { display: flex; align-items: center; gap: 10px; min-width: 0; }
.fld-dev-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.fld-dev-dot.on { background: var(--green2); box-shadow: 0 0 0 3px rgba(46, 196, 166, .13); }
.fld-dev-dot.off { background: var(--amber); box-shadow: 0 0 0 3px rgba(226, 174, 88, .13); }
.fld-dev-txt { min-width: 0; }
.fld-dev-txt b { display: block; font-size: 13px; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fld-dev-txt small { display: block; margin-top: 2px; font-size: 10.5px; color: var(--ink3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fld-dev-power { display: flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--ink2); }
.fld-dev-power .ok { color: var(--green2); }
.fld-dev-power .low { color: var(--amber); }
.fld-signal { color: var(--ink3); font-size: 11px; margin-left: 2px; }
.fld-dev-time { font-size: 11px; color: var(--ink3); }

.fld-side { min-height: 0; display: flex; flex-direction: column; gap: 10px; }
.fld-hints { flex: none; }
.fld-hint-list { padding: 10px 13px 12px; display: flex; flex-direction: column; gap: 7px; }
.fld-hint { display: flex; align-items: flex-start; gap: 8px; padding: 7px 9px; border-radius: 5px; background: #12171A; border: 1px solid #1D2428; }
.fld-hint-dot { width: 6px; height: 6px; border-radius: 50%; margin-top: 4px; flex: none; background: var(--green2); }
.fld-hint.amber .fld-hint-dot { background: var(--amber); }
.fld-hint.blue .fld-hint-dot { background: #8FB4F0; }
.fld-hint p { font-size: 12px; line-height: 1.5; color: var(--ink2); }
.fld-hint-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 4px; font-size: 11px; color: var(--ink3); }
.fld-hint-meta b { margin-left: 3px; color: var(--ink2); font-weight: 500; }

.fld-tasks { flex: 1; min-height: 0; }
.fld-task-row { width: 100%; display: block; padding: 10px 14px 11px; border-bottom: 1px solid #1A2023; cursor: pointer; text-align: left; }
.fld-task-row:hover { background: rgba(255, 255, 255, .03); }
.fld-task-top { display: flex; align-items: center; gap: 8px; }
.fld-task-top b { flex: 1; font-size: 12.5px; font-weight: 500; color: var(--ink); }
.fld-task-meta { display: flex; gap: 8px; margin-top: 5px; font-size: 10.5px; color: var(--ink3); white-space: nowrap; }
.fld-task-meta span:last-child { margin-left: auto; }
.fld-task-progress { height: 2px; background: rgba(255, 255, 255, .08); margin-top: 7px; position: relative; }
.fld-task-progress i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--green2); }

.fld-actions { flex: none; display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--line); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.fld-action { display: flex; align-items: center; gap: 8px; padding: 10px 11px; background: #111619; cursor: pointer; text-align: left; min-width: 0; }
.fld-action:hover { background: #172025; }
.fld-action-ico { color: var(--green2); flex: none; }
.fld-action-txt { flex: 1; min-width: 0; }
.fld-action-txt b { display: block; font-size: 12px; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fld-action-txt small { display: block; margin-top: 1px; font-size: 10px; color: var(--ink3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

@media (max-width: 1240px) {
  .fld-grid { grid-template-columns: 1fr; overflow-y: auto; }
  .fld-devices { min-height: 360px; }
  .fld-side { min-height: 380px; }
}
@media (max-width: 760px) {
  .fld-summary { grid-template-columns: repeat(2, 1fr); }
  .fld-stat:nth-child(3) { border-left: 0; border-top: 1px solid var(--line); }
  .fld-stat:nth-child(4) { border-top: 1px solid var(--line); }
  .fld-device-head { display: none; }
  .fld-device-row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding-top: 10px; padding-bottom: 10px; }
  .fld-device-row > div:nth-child(3), .fld-device-row > div:nth-child(4), .fld-device-row > div:nth-child(5) { display: none; }
}
</style>