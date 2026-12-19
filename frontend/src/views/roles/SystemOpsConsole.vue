<script setup>
/**
 * 系统管理员 · 系统运行控制台
 * 偏可观测与行政运维：只看服务探针、资源水位、同步任务与审计流水。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle, Database, Gauge, Monitor, RefreshCw, ScrollText, Server, Settings, Users,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import RoleConsoleSkeleton from '../../components/v7/RoleConsoleSkeleton.vue'
import { fmtDate, fmtUptime, rowsOf, safeLoad, textOf } from '../../utils/roleConsole'

const router = useRouter()
const loading = ref(true)
const error = ref('')
const monitor = ref(null)
const auditLogs = ref([])
const auditTotal = ref(0)
const syncStats = ref(null)

const telemetry = computed(() => {
  const m = monitor.value || {}
  return [
    { key: 'cpu', label: 'CPU 使用率', value: Number(m.cpuUsage ?? 0), text: `${Number(m.cpuUsage ?? 0).toFixed(1)}%`, max: 100, tone: Number(m.cpuUsage ?? 0) > 80 ? 'red' : 'green' },
    { key: 'mem', label: '内存占用', value: Number(m.memoryUsage ?? 0), text: `${Number(m.memoryUsage ?? 0).toFixed(1)}%`, max: 100, tone: Number(m.memoryUsage ?? 0) > 85 ? 'red' : 'green' },
    { key: 'uptime', label: 'JVM 连续运行', value: Math.min(100, (Number(m.jvmUptime ?? 0) / 86400) * 100), text: fmtUptime(m.jvmUptime), max: 100, tone: 'blue' },
    { key: 'users', label: '活跃会话', value: Math.min(100, (Number(m.activeUsers ?? 0) / 20) * 100), text: `${Number(m.activeUsers ?? 0)} 人`, max: 100, tone: 'blue' },
  ]
})

const services = computed(() => monitor.value?.services || [])
const alerts = computed(() => monitor.value?.alerts || [])
const maxLatency = computed(() => Math.max(1, ...services.value.map((s) => Number(s.latency) || 0)))

function go(to) {
  router.push(to).catch(() => {})
}

function stateTone(state) {
  return state === 'UP' ? 'green' : state === 'DISABLED' ? 'dim' : 'red'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [mon, audit, sync] = await Promise.all([
      safeLoad(dashboardApi.getSystemMonitor(), null),
      safeLoad(dashboardApi.getAuditLogs({ page: 1, size: 9 }), null),
      safeLoad(dashboardApi.getSyncStats(), null),
    ])
    if (!mon) error.value = '系统监控接口不可用，请检查后端运行状态'
    monitor.value = mon
    auditLogs.value = rowsOf(audit)
    auditTotal.value = Number(audit?.total ?? 0)
    syncStats.value = sync || null
  } catch (e) {
    error.value = e?.message || '系统控制台加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="v7page role-console rp-ops">
    <header class="rp-head">
      <div>
        <div class="rp-kicker">SYSTEM OPERATIONS · 系统管理员</div>
        <h1>系统运行控制台</h1>
        <p>管系统不管业务 · 服务探针、资源水位、数据同步与审计流水</p>
      </div>
      <div class="rp-head-actions">
        <button class="rp-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="14" /> {{ loading ? '探测中…' : '重新探测' }}
        </button>
        <button class="rp-btn pri" type="button" @click="go('/dashboard/audit-log')">
          <ScrollText :size="14" /> 审计日志
        </button>
      </div>
    </header>

    <div v-if="error" class="rp-err">
      <span>{{ error }}</span>
      <button class="rp-btn" type="button" @click="load">重试</button>
    </div>

    <RoleConsoleSkeleton v-if="loading" />

    <template v-else>
      <!-- 遥测轨：左侧大读数，右侧细分隔条 -->
      <div class="ops-rail">
        <div v-for="item in telemetry" :key="item.key" class="ops-telem">
          <div class="ops-telem-top">
            <span>{{ item.label }}</span>
            <b class="rp-mono">{{ item.text }}</b>
          </div>
          <div class="ops-track"><i :class="item.tone" :style="{ width: `${Math.min(100, Math.max(2, item.value))}%` }"></i></div>
        </div>
      </div>

      <div class="ops-grid">
        <!-- 左：服务探针矩阵 -->
        <div class="ops-probes rp-panel">
          <div class="rp-ph">
            依赖服务探针 <small>并行连通性探测</small>
            <div class="rp-ph-r">
              <span class="rp-mono">{{ services.filter((s) => s.state === 'UP').length }}/{{ services.length }} UP</span>
              <span class="rp-link" @click="go('/dashboard/system-monitor')">服务监控 →</span>
            </div>
          </div>
          <div class="rp-body">
            <div v-for="svc in services" :key="svc.name" class="ops-probe-row">
              <span class="ops-dot" :class="svc.state === 'UP' ? 'on' : svc.state === 'DISABLED' ? 'off' : 'bad'"></span>
              <div class="ops-probe-name">
                <b>{{ svc.name }}</b>
                <small class="rp-mono">{{ svc.state }}</small>
              </div>
              <div class="ops-probe-bar">
                <i :style="{ width: `${Math.min(100, Math.max(4, ((Number(svc.latency) || 0) / maxLatency) * 100))}%` }"></i>
              </div>
              <span class="ops-probe-lat rp-mono">{{ Number(svc.latency) >= 0 ? `${svc.latency} ms` : '—' }}</span>
              <span class="rp-badge" :class="stateTone(svc.state)">{{ svc.state === 'UP' ? '在线' : svc.state === 'DISABLED' ? '未启用' : '离线' }}</span>
            </div>
            <div v-if="!services.length" class="rp-empty"><b>暂无服务探针数据</b></div>
          </div>
        </div>

        <!-- 右：告警与配置快捷入口 -->
        <aside class="ops-side">
          <div class="ops-alerts rp-panel">
            <div class="rp-ph">运行告警 <small>{{ alerts.length }} 条</small></div>
            <div class="rp-body">
              <div v-for="a in alerts" :key="a.id || a.title" class="ops-alert-row">
                <AlertTriangle :size="14" :class="a.resolved ? 'ico ok' : 'ico bad'" />
                <div class="ops-alert-txt">
                  <b>{{ a.title }}</b>
                  <small>{{ a.source || 'System' }} · {{ a.time || '—' }}</small>
                </div>
                <span class="rp-badge" :class="a.resolved ? 'green' : 'amber'">{{ a.resolved ? '已恢复' : '关注' }}</span>
              </div>
              <div v-if="!alerts.length" class="rp-empty"><b>当前无告警</b><span>依赖探针返回正常</span></div>
            </div>
          </div>

          <div class="ops-link-panel rp-panel">
            <div class="rp-ph">运维入口</div>
            <div class="ops-links">
              <button type="button" class="ops-link" @click="go('/dashboard/user-management')"><Users :size="15" /><span>用户管理</span><em>账号与角色</em></button>
              <button type="button" class="ops-link" @click="go('/dashboard/data-sync')"><Database :size="15" /><span>数据同步</span><em>{{ syncStats ? `${syncStats.runningTasks || 0} 运行中 / ${syncStats.totalTasks || 0} 任务` : '查看同步任务' }}</em></button>
              <button type="button" class="ops-link" @click="go('/dashboard/settings')"><Settings :size="15" /><span>系统配置</span><em>参数与存储</em></button>
              <button type="button" class="ops-link" @click="go('/dashboard/system-monitor')"><Gauge :size="15" /><span>详细监控</span><em>CPU / 内存趋势</em></button>
            </div>
          </div>
        </aside>
      </div>

      <!-- 底部：审计流水 -->
      <div class="ops-audit rp-panel">
        <div class="rp-ph">
          最近审计流水 <small>总量 {{ auditTotal }}</small>
          <div class="rp-ph-r"><span class="rp-link" @click="go('/dashboard/audit-log')">进入审计日志 →</span></div>
        </div>
        <div class="ops-audit-head">
          <span>操作人</span><span>模块 / 动作</span><span>请求路径</span><span>耗时</span><span>结果</span><span>时间</span>
        </div>
        <div class="rp-body">
          <button v-for="row in auditLogs" :key="row.id" type="button" class="ops-audit-row" @click="go('/dashboard/audit-log')">
            <span class="rp-mono">{{ row.operator || 'system' }}</span>
            <span class="rp-ellip">{{ row.moduleName }} / {{ row.actionName }}</span>
            <span class="rp-mono rp-ellip rp-muted">{{ row.requestMethod }} {{ row.requestPath }}</span>
            <span class="rp-mono rp-muted">{{ row.costMs ?? '—' }} ms</span>
            <span><i class="rp-badge" :class="row.resultStatus === 'SUCCESS' ? 'green' : 'red'">{{ row.resultStatus === 'SUCCESS' ? '成功' : '失败' }}</i></span>
            <span class="rp-mono rp-muted">{{ fmtDate(row.createdAt) }}</span>
          </button>
          <div v-if="!auditLogs.length" class="rp-empty"><b>暂无审计记录</b></div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.rp-ops { gap: 12px; }
.ops-rail {
  flex: none;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #0E1214;
  overflow: hidden;
}
.ops-telem { padding: 11px 16px 12px; border-left: 1px solid var(--line); min-width: 0; }
.ops-telem:first-child { border-left: 0; }
.ops-telem-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.ops-telem-top span { font-size: 11.5px; color: var(--ink3); letter-spacing: .03em; }
.ops-telem-top b { font-size: 20px; font-weight: 500; color: var(--ink); white-space: nowrap; }
.ops-track { height: 3px; background: rgba(255, 255, 255, .07); margin-top: 9px; position: relative; overflow: hidden; }
.ops-track i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--green2); }
.ops-track i.blue { background: var(--blue); }
.ops-track i.red { background: var(--red); }

.ops-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(290px, .85fr); gap: 12px; }
.ops-probes .rp-body { padding: 4px 0; }
.ops-probe-row {
  display: grid;
  grid-template-columns: 12px 150px minmax(50px, 1fr) 62px auto;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid #1B2125;
}
.ops-probe-row:last-child { border-bottom: 0; }
.ops-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ink4); }
.ops-dot.on { background: var(--green2); box-shadow: 0 0 0 3px rgba(46, 196, 166, .14); }
.ops-dot.bad { background: var(--red); }
.ops-dot.off { background: #465058; }
.ops-probe-name { min-width: 0; }
.ops-probe-name b { display: block; font-size: 13px; font-weight: 500; color: var(--ink); }
.ops-probe-name small { display: block; font-size: 10px; color: var(--ink4); margin-top: 2px; letter-spacing: .05em; }
.ops-probe-bar { height: 2px; background: rgba(255, 255, 255, .07); position: relative; }
.ops-probe-bar i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--green); opacity: .75; }
.ops-probe-lat { font-size: 11px; color: var(--ink3); text-align: right; }

.ops-side { min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.ops-alerts { flex: 1; min-height: 0; }
.ops-alert-row { display: flex; align-items: flex-start; gap: 9px; padding: 10px 14px; border-bottom: 1px solid #1B2125; }
.ops-alert-row:last-child { border-bottom: 0; }
.ico { flex: none; margin-top: 1px; }
.ico.ok { color: var(--green2); }
.ico.bad { color: var(--red); }
.ops-alert-txt { min-width: 0; flex: 1; }
.ops-alert-txt b { display: block; font-size: 12.5px; font-weight: 500; color: var(--ink); line-height: 1.4; }
.ops-alert-txt small { display: block; font-size: 11px; color: var(--ink3); margin-top: 3px; }
.ops-link-panel { flex: none; }
.ops-links { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: #1B2125; }
.ops-link { background: #12171A; padding: 11px 12px; display: grid; grid-template-columns: 18px 1fr; align-items: center; column-gap: 7px; cursor: pointer; text-align: left; color: var(--ink2); }
.ops-link:hover { background: #172025; color: #fff; }
.ops-link svg { grid-row: 1 / 3; color: var(--green2); }
.ops-link span { font-size: 12.5px; color: var(--ink); }
.ops-link em { font-style: normal; font-size: 10.5px; color: var(--ink3); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.ops-audit { flex: none; height: 224px; }
.ops-audit-head,
.ops-audit-row {
  display: grid;
  grid-template-columns: 92px 150px minmax(0, 1fr) 64px 60px 92px;
  gap: 12px;
  align-items: center;
  padding: 0 16px;
  text-align: left;
}
.ops-audit-head { flex: none; height: 30px; background: #0F1315; border-bottom: 1px solid var(--line); font-size: 11px; color: var(--ink3); letter-spacing: .05em; }
.ops-audit-row { width: 100%; height: 33px; border-bottom: 1px solid #1A2023; font-size: 11.5px; color: var(--ink2); cursor: pointer; }
.ops-audit-row:hover { background: rgba(255, 255, 255, .03); }
.ops-audit-row .rp-badge { font-style: normal; }

@media (max-width: 1200px) {
  .ops-grid { grid-template-columns: 1fr; overflow-y: auto; }
  .ops-probes { min-height: 280px; }
  .ops-audit { height: 200px; }
}
@media (max-width: 760px) {
  .ops-rail { grid-template-columns: repeat(2, 1fr); }
  .ops-telem:nth-child(3) { border-left: 0; border-top: 1px solid var(--line); }
  .ops-telem:nth-child(4) { border-top: 1px solid var(--line); }
  .ops-probe-row { grid-template-columns: 10px 120px 1fr auto; }
  .ops-probe-bar { display: none; }
  .ops-audit-head { display: none; }
  .ops-audit-row { grid-template-columns: 80px minmax(0, 1fr) 54px; }
  .ops-audit-row span:nth-child(3), .ops-audit-row span:nth-child(4), .ops-audit-row span:nth-child(6) { display: none; }
}
</style>