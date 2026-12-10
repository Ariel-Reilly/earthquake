<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import ConfirmDialog from '../../components/common/ConfirmDialog.vue'
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  BrainCircuit,
  Check,
  ClipboardCheck,
  Gauge,
  Layers3,
  MapPin,
  MountainSnow,
  PencilLine,
  Paperclip,
  GitBranch,
  History,
  Link2,
  Save,
  MapPinned,
  Bot,
  TrendingUp,
  Send,
  ThumbsDown,
} from "lucide-vue-next";
import PermissionButton from "../../components/PermissionButton.vue";
import EventStatusTimeline from "../../components/EventStatusTimeline.vue";
import HazardDetailSkeleton from "../../components/common/HazardDetailSkeleton.vue";
import { dashboardApi } from "../../services/dashboardApi";
import { aiApi } from "../../services/aiApi";
import { invalidateRequestCache } from "../../api/cacheControl";
import { getAuthUser } from "../../stores/auth";
import { safeMax } from "../../utils/safeMinMax";
import { useAiContext } from "../../composables/useAiContext";
import { formatDateTimeText } from "../../utils/dateText";

const emit = defineEmits(['notify'])
const confirmDialogRef = ref(null)

const route = useRoute();
const router = useRouter();
const point = ref(null);
const loading = ref(true);
const loadError = ref("");
const editMode = ref(false);

// AI 上下文管理
const { setAiContext, clearAiContext } = useAiContext();

/**
 * v1.7.0：区分"灾害详情"和"人工确认"两种入口上下文。
 * 人工确认入口: /dashboard/confirmation-workbench/:id (route.name === 'confirmation-detail')
 */
const isConfirmationMode = computed(() => route.name === 'confirmation-detail')

// 人工确认操作状态
const confirmationState = ref({
  status: '待确认',
  assignee: null,
  loadingClaim: false,
  loadingConfirm: false,
  loadingReject: false,
  loadingTransfer: false,
  rejectDialog: false,
  rejectReason: '',
  transferDialog: false,
  transferTo: '',
  transferReason: '',
})

/**
 * 人工确认的操作对象是「统一事件」（unified_event）的数字 ID，
 * 后端四个动作均在 /api/confirmation/queue/{id}/... 下，id 必须是事件主键。
 *
 * <p>确认模式下的路由参数是 hazardCode（工作台跳转时传的是业务码），
 * 详情接口返回的 item 里也没有事件 ID，因此这里在进入确认模式时
 * 拉一次确认队列，按 hazardCode 反查事件 ID，避免用错 ID 或伪造本地状态。
 */
const confirmationEventId = ref(null)

async function resolveEventId() {
  if (!isConfirmationMode.value) return
  // 1) item 若直接带事件 ID 字段，优先使用
  const direct = point.value?.eventId ?? point.value?.unifiedEventId ?? point.value?.confirmationId
  if (direct != null) {
    confirmationEventId.value = direct
    return
  }
  // 2) 否则按 hazardCode 从确认队列反查
  const code = route.params.id ?? point.value?.hazardCode
  if (!code) return
  try {
    const queue = await dashboardApi.getConfirmationQueue({})
    const hit = (queue?.items ?? []).find((it) => it.hazardCode === code || String(it.id) === String(code))
    confirmationEventId.value = hit?.id ?? null
    if (hit?.status) confirmationState.value.status = hit.status
    if (hit?.assignee) confirmationState.value.assignee = hit.assignee
  } catch {
    confirmationEventId.value = null
  }
}

const operatorName = computed(() => getAuthUser()?.name ?? 'system')

async function claimItem() {
  if (!isConfirmationMode.value) return
  const id = confirmationEventId.value
  if (id == null) return emit('notify', '缺少事件 ID，无法认领')
  confirmationState.value.loadingClaim = true
  try {
    const res = await dashboardApi.claimConfirmation(id, operatorName.value)
    confirmationState.value.assignee = res?.assignedTo ?? operatorName.value
    confirmationState.value.status = '已认领'
    emit('notify', '已认领该事件')
  } catch (e) {
    emit('notify', `认领失败：${e.message ?? e}`)
  } finally {
    confirmationState.value.loadingClaim = false
  }
}

async function confirmItem() {
  if (!isConfirmationMode.value) return
  const id = confirmationEventId.value
  if (id == null) return emit('notify', '缺少事件 ID，无法确认')
  const ok = await confirmDialogRef.value?.show({
    title: '确认操作',
    message: `确认将"${point.value?.name}"纳入正式灾害档案？确认后将进入预警创建环节。`,
    confirmText: '确认',
    cancelText: '取消',
    isDanger: true
  })
  if (!ok) return
  confirmationState.value.loadingConfirm = true
  try {
    await dashboardApi.confirmHazard(id, { operator: operatorName.value })
    confirmationState.value.status = '已确认'
    emit('notify', `已确认 ${point.value?.name}，可创建预警`)
  } catch (e) {
    emit('notify', `确认失败：${e.message ?? e}`)
  } finally {
    confirmationState.value.loadingConfirm = false
  }
}

async function rejectItem() {
  if (!isConfirmationMode.value) return
  const id = confirmationEventId.value
  if (id == null) return emit('notify', '缺少事件 ID，无法驳回')
  if (!confirmationState.value.rejectReason.trim()) return emit('notify', '请填写驳回原因')
  confirmationState.value.loadingReject = true
  try {
    await dashboardApi.rejectHazard(id, {
      operator: operatorName.value,
      reason: confirmationState.value.rejectReason,
    })
    confirmationState.value.status = '已驳回'
    confirmationState.value.rejectDialog = false
    emit('notify', '已驳回该推断')
  } catch (e) {
    emit('notify', `驳回失败：${e.message ?? e}`)
  } finally {
    confirmationState.value.loadingReject = false
  }
}

async function transferItem() {
  if (!isConfirmationMode.value) return
  const id = confirmationEventId.value
  if (id == null) return emit('notify', '缺少事件 ID，无法转派')
  if (!confirmationState.value.transferTo.trim()) return emit('notify', '请选择转派对象')
  confirmationState.value.loadingTransfer = true
  try {
    await dashboardApi.transferConfirmation(
      id,
      confirmationState.value.transferTo,
      confirmationState.value.transferReason,
    )
    confirmationState.value.assignee = confirmationState.value.transferTo
    confirmationState.value.status = '已转派'
    confirmationState.value.transferDialog = false
    emit('notify', `已转派给 ${confirmationState.value.transferTo}`)
  } catch (e) {
    emit('notify', `转派失败：${e.message ?? e}`)
  } finally {
    confirmationState.value.loadingTransfer = false
  }
}

const form = ref({});
const cesiumBusy = ref(false);
const cesiumMessage = ref("");
let cesiumCleanup = null;
const aiForecast = ref(null);
const aiForecastLoading = ref(false);
const aiComprehensive = ref(null);
const aiComprehensiveLoading = ref(false);
const aiLevelLabel = (level) => ({ CRITICAL: '极高', HIGH: '高', MEDIUM: '中', LOW: '低' }[level] || '—');
const aiLevelClass = (level) => ({ CRITICAL: 'orange', HIGH: 'yellow', MEDIUM: 'blue', LOW: 'teal' }[level] || 'blue');

const EVENT_STATE_LABELS = {
  DETECTED: '已发现',
  CONFIRMING: '确认中',
  CONFIRMED: '已确认',
  WARNING_ISSUED: '预警发布',
  EMERGENCY_ACTIVE: '应急处置',
  CLOSED: '已关闭',
  REJECTED: '已驳回',
};
const eventStateLabel = (s) => EVENT_STATE_LABELS[s] || '—';

/**
 * 纯展示格式化：时间 / 坐标 / 预测配色。
 * 不读取、不推导任何新的业务口径，缺失一律回落 “—”。
 */
function formatDateTime(value) {
  return formatDateTimeText(value);
}

function formatCoord(p) {
  if (!p || p.lon == null || p.lat == null) return "—";
  return `${p.lon}, ${p.lat}`;
}

/** 位移阈值与原实现保持一致（15 / 12 mm），只把硬编码色值换成设计令牌。 */
function forecastColor(value) {
  if (value == null) return "var(--color-primary)";
  if (value > 15) return "var(--color-destructive-strong)";
  if (value > 12) return "var(--color-warning-strong)";
  return "var(--color-primary)";
}

async function loadAiComprehensive() {
  if (!point.value) return;
  aiComprehensiveLoading.value = true;
  try {
    const code = point.value.hazardCode ?? point.value.code;
    if (!code) {
      // 无 hazardCode：退化为读 point.aiLevel/aiScore（DTO 已被 AiRiskEnricher 注入）
      aiComprehensive.value = point.value.aiScore != null
        ? {
            hazardCode: code,
            riskLevel: point.value.aiLevel,
            riskScore: point.value.aiScore,
            confidence: null,
            model: null,
            analyzedAt: point.value.aiAnalyzedAt,
            dimensions: null,
            reasoning: [],
            suggestedActions: [],
          }
        : null;
      return;
    }
    const cached = await dashboardApi.getAiComprehensiveCached(code);
    aiComprehensive.value = cached;
  } catch (_) {
    // 端点 404（未落库）或网络失败：退化为 DTO 自带 aiLevel/aiScore
    if (point.value.aiScore != null) {
      aiComprehensive.value = {
        hazardCode: point.value.hazardCode ?? point.value.code,
        riskLevel: point.value.aiLevel,
        riskScore: point.value.aiScore,
        confidence: null,
        model: null,
        analyzedAt: point.value.aiAnalyzedAt,
        dimensions: null,
        reasoning: [],
        suggestedActions: [],
      };
    } else {
      aiComprehensive.value = null;
    }
  } finally {
    aiComprehensiveLoading.value = false;
  }
}

async function refreshAiComprehensive() {
  if (!point.value) return;
  const code = point.value.hazardCode ?? point.value.code;
  if (!code) return;
  try {
    // 强制实时推理 + 写回落库（让下次点进直接走缓存）
    aiComprehensive.value = await aiApi.comprehensiveAnalysis(code);
  } catch (_) {
    // 实时推理失败：保留当前值
  }
}

/**
 * 路由参数兼容：/dashboard/hazards/:id 既可能是数字主键，也可能是业务编码 hazardCode
 * （工作台、历史链接传的是 HZ-xxx）。后端 GET /api/hazards/{id} 只接受 Long，
 * 直接用编码请求会 400，因此非数字编码需要先反查数字主键再取详情。
 */
async function resolveHazardId(raw) {
  const value = String(raw ?? "").trim();
  if (!value) throw new Error("缺少灾害点标识，无法加载详情");
  if (/^\d+$/.test(value)) return value;
  // 后端 keyword 只匹配名称/类型/负责人/状态，不匹配 hazardCode。
  // 「按 keyword 查」与「整页兜底」互不依赖 → 并发发出：一次往返拿到两份候选，
  // 不再走"先查 keyword、未命中再串行翻一页"的两次往返瀑布。
  const [byKeyword, byPage] = await Promise.allSettled([
    dashboardApi.getHazards({ keyword: value, page: 1, size: 200 }),
    dashboardApi.getHazards({ page: 1, size: 200 }),
  ]);
  const candidates = [byKeyword, byPage]
    .filter((result) => result.status === "fulfilled")
    .flatMap((result) => result.value?.list ?? []);
  const hit = candidates.find((it) => it.hazardCode === value);
  if (hit && hit.id != null) return hit.id;
  if (byKeyword.status === "rejected" && byPage.status === "rejected") {
    throw byKeyword.reason instanceof Error
      ? byKeyword.reason
      : new Error("灾害点编码解析失败，请稍后重试");
  }
  throw new Error(`未找到编号为 ${value} 的灾害点`);
}

async function loadData() {
  loading.value = true;
  loadError.value = "";
  try {
    const hazardId = await resolveHazardId(route.params.id);
    const data = await dashboardApi.getHazardDetail(hazardId);
    if (!data?.item) throw new Error("后端未返回该灾害点详情");
    // 后端 detail() 返回 { item, history, attachments, linked } 四元组；前端模板直接用 point.history / point.linked，
    // 因此把 history / attachments / linked 平铺进 point，避免再开新的 ref 状态。
    point.value = {
      ...data.item,
      history: data.history ?? [],
      attachments: data.attachments ?? [],
      linked: data.linked ?? [],
    };
    form.value = {
      name: data.item.name,
      type: data.item.type,
      level: data.item.level,
      owner: data.item.owner,
      status: data.item.status,
      lon: data.item.lon,
      lat: data.item.lat,
    };

    // 注入 AI 上下文
    setAiContext({
      contextType: 'hazard',
      contextId: data.item.hazardCode || hazardId,
      title: data.item.name || `灾害点 ${data.item.hazardCode}`,
      metadata: {
        type: data.item.type,
        level: data.item.level,
        status: data.item.status,
      },
    });
  } catch (error) {
    // 任何失败都落到明确错误态，绝不让 loading 永久停留（原实现无 catch）。
    point.value = null;
    loadError.value = error instanceof Error && error.message
      ? error.message
      : "灾害点详情加载失败，请稍后重试";
  } finally {
    loading.value = false;
  }
  if (loadError.value || !point.value) return;
  // 主数据（灾害详情）已经上屏、页面可交互：确认队列反查 / AI 预报 / AI 综合研判
  // 三者互不依赖，并发发出且不再 await —— 慢的 AI 接口不再拖住首屏，
  // 各自内部维护 loading 态，后到后补（模板已有对应骨架/占位分支）。
  if (isConfirmationMode.value) resolveEventId();
  loadAiForecast();
  loadAiComprehensive();
}

async function loadAiForecast() {
  if (!point.value) return;
  aiForecastLoading.value = true;
  try {
    // 从后端直接拉取该设备的真实历史指标，交由 AI 完成预测；
    // 不合成/伪造历史数据，AI 不可用时按 null 处理，界面显示不可用提示。
    aiForecast.value = await aiApi.forecastAuto(
      point.value.deviceCode || "DEV-001",
      "displacement",
      7,
      30,
    );
  } catch (_e) {
    aiForecast.value = null;
  } finally {
    aiForecastLoading.value = false;
  }
}

const latestForecast = computed(() => {
  const predictions = aiForecast.value?.predictions;
  if (!Array.isArray(predictions) || !predictions.length) return null;
  return predictions[predictions.length - 1];
});
const forecastMax = computed(() => {
  const predictions = aiForecast.value?.predictions;
  if (!Array.isArray(predictions) || !predictions.length) return 1;
  // ⚠️ 不写 Math.max(...predictions)：预测序列长度无上限。
  // 用 safeMax 替代，O(1) 栈深度。
  return safeMax(predictions) || 1;
});
const forecastPercent = computed(() => {
  if (latestForecast.value == null) return 0;
  return Math.max(3, (latestForecast.value / forecastMax.value) * 100);
});

/** 摘要条风险分：优先 AI 综合研判，其次 DTO 注入的 aiScore/aiLevel（与原卡片同源）。 */
const summaryRiskScore = computed(() => {
  const value = aiComprehensive.value?.riskScore ?? point.value?.aiScore;
  if (value == null) return null;
  const num = Number(value);
  return Number.isNaN(num) ? null : num;
});
const summaryRiskLevel = computed(
  () => aiComprehensive.value?.riskLevel ?? point.value?.aiLevel ?? null,
);

async function saveDetail() {
  if (!point.value) return;
  const result = await dashboardApi.updateHazard(point.value.id, form.value);
  // 后端 PUT /hazards/{id} 返回 HazardDto（无 item 包装），直接合并
  point.value = { ...point.value, ...result };
  editMode.value = false;
}

async function refreshDetail() {
  // 用户主动刷新必须绕过 SWR 缓存，否则 30s 内会直接回放旧数据、看起来像"刷新没反应"
  invalidateRequestCache("/hazards");
  await loadData();
}

/**
 * v1.7.0+ P3-4：跳转到统一事件中心并定位该 hazard 对应的 eventCode。
 * HazardService.toDto 已经反查 unified_event，把 eventCode 放进 HazardDto。
 */
function openEventOverview() {
  if (!point.value) return;
  const code = point.value.eventCode;
  if (!code) {
    emit('notify', '该灾害点尚未关联统一事件');
    return;
  }
  router.push({ path: '/dashboard/events', query: { code } });
}

async function open3DView() {
  if (!point.value) return;
  // 防止快速重复点击导致多个 viewer 并存；async import 期间用户可能再次点击
  if (cesiumBusy.value) return;
  cesiumBusy.value = true;
  cesiumMessage.value = "";
  try {
    if (cesiumCleanup) {
      // 上一个 viewer 先释放，再开新的；确保 destroy 真正完成（destroyCesiumViewer 通常是同步）
      const prev = cesiumCleanup;
      cesiumCleanup = null;
      try { prev(); } catch (_) { /* noop */ }
    }
    const { createCesiumViewer, addCesiumPoint, destroyCesiumViewer } =
      await import("../../services/mapService");
    // 优先用组件内的 <Teleport> 目标，避免挂在 document.body 上导致切页时无法释放
    const host = document.getElementById("cesium-host") || document.body;
    const viewerBundle = await createCesiumViewer(host, {
      center: [Number(point.value.lon), Number(point.value.lat)],
      point: point.value,
    });
    addCesiumPoint(viewerBundle, point.value);
    cesiumCleanup = () => {
      try { destroyCesiumViewer(viewerBundle); } catch (_) { /* noop */ }
    };
    cesiumMessage.value = "三维视角已加载，关闭页面即可退出。";
  } catch (error) {
    cesiumMessage.value =
      error instanceof Error ? error.message : "3D 视角加载失败";
  } finally {
    cesiumBusy.value = false;
  }
}

onMounted(loadData);

// 关键：切页时若仍有 Cesium viewer 挂在 document.body / #cesium-host 上，必须释放，
// 否则浏览器 WebGL context 槽位会逐渐耗尽（每个 viewer ≈ 64MB + 1 context）。
onBeforeUnmount(() => {
  // 清理 AI 上下文
  clearAiContext();

  if (cesiumCleanup) {
    try { cesiumCleanup(); } catch (_) { /* noop */ }
    cesiumCleanup = null;
  }
});
</script>

<template>
  <div class="ref-workspace" :class="{ 'ref-workspace--solo': !point }">
    <header class="ref-pagehead">
      <h1 class="ref-pagehead__title">灾害点详情</h1>
      <div class="ref-pagehead__tools">
        <button type="button" class="ref-link" @click="router.back()">
          <ArrowLeft :size="13" aria-hidden="true" />返回
        </button>
        <button type="button" class="ref-link" @click="refreshDetail">
          <History :size="13" aria-hidden="true" />刷新
        </button>
        <button type="button" class="head-btn" @click="editMode = !editMode">
          <PencilLine :size="14" aria-hidden="true" />{{ editMode ? "取消编辑" : "编辑详情" }}
        </button>
        <button
          type="button"
          class="head-btn"
          :disabled="cesiumBusy"
          @click="open3DView"
        >
          <MapPinned :size="14" aria-hidden="true" />{{ cesiumBusy ? "加载中…" : "打开 3D" }}
        </button>
      </div>
    </header>

    <!-- 页头下方横幅区：事件时间线 / 确认工作台 / 统一事件号，统一收敛为横向提示条 -->
    <div class="ref-banners">
      <!-- P1 统一事件中心：在详情页顶部嵌入全生命周期时间线 -->
      <HazardDetailSkeleton v-if="loading && !point" section="timeline" />
      <EventStatusTimeline
        v-else-if="point"
        :hazard-id="point.id"
        :hazard-code="point.hazardCode ?? point.code"
        @notify="(msg) => $emit('notify', msg)"
      />

      <!-- v1.7.0 人工确认工作台操作条 -->
      <div v-if="isConfirmationMode" class="confirmation-ops">
        <div class="confirmation-ops-left">
          <ClipboardCheck :size="16" aria-hidden="true" />
          <strong>人工确认工作台</strong>
          <span class="confirmation-badge" :class="confirmationState.status">
            {{ confirmationState.status }}
          </span>
          <span v-if="confirmationState.assignee" class="assignee-tag">
            当前认领人：{{ confirmationState.assignee }}
          </span>
        </div>
        <div class="confirmation-ops-right">
          <button
            v-if="confirmationState.status === '待确认' && !confirmationState.assignee"
            class="ops-btn primary"
            :disabled="confirmationState.loadingClaim"
            @click="claimItem"
          >
            <Check :size="14" aria-hidden="true" />{{ confirmationState.loadingClaim ? '认领中…' : '认领' }}
          </button>
          <button
            v-if="confirmationState.status === '已认领' && confirmationState.assignee === '当前用户'"
            class="ops-btn success"
            :disabled="confirmationState.loadingConfirm"
            @click="confirmItem"
          >
            <Check :size="14" aria-hidden="true" />{{ confirmationState.loadingConfirm ? '确认中…' : '确认为正式灾害' }}
          </button>
          <!-- 创建预警(确认后) -->
          <button
            v-if="confirmationState.status === '已确认'"
            class="ops-btn primary"
            @click="router.push('/dashboard/warnings/create')"
          >
            <Bot :size="14" aria-hidden="true" />创建预警
          </button>
          <button
            v-if="['待确认','已认领'].includes(confirmationState.status)"
            class="ops-btn danger"
            @click="confirmationState.rejectDialog = true"
          >
            <ThumbsDown :size="14" aria-hidden="true" />驳回
          </button>
          <button
            v-if="confirmationState.status === '待确认' || confirmationState.status === '已认领'"
            class="ops-btn"
            @click="confirmationState.transferDialog = true"
          >
            <Send :size="14" aria-hidden="true" />转派
          </button>
        </div>
      </div>

      <!-- 统一事件号快速跳转条（P3-4） -->
      <div v-if="point?.eventCode" class="event-overview-banner">
        <div class="event-overview-left">
          <GitBranch :size="16" aria-hidden="true" />
          <span class="event-overview-label">统一事件号</span>
          <code class="event-overview-code">{{ point.eventCode }}</code>
          <span class="event-overview-state" :data-state="point.eventState">
            {{ eventStateLabel(point.eventState) }}
          </span>
        </div>
        <button class="event-overview-btn" type="button" @click="openEventOverview">
          <GitBranch :size="13" aria-hidden="true" />查看事件全貌
        </button>
      </div>
    </div>

    <!-- ═══ 左：身份栏（灾害点身份 / 成对指标 / 状态标签）═══ -->
    <aside v-if="point" class="ref-rail" aria-label="灾害点身份与关键指标">
      <div class="ref-identity">
        <span class="ref-avatar">
          <MountainSnow :size="22" aria-hidden="true" />
        </span>
        <div class="ref-identity__copy">
          <div class="ref-identity__name" :title="point.name || ''">
            {{ point.name || "—" }}
          </div>
          <div class="ref-identity__meta">
            <span class="ref-tag">{{ point.type || "—" }}</span>
            <span class="ref-tag" :class="{ 'ref-tag--bright': String(point.level || '').includes('高') }">
              {{ point.level || "—" }}
            </span>
            <span class="ref-identity__no">{{ point.hazardCode ?? point.code ?? "—" }}</span>
          </div>
        </div>
      </div>

      <div class="ref-rule"></div>

      <div class="ref-rail-pair">
        <div class="ref-rail-stat">
          <span class="ref-rail-stat__value ref-rail-stat__value--text" :title="point.owner || ''">
            {{ point.owner || "—" }}
          </span>
          <span class="ref-rail-stat__label">所属辖区</span>
        </div>
        <div class="ref-rail-stat">
          <span class="ref-rail-stat__value ref-rail-stat__value--tag">
            <span class="ref-tag" :class="{ 'ref-tag--bright': String(point.status || '').includes('高') }">
              {{ point.status || "—" }}
            </span>
          </span>
          <span class="ref-rail-stat__label">当前状态</span>
        </div>
      </div>

      <div class="ref-rail-pair">
        <div class="ref-rail-stat">
          <span class="ref-rail-stat__value ref-rail-stat__value--text">
            {{ formatCoord(point) }}
          </span>
          <span class="ref-rail-stat__label">空间坐标</span>
        </div>
        <div class="ref-rail-stat">
          <span class="ref-rail-stat__value ref-rail-stat__value--text">
            {{ point.eventCode || point.deviceCode || "—" }}
          </span>
          <span class="ref-rail-stat__label">关联事件号</span>
        </div>
      </div>

      <div class="ref-rule"></div>

      <div v-if="point.eventState || isConfirmationMode" class="ref-tags">
        <span v-if="point.eventState" class="ref-tag ref-tag--outline">
          {{ eventStateLabel(point.eventState) }}
        </span>
        <span v-if="isConfirmationMode" class="ref-tag ref-tag--bright">
          {{ confirmationState.status }}
        </span>
        <span v-if="isConfirmationMode && confirmationState.assignee" class="ref-tag ref-tag--outline">
          {{ confirmationState.assignee }}
        </span>
      </div>

      <div v-if="point.detectionConfidence != null" class="ref-rail-foot">
        <span class="ref-row__meta">检测置信度</span>
        <span class="ref-tag">
          {{ (Number(point.detectionConfidence) * 100).toFixed(0) }}%
        </span>
      </div>
    </aside>

    <!-- ═══ 右：深绿摘要条 + 数据面板 ═══ -->
    <div class="ref-workspace__main">
      <div class="ref-summary">
        <div class="ref-summary__stat">
          <span class="ref-summary__label">AI 综合风险</span>
          <span class="ref-summary__value">
            <template v-if="summaryRiskScore != null">
              {{ summaryRiskScore.toFixed(1) }}<span class="ref-summary__unit">/ 100</span>
              <span class="ref-summary__unit">{{ aiLevelLabel(summaryRiskLevel) }}</span>
            </template>
            <template v-else>—</template>
          </span>
        </div>
        <div class="ref-summary__divider" aria-hidden="true"></div>
        <div class="ref-summary__stat">
          <span class="ref-summary__label">当前状态</span>
          <span class="ref-summary__value ref-summary__value--text">
            {{ point?.status || "—" }}
          </span>
        </div>
        <div class="ref-summary__spacer" aria-hidden="true"></div>
        <div v-if="point" class="ref-summary__cta">
          <template v-if="!editMode">
            <button type="button" class="ref-cta" @click="editMode = true">
              <PencilLine :size="16" aria-hidden="true" />编辑详情
            </button>
          </template>
          <template v-else>
            <PermissionButton
              permission="hazards:edit"
              :icon="Save"
              @click="
                async ({ allowed, reason }) => {
                  if (!allowed) return;
                  try {
                    await saveDetail();
                  } catch (error) {
                    emit('notify', error instanceof Error ? error.message : (reason ?? '保存失败'));
                  }
                }
              "
              >保存</PermissionButton
            >
            <button type="button" class="ref-cta ref-cta--ghost" @click="editMode = false">
              取消
            </button>
          </template>
        </div>
      </div>

      <!-- 基础信息：4 个字段瓦片 + 明细行（编辑态改用输入控件） -->
      <section class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">基础信息</h2>
          <span v-if="point?.hazardCode" class="ref-count">{{ point.hazardCode }}</span>
        </div>

        <HazardDetailSkeleton v-if="loading && !point" section="info" />
        <div v-else-if="loadError" class="ref-alert load-error">
          <span>{{ loadError }}</span>
          <button type="button" class="ref-link" @click="refreshDetail">
            <History :size="14" aria-hidden="true" />重试
          </button>
        </div>
        <template v-else-if="point">
          <div class="ref-tiles">
            <div class="ref-tile">
              <div class="ref-tile__head">
                <span class="ref-tile__icon"><MountainSnow :size="13" aria-hidden="true" /></span>
                <span class="ref-tile__label">点位名称</span>
              </div>
              <div class="ref-tile__figure">
                <input
                  v-if="editMode"
                  v-model="form.name"
                  class="ref-tile__input"
                  aria-label="点位名称"
                />
                <span v-else class="ref-tile__value ref-tile__value--text" :title="point.name || ''">
                  {{ point.name || "—" }}
                </span>
              </div>
            </div>
            <div class="ref-tile">
              <div class="ref-tile__head">
                <span class="ref-tile__icon"><Layers3 :size="13" aria-hidden="true" /></span>
                <span class="ref-tile__label">灾害类型</span>
              </div>
              <div class="ref-tile__figure">
                <input
                  v-if="editMode"
                  v-model="form.type"
                  class="ref-tile__input"
                  aria-label="灾害类型"
                />
                <span v-else class="ref-tile__value ref-tile__value--text">
                  {{ point.type || "—" }}
                </span>
              </div>
            </div>
            <div class="ref-tile">
              <div class="ref-tile__head">
                <span class="ref-tile__icon"><MapPin :size="13" aria-hidden="true" /></span>
                <span class="ref-tile__label">所属辖区</span>
              </div>
              <div class="ref-tile__figure">
                <input
                  v-if="editMode"
                  v-model="form.owner"
                  class="ref-tile__input"
                  aria-label="所属辖区"
                />
                <span v-else class="ref-tile__value ref-tile__value--text">
                  {{ point.owner || "—" }}
                </span>
              </div>
            </div>
            <div class="ref-tile">
              <div class="ref-tile__head">
                <span class="ref-tile__icon"><Gauge :size="13" aria-hidden="true" /></span>
                <span class="ref-tile__label">当前状态</span>
              </div>
              <div class="ref-tile__figure">
                <input
                  v-if="editMode"
                  v-model="form.status"
                  class="ref-tile__input"
                  aria-label="当前状态"
                />
                <span v-else class="ref-tile__value ref-tile__value--text">
                  {{ point.status || "—" }}
                </span>
              </div>
            </div>
          </div>

          <div class="ref-rows">
            <div class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title row-label">
                  <Link2 :size="14" class="row-label__icon" aria-hidden="true" />空间坐标
                </span>
              </span>
              <div v-if="editMode" class="field-pair">
                <input v-model="form.lon" class="inline-input" aria-label="经度" />
                <input v-model="form.lat" class="inline-input" aria-label="纬度" />
              </div>
              <span v-else class="ref-row__value ref-row__value--text">
                {{ formatCoord(point) }}
              </span>
            </div>
            <div v-if="editMode" class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title">风险等级</span>
              </span>
              <select v-model="form.level" class="row-select" aria-label="风险等级">
                <option value="高风险">高风险</option>
                <option value="关注">关注</option>
                <option value="正常">正常</option>
              </select>
            </div>
            <div class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title">最近巡检</span>
              </span>
              <span class="ref-row__value ref-row__value--text">
                {{ formatDateTime(point.lastInspectionAt) }}
              </span>
            </div>
            <div class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title">发现时间</span>
              </span>
              <span class="ref-row__value ref-row__value--text">
                {{ formatDateTime(point.discoveredAt) }}
              </span>
            </div>
            <div v-if="point.threatObject" class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title">威胁对象</span>
              </span>
              <span class="ref-row__value ref-row__value--text">{{ point.threatObject }}</span>
            </div>
            <div v-if="point.source" class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title">数据来源</span>
              </span>
              <span class="ref-row__value ref-row__value--text">{{ point.source }}</span>
            </div>
            <div v-if="point.regionCode" class="ref-row">
              <span class="ref-row__main">
                <span class="ref-row__title">区域编码</span>
              </span>
              <span class="ref-row__value ref-row__value--text">{{ point.regionCode }}</span>
            </div>
          </div>

          <p v-if="cesiumMessage" class="cesium-note">{{ cesiumMessage }}</p>
        </template>
      </section>

      <!-- AI 综合研判 + 时序预测（逻辑与字段保持原样） -->
      <section v-if="point" class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">AI 综合研判</h2>
          <div class="ref-panel__tools">
            <span v-if="aiComprehensive?.analyzedAt" class="ref-count">
              {{ formatDateTimeText(aiComprehensive.analyzedAt) }}
            </span>
            <PermissionButton
              permission="ai:insight:refresh"
              :icon="BrainCircuit"
              @click="
                async ({ allowed }) => {
                  if (!allowed) return;
                  await refreshAiComprehensive();
                }
              "
              >立即重算</PermissionButton
            >
          </div>
        </div>

        <div v-if="aiComprehensiveLoading" class="ref-empty">
          <Bot :size="22" aria-hidden="true" />AI 研判中
        </div>
        <template v-else-if="aiComprehensive">
          <div class="risk" :class="`risk--${aiLevelClass(aiComprehensive.riskLevel)}`">
            <div class="risk__ring">
              <span class="risk__score">{{ Number(aiComprehensive.riskScore || 0).toFixed(1) }}</span>
            </div>
            <div class="risk__body">
              <div class="risk__head">
                <span class="ref-tag risk__tag">{{ aiLevelLabel(aiComprehensive.riskLevel) }}</span>
                <span v-if="aiComprehensive.model" class="ref-count">
                  模型 {{ aiComprehensive.model }} · 置信度
                  {{ ((aiComprehensive.confidence ?? 0) * 100).toFixed(0) }}%
                </span>
              </div>
              <div class="risk__bar">
                <span
                  class="risk__bar-fill"
                  :style="{ width: `${Math.min(100, Number(aiComprehensive.riskScore || 0))}%` }"
                ></span>
              </div>
            </div>
          </div>

          <div v-if="aiComprehensive.dimensions" class="ai-dims">
            <div class="ai-dim" :class="`ai-dim--${aiLevelClass(aiComprehensive.dimensions.image?.level)}`">
              <span class="ai-dim__label">图像现况</span>
              <span class="ai-dim__value">
                {{ aiLevelLabel(aiComprehensive.dimensions.image?.level) }}
                <span class="ai-dim__score">
                  {{ Number(aiComprehensive.dimensions.image?.score ?? 0).toFixed(0) }}
                </span>
              </span>
            </div>
            <div class="ai-dim" :class="`ai-dim--${aiLevelClass(aiComprehensive.dimensions.precipitation?.level)}`">
              <span class="ai-dim__label">当地降水量</span>
              <span class="ai-dim__value">
                {{ aiLevelLabel(aiComprehensive.dimensions.precipitation?.level) }}
                <span class="ai-dim__score">
                  {{ Number(aiComprehensive.dimensions.precipitation?.score ?? 0).toFixed(0) }}
                </span>
              </span>
            </div>
            <div class="ai-dim" :class="`ai-dim--${aiLevelClass(aiComprehensive.dimensions.geographic?.level)}`">
              <span class="ai-dim__label">当地地理情况</span>
              <span class="ai-dim__value">
                {{ aiLevelLabel(aiComprehensive.dimensions.geographic?.level) }}
                <span class="ai-dim__score">
                  {{ Number(aiComprehensive.dimensions.geographic?.score ?? 0).toFixed(0) }}
                </span>
              </span>
            </div>
            <div class="ai-dim" :class="`ai-dim--${aiLevelClass(aiComprehensive.dimensions.device?.level)}`">
              <span class="ai-dim__label">设备指标</span>
              <span class="ai-dim__value">
                {{ aiLevelLabel(aiComprehensive.dimensions.device?.level) }}
                <span class="ai-dim__score">
                  {{ Number(aiComprehensive.dimensions.device?.score ?? 0).toFixed(0) }}
                </span>
              </span>
            </div>
          </div>

          <div v-if="aiComprehensive.reasoning?.length" class="ai-block">
            <span class="ref-rail-label">关键归因</span>
            <ul class="ai-reasons">
              <li v-for="(reason, i) in aiComprehensive.reasoning.slice(0, 4)" :key="i">
                {{ reason }}
              </li>
            </ul>
          </div>

          <div v-if="aiComprehensive.suggestedActions?.length" class="ai-block">
            <span class="ref-rail-label">建议动作</span>
            <div class="ref-tags">
              <span
                v-for="(action, i) in aiComprehensive.suggestedActions.slice(0, 4)"
                :key="i"
                class="ref-tag ref-tag--outline"
              >
                {{ action }}
              </span>
            </div>
          </div>
        </template>
        <div v-else class="ref-empty">
          <Bot :size="22" aria-hidden="true" />
          <span>AI 服务不可用</span>
          <button type="button" class="ref-link" @click="refreshAiComprehensive">立即重算</button>
        </div>

        <div class="ref-divider"></div>

        <div class="hz-forecast__head">
          <h3 class="hz-forecast__title">
            <TrendingUp :size="15" aria-hidden="true" />时序预测
          </h3>
          <span v-if="aiForecast?.mock" class="ref-count">启发式降级</span>
          <span v-else-if="aiForecast" class="ref-count">{{ aiForecast.model }}</span>
        </div>

        <div v-if="aiForecastLoading" class="ref-empty">
          <Bot :size="22" aria-hidden="true" />预测中
        </div>
        <div v-else-if="aiForecast" class="hz-forecast">
          <div class="hz-forecast__figure">
            <span v-if="latestForecast != null" class="hz-forecast__value">
              {{ latestForecast.toFixed(1) }}<span class="hz-forecast__unit">mm</span>
            </span>
            <span v-else class="hz-forecast__value">—</span>
            <span class="hz-forecast__label">未来 {{ aiForecast.horizon }} 天位移</span>
            <div class="hz-forecast__bar">
              <span
                class="hz-forecast__bar-fill"
                :style="{ width: forecastPercent + '%', background: forecastColor(latestForecast) }"
              ></span>
            </div>
            <span class="ref-count">
              置信度 {{ (aiForecast.confidence * 100).toFixed(0) }}% · metric={{ aiForecast.metric }}
            </span>
          </div>
          <div class="hz-forecast__chart">
            <div v-for="(val, i) in aiForecast.predictions" :key="i" class="hz-forecast__col">
              <span class="hz-forecast__col-value">{{ val.toFixed(1) }}</span>
              <span
                class="hz-forecast__col-bar"
                :style="{ height: (val / forecastMax) * 70 + 'px', background: forecastColor(val) }"
              ></span>
              <span class="hz-forecast__col-day">D{{ i + 1 }}</span>
            </div>
          </div>
        </div>
        <div v-else class="ref-empty">
          <Bot :size="22" aria-hidden="true" />已跳过预测
        </div>
      </section>

      <!-- 历史记录与附件：走列表行 -->
      <section v-if="point || (loading && !point)" class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">历史与附件</h2>
          <span v-if="point" class="ref-count">{{ point.history?.length || 0 }} 条</span>
        </div>

        <HazardDetailSkeleton v-if="loading && !point" section="evidence" />
        <template v-else-if="point">
          <div class="ref-subhead">
            <span>历史记录</span>
            <span class="ref-count">{{ point.history?.length || 0 }} 条</span>
          </div>
          <div v-if="point.history?.length" class="ref-rows">
            <div
              v-for="record in point.history"
              :key="`${record.time}-${record.title}`"
              class="ref-row"
            >
              <span class="ref-row__main">
                <span class="ref-row__title">{{ record.title || "—" }}</span>
                <span class="history-desc">{{ record.desc || "—" }}</span>
              </span>
              <span class="ref-row__meta">{{ record.time || "—" }}</span>
            </div>
          </div>
          <div v-else class="ref-empty">暂无历史记录</div>

          <div class="ref-divider"></div>

          <div class="ref-subhead">
            <span>附件</span>
            <span class="ref-count">{{ point.attachments?.length || 0 }} 个</span>
          </div>
          <div v-if="point.attachments?.length" class="ref-rows">
            <div v-for="file in point.attachments" :key="file.name" class="ref-row">
              <Paperclip :size="14" class="ref-row__clip" aria-hidden="true" />
              <span class="ref-row__main">
                <span class="ref-row__title">{{ file.name || "—" }}</span>
              </span>
              <span class="ref-row__meta">{{ file.size || "—" }}</span>
            </div>
          </div>
          <div v-else class="ref-empty">暂无附件</div>
        </template>
      </section>

      <!-- 关联资源：走可点击列表行 -->
      <section v-if="point" class="ref-panel">
        <div class="ref-panel__head">
          <h2 class="ref-panel__title">关联资源</h2>
          <span class="ref-count">{{ point.linked?.length || 0 }} 项</span>
        </div>
        <div v-if="point.linked?.length" class="ref-rows">
          <RouterLink
            v-for="item in point.linked"
            :key="`${item.type}-${item.label}`"
            :to="item.path"
            class="ref-row ref-row--link"
          >
            <span class="ref-row__main">
              <span class="ref-row__title">{{ item.label }}</span>
              <span class="ref-row__meta">{{ item.type }}</span>
            </span>
            <span class="ref-row__arrow" aria-hidden="true">›</span>
          </RouterLink>
        </div>
        <div v-else class="ref-empty">暂无关联记录</div>
      </section>
    </div>
  </div>

  <!-- 驳回弹窗 -->
  <div v-if="confirmationState.rejectDialog" class="mask" @click.self="confirmationState.rejectDialog = false">
    <div class="modal">
      <h3>驳回 AI 推断</h3>
      <label>驳回原因
        <textarea v-model="confirmationState.rejectReason" placeholder="例如：与现场复核一致、无新增迹象" rows="3"></textarea>
      </label>
      <div class="modal-actions">
        <button class="secondary-btn" @click="confirmationState.rejectDialog = false">取消</button>
        <button class="primary-btn danger" :disabled="confirmationState.loadingReject" @click="rejectItem">
          {{ confirmationState.loadingReject ? '处理中…' : '确认驳回' }}
        </button>
      </div>
    </div>
  </div>

  <!-- 转派弹窗 -->
  <div v-if="confirmationState.transferDialog" class="mask" @click.self="confirmationState.transferDialog = false">
    <div class="modal">
      <h3>转派给专家</h3>
      <label>接收人
        <input v-model="confirmationState.transferTo" placeholder="输入专家姓名或账号" />
      </label>
      <label>转派说明
        <textarea v-model="confirmationState.transferReason" placeholder="例如：需要地质专家判读岩层结构" rows="2"></textarea>
      </label>
      <div class="modal-actions">
        <button class="secondary-btn" @click="confirmationState.transferDialog = false">取消</button>
        <button class="primary-btn" :disabled="confirmationState.loadingTransfer" @click="transferItem">
          {{ confirmationState.loadingTransfer ? '转派中…' : '确认转派' }}
        </button>
      </div>
    </div>
  </div>

  <ConfirmDialog ref="confirmDialogRef" />
</template>

<style scoped>
/* 本页只保留参考版式层无法表达的局部微调；颜色/圆角/阴影一律走 var(--token)。 */

/* 数据未就绪（加载中 / 加载失败）时不渲染身份栏，主区独占整行，避免只剩一排 “—” */
.ref-workspace--solo {
  grid-template-columns: minmax(0, 1fr);
}

/* ═══════════════════════════════════════════════════════════
   页头操作按钮（返回/刷新用 .ref-link，业务动作用描边按钮）
   ═══════════════════════════════════════════════════════════ */
.head-btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 0 var(--space-md);
  font-family: inherit;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
  cursor: pointer;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  transition:
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.head-btn:hover {
  color: var(--color-primary-active);
  background: var(--color-primary-mist);
  border-color: var(--color-primary);
}

.head-btn:focus-visible {
  outline: none;
  box-shadow: var(--shadow-focus);
}

.head-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 页头下方的横幅组：事件时间线 / 确认工作台 / 统一事件号横跨两栏 */
.ref-banners {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  grid-column: 1 / -1;
  min-width: 0;
}

/* 事件时间线子组件自带 margin-bottom，放在 flex 组里会叠成双倍间距 */
.ref-banners :deep(.event-timeline) {
  margin-bottom: 0;
}

/* ═══════════════════════════════════════════════════════════
   人工确认工作台操作条（确认/驳回/转派逻辑原样保留）
   ═══════════════════════════════════════════════════════════ */
.confirmation-ops {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-md);
  align-items: center;
  justify-content: space-between;
  padding: 10px var(--space-md);
  font-size: var(--text-sm);
  background: var(--color-success-bg);
  border: 1px solid color-mix(in srgb, var(--color-success) 40%, transparent);
  border-radius: var(--radius-md);
}

.confirmation-ops-left {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  color: var(--color-success-strong);
}

.confirmation-ops-left strong {
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-success-strong);
}

.confirmation-ops-right {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  align-items: center;
}

.confirmation-badge {
  padding: 2px 10px;
  font-size: var(--text-xs);
  font-weight: var(--font-bold);
  border: 1px solid;
  border-radius: var(--radius-full);
}

.confirmation-badge.待确认 {
  color: var(--color-warning-ink);
  border-color: color-mix(in srgb, var(--color-warning) 45%, transparent);
  background: var(--color-warning-bg);
}

.confirmation-badge.已认领 {
  color: var(--sys-blue-deep);
  border-color: color-mix(in srgb, var(--color-info) 45%, transparent);
  background: var(--color-info-bg);
}

.confirmation-badge.已确认 {
  color: var(--color-success-strong);
  border-color: color-mix(in srgb, var(--color-success) 45%, transparent);
  background: var(--color-success-bg);
}

.confirmation-badge.已驳回 {
  color: var(--color-muted-foreground);
  border-color: var(--color-border);
  background: var(--color-surface-2);
}

.confirmation-badge.已转派 {
  color: var(--color-primary-active);
  border-color: var(--color-border-hover);
  background: var(--color-primary-soft);
}

.assignee-tag {
  padding: 2px 8px;
  font-size: var(--text-xs);
  color: var(--color-success-strong);
  background: color-mix(in srgb, var(--color-success-strong) 10%, transparent);
  border-radius: var(--radius-sm);
}

.ops-btn {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  min-height: 32px;
  padding: 0 12px;
  font-family: inherit;
  font-size: var(--text-sm);
  font-weight: var(--font-medium);
  color: var(--color-foreground);
  cursor: pointer;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  transition:
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.ops-btn:hover {
  color: var(--color-primary-active);
  background: var(--color-primary-mist);
  border-color: var(--color-primary);
}

.ops-btn:focus-visible {
  outline: none;
  box-shadow: var(--shadow-focus);
}

.ops-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ops-btn.primary {
  color: var(--color-on-primary);
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.ops-btn.primary:hover {
  background: var(--color-primary-hover);
  border-color: var(--color-primary-hover);
}

.ops-btn.success {
  color: var(--color-on-primary);
  background: var(--color-success-strong);
  border-color: var(--color-success-strong);
}

.ops-btn.success:hover {
  background: var(--color-success);
  border-color: var(--color-success);
}

.ops-btn.danger {
  color: var(--color-on-primary);
  background: var(--color-destructive-strong);
  border-color: var(--color-destructive-strong);
}

.ops-btn.danger:hover {
  background: var(--color-destructive);
  border-color: var(--color-destructive);
}

/* ═══════════════════════════════════════════════════════════
   统一事件号快速跳转条
   ═══════════════════════════════════════════════════════════ */
.event-overview-banner {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  align-items: center;
  justify-content: space-between;
  padding: 10px var(--space-md);
  background: var(--color-info-bg);
  border: 1px solid color-mix(in srgb, var(--color-info) 40%, transparent);
  border-radius: var(--radius-md);
}

.event-overview-left {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  align-items: center;
  color: var(--sys-blue-deep);
}

.event-overview-label {
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  color: var(--color-muted-foreground);
}

.event-overview-code {
  padding: 3px 8px;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: var(--font-bold);
  color: var(--color-primary-active);
  background: var(--color-primary-soft);
  border-radius: var(--radius-sm);
}

.event-overview-state {
  padding: 2px 8px;
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  color: var(--color-muted-foreground);
  background: var(--color-muted);
  border-radius: var(--radius-full);
}

.event-overview-state[data-state='DETECTED'] {
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.event-overview-state[data-state='CONFIRMING'] {
  color: var(--color-warning-ink);
  background: var(--color-warning-bg);
}

.event-overview-state[data-state='CONFIRMED'] {
  color: var(--sys-blue-deep);
  background: var(--color-info-bg);
}

.event-overview-state[data-state='WARNING_ISSUED'] {
  color: var(--color-destructive-strong);
  background: var(--color-destructive-bg);
}

.event-overview-state[data-state='EMERGENCY_ACTIVE'] {
  color: var(--color-destructive-strong);
  background: var(--color-destructive-bg);
}

.event-overview-state[data-state='CLOSED'] {
  color: var(--color-muted-foreground);
  background: var(--color-muted);
}

.event-overview-state[data-state='REJECTED'] {
  color: var(--color-muted-foreground);
  background: var(--color-surface-2);
}

.event-overview-btn {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  min-height: 32px;
  padding: 0 12px;
  font-family: inherit;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-primary-active);
  cursor: pointer;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  transition:
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.event-overview-btn:hover {
  color: var(--color-on-primary);
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.event-overview-btn:focus-visible {
  outline: none;
  box-shadow: var(--shadow-focus);
}

/* ═══════════════════════════════════════════════════════════
   左栏：长文本字段（辖区/坐标/事件号）不抢数值量级
   ═══════════════════════════════════════════════════════════ */
.ref-identity__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-top: 6px;
}

.ref-identity__no {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
  font-variant-numeric: tabular-nums;
}

.ref-rail-stat__value--text {
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  line-height: 1.35;
  overflow-wrap: anywhere;
  white-space: normal;
}

.ref-rail-stat__value--tag {
  display: flex;
  align-items: center;
  min-height: 26px;
}

/* 摘要条状态文本不按 30px 数值排版 */
.ref-summary__value--text {
  font-size: var(--text-2xl);
  line-height: 1.2;
}

/* ═══════════════════════════════════════════════════════════
   基础信息：编辑态输入控件（沿用原 form 字段）
   ═══════════════════════════════════════════════════════════ */
.ref-tile__input {
  width: 100%;
  min-width: 0;
  padding: 6px 8px;
  font-family: inherit;
  font-size: var(--text-lg);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.ref-tile__input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.ref-tile__value--text {
  font-size: var(--text-xl);
}

.ref-row__value--text {
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
}

.ref-row__clip {
  flex-shrink: 0;
  color: var(--c-text-3-ink);
}

/* 行标题带图标时用 flex 排列：全局 svg 是块级元素，直接内联会被挤成两行 */
.row-label {
  display: inline-flex;
  gap: 6px;
  align-items: center;
}

.row-label__icon {
  flex-shrink: 0;
  color: var(--c-text-3-ink);
}

.field-pair {
  display: inline-flex;
  flex-shrink: 0;
  gap: var(--space-sm);
  align-items: center;
}

.inline-input {
  width: 96px;
  padding: 5px 8px;
  font-family: inherit;
  font-size: var(--text-sm);
  color: var(--color-foreground);
  background: var(--color-background);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.inline-input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.row-select {
  min-height: 32px;
  padding: 0 10px;
  font-family: inherit;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
  background: var(--color-background);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.row-select:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.load-error {
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
}

.cesium-note {
  padding: 10px var(--space-md);
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.6;
  color: var(--color-muted-foreground);
  background: var(--color-surface-1);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);
}

/* ═══════════════════════════════════════════════════════════
   面板工具区：立即重算（PermissionButton 皮肤收敛）
   ═══════════════════════════════════════════════════════════ */
.ref-panel__tools :deep(.ios-btn) {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 34px;
  padding: 0 var(--space-md);
  font-family: inherit;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
  cursor: pointer;
  background: var(--color-surface-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  transition:
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.ref-panel__tools :deep(.ios-btn:hover) {
  color: var(--color-primary-active);
  background: var(--color-primary-mist);
  border-color: var(--color-primary);
}

.ref-panel__tools :deep(.ios-btn:focus-visible) {
  outline: none;
  box-shadow: var(--shadow-focus);
}

.ref-panel__tools :deep(.ios-btn:disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}

/* ═══════════════════════════════════════════════════════════
   AI 综合研判：风险环 + 维度格 + 归因 / 建议
   ═══════════════════════════════════════════════════════════ */
.risk {
  display: flex;
  gap: var(--space-lg);
  align-items: center;
}

.risk__ring {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 96px;
  height: 96px;
  border: 4px solid var(--risk-color);
  border-radius: var(--radius-full);
}

.risk__score {
  font-size: var(--text-3xl);
  font-weight: var(--font-bold);
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--color-foreground);
}

.risk__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-sm);
  min-width: 0;
}

.risk__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  align-items: center;
  justify-content: space-between;
}

.risk__tag {
  color: var(--risk-color);
}

.risk__bar {
  height: 8px;
  overflow: hidden;
  background: var(--color-muted);
  border-radius: var(--radius-full);
}

.risk__bar-fill {
  display: block;
  height: 100%;
  background: var(--risk-color);
  border-radius: var(--radius-full);
  transition: width var(--duration-slow) var(--ease-out);
}

.risk--orange {
  --risk-color: var(--color-destructive-strong);
}

.risk--yellow {
  --risk-color: var(--color-warning-ink);
}

.risk--blue {
  --risk-color: var(--sys-blue-deep);
}

.risk--teal {
  --risk-color: var(--color-success-strong);
}

.ai-dims {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-sm);
}

.ai-dim {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  min-width: 0;
  padding: var(--space-md);
  background: var(--color-surface-1);
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-border);
  border-radius: var(--radius-lg);
}

.ai-dim--orange {
  border-left-color: var(--color-destructive-strong);
}

.ai-dim--yellow {
  border-left-color: var(--color-warning-strong);
}

.ai-dim--blue {
  border-left-color: var(--sys-blue-deep);
}

.ai-dim--teal {
  border-left-color: var(--color-success-strong);
}

.ai-dim__label {
  overflow: hidden;
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-dim__value {
  display: flex;
  gap: 6px;
  align-items: baseline;
  font-size: var(--text-xl);
  font-weight: var(--font-bold);
  font-variant-numeric: tabular-nums;
  color: var(--color-foreground);
}

.ai-dim__score {
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-muted-foreground);
}

.ai-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}

.ai-reasons {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.ai-reasons li {
  position: relative;
  padding-left: 14px;
  font-size: var(--text-sm);
  line-height: 1.6;
  color: var(--color-foreground);
}

.ai-reasons li::before {
  position: absolute;
  top: 0.6em;
  left: 0;
  width: 6px;
  height: 6px;
  content: '';
  background: var(--color-primary);
  border-radius: var(--radius-full);
}

/* ═══════════════════════════════════════════════════════════
   时序预测：大数值 + 柱状序列
   ═══════════════════════════════════════════════════════════ */
.hz-forecast__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  align-items: center;
  justify-content: space-between;
}

.hz-forecast__title {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--font-bold);
  color: var(--color-foreground);
}

.hz-forecast {
  display: flex;
  gap: var(--space-lg);
  align-items: flex-start;
}

.hz-forecast__figure {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 4px;
  min-width: 132px;
}

.hz-forecast__value {
  font-size: var(--text-3xl);
  font-weight: var(--font-bold);
  font-variant-numeric: tabular-nums;
  line-height: 1.05;
  color: var(--color-foreground);
}

.hz-forecast__unit {
  margin-left: 3px;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-muted-foreground);
}

.hz-forecast__label {
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
}

.hz-forecast__bar {
  height: 6px;
  margin-top: 4px;
  overflow: hidden;
  background: var(--color-muted);
  border-radius: var(--radius-full);
}

.hz-forecast__bar-fill {
  display: block;
  height: 100%;
  background: var(--color-primary);
  border-radius: var(--radius-full);
  transition: width var(--duration-slow) var(--ease-out);
}

.hz-forecast__chart {
  display: flex;
  flex: 1 1 auto;
  gap: 6px;
  align-items: flex-end;
  min-width: 0;
}

.hz-forecast__col {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
}

.hz-forecast__col-value {
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.hz-forecast__col-bar {
  width: 100%;
  min-height: 3px;
  background: var(--color-primary);
  border-radius: var(--radius-xs) var(--radius-xs) 0 0;
}

.hz-forecast__col-day {
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
  white-space: nowrap;
}

/* ═══════════════════════════════════════════════════════════
   历史与附件：子标题 + 可换行描述
   ═══════════════════════════════════════════════════════════ */
.ref-subhead {
  display: flex;
  gap: var(--space-sm);
  align-items: center;
  justify-content: space-between;
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
}

.history-desc {
  font-size: var(--text-xs);
  line-height: 1.55;
  color: var(--color-muted-foreground);
  white-space: normal;
  overflow-wrap: anywhere;
}

/* ═══════════════════════════════════════════════════════════
   弹窗（驳回 / 转派，原逻辑与文案不变）
   ═══════════════════════════════════════════════════════════ */
.mask {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--c-overlay);
}

.modal {
  width: min(480px, 92vw);
  padding: var(--space-lg);
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-xl);
}

.modal h3 {
  margin: 0 0 var(--space-sm);
  font-size: var(--text-lg);
  font-weight: var(--font-bold);
  color: var(--color-foreground);
}

.modal label {
  display: block;
  margin-bottom: 10px;
  font-size: var(--text-sm);
  font-weight: var(--font-medium);
  color: var(--color-foreground);
}

.modal label textarea,
.modal label input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  margin-top: var(--space-xs);
  font-family: inherit;
  font-size: var(--text-base);
  color: var(--color-foreground);
  background: var(--color-background);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.modal label textarea:focus,
.modal label input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.modal-actions {
  display: flex;
  gap: var(--space-sm);
  justify-content: flex-end;
  margin-top: var(--space-md);
}

/* 驳回是破坏性动作：全局 .primary-btn 没有 danger 变体，这里补上语义色 */
.modal-actions .primary-btn.danger {
  color: var(--color-on-primary);
  background: var(--color-destructive-strong);
  border-color: var(--color-destructive-strong);
  box-shadow: none;
}

.modal-actions .primary-btn.danger:hover {
  background: var(--color-destructive);
  border-color: var(--color-destructive);
}

/* ═══════════════════════════════════════════════════════════
   响应式
   ═══════════════════════════════════════════════════════════ */
@media (width <= 1180px) {
  .ai-dims {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (width <= 900px) {
  .hz-forecast {
    flex-direction: column;
  }

  .hz-forecast__chart {
    width: 100%;
  }

  .ref-summary__value--text {
    font-size: var(--text-xl);
  }
}

@media (width <= 640px) {
  .ai-dims {
    grid-template-columns: minmax(0, 1fr);
  }

  .risk {
    align-items: flex-start;
  }

  .confirmation-ops,
  .event-overview-banner {
    align-items: flex-start;
  }

  .field-pair {
    flex-wrap: wrap;
  }

  .head-btn {
    flex: 1 1 auto;
  }
}
</style>
