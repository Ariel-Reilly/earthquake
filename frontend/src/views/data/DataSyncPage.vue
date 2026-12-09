/**
 * 数据同步监控页面 (/dashboard/data-sync)。
 *
 * 功能：
 *   - 展示所有数据同步任务的运行状态（正常/延迟/失败）
 *   - 每条同步链路的完整性指标（记录数、延迟时间、异常值）
 *   - 异常告警列表（超阈值自动红色高亮）
 *   - 手动触发同步、暂停、重试操作
 *
 * 数据来源：dashboardApi.getSyncTasks / getSyncStats / getSyncAnomalies（真实后端 /api/sync/*）。
 */
<script setup>
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  Database,
  FileWarning,
  History,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from "lucide-vue-next"
import { dashboardApi } from "../../services/dashboardApi.js";
import { normalizeList } from "../../api/client.js";
import { computed, onMounted, ref } from "vue";
import DataSyncSkeleton from "../../components/common/DataSyncSkeleton.vue";
import { waitForSkeleton } from "../../utils/uiTiming.js";

const props = defineProps({
  searchTerm: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
});
const emit = defineEmits(["notify"]);

// ─── 状态 ───────────────────────────────────────
const loading = ref(true);
const tasks = ref([]);
const syncStats = ref(null);
const anomalies = ref([]);
const loadError = ref("");
const filter = ref({ keyword: "", status: "" });
const selectedTask = ref(null);
const detailDrawer = ref(false);
const refreshing = ref(null);
const toggling = ref(null);

// 后端 /api/sync/* 返回的状态码与页面展示状态的映射。
const STATUS_MAP = {
  RUNNING: "running",
  COMPLETED: "completed",
  PAUSED: "paused",
  ERROR: "failed",
};

function toList(data) {
  return normalizeList(data);
}

function normalizeTask(raw) {
  const code = String(raw?.status ?? "").toUpperCase();
  return {
    id: raw?.taskId ?? raw?.id,
    name: raw?.taskName ?? raw?.taskId ?? raw?.id,
    source: raw?.source ?? "—",
    target: raw?.target ?? "—",
    status: STATUS_MAP[code] ?? (code ? code.toLowerCase() : "idle"),
    recordCount: Number(raw?.recordsSynced ?? raw?.recordCount ?? 0),
    delaySeconds: raw?.delaySeconds ?? null,
    lastSyncAt: raw?.lastSyncAt ?? null,
    interval: raw?.interval ?? "实时",
    errorCount: Number(raw?.errorCount ?? 0),
  };
}

// ─── 生命周期 ───────────────────────────────────
onMounted(loadTasks);

async function loadTasks() {
  const skeletonStart = performance.now();
  loading.value = true;
  loadError.value = "";
  try {
    const [taskData, statsData, anomalyData] = await Promise.all([
      dashboardApi.getSyncTasks(),
      dashboardApi.getSyncStats(),
      dashboardApi.getSyncAnomalies(),
    ]);
    tasks.value = toList(taskData).map(normalizeTask);
    syncStats.value = statsData ?? null;
    anomalies.value = toList(anomalyData);
  } catch (e) {
    tasks.value = [];
    syncStats.value = null;
    anomalies.value = [];
    loadError.value = e?.message ?? "加载同步状态失败";
    emit("notify", loadError.value);
  } finally {
    await waitForSkeleton(skeletonStart);
    loading.value = false;
  }
}

// ─── 过滤 ───────────────────────────────────────
const filteredTasks = computed(() => {
  let list = tasks.value ?? [];
  if (filter.value.status) {
    list = list.filter((t) => t.status === filter.value.status);
  }
  if (filter.value.keyword.trim()) {
    const k = filter.value.keyword.toLowerCase();
    list = list.filter(
      (t) =>
        (t.name ?? "").toLowerCase().includes(k) ||
        (t.source ?? "").toLowerCase().includes(k) ||
        (t.target ?? "").toLowerCase().includes(k),
    );
  }
  return list;
});

// ─── 统计卡片（数字来自 /api/sync/stats，缺失字段时从真实任务列表派生） ───
const stats = computed(() => {
  const s = syncStats.value;
  const all = tasks.value;
  return {
    total: Number(s?.totalTasks ?? all.length),
    running: Number(s?.runningTasks ?? all.filter((t) => t.status === "running").length),
    paused: Number(s?.pausedTasks ?? all.filter((t) => t.status === "paused").length),
    failed: Number(s?.errorTasks ?? all.filter((t) => t.status === "failed").length),
    totalRecords: Number(s?.totalRecords ?? all.reduce((sum, t) => sum + (Number(t.recordCount) || 0), 0)),
    anomalies: Number(s?.anomalies ?? anomalies.value.length),
  };
});

// 抽屉告警来自真实 /api/sync/anomalies，按 taskCode / 数据源编码关联。
const selectedAlerts = computed(() => {
  const t = selectedTask.value;
  if (!t) return [];
  return anomalies.value
    .filter((a) => a?.target === t.id || a?.target === t.source)
    .map((a) => ({
      id: a.id,
      level: String(a.severity ?? "").toUpperCase() === "ERROR" ? "critical" : "warning",
      message: a.description ?? a.type ?? "异常",
      createdAt: a.detectedAt,
    }));
});

// ─── 状态辅助 ───────────────────────────────────
function statusMeta(status) {
  return {
    running:   { label: "运行中", color: "cyan",   icon: Loader2 },
    completed: { label: "已完成", color: "cyan",   icon: CheckCircle2 },
    paused:    { label: "已暂停", color: "gray",   icon: Pause },
    idle:      { label: "空闲",   color: "gray",   icon: Pause },
    delayed:   { label: "延迟",   color: "orange", icon: AlertCircle },
    failed:    { label: "失败",   color: "red",    icon: XCircle },
  }[status ?? "idle"] ?? { label: String(status ?? "未知"), color: "gray", icon: AlertCircle };
}

function severityMeta(level) {
  return {
    critical: { label: "严重", color: "red" },
    warning:  { label: "警告", color: "orange" },
    info:     { label: "提示", color: "blue" },
  }[level ?? "info"] ?? { label: "未知", color: "gray" };
}

function fmtDelay(seconds) {
  if (!seconds && seconds !== 0) return "—";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function fmtRecords(n) {
  if (!n && n !== 0) return "—";
  if (n < 1000) return String(n);
  if (n < 1_0000) return `${(n / 1000).toFixed(1)}K`;
  return `${(n / 10000).toFixed(1)}W`;
}

function fmtTime(isoStr) {
  if (!isoStr) return "—";
  try {
    return new Date(isoStr).toLocaleTimeString("zh-CN", { hour12: false });
  } catch { return "—"; }
}

// ─── 操作 ───────────────────────────────────────
function openDetail(task) {
  selectedTask.value = task;
  detailDrawer.value = true;
}
function closeDetail() { detailDrawer.value = false; selectedTask.value = null; }

async function refreshTask(taskId) {
  refreshing.value = taskId;
  try {
    await dashboardApi.triggerSyncTask(taskId);
    emit("notify", "同步任务已触发");
    await loadTasks();
  } catch (e) {
    emit("notify", `触发同步失败：${e?.message ?? e}`);
  } finally {
    refreshing.value = null;
  }
}

async function toggleTask(taskId, currentStatus) {
  toggling.value = taskId;
  try {
    if (currentStatus === "running") {
      await dashboardApi.pauseSyncTask(taskId);
      emit("notify", "同步已暂停");
    } else {
      // 后端无独立 resume 端点；triggerSyncTask 会把任务重新置为 RUNNING。
      await dashboardApi.triggerSyncTask(taskId);
      emit("notify", "同步任务已重新触发");
    }
    await loadTasks();
  } catch (e) {
    emit("notify", `操作失败：${e?.message ?? e}`);
  } finally {
    toggling.value = null;
  }
}
</script>

<template>
  <div class="ds-page">
    <DataSyncSkeleton v-if="loading" />
    <template v-else>
    <!-- ── 统计卡片 ── -->
    <div class="ds-stats">
      <div class="ds-stat-card">
        <Database :size="22" class="stat-icon" />
        <div class="stat-body">
          <div class="stat-num">{{ stats.total }}</div>
          <div class="stat-label">同步链路</div>
        </div>
      </div>
      <div class="ds-stat-card ds-ok">
        <Loader2 :size="22" class="stat-icon" />
        <div class="stat-body">
          <div class="stat-num">{{ stats.running }}</div>
          <div class="stat-label">运行中</div>
        </div>
      </div>
      <div class="ds-stat-card ds-paused">
        <Pause :size="22" class="stat-icon" />
        <div class="stat-body">
          <div class="stat-num">{{ stats.paused }}</div>
          <div class="stat-label">已暂停</div>
        </div>
      </div>
      <div class="ds-stat-card ds-failed">
        <XCircle :size="22" class="stat-icon" />
        <div class="stat-body">
          <div class="stat-num">{{ stats.failed }}</div>
          <div class="stat-label">失败</div>
        </div>
      </div>
      <div class="ds-stat-card ds-records">
        <ArrowDownToLine :size="22" class="stat-icon" />
        <div class="stat-body">
          <div class="stat-num">{{ fmtRecords(stats.totalRecords) }}</div>
          <div class="stat-label">总记录数</div>
        </div>
      </div>
      <div class="ds-stat-card ds-anomaly">
        <ShieldAlert :size="22" class="stat-icon" />
        <div class="stat-body">
          <div class="stat-num">{{ stats.anomalies }}</div>
          <div class="stat-label">异常数</div>
        </div>
      </div>
    </div>

    <!-- ── 工具栏 ── -->
    <div class="ds-toolbar">
      <div class="ds-search">
        <Search :size="16" />
        <input
          v-model="filter.keyword"
          placeholder="搜索同步任务名称、数据源或目标..."
          class="ds-input"
        />
      </div>
      <select v-model="filter.status" class="ds-select" aria-label="按同步状态筛选">
        <option value="">全部状态</option>
        <option value="running">运行中</option>
        <option value="completed">已完成</option>
        <option value="paused">已暂停</option>
        <option value="failed">失败</option>
      </select>
      <button class="ds-btn ds-btn-refresh" @click="loadTasks">
        <RefreshCw :size="15" :class="loading ? 'spin' : ''" />
        刷新
      </button>
    </div>

    <!-- ── 错误态 ── -->
    <div v-if="loadError" class="ds-empty">
      <XCircle :size="48" />
      <p>同步状态加载失败</p>
      <small>{{ loadError }}</small>
      <button class="ds-btn ds-btn-refresh" @click="loadTasks">重试</button>
    </div>

    <!-- ── 空状态 ── -->
    <div v-else-if="!filteredTasks.length" class="ds-empty">
      <Database :size="48" />
      <p>暂无同步任务</p>
      <small>请在数据源接入页面配置同步链路</small>
    </div>

    <!-- ── 任务列表 ── -->
    <div v-else class="ds-table-wrap">
      <table class="ds-table">
        <thead>
          <tr>
            <th>任务名称</th>
            <th>数据源</th>
            <th>目标</th>
            <th>状态</th>
            <th>记录数</th>
            <th>延迟</th>
            <th>最后同步</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="task in filteredTasks"
            :key="task.id"
            :class="{ 'row-delayed': task.status === 'delayed', 'row-failed': task.status === 'failed' }"
            @click="openDetail(task)"
          >
            <td class="td-name">
              <span class="task-name">{{ task.name || `同步任务-${task.id}` }}</span>
            </td>
            <td class="td-source">{{ task.source || "—" }}</td>
            <td class="td-target">{{ task.target || "—" }}</td>
            <td>
              <span class="ds-badge" :class="`badge-${statusMeta(task.status).color}`">
                <component :is="statusMeta(task.status).icon" :size="12" />
                {{ statusMeta(task.status).label }}
              </span>
            </td>
            <td class="td-num">{{ fmtRecords(task.recordCount) }}</td>
            <td class="td-num" :class="{ 'delay-warn': task.delaySeconds > 300 }">
              {{ fmtDelay(task.delaySeconds) }}
            </td>
            <td class="td-time">{{ fmtTime(task.lastSyncAt) }}</td>
            <td class="td-actions" @click.stop>
              <button
                class="ds-icon-btn"
                title="触发同步"
                aria-label="触发同步"
                :disabled="refreshing === task.id"
                @click="refreshTask(task.id)"
              >
                <RefreshCw :size="14" :class="refreshing === task.id ? 'spin' : ''" />
              </button>
              <button
                class="ds-icon-btn"
                :title="task.status === 'running' ? '暂停' : '恢复'"
                :aria-label="task.status === 'running' ? '暂停' : '恢复'"
                :disabled="toggling === task.id"
                @click="toggleTask(task.id, task.status)"
              >
                <component :is="task.status === 'running' ? Pause : Play" :size="14" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    </template>

    <!-- ── 详情抽屉 ── -->
    <Transition name="slide-right">
      <div v-if="detailDrawer && selectedTask" class="ds-drawer">
        <div class="drawer-header">
          <div>
            <strong>{{ selectedTask.name || `同步任务-${selectedTask.id}` }}</strong>
            <span class="ds-badge ml-2" :class="`badge-${statusMeta(selectedTask.status).color}`">
              {{ statusMeta(selectedTask.status).label }}
            </span>
          </div>
          <button class="ds-icon-btn" title="关闭同步任务详情抽屉" aria-label="关闭同步任务详情抽屉" @click="closeDetail"><XCircle :size="18" /></button>
        </div>
        <div class="drawer-body">
          <div class="detail-section">
            <h4>基本信息</h4>
            <div class="detail-grid">
              <div class="detail-row"><span class="detail-key">任务ID</span><span>{{ selectedTask.id }}</span></div>
              <div class="detail-row"><span class="detail-key">数据源</span><span>{{ selectedTask.source || "—" }}</span></div>
              <div class="detail-row"><span class="detail-key">目标库</span><span>{{ selectedTask.target || "—" }}</span></div>
              <div class="detail-row"><span class="detail-key">记录数</span><span>{{ fmtRecords(selectedTask.recordCount) }}</span></div>
              <div class="detail-row"><span class="detail-key">延迟</span><span>{{ fmtDelay(selectedTask.delaySeconds) }}</span></div>
              <div class="detail-row"><span class="detail-key">最后同步</span><span>{{ selectedTask.lastSyncAt ? new Date(selectedTask.lastSyncAt).toLocaleString("zh-CN") : "—" }}</span></div>
              <div class="detail-row"><span class="detail-key">同步周期</span><span>{{ selectedTask.interval || "实时" }}</span></div>
            </div>
          </div>

          <div v-if="selectedAlerts.length" class="detail-section">
            <h4><ShieldAlert :size="15" /> 告警记录</h4>
            <div v-for="alert in selectedAlerts" :key="alert.id" class="alert-item">
              <span class="ds-badge" :class="`badge-${severityMeta(alert.level).color}`">
                {{ severityMeta(alert.level).label }}
              </span>
              <span class="alert-msg">{{ alert.message }}</span>
              <span class="alert-time">{{ fmtTime(alert.createdAt) }}</span>
            </div>
          </div>
          <div v-else class="detail-section">
            <h4>告警记录</h4>
            <p class="no-data">暂无告警</p>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 抽屉遮罩 -->
    <Transition name="fade">
      <div v-if="detailDrawer" class="ds-overlay" @click="closeDetail" />
    </Transition>
  </div>
</template>

<style scoped>
.ds-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
  position: relative;
}

/* 统计卡片 */
.ds-stats {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 12px;
}

.ds-stat-card {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-md);
  padding: 14px 16px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.ds-stat-card.ds-ok {
  border-color: var(--c-success);
  background: var(--c-success-bg);
}

.ds-stat-card.ds-paused {
  border-color: var(--c-warning);
  background: var(--c-warning-bg);
}

.ds-stat-card.ds-failed {
  border-color: var(--c-danger);
  background: var(--c-danger-bg);
}

.ds-stat-card.ds-records {
  border-color: var(--c-success);
  background: var(--c-success-bg);
}

.ds-stat-card.ds-anomaly {
  border-color: var(--c-info);
  background: var(--c-info-bg);
}

.stat-icon {
  color: var(--c-text-3-ink);
}

.ds-stat-card.ds-ok .stat-icon {
  color: var(--c-success);
}

.ds-stat-card.ds-paused .stat-icon {
  color: var(--c-warning-ink);
}

.ds-stat-card.ds-failed .stat-icon {
  color: var(--c-danger);
}

.ds-stat-card.ds-records .stat-icon {
  color: var(--c-brand-hover);
}

.ds-stat-card.ds-anomaly .stat-icon {
  color: var(--c-info);
}

.stat-body {
  flex: 1;
}

.stat-num {
  font-size: 24px;
  font-weight: 700;
  color: var(--c-ink-1);
  line-height: 1;
}

.stat-label {
  font-size: 12px;
  color: var(--c-text-3-ink);
  margin-top: 3px;
}

/* 工具栏 */
.ds-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ds-search {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-sm);
  padding: 8px 12px;
  flex: 1;
  color: var(--c-text-3-ink);
}

.ds-input {
  border: none;
  outline: none;
  background: transparent;
  flex: 1;
  font-size: 14px;
  color: var(--c-ink-1);
}

.ds-input::placeholder {
  color: var(--c-text-3-ink);
}

.ds-select {
  padding: 8px 12px;
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  font-size: 14px;
  color: var(--c-ink-1);
  cursor: pointer;
}

.ds-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-radius: var(--r-sm);
  border: 1px solid var(--c-brand-soft);
  background: var(--c-surface);
  font-size: 14px;
  color: var(--c-ink-1);
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
}

.ds-btn:hover {
  border-color: var(--c-brand-hover);
  color: var(--c-brand-hover);
}

.ds-btn-refresh {
  border-color: var(--c-brand-hover);
  color: var(--c-brand-hover);
}

.ds-btn-refresh:hover {
  background: var(--sys-blue-soft);
}

/* 加载/空 */
.ds-loading,
.ds-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 60px;
  color: var(--c-text-3-ink);
  font-size: 14px;
}

.ds-empty small {
  font-size: 12px;
  color: var(--c-brand-tint);
}

/* 表格 */
.ds-table-wrap {
  background: var(--c-surface);
  border-radius: var(--r-md);
  border: 1px solid var(--c-brand-soft);
  overflow: auto;
}

.ds-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.ds-table th {
  padding: 10px 14px;
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  color: var(--c-text-3-ink);
  background: var(--c-brand-mist);
  border-bottom: 1px solid var(--c-brand-soft);
  white-space: nowrap;
  position: sticky;
  top: 0;
  z-index: 2;
}

.ds-table td {
  padding: 11px 14px;
  border-bottom: 1px solid var(--c-brand-mist);
  color: var(--c-ink-1);
  vertical-align: middle;
}

.ds-table tbody tr {
  cursor: pointer;
  transition: background 0.1s;
}

.ds-table tbody tr:hover {
  background: var(--c-brand-mist);
}

.ds-table tbody tr:last-child td {
  border-bottom: none;
}

.row-delayed {
  background: var(--c-warning-bg);
}

.row-failed {
  background: var(--c-danger-bg);
}

.task-name {
  font-weight: 500;
  color: var(--c-ink-1);
}

.td-source,
.td-target {
  color: var(--c-text-3-ink);
  font-size: 13px;
}

.td-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.td-time {
  color: var(--c-text-3-ink);
  font-size: 12px;
  white-space: nowrap;
}

.td-actions {
  display: flex;
  gap: 4px;
}

.delay-warn {
  color: var(--c-warning-ink);
  font-weight: 600;
}

/* 状态徽章 */
.ds-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--r-lg);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.badge-cyan {
  background: var(--c-info-bg);
  color: var(--c-info);
}

.badge-gray {
  background: var(--c-border-2);
  color: var(--c-text-3-ink);
}

.badge-orange {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink);
}

.badge-red {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.badge-blue {
  background: var(--c-success-bg);
  color: var(--c-brand-deep);
}

/* 图标按钮 */
.ds-icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--r-sm);
  border: 1px solid var(--c-brand-soft);
  background: var(--c-surface);
  color: var(--c-text-3-ink);
  cursor: pointer;
  transition: all 0.15s;
}

.ds-icon-btn:hover {
  border-color: var(--c-brand-hover);
  color: var(--c-brand-hover);
}

.ds-icon-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 详情抽屉 */
.ds-drawer {
  position: fixed;
  right: 0;
  top: 0;
  bottom: 0;
  width: 380px;
  background: var(--c-surface);
  border-left: 1px solid var(--c-brand-soft);
  z-index: 200;
  display: flex;
  flex-direction: column;
  box-shadow: -4px 0 24px rgb(0 0 0 / 8%);
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 18px;
  border-bottom: 1px solid var(--c-brand-soft);
  font-size: 15px;
  font-weight: 600;
  color: var(--c-ink-1);
  flex-shrink: 0;
}

.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 18px;
}

.detail-section {
  margin-bottom: 24px;
}

.detail-section h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--c-text-3-ink);
  margin-bottom: 10px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.detail-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-row {
  display: flex;
  gap: 8px;
  font-size: 13px;
}

.detail-key {
  color: var(--c-text-3-ink);
  min-width: 70px;
  flex-shrink: 0;
}

.detail-row span:last-child {
  color: var(--c-ink-1);
}

.no-data {
  font-size: 13px;
  color: var(--c-brand-tint);
  text-align: center;
  padding: 12px 0;
}

/* 告警 */
.alert-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid var(--c-brand-mist);
  font-size: 13px;
}

.alert-msg {
  flex: 1;
  color: var(--c-ink-1);
}

.alert-time {
  color: var(--c-text-3-ink);
  font-size: 12px;
  white-space: nowrap;
}

/* 遮罩 */
.ds-overlay {
  position: fixed;
  inset: 0;
  background: var(--c-overlay);
  z-index: 199;
}

/* 过渡 */
.slide-right-enter-active,
.slide-right-leave-active {
  transition: transform 0.25s ease;
}

.slide-right-enter-from,
.slide-right-leave-to {
  transform: translateX(100%);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.25s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

.ml-2 {
  margin-left: 8px;
}
</style>
