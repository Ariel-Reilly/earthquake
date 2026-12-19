<template>
  <!-- v3 外壳：默认进入工作区时不显示旧页签栏，直接渲染首个子页面（1:1 设计稿）；带 ?tab= 深链时保留旧版页签容器 -->
  <component :is="tabs[0].component" v-if="plain" />
  <div v-else class="ws">
    <header class="ws-head">
      <div class="ws-tabs" role="tablist" :aria-label="ariaLabel">
        <button
          v-for="t in tabs"
          :key="t.key"
          type="button"
          role="tab"
          class="ws-tab"
          :class="{ 'is-active': t.key === current }"
          :aria-selected="t.key === current"
          @click="select(t.key)"
        >
          {{ t.label }}
          <em v-if="t.hint" class="ws-tab-hint">{{ t.hint }}</em>
        </button>
      </div>
    </header>

    <div class="ws-body">
      <KeepAlive>
        <component :is="activeTab.component" />
      </KeepAlive>
    </div>
  </div>
</template>

<script setup>
/**
 * 工作区 Tab 容器：同一业务域的子能力收进一屏，用页签切换。
 * 子页面路由保留（深链 / 权限码 / 收藏不失效），?tab=xxx 同步当前页签。
 */
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const props = defineProps({
  tabs: { type: Array, required: true },
  ariaLabel: { type: String, default: '工作区' },
  /** 默认 Tab key；缺省取第一个 */
  defaultKey: { type: String, default: '' },
})

const route = useRoute()
const router = useRouter()

/** 无 ?tab= 时按 v3 设计稿直接渲染首个页面，不显示旧页签栏 */
const plain = computed(() => !route.query.tab)

const fallback = props.defaultKey || props.tabs[0]?.key || ''
const current = ref(resolveKey(route.query.tab))

function resolveKey(raw) {
  const key = typeof raw === 'string' ? raw : ''
  return props.tabs.some((t) => t.key === key) ? key : fallback
}

const activeTab = computed(() => props.tabs.find((t) => t.key === current.value) || props.tabs[0])

function select(key) {
  if (key === current.value) return
  current.value = key
  router.replace({ query: { ...route.query, tab: key } })
}

watch(
  () => route.query.tab,
  (raw) => {
    current.value = resolveKey(raw)
  },
)
</script>

<style scoped>
.ws {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--dg-bg, #080b09);
}

.ws-head {
  display: flex;
  flex: 0 0 44px;
  align-items: stretch;
  height: 44px;
  padding: 0 18px;
  background: var(--dg-surface, #0d1210);
  border-bottom: 1px solid var(--dg-line, rgb(255 255 255 / 7.5%));
}

.ws-tabs {
  display: inline-flex;
  align-items: stretch;
  gap: 2px;
}

.ws-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--dg-ink-3, #8b9893);
  font-size: 13px;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
  transition: color 120ms var(--ease-out, ease);
}

.ws-tab:hover {
  color: var(--dg-ink-1, #e9eeeb);
}

.ws-tab.is-active {
  color: var(--dg-ink-1, #e9eeeb);
  font-weight: 600;
}

.ws-tab.is-active::after {
  content: '';
  position: absolute;
  right: 12px;
  bottom: -1px;
  left: 12px;
  height: 2px;
  background: var(--dg-green-400, #43a65a);
}

.ws-tab-hint {
  font-size: 11px;
  font-style: normal;
  font-weight: 400;
  color: var(--dg-ink-4, #6b7873);
}

.ws-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
</style>
