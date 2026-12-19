<template>
  <!-- 规则引擎：独立页面，rules:view 可查看，rules:edit 可启停（不再重定向到系统设置，避免无权角色被弹回） -->
  <div class="v7page">
    <div class="stage" style="gap:12px">
      <div class="ph">
        <div>
          <h1>规则引擎</h1>
          <p>预警规则与阈值配置　·　共 {{ rules.length }} 条　·　已启用 {{ enabledCount }} 条　·　已下发 {{ activeCount }} 条</p>
        </div>
        <div class="sp"></div>
        <span class="bd i">{{ canEdit ? '可编辑' : '只读' }}</span>
        <span class="btn gh" :class="{ disabled: loading }" @click="reload">{{ loading ? '刷新中…' : '刷新规则' }}</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div class="panel" style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden">
        <div class="ph2" style="flex:none;padding:0 18px;border-bottom:1px solid var(--line)">
          <b style="font-size:13px">规则清单</b>
          <s>{{ filtered.length }} 条</s>
          <div style="margin-left:auto;display:flex;gap:4px">
            <button
              v-for="t in tabs"
              :key="t.key"
              type="button"
              class="re-tab"
              :class="{ on: tab === t.key }"
              @click="tab = t.key"
            >{{ t.label }}</button>
          </div>
        </div>

        <div class="re-head">
          <span>规则名称 / 编号</span><span>灾种 / 等级</span><span>优先级</span><span>版本</span><span>状态</span><span>操作</span>
        </div>
        <div style="flex:1;min-height:0;overflow:auto">
          <div v-if="loading" class="re-empty">正在加载规则…</div>
          <div v-else-if="!filtered.length" class="re-empty">
            <b>当前筛选下暂无规则</b>
            <span>可切换筛选条件查看其他规则</span>
          </div>
          <div v-for="r in filtered" :key="r.id || r.ruleCode" class="re-row">
            <div class="re-name">
              <b>{{ r.name || r.ruleCode || '未命名规则' }}</b>
              <small class="mono">{{ r.ruleCode || ('#' + r.id) }}</small>
            </div>
            <div>{{ textOf(r.disasterType) }} · {{ textOf(r.level) }}</div>
            <div class="mono">{{ r.priority ?? '—' }}</div>
            <div class="mono">v{{ r.version ?? '—' }}</div>
            <div class="re-state">
              <span class="bd" :class="r.enabled === false ? 'k' : 'g'">{{ r.enabled === false ? '已停用' : '已启用' }}</span>
              <span class="bd" :class="r.warningRuleActive ? 'i' : 'y'">{{ r.warningRuleActive ? '已生效' : '未生效' }}</span>
            </div>
            <div>
              <button
                v-if="canEdit"
                type="button"
                class="re-btn"
                :disabled="busyId === r.id"
                @click="toggle(r)"
              >{{ r.enabled === false ? '启用' : '停用' }}</button>
              <span v-else class="re-muted">只读</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { dashboardApi } from '../../services/dashboardApi'
import { getAuthRole, hasPermission } from '../../stores/auth'
import { rowsOf } from '../../utils/roleConsole'
import { v7Confirm } from '../../composables/useV7Ui'

const emit = defineEmits(['notify'])
const role = getAuthRole()
const canEdit = hasPermission(role, 'rules:edit')
const loading = ref(true)
const error = ref('')
const rules = ref([])
const busyId = ref(null)
const tab = ref('all')
const tabs = [
  { key: 'all', label: '全部' },
  { key: 'enabled', label: '已启用' },
  { key: 'disabled', label: '已停用' },
]

const enabledCount = computed(() => rules.value.filter((r) => r.enabled !== false).length)
const activeCount = computed(() => rules.value.filter((r) => r.warningRuleActive).length)
const filtered = computed(() => {
  if (tab.value === 'enabled') return rules.value.filter((r) => r.enabled !== false)
  if (tab.value === 'disabled') return rules.value.filter((r) => r.enabled === false)
  return rules.value
})

function textOf(v) {
  return v === null || v === undefined || v === '' ? '—' : String(v)
}

async function reload() {
  loading.value = true
  error.value = ''
  try {
    const res = await dashboardApi.listRules({ page: 1, size: 200 })
    rules.value = rowsOf(res)
  } catch (e) {
    error.value = e?.message || '规则引擎加载失败'
  } finally {
    loading.value = false
  }
}

async function toggle(rule) {
  if (!rule?.id || busyId.value) return
  const nextEnabled = rule.enabled === false
  const ok = await v7Confirm({
    title: nextEnabled ? '启用规则' : '停用规则',
    text: `${nextEnabled ? '启用' : '停用'}规则「${rule.name || rule.ruleCode}」？`,
    ok: nextEnabled ? '启用' : '停用',
  })
  if (!ok) return
  busyId.value = rule.id
  try {
    await dashboardApi.toggleRule(rule.id)
    emit('notify', `${nextEnabled ? '已启用' : '已停用'}规则：${rule.name || rule.ruleCode}`)
    await reload()
  } catch (e) {
    emit('notify', `规则状态更新失败：${e?.message || e}`)
  } finally {
    busyId.value = null
  }
}

onMounted(reload)
</script>

<style scoped>
.re-head,
.re-row {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(110px, .8fr) 70px 60px minmax(150px, .9fr) 76px;
  align-items: center;
  gap: 12px;
  padding: 0 18px;
}
.re-head {
  flex: none;
  height: 34px;
  border-bottom: 1px solid var(--line);
  font-size: 11px;
  color: var(--ink3);
  letter-spacing: .04em;
  background: var(--bg2, transparent);
}
.re-row {
  min-height: 52px;
  padding-top: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
  color: var(--ink2);
}
.re-name { min-width: 0; }
.re-name b { display: block; font-weight: 500; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.re-name small { display: block; margin-top: 2px; font-size: 11px; color: var(--ink3); }
.re-state { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
.re-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--line2, var(--line));
  border-radius: 4px;
  background: transparent;
  color: var(--ink2);
  font-size: 12px;
  cursor: pointer;
}
.re-btn:hover { color: var(--ink); border-color: var(--green2); }
.re-btn:disabled { opacity: .5; cursor: default; }
.re-muted { color: var(--ink4, var(--ink3)); font-size: 11.5px; }
.re-tab {
  height: 25px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--ink3);
  font-size: 12px;
  cursor: pointer;
}
.re-tab.on { color: var(--ink); background: var(--pill, rgba(46, 196, 166, .12)); border-color: rgba(46, 196, 166, .25); }
.re-empty {
  min-height: 180px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink3);
}
.re-empty b { font-size: 13px; color: var(--ink2); font-weight: 500; }
</style>