<template>
  <!-- 指挥决策端 · 应急指挥态势（v7 设计稿 + 真实接口数据） -->
  <div class="v7page">
    <div class="stage" style="padding:0;gap:0">
      <div class="v7err" v-if="error" style="position:absolute;left:24px;right:24px;top:96px;z-index:9">
        <span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a>
      </div>

      <div class="mapwrap">
        <div class="mapbg"></div>
        <!-- 标题 -->
        <div style="position:absolute;left:24px;top:20px;z-index:5;text-shadow:0 1px 4px rgba(0,0,0,.95),0 0 16px rgba(0,0,0,.75)">
          <h1 style="font-size:30px;font-weight:600;letter-spacing:.02em;line-height:1.15">{{ pageTitle }}</h1>
        </div>

        <!-- 左：实时概览 -->
        <div class="float" style="left:24px;top:122px;width:256px">
          <div style="padding:12px 16px 10px;border-bottom:1px solid #262C30;display:flex;align-items:center;gap:8px">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13.5px;font-weight:600">实时概览</b>
            <span class="mono" style="font-size:11px;color:var(--ink3);margin-left:auto" @click="reload" title="点击刷新">刷新 ↻</span>
          </div>
          <div style="padding:2px 16px 4px">
            <div style="padding:14px 0;border-bottom:1px solid #1F2427;cursor:pointer" @click="go('/dashboard/warnings')">
              <div style="display:flex;justify-content:space-between;align-items:baseline">
                <span style="font-size:12.5px;color:var(--ink2)">当前预警</span>
                <span class="mono" style="font-size:11.5px" :style="{ color: highLevelCount ? 'var(--red)' : 'var(--ink3)' }">高等级 {{ highLevelCount }}</span>
              </div>
              <div style="display:flex;align-items:baseline;gap:6px;margin-top:6px">
                <span class="mono" style="font-size:30px;font-weight:600;line-height:1">{{ activeWarnings }}</span>
                <span style="font-size:12.5px;color:var(--ink2)">起 · 待处置 {{ pendingWarnings }}</span>
              </div>
            </div>
            <div style="padding:14px 0;border-bottom:1px solid #1F2427;cursor:pointer" @click="go('/dashboard/devices')">
              <div style="display:flex;justify-content:space-between;align-items:baseline">
                <span style="font-size:12.5px;color:var(--ink2)">设备在线</span>
                <span class="mono" style="font-size:11.5px;color:var(--ink3)">在线率 {{ onlineRate }}%</span>
              </div>
              <div style="display:flex;align-items:baseline;gap:6px;margin-top:6px">
                <span class="mono" style="font-size:30px;font-weight:600;line-height:1">{{ deviceStats.online ?? 0 }}</span>
                <span style="font-size:12.5px;color:var(--ink2)">/ {{ deviceStats.total ?? 0 }} 台 · 离线 {{ deviceStats.offline ?? 0 }}</span>
              </div>
            </div>
            <div style="padding:14px 0;border-bottom:1px solid #1F2427;cursor:pointer" @click="go('/dashboard/real-time-map')">
              <div style="display:flex;justify-content:space-between;align-items:baseline">
                <span style="font-size:12.5px;color:var(--ink2)">监测点位</span>
                <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ typeCount }} 类灾种</span>
              </div>
              <div style="display:flex;align-items:baseline;gap:6px;margin-top:6px">
                <span class="mono" style="font-size:30px;font-weight:600;line-height:1">{{ pointTotal }}</span>
                <span style="font-size:12.5px;color:var(--ink2)">处 · 覆盖 {{ regionCount }} 个区县</span>
              </div>
            </div>
            <div style="padding:14px 0 16px;cursor:pointer" @click="go('/dashboard/field-inspection')">
              <div style="display:flex;justify-content:space-between;align-items:baseline">
                <span style="font-size:12.5px;color:var(--ink2)">巡检任务完成率</span>
                <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ taskStats.done ?? 0 }} / {{ taskStats.total ?? 0 }} 项</span>
              </div>
              <div style="display:flex;align-items:baseline;gap:6px;margin-top:6px">
                <span class="mono" style="font-size:30px;font-weight:600;line-height:1">{{ taskRate }}</span>
                <span style="font-size:12.5px;color:var(--ink2)">%</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 右：待我处置 -->
        <div class="float" style="right:24px;top:122px;width:328px;display:flex;flex-direction:column;height:512px">
          <div style="height:48px;flex:none;display:flex;align-items:center;gap:8px;padding:0 16px;border-bottom:1px solid #262C30">
            <span style="width:3px;height:13px;border-radius:2px;background:var(--green2)"></span>
            <b style="font-size:13.5px;font-weight:600">待我处置</b>
            <span class="mono" style="font-size:12px;color:var(--ink3)">{{ todoItems.length }}</span>
            <a v-if="canTodo" class="lnk" style="margin-left:auto" @click="go('/dashboard/workbench')">全部 →</a>
          </div>
          <div class="scrolly" style="flex:1;min-height:0">
            <div v-if="loading && !todoItems.length" class="v7empty" style="min-height:200px">正在加载…</div>
            <div v-else-if="!todoItems.length" class="v7empty" style="min-height:200px">
              <b>暂无待办</b>
            </div>
            <div
              v-for="(it, idx) in todoItems"
              :key="it.key"
              style="padding:12px 16px;border-bottom:1px solid #1F2427;cursor:pointer"
              :style="idx === 0 && it.urgent ? 'background:#1A1513;border-left:3px solid var(--red)' : ''"
              @click="go(it.link)"
            >
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                <b style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" :style="{ fontWeight: idx === 0 ? 600 : 500 }">{{ it.title }}</b>
                <span class="bd" :class="it.tone">{{ it.badge }}</span>
              </div>
              <div style="font-size:12px;margin-top:5px" :style="{ color: it.urgent ? 'var(--ink2)' : 'var(--ink3)' }">{{ it.sub }}</div>
            </div>
          </div>
          <div style="flex:none;display:flex;gap:10px;padding:12px 14px;border-top:1px solid #262C30">
            <span v-if="canConfirmWarning || canDispatchWarning" class="btn" style="flex:1" @click="dispatchToField">派单到现场</span>
            <span v-if="canOpenConfirmPage" class="btn gh" style="flex:1" @click="go('/dashboard/confirmation-workbench')">查看核验事件</span>
          </div>
        </div>

        <!-- 底部预警条 -->
        <div
          class="float"
          style="left:24px;right:24px;bottom:24px;height:66px;display:flex;align-items:center;gap:14px;padding:0 16px 0 0;border-left:3px solid var(--red)"
        >
          <template v-if="focusWarning">
            <div style="padding:0 16px;display:flex;align-items:center;gap:9px;height:100%;border-right:1px solid #262C30">
              <span style="width:8px;height:8px;border-radius:50%;background:var(--red);display:block"></span>
              <span class="bd" :class="warnGrade(focusWarning.level).tone" style="height:24px;padding:0 8px">{{ warnGrade(focusWarning.level).grade }}预警</span>
            </div>
            <div style="min-width:0">
              <div style="font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ focusWarning.title }}</div>
              <div class="mono" style="font-size:11.5px;color:var(--ink3);margin-top:4px">
                {{ focusWarning.warningCode }} · {{ fmtMd(focusWarning.triggeredAt) }} 触发 · 规则「{{ focusWarning.ruleCode || '—' }}」· {{ focusWarning.triggerValue || focusWarning.desc || '—' }}
              </div>
            </div>
            <div style="flex:1"></div>
            <span v-if="canCloseWarning" class="btn gh" @click="dismissFocus">忽略</span>
            <span v-if="canConfirmWarning || canDispatchWarning" class="btn" @click="confirmAndDispatch">{{ isCommander ? '派单到现场' : '确认并派单' }}</span>
          </template>
          <template v-else>
            <div style="padding:0 16px;display:flex;align-items:center;gap:9px;height:100%;border-right:1px solid #262C30">
              <span style="width:8px;height:8px;border-radius:50%;background:var(--green2);display:block"></span>
              <span class="bd g" style="height:24px;padding:0 8px">无待确认预警</span>
            </div>
            <div style="min-width:0">
              <div style="font-size:14.5px;font-weight:600">当前没有待确认的预警</div>
            </div>
            <div style="flex:1"></div>
            <span class="btn gh" @click="go('/dashboard/warnings')">查看全部预警</span>
          </template>
        </div>

        <!-- 点位（真实灾害点；活跃预警用红三角取景框标记覆盖，随实时事件增删） -->
        <template v-for="p in mapPoints" :key="p.key">
          <template v-if="p.alert">
            <span
              v-if="p.anchorLeft"
              class="map-alert-anchor"
              :style="{ left: p.anchorLeft, top: p.anchorTop }"
              aria-hidden="true"
            ></span>
            <div
              class="map-alert-point"
              :style="{ left: p.left, top: p.top }"
              :title="p.alertTooltip"
            >
              <HazardAlertMarker
                :severity="p.alert.severity"
                :name="p.name"
                :sub="p.sub"
                :count="p.alert.count"
                compact
                @select="openMapPoint(p)"
              />
            </div>
          </template>
          <div
            v-else
            class="pt"
            :class="p.tone"
            :style="{ left: p.left, top: p.top }"
            :title="p.name"
            @click="go('/dashboard/hazards/' + p.id)"
          >
            <span class="d"></span>
            <div>
              <b>{{ p.name }}</b>
              <s>{{ p.sub }}</s>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../services/dashboardApi'
import { useAuthStore, normalizeRole, hasPermission, canAccessPath } from '../stores/auth'
import { useRealtimeStore } from '../stores/realtime'
import { v7Confirm } from '../composables/useV7Ui'
import { fmtMd, hazardTypeName, warnGrade } from '../utils/v7Format'
import { rowsOf } from '../utils/roleConsole'
import HazardAlertMarker from '../components/alarm/HazardAlertMarker.vue'
import { severityLabelOf } from '../utils/alarmWarning'
import { buildWarningAlerts, isActiveMapWarning, mergeWarningEvent, normalizeMapWarning, spreadAlertMarkers, warningAlertSub } from '../utils/warningMap'

const emit = defineEmits(['notify'])
const router = useRouter()
const auth = useAuthStore()
const realtimeStore = useRealtimeStore()
const role = computed(() => normalizeRole(auth.role || auth.user?.role))
const isCommander = computed(() => role.value === 'emergency-commander')
const pageTitle = computed(() => (isCommander.value ? '应急指挥态势' : '综合态势'))
const canConfirmWarning = computed(() => hasPermission(auth.role || auth.user?.role, 'warnings:confirm'))
const canDispatchWarning = computed(() => hasPermission(auth.role || auth.user?.role, 'warnings:dispatch'))
const canCloseWarning = computed(() => hasPermission(auth.role || auth.user?.role, 'warnings:close'))
const canHandleWarning = computed(() => canConfirmWarning.value || canDispatchWarning.value || canCloseWarning.value)
const canHandleConfirmation = computed(() =>
  ['confirmation:claim', 'confirmation:confirm', 'confirmation:reject', 'confirmation:transfer']
    .some((perm) => hasPermission(auth.role || auth.user?.role, perm)),
)
const canHandleTasks = computed(() => hasPermission(auth.role || auth.user?.role, 'tasks:edit'))
const canApprove = computed(() =>
  ['approval:approve', 'approval:reject', 'approval:sign']
    .some((perm) => hasPermission(auth.role || auth.user?.role, perm)),
)
const canTodo = computed(() => hasPermission(auth.role || auth.user?.role, 'todo:view'))
const canOpenConfirmPage = computed(() => canAccessPath(auth.role || auth.user?.role, '/dashboard/confirmation-workbench'))
const canOpenApprovals = computed(() => canAccessPath(auth.role || auth.user?.role, '/dashboard/approvals'))
const canOpenEmergency = computed(() => hasPermission(auth.role || auth.user?.role, 'emergency:view'))

const loading = ref(true)
const error = ref('')
const hazards = ref([])
const warningStats = ref({})
const deviceStats = ref({})
const taskStats = ref({})
const preview = ref([])
const todo = ref({})
const todoWarnings = ref([])
const todoTasks = ref([])
const todoConfirmations = ref([])
const todoApprovals = ref([])
const busy = ref(false)

function go(path) {
  router.push(path)
}

const regionCodes = computed(() => [...new Set(hazards.value.map((h) => h.regionCode).filter(Boolean))])
const regionCount = computed(() => regionCodes.value.length)
const pointTotal = computed(() => hazards.value.length)
const typeCount = computed(() => new Set(hazards.value.map((h) => h.type).filter(Boolean)).size)

const activeWarnings = computed(() => {
  const statsTotal = Number(warningStats.value.pending ?? 0) + Number(warningStats.value.dispatched ?? 0)
  return Math.max(statsTotal, preview.value.filter(isActiveMapWarning).length)
})
const pendingWarnings = computed(() => {
  const live = preview.value.filter(
    (w) => isActiveMapWarning(w) && /待确认|待派单|待处理|PENDING/i.test(String(w.status || '待确认')),
  ).length
  return Math.max(Number(warningStats.value.pending ?? 0), live)
})
const highLevelCount = computed(() => {
  const liveHigh = preview.value.filter((w) => isActiveMapWarning(w) && /红|橙/.test(String(w.level || ''))).length
  if (preview.value.length) return liveHigh
  const by = warningStats.value.byStatus || {}
  const byLevel = warningStats.value.byLevel || {}
  return by['待确认'] ? Number(byLevel['红色预警'] ?? 0) + Number(byLevel['橙色预警'] ?? 0) : 0
})
const onlineRate = computed(() => {
  const total = Number(deviceStats.value.total ?? 0)
  return total ? Math.round((Number(deviceStats.value.online ?? 0) / total) * 100) : 0
})
const taskRate = computed(() => {
  const total = Number(taskStats.value.total ?? 0)
  return total ? ((Number(taskStats.value.done ?? 0) / total) * 100).toFixed(1) : '0.0'
})

const todoItems = computed(() => {
  const list = []
  const pendingPreview = preview.value[0]
  if (canHandleWarning.value) {
    todoWarnings.value.forEach((w, i) => {
      const g = warnGrade(w.level)
      list.push({
        key: 'warning-' + (w.warningCode || w.id || i),
        title: `预警 · ${w.title || '未命名预警'}`,
        badge: canConfirmWarning.value ? (w.status || '待确认') : '待派单',
        tone: g.tone || 'y',
        sub: `${w.warningCode || '—'} · ${fmtMd(w.triggeredAt)} 触发 · ${w.triggerValue || w.level || '—'}`,
        link: '/dashboard/warnings',
        urgent: i === 0 && !!pendingPreview,
      })
    })
  }
  if (canHandleConfirmation.value && canOpenConfirmPage.value) {
    todoConfirmations.value.forEach((c, i) => {
      list.push({
        key: 'confirmation-' + (c.eventCode || c.id || i),
        title: `核验事件 · ${c.title || c.hazardCode || c.eventCode || '未命名事件'}`,
        badge: '待核验',
        tone: 'i',
        sub: `事件 ${c.eventCode || '—'} · 隐患 ${c.hazardCode || '—'} · ${fmtMd(c.updatedAt)} 更新`,
        link: '/dashboard/confirmation-workbench',
      })
    })
  }
  if (canHandleTasks.value) {
    todoTasks.value.forEach((t, i) => {
      list.push({
        key: 'task-' + (t.taskCode || t.id || i),
        title: `巡检任务 · ${t.title || t.name || '未命名任务'}`,
        badge: t.status || '待办',
        tone: 'k',
        sub: `${t.taskCode || '—'} · 截止 ${fmtMd(t.dueDate)} · 负责人 ${t.assignee || '—'}`,
        link: canTodo.value ? '/dashboard/workbench' : '/dashboard/confirmation-workbench',
      })
    })
  }
  if (canApprove.value && canOpenApprovals.value) {
    todoApprovals.value.forEach((a, i) => {
      list.push({
        key: 'approval-' + (a.id || a.no || i),
        title: `预警审批 · ${a.title || '待审批预警'}`,
        badge: '待审批',
        tone: 'y',
        sub: `${a.no || a.warningCode || '#' + a.id} · ${fmtMd(a.submittedAt || a.triggeredAt)} 提交`,
        link: '/dashboard/approvals',
      })
    })
  }
  if (canOpenEmergency.value && Number(todo.value.openEmergency ?? 0) > 0) {
    list.push({
      key: 'emergency',
      title: `应急事件 · ${todo.value.openEmergency} 起处置中`,
      badge: '处置中',
      tone: 'r',
      sub: '查看处置进度与现场反馈',
      link: '/dashboard/emergency',
    })
  }
  return list
})

function coord(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function openMapPoint(p) {
  if (p?.alert?.warningId != null) {
    go('/dashboard/warnings/' + p.alert.warningId)
    return
  }
  if (p?.id != null) {
    go('/dashboard/hazards/' + p.id)
  }
}

const mapPoints = computed(() => {
  const alerts = buildWarningAlerts(preview.value)
  const pts = hazards.value
    .map((h) => ({ ...h, lon: coord(h.lon), lat: coord(h.lat) }))
    .filter((h) => h.lon != null && h.lat != null)

  // 预警指向的灾害点若不在本次危险点列表里，但警告自带经纬度，也补到图上
  for (const alert of alerts.values()) {
    const w = alert.warning
    const known = pts.some((h) => h.hazardCode && h.hazardCode === alert.key)
    if (!known && w.lon != null && w.lat != null) {
      pts.push({
        id: null,
        hazardCode: alert.key,
        name: w.hazardCode || w.title || '预警灾害点',
        type: '',
        lon: w.lon,
        lat: w.lat,
        synthetic: true,
      })
    }
  }
  if (!pts.length) return []

  const lons = pts.map((p) => p.lon)
  const lats = pts.map((p) => p.lat)
  const minLon = Math.min(...lons), maxLon = Math.max(...lons)
  const minLat = Math.min(...lats), maxLat = Math.max(...lats)
  const spanLon = maxLon - minLon || 1
  const spanLat = maxLat - minLat || 1
  // 避开左右浮层：横向 27%–68%，纵向 16%–84%
  const raw = pts.map((h, i) => {
    const rx = (h.lon - minLon) / spanLon
    const ry = (h.lat - minLat) / spanLat
    const alert = alerts.get(h.hazardCode) || null
    const high = alert
      ? alert.severity === 'critical' || alert.severity === 'warning'
      : h.eventState === 'EMERGENCY_ACTIVE' || h.eventState === 'WARNING_ISSUED'
    const mid = !alert && (h.aiLevel === 'MEDIUM' || h.eventState === 'CONFIRMING' || h.eventState === 'DETECTED')
    const info = alert && alert.severity === 'info'
    const score = h.aiScore != null ? ` · 风险分 ${Number(h.aiScore).toFixed(1)}` : ''
    const normalSub = `${hazardTypeName(h.type)} · ${h.aiLevelLabel || h.level || '—'}${score}`
    const alertTip = alert
      ? `${h.name || alert.warning.title} · ${severityLabelOf(alert.severity)}${alert.count > 1 ? `（${alert.count} 条预警）` : ''}`
      : ''
    return {
      key: alert ? `alert-${h.hazardCode || h.id || i}` : `hz-${h.id ?? h.hazardCode ?? i}`,
      id: h.id,
      name: h.name || alert?.warning?.title || '灾害隐患点',
      sub: alert ? warningAlertSub(alert) : (h.synthetic ? '' : normalSub),
      tone: high ? 'r' : info ? 'c' : mid ? 'y' : '',
      alert: alert
        ? {
            severity: alert.severity,
            count: alert.count,
            warningId: alert.warning.id,
            warningCode: alert.warning.warningCode,
            title: alert.warning.title,
          }
        : null,
      alertTooltip: alertTip,
      left: (27 + rx * 41).toFixed(1) + '%',
      top: (84 - ry * 68).toFixed(1) + '%',
    }
  })
  // 预警期间：隐藏紧贴预警点的普通隐患文字，避免标签压住红色标记；预警关闭后自动恢复
  const alertCenters = raw
    .filter((p) => p.alert)
    .map((p) => ({ x: Number.parseFloat(p.left), y: Number.parseFloat(p.top) }))
  const decluttered = raw.filter((p) => {
    if (p.alert || !alertCenters.length) return true
    const x = Number.parseFloat(p.left)
    const y = Number.parseFloat(p.top)
    return !alertCenters.some((a) => Math.abs(x - a.x) <= 5.5 && Math.abs(y - a.y) <= 9)
  })
  return spreadAlertMarkers(decluttered)
})

const focusWarning = computed(() => preview.value[0] || null)

// 实时推送：新预警出现立即长点，关闭/解除立即撤点；同页顶栏统计同步更新。
watch(
  () => realtimeStore.lastEvent,
  (payload) => {
    if (!payload) return
    const next = mergeWarningEvent(preview.value, payload)
    if (next !== preview.value) {
      preview.value = next.filter(isActiveMapWarning).map(normalizeMapWarning)
    }
  },
)

async function reload() {
  loading.value = true
  error.value = ''
  try {
    // 所有只读接口一次并发发出：原先先等 5 个概览接口返回、再按角色串行发第二批
    // （指挥端 4 个 / 值班待办 5 个），首屏要等两轮网络往返。权限判定是同步 computed，
    // 第二批请求可与第一批同时发出，页面结果与展示逻辑保持不变。
    const commanderRes = isCommander.value
      ? Promise.all([
          canHandleConfirmation.value ? dashboardApi.getConfirmationQueue({ page: 1, size: 6 }).catch(() => ({})) : Promise.resolve({}),
          canOpenEmergency.value ? dashboardApi.getEmergency().catch(() => ({ incidents: [] })) : Promise.resolve({ incidents: [] }),
          canHandleTasks.value ? dashboardApi.getTasks({ page: 1, size: 6 }).catch(() => ({})) : Promise.resolve({}),
          canApprove.value && canOpenApprovals.value
            ? dashboardApi.listApprovals({ status: 'pending', page: 1, size: 6 }).catch(() => ({}))
            : Promise.resolve({}),
        ])
      : Promise.resolve(null)
    const todoRes = !isCommander.value && canTodo.value
      ? Promise.all([
          dashboardApi.getTodoSummary().catch(() => ({})),
          canHandleWarning.value ? dashboardApi.listMyPendingWarnings().catch(() => []) : Promise.resolve([]),
          canHandleTasks.value ? dashboardApi.listMyOpenTasks().catch(() => []) : Promise.resolve([]),
          canHandleConfirmation.value ? dashboardApi.listMyConfirmations().catch(() => []) : Promise.resolve([]),
          canApprove.value ? dashboardApi.listMyApprovals().catch(() => []) : Promise.resolve([]),
        ])
      : Promise.resolve(null)
    const [[hz, ws, ds, ts, pv], cqData, tdData] = await Promise.all([
      Promise.all([
        dashboardApi.getHazards({ page: 1, size: 200 }),
        dashboardApi.getWarningStats(),
        dashboardApi.getDeviceStats(),
        dashboardApi.getTaskStats(),
        dashboardApi.getWarningsPreview(),
      ]),
      commanderRes,
      todoRes,
    ])
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? []
    warningStats.value = ws || {}
    deviceStats.value = ds || {}
    taskStats.value = ts || {}
    const previewRows = (Array.isArray(pv) ? pv : (pv?.list ?? pv?.items ?? pv?.records ?? [])).map(normalizeMapWarning)
    preview.value = previewRows.filter(isActiveMapWarning)
    if (isCommander.value && cqData) {
      // 指挥端没有 todo:* 权限；只拉取当前角色确实有权查看/处置的分类，
      // 不再把无确认权限的核验事件、无编辑权限的巡检任务挂进「待我处置」。
      const [cq, em, taskRes, approvalRes] = cqData
      const cqRows = cq?.list ?? cq?.items ?? cq?.records ?? []
      const incidents = Array.isArray(em) ? em : (em?.incidents ?? em?.list ?? em?.records ?? [])
      const taskRows = taskRes?.list ?? taskRes?.items ?? taskRes?.records ?? []
      todo.value = {
        openEmergency: incidents.filter((e) => !/已闭环|已关闭|已完成|RESOLVED|CLOSED/i.test(String(e.status || ''))).length,
      }
      todoWarnings.value = canHandleWarning.value
        ? previewRows.filter((w) => String(w.status || '').includes('待确认')).slice(0, 5)
        : []
      todoConfirmations.value = canHandleConfirmation.value && canOpenConfirmPage.value
        ? cqRows.slice(0, 4).map((c) => ({
          id: c.id,
          eventCode: c.eventCode,
          hazardCode: c.hazardCode || c.hazardName || c.title,
          title: c.title || c.hazardName,
          updatedAt: c.updatedAt || c.createdAt,
        }))
        : []
      todoTasks.value = canHandleTasks.value
        ? taskRows.slice(0, 4).map((t) => ({
          taskCode: t.taskCode || t.code || t.id,
          title: t.title || t.name || t.taskName,
          status: t.status,
          assignee: t.assignee || t.owner || t.executor,
          dueDate: t.dueDate || t.dueTime || t.deadline,
        }))
        : []
      todoApprovals.value = canApprove.value && canOpenApprovals.value
        ? rowsOf(approvalRes).slice(0, 4).map((a) => ({
          id: a.id,
          no: a.no || a.warningCode,
          warningCode: a.warningCode,
          title: a.title || a.warningTitle || '待审批预警',
          submittedAt: a.submittedAt || a.triggeredAt,
          triggeredAt: a.triggeredAt,
        }))
        : []
    } else if (canTodo.value && tdData) {
      const [td, tw, tt, tc, ta] = tdData
      todo.value = td || {}
      todoWarnings.value = tw?.list ?? tw?.items ?? tw?.records ?? []
      todoTasks.value = tt?.list ?? tt?.items ?? tt?.records ?? []
      todoConfirmations.value = tc?.list ?? tc?.items ?? tc?.records ?? []
      todoApprovals.value = ta?.list ?? ta?.items ?? ta?.records ?? []
    } else {
      todo.value = {}
      todoWarnings.value = []
      todoTasks.value = []
      todoConfirmations.value = []
      todoApprovals.value = []
    }
    } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

async function confirmAndDispatch() {
  const w = focusWarning.value
  if (!w || busy.value) return
  if (!canConfirmWarning.value && !canDispatchWarning.value) {
    emit('notify', '当前角色无权确认或派发预警')
    return
  }
  const needConfirm = !isCommander.value && w.status === '待确认' && canConfirmWarning.value
  const actionLabel = needConfirm ? '确认并派单' : '派单到现场'
  const ok = await v7Confirm({ title: actionLabel, text: needConfirm ? `确认预警「${w.title}」（${w.warningCode}）并派发到现场处置？` : `将预警「${w.title}」（${w.warningCode}）派发到现场处置？`, ok: actionLabel })
  if (!ok) return
  busy.value = true
  try {
    if (needConfirm) await dashboardApi.confirmWarning(w.id)
    if (canDispatchWarning.value) await dashboardApi.dispatchWarning(w.id)
    emit('notify', `${needConfirm ? '已确认并派单' : '已派单'}：${w.title}`)
    await reload()
  } catch (e) {
    emit('notify', `派单失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
}

async function dismissFocus() {
  const w = focusWarning.value
  if (!w || busy.value) return
  if (!canCloseWarning.value) {
    emit('notify', '当前角色无权关闭或忽略预警')
    return
  }
  const ok = await v7Confirm({ title: '忽略预警', text: `忽略预警「${w.title}」？该预警将标记为已忽略。`, ok: '忽略', danger: true })
  if (!ok) return
  busy.value = true
  try {
    await dashboardApi.dismissWarning(w.id)
    emit('notify', `已忽略预警：${w.title}`)
    await reload()
  } catch (e) {
    emit('notify', `忽略失败：${e?.message || e}`)
  } finally {
    busy.value = false
  }
}

async function dispatchToField() {
  if (focusWarning.value) {
    await confirmAndDispatch()
  } else {
    emit('notify', '当前没有待确认的预警可派单')
  }
}

onMounted(reload)
</script>