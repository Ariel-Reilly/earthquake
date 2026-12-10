<script setup>
/**
 * 一级大类导航条（横向，位于 TopToolbar 下方）。
 *
 * 只负责"切换大类"，大类下的页面列表由左侧 SidebarNav 平铺展示。
 * 高亮完全由父布局传入的 activeGroupId 决定（受控），本组件不读取路由，
 * 这样顶部与侧栏永远指向同一个大类，不会因各自推断而错位。
 *
 * 红点在大类上汇总：侧栏只显示当前大类，切走后其他大类的待办不能看不见。
 *
 * @component
 * @emits {string} select - 点击某个大类，参数为大类 ID
 */
import { computed } from 'vue'
import { BarChart3, Bot, Database, Layers, Radar, Settings, Siren } from 'lucide-vue-next'
import { useRoutePrefetch } from '../../router/prefetch'

const props = defineProps({
  /** 已按角色裁剪的大类列表：[{ id, label, icon, items }] */
  groups: {
    type: Array,
    default: () => [],
  },
  /** 当前激活的大类 ID */
  activeGroupId: {
    type: String,
    default: '',
  },
  /** 动态红点数据，键为菜单路径 */
  badges: {
    type: Object,
    default: () => ({}),
  },
})

const emit = defineEmits(['select'])
const { prefetch, prefetchNow, cancel } = useRoutePrefetch()
// 图标映射：键名与 NAV_GROUPS 的 icon 字段对应，未知名称回退到 Layers
const iconMap = { BarChart3, Bot, Database, Layers, Radar, Settings, Siren }

/** 一级 Tab 点击后落到该大类第一项，预取也取同一路径。 */
function prefetchGroup(group, immediate = false) {
  const path = group?.items?.[0]?.path
  if (!path) return
  if (immediate) prefetchNow(path)
  else prefetch(path)
}

function getIcon(name) {
  return iconMap[name] || Layers
}

/**
 * 每个大类的红点汇总。
 * 一次性算成 Map，避免模板里对每个 tab 重复遍历 items。
 */
const groupBadges = computed(() => {
  const map = {}
  for (const group of props.groups) {
    map[group.id] = (group.items ?? []).reduce((sum, item) => {
      const n = parseInt(props.badges[item.path], 10)
      return sum + (Number.isFinite(n) && n > 0 ? n : 0)
    }, 0)
  }
  return map
})

function formatBadge(n) {
  return n > 99 ? '99+' : n
}
</script>

<template>
  <nav class="group-tabs" role="navigation" aria-label="一级导航">
    <button
      v-for="group in groups"
      :key="group.id"
      type="button"
      class="group-tab"
      :class="{ 'is-active': group.id === activeGroupId }"
      :aria-current="group.id === activeGroupId ? 'page' : undefined"
      @mouseenter="prefetchGroup(group)"
      @mouseleave="cancel"
      @focus="prefetchGroup(group)"
      @blur="cancel"
      @pointerdown="prefetchGroup(group, true)"
      @click="emit('select', group.id)"
    >
      <component :is="getIcon(group.icon)" :size="16" class="group-tab-icon" aria-hidden="true" />
      <span class="group-tab-label">{{ group.label }}</span>
      <span
        v-if="groupBadges[group.id] > 0"
        class="group-tab-badge"
        :class="`tone-${group.badgeTone || 'neutral'}`"
        >{{ formatBadge(groupBadges[group.id]) }}</span
      >
    </button>
  </nav>
</template>
<style scoped>
/* stylelint-disable no-duplicate-selectors -- 文件末尾改版层有意复用选择器做后置覆盖 */

/* ── 一级导航：嵌在 Header 中部，高度由 Header 的 flex 拉伸决定 ── */
.group-tabs {
  display: flex;
  align-items: stretch;
  align-self: stretch;
  flex: 1 1 0;

  /* flex 子项默认 min-width:auto 会被内容撑开，必须置 0 才能在窄屏下出现横向滚动，
     从而保证右侧操作区不被挤压 */
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.group-tabs::-webkit-scrollbar {
  display: none;
}

/* 用首尾项的 auto margin 实现"空间够就居中，不够就左对齐可滚动"。
   不用 justify-content:center：溢出时它会把左侧内容推到可滚动区域之外，永远滚不到 */
.group-tab:first-child {
  margin-left: auto;
}

.group-tab:last-child {
  margin-right: auto;
}

.group-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: var(--sp-8, 8px);
  padding: 0 var(--sp-16, 16px);
  border: 0;
  background: transparent;

  /* 一级导航恒在深绿顶栏外壳内，回退值取外壳令牌而非浅色正文色 */
  color: var(--text-muted, var(--shell-text-2));
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

/* 一级导航按压反馈：与侧栏一致，1px 下沉 */
.group-tab:active {
  transform: translateY(var(--motion-press));
}

/* 底部 3px 指示线：贴着 Header 底边，用 scaleX 做出现动画，不触发布局 */
.group-tab::after {
  content: '';
  position: absolute;
  left: var(--sp-8, 8px);
  right: var(--sp-8, 8px);
  bottom: 0;
  height: 3px;
  border-radius: 3px 3px 0 0;
  background: var(--primary, var(--c-bright));
  transform: scaleX(0);
  transition: transform var(--motion-base) var(--motion-ease-standard);
}

.group-tab:hover {
  color: var(--text-main, var(--shell-text));
  background: var(--bg-hover, var(--shell-hover));
}

/* 文字用 --primary-hover 而非 --primary：主色在白底上对比度仅 4.16，加深一档后约 5.9 */
.group-tab.is-active {
  color: var(--primary-hover, var(--c-bright-hover));
  font-weight: 700;
}

.group-tab.is-active::after {
  transform: scaleX(1);
}

/* 图标颜色继承文字色，默认灰、激活时随文字变绿 */
.group-tab-icon {
  flex-shrink: 0;
}

.group-tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: var(--r-pill, 9999px);
  background: var(--c-brand-soft, rgb(44 122 63 / 12%));
  color: var(--c-brand-deep, #1b412d);

  /* 10px 数字在 1x 屏几乎不可读，统一提到 12px 并同步放大胶囊 */
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

/* 角标按业务语义分色：危险红、预警橙、AI/信息蓝、普通中性绿。
   只做浅底深字，避免顶部导航出现大面积高饱和色块。 */
.group-tab-badge.tone-danger {
  background: var(--c-danger-bg);
  color: var(--c-danger-ink, #8e4444);
}

.group-tab-badge.tone-warning {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink-deep, #7a5c10);
}

.group-tab-badge.tone-info {
  background: var(--c-info-bg);
  color: #3e5f7a;
}

.group-tab-badge.tone-neutral {
  background: var(--c-brand-soft);
  color: var(--c-brand-deep);
}

.group-tab:focus-visible {
  outline: 2px solid var(--primary, var(--c-bright));
  outline-offset: -2px;
}

@media (prefers-reduced-motion: reduce) {
  .group-tab,
  .group-tab::after {
    transition: none;
  }
}

/* ── 深绿顶栏内的一级导航角标（2026-12）──
   外壳是森林绿，原「浅底深字」的徽章会糊成一片，改为半透明浅色底 + 浅字。
   2026-12-05 深色指挥模式补充：不再写死 #f3cccc 等浅色十六进制，改用
   color-mix(语义色, 外壳文字色) —— 浅色下与旧值几乎一致，深色下外壳更深、
   语义色提亮（tokens.css 深色层），角标自动跟着变亮，不会出现浅色块。 */
.group-tab-badge {
  background: color-mix(in srgb, var(--shell-text) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--shell-text) 12%, transparent);
  color: var(--shell-text);
}

.group-tab-badge.tone-danger {
  background: color-mix(in srgb, var(--color-destructive) 26%, transparent);
  color: color-mix(in srgb, var(--color-destructive) 38%, var(--shell-text));
}

.group-tab-badge.tone-warning {
  background: color-mix(in srgb, var(--color-warning) 26%, transparent);
  color: color-mix(in srgb, var(--color-warning) 55%, var(--shell-text));
}

.group-tab-badge.tone-info {
  background: color-mix(in srgb, var(--color-info) 26%, transparent);
  color: color-mix(in srgb, var(--color-info) 38%, var(--shell-text));
}

.group-tab-badge.tone-neutral {
  background: color-mix(in srgb, var(--color-bright) 22%, transparent);
  color: color-mix(in srgb, var(--color-bright) 26%, var(--shell-text));
}
</style>
