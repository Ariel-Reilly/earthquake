<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { Download, Search } from 'lucide-vue-next'
import { dashboardApi, USE_BACKEND } from '../../services/dashboardApi'
import { hasPermission, getAuthUser } from '../../stores/auth'

const emit = defineEmits(['notify'])
defineProps({ searchTerm: { type: String, default: '' }, userRole: { type: String, default: 'admin' } })

const operator = getAuthUser() ?? { name: '李晨曦', role: 'admin' }
const loading = ref(false)
const logs = ref({ items: [], total: 0 })
const filter = ref({ keyword: '', action: '', dateRange: '7' })
// 分页状态：后端 /api/audit/logs 只认 page/size，缺省 size=20，必须显式传，否则只看得到第一页 20 条
const page = ref(1)
const PAGE_SIZE = 20
const totalPages = computed(() => Math.max(1, Math.ceil((logs.value.total ?? 0) / PAGE_SIZE)))

const actionGroups = [
  { value: '', label: '全部操作', count: 0 },
  { value: 'WARNING', label: '预警相关', count: 0 },
  { value: 'HAZARD', label: '灾害点', count: 0 },
  { value: 'TASK', label: '巡检任务', count: 0 },
  { value: 'DEVICE', label: '设备', count: 0 },
  { value: 'CONFIRMATION', label: 'AI 确认', count: 0 },
  { value: 'USER', label: '用户', count: 0 },
  { value: 'LOGIN', label: '登录登出', count: 0 },
]

const actionColor = {
  WARNING_CREATE: '#c7553b', WARNING_CONFIRM: '#c7553b', WARNING_DISPATCH: '#c7553b', WARNING_CLOSE: '#9b761e',
  HAZARD_CREATE: '#2c7a3f', HAZARD_EDIT: '#2c7a3f', HAZARD_DELETE: '#c7553b',
  TASK_CREATE: '#6f9e7f', TASK_STATUS: '#6f9e7f',
  DEVICE_EDIT: '#5d95c1', DEVICE_DELETE: '#c7553b',
  CONFIRMATION_CONFIRM: '#9b761e', CONFIRMATION_REJECT: '#76847a', CONFIRMATION_TRANSFER: '#a07ec1',
  USER_CREATE: '#a07ec1', USER_DELETE: '#c7553b', USER_EDIT: '#a07ec1',
  LOGIN: '#2c7a3f', LOGOUT: '#9aab9f',
}

const filteredItems = computed(() => {
  let list = logs.value.items ?? []
  // 后端模式：动作分组 / 时间范围 / 关键字均已在服务端按真实字段过滤，前端不再二次过滤，
  // 否则会把服务端命中但 detail/target 不含关键字的记录误删，出现"总数有、列表空"。
  if (USE_BACKEND) return list
  // 演示模式（无后端）：mock 数据没有服务端过滤，这里按同一口径做真实筛选
  if (filter.value.action) {
    list = list.filter((l) => (l.action ?? '').startsWith(filter.value.action))
  }
  const rangeHours = { '24h': 24, 7: 24 * 7, 30: 24 * 30 }[filter.value.dateRange]
  if (rangeHours) {
    const since = Date.now() - rangeHours * 3600 * 1000
    list = list.filter((l) => {
      const ts = Date.parse(l.time ?? '')
      return Number.isFinite(ts) && ts >= since
    })
  }
  if (filter.value.keyword.trim()) {
    const k = filter.value.keyword.trim().toLowerCase()
    list = list.filter(
      (l) =>
        (l.operator ?? '').toLowerCase().includes(k) ||
        (l.detail ?? '').toLowerCase().includes(k) ||
        (l.target ?? '').toLowerCase().includes(k)
    )
  }
  return list
})

async function loadLogs() {
  loading.value = true
  try {
    const data = await dashboardApi.getAuditLogs({
      page: page.value,
      size: PAGE_SIZE,
      range: filter.value.dateRange || undefined,
      action: filter.value.action || undefined,
      keyword: filter.value.keyword || undefined,
    })
    logs.value = data ?? { items: [], total: 0 }
    // 筛选后总页数变小时，当前页可能越界：退回最后一页重新查询
    if (page.value > totalPages.value) {
      page.value = totalPages.value
      await loadLogs()
    }
  } catch (e) {
    emit('notify', e.message ?? '加载日志失败')
  } finally {
    loading.value = false
  }
}

function changePage(delta) {
  const next = page.value + delta
  if (next < 1 || next > totalPages.value) return
  page.value = next
  loadLogs()
}

function exportCsv() {
  if (!hasPermission(operator.role, 'audit:export')) return emit('notify', '无导出权限')
  const rows = [
    ['时间', '操作员', '动作', '对象', '详情', 'IP'].join(','),
    ...filteredItems.value.map((l) =>
      [l.time, l.operator, l.action, l.target, '"' + (l.detail ?? '').replace(/"/g, '""') + '"', l.ip].join(',')
    ),
  ].join('\n')
  const blob = new Blob(['\uFEFF' + rows], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `audit-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`
  a.click()
  URL.revokeObjectURL(url)
  emit('notify', '审计日志已导出')
}

function actionBadge(action) {
  return actionColor[action] ?? '#76847a'
}

function timeText(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('zh-CN', { hour12: false })
}

watch(
  filter,
  () => {
    // 筛选条件变化后回到第一页，避免停留在越界页码
    page.value = 1
    loadLogs()
  },
  { deep: true }
)

onMounted(() => loadLogs())
</script>

<template>
  <div class="audit-shell">
    <header class="page-header">
      <div class="actions">
        <select v-model="filter.dateRange" aria-label="按时间范围筛选审计日志">
          <option value="24h">最近 24 小时</option>
          <option value="7">最近 7 天</option>
          <option value="30">最近 30 天</option>
          <option value="">全部</option>
        </select>
        <button class="op-btn" @click="exportCsv">
          <Download :size="14" />导出 CSV
        </button>
      </div>
    </header>

    <section class="action-bar">
      <div class="action-pills">
        <button
          v-for="a in actionGroups"
          :key="a.value || 'all'"
          class="pill"
          :class="{ active: filter.action === a.value }"
          @click="filter.action = a.value"
        >{{ a.label }}</button>
      </div>
      <div class="search-input">
        <Search :size="14" />
        <input v-model="filter.keyword" placeholder="搜索操作员 / 对象 / 详情" />
      </div>
    </section>

    <section class="log-panel">
      <table class="log-table">
        <thead>
          <tr>
            <th style="width: 170px">时间</th>
            <th style="width: 100px">操作员</th>
            <th style="width: 130px">动作</th>
            <th style="width: 130px">对象</th>
            <th>详情</th>
            <th style="width: 130px">IP</th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loading">
            <tr v-for="i in 8" :key="'skeleton-' + i">
              <td v-for="j in 6" :key="j">
                <div class="skeleton-bar"></div>
              </td>
            </tr>
          </template>
          <tr v-else-if="!filteredItems.length">
            <td colspan="6" class="empty-state">暂无操作日志</td>
          </tr>
          <tr v-for="log in filteredItems" :key="log.id">
            <td><code>{{ timeText(log.time) }}</code></td>
            <td>
              <span class="avatar">
                {{ (log.operator ?? '?').charAt(0).toUpperCase() }}
              </span>
              <span>{{ log.operator }}</span>
            </td>
            <td>
              <em class="action-chip" :style="{ background: actionBadge(log.action) + '22', color: actionBadge(log.action) }">
                {{ log.action }}
              </em>
            </td>
            <td><code class="target">{{ log.target }}</code></td>
            <td>{{ log.detail }}</td>
            <td><code>{{ log.ip }}</code></td>
          </tr>
        </tbody>
      </table>

      <footer class="panel-foot">
        <span>当前页 {{ filteredItems.length }} 条 · 总计 {{ logs.total ?? filteredItems.length }} 条</span>
        <span class="foot-pager">
          第 {{ page }} / {{ totalPages }} 页
          <button class="op-btn pager-btn" :disabled="page <= 1" @click="changePage(-1)">上一页</button>
          <button class="op-btn pager-btn" :disabled="page >= totalPages" @click="changePage(1)">下一页</button>
        </span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.skeleton-bar {
  height: 16px;
  background: linear-gradient(90deg, rgb(248 250 252 / 5%) 25%, rgb(248 250 252 / 10%) 50%, rgb(248 250 252 / 5%) 75%);
  background-size: 200% 100%;
  animation: skeleton-loading 1.5s ease-in-out infinite;
  border-radius: 4px;
  max-width: 80%;
}

@keyframes skeleton-loading {
  0% {
    background-position: 200% 0;
  }

  100% {
    background-position: -200% 0;
  }
}

.audit-shell {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-header {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
  padding: 14px 18px;
  display: flex;
  justify-content: flex-end;
  align-items: flex-start;
  gap: 12px;
}

.actions {
  display: flex;
  gap: 8px;
}

.actions select {
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  padding: 7px 9px;
  font-size: 12px;
  outline: none;
  background: var(--c-surface);
}

.op-btn {
  border: 1px solid var(--c-brand-tint);
  background: var(--c-surface);
  padding: 7px 12px;
  border-radius: var(--r-sm);
  font-size: 12px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--c-ink-1);
}

.op-btn:hover {
  background: var(--c-brand-mist);
}

.action-bar {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
  padding: 10px 14px;
  display: flex;
  gap: 12px;
  align-items: center;
}

.action-pills {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  flex: 1;
}

.pill {
  border: 1px solid transparent;
  background: transparent;
  padding: 5px 10px;
  border-radius: var(--r-sm);
  font-size: 12px;
  cursor: pointer;
  color: var(--c-ink-1);
}

.pill:hover {
  background: var(--c-surface-2);
}

.pill.active {
  background: var(--c-scrim);
  color: var(--c-on-brand);
}

.search-input {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 9px;
  border: 1px solid var(--c-brand-tint);
  border-radius: var(--r-sm);
  background: var(--c-surface-2);
  flex-shrink: 0;
  width: 240px;
}

.search-input input {
  border: 0;
  background: transparent;
  outline: none;
  padding: 6px 0;
  font-size: 12px;
  width: 100%;
}

.log-panel {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
  overflow: hidden;
}

.log-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.log-table th,
.log-table td {
  text-align: left;
  padding: 9px 14px;
  border-bottom: 1px solid var(--c-brand-mist);
}

.log-table th {
  color: var(--c-text-2);
  font-weight: 600;
  background: var(--c-surface-2);
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.log-table tr:hover td {
  background: var(--c-surface-2);
}

.loading-state,
.empty-state {
  text-align: center;
  color: var(--c-text-4);
  padding: 30px 0;
}

.avatar {
  width: 22px;
  height: 22px;
  border-radius: var(--r-sm);
  background: var(--c-brand);
  color: var(--c-on-brand);
  display: inline-grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  margin-right: 6px;
  vertical-align: -4px;
}

.action-chip {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: var(--r-xs);
  font-weight: 700;
  letter-spacing: 0.03em;
  font-family: "JetBrains Mono", monospace;
}

code.target {
  background: var(--c-surface-2);
  padding: 1px 6px;
  border-radius: var(--r-xs);
}

.panel-foot {
  display: flex;
  justify-content: space-between;
  padding: 10px 14px;
  border-top: 1px solid var(--c-brand-mist);
  font-size: 11px;
  color: var(--c-text-4);
}

.foot-pager {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pager-btn {
  padding: 3px 9px;
  font-size: 11px;
}

.pager-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.spin {
  animation: spin 1.2s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
