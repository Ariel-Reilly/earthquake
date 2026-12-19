<script setup>
/**
 * 应急资源调度（独立页面 /dashboard/resource-dispatch）。
 *
 * 救援队伍、物资、避难场所统一调度 —— 基于事件一键指派。
 */
import { computed, onMounted, reactive, ref } from "vue"
import { useRoute } from "vue-router"
import {
  ChevronRight,
  Loader2,
  MapPin,
  Package,
  Search,
  Send,
  Users,
} from 'lucide-vue-next'
import { dashboardApi } from "../../services/dashboardApi"
import { getAuthUser, hasPermission } from "../../stores/auth"

const props = defineProps({
  searchTerm: { type: String, default: "" },
  userRole: { type: String, default: "admin" },
})
const emit = defineEmits(["notify"])

const route = useRoute()
const operator = getAuthUser() ?? { name: "李晨曦", role: "admin" }

const loading = ref(false)
const saving = ref(false)
const resources = ref({ records: [], total: 0 })
const filter = reactive({ type: "", status: "", keyword: "" })
const assignDialog = ref(false)
const assignForm = reactive({
  resourceId: null,
  hazardCode: route.query.hazardCode ?? "",
  priority: "P1",
  note: "",
})

// 原资源调度功能
const typeMeta = {
  // color 用于图标/边框（图形元素 3:1 即可）；ink/inkDark 用于文字（type-tag），跟随主题切换
  team:    { label: "救援队伍", icon: Users,    color: "#6f9e7f", ink: "#41725a", inkDark: "#8fc7a3" },
  material:{ label: "应急物资",  icon: Package,  color: "#9b761e", ink: "#7a5a10", inkDark: "#d6c27a" },
  shelter: { label: "避难场所", icon: MapPin,   color: "#2c7a3f", ink: "#1f6b37", inkDark: "#7fd79b" },
}

const filteredResources = computed(() => {
  let list = resources.value.records ?? []
  if (filter.type)   list = list.filter((r) => r.type === filter.type)
  if (filter.status) list = list.filter((r) => r.status === filter.status)
  if (filter.keyword.trim()) {
    const k = filter.keyword.trim().toLowerCase()
    list = list.filter((r) =>
      (r.name ?? "").toLowerCase().includes(k) ||
      (r.code ?? "").toLowerCase().includes(k) ||
      (r.location ?? "").toLowerCase().includes(k),
    )
  }
  return list
})

const stats = computed(() => {
  const list = resources.value.records ?? []
  return {
    team:      list.filter((r) => r.type === "team").length,
    material:  list.filter((r) => r.type === "material").length,
    shelter:   list.filter((r) => r.type === "shelter").length,
    dispatched: list.filter((r) => r.status === "已派出").length,
  }
})

async function loadResources() {
  loading.value = true
  try {
    const data = await dashboardApi.getResources({ page: 1, size: 50 })
    resources.value = data ?? { records: [], total: 0 }
  } catch (e) { emit("notify", e.message ?? "加载资源失败") }
  finally { loading.value = false }
}

function typeKey(t) {
  const m = { "队伍": "team", "物资": "material", "场所": "shelter" }
  return m[t] ?? "team"
}

function typeInfo(r) {
  return typeMeta[typeKey(r.type)] ?? typeMeta.team
}

/** 资源状态 → 语义文字色（参考稿纯文字，不做底块） */
function statusTone(status) {
  if (status === '已派出') return 'is-yellow'
  if (status === '可用' || status === '在岗') return 'is-green'
  return 'is-muted'
}

function openAssign(r) {
  assignForm.resourceId = r.id
  assignForm.hazardCode = route.query.hazardCode ?? ""
  assignForm.priority = "P1"
  assignForm.note = ""
  assignDialog.value = true
}

async function confirmAssign() {
  if (!assignForm.resourceId) return
  saving.value = true
  try {
    await dashboardApi.assignResource({
      resourceId: assignForm.resourceId,
      hazardCode: assignForm.hazardCode,
      priority: assignForm.priority,
      note: assignForm.note,
      operator: operator.name,
    })
    emit("notify", "资源已派出，任务指派成功")
    assignDialog.value = false
    await loadResources()
  } catch (e) { emit("notify", e.message ?? "指派失败") }
  finally { saving.value = false }
}

const has = (perm) => hasPermission(operator.role, perm)

onMounted(() => loadResources())
</script>

<template>
  <div class="b-page is-locked">
    <header class="b-head">
      <h1>资源调度</h1>
      <span class="b-head-meta">
        共 {{ resources.total ?? filteredResources.length }} 项 · 当前筛选 {{ filteredResources.length }} 项 · 已派出 {{ stats.dispatched }} 项
      </span>
      <div class="b-head-actions">
        <button type="button" class="b-btn" :disabled="loading" @click="loadResources">
          <Loader2 v-if="loading" :size="14" class="spin" aria-hidden="true" /><Send v-else :size="14" aria-hidden="true" />刷新
        </button>
      </div>
    </header>

    <div class="b-strip" aria-label="资源统计">
      <div class="b-stat">
        <div class="b-stat-k"><i></i>救援队伍</div>
        <div class="b-stat-v">{{ stats.team }}<u>支</u></div>
        <div class="b-stat-f">可调派的救援力量</div>
      </div>
      <div class="b-stat">
        <div class="b-stat-k"><i class="is-yellow"></i>应急物资</div>
        <div class="b-stat-v">{{ stats.material }}<u>批</u></div>
        <div class="b-stat-f">库存与前置物资</div>
      </div>
      <div class="b-stat">
        <div class="b-stat-k"><i></i>避难场所</div>
        <div class="b-stat-v">{{ stats.shelter }}<u>处</u></div>
        <div class="b-stat-f">可容纳安置点</div>
      </div>
      <div class="b-stat">
        <div class="b-stat-k"><i class="is-red"></i>已派出</div>
        <div class="b-stat-v" :class="{ 'is-yellow': stats.dispatched > 0 }">{{ stats.dispatched }}<u>项</u></div>
        <div class="b-stat-f">正在执行任务</div>
      </div>
    </div>

    <div class="b-bar">
      <label class="b-search rd-search">
        <Search :size="14" aria-hidden="true" />
        <input v-model="filter.keyword" class="b-input" placeholder="搜索资源名 / 编号 / 位置" />
      </label>
      <select v-model="filter.type" class="b-select" aria-label="按资源类型筛选">
        <option value="">全部类型</option>
        <option value="队伍">救援队伍</option>
        <option value="物资">应急物资</option>
        <option value="场所">避难场所</option>
      </select>
      <select v-model="filter.status" class="b-select" aria-label="按资源状态筛选">
        <option value="">全部状态</option>
        <option value="在岗">在岗</option>
        <option value="可用">可用</option>
        <option value="已派出">已派出</option>
        <option value="不可用">不可用</option>
      </select>
      <span class="b-bar-spacer" aria-hidden="true"></span>
      <span class="rd-count">共 {{ filteredResources.length }} 项</span>
    </div>

    <div class="b-table-wrap">
      <div v-if="loading" class="b-empty"><Loader2 :size="18" class="spin" aria-hidden="true" /><span>加载资源…</span></div>
      <div v-else-if="!filteredResources.length" class="b-empty">暂无匹配资源</div>
      <table v-else class="b-table">
        <thead>
          <tr>
            <th>资源 / 编号</th>
            <th style="width: 110px">类型</th>
            <th style="width: 220px">位置</th>
            <th style="width: 110px">规模</th>
            <th style="width: 92px">状态</th>
            <th class="rd-ops">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in filteredResources" :key="r.id">
            <td>
              <span class="b-cell-main">
                <i
                  class="rd-type-ico"
                  :style="{ color: typeInfo(r).color }"
                  aria-hidden="true"
                ><component :is="typeInfo(r).icon" :size="14" /></i>
                <span>
                  <span class="b-cell-title">{{ r.name }}</span>
                  <span class="b-cell-sub">{{ r.code }}</span>
                </span>
              </span>
            </td>
            <td class="b-muted">{{ typeInfo(r).label }}</td>
            <td class="b-muted">{{ r.location ?? '—' }}</td>
            <td class="b-muted">{{ r.count ?? '—' }}</td>
            <td>
              <span class="b-tag" :class="statusTone(r.status)">{{ r.status }}</span>
            </td>
            <td class="rd-ops">
              <button
                v-if="has('resource:assign')"
                type="button"
                class="b-link"
                :disabled="r.status === '已派出'"
                :class="{ 'is-muted': r.status === '已派出' }"
                @click="openAssign(r)"
              >{{ r.status === '已派出' ? '已派出' : '指派 →' }}</button>
              <button
                type="button"
                class="b-btn is-ghost is-icon is-sm"
                title="查看详情"
                aria-label="查看详情"
                @click="emit('notify', `查看 ${r.name} 详情`)"
              ><ChevronRight :size="13" aria-hidden="true" /></button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 资源指派弹窗 -->
    <Teleport to="body">
      <div v-if="assignDialog" class="b-modal-mask" @click.self="assignDialog = false">
        <div class="b-modal rd-dialog" role="dialog" aria-modal="true" aria-labelledby="rd-assign-title">
          <div class="b-modal-h" id="rd-assign-title">资源指派</div>
          <div class="b-modal-b rd-form">
            <label class="b-field">
              <span class="b-field-k">关联灾害点编号</span>
              <input v-model="assignForm.hazardCode" class="b-input" placeholder="如 HZ-001" />
            </label>
            <div class="b-field">
              <span class="b-field-k">优先级</span>
              <div class="b-tabs" role="radiogroup" aria-label="优先级">
                <button
                  v-for="p in ['P0', 'P1', 'P2', 'P3']"
                  :key="p"
                  type="button"
                  role="radio"
                  class="b-tab rd-prio"
                  :class="{ 'is-active': assignForm.priority === p, 'is-p0': p === 'P0' }"
                  :aria-checked="assignForm.priority === p"
                  @click="assignForm.priority = p"
                >{{ p }}</button>
              </div>
            </div>
            <label class="b-field">
              <span class="b-field-k">说明</span>
              <textarea v-model="assignForm.note" class="b-input" rows="3" placeholder="任务目标 / 注意事项"></textarea>
            </label>
            <p v-if="assignForm.priority === 'P0'" class="rd-warn">P0 为最高优先级，将立即通知值班指挥与队伍负责人。</p>
          </div>
          <div class="b-modal-f">
            <button type="button" class="b-btn" @click="assignDialog = false">取消</button>
            <button type="button" class="b-btn is-primary" :disabled="saving" @click="confirmAssign">
              <Loader2 v-if="saving" :size="14" class="spin" aria-hidden="true" />确认指派
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.rd-search {
  flex: 1;
  max-width: 320px;
}

.rd-count {
  font-size: 11.5px;
  color: var(--dg-ink-3);
  font-variant-numeric: tabular-nums;
}

.rd-type-ico {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  margin-right: 8px;
  flex: none;
}

.rd-ops {
  width: 130px;
  white-space: nowrap;
  text-align: right;
}

.rd-dialog {
  width: min(460px, 100%);
}

.rd-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rd-prio {
  min-width: 44px;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}

.rd-prio.is-p0.is-active {
  background: var(--dg-red-solid);
  color: #fff;
}

.rd-warn {
  margin: 0;
  font-size: 11.5px;
  color: var(--dg-yellow-bright);
}

.spin {
  animation: rd-rotate 1s linear infinite;
}

@keyframes rd-rotate {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
