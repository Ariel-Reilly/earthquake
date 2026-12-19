<template>
  <!-- 13 我的工作台（v7 设计稿 + 真实待办 / 任务 / 我本人的操作轨迹） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph" style="align-items:center">
        <div>
          <h1 style="font-size:24px">{{ greeting }}，{{ meInfo.realName }}</h1>
          <p>{{ todayText }}　·　{{ myRoleName }}　·　{{ myRegion }}　·　当前班次 {{ shiftStartText }} – {{ shiftEndText }}</p>
        </div>
        <div class="sp"></div>
        <span class="bd g">距交班 {{ tillHandover }}</span>
        <span class="btn gh" @click="handoverOpen = true">交接清单 · {{ pendingHandoverCount }} 项</span>
        <span v-if="canCreateHazard" class="btn" @click="openReport">＋ 快速上报</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div style="flex:1;min-height:0;display:grid;grid-template-columns:1.02fr 1.16fr 0.96fr;grid-template-rows:1fr 1fr;gap:16px">
        <!-- 今日目标 -->
        <div class="panel" style="grid-row:span 2;padding:0;position:relative;overflow:hidden">
          <div style="position:absolute;inset:0;background:radial-gradient(340px 240px at 14% 0%,rgba(46,196,166,.13),transparent 70%);pointer-events:none"></div>
          <div style="position:relative;display:flex;flex-direction:column;height:100%">
            <div style="flex:none;display:flex;align-items:center;justify-content:space-between;padding:16px 20px 8px">
              <b style="font-size:14px;font-weight:600">今日进度</b>
              <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ weekDayEn }} · {{ monthDay }}</span>
            </div>
            <div style="flex:none;padding:2px 20px 16px">
              <div style="display:flex;align-items:baseline;gap:8px">
                <span class="mono" style="font-size:46px;font-weight:600;line-height:1;letter-spacing:-.02em">{{ todayDone }}</span>
                <span class="mono" style="font-size:19px;color:var(--ink3)">/ {{ todayGoal }}</span>
                <span style="font-size:12.5px;color:var(--ink3);margin-left:4px">今日已办 · 完成 {{ todayPct }}%</span>
              </div>
              <div style="height:6px;border-radius:3px;background:#1E2326;margin-top:14px;overflow:hidden"><u :style="{ width: todayPct + '%' }" style="display:block;height:100%;border-radius:3px;background:linear-gradient(90deg,#22A98C,var(--green2))"></u></div>
            </div>
            <!-- 四项指标 -->
            <div style="flex:none;display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:rgba(10,13,15,.4)">
              <div style="padding:12px 0 12px 20px"><div style="font-size:11.5px;color:var(--ink3)">我的待办</div><div class="mono" style="font-size:20px;font-weight:600;margin-top:4px;line-height:1.1">{{ totalTodo }}<span style="font-size:11.5px;color:var(--ink3);font-weight:400;margin-left:3px">项</span></div></div>
              <div style="padding:12px 0 12px 14px;border-left:1px solid #1B2023"><div style="font-size:11.5px;color:var(--ink3)">逾期</div><div class="mono" :class="overdueTasks.length ? 'c-r' : ''" style="font-size:20px;font-weight:600;margin-top:4px;line-height:1.1">{{ canHandleTasks ? overdueTasks.length : '—' }}<span v-if="canHandleTasks" style="font-size:11.5px;color:var(--ink3);font-weight:400;margin-left:3px">项</span></div></div>
              <div style="padding:12px 0 12px 14px;border-left:1px solid #1B2023"><div style="font-size:11.5px;color:var(--ink3)">待确认预警</div><div class="mono c-g" style="font-size:20px;font-weight:600;margin-top:4px;line-height:1.1">{{ canHandleWarnings ? (todoSummary.pendingWarnings ?? warnings.length) : '—' }}<span v-if="canHandleWarnings" style="font-size:11.5px;color:var(--ink3);font-weight:400;margin-left:3px">条</span></div></div>
              <div style="padding:12px 16px 12px 14px;border-left:1px solid #1B2023"><div style="font-size:11.5px;color:var(--ink3)">待核验</div><div class="mono c-g" style="font-size:20px;font-weight:600;margin-top:4px;line-height:1.1">{{ canHandleConfirmations ? confirmations.length : '—' }}<span v-if="canHandleConfirmations" style="font-size:11.5px;color:var(--ink3);font-weight:400;margin-left:3px">项</span></div></div>
            </div>
            <!-- 快捷操作 -->
            <div style="flex:none;padding:14px 20px 16px;border-bottom:1px solid var(--line)">
              <div style="font-size:12px;color:var(--ink3);margin-bottom:10px">快捷操作</div>
              <div v-if="quickActions.length" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <span v-for="(a, i) in quickActions" :key="a.key" class="btn" :class="{ gh: !a.primary && i > 0 }" style="height:36px" @click="go(a.to)">{{ a.label }}</span>
              </div>
              <div v-else style="font-size:12.5px;color:var(--ink3)">当前角色无待处理的业务快捷入口</div>
            </div>
            <!-- 今日重点盯办 -->
            <div style="flex:1;min-height:0;padding:12px 20px 0;overflow:hidden">
              <div style="font-size:12px;color:var(--ink3);margin-bottom:2px">今日重点盯办 · {{ watchList.length }} 项</div>
              <div v-if="!watchList.length" style="font-size:12.5px;color:var(--ink3);padding:18px 0">当前没有待盯办事项</div>
              <div v-for="w in watchList" :key="w.key" style="display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid #1B2023">
                <span class="st" :class="w.dot"><i></i></span>
                <div style="flex:1;min-width:0">
                  <div style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ w.title }}</div>
                  <div style="font-size:12px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ w.sub }}</div>
                </div>
                <a class="lnk" style="cursor:pointer" @click="go(w.to)">查看 →</a>
              </div>
            </div>
            <!-- 逾期提醒 -->
            <div style="flex:none;display:flex;align-items:center;gap:10px;padding:12px 20px;border-top:1px solid rgba(242,114,93,.32);background:linear-gradient(90deg,rgba(242,114,93,.1),rgba(242,114,93,.02))">
              <span class="st" :class="overdueTasks.length ? 'r' : 'g'"><i></i></span>
              <div style="flex:1;min-width:0">
                <b style="font-size:12.5px;font-weight:600">{{ overdueTasks.length ? overdueTasks.length + ' 项任务已逾期' : '暂无逾期任务' }}</b>
                <div style="font-size:11.5px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ overdueTasks.length ? overdueTasks[0].title + ' · 截止 ' + fmtMd(overdueTasks[0].dueDate) : '所有在办任务均在时限内' }}</div>
              </div>
              <a v-if="overdueTasks.length" class="lnk" style="cursor:pointer" @click="allTodoOpen = true">去处理 →</a>
            </div>
          </div>
        </div>

        <!-- 我的待办 -->
        <div class="panel" style="grid-column:2 / 3">
          <div class="ph2"><b>我的待办</b><s>{{ todoRows.length }} 项</s><a class="lnk" style="margin-left:auto;cursor:pointer" @click="allTodoOpen = true">全部 →</a></div>
          <div style="flex:1;min-height:0;padding:2px 18px 8px;display:flex;flex-direction:column;justify-content:space-around;overflow:hidden">
            <div v-if="!todoRows.length" class="v7empty" style="min-height:100px"><b>暂无待办</b><span>新预警、任务或会签到达后会出现在这里</span></div>
            <div v-for="t in todoRows.slice(0, 4)" :key="t.key" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #1B2023">
              <span class="bd" :class="t.tagTone">{{ t.tag }}</span>
              <div style="flex:1;min-width:0">
                <div style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ t.title }}</div>
                <div class="mono" style="font-size:11px;color:var(--ink3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ t.sub }}</div>
              </div>
              <span class="bd" :class="t.stateTone">{{ t.state }}</span>
              <a class="lnk" :class="{ k: t.readonly }" style="cursor:pointer" @click="t.action">{{ t.actionLabel }}</a>
            </div>
          </div>
        </div>

        <!-- 当前班次 -->
        <div class="panel" style="grid-column:3 / 4;padding:18px 20px">
          <div style="display:flex;align-items:center;justify-content:space-between"><b style="font-size:14px;font-weight:600">当前班次</b><span class="bd g">值班中</span></div>
          <div style="display:flex;align-items:baseline;gap:8px;margin-top:14px">
            <span class="mono" style="font-size:30px;font-weight:600;line-height:1">{{ shiftStartText }}</span>
            <span style="color:var(--ink4)">–</span>
            <span class="mono" style="font-size:30px;font-weight:600;color:var(--ink3);line-height:1">{{ shiftEndText }}</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:16px">
            <span style="width:30px;height:30px;border-radius:50%;background:#1C2226;display:grid;place-items:center;font-size:12px;flex:none">{{ (handoverUser?.realName || '—')[0] }}</span>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px">交接人 · {{ handoverUser?.realName || '下一班值守人员' }}</div>
              <div style="font-size:12px;color:var(--ink3);margin-top:2px">下一班 {{ shiftEndText }} · 待移交 {{ pendingHandoverCount }} 项</div>
            </div>
          </div>
          <div style="height:5px;border-radius:3px;background:#1E2326;margin-top:16px;overflow:hidden"><u :style="{ width: shiftPct + '%' }" style="display:block;height:100%;border-radius:3px;background:linear-gradient(90deg,#22A98C,var(--green2))"></u></div>
          <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--ink3);margin-top:7px"><span>已值班 {{ shiftElapsed }}</span><span>剩余 {{ tillHandover }}</span></div>
        </div>

        <!-- 本周操作量 -->
        <div class="panel" style="grid-column:2 / 3">
          <div class="ph2"><b>近 7 日操作量</b><s>{{ weekTotal }} 次 · {{ peakLabel }}最高</s><a v-if="canViewAudit" class="lnk" style="margin-left:auto;cursor:pointer" @click="go('/dashboard/audit-log')">审计日志</a></div>
          <div style="flex:1;min-height:0;padding:10px 18px 12px"><svg id="chart-week" style="width:100%;height:100%;display:block"></svg></div>
        </div>

        <!-- 今日轨迹 -->
        <div class="panel" style="grid-column:3 / 4">
          <div class="ph2"><b>今日轨迹</b><s>{{ todayTrail.length }} 条</s><a v-if="canViewAudit" class="lnk" style="margin-left:auto;cursor:pointer" @click="go('/dashboard/audit-log')">全部 →</a></div>
          <div style="flex:1;min-height:0;padding:8px 18px 10px;display:flex;flex-direction:column;justify-content:space-around;overflow:hidden">
            <div v-if="!todayTrail.length" class="v7empty" style="min-height:90px"><b>{{ canViewAudit ? '今日暂无操作记录' : '当前角色未开放操作审计' }}</b><span>{{ canViewAudit ? '值班操作会自动写入审计流水' : '需具备审计查看权限' }}</span></div>
            <div v-for="l in todayTrail.slice(0, 5)" :key="l.id" style="display:flex;align-items:center;gap:9px;font-size:12.5px">
              <span class="mono" style="font-size:11.5px;color:var(--ink3);width:40px;flex:none">{{ fmtHm(l.createdAt) }}</span>
              <span class="st" :class="logTone(l)"><i></i></span>
              <span style="flex:1;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ logText(l) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 全部待办 -->
    <V7Modal :open="allTodoOpen" title="我的全部待办" :width="620" @close="allTodoOpen = false">
      <div v-if="!todoRows.length" class="v7ov-note">当前没有待办事项</div>
      <div v-for="t in todoRows" :key="'m-' + t.key" style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #222A2E;font-size:13px">
        <span class="bd" :class="t.tagTone">{{ t.tag }}</span>
        <div style="flex:1;min-width:0">
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ t.title }}</div>
          <div class="mono" style="font-size:11.5px;color:#7F8990;margin-top:2px">{{ t.sub }}</div>
        </div>
        <span class="bd" :class="t.stateTone">{{ t.state }}</span>
        <a class="lnk" style="cursor:pointer" @click="t.action(); allTodoOpen = false">处理 →</a>
      </div>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="allTodoOpen = false">关闭</button>
      </template>
    </V7Modal>

    <!-- 交接清单 -->
    <V7Modal :open="handoverOpen" title="交接清单" :width="580" @close="handoverOpen = false">
      <p class="v7ov-note" style="margin:0 0 8px">交接人：{{ handoverUser?.realName || '下一班值守人员' }}　·　交班时间 {{ shiftEndText }}　·　共 {{ handoverItems.length }} 项</p>
      <div v-if="!handoverItems.length" class="v7ov-note">当前没有需要移交的待办事项</div>
      <div v-for="(h, i) in handoverItems" :key="'h' + i" style="display:flex;gap:10px;padding:8px 0;border-bottom:1px solid #222A2E;font-size:13px">
        <span class="mono" style="color:#7F8990;width:22px;flex:none">{{ String(i + 1).padStart(2, '0') }}</span>
        <div style="flex:1;min-width:0">
          <div>{{ h.title }}</div>
          <div class="mono" style="font-size:11.5px;color:#7F8990;margin-top:2px">{{ h.sub }}</div>
        </div>
        <span class="bd k">{{ h.kind }}</span>
      </div>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="handoverOpen = false">关闭</button>
        <button class="v7ov-btn" type="button" :disabled="!handoverItems.length" @click="exportHandover">导出交接清单</button>
      </template>
    </V7Modal>

    <!-- 快速上报 -->
    <V7Modal :open="reportOpen" title="快速上报告警（新建隐患点）" :width="540" @close="reportOpen = false">
      <div class="v7ov-grid">
        <div class="v7ov-row"><span>隐患点名称</span><input v-model.trim="rf.name" class="v7ov-in" placeholder="如：梅园关 K3 边坡" /></div>
        <div class="v7ov-row"><span>灾种</span>
          <select v-model="rf.type"><option v-for="(label, code) in HAZARD_TYPES" :key="code" :value="code">{{ label }}</option></select>
        </div>
        <div class="v7ov-row"><span>风险等级</span>
          <select v-model="rf.level"><option v-for="lv in levelOptions" :key="lv" :value="lv">{{ lv }}</option></select>
        </div>
        <div class="v7ov-row"><span>所属区县</span>
          <select v-model="rf.regionCode"><option v-for="(label, code) in REGION_NAMES" :key="code" :value="code">{{ label }}</option></select>
        </div>
        <div class="v7ov-row"><span>经度</span><input v-model.number="rf.lon" class="v7ov-in" type="number" step="0.0001" /></div>
        <div class="v7ov-row"><span>纬度</span><input v-model.number="rf.lat" class="v7ov-in" type="number" step="0.0001" /></div>
      </div>
      <div class="v7ov-row"><span>受威胁对象</span><input v-model.trim="rf.threatObject" class="v7ov-in" placeholder="如：坡脚 6 户 18 人" /></div>
      <p v-if="rfError" style="color:#FF9785;font-size:12.5px;margin:4px 0 0">{{ rfError }}</p>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="reportOpen = false">取消</button>
        <button class="v7ov-btn" type="button" :disabled="rfBusy" @click="submitReport">{{ rfBusy ? '上报中…' : '提交上报' }}</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthUser, hasPermission, canAccessPath, normalizeRole } from '../../stores/auth'
import V7Modal from '../../components/v7/V7Modal.vue'
import { drawBarChart, bindChartResize } from '../../utils/v7Charts'
import {
  fmtHm, fmtMd, regionName, REGION_NAMES, HAZARD_TYPES, warnGrade,
} from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const router = useRouter()
const me = getAuthUser() || {}
const myRole = normalizeRole(me.role || me.roleCode || '')

/**
 * 工作台只展示「当前角色确实有权处理」的对象。
 * 后端 /api/todo/* 是全员口径，若不做权限与归属过滤，会出现：
 * 1) 无预警确认权/无核验权的角色仍看到「待处理」；
 * 2) 点击后跳转到该角色菜单里不存在的页面，被路由守卫弹回首页。
 */
const can = (perm) => hasPermission(myRole, perm)
const canPath = (path) => canAccessPath(myRole, path)
const canTodo = can('todo:view')
const canHandleWarnings = can('warnings:confirm') && canPath('/dashboard/warnings')
const canHandleConfirmations = ['confirmation:claim', 'confirmation:confirm', 'confirmation:reject', 'confirmation:transfer'].some(can) && canPath('/dashboard/confirmation-workbench')
const canHandleApprovals = ['approval:approve', 'approval:reject', 'approval:sign'].some(can) && canPath('/dashboard/approvals')
const canHandleTasks = can('tasks:edit')
const canViewHazards = can('hazards:view')
const canCreateHazard = can('hazards:create')
const canViewUsers = can('users:view')
const canViewRoles = can('roles:view')
const canViewAudit = can('audit:view') && canPath('/dashboard/audit-log')
const canEmergency = can('emergency:view') && canPath('/dashboard/emergency')
const canEvents = can('events:view') && canPath('/dashboard/events')

const error = ref('')
const todoSummary = ref({})
const warnings = ref([])
const tasks = ref([])
const confirmations = ref([])
const approvals = ref([])
const todayLogs = ref([])
const todayOpsTotal = ref(0)
const weekLogs = ref([])
const users = ref([])
const roles = ref([])
const hazards = ref([])

const allTodoOpen = ref(false)
const handoverOpen = ref(false)
const reportOpen = ref(false)
const rfBusy = ref(false)
const rfError = ref('')
const rf = reactive({ name: '', type: 'landslide', level: '', regionCode: '500103', lon: null, lat: null, threatObject: '' })

const now = ref(Date.now())
let timer = null
let stopResize = null

function go(p) {
  router.push(p)
}

const greeting = computed(() => {
  const h = new Date(now.value).getHours()
  if (h < 6) return '凌晨好'
  if (h < 12) return '上午好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
})
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六']
const WEEK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const todayText = computed(() => {
  const d = new Date(now.value)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 周${WEEK_CN[d.getDay()]}`
})
const weekDayEn = computed(() => WEEK_EN[new Date(now.value).getDay()])
const monthDay = computed(() => {
  const d = new Date(now.value)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
})
// 登录会话只带 { name, role, username }；真实姓名 / 岗位 / 区域从账号列表按用户名补齐
const meRow = computed(() => users.value.find((u) => u.username === me.username) || null)
const meInfo = computed(() => ({
  realName: meRow.value?.realName || me.name || me.username || '值班员',
  username: meRow.value?.username || me.username || '',
  roleCode: meRow.value?.roleCode || me.roleCode || me.role || '',
  regionCode: meRow.value?.regionCode || me.regionCode || '',
}))
const myRoleName = computed(() => roles.value.find((r) => r.code === meInfo.value.roleCode)?.name || meInfo.value.roleCode || '成员')
const myRegion = computed(() => regionName(meInfo.value.regionCode, '重庆市'))

/** 巡检任务在后端按 executor=用户名 归属，旧数据偶尔写真实姓名，这里两种都认。 */
function isMyTask(t) {
  const assignee = String(t?.assignee || t?.executor || t?.owner || '').trim()
  if (!assignee) return false
  const names = [meRow.value?.realName, meRow.value?.username, me.name, me.username].filter(Boolean).map(String)
  return names.includes(assignee)
}

// 班次：白班 08:00–20:00，夜班 20:00–08:00
const SHIFT_MS = 12 * 3600 * 1000
const shift = computed(() => {
  const d = new Date(now.value)
  const start = new Date(d)
  start.setHours(0, 0, 0, 0)
  const h8 = new Date(start); h8.setHours(8)
  const h20 = new Date(start); h20.setHours(20)
  let s, e
  if (d >= h8 && d < h20) { s = h8; e = h20 }
  else if (d >= h20) { s = h20; e = new Date(h20.getTime() + SHIFT_MS) }
  else { s = new Date(h8.getTime() - SHIFT_MS); e = h8 }
  const elapsed = Math.max(0, now.value - s.getTime())
  return { start: s, end: e, elapsed: Math.min(SHIFT_MS, elapsed), remain: Math.max(0, SHIFT_MS - elapsed) }
})
const pad2 = (n) => String(n).padStart(2, '0')
const shiftStartText = computed(() => `${pad2(shift.value.start.getHours())}:00`)
const shiftEndText = computed(() => `${pad2(shift.value.end.getHours())}:00`)
const shiftPct = computed(() => Math.round((shift.value.elapsed / SHIFT_MS) * 100))
function durText(ms) {
  const m = Math.floor(ms / 60000)
  const h = Math.floor(m / 60)
  const mm = m % 60
  return h > 0 ? `${h} 小时 ${mm} 分` : `${mm} 分`
}
const shiftElapsed = computed(() => durText(shift.value.elapsed))
const tillHandover = computed(() => durText(shift.value.remain))

const handoverUser = computed(() => {
  const list = users.value.filter((u) => u.roleCode === 'attendant' && u.username !== me.username && (u.status || '启用') === '启用')
  return list[0] || users.value.find((u) => u.username !== me.username) || null
})

const todayDone = computed(() => todayTrail.value.length)
const todayGoal = computed(() => todayDone.value + 1 + todoRowsCountRaw.value)
const todayPct = computed(() => Math.min(100, Math.round((todayDone.value / Math.max(1, todayGoal.value)) * 100)))
const todoRowsCountRaw = computed(() => warnings.value.length + tasks.value.length + confirmations.value.length + approvals.value.length)

const overdueTasks = computed(() => tasks.value.filter((t) => t.dueDate && new Date(t.dueDate).getTime() < now.value))
const totalTodo = computed(() => todoRowsCountRaw.value)

const quickActions = computed(() => {
  const list = []
  if (canHandleWarnings) list.push({ key: 'warnings', label: '确认预警', to: '/dashboard/warnings', primary: true })
  if (canEmergency) list.push({ key: 'emergency', label: '续报处置', to: '/dashboard/emergency' })
  if (canHandleConfirmations) list.push({ key: 'confirmations', label: '核验会签', to: '/dashboard/confirmation-workbench' })
  if (canEvents) list.push({ key: 'events', label: '事件中心', to: '/dashboard/events' })
  return list
})

const todoRows = computed(() => {
  const rows = []
  if (canHandleWarnings) {
    for (const w of warnings.value) {
      const wn = warnGrade(w.level)
      rows.push({
        key: 'w-' + w.warningCode,
        tag: wn.grade, tagTone: wn.tone === 'k' ? 'k' : wn.tone,
        title: `预警 · ${w.title} · 确认`,
        sub: `${w.warningCode} · ${fmtMd(w.triggeredAt)} 触发`,
        state: '待确认', stateTone: 'y', actionLabel: '处理 →', readonly: false,
        action: () => router.push('/dashboard/warnings'),
      })
    }
  }
  if (canHandleTasks) {
    for (const t of tasks.value) {
      const over = t.dueDate && new Date(t.dueDate).getTime() < now.value
      rows.push({
        key: 't-' + t.taskCode,
        tag: t.status === '执行中' ? '在办' : '待办', tagTone: t.status === '执行中' ? 'g' : 'k',
        title: `巡检任务 · ${t.title}`,
        sub: `${t.taskCode} · 截止 ${fmtMd(t.dueDate)}`,
        state: over ? '已逾期' : t.status, stateTone: over ? 'r' : t.status === '执行中' ? 'g' : 'y',
        actionLabel: over ? '处理 →' : '查看', readonly: !over,
        action: () => { allTodoOpen.value = true },
      })
    }
  }
  if (canHandleConfirmations) {
    for (const c of confirmations.value) {
      rows.push({
        key: 'c-' + c.eventCode,
        tag: '核验事件', tagTone: 'y',
        title: `${c.title || '待确认核验事件'} · 核验会签`,
        sub: `${c.eventCode || '—'} · 隐患 ${c.hazardCode || '—'} · ${fmtMd(c.updatedAt)}`,
        state: '待核验', stateTone: 'y', actionLabel: '去核验 →', readonly: false,
        action: () => router.push('/dashboard/confirmation-workbench'),
      })
    }
  }
  if (canHandleApprovals) {
    for (const a of approvals.value) {
      rows.push({
        key: 'a-' + (a.id ?? a.warningCode),
        tag: '预警审批', tagTone: 'i',
        title: `${a.title || '待审批预警'} · 审批`,
        sub: `${a.warningCode || '#' + a.id} · ${fmtMd(a.triggeredAt)}`,
        state: '待审批', stateTone: 'y', actionLabel: '去审批 →', readonly: false,
        action: () => router.push('/dashboard/approvals'),
      })
    }
  }
  return rows
})

const watchList = computed(() => {
  const list = []
  if (canHandleWarnings) {
    for (const w of warnings.value.slice(0, 2)) {
      const wn = warnGrade(w.level)
      list.push({ key: 'ww-' + w.warningCode, dot: wn.tone === 'r' ? 'r' : wn.tone === 'y' ? 'y' : 'g', title: `预警 · ${w.title} · 待确认`, sub: `${w.warningCode} · ${w.level || '未分级'} · ${fmtMd(w.triggeredAt)} 触发`, to: '/dashboard/warnings' })
    }
  }
  const openEmergency = canEmergency ? Number(todoSummary.value.openEmergency ?? 0) : 0
  if (openEmergency > 0 && list.length < 3) list.push({ key: 'em', dot: 'r', title: `应急事件 · ${openEmergency} 起处置中`, sub: '前往应急指挥查看处置进展与续报', to: '/dashboard/emergency' })
  if (canHandleTasks && (openEmergency === 0 || list.length < 3)) {
    const t = tasks.value[0]
    if (t) list.push({ key: 'wt-' + t.taskCode, dot: 'y', title: `巡检任务 · ${t.title} · ${t.status}`, sub: `${t.taskCode} · ${regionName(t.regionCode)} · 截止 ${fmtMd(t.dueDate)}`, to: '/dashboard/workbench' })
  }
  return list.slice(0, 3)
})

const pendingHandoverCount = computed(() => warnings.value.length + tasks.value.length + confirmations.value.length + approvals.value.length)
const handoverItems = computed(() => {
  const arr = []
  for (const w of warnings.value) arr.push({ title: `待确认预警 · ${w.title}`, sub: `${w.warningCode} · ${fmtMd(w.triggeredAt)} 触发 · ${w.level || ''}`, kind: '预警' })
  for (const t of tasks.value) arr.push({ title: `在办任务 · ${t.title}`, sub: `${t.taskCode} · 截止 ${fmtMd(t.dueDate)} · ${t.status}`, kind: '任务' })
  for (const c of confirmations.value) arr.push({ title: `会签核验 · ${c.title || c.hazardCode}`, sub: `${c.eventCode} · ${c.hazardCode}`, kind: '会签' })
  for (const a of approvals.value) arr.push({ title: `审批事项 · ${a.title || a.warningCode}`, sub: `${a.warningCode || '#' + a.id}`, kind: '审批' })
  return arr
})

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
function exportHandover() {
  const lines = ['序号,类型,事项,说明'].concat(handoverItems.value.map((h, i) => [i + 1, h.kind, h.title, h.sub].map(csvCell).join(',')))
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `handover-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  emit('notify', `已导出交接清单（${handoverItems.value.length} 项）`)
}

// 本周柱图
const weekDays = computed(() => {
  const days = []
  const base = new Date(now.value)
  base.setHours(0, 0, 0, 0)
  for (let i = 6; i >= 0; i--) {
    const d = new Date(base.getTime() - i * 86400000)
    days.push({ key: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, label: '周' + WEEK_CN[d.getDay()], count: 0 })
  }
  return days
})
const weekRows = computed(() => {
  const days = weekDays.value.map((d) => ({ ...d }))
  for (const l of weekLogs.value) {
    const t = new Date(l.createdAt)
    if (isNaN(t)) continue
    const key = `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`
    const hit = days.find((d) => d.key === key)
    if (hit) hit.count++
  }
  const max = Math.max(...days.map((d) => d.count))
  return days.map((d) => ({ label: d.label, value: d.count, highlight: max > 0 && d.count === max }))
})
const weekTotal = computed(() => weekRows.value.reduce((a, r) => a + r.value, 0))
const peakLabel = computed(() => {
  const max = Math.max(...weekRows.value.map((r) => r.value))
  return max > 0 ? weekRows.value.find((r) => r.value === max).label : '—'
})

const todayTrail = computed(() => {
  const d = new Date(now.value)
  const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  return todayLogs.value.filter((l) => {
    const t = new Date(l.createdAt)
    return !isNaN(t) && `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}` === key
  })
})
const MODULE_LABEL = { auth: '认证登录', warning: '预警', warnings: '预警', hazard: '隐患点', hazards: '隐患点', task: '任务', tasks: '任务', device: '设备', devices: '设备', emergency: '应急', user: '用户与权限', users: '用户与权限', role: '角色权限', roles: '角色权限', settings: '系统设置', system: '系统管理', confirmation: '会签核验', event: '事件', events: '事件', ai: 'AI 研判', sync: '数据同步', datasource: '数据源', resource: '应急资源', audit: '审计', message: '消息', inspection: '巡检' }
function logText(l) {
  return `${MODULE_LABEL[l.moduleName] || l.moduleName || '系统'} · ${l.actionName}`
}
function logTone(l) {
  if (String(l.resultStatus || '').toUpperCase() !== 'SUCCESS') return 'r'
  if (['auth', 'users', 'roles', 'settings'].includes(String(l.moduleName || '').toLowerCase())) return 'y'
  return 'g'
}

// 快速上报
const levelOptions = computed(() => {
  const set = new Set(hazards.value.map((h) => h.level).filter(Boolean))
  const arr = [...set]
  return arr.length ? arr : ['低风险', '中风险', '高风险']
})
function openReport() {
  if (!canCreateHazard) return
  rfError.value = ''
  Object.assign(rf, { name: '', type: 'landslide', level: levelOptions.value[0] || '中风险', regionCode: meInfo.value.regionCode || '500103', lon: null, lat: null, threatObject: '' })
  // 预填本人区域已有隐患点坐标，方便快速定位
  const sample = hazards.value.find((h) => h.regionCode === rf.regionCode && h.lon && h.lat) || hazards.value[0]
  if (sample) { rf.lon = Number(sample.lon); rf.lat = Number(sample.lat) }
  reportOpen.value = true
}
async function submitReport() {
  if (!rf.name) return (rfError.value = '请输入隐患点名称')
  if (!rf.lon || !rf.lat) return (rfError.value = '请输入有效的经纬度')
  rfBusy.value = true
  rfError.value = ''
  try {
    await dashboardApi.createHazard({
      name: rf.name, type: rf.type, level: rf.level, regionCode: rf.regionCode,
      lon: Number(rf.lon), lat: Number(rf.lat), threatObject: rf.threatObject || '待现场核实', status: '在管', source: '人工上报', owner: meInfo.value.realName,
    })
    emit('notify', `已上报隐患点：${rf.name}`)
    reportOpen.value = false
    await reload()
  } catch (e) {
    rfError.value = e?.message || '上报失败'
  } finally {
    rfBusy.value = false
  }
}

function redrawChart() {
  drawBarChart('chart-week', weekRows.value, { emptyText: '近 7 日暂无操作记录' })
}

function listOf(res) {
  if (!res) return []
  if (Array.isArray(res)) return res
  return res.items ?? res.records ?? res.list ?? []
}

async function reload() {
  error.value = ''
  const username = me.username || ''
  try {
    const [summary, w, t, c, a, hz, us, rl, logs, wk] = await Promise.all([
      canTodo ? dashboardApi.getTodoSummary().catch(() => ({})) : Promise.resolve({}),
      canTodo && canHandleWarnings ? dashboardApi.listMyPendingWarnings().catch(() => []) : Promise.resolve([]),
      canTodo && canHandleTasks ? dashboardApi.listMyOpenTasks().catch(() => []) : Promise.resolve([]),
      canTodo && canHandleConfirmations ? dashboardApi.listMyConfirmations().catch(() => []) : Promise.resolve([]),
      canTodo && canHandleApprovals ? dashboardApi.listMyApprovals().catch(() => []) : Promise.resolve([]),
      canViewHazards ? dashboardApi.getHazards().catch(() => []) : Promise.resolve([]),
      canViewUsers ? dashboardApi.getUsers({ page: 1, size: 200 }).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      canViewRoles ? dashboardApi.getRoles().catch(() => []) : Promise.resolve([]),
      canViewAudit && username ? dashboardApi.getAuditLogs({ range: '24h', size: 200, keyword: username }).catch(() => ({ items: [], total: 0 })) : Promise.resolve({ items: [], total: 0 }),
      canViewAudit && username ? dashboardApi.getAuditLogs({ range: '7', size: 200, keyword: username }).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
    ])
    todoSummary.value = summary || {}
    warnings.value = listOf(w)
    tasks.value = listOf(t).filter(isMyTask)
    confirmations.value = listOf(c)
    approvals.value = listOf(a)
    hazards.value = listOf(hz)
    users.value = listOf(us)
    roles.value = listOf(rl)
    todayLogs.value = listOf(logs)
    todayOpsTotal.value = Number(logs?.total ?? todayLogs.value.length)
    weekLogs.value = listOf(wk)
    await nextTick()
    redrawChart()
  } catch (e) {
    error.value = e?.message || '未知错误'
  }
}

watch(weekRows, () => {
  nextTick(redrawChart)
})

onMounted(() => {
  timer = setInterval(() => { now.value = Date.now() }, 30000)
  reload().then(() => {
    stopResize = bindChartResize(() => { redrawChart() })
  })
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  if (stopResize) stopResize()
})
</script>