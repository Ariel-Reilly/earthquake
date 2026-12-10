<script setup>
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  Bell,
  FileText,
  GitBranch,
  History,
  Layers,
  MapPin,
  Megaphone,
  MessageSquare,
  PencilLine,
  Save,
  ShieldCheck,
  Paperclip,
  Bot,
  Brain,
  AlertCircle,
  CheckCircle2,
  Send,
  Truck,
  User,
  XCircle,
  Zap,
} from "lucide-vue-next";
import PermissionButton from "../../components/PermissionButton.vue";
import WarningDeliveryTab from "../../components/WarningDeliveryTab.vue";
import WarningAnalysisDetail from "../../components/warning/WarningAnalysisDetail.vue";
import { dashboardApi } from "../../services/dashboardApi";
import { formatTimelineTime, formatWarningTime } from "../../utils/warningTime";
import { aiApi } from "../../services/aiApi";
import { useAiContext } from "../../composables/useAiContext";
import { useEscapeClose } from "../../composables/useEscapeClose";
import { invalidateRequestCache } from "../../api/cacheControl";

const emit = defineEmits(["notify"]);

const route = useRoute();
const router = useRouter();
const warning = ref(null);
const loading = ref(true);
const notFound = ref(false);
const editMode = ref(false);
const form = ref({});
const aiRisk = ref(null);
const aiRiskLoading = ref(false);
const activeTab = ref("overview");
const deliveryStats = ref({ delivered: 0, shouldDeliver: 0 });
const isResolved = ref(false);

const { setAiContext, clearAiContext } = useAiContext();

// 计算派发确认的警告状态（送达率未达 100% 时显示红点）
const deliveryWarning = computed(() => {
  if (deliveryStats.value.shouldDeliver === 0) return false;
  const rate = (deliveryStats.value.delivered / deliveryStats.value.shouldDeliver) * 100;
  return rate < 100;
});

/**
 * 处置时间轴的节点类型定义。
 *
 * tone 决定圆点的语义色，与 tokens.css 的语义色板一一对应；
 * icon 则提供颜色之外的第二重识别通道 —— 12px 的圆点仅靠色相区分
 * 「发布(深绿)」与「派发(亮绿)」并不可靠，形状能兜底。
 */
const TIMELINE_NODE_META = {
  publish: { icon: Megaphone, tone: "primary" },
  approve: { icon: CheckCircle2, tone: "info" },
  dispatch: { icon: Truck, tone: "success" },
  feedback: { icon: MessageSquare, tone: "neutral" },
  close: { icon: XCircle, tone: "destructive" },
};

/**
 * 把预警的状态流转拍平成时间轴节点。
 *
 * 收敛到 computed 后，模板只负责渲染，条件判断集中在一处；
 * 同时天然产出「空列表」状态，模板据此落到空状态而不是留白。
 *
 * @returns {Array<{key: string, title: string, time: string, desc: string, operator?: string, tag?: object, icon: object, tone: string}>}
 */
const timelineItems = computed(() => {
  const w = warning.value;
  if (!w) return [];

  const history = w.history || [];
  // 预警没有发布时间、没有历史反馈、状态还停在待确认 —— 说明确实什么都没发生过
  if (!w.time && !w.triggeredAt && history.length === 0 && w.status === "待确认") return [];

  const items = [
    {
      key: "publish",
      type: "publish",
      title: "预警发布",
      // 与右侧「触发时间」同源：triggeredAt 绝对时刻按浏览器本地时区格式化
      time: formatWarningTime(w),
      desc: w.title,
      operator: `发布者: ${w.publisher || "系统"}`,
    },
  ];

  if (w.status !== "待确认") {
    items.push({
      key: "approve",
      type: "approve",
      title: "预警已确认",
      time: formatTimelineTime(w.confirmedAt, "已确认"),
      desc: "用户已确认该预警",
      operator: `确认人: ${w.confirmedBy || "未知"}`,
    });
  }

  if (["已派发", "处理中", "已解除", "已关闭"].includes(w.status)) {
    items.push({
      key: "dispatch",
      type: "dispatch",
      title: "资源派发",
      time: formatTimelineTime(w.dispatchedAt, "已派发"),
      desc: "已派发对应等级的应急资源",
      operator: `派发人: ${w.dispatchedBy || "系统"}`,
      // 橙/红级别会同步触发应急响应。用标签单独标出，而不是塞进正文句子
      tag: /橙|红/.test(String(w.level))
        ? { text: "触发应急响应", icon: Zap, tone: "warning" }
        : null,
    });
  }

  history.forEach((record, index) => {
    items.push({
      key: `history-${index}`,
      type: "feedback",
      title: record.title || "处理反馈",
      // 历史记录若带 triggeredAt 则本地化；否则沿用已有展示串 / ISO
      time: formatTimelineTime(record.triggeredAt ? record : record.time),
      desc: record.desc,
    });
  });

  if (w.status === "已关闭" || w.status === "已解除") {
    items.push({
      key: "close",
      type: "close",
      title: "预警关闭",
      time: formatTimelineTime(w.closedAt, "已关闭"),
      desc: w.closeReason || "预警已关闭",
      operator: `关闭人: ${w.closedBy || "系统"}`,
    });
  }

  return items.map((item) => ({ ...item, ...TIMELINE_NODE_META[item.type] }));
});

async function loadData() {
  loading.value = true;
  notFound.value = false;
  try {
    // 详情与送达统计互不依赖（后者只需要路由参数），并发发出：
    // 首屏等待从"详情 + 统计串行往返之和"降为"两者中最慢的一个"。
    const [detailResult, deliveryResult] = await Promise.allSettled([
      dashboardApi.getWarningDetail(route.params.id),
      dashboardApi.getDeliverySummary(route.params.id),
    ]);
    if (detailResult.status === "rejected") throw detailResult.reason;
    const data = detailResult.value;
    warning.value = data.item ?? data;
    isResolved.value = warning.value?.status === "已解除" || warning.value?.status === "已关闭";

    form.value = {
      title: warning.value.title,
      level: warning.value.level,
      status: warning.value.status,
    };

    setAiContext({
      contextType: 'warning',
      contextId: warning.value.warningId || route.params.id,
      title: warning.value.title || `预警 ${warning.value.warningId}`,
      metadata: {
        level: warning.value.level,
        status: warning.value.status,
        hazardCode: warning.value.hazardCode,
      },
    });

    if (deliveryResult.status === "fulfilled") {
      const stats = deliveryResult.value;
      deliveryStats.value = {
        delivered: stats?.delivered ?? 0,
        shouldDeliver: stats?.shouldDeliver ?? 0,
      };
    } else {
      // 送达统计失败不阻塞详情：保留原有"统计未知按 0 处理"的降级语义
      deliveryStats.value = { delivered: 0, shouldDeliver: 0 };
    }

    loading.value = false;
    // AI 融合风险是慢接口：不阻塞首屏，主数据先上屏，后到再补
    loadAiRisk();
  } catch (error) {
    notFound.value = true;
    loading.value = false;
  }
}

async function loadAiRisk() {
  const hazardCode = warning.value?.hazardCode;
  if (!hazardCode) return;
  aiRiskLoading.value = true;
  try {
    aiRisk.value = await aiApi.fusionRiskAuto(hazardCode);
  } catch (_e) {
    aiRisk.value = null;
  } finally {
    aiRiskLoading.value = false;
  }
}

/** 预警等级 → 色点/徽标色调（只负责取 tokens.css 语义色，不写死 hex） */
const levelTone = computed(() => {
  const level = String(warning.value?.level || "");
  if (level.includes("红")) return "red";
  if (level.includes("橙")) return "orange";
  if (level.includes("黄")) return "yellow";
  if (level.includes("蓝")) return "blue";
  return "neutral";
});

/** 红/橙等级用亮色胶囊强调，其余保持中性 */
const levelTagBright = computed(
  () => levelTone.value === "red" || levelTone.value === "orange",
);

/** AI 风险等级 → 视觉色调（只换配色，不改判定） */
const riskTone = computed(() => {
  const map = {
    CRITICAL: "critical",
    HIGH: "high",
    MEDIUM: "medium",
    LOW: "low",
  };
  return map[String(aiRisk.value?.risk_level || "").toUpperCase()] || "neutral";
});

/** 与列表页一致的「确认预警」入口条件 */
const canConfirm = computed(() =>
  ["待确认", "已确认"].includes(String(warning.value?.status || "")),
);

/** 送达率：没有应送达对象时为 null（显示 “—”），不要用 0% 冒充真实结果 */
const deliveryRate = computed(() => {
  if (deliveryStats.value.shouldDeliver === 0) return null;
  return Math.round(
    (deliveryStats.value.delivered / deliveryStats.value.shouldDeliver) * 100,
  );
});

function riskLevelLabel(level) {
  const map = {
    CRITICAL: "极端",
    HIGH: "高风险",
    MEDIUM: "中风险",
    LOW: "低风险",
  };
  return map[String(level || "").toUpperCase()] || level || "未知";
}

async function saveDetail() {
  if (!warning.value) return;
  const result = await dashboardApi.updateWarning(warning.value.id, {
    ...form.value,
  });
  warning.value = { ...warning.value, ...result };
  editMode.value = false;
}

async function refreshDetail() {
  // 主动刷新必须绕过 SWR 缓存，否则 30s 内会直接回放旧数据
  invalidateRequestCache("/warnings");
  await loadData();
}

async function handleDeliveryRefresh() {
  invalidateRequestCache("/warnings");
  await loadData();
}

/* ===================== 处置动作：确认 / 派发 / 关闭 =====================
 * 详情页此前只有「编辑详情」，确认与派发必须在列表页做，用户要处置就得退回列表；
 * 而退回列表会重新 loadData 并把选中项重置为第一条，操作上下文直接丢失。
 * 这里把列表页的三个动作原样搬到详情页：接口、权限码、按钮样式全部复用，
 * 结果就地合并进当前 warning，不跳转、不刷新页面。
 */

/** 正在进行中的动作，用于防重复点击（null 表示空闲） */
const actionLoading = ref(null);

/** 关闭预警的原因弹窗（关闭必须记录原因，与列表页口径一致） */
const closeDialog = ref({ open: false, reason: "", error: "", saving: false });

const CLOSE_REASON_PRESETS = [
  "现场处置完成，险情解除",
  "风险已降至关注级以下",
  "已完成应急闭环，事件终止",
  "其他（请手动输入原因）",
];

/**
 * 把动作接口的返回值合并进当前详情，并同步派生状态。
 *
 * 不能直接 loadData()：那会把 activeTab、编辑态、AI 评分一起重置，
 * 用户视线被强行拽回顶部。这里只就地打补丁。
 *
 * @param {object} result - 接口返回的 WarningDto
 * @returns {void}
 */
function applyUpdated(result) {
  if (!result || typeof result !== "object") return;
  warning.value = { ...warning.value, ...result };
  isResolved.value =
    warning.value?.status === "已解除" || warning.value?.status === "已关闭";
  form.value = {
    ...form.value,
    title: warning.value.title,
    level: warning.value.level,
    status: warning.value.status,
  };
}

async function handleConfirm() {
  if (!warning.value || actionLoading.value) return;
  actionLoading.value = "confirm";
  try {
    const result = await dashboardApi.confirmWarning(warning.value.id);
    applyUpdated(result);
    emit("notify", `已确认：${warning.value.title}`);
  } catch (error) {
    emit("notify", error instanceof Error ? error.message : "确认失败");
  } finally {
    actionLoading.value = null;
  }
}

async function handleDispatch() {
  if (!warning.value || actionLoading.value) return;
  actionLoading.value = "dispatch";
  try {
    const result = await dashboardApi.dispatchWarning(warning.value.id);
    applyUpdated(result);
    // 与列表页保持同一话术：橙色及以上派发后按等级启动应急响应
    const escalated = /橙|红/.test(String(result?.level ?? warning.value.level ?? ""));
    emit(
      "notify",
      escalated
        ? `已派发：${warning.value.title}，并按等级自动启动应急响应`
        : `已派发：${warning.value.title}，按等级采取加密巡查`,
    );
  } catch (error) {
    emit("notify", error instanceof Error ? error.message : "派发失败");
  } finally {
    actionLoading.value = null;
  }
}

function openCloseDialog() {
  closeDialog.value = { open: true, reason: "", error: "", saving: false };
}

function cancelCloseDialog() {
  if (closeDialog.value.saving) return;
  closeDialog.value.open = false;
}

function applyClosePreset(preset) {
  closeDialog.value.reason = preset === "其他（请手动输入原因）" ? "" : preset;
  closeDialog.value.error = "";
}

async function submitClose() {
  if (!warning.value || closeDialog.value.saving) return;
  const reason = closeDialog.value.reason.trim();
  if (!reason) {
    closeDialog.value.error = "请输入关闭原因";
    return;
  }
  closeDialog.value.saving = true;
  closeDialog.value.error = "";
  try {
    const result = await dashboardApi.closeWarning(warning.value.id, { reason });
    applyUpdated(result);
    // 后端未回传 closeReason 时用输入值兜底回显
    if (!warning.value.closeReason) {
      warning.value = { ...warning.value, closeReason: reason };
    }
    closeDialog.value.open = false;
    emit("notify", `已关闭：${warning.value.title}`);
  } catch (error) {
    closeDialog.value.error =
      error instanceof Error ? error.message : "关闭失败";
  } finally {
    closeDialog.value.saving = false;
  }
}

useEscapeClose(cancelCloseDialog, computed(() => closeDialog.value.open));

watch(() => route.query.tab, (newTab) => {
  if (!newTab) {
    activeTab.value = "overview";
    return;
  }
  if (!warning.value) {
    activeTab.value = "overview";
    return;
  }
  if (["overview", "analysis", "delivery", "timeline"].includes(newTab)) {
    activeTab.value = newTab;
  }
}, { immediate: true });

watch(() => warning.value, (newWarning) => {
  if (newWarning && route.query.tab && ["overview", "analysis", "delivery", "timeline"].includes(route.query.tab)) {
    activeTab.value = route.query.tab;
  }
});

onMounted(loadData);

onBeforeUnmount(() => {
  clearAiContext();
});
</script>

<style scoped>
/* 本页只保留参考版式层无法表达的局部微调；颜色/圆角/阴影一律走 var(--token)。 */

/* ═══════════════════════════════════════════════════════════
   错误/空状态
   ═══════════════════════════════════════════════════════════ */
.error-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  align-items: center;
  padding: var(--space-2xl);
  color: var(--color-destructive-strong);
  text-align: center;
  background: var(--color-destructive-bg);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-lg);
}

.error-block strong {
  font-size: var(--text-lg);
}

.error-block p {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-destructive-strong);
}

/* ═══════════════════════════════════════════════════════════
   左栏：等级色点 + 身份元信息
   ═══════════════════════════════════════════════════════════ */
.level-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  background: var(--color-tertiary);
  border-radius: var(--radius-full);
}

.level-dot--red {
  background: var(--color-destructive-strong);
}

.level-dot--orange {
  background: var(--color-warning-strong);
}

.level-dot--yellow {
  background: var(--color-warning-ink);
}

.level-dot--blue {
  background: var(--color-info);
}

.level-dot--neutral {
  background: var(--color-tertiary);
}

.ref-avatar--red {
  color: var(--color-destructive-strong);
  background: var(--color-destructive-bg);
}

.ref-avatar--orange {
  color: var(--color-warning-ink);
  background: var(--color-warning-bg);
}

.ref-avatar--yellow {
  color: var(--color-warning-ink);
  background: var(--color-warning-bg);
}

.ref-avatar--blue {
  color: var(--color-info);
  background: var(--color-info-bg);
}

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

/* 长文本字段（点位/时间/隐患编号）不抢数值量级，避免换行断字 */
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

/* ═══════════════════════════════════════════════════════════
   右栏：摘要条内主 CTA（PermissionButton 皮肤已收敛到 reference-patterns.css）
   ═══════════════════════════════════════════════════════════ */
.ref-summary__value--text {
  font-size: var(--text-2xl);
  line-height: 1.2;
}

/* ═══════════════════════════════════════════════════════════
   面板工具区：编辑 / 保存（沿用原 PermissionButton 权限码）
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
  color: var(--color-on-bright);
  cursor: pointer;
  background: var(--color-bright);
  border: 0;
  border-radius: var(--radius-md);
}

.ref-panel__tools :deep(.ios-btn:hover) {
  background: var(--color-bright-hover);
}

.ref-panel__tools :deep(.ios-btn:focus-visible) {
  outline: none;
  box-shadow: var(--shadow-focus);
}

/* ═══════════════════════════════════════════════════════════
   Tab 红点（保留原有「送达率未达 100%」提示）
   ═══════════════════════════════════════════════════════════ */
.tab-warning {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  font-size: 10px;
  font-weight: var(--font-bold);
  color: var(--color-card);
  background: var(--color-destructive-strong);
  border-radius: var(--radius-full);
}

/* ═══════════════════════════════════════════════════════════
   字段瓦片：编辑态控件 + 长文本数值
   ═══════════════════════════════════════════════════════════ */
.ref-tile__select {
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

.ref-tile__select:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.ref-tile__value--text {
  font-size: var(--text-xl);
}

/* 预警描述：字段名 + 正文，编辑态换成 textarea（口径与原「预警描述」一致） */
.ref-desc {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding-top: var(--space-md);
  border-top: 1px solid var(--color-border);
}

.ref-desc__label {
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  letter-spacing: 0.06em;
  color: var(--color-muted-foreground);
}

.ref-desc__text {
  margin: 0;
  font-size: var(--text-base);
  line-height: 1.6;
  color: var(--color-foreground);
}

.ref-desc__input {
  width: 100%;
  padding: var(--space-sm) var(--space-md);
  font-family: inherit;
  font-size: var(--text-base);
  line-height: 1.6;
  color: var(--color-foreground);
  resize: vertical;
  background: var(--color-background);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.ref-desc__input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

/* ═══════════════════════════════════════════════════════════
   AI 融合风险评分：环 + 条 + 标签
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
  color: var(--risk-color);
  border: 4px solid var(--risk-color);
  border-radius: var(--radius-full);
}

.risk__score {
  font-size: var(--text-3xl);
  font-weight: var(--font-bold);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.risk__unit {
  margin-left: 1px;
  font-size: 0.5em;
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
  background: var(--risk-bg);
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

.risk--critical {
  --risk-color: var(--color-destructive-strong);
  --risk-bg: var(--color-destructive-bg);
}

.risk--high {
  --risk-color: var(--color-warning-ink);
  --risk-bg: var(--color-warning-bg);
}

.risk--medium {
  --risk-color: var(--color-warning-strong);
  --risk-bg: var(--color-warning-bg);
}

.risk--low {
  --risk-color: var(--color-success-strong);
  --risk-bg: var(--color-success-bg);
}

.risk--neutral {
  --risk-color: var(--c-text-3-ink);
  --risk-bg: var(--color-muted);
}

/* ═══════════════════════════════════════════════════════════
   建议 / 送达：子标题 + 送达率条
   ═══════════════════════════════════════════════════════════ */
.ref-subhead {
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
}

.ref-row__unit {
  margin-left: 2px;
  font-size: var(--text-sm);
  font-weight: var(--font-medium);
  color: var(--color-muted-foreground);
}

.ref-row__clip {
  flex-shrink: 0;
  color: var(--c-text-3-ink);
}

.ref-row__arrow {
  flex-shrink: 0;
  font-size: var(--text-lg);
  line-height: 1;
  color: var(--c-text-3-ink);
}

.delivery {
  display: flex;
  gap: var(--space-lg);
  align-items: center;
}

.delivery__figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex-shrink: 0;
}

.delivery__value {
  font-size: var(--text-3xl);
  font-weight: var(--font-bold);
  font-variant-numeric: tabular-nums;
  line-height: 1.05;
  color: var(--color-foreground);
}

.delivery__unit {
  margin-left: 2px;
  font-size: var(--text-sm);
  font-weight: var(--font-semibold);
  color: var(--color-muted-foreground);
}

.delivery__label {
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
}

.delivery__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-sm);
  min-width: 0;
}

.delivery__bar {
  height: 8px;
  overflow: hidden;
  background: var(--color-muted);
  border-radius: var(--radius-full);
}

.delivery__bar-fill {
  display: block;
  height: 100%;
  background: var(--color-success-strong);
  border-radius: var(--radius-full);
  transition: width var(--duration-slow) var(--ease-out);
}

.delivery__meta {
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
  font-variant-numeric: tabular-nums;
}

/* ═══════════════════════════════════════════════════════════
   处置操作：完整保留三个 PermissionButton（权限码不变）
   ═══════════════════════════════════════════════════════════ */
.ref-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
}

.ref-action {
  flex: 1 1 200px;
  min-width: 0;
}

.ref-action :deep(.ios-btn) {
  display: inline-flex;
  gap: var(--space-sm);
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 44px;
  padding: 0 var(--space-lg);
  font-family: inherit;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
  cursor: pointer;
  background: var(--color-surface-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.ref-action :deep(.ios-btn:hover) {
  color: var(--color-primary-active);
  background: var(--color-primary-mist);
  border-color: var(--color-primary);
}

.ref-action :deep(.ios-btn:focus-visible) {
  outline: none;
  box-shadow: var(--shadow-focus);
}

.ref-action--danger :deep(.ios-btn) {
  color: var(--color-destructive-strong);
  background: var(--color-destructive-bg);
  border-color: var(--color-destructive);
}

.ref-actions-empty {
  display: flex;
  align-items: center;
}

/* ═══════════════════════════════════════════════════════════
   处置时间轴
   轨道几何：圆点直径 26px，中心落在 x=13px；
   连接线宽 2px，需 left:12px 才能与圆点严格同心。
   ═══════════════════════════════════════════════════════════ */
.timeline-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: 0;
  margin: 0;
  list-style: none;
}

.timeline-item {
  position: relative;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: var(--space-md);
  align-items: start;
}

/* 连接线：从本节点圆点下沿延伸到下一节点圆点上沿 */
.timeline-item::before {
  position: absolute;
  top: 26px;
  bottom: calc(var(--space-md) * -1);
  left: 12px;
  width: 2px;
  content: "";
  background: var(--color-border);
}

.timeline-item:last-child::before {
  display: none;
}

/* 圆点：语义色浅底 + 同色描边 + 同色图标。
   12px 图标属于非文本图形，需要 ≥3:1 对比度，
   因此取 -strong / accent 等加深变体而非浅莫兰迪原色。 */
.timeline-marker {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  color: var(--color-muted-foreground);
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);

  /* 白色描边环：圆点底色是半透明的，不加这圈会把连接线透出来 */
  box-shadow: 0 0 0 3px var(--color-card);
}

.timeline-marker.tone-primary {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
}

.timeline-marker.tone-info {
  color: var(--color-accent);
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
}

.timeline-marker.tone-success {
  color: var(--color-success-strong);
  background: var(--color-success-bg);
  border-color: var(--color-success-strong);
}

.timeline-marker.tone-neutral {
  color: var(--color-muted-foreground);
  background: var(--color-muted);
  border-color: var(--color-border-hover);
}

.timeline-marker.tone-destructive {
  color: var(--color-destructive-strong);
  background: var(--color-destructive-bg);
  border-color: var(--color-destructive-strong);
}

/* 内容卡片：极浅底 + 细边框，避免文字直接浮在白板上 */
.timeline-card {
  position: relative;
  padding: var(--space-md) var(--space-lg);
  background: var(--color-surface-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  transition:
    box-shadow var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    transform var(--duration-fast) var(--ease-out);
}

/* 悬停只做极轻微抬升：静态的边框变化同时给出反馈，不依赖动画单通道 */
.timeline-card:hover {
  border-color: var(--color-border-hover);
  box-shadow: var(--shadow-sm);
  transform: translateY(-1px);
}

.timeline-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-md);
  margin-bottom: var(--space-xs);
}

.timeline-title {
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
}

.timeline-time {
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);

  /* 时间戳等宽，避免数值跳动导致行宽抖动 */
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.timeline-desc {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-muted-foreground);
}

/* 操作人：与描述同色但更小，用字号而不是低对比度灰色区分层级 */
.timeline-operator {
  display: flex;
  gap: var(--space-xs);
  align-items: center;
  margin: var(--space-xs) 0 0;
  font-size: var(--text-xs);
  color: var(--color-muted-foreground);
}

.timeline-operator svg {
  flex-shrink: 0;
  color: var(--c-text-3-ink);
}

/* 应急响应标签：米色底 + 深色文字，保证小字号也满足 AA 对比度 */
.timeline-tag {
  display: inline-flex;
  gap: 3px;
  align-items: center;
  padding: 0 var(--space-sm);
  margin-left: var(--space-sm);
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  color: var(--color-foreground);
  white-space: nowrap;
  vertical-align: 1px;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-strong);
  border-radius: var(--radius-sm);
}

/* ═══════════════════════════════════════════════════════════
   时间轴空状态
   ═══════════════════════════════════════════════════════════ */
.timeline-empty {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  align-items: center;
  justify-content: center;
  padding: var(--space-2xl) var(--space-lg);
  text-align: center;
}

.timeline-empty-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  margin-bottom: var(--space-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  border-radius: var(--radius-full);
}

.timeline-empty-title {
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-foreground);
}

/* ═══════════════════════════════════════════════════════════
   响应式
   ═══════════════════════════════════════════════════════════ */

/* 平板/小屏：Tab 收窄并隐藏图标，避免中文标签折成三行 */
@media (width <= 1080px) {
  .ref-tab {
    gap: 4px;
    padding: 0 var(--space-sm);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .ref-tab :deep(svg) {
    display: none;
  }

  .ref-rail-stat__value--text {
    font-size: var(--text-sm);
  }
}

@media (width <= 900px) {
  .ref-summary__value {
    font-size: var(--text-2xl);
  }
}

@media (width <= 640px) {
  .risk {
    align-items: flex-start;
  }

  .delivery {
    align-items: flex-start;
  }

  .ref-action {
    flex: 1 1 100%;
  }

  .timeline-item {
    gap: var(--space-sm);
  }

  .timeline-card {
    padding: var(--space-md);
  }
}
</style>

<template>
  <div>
    <div v-if="loading" class="ref-empty">加载中</div>
    <div v-else-if="notFound" class="error-block">
      <AlertCircle :size="20" />
      <strong>预警不存在</strong>
      <p>该预警可能已删除或您没有访问权限。</p>
      <button class="secondary-btn" @click="router.back()">
        <ArrowLeft :size="14" />返回
      </button>
    </div>
    <template v-else-if="warning">
      <div class="ref-workspace">
        <header class="ref-pagehead">
          <h1 class="ref-pagehead__title">预警详情</h1>
          <div class="ref-pagehead__tools">
            <button type="button" class="ref-link" @click="router.back()">
              <ArrowLeft :size="13" aria-hidden="true" />返回
            </button>
            <button type="button" class="ref-link" @click="refreshDetail">
              <History :size="13" aria-hidden="true" />刷新
            </button>
          </div>
        </header>

        <!-- ═══ 左：身份栏（等级 / 标题 / 编号 / 关键指标）═══ -->
        <aside class="ref-rail" aria-label="预警身份与关键指标">
          <div class="ref-identity">
            <span class="ref-avatar" :class="`ref-avatar--${levelTone}`">
              <ShieldCheck :size="22" aria-hidden="true" />
            </span>
            <div class="ref-identity__copy">
              <div class="ref-identity__name" :title="warning.title || ''">
                {{ warning.title || "未命名预警" }}
              </div>
              <div class="ref-identity__meta">
                <span class="level-dot" :class="`level-dot--${levelTone}`" aria-hidden="true"></span>
                <span class="ref-tag" :class="{ 'ref-tag--bright': levelTagBright }">
                  {{ warning.level || "—" }}
                </span>
                <span class="ref-identity__no">{{
                  warning.bizNo || warning.warningId || warning.id || "—"
                }}</span>
              </div>
            </div>
          </div>

          <div class="ref-rule"></div>

          <div class="ref-rail-pair">
            <div class="ref-rail-stat">
              <span class="ref-rail-stat__value ref-rail-stat__value--text" :title="warning.point || ''">
                {{ warning.point || "—" }}
              </span>
              <span class="ref-rail-stat__label">触发点位</span>
            </div>
            <div class="ref-rail-stat">
              <span class="ref-rail-stat__value ref-rail-stat__value--text">
                {{ formatWarningTime(warning) || "—" }}
              </span>
              <span class="ref-rail-stat__label">触发时间</span>
            </div>
          </div>

          <div class="ref-rail-pair">
            <div class="ref-rail-stat">
              <span class="ref-rail-stat__value ref-rail-stat__value--tag">
                <span class="ref-tag" :class="{ 'ref-tag--bright': !isResolved }">
                  {{ warning.status || "—" }}
                </span>
              </span>
              <span class="ref-rail-stat__label">当前状态</span>
            </div>
            <div class="ref-rail-stat">
              <span class="ref-rail-stat__value ref-rail-stat__value--text">
                {{ warning.hazardCode || "—" }}
              </span>
              <span class="ref-rail-stat__label">关联隐患</span>
            </div>
          </div>

          <div class="ref-rule"></div>

          <div class="ref-rail-block">
            <span class="ref-rail-label">送达</span>
            <div class="ref-rail-pair">
              <div class="ref-rail-stat">
                <span class="ref-rail-stat__value">{{ deliveryStats.delivered }}</span>
                <span class="ref-rail-stat__label">已送达</span>
              </div>
              <div class="ref-rail-stat">
                <span class="ref-rail-stat__value">{{ deliveryStats.shouldDeliver }}</span>
                <span class="ref-rail-stat__label">应送达</span>
              </div>
            </div>
          </div>

          <div class="ref-rail-block">
            <span class="ref-rail-label">AI 风险</span>
            <div class="ref-rail-pair">
              <div class="ref-rail-stat">
                <span class="ref-rail-stat__value">
                  {{ aiRisk && !aiRiskLoading ? aiRisk.risk_score : "—" }}
                </span>
                <span class="ref-rail-stat__label">风险评分</span>
              </div>
              <div class="ref-rail-stat">
                <span class="ref-rail-stat__value ref-rail-stat__value--text">
                  {{ aiRisk ? riskLevelLabel(aiRisk.risk_level) : "—" }}
                </span>
                <span class="ref-rail-stat__label">风险等级</span>
              </div>
            </div>
          </div>

          <div v-if="warning.closeReason" class="ref-rail-block">
            <span class="ref-rail-label">关闭原因</span>
            <span class="ref-rail-value">{{ warning.closeReason }}</span>
          </div>

          <div v-if="warning.updatedAt" class="ref-rail-foot">
            <span class="ref-row__meta">更新于 {{ formatTimelineTime(warning.updatedAt) }}</span>
          </div>
        </aside>

        <!-- ═══ 右：摘要条 + 数据面板 ═══ -->
        <div class="ref-workspace__main">
          <div class="ref-summary">
            <div class="ref-summary__stat">
              <span class="ref-summary__label">AI 风险评分</span>
              <span class="ref-summary__value">
                <template v-if="aiRisk && !aiRiskLoading">
                  {{ aiRisk.risk_score }}<span class="ref-summary__unit">%</span>
                  <span class="ref-summary__unit">{{ riskLevelLabel(aiRisk.risk_level) }}</span>
                </template>
                <template v-else>—</template>
              </span>
            </div>
            <div class="ref-summary__divider" aria-hidden="true"></div>
            <div class="ref-summary__stat">
              <span class="ref-summary__label">当前状态</span>
              <span class="ref-summary__value ref-summary__value--text">{{
                warning.status || "—"
              }}</span>
            </div>
            <div class="ref-summary__spacer" aria-hidden="true"></div>
            <div v-if="canConfirm || !isResolved" class="ref-summary__cta">
              <PermissionButton
                v-if="canConfirm"
                permission="warnings:confirm"
                :icon="CheckCircle2"
                :disabled="actionLoading === 'confirm'"
                @click="async ({ allowed }) => { if (allowed) await handleConfirm() }"
              >
                {{ actionLoading === "confirm" ? "确认中..." : "确认预警" }}
              </PermissionButton>
              <PermissionButton
                v-else
                permission="warnings:dispatch"
                :icon="Send"
                :disabled="actionLoading === 'dispatch'"
                @click="async ({ allowed }) => { if (allowed) await handleDispatch() }"
              >
                {{ actionLoading === "dispatch" ? "派发中..." : "派发资源" }}
              </PermissionButton>
            </div>
          </div>

          <section class="ref-panel">
            <div class="ref-panel__head">
              <h2 class="ref-panel__title">处置概览</h2>
              <div v-if="activeTab === 'overview'" class="ref-panel__tools">
                <button v-if="!editMode" type="button" class="ref-link" @click="editMode = true">
                  <PencilLine :size="14" aria-hidden="true" />编辑
                </button>
                <template v-else>
                  <button type="button" class="ref-link" @click="editMode = false">取消</button>
                  <PermissionButton
                    permission="warnings:confirm"
                    :icon="Save"
                    @click="async ({ allowed }) => { if (allowed) await saveDetail(); }"
                  >
                    保存
                  </PermissionButton>
                </template>
              </div>
            </div>

            <!-- 视图分段控件：切换的是同一详情页的分区，不是独立 tabpanel，
                 按 REFERENCE-PATTERN §2.3 用 group + aria-pressed，避免半套 tablist 语义 -->
            <div class="ref-tabs" role="group" aria-label="预警详情分区">
              <button
                type="button"
                class="ref-tab"
                :aria-pressed="activeTab === 'overview'"
                :class="{ 'is-active': activeTab === 'overview' }"
                @click="activeTab = 'overview'"
              >
                <FileText :size="14" aria-hidden="true" />概览
              </button>
              <button
                type="button"
                class="ref-tab"
                :aria-pressed="activeTab === 'analysis'"
                :class="{ 'is-active': activeTab === 'analysis' }"
                @click="activeTab = 'analysis'"
              >
                <Brain :size="14" aria-hidden="true" />AI 分析详情
              </button>
              <button
                type="button"
                class="ref-tab"
                :aria-pressed="activeTab === 'delivery'"
                :class="{ 'is-active': activeTab === 'delivery' }"
                @click="activeTab = 'delivery'"
              >
                <Bell :size="14" aria-hidden="true" />通知与送达
                <span v-if="deliveryWarning" class="tab-warning" title="送达率未达 100%">!</span>
              </button>
              <button
                type="button"
                class="ref-tab"
                :aria-pressed="activeTab === 'timeline'"
                :class="{ 'is-active': activeTab === 'timeline' }"
                @click="activeTab = 'timeline'"
              >
                <History :size="14" aria-hidden="true" />处置时间轴
              </button>
            </div>

            <!-- 概览：4 个字段瓦片 + 预警描述 -->
            <template v-if="activeTab === 'overview'">
              <div class="ref-tiles">
                <div class="ref-tile">
                  <div class="ref-tile__head">
                    <span class="ref-tile__icon"><Bell :size="13" aria-hidden="true" /></span>
                    <span class="ref-tile__label">预警等级</span>
                  </div>
                  <div class="ref-tile__figure">
                    <select
                      v-if="editMode"
                      v-model="form.level"
                      class="ref-tile__select"
                      aria-label="预警等级"
                    >
                      <option>红色预警</option>
                      <option>橙色预警</option>
                      <option>黄色预警</option>
                      <option>蓝色提醒</option>
                    </select>
                    <span v-else class="ref-tile__value">{{ warning.level || "—" }}</span>
                  </div>
                </div>
                <div class="ref-tile">
                  <div class="ref-tile__head">
                    <span class="ref-tile__icon"><Layers :size="13" aria-hidden="true" /></span>
                    <span class="ref-tile__label">触发点位</span>
                  </div>
                  <div class="ref-tile__figure">
                    <span class="ref-tile__value ref-tile__value--text" :title="warning.point || ''">
                      {{ warning.point || "—" }}
                    </span>
                  </div>
                </div>
                <div class="ref-tile">
                  <div class="ref-tile__head">
                    <span class="ref-tile__icon"><MapPin :size="13" aria-hidden="true" /></span>
                    <span class="ref-tile__label">触发时间</span>
                  </div>
                  <div class="ref-tile__figure">
                    <span class="ref-tile__value ref-tile__value--text">
                      {{ formatWarningTime(warning) || "—" }}
                    </span>
                  </div>
                </div>
                <div class="ref-tile">
                  <div class="ref-tile__head">
                    <span class="ref-tile__icon"><ShieldCheck :size="13" aria-hidden="true" /></span>
                    <span class="ref-tile__label">当前状态</span>
                  </div>
                  <div class="ref-tile__figure">
                    <select
                      v-if="editMode"
                      v-model="form.status"
                      class="ref-tile__select"
                      aria-label="当前状态"
                    >
                      <option>待确认</option>
                      <option>已确认</option>
                      <option>处理中</option>
                      <option>已解除</option>
                      <option>已关闭</option>
                    </select>
                    <span v-else class="ref-tile__value">{{ warning.status || "—" }}</span>
                  </div>
                </div>
              </div>

              <div class="ref-desc">
                <span class="ref-desc__label">预警描述</span>
                <p v-if="!editMode" class="ref-desc__text">
                  {{ warning.desc || warning.title || "—" }}
                </p>
                <textarea
                  v-else
                  v-model="form.title"
                  class="ref-desc__input"
                  rows="3"
                  placeholder="请输入预警描述"
                ></textarea>
              </div>
            </template>

            <!-- AI 分析详情：子组件原逻辑不动 -->
            <template v-else-if="activeTab === 'analysis'">
              <WarningAnalysisDetail :warning-id="route.params.id" />
            </template>

            <!-- 通知与送达：子组件原逻辑不动 -->
            <template v-else-if="activeTab === 'delivery'">
              <WarningDeliveryTab
                :warning-id="route.params.id"
                @refresh="handleDeliveryRefresh"
                @notify="() => {}"
              />
            </template>

            <!-- 处置时间轴：空态与节点语义色逻辑原样保留 -->
            <template v-else-if="activeTab === 'timeline'">
              <div>
                <div v-if="!timelineItems.length" class="timeline-empty">
                  <span class="timeline-empty-icon"><History :size="24" aria-hidden="true" /></span>
                  <p class="timeline-empty-title">暂无处置记录</p>
                </div>

                <ol v-else class="timeline-list">
                  <li v-for="item in timelineItems" :key="item.key" class="timeline-item">
                    <span class="timeline-marker" :class="`tone-${item.tone}`">
                      <component :is="item.icon" :size="13" />
                    </span>

                    <div class="timeline-card">
                      <div class="timeline-header">
                        <span class="timeline-title">{{ item.title }}</span>
                        <span class="timeline-time">{{ item.time }}</span>
                      </div>

                      <p class="timeline-desc">
                        {{ item.desc }}
                        <span v-if="item.tag" class="timeline-tag" :class="`tone-${item.tag.tone}`">
                          <component :is="item.tag.icon" :size="11" />
                          {{ item.tag.text }}
                        </span>
                      </p>

                      <p v-if="item.operator" class="timeline-operator">
                        <User :size="11" />
                        <span>{{ item.operator }}</span>
                      </p>
                    </div>
                  </li>
                </ol>
              </div>
            </template>
          </section>

          <!-- 概览下的明细面板：只在使用「概览」Tab 时出现 -->
          <template v-if="activeTab === 'overview'">
            <section class="ref-panel">
              <div class="ref-panel__head">
                <h2 class="ref-panel__title">AI 融合风险评分</h2>
                <span v-if="aiRisk?.mock" class="ref-count">启发式降级</span>
                <span v-else-if="aiRisk" class="ref-count">{{ aiRisk.model }}</span>
              </div>
              <div v-if="aiRiskLoading" class="ref-empty">
                <Bot :size="22" aria-hidden="true" />AI 分析中
              </div>
              <div v-else-if="aiRisk" class="risk" :class="`risk--${riskTone}`">
                <div class="risk__ring">
                  <span class="risk__score">
                    {{ aiRisk.risk_score }}<span class="risk__unit">%</span>
                  </span>
                </div>
                <div class="risk__body">
                  <div class="risk__head">
                    <span class="ref-tag risk__tag">{{ riskLevelLabel(aiRisk.risk_level) }}</span>
                    <span class="ref-count">
                      置信度 {{ (aiRisk.confidence * 100).toFixed(0) }}%
                    </span>
                  </div>
                  <div class="risk__bar">
                    <span class="risk__bar-fill" :style="{ width: `${aiRisk.risk_score}%` }"></span>
                  </div>
                </div>
              </div>
              <div v-else class="ref-empty">
                <Bot :size="22" aria-hidden="true" />AI 服务不可用
              </div>
            </section>

            <section class="ref-panel">
              <div class="ref-panel__head">
                <h2 class="ref-panel__title">送达情况</h2>
              </div>

              <div class="delivery">
                <div class="delivery__figure">
                  <span class="delivery__value">
                    {{ deliveryRate ?? "—"
                    }}<span v-if="deliveryRate !== null" class="delivery__unit">%</span>
                  </span>
                  <span class="delivery__label">送达率</span>
                </div>
                <div class="delivery__body">
                  <div class="delivery__bar">
                    <span
                      class="delivery__bar-fill"
                      :style="{ width: `${deliveryRate ?? 0}%` }"
                    ></span>
                  </div>
                  <span class="delivery__meta">
                    已送达 {{ deliveryStats.delivered }} / {{ deliveryStats.shouldDeliver }} 人
                  </span>
                </div>
              </div>
            </section>

            <section class="ref-panel">
              <div class="ref-panel__head">
                <h2 class="ref-panel__title">关联资源</h2>
                <span class="ref-count">{{ warning.linked?.length || 0 }} 项</span>
              </div>
              <div v-if="warning.linked?.length" class="ref-rows">
                <RouterLink
                  v-for="item in warning.linked"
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

            <section v-if="warning.attachments?.length" class="ref-panel">
              <div class="ref-panel__head">
                <h2 class="ref-panel__title">附件</h2>
                <span class="ref-count">{{ warning.attachments.length }} 个</span>
              </div>
              <div class="ref-rows">
                <div v-for="file in warning.attachments" :key="file.name" class="ref-row">
                  <Paperclip :size="14" class="ref-row__clip" aria-hidden="true" />
                  <span class="ref-row__main">
                    <span class="ref-row__title">{{ file.name }}</span>
                  </span>
                  <span class="ref-row__meta">{{ file.size }}</span>
                </div>
              </div>
            </section>

            <section class="ref-panel">
              <div class="ref-panel__head">
                <h2 class="ref-panel__title">处置操作</h2>
              </div>
              <div class="ref-actions">
                <div v-if="canConfirm" class="ref-action">
                  <PermissionButton
                    permission="warnings:confirm"
                    :icon="CheckCircle2"
                    :disabled="actionLoading === 'confirm'"
                    @click="async ({ allowed }) => { if (allowed) await handleConfirm() }"
                  >
                    {{ actionLoading === "confirm" ? "确认中..." : "确认预警" }}
                  </PermissionButton>
                </div>
                <div v-if="!isResolved" class="ref-action">
                  <PermissionButton
                    permission="warnings:dispatch"
                    :icon="Send"
                    :disabled="actionLoading === 'dispatch'"
                    @click="async ({ allowed }) => { if (allowed) await handleDispatch() }"
                  >
                    {{ actionLoading === "dispatch" ? "派发中..." : "派发资源" }}
                  </PermissionButton>
                </div>
                <div v-if="!isResolved" class="ref-action ref-action--danger">
                  <PermissionButton
                    permission="warnings:close"
                    :icon="XCircle"
                    :disabled="actionLoading !== null"
                    @click="({ allowed }) => { if (allowed) openCloseDialog() }"
                  >
                    关闭预警
                  </PermissionButton>
                </div>
                <div v-else class="ref-actions-empty">
                  <span class="ref-tag">{{ warning.status || "—" }}</span>
                </div>
              </div>
            </section>
          </template>
        </div>
      </div>
    </template>

    <!-- 关闭预警原因弹窗：复用列表页同一套全局弹窗样式，未新增任何 CSS -->
    <div v-if="closeDialog.open" class="close-dialog-mask" @click.self="cancelCloseDialog">
      <div class="close-dialog" role="dialog" aria-modal="true">
        <div class="close-dialog-head">
          <strong>关闭预警</strong>
          <button class="close-dialog-x" @click="cancelCloseDialog" aria-label="关闭">×</button>
        </div>
        <div class="close-dialog-body">
          <p class="close-dialog-target">
            <AlertCircle :size="14" />
            <span>{{ warning?.title }}</span>
          </p>
          <p class="close-dialog-hint">关闭后事件流转结束。</p>

          <div class="close-dialog-presets">
            <button
              v-for="preset in CLOSE_REASON_PRESETS"
              :key="preset"
              type="button"
              class="preset-chip"
              :class="{ active: closeDialog.reason === preset }"
              @click="applyClosePreset(preset)"
            >
              {{ preset }}
            </button>
          </div>

          <label class="close-dialog-field">
            <span>关闭原因<em>*</em></span>
            <textarea
              v-model="closeDialog.reason"
              rows="3"
              placeholder="现场处置完成，险情解除"
            ></textarea>
          </label>

          <p v-if="closeDialog.error" class="close-dialog-error">{{ closeDialog.error }}</p>
        </div>
        <div class="close-dialog-foot">
          <button class="secondary-btn" :disabled="closeDialog.saving" @click="cancelCloseDialog">取消</button>
          <button class="primary-btn" :disabled="closeDialog.saving" @click="submitClose">
            {{ closeDialog.saving ? "提交中..." : "确认关闭" }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
