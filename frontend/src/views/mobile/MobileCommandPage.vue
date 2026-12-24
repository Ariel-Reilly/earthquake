/**
 * 移动端指挥入口 — /mobile
 *
 * 设计目标:
 *   - 手机端极简指挥界面，无需登录即可查看核心 KPI（若需写操作则跳转完整登录）
 *   - 响应式适配所有手机分辨率（320px+）
 *   - 离线缓存支持（Service Worker + localStorage 预存关键数据）
 *   - PWA 安装支持（manifest.json + sw.js）
 *
 * 核心功能:
 *   1. KPI 看板：待确认数、活跃预警、应急事件、设备在线率
 *   2. 待办一键审批（确认/驳回）
 *   3. 预警一键发布/解除
 *   4. 地图定位与导航
 *   5. 视频会商快速接入
 *
 * @author Cursor
 */

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  Radar,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  ThumbsDown,
  ThumbsUp,
  Video,
  Wifi,
  WifiOff,
  XCircle,
  Zap,
} from "lucide-vue-next";
import { useRouter } from "vue-router";
import { dashboardApi } from "../../services/dashboardApi";
import { formatWarningTime } from "../../utils/warningTime";
import { normalizeWarningLevel, warningLevelLabel } from "../../utils/warningLevel";
import { formatClockText } from "../../utils/dateText";
import "../../styles/dashboard-theme.css";

defineProps({ searchTerm: { type: String, default: "" }, userRole: { type: String, default: "admin" } });
const emit = defineEmits(["notify"]);

const router = useRouter();
const isOnline = ref(navigator.onLine);
const loading = ref(true);
const refreshing = ref(false);
const lastUpdated = ref(null);
const loadError = ref("");

// ─────────────────────────────────────────────
// 1. KPI 数据（来自后端真实统计）
//    - getOverview(): 监测灾害点 / 在线设备 / 活跃预警 / 巡检完成率
//    - getConfirmationQueueStats(): 待确认数
// ─────────────────────────────────────────────
const kpi = ref({
  pendingConfirm: 0,
  activeWarnings: 0,
  emergencyEvents: 0,
  deviceOnline: null,
  unreadMessages: 0,
  pendingApprovals: 0,
});

// 预警列表（来自 GET /api/warnings）
const warnings = ref([]);

// 待确认队列（来自 GET /api/confirmation/queue）
const pendingConfirm = ref([]);

/**
 * 预警等级文案与配色统一走 utils/warningLevel。
 * 后端 warning_level 存中文（「红色预警」），此处历史上按英文 key 查表，
 * 导致移动端等级恒显示「未知」、左侧色条恒为灰色。
 */
const MOBILE_LEVEL_COLORS = {
  red: "#c53030",
  orange: "#dd6b20",
  yellow: "#d69e2e",
  blue: "#3182ce",
};

/**
 * 预警状态词表——R12 P1-8：与后端 WarningStatus 中文常量逐字对齐。
 * 此前用 draft/published/resolved 这套后端不存在的值，导致按钮永不渲染、
 * 操作后本地状态与后端永久不一致。
 * 后端值域：待确认 / 已确认 / 处理中 / 已解除 / 已忽略 / 已关闭。
 */
const PENDING = "待确认";
const CONFIRMED = "已确认";
const PROCESSING = "处理中";
const RESOLVED = "已解除";
const IGNORED = "已忽略";
const CLOSED = "已关闭";

/** 兼容历史/外部数据里可能混入的英文状态，统一归一到后端中文词表。 */
const STATUS_ALIASES = {
  draft: PENDING,
  pending: PENDING,
  published: PROCESSING,
  confirmed: CONFIRMED,
  processing: PROCESSING,
  resolved: RESOLVED,
  ignored: IGNORED,
  closed: CLOSED,
};
const normalizeWarningStatus = (status) => STATUS_ALIASES[status] ?? status;

/** 哪些状态可发布（派发处置）：待确认 / 已确认。 */
const canPublish = (status) => status === PENDING || status === CONFIRMED;
/** 哪些状态可解除：处理中。 */
const canResolve = (status) => status === PROCESSING;

/** 风险分 → 等级（用于待确认项展示）。 */
function levelFromScore(score) {
  if (score == null) return "blue";
  if (score >= 0.85) return "red";
  if (score >= 0.7) return "orange";
  if (score >= 0.5) return "yellow";
  return "blue";
}

// ─────────────────────────────────────────────
// 2. 计算属性
// ─────────────────────────────────────────────
const levelColor = (level) => MOBILE_LEVEL_COLORS[normalizeWarningLevel(level)] ?? "#718096";

const statusBadge = (raw) => {
  const status = normalizeWarningStatus(raw);
  return {
    [PENDING]: { bg: "#feebc8", color: "#975a16", label: PENDING },
    [CONFIRMED]: { bg: "#bee3f8", color: "#2b6cb0", label: CONFIRMED },
    [PROCESSING]: { bg: "#c6f6d5", color: "#1f6b37", label: PROCESSING },
    [RESOLVED]: { bg: "#dde8e0", color: "#4a5568", label: RESOLVED },
    [IGNORED]: { bg: "#e2e8f0", color: "#718096", label: IGNORED },
    [CLOSED]: { bg: "#e2e8f0", color: "#718096", label: CLOSED },
  }[status] ?? { bg: "#edf2f7", color: "#4a5568", label: status ?? "未知" };
};

// ─────────────────────────────────────────────
// 3. 生命周期
// ─────────────────────────────────────────────
function handleOnline() { isOnline.value = true; }
function handleOffline() { isOnline.value = false; }

onMounted(async () => {
  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  await loadData();
});

onBeforeUnmount(() => {
  window.removeEventListener("online", handleOnline);
  window.removeEventListener("offline", handleOffline);
});

/** 相对时间格式化（"10 分钟前"）。 */
function relativeTime(iso) {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diffMin = Math.floor((Date.now() - t) / 60000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH} 小时前`;
  return `${Math.floor(diffH / 24)} 天前`;
}

/** 时刻格式化（HH:mm）。 */
function clockOf(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

async function loadData() {
  loading.value = true;
  loadError.value = "";
  try {
    const [overview, confirmStats, warningPage, queue] = await Promise.allSettled([
      dashboardApi.getOverview(),
      dashboardApi.getConfirmationQueueStats(),
      dashboardApi.getWarnings({ page: 1, size: 5 }),
      dashboardApi.getConfirmationQueue({ page: 1, size: 5 }),
    ]);

    // KPI：overview 为 [{title, value, unit, desc, color}]
    if (overview.status === "fulfilled" && Array.isArray(overview.value)) {
      const cards = overview.value;
      const findCard = (kw) => cards.find((c) => (c.title ?? "").includes(kw));
      const onlineCard = findCard("在线监测设备");
      if (onlineCard) {
        // value 形如 "12/15"（在线/总数）
        const [online, total] = String(onlineCard.value ?? "").split("/").map(Number);
        kpi.value.deviceOnline =
          Number.isFinite(online) && Number.isFinite(total) && total > 0
            ? Math.round((online / total) * 1000) / 10
            : null;
      }
      const warnCard = findCard("预警");
      if (warnCard) kpi.value.activeWarnings = Number(warnCard.value) || 0;
    }

    // 待确认数
    if (confirmStats.status === "fulfilled" && confirmStats.value) {
      const s = confirmStats.value;
      kpi.value.pendingConfirm = Number(s.pending ?? s.detected ?? s.total ?? 0) || 0;
    }

    // 应急事件数：取自 /dashboard/summary 的模块计数
    try {
      const meta = await dashboardApi.getModuleMeta();
      kpi.value.emergencyEvents = Number(meta?.modules?.emergencyEvents ?? 0) || 0;
    } catch {
      kpi.value.emergencyEvents = 0;
    }

    // 预警列表
    if (warningPage.status === "fulfilled") {
      const list = warningPage.value?.records ?? warningPage.value?.list ?? warningPage.value?.items ?? [];
      warnings.value = list.map((w) => ({
        id: String(w.id ?? w.warningCode ?? w.code ?? ""),
        title: w.title ?? w.content ?? w.warningTitle ?? "未命名预警",
        level: w.level ?? w.warningLevel ?? "blue",
        levelLabel: warningLevelLabel(w.level ?? w.warningLevel, { short: true }),
        status: normalizeWarningStatus(w.status ?? PENDING),
        statusLabel: w.statusLabel ?? normalizeWarningStatus(w.status) ?? "未知",
        // 保留 ISO 绝对时刻，供 formatWarningTime 按浏览器本地时区渲染；
        // time 只作为旧数据 / mock 无 triggeredAt 时的兼容快照（HH:mm）。
        triggeredAt: w.triggeredAt,
        time: clockOf(w.publishedAt ?? w.createdAt ?? w.triggeredAt),
        location: w.regionName ?? w.location ?? w.regionCode ?? "",
      }));
    }

    // 待确认队列
    if (queue.status === "fulfilled") {
      const list = queue.value?.items ?? queue.value?.records ?? [];
      pendingConfirm.value = list.slice(0, 5).map((h) => ({
        id: String(h.id ?? h.hazardCode ?? h.code ?? ""),
        location: h.location ?? h.name ?? h.regionName ?? h.hazardCode ?? "未知位置",
        type: h.hazardType ?? h.type ?? "—",
        score: h.score ?? h.riskScore ?? h.confidence ?? null,
        time: relativeTime(h.detectedAt ?? h.createdAt ?? h.triggeredAt),
      }));
      if (pendingConfirm.value.length && !kpi.value.pendingConfirm) {
        kpi.value.pendingConfirm = pendingConfirm.value.length;
      }
    }

    lastUpdated.value = new Date();
  } catch (e) {
    loadError.value = e?.message ?? "加载失败";
  } finally {
    loading.value = false;
  }
}

async function refresh() {
  refreshing.value = true;
  await loadData();
  refreshing.value = false;
}

// ─────────────────────────────────────────────
// 4. 操作
// ─────────────────────────────────────────────
async function quickConfirm(item, approve) {
  const eventId = item.eventId ?? item.id;
  try {
    if (approve) {
      await dashboardApi.confirmHazard(eventId);
    } else {
      await dashboardApi.rejectHazard(eventId, "移动端快捷驳回");
    }
    pendingConfirm.value = pendingConfirm.value.filter((i) => i.id !== item.id);
    kpi.value.pendingConfirm = Math.max(0, kpi.value.pendingConfirm - 1);
    emit("notify", approve ? "已确认" : "已驳回");
  } catch (e) {
    emit("notify", `${approve ? "确认" : "驳回"}失败：${e?.message ?? e}`);
  }
}

/** 操作成功后以服务端返回的 DTO 为准更新本地状态，不再硬写 published/resolved。 */
function applyWarningDto(warning, dto) {
  if (!dto) return;
  const next = normalizeWarningStatus(dto.status ?? dto.rawStatus);
  if (next) {
    warning.status = next;
    warning.statusLabel = next;
  }
}

async function quickPublish(warning) {
  try {
    const dto = await dashboardApi.dispatchWarning(warning.id);
    applyWarningDto(warning, dto);
    emit("notify", "预警已发布");
  } catch (e) {
    emit("notify", `发布失败：${e?.message ?? e}`);
  }
}

async function quickResolve(warning) {
  try {
    const dto = await dashboardApi.resolveWarning(warning.id);
    applyWarningDto(warning, dto);
    emit("notify", "预警已解除");
  } catch (e) {
    emit("notify", `解除失败：${e?.message ?? e}`);
  }
}

function goFullSite() {
  router.push("/dashboard");
}

function goVideo() {
  // 视频会商需要接入 WebRTC / 第三方会商服务；当前系统没有该能力，
  // 明确告知而不是打开空白页冒充成功。
  emit("notify", "视频会商尚未接入（需部署 WebRTC 信令或第三方会商服务）");
}
</script>

<template>
  <div class="mobile-root">
    <!-- 离线提示 -->
    <div v-if="!isOnline" class="offline-banner">
      <WifiOff :size="14" />
      <span>当前离线，部分数据可能过期</span>
    </div>

    <!-- 顶部状态栏 -->
    <header class="mobile-header">
      <div class="header-left">
        <Globe :size="20" class="brand-icon" />
        <div>
          <div class="brand-name">御灾智巡</div>
        </div>
      </div>
      <div class="header-right">
        <button class="icon-btn" title="刷新指挥台数据" aria-label="刷新指挥台数据" @click="refresh" :disabled="refreshing">
          <RefreshCw :size="18" :class="{ spinning: refreshing }" />
        </button>
        <button class="icon-btn" title="进入完整版指挥中心" aria-label="进入完整版指挥中心" @click="goFullSite">
          <Eye :size="18" />
        </button>
      </div>
    </header>

    <!-- 加载状态 -->
    <div v-if="loading" class="loading-state">
      <Loader2 :size="36" class="spinning" />
      <span>加载中…</span>
    </div>

    <main v-else class="mobile-main">
      <div class="update-time" v-if="lastUpdated">
        <Clock :size="11" />
        更新于 {{ formatClockText(lastUpdated) }}
      </div>

      <!-- KPI 看板 -->
      <section class="kpi-grid">
        <div class="kpi-card kpi-danger" @click="router.push('/dashboard/confirmation-workbench')">
          <div class="kpi-num">{{ kpi.pendingConfirm }}</div>
          <div class="kpi-label">待确认</div>
          <AlertTriangle :size="18" class="kpi-icon" />
        </div>
        <div class="kpi-card kpi-warning" @click="router.push('/dashboard/warnings')">
          <div class="kpi-num">{{ kpi.activeWarnings }}</div>
          <div class="kpi-label">活跃预警</div>
          <Zap :size="18" class="kpi-icon" />
        </div>
        <div class="kpi-card kpi-emergency" @click="router.push('/dashboard/emergency')">
          <div class="kpi-num">{{ kpi.emergencyEvents }}</div>
          <div class="kpi-label">应急事件</div>
          <ShieldCheck :size="18" class="kpi-icon" />
        </div>
        <div class="kpi-card kpi-device" @click="router.push('/dashboard/devices')">
          <div class="kpi-num">{{ kpi.deviceOnline != null ? kpi.deviceOnline + '%' : '—' }}</div>
          <div class="kpi-label">设备在线</div>
          <Wifi :size="18" class="kpi-icon" />
        </div>
      </section>

      <!-- 快捷操作栏 -->
      <section class="quick-actions">
        <button
          class="action-btn action-video is-unavailable"
          title="视频会商需接入 WebRTC 信令或第三方会商服务后启用"
          @click="goVideo"
        >
          <Video :size="20" />
          <span>视频会商</span>
        </button>
        <button class="action-btn action-map" @click="router.push('/dashboard/real-time-map')">
          <MapPin :size="20" />
          <span>实时地图</span>
        </button>
        <button class="action-btn action-messages" @click="router.push('/dashboard/message-center')">
          <MessageSquare :size="20" />
          <span>
            消息
            <span v-if="kpi.unreadMessages" class="badge">{{ kpi.unreadMessages }}</span>
          </span>
        </button>
        <button class="action-btn action-approval" @click="router.push('/dashboard/approvals')">
          <Radar :size="20" />
          <span>
            审批
            <span v-if="kpi.pendingApprovals" class="badge">{{ kpi.pendingApprovals }}</span>
          </span>
        </button>
      </section>

      <!-- 待确认队列 -->
      <section class="section">
        <div class="section-header">
          <span class="section-title">
            <AlertTriangle :size="16" class="text-danger" />
            待确认队列
          </span>
          <button class="link-btn" @click="router.push('/dashboard/confirmation-workbench')">
            查看全部 <ChevronRight :size="14" />
          </button>
        </div>
        <div
          v-for="item in pendingConfirm"
          :key="item.id"
          class="confirm-card"
        >
          <div class="confirm-header">
            <span class="hazard-id">{{ item.id }}</span>
            <span class="confirm-score">{{ Math.round(item.score * 100) }}%</span>
          </div>
          <div class="confirm-location">{{ item.location }}</div>
          <div class="confirm-footer">
            <span class="hazard-type">{{ item.type }}</span>
            <span class="confirm-time">{{ item.time }}</span>
          </div>
          <div class="confirm-actions">
            <button class="btn-confirm btn-approve" @click="quickConfirm(item, true)">
              <ThumbsUp :size="14" /> 确认
            </button>
            <button class="btn-confirm btn-reject" @click="quickConfirm(item, false)">
              <ThumbsDown :size="14" /> 驳回
            </button>
          </div>
        </div>
        <div v-if="!pendingConfirm.length" class="empty-state">
          <CheckCircle2 :size="32" class="text-success" />
          <span>暂无待确认事项</span>
        </div>
      </section>

      <!-- 预警列表 -->
      <section class="section">
        <div class="section-header">
          <span class="section-title">
            <Zap :size="16" class="text-warning" />
            预警中心
          </span>
          <button class="link-btn" @click="router.push('/dashboard/warnings')">
            全部 <ChevronRight :size="14" />
          </button>
        </div>
        <div
          v-for="w in warnings"
          :key="w.id"
          class="warning-card"
          :style="{ borderLeftColor: levelColor(w.level) }"
        >
          <div class="warning-top">
            <span
              class="level-badge"
              :style="{ background: levelColor(w.level), color: '#fff' }"
            >{{ w.levelLabel }}</span>
            <span
              class="status-badge"
              :style="{ background: statusBadge(w.status).bg, color: statusBadge(w.status).color }"
            >{{ w.statusLabel }}</span>
          </div>
          <div class="warning-title">{{ w.title }}</div>
          <div class="warning-meta">
            <MapPin :size="12" />
            <span>{{ w.location }}</span>
            <span class="meta-sep">·</span>
            <Clock :size="12" />
            <span class="warning-time">{{ formatWarningTime(w) }}</span>
          </div>
          <div v-if="canPublish(w.status)" class="warning-actions">
            <button class="btn-publish" @click="quickPublish(w)">
              <Zap :size="13" /> 立即发布
            </button>
          </div>
          <div v-else-if="canResolve(w.status)" class="warning-actions">
            <button class="btn-resolve" @click="quickResolve(w)">
              <XCircle :size="13" /> 解除预警
            </button>
          </div>
        </div>
      </section>
    </main>

    <!-- 底部安全提示 -->
    <footer class="mobile-footer">
      <span>御灾智巡 v1.7+ · 移动指挥终端</span>
      <span v-if="isOnline" class="online-dot" />
      <span v-else class="offline-dot" />
    </footer>
  </div>
</template>

<style scoped>
/* ── 基础 ── */
.mobile-root {
  /* 本页是常驻深色的移动指挥终端，不随浅/深主题切换。
     原写法 background: var(--c-text) 把「主文字色」当成背景，
     于是浅色主题下是深底深字、深色主题下是浅底浅字，两边都读不清。
     这里改为固定深底 + 一组深底可读的文字色。 */
  --mc-bg: #0f1a14;
  --mc-text: #eaf4ec;
  --mc-text-2: #c6ddcb;
  --mc-text-3: #a9bfaf;

  min-height: 100vh;
  background: var(--mc-bg);
  color: var(--mc-text-2);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  display: flex;
  flex-direction: column;
  padding-bottom: env(safe-area-inset-bottom, 0);
}

.offline-banner {
  background: var(--c-warning-ink);
  color: var(--c-warning-bg);
  font-size: 12px;
  padding: 6px 16px;
  display: flex;
  align-items: center;
  gap: 6px;
  text-align: center;
  justify-content: center;
}

/* ── 头部 ── */
.mobile-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--c-scrim);
  border-bottom: 1px solid var(--c-ink-1);
  position: sticky;
  top: 0;
  z-index: 10;
  gap: 12px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-icon {
  color: var(--sys-cyan);
}

.brand-name {
  font-size: 16px;
  font-weight: 700;
  color: var(--mc-text);
  line-height: 1.2;
}

.header-right {
  display: flex;
  gap: 8px;
}

.icon-btn {
  width: 36px;
  height: 36px;
  border-radius: var(--r-sm);
  border: 1px solid var(--c-ink-1);
  background: var(--c-scrim);
  color: var(--mc-text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.15s;
}

.icon-btn:active {
  background: var(--c-ink-1);
  color: var(--mc-text);
}

/* ── 加载 ── */
.loading-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--mc-text-3);
  font-size: 14px;
}

/* ── 主内容 ── */
.mobile-main {
  flex: 1;
  overflow-y: auto;
  padding: 12px 12px 80px;
}

.update-time {
  font-size: 11px;
  color: var(--mc-text-3);
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 4px;
}

/* ── KPI ── */
.kpi-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 16px;
}

.kpi-card {
  /* 全局玻璃层会把 .kpi-card 刷成浅色玻璃，浅卡配浅字只有 2:1。
     本页固定深色，因此只把背景/描边拉回深色玻璃，其余尺寸与布局保持原样。 */
  background: rgb(255 255 255 / 7%) !important;
  border: 1px solid rgb(255 255 255 / 12%) !important;
  border-radius: var(--r-lg);
  padding: 14px;
  position: relative;
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.15s;
}

.kpi-card:active {
  transform: scale(0.97);
}

.kpi-danger {
  border-left: 3px solid var(--c-danger);
}

.kpi-warning {
  border-left: 3px solid var(--c-warning);
}

.kpi-emergency {
  border-left: 3px solid var(--c-danger-strong);
}

.kpi-device {
  border-left: 3px solid var(--c-success);
}

.kpi-num {
  font-size: 28px;
  font-weight: 800;
  line-height: 1;
  margin-bottom: 4px;

  /* 全局 .kpi-num 用 !important 把数字压成 --c-text（浅色主题下是深墨绿），
     在本页深色卡上不可见；这里同权重覆盖回浅色。 */
  color: var(--mc-text) !important;
}

.kpi-danger .kpi-num {
  color: #fca5a5 !important;
}

.kpi-warning .kpi-num {
  color: #fcd34d !important;
}

.kpi-emergency .kpi-num {
  color: #fca5a5 !important;
}

.kpi-device .kpi-num {
  color: #86efac !important;
}

.kpi-label {
  font-size: 12px;
  color: var(--mc-text-3);
}

.kpi-icon {
  position: absolute;
  top: 12px;
  right: 12px;
  color: var(--mc-text-3);
}

/* ── 快捷操作 ── */
.quick-actions {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 20px;
}

.action-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 12px 4px;
  background: var(--c-scrim);
  border: 1px solid var(--c-ink-1);
  border-radius: var(--r-md);
  color: var(--mc-text-3);
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s;
}

.action-btn:active {
  background: var(--c-ink-1);
  color: var(--mc-text);
}

.action-video {
  color: #818cf8;
  border-color: #3730a3;
}

.action-btn.is-unavailable {
  opacity: 0.55;
}

.action-map {
  color: #34d399;
  border-color: #065f46;
}

.badge {
  background: var(--c-danger);
  color: var(--c-on-brand);
  border-radius: var(--r-md);
  padding: 1px 5px;
  font-size: 10px;
  font-weight: 700;
}

/* ── 分组 ── */
.section {
  margin-bottom: 20px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--mc-text-2);
}

.link-btn {
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 12px;

  /* --sys-cyan(#2A8A98) 在本页深底上仅 4.4:1，提亮一档 */
  color: #67e8f9;
  background: none;
  border: none;
  cursor: pointer;
}

/* ── 确认卡片 ── */
.confirm-card {
  background: var(--c-scrim);
  border: 1px solid var(--c-ink-1);
  border-left: 3px solid var(--c-danger);
  border-radius: var(--r-md);
  padding: 12px;
  margin-bottom: 8px;
}

.confirm-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 4px;
}

.hazard-id {
  font-size: 13px;
  font-weight: 700;
  color: var(--mc-text);
}

.confirm-score {
  font-size: 12px;
  font-weight: 700;
  color: #fbbf24;
  background: #451a03;
  padding: 1px 6px;
  border-radius: var(--r-xs);
}

.confirm-location {
  font-size: 13px;
  color: var(--mc-text-3);
  margin-bottom: 6px;
}

.confirm-footer {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--mc-text-3);
  margin-bottom: 8px;
}

.confirm-actions {
  display: flex;
  gap: 8px;
}

.btn-confirm {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 7px;
  border-radius: var(--r-sm);
  font-size: 12px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  transition: opacity 0.15s;
}

.btn-confirm:active {
  opacity: 0.7;
}

.btn-approve {
  background: var(--c-success-strong);
  color: #bbf7d0;
}

.btn-reject {
  background: #7f1d1d;
  color: #fecaca;
}

/* ── 预警卡片 ── */
.warning-card {
  background: var(--c-scrim);
  border: 1px solid var(--c-ink-1);
  border-left-width: 3px;
  border-radius: var(--r-md);
  padding: 12px;
  margin-bottom: 8px;
}

.warning-top {
  display: flex;
  gap: 6px;
  margin-bottom: 6px;
}

.level-badge,
.status-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--r-xs);
}

.warning-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--mc-text);
  margin-bottom: 5px;
}

.warning-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--mc-text-3);
}

.meta-sep {
  color: var(--mc-text-3);
}

.warning-actions {
  margin-top: 8px;
}

.btn-publish {
  display: flex;
  align-items: center;
  gap: 4px;
  background: #4bbd6a;
  color: #08150d;
  border: none;
  border-radius: var(--r-sm);
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  width: 100%;
  justify-content: center;
}

.btn-resolve {
  display: flex;
  align-items: center;
  gap: 4px;
  background: #7f1d1d;
  color: #ffe4e6;
  border: none;
  border-radius: var(--r-sm);
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  width: 100%;
  justify-content: center;
}

/* ── 空状态 ── */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px;
  color: var(--mc-text-3);
  font-size: 13px;
}

/* ── 底部 ── */
.mobile-footer {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--c-scrim);
  border-top: 1px solid var(--c-ink-1);
  padding: 8px 16px;
  padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--mc-text-3);
}

.online-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--c-success);
}

.offline-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--c-danger);
}

/* ── 动画 ── */
@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

.spinning {
  animation: spin 1s linear infinite;
}

.text-danger {
  color: #e29a9a;
}

.text-warning {
  color: #e8ce9e;
}

.text-success {
  color: #7fcb92;
}
</style>
