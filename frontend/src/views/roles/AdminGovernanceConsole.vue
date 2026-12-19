<script setup>
/**
 * 超管 · 平台治理控制台
 * 偏治理与权限：账号编制、角色分布、审计流水与平台恢复入口。
 */
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Activity, Bell, Database, FileText, KeyRound, ListChecks, Monitor, RefreshCw, ScrollText,
  Settings, ShieldCheck, UserCheck, Users,
} from 'lucide-vue-next'
import { dashboardApi } from '../../services/dashboardApi'
import RoleConsoleSkeleton from '../../components/v7/RoleConsoleSkeleton.vue'
import { useAuthStore, getRoleLabel } from '../../stores/auth'
import { fmtDate, normalizedRole, rowsOf, safeLoad, textOf } from '../../utils/roleConsole'

const router = useRouter()
const auth = useAuthStore()

const loading = ref(true)
const error = ref('')
const users = ref([])
const roles = ref([])
const auditLogs = ref([])
const auditTotal = ref(0)
const monitor = ref(null)

const actions = [
  { to: '/dashboard/user-management', label: '账号与权限', desc: '用户、角色、权限矩阵与启停', icon: Users },
  { to: '/dashboard/audit-log', label: '审计留痕', desc: '全平台请求与操作追溯', icon: ScrollText },
  { to: '/dashboard/system-monitor', label: '运行监控', desc: '依赖探针、CPU / 内存与告警', icon: Monitor },
  { to: '/dashboard/settings', label: '平台配置', desc: '系统参数、通知渠道与存储', icon: Settings },
  { to: '/dashboard/data-manage', label: '数据资产', desc: '数据同步、质量与备份恢复', icon: Database },
]

function go(to) {
  router.push(to).catch(() => {})
}

function memberCount(roleCode) {
  const target = normalizedRole(roleCode)
  return users.value.filter((u) => normalizedRole(u.roleCode) === target).length
}

function roleTone(roleCode) {
  const map = {
    admin: 'red',
    'system-admin': 'blue',
    'emergency-commander': 'amber',
    attendant: 'green',
    expert: 'blue',
    'ai-engineer': 'green',
    maintenance: 'amber',
  }
  return map[normalizedRole(roleCode)] || 'dim'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [userRes, roleRes, auditRes, monitorRes] = await Promise.all([
      safeLoad(dashboardApi.getUsers({ page: 1, size: 200 }), null),
      safeLoad(dashboardApi.getRoles(), []),
      safeLoad(dashboardApi.getAuditLogs({ page: 1, size: 7 }), null),
      safeLoad(dashboardApi.getSystemMonitor(), null),
    ])
    if (!userRes && !roleRes) error.value = '账号治理数据加载失败，请检查后端服务'
    users.value = rowsOf(userRes)
    roles.value = rowsOf(roleRes)
    auditLogs.value = rowsOf(auditRes)
    auditTotal.value = Number(auditRes?.total ?? auditLogs.value.length)
    monitor.value = monitorRes || null
  } catch (e) {
    error.value = e?.message || '治理控制台加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="v7page role-console rp-admin">
    <header class="rp-head">
      <div>
        <div class="rp-kicker">PLATFORM GOVERNANCE · 超管</div>
        <h1>平台治理控制台</h1>
        <p>账号、角色、审计与极端故障恢复的单一治理工作面 · 拥有全部模块权限</p>
      </div>
      <div class="rp-head-actions">
        <button class="rp-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="14" /> {{ loading ? '刷新中…' : '刷新治理数据' }}
        </button>
        <button class="rp-btn pri" type="button" @click="go('/dashboard/user-management')">
          <Users :size="14" /> 账号与角色
        </button>
      </div>
    </header>

    <div v-if="error" class="rp-err">
      <span>{{ error }}</span>
      <button class="rp-btn" type="button" @click="load">重试</button>
    </div>

    <!-- 治理指标横条：贴边分隔，不用卡片堆叠 -->
    <div class="adm-strip">
      <div class="adm-stat">
        <span>平台账号</span>
        <b class="rp-mono">{{ loading ? '—' : users.length }}</b>
        <em>启用 {{ users.filter((u) => String(u.status || '').includes('启用')).length }} 个</em>
      </div>
      <div class="adm-stat">
        <span>角色编制</span>
        <b class="rp-mono">{{ loading ? '—' : roles.length }}</b>
        <em>7 类角色分权</em>
      </div>
      <div class="adm-stat">
        <span>治理审计记录</span>
        <b class="rp-mono">{{ loading ? '—' : auditTotal }}</b>
        <em>全量留痕可追溯</em>
      </div>
      <div class="adm-stat">
        <span>平台依赖健康</span>
        <b class="rp-mono">{{ monitor ? `${monitor.services?.filter((s) => s.state === 'UP').length || 0}/${monitor.services?.length || 0}` : '—' }}</b>
        <em>服务在线 / 总数</em>
      </div>
    </div>

    <RoleConsoleSkeleton v-if="loading" />

    <div v-else class="adm-grid">
      <!-- 左侧：角色编制 + 审计流水 -->
      <div class="adm-main rp-panel">
        <div class="rp-ph">
          角色编制与权限边界 <small>按账号实际角色统计</small>
          <div class="rp-ph-r"><span class="rp-link" @click="go('/dashboard/user-management')">管理账号 →</span></div>
        </div>
        <div class="rp-body">
          <div class="adm-roles">
            <button
              v-for="r in roles"
              :key="r.code || r.id"
              type="button"
              class="adm-role-row"
              @click="go('/dashboard/user-management')"
            >
              <span class="adm-role-name">
                <b>{{ r.name || r.roleName || r.code }}</b>
                <small class="rp-mono">{{ r.code || '—' }}</small>
              </span>
              <span class="adm-role-desc rp-ellip">{{ r.description || '平台角色' }}</span>
              <span class="rp-badge" :class="roleTone(r.code)">{{ memberCount(r.code) }} 人</span>
            </button>
            <div v-if="!roles.length" class="rp-empty"><b>暂无角色数据</b><span>请到账号与权限中检查角色配置</span></div>
          </div>

          <div class="adm-subhead">
            <span>最近治理操作</span>
            <span class="rp-link" @click="go('/dashboard/audit-log')">查看全部审计 →</span>
          </div>
          <div class="adm-audit">
            <button
              v-for="row in auditLogs"
              :key="row.id"
              type="button"
              class="adm-audit-row"
              @click="go('/dashboard/audit-log')"
            >
              <span class="adm-audit-actor rp-mono">{{ row.operator || 'system' }}</span>
              <span class="adm-audit-act rp-ellip">{{ row.moduleName }} / {{ row.actionName }}</span>
              <span class="adm-audit-path rp-mono rp-ellip">{{ row.requestMethod }} {{ row.requestPath }}</span>
              <span class="rp-badge" :class="row.resultStatus === 'SUCCESS' ? 'green' : 'red'">{{ row.resultStatus === 'SUCCESS' ? '成功' : '失败' }}</span>
              <span class="adm-audit-time rp-mono">{{ fmtDate(row.createdAt) }}</span>
            </button>
            <div v-if="!auditLogs.length" class="rp-empty"><b>暂无审计记录</b></div>
          </div>
        </div>
      </div>

      <!-- 右侧：治理动作清单 -->
      <aside class="adm-side rp-panel">
        <div class="rp-ph">治理动作</div>
        <div class="rp-body">
          <button
            v-for="(a, i) in actions"
            :key="a.to"
            type="button"
            class="adm-action"
            @click="go(a.to)"
          >
            <span class="adm-action-idx rp-mono">0{{ i + 1 }}</span>
            <span class="adm-action-icon"><component :is="a.icon" :size="15" :stroke-width="1.7" /></span>
            <span class="adm-action-txt">
              <b>{{ a.label }}</b>
              <small>{{ a.desc }}</small>
            </span>
            <span class="adm-action-arrow">→</span>
          </button>

          <div class="adm-session">
            <div class="adm-session-title">当前治理身份</div>
            <div class="adm-session-row"><span>账号</span><b>{{ auth.user?.realName || auth.user?.username || '—' }}</b></div>
            <div class="adm-session-row"><span>角色</span><b>{{ getRoleLabel(auth.role) || '超管' }}</b></div>
            <div class="adm-session-row"><span>权限级别</span><span class="rp-badge red">平台最高权限</span></div>
            <div class="adm-session-row"><span>依赖服务</span><b class="rp-mono">{{ monitor ? `${monitor.services?.filter((s) => s.state === 'UP').length || 0}/${monitor.services?.length || 0} 在线` : '—' }}</b></div>
          </div>

          <div class="adm-quick">
            <button type="button" class="rp-btn sm" @click="go('/dashboard/confirmation-workbench')"><ShieldCheck :size="13" /> 隐患核验</button>
            <button type="button" class="rp-btn sm" @click="go('/dashboard/rule-engine')"><ListChecks :size="13" /> 规则引擎</button>
            <button type="button" class="rp-btn sm" @click="go('/dashboard/notice-templates')"><FileText :size="13" /> 通知模板</button>
            <button type="button" class="rp-btn sm" @click="go('/dashboard/account-security')"><KeyRound :size="13" /> 账号安全</button>
          </div>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.rp-admin { --adm-line: #1B2125; }
.adm-strip {
  flex: none;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #0F1315;
  overflow: hidden;
}
.adm-stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 11px 16px;
  border-left: 1px solid var(--line);
  min-width: 0;
}
.adm-stat:first-child { border-left: 0; }
.adm-stat span { font-size: 11.5px; color: var(--ink3); letter-spacing: .03em; }
.adm-stat b { font-size: 26px; line-height: 1.15; font-weight: 500; color: var(--ink); letter-spacing: -.01em; }
.adm-stat em { font-style: normal; font-size: 11px; color: var(--ink4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.adm-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(270px, .85fr); gap: 14px; }
.adm-main .rp-body { display: flex; flex-direction: column; }
.adm-roles { flex: none; padding: 4px 0 2px; }
.adm-role-row {
  width: 100%;
  display: grid;
  grid-template-columns: 154px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--adm-line);
  cursor: pointer;
  transition: background .14s ease;
}
.adm-role-row:hover { background: rgba(255, 255, 255, .035); }
.adm-role-name { min-width: 0; }
.adm-role-name b { display: block; font-size: 13px; font-weight: 600; color: var(--ink); }
.adm-role-name small { display: block; margin-top: 2px; font-size: 10.5px; color: var(--ink4); letter-spacing: .03em; }
.adm-role-desc { font-size: 12px; color: var(--ink3); }
.adm-subhead {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px 8px;
  margin-top: 4px;
  border-top: 1px solid var(--line);
  font-size: 11px;
  letter-spacing: .12em;
  color: var(--ink3);
}
.adm-audit { flex: 1; min-height: 0; overflow-y: auto; }
.adm-audit-row {
  width: 100%;
  display: grid;
  grid-template-columns: 88px 132px minmax(0, 1fr) auto 82px;
  align-items: center;
  gap: 10px;
  padding: 9px 16px;
  border-bottom: 1px solid var(--adm-line);
  cursor: pointer;
  transition: background .14s ease;
}
.adm-audit-row:hover { background: rgba(255, 255, 255, .035); }
.adm-audit-actor { font-size: 11.5px; color: var(--ink2); overflow: hidden; text-overflow: ellipsis; }
.adm-audit-act { font-size: 12px; color: var(--ink); }
.adm-audit-path { font-size: 11px; color: var(--ink4); }
.adm-audit-time { font-size: 11px; color: var(--ink3); text-align: right; }

.adm-side .rp-body { display: flex; flex-direction: column; }
.adm-action {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--adm-line);
  cursor: pointer;
  transition: background .14s ease;
  text-align: left;
}
.adm-action:hover { background: rgba(46, 196, 166, .055); }
.adm-action-idx { font-size: 10.5px; color: var(--ink4); width: 20px; flex: none; }
.adm-action-icon {
  width: 30px; height: 30px; border-radius: 6px;
  display: grid; place-items: center; flex: none;
  color: var(--green2);
  background: rgba(46, 196, 166, .09);
  border: 1px solid rgba(46, 196, 166, .16);
}
.adm-action-txt { min-width: 0; flex: 1; }
.adm-action-txt b { display: block; font-size: 13px; font-weight: 500; color: var(--ink); }
.adm-action-txt small { display: block; margin-top: 2px; font-size: 11.5px; color: var(--ink3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.adm-action-arrow { color: var(--ink4); font-size: 13px; flex: none; }
.adm-session { padding: 14px 16px 10px; border-bottom: 1px solid var(--adm-line); }
.adm-session-title { font-size: 11px; letter-spacing: .12em; color: var(--ink3); margin-bottom: 9px; }
.adm-session-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 0; font-size: 12px; }
.adm-session-row > span:first-child { color: var(--ink3); }
.adm-session-row b { font-weight: 500; color: var(--ink); }
.adm-quick { padding: 12px 16px 16px; display: flex; flex-wrap: wrap; gap: 7px; }

@media (max-width: 1200px) {
  .adm-grid { grid-template-columns: 1fr; overflow-y: auto; }
  .adm-main { min-height: 430px; }
  .adm-side { min-height: 300px; }
}
@media (max-width: 760px) {
  .adm-strip { grid-template-columns: repeat(2, 1fr); }
  .adm-stat:nth-child(3) { border-left: 0; border-top: 1px solid var(--line); }
  .adm-stat:nth-child(4) { border-top: 1px solid var(--line); }
  .adm-role-row { grid-template-columns: 1fr auto; }
  .adm-role-desc { display: none; }
  .adm-audit-row { grid-template-columns: 72px minmax(0, 1fr) auto; }
  .adm-audit-path, .adm-audit-time { display: none; }
}
</style>