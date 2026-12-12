<script setup>
/**
 * 规则列表组件
 */
import { computed, onMounted, ref, watch } from "vue"
import ConfirmDialog from '../common/ConfirmDialog.vue'
import { hazardTypeLabel } from '../../utils/hazardTypes'
import {
  Check,
  Copy,
  Edit,
  Filter,
  History,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-vue-next"

const props = defineProps({
  filters: { type: Object, default: () => ({}) },
})

const emit = defineEmits(["edit", "delete", "toggle", "duplicate", "notify"])

const loading = ref(false)
const rules = ref([])
const total = ref(0)
const page = ref(1)
const size = ref(20)
const loadError = ref("")

// 过滤选项
const disasterOptions = [
  { value: "", label: "全部灾种" },
  { value: "landslide", label: "滑坡" },
  { value: "flood", label: "洪水" },
  { value: "earthquake", label: "地震" },
  { value: "fire", label: "火灾" },
  { value: "typhoon", label: "台风" },
  { value: "collapse", label: "崩塌" },
  { value: "debris", label: "泥石流" },
  { value: "settlement", label: "地面沉降" },
]

const levelOptions = [
  { value: "", label: "全部级别" },
  { value: "red", label: "红色" },
  { value: "orange", label: "橙色" },
  { value: "yellow", label: "黄色" },
  { value: "blue", label: "蓝色" },
]

const statusOptions = [
  { value: "", label: "全部状态" },
  { value: "true", label: "已启用" },
  { value: "false", label: "已停用" },
]

const filter = ref({
  disasterType: "",
  level: "",
  enabled: "",
})

async function load() {
  loading.value = true
  loadError.value = ""
  try {
    const { getRules } = await import("../../services/_architecture/domain/ruleEngineService")
    const result = await getRules({
      ...filter.value,
      enabled: filter.value.enabled === "" ? undefined : filter.value.enabled === "true",
      page: page.value,
      size: size.value,
    })
    rules.value = result.records || []
    total.value = result.total || 0
  } catch (e) {
    // 不再静默降级到示例数据：假规则会让用户基于错误前提做判断。
    // 明确置空并进入错误态，由模板展示"加载失败 + 重试"。
    emit("notify", "加载规则列表失败: " + e.message)
    rules.value = []
    total.value = 0
    loadError.value = e.message || "规则列表加载失败"
  } finally {
    loading.value = false
  }
}

function levelColor(level) {
  const colors = { red: "#e06060", orange: "#cbaa76", yellow: "#d9c040", blue: "#87b096" }
  return colors[level] || "#76847a"
}

function levelLabel(level) {
  const labels = { red: "红色", orange: "橙色", yellow: "黄色", blue: "蓝色" }
  return labels[level] || level || "—"
}

async function handleToggle(rule) {
  try {
    const { toggleRule } = await import("../../services/_architecture/domain/ruleEngineService")
    await toggleRule(rule.id)
    rule.enabled = !rule.enabled
    emit("notify", rule.enabled ? "规则已启用" : "规则已停用")
  } catch (e) {
    emit("notify", `操作失败：${e?.message ?? e}`)
  }
}

async function handleDelete(rule) {
  if (!confirm(`确认删除规则「${rule.name}」？`)) return
  try {
    const { deleteRule } = await import("../../services/_architecture/domain/ruleEngineService")
    await deleteRule(rule.id)
    emit("notify", "规则已删除")
    await load()
  } catch (e) {
    emit("notify", `删除失败：${e?.message ?? e}`)
  }
}

function handleEdit(rule) {
  emit("edit", rule)
}

function handleDuplicate(rule) {
  emit("duplicate", { ...rule, id: null, name: `${rule.name} · 副本`, enabled: false })
}

function handlePageChange(newPage) {
  page.value = newPage
  load()
}

// ===== 版本历史 / 回滚（v1.8.0） =====
const versionRule = ref(null)
const versionList = ref([])
const versionLoading = ref(false)
const versionError = ref("")
const rollingBack = ref(false)

const changeTypeLabel = {
  CREATED: "新建",
  UPDATED: "更新",
  TOGGLED: "启停",
  ROLLBACK: "回滚",
  BACKFILL: "历史补录",
}

// 后端回传 ISO 字符串（带 Z），页面按本地时区显示到分钟
function formatTime(value) {
  if (!value) return "—"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  const pad = (n) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function handleShowVersions(rule) {
  versionRule.value = rule
  versionList.value = []
  versionError.value = ""
  versionLoading.value = true
  try {
    const { getRuleVersions } = await import("../../services/_architecture/domain/ruleEngineService")
    versionList.value = (await getRuleVersions(rule.id)) || []
  } catch (e) {
    versionError.value = e?.message || "版本历史加载失败"
  } finally {
    versionLoading.value = false
  }
}

async function handleRollback(targetVersion) {
  if (!versionRule.value || rollingBack.value) return
  const rule = versionRule.value
  if (!confirm(`确认把规则「${rule.name}」回滚到 v${targetVersion}？当前内容会被历史快照覆盖（版本号继续递增）。`)) {
    return
  }
  rollingBack.value = true
  try {
    const { rollbackRule } = await import("../../services/_architecture/domain/ruleEngineService")
    const restored = await rollbackRule(rule.id, targetVersion)
    emit("notify", `已回滚到 v${targetVersion}，当前版本 v${restored?.version ?? "?"}`)
    versionRule.value = null
    await load()
  } catch (e) {
    emit("notify", `回滚失败：${e?.message ?? e}`)
  } finally {
    rollingBack.value = false
  }
}

watch(filter, () => {
  page.value = 1
  load()
}, { deep: true })

onMounted(load)

defineExpose({ load })
</script>

<template>
  <div class="rule-list">
    <div class="filter-bar">
      <Filter :size="14" color="#2c7a3f" />
      <select v-model="filter.disasterType">
        <option v-for="o in disasterOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <select v-model="filter.level">
        <option v-for="o in levelOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <select v-model="filter.enabled">
        <option v-for="o in statusOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <button class="ghost-btn" @click="load">
        <RefreshCw :size="14" :class="{ spin: loading }" />
        刷新
      </button>
    </div>

    <div v-if="loading" class="loading-state">
      <Loader2 :size="16" class="spin" />
      加载规则...
    </div>

    <div v-else-if="loadError" class="empty-state">
      <p>规则列表加载失败：{{ loadError }}</p>
      <button class="retry-btn" @click="load">重试</button>
    </div>

    <div v-else-if="rules.length === 0" class="empty-state">
      没有匹配的规则 —— 调整筛选或新建规则
    </div>

    <div v-else class="rule-table">
      <table>
        <thead>
          <tr>
            <th>规则名称</th>
            <th>灾种 / 级别</th>
            <th>优先级</th>
            <th>生效表达式</th>
            <th>动作数</th>
            <th>状态</th>
            <th>版本</th>
            <th>更新时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="rule in rules" :key="rule.id" :class="{ disabled: !rule.enabled }">
            <td>
              <strong>{{ rule.name }}</strong>
            </td>
            <td>
              <span class="disaster-tag">{{ hazardTypeLabel(rule.disasterType) }}</span>
              <span
                class="level-pill"
                :style="{ background: levelColor(rule.level) + '22', color: levelColor(rule.level) }"
              >
                {{ levelLabel(rule.level) }}
              </span>
            </td>
            <td>
              <span class="priority-badge">{{ rule.priority || 0 }}</span>
            </td>
            <td>
              <!-- R10 P1-5：显示预警引擎里真正在跑的那条表达式，改阈值后可直接核对是否生效 -->
              <div class="effective-cell">
                <code v-if="rule.warningRuleActive" class="expr">{{ rule.warningRuleExpression }}</code>
                <span v-else class="effective-off">未下发引擎</span>
              </div>
            </td>
            <td>
              <span class="count-badge">{{ rule.actions?.length || 0 }}</span>
            </td>
            <td>
              <span class="status-badge" :class="rule.enabled ? 'active' : 'inactive'">
                {{ rule.enabled ? "已启用" : "已停用" }}
              </span>
            </td>
            <td>
              <span class="version-badge">v{{ rule.version || 1 }}</span>
            </td>
            <td class="time-cell">
              <small class="muted">{{ formatTime(rule.updatedAt || rule.createdAt) }}</small>
            </td>
            <td>
              <div class="action-btns">
                <button class="icon-btn" title="编辑" @click="handleEdit(rule)">
                  <Edit :size="14" />
                </button>
                <button class="icon-btn" title="复制" @click="handleDuplicate(rule)">
                  <Copy :size="14" />
                </button>
                <button class="icon-btn" title="版本历史 / 回滚" @click="handleShowVersions(rule)">
                  <History :size="14" />
                </button>
                <button
                  class="icon-btn"
                  :title="rule.enabled ? '停用' : '启用'"
                  @click="handleToggle(rule)"
                >
                  <Pause v-if="rule.enabled" :size="14" />
                  <Play v-else :size="14" />
                </button>
                <button class="icon-btn danger" title="删除" @click="handleDelete(rule)">
                  <Trash2 :size="14" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="total > size" class="pagination">
      <button
        class="page-btn"
        :disabled="page <= 1"
        @click="handlePageChange(page - 1)"
      >
        上一页
      </button>
      <span class="page-info">{{ page }} / {{ Math.ceil(total / size) }}</span>
      <button
        class="page-btn"
        :disabled="page >= Math.ceil(total / size)"
        @click="handlePageChange(page + 1)"
      >
        下一页
      </button>
    </div>
  </div>

    <!-- 版本历史抽屉（v1.8.0） -->
    <div v-if="versionRule" class="version-mask" @click.self="versionRule = null">
      <div class="version-panel">
        <header class="version-head">
          <div>
            <strong>版本历史</strong>
            <small class="muted">
              {{ versionRule.name
              }}<template v-if="versionRule.ruleCode"> · {{ versionRule.ruleCode }}</template>
            </small>
          </div>
          <button class="icon-btn" title="关闭" @click="versionRule = null">
            <X :size="14" />
          </button>
        </header>

        <div v-if="versionLoading" class="version-state">加载中…</div>
        <div v-else-if="versionError" class="version-state error">{{ versionError }}</div>
        <div v-else-if="!versionList.length" class="version-state">
          该规则还没有版本快照。版本历史从 v1.8.0 开始记录，之后每次新建、更新、启停都会留档。
        </div>

        <table v-else class="version-table">
          <thead>
            <tr>
              <th>版本</th>
              <th>变更</th>
              <th>名称</th>
              <th>操作人</th>
              <th>时间</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="v in versionList" :key="v.id">
              <td><span class="version-badge">v{{ v.version }}</span></td>
              <td>
                <span class="change-tag" :class="'ct-' + (v.changeType || '').toLowerCase()">
                  {{ changeTypeLabel[v.changeType] || v.changeType || "—" }}
                </span>
                <small v-if="v.changeType === 'ROLLBACK' && v.sourceVersion" class="muted">
                  自 v{{ v.sourceVersion }}
                </small>
              </td>
              <td class="name-cell">{{ v.name }}</td>
              <td><small class="muted">{{ v.operator || "system" }}</small></td>
              <td><small class="muted">{{ formatTime(v.createdAt) }}</small></td>
              <td>
                <button
                  v-if="v.version !== versionRule.version"
                  class="rollback-btn"
                  :disabled="rollingBack"
                  @click="handleRollback(v.version)"
                >
                  <RotateCcw :size="12" />
                  回滚到此版本
                </button>
                <small v-else class="muted">当前版本</small>
              </td>
            </tr>
          </tbody>
        </table>

        <footer class="version-foot">
          回滚只还原规则内容与状态，版本号继续向前递增，不会改写历史。
        </footer>
      </div>
    </div>
    <ConfirmDialog ref="confirmDialogRef" />
</template>

<style scoped>
.rule-list {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  overflow: hidden;
}

.filter-bar {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 14px 18px;
  border-bottom: 1px solid var(--c-brand-soft);
  background: var(--c-surface-2);
  flex-wrap: wrap;
}

.filter-bar select {
  padding: 7px 10px;
  border: 1px solid var(--c-separator);
  border-radius: var(--r-sm);
  background: var(--c-surface);
  font-size: 13px;
}

.loading-state,
.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px;
  color: var(--c-text-2);
}

.retry-btn {
  padding: 4px 12px;
  border: 1px solid #cfe0dd;
  border-radius: var(--r-sm);
  background: var(--c-surface);
  color: var(--c-brand);
  font-size: 12px;
  cursor: pointer;
}

.retry-btn:hover {
  background: #eef7f5;
}

.rule-table {
  overflow-x: auto;
}

.rule-table table {
  width: 100%;
  border-collapse: collapse;
}

.rule-table th,
.rule-table td {
  padding: 12px 16px;
  text-align: left;
  border-bottom: 1px solid var(--c-brand-mist);
}

.rule-table th {
  background: rgb(60 60 67 / 4%);
  color: var(--c-text-3-ink);
  font-size: 12px;
  font-weight: 600;
}

.rule-table tr:hover {
  background: var(--c-surface-2);
}

.rule-table tr.disabled {
  opacity: 0.6;
}

.rule-table td strong {
  color: var(--c-text);
}

.disaster-tag {
  display: inline-block;
  padding: 2px 8px;
  background: var(--c-brand-mist);
  color: var(--c-brand);
  border-radius: var(--r-xs);
  font-size: 12px;
  margin-right: 6px;
}

.level-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--radius-inner);
  font-size: 11px;
  font-weight: 600;
}

.priority-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  padding: 2px 8px;
  background: var(--c-brand-mist);
  color: var(--c-brand-deep);
  border-radius: var(--r-xs);
  font-size: 12px;
  font-weight: 600;
}

.count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  padding: 2px 8px;
  background: #eff0f8;
  color: #5a67d8;
  border-radius: var(--r-xs);
  font-size: 12px;
}

/* R10 P1-5：生效表达式列 */
.effective-cell {
  max-width: 220px;
}

.effective-cell .expr {
  display: inline-block;
  max-width: 100%;
  padding: 2px 8px;
  background: var(--c-brand-mist);
  color: var(--c-brand-deep);
  border-radius: var(--r-xs);
  font-size: 12px;
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.effective-cell .effective-off {
  font-size: 12px;
  color: var(--c-text-mute, #8a8f98);
}

.status-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: var(--radius-inner);
  font-size: 11px;
  font-weight: 600;
}

.status-badge.active {
  background: var(--c-brand-mist);
  color: var(--c-success);
}

.status-badge.inactive {
  background: var(--c-brand-mist);
  color: var(--c-text-3-ink);
}

.version-badge {
  font-size: 11px;
  color: var(--c-text-3-ink);
}

.muted {
  color: var(--c-text-3-ink);
}

.action-btns {
  display: flex;
  gap: 4px;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--c-brand-deep);
  border-radius: var(--r-sm);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--c-brand-mist);
}

.icon-btn.danger {
  color: var(--c-danger-strong);
}

.icon-btn.danger:hover {
  background: var(--c-danger-bg);
}

.pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 14px;
  border-top: 1px solid var(--c-brand-soft);
}

.page-btn {
  padding: 6px 14px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  font-size: 13px;
  cursor: pointer;
}

.page-btn:hover:not(:disabled) {
  background: var(--c-bg);
}

.page-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.page-info {
  font-size: 13px;
  color: var(--c-brand-deep);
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

.ghost-btn {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 6px 10px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  color: var(--c-text);
  font-size: 12px;
  cursor: pointer;
}

.ghost-btn:hover {
  background: var(--c-bg);
}

/* 触控设备：表格里 4 个 28px 操作图标并排，间距 4px 太密。
   放大到 40px 并把间距拉到 8px；不用 44px 是因为 4×44+间距 = 200px，
   会把 375 宽下的规则标题挤到几乎不可读。 */
@media (pointer: coarse) {
  .action-btns {
    gap: 8px;
  }

  .icon-btn {
    width: 40px;
    height: 40px;
  }
}

/* 窄屏改卡片式：9 列表格在 375 下会把「规则名称」挤成逐字竖排。
   手机只保留决策必需的四项（名称 / 灾种·级别 / 优先级 / 状态）＋操作，
   生效表达式、动作数、版本、更新时间在规则编辑器里都能看到，这里不再占宽。 */
@media (width <= 900px) {
  .rule-table {
    overflow: visible;
  }

  .rule-table table,
  .rule-table tbody,
  .rule-table tr,
  .rule-table td {
    display: block;
    width: auto;
  }

  .rule-table thead {
    display: none;
  }

  .rule-table tr {
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--c-brand-mist);
  }

  .rule-table td {
    padding: 0;
    border: 0;
  }

  .rule-table th:nth-child(3),
  .rule-table td:nth-child(3),
  .rule-table th:nth-child(4),
  .rule-table td:nth-child(4),
  .rule-table th:nth-child(5),
  .rule-table td:nth-child(5),
  .rule-table th:nth-child(7),
  .rule-table td:nth-child(7),
  .rule-table th:nth-child(8),
  .rule-table td:nth-child(8) {
    display: none;
  }

  .rule-table td:nth-child(1) {
    margin-bottom: 6px;
  }

  .rule-table td:nth-child(1) strong {
    display: block;
    line-height: 1.4;
  }

  .rule-table td:nth-child(2) {
    margin-bottom: 6px;
  }

  .rule-table td:nth-child(6) {
    display: inline-block;
    margin-right: 8px;
  }

  .rule-table td:nth-child(9) {
    margin-top: 8px;
  }
}

/* 平板（481–900）卡片变宽后左对齐会散：改成两栏，操作按钮竖排居中在右侧 */
@media (width > 480px) and (width <= 900px) {
  .rule-table tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px 16px;
  }

  .rule-table td:nth-child(1),
  .rule-table td:nth-child(2),
  .rule-table td:nth-child(6) {
    grid-column: 1;
  }

  .rule-table td:nth-child(9) {
    grid-column: 2;
    grid-row: 1 / span 3;
    margin-top: 0;
  }
}

/* ===== 版本历史抽屉 ===== */
.time-cell {
  white-space: nowrap;
}

.version-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgb(20 26 24 / 42%);
  display: flex;
  justify-content: flex-end;
}

.version-panel {
  width: min(760px, 92vw);
  height: 100%;
  background: var(--c-surface);
  border-left: 1px solid var(--c-brand-soft);
  display: flex;
  flex-direction: column;
  box-shadow: -18px 0 40px rgb(0 0 0 / 12%);
}

.version-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid var(--c-brand-soft);
}

.version-head strong {
  display: block;
  font-size: 15px;
  color: var(--c-text);
}

.version-head small {
  display: block;
  margin-top: 3px;
  font-size: 12px;
}

.version-state {
  padding: 28px 20px;
  color: var(--c-text-2);
  font-size: 13px;
  line-height: 1.7;
}

.version-state.error {
  color: #b3453f;
}

.version-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  overflow: auto;
}

.version-table th {
  position: sticky;
  top: 0;
  background: var(--c-surface-2);
  text-align: left;
  font-weight: 500;
  font-size: 12px;
  color: var(--c-text-2);
  padding: 9px 12px;
  border-bottom: 1px solid var(--c-brand-soft);
  white-space: nowrap;
}

.version-table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--c-brand-soft);
  vertical-align: middle;
}

.version-table .name-cell {
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.change-tag {
  display: inline-block;
  padding: 2px 7px;
  border-radius: var(--r-sm);
  font-size: 11px;
  background: var(--c-surface-2);
  color: var(--c-text-2);
}

.change-tag.ct-created {
  background: rgb(44 122 63 / 12%);
  color: #2c7a3f;
}

.change-tag.ct-updated {
  background: rgb(203 170 118 / 18%);
  color: #8a6d2f;
}

.change-tag.ct-toggled {
  background: rgb(118 132 122 / 16%);
  color: #4d5a52;
}

.change-tag.ct-rollback {
  background: rgb(224 96 96 / 14%);
  color: #b3453f;
}

.change-tag.ct-backfill {
  background: rgb(135 176 150 / 18%);
  color: #3f6b52;
}

.rollback-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid var(--c-separator);
  background: var(--c-surface);
  border-radius: var(--r-sm);
  font-size: 12px;
  color: var(--c-text);
  cursor: pointer;
}

.rollback-btn:hover:not(:disabled) {
  border-color: var(--c-brand);
  color: var(--c-brand);
}

.rollback-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.version-foot {
  margin-top: auto;
  padding: 12px 20px;
  border-top: 1px solid var(--c-brand-soft);
  font-size: 12px;
  color: var(--c-text-2);
  background: var(--c-surface-2);
}

@media (width <= 720px) {
  .version-panel {
    width: 100vw;
  }

  .version-table .name-cell {
    max-width: 120px;
  }
}
</style>
