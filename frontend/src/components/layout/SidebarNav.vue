<script setup>
/**
 * 左侧二级导航（平铺列表）。
 *
 * 桌面（>1024px）可由父级把 `collapsed` 置真折叠成图标窄栏：
 * 分组标题隐藏、图标居中、标签用 sr-only 视觉隐藏（读屏仍可读）、
 * 徽标缩成 8px 圆点但保留数量；折叠状态本身由 MainLayout 的
 * useSidebarCollapse 单一来源维护，本组件只通过 prop 消费，
 * 「更多功能」在折叠态点击会 emit request-expand 先展开侧栏。
 *
 * 只渲染父布局传入的"当前一级大类"：大类切换由顶部一级导航负责，
 * 侧栏专注于该大类下的页面，同一时刻只有一层需要扫读。
 *
 * 高亮规则：在当前大类内取"最长前缀匹配"，保证 /dashboard/devices/ota
 * 只高亮「OTA 升级」而不是同时高亮「设备管理」。
 *
 * @component
 */
import { computed, ref, watch } from 'vue'
import { useRoutePrefetch } from '../../router/prefetch'
import {
  Activity, BarChart3, Bot, BellRing, Boxes, Camera, ClipboardCheck, Cloud,
  CloudRain, Cpu, Database, Ellipsis, FileBarChart, FileText, FileWarning, Flame,
  GitBranch, HardDrive, HardHat, HelpCircle, History, Inbox, Landmark, Layers,
  LayoutDashboard, LayoutList, ListChecks, Map as MapIcon, MapPin, MessageCircle,
  MountainSnow, Package, Radar, Radio, Route, Satellite, ScrollText, Settings, ShieldAlert,
  ShieldCheck, Siren, Sparkles, UserCheck, UserCircle, Users, ChevronDown,
} from 'lucide-vue-next'

const props = defineProps({
  /** 当前激活的一级大类：{ id, label, icon, items: [{ path, label, icon, danger }] }，为空时只显示空态 */
  group: {
    type: Object,
    default: null,
  },
  /** 允许访问的路径列表，作为组件单独使用时的越权兜底 */
  allowedPaths: {
    type: Array,
    default: () => [],
  },
  /** 动态红点数据，键为菜单路径 */
  badges: {
    type: Object,
    default: () => ({}),
  },
  /** 当前路由路径 */
  currentPath: {
    type: String,
    default: '',
  },
  /** 是否折叠成图标窄栏（仅桌面 >1024px 生效；≤1024px 父级不传 true） */
  collapsed: {
    type: Boolean,
    default: false,
  },
})
const emit = defineEmits(['navigate', 'request-expand'])
const { prefetch, prefetchNow, cancel } = useRoutePrefetch()

// 图标映射：键名与 dashboardMenu 里的 icon 字段一一对应
const iconMap = {
  Activity, BarChart3, Bot, BellRing, Boxes, Camera, ClipboardCheck, Cloud,
  CloudRain, Cpu, Database, FileBarChart, FileText, FileWarning, Flame,
  GitBranch, HardDrive, HardHat, HelpCircle, History, Inbox, Landmark, Layers,
  LayoutDashboard, LayoutList, ListChecks, Map: MapIcon, MapPin, MessageCircle,
  MountainSnow, Package, Radar, Radio, Route, Satellite, ScrollText, Settings, ShieldAlert,
  ShieldCheck, Siren, Sparkles, UserCheck, UserCircle, Users,
}

/**
 * 获取图标组件，未知名称回退到地图图标。
 * @param {string} iconName - 图标名称
 * @returns {Component}
 */
function getIcon(iconName) {
  return iconMap[iconName] || MapIcon
}

/**
 * 按 allowedPaths 兜底过滤后的菜单项。
 * 父布局已按角色过滤过一次，这里再过滤是为了组件单独使用时不越权展示。
 */
const items = computed(() =>
  (props.group?.items ?? []).filter(
    (item) => props.allowedPaths.includes(item.path) && !item.hidden,
  ),
)

/** 主入口：保持侧栏首屏只展示高频功能 */
const primaryItems = computed(() => items.value.filter((item) => !item.secondary))
/** 低频入口：收进「更多功能」，路由和权限不变 */
const secondaryItems = computed(() => items.value.filter((item) => item.secondary))
const moreOpen = ref(false)

/**
 * 判断路径是否命中某个菜单项。
 * /dashboard 是所有页面的前缀，只能精确匹配，否则会吞掉其他菜单。
 */
function matchPath(itemPath, current) {
  if (itemPath === '/dashboard') return current === '/dashboard'
  return current === itemPath || current.startsWith(itemPath + '/')
}

/** 当前高亮的菜单路径：取最长前缀匹配，保证只高亮一项 */
const activePath = computed(() => {
  let best = ''
  for (const item of items.value) {
    if (matchPath(item.path, props.currentPath) && item.path.length > best.length) {
      best = item.path
    }
  }
  return best
})

function isActive(path) {
  return path === activePath.value
}

// 切换到低频页时自动展开「更多」，避免高亮项藏在折叠区里。
watch(activePath, () => {
  if (secondaryItems.value.some((item) => isActive(item.path))) moreOpen.value = true
})
watch(() => props.group?.id, () => {
  moreOpen.value = false
})

function getBadgeCount(path) {
  const count = parseInt(props.badges[path], 10)
  return Number.isFinite(count) && count > 0 ? count : 0
}

function formatBadge(n) {
  return n > 99 ? '99+' : n
}

function badgeTone(item) {
  if (item?.badgeTone) return item.badgeTone
  return item?.danger ? 'danger' : 'neutral'
}

function navigateTo(path) {
  emit('navigate', path)
}

/**
 * 「更多功能」开关：
 * 折叠态下无法直接展开二级列表，先请求父级把侧栏展开（request-expand），
 * 再打开子列表 —— 保证二级菜单永远可达。
 */
function toggleMore() {
  if (props.collapsed) {
    emit('request-expand')
    moreOpen.value = true
    return
  }
  moreOpen.value = !moreOpen.value
}
</script>

<template>
  <nav
    class="sidebar-nav"
    :class="{ 'is-collapsed': collapsed }"
    role="navigation"
    aria-label="侧边栏导航"
  >
    <!-- 当前大类标题：只做上下文提示，不可点击、不可折叠；折叠态下隐藏 -->
    <h2 v-if="group && !collapsed" class="sidebar-title">
      <component :is="getIcon(group.icon)" :size="16" class="sidebar-title-icon" aria-hidden="true" />
      <span>{{ group.label }}</span>
    </h2>

    <ul v-if="items.length > 0" class="sidebar-list">
      <li v-for="item in primaryItems" :key="item.path">
        <button
          type="button"
          class="sidebar-item"
          :class="{ 'is-active': isActive(item.path) }"
          :aria-current="isActive(item.path) ? 'page' : undefined"
          :title="collapsed ? item.label : undefined"
          @mouseenter="prefetch(item.path)"
          @mouseleave="cancel"
          @focus="prefetch(item.path)"
          @blur="cancel"
          @pointerdown="prefetchNow(item.path)"
          @click="navigateTo(item.path)"
        >
          <span class="sidebar-item-indicator" aria-hidden="true" />
          <component :is="getIcon(item.icon)" :size="18" class="sidebar-item-icon" />
          <span class="sidebar-item-label" :class="{ 'sr-only': collapsed }">{{ item.label }}</span>
          <span
            v-if="getBadgeCount(item.path) > 0"
            class="sidebar-item-badge"
            :class="[`badge-${badgeTone(item)}`, { 'is-dot': collapsed }]"
            :aria-label="collapsed ? `待处理 ${formatBadge(getBadgeCount(item.path))} 条` : undefined"
            :title="collapsed ? `待处理 ${formatBadge(getBadgeCount(item.path))} 条` : undefined"
          >
            <span :class="{ 'sr-only': collapsed }">{{ formatBadge(getBadgeCount(item.path)) }}</span>
          </span>
        </button>
      </li>

      <li v-if="secondaryItems.length" class="sidebar-more">
        <button
          type="button"
          class="sidebar-item sidebar-more-toggle"
          :aria-expanded="moreOpen"
          aria-controls="sidebar-more-list"
          :title="collapsed ? '更多功能' : undefined"
          @click="toggleMore"
        >
          <span class="sidebar-item-indicator" aria-hidden="true" />
          <Ellipsis :size="18" class="sidebar-item-icon" />
          <span class="sidebar-item-label" :class="{ 'sr-only': collapsed }">更多功能</span>
          <span class="sidebar-more-count">{{ secondaryItems.length }}</span>
          <ChevronDown :size="16" class="sidebar-more-chevron" :class="{ 'is-open': moreOpen }" />
        </button>

        <ul v-show="moreOpen && !collapsed" id="sidebar-more-list" class="sidebar-sublist">
          <li v-for="item in secondaryItems" :key="item.path">
            <button
              type="button"
              class="sidebar-item sidebar-subitem"
              :class="{ 'is-active': isActive(item.path) }"
              :aria-current="isActive(item.path) ? 'page' : undefined"
              :title="collapsed ? item.label : undefined"
              @mouseenter="prefetch(item.path)"
              @mouseleave="cancel"
              @focus="prefetch(item.path)"
              @blur="cancel"
              @pointerdown="prefetchNow(item.path)"
              @click="navigateTo(item.path)"
            >
              <span class="sidebar-item-indicator" aria-hidden="true" />
              <component :is="getIcon(item.icon)" :size="16" class="sidebar-item-icon" />
              <span class="sidebar-item-label" :class="{ 'sr-only': collapsed }">{{ item.label }}</span>
              <span
                v-if="getBadgeCount(item.path) > 0"
                class="sidebar-item-badge"
                :class="[`badge-${badgeTone(item)}`, { 'is-dot': collapsed }]"
                :aria-label="collapsed ? `待处理 ${formatBadge(getBadgeCount(item.path))} 条` : undefined"
                :title="collapsed ? `待处理 ${formatBadge(getBadgeCount(item.path))} 条` : undefined"
              >
                <span :class="{ 'sr-only': collapsed }">{{ formatBadge(getBadgeCount(item.path)) }}</span>
              </span>
            </button>
          </li>
        </ul>
      </li>
    </ul>

    <p v-else class="sidebar-empty">暂无可访问的菜单</p>
  </nav>
</template>

<style scoped>
/* stylelint-disable no-duplicate-selectors -- 文件末尾改版层有意复用选择器做后置覆盖 */

/* ── 侧边栏容器：森林绿外壳（2026-12 改版）──
   与顶栏同色系，形成截图里的「深色外壳 + 浅雾绿内容」层叠结构。
   根元素重映射局部变量，菜单文字 / hover / 指示线自动跟随。 */
.sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: var(--sp-8, 8px);
  width: 100%;
  height: 100%;
  padding: var(--sp-12, 12px) var(--sp-8, 8px);
  background: var(--shell-bg, #1b412d);
  overflow: hidden auto;

  /* 根元素自身也要浅色，避免未显式声明 color 的文本继承深墨绿 */
  color: var(--shell-text, #f2f8f3);

  --text-main: var(--shell-text);
  --text-muted: var(--shell-text-2);
  --border-color: var(--shell-border);
  --bg-card: var(--shell-bg);
  --bg-hover: var(--shell-hover);
  --bg-active: var(--shell-active);
  --bg-active-hover: rgb(48 189 25 / 28%);
  --primary: var(--c-bright);
  --primary-hover: var(--c-bright-hover);
  --primary-on: var(--c-on-bright);
  --c-text: var(--shell-text);
  --c-brand-soft: rgb(48 189 25 / 18%);
  --c-brand-deep: #b9e7c5;
}

/* ── 大类标题 ── */
.sidebar-title {
  display: flex;
  align-items: center;
  gap: var(--sp-8, 8px);
  margin: 0;
  padding: var(--sp-4, 4px) var(--sp-12, 12px) var(--sp-8, 8px);
  border-bottom: 1px solid var(--border-color, #c6dacb);
  color: var(--text-main, #16291f);
  font-size: 14px;
  font-weight: 700;
}

.sidebar-title-icon {
  flex-shrink: 0;
  color: var(--shell-text-2, #f2f8f3);
  stroke-width: 1.75;
}

.sidebar-list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4, 4px);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* ── 菜单项 ── */
.sidebar-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--sp-12, 12px);
  width: 100%;
  padding: var(--sp-8, 8px) var(--sp-16, 16px);
  border: 0;
  border-radius: var(--r-md, 8px);
  background: transparent;
  color: var(--text-main, #16291f);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard);
}

/* 按压反馈：只下沉 1px（transform），不改变行高，侧栏不会在点击时抖动 */
.sidebar-item:active {
  transform: translateY(var(--motion-press));
}

.sidebar-item-indicator {
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%) scaleY(0);
  width: 3px;
  height: 60%;
  background: var(--primary, #2c7a3f);
  border-radius: 0 2px 2px 0;
  transition: transform var(--motion-base) var(--motion-ease-standard);
}

.sidebar-item.is-active .sidebar-item-indicator {
  transform: translateY(-50%) scaleY(1);
}

/* 文字用 --primary-hover 而非 --primary：主色在浅底上对比度仅 4.16，加深一档后约 5.9 */
.sidebar-item:hover {
  background: var(--bg-hover, rgb(44 122 63 / 8%));
  color: var(--primary-hover, #236632);
}

.sidebar-item.is-active {
  background: var(--bg-active, rgb(44 122 63 / 10%));
  color: var(--primary-hover, #236632);
  font-weight: 650;
}

.sidebar-item.is-active:hover {
  background: var(--bg-active-hover, rgb(44 122 63 / 14%));
}

.sidebar-item-icon {
  flex-shrink: 0;
}

.sidebar-item-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ── 红点徽章 ── */
.sidebar-item-badge {
  flex-shrink: 0;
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

/* 与顶部角标同一套语义色：浅底深字，保持莫兰迪低饱和 */
.sidebar-item-badge.badge-danger {
  background: var(--c-danger-bg);
  color: var(--c-danger-ink, #8e4444);
}

.sidebar-item-badge.badge-warning {
  background: var(--c-warning-bg);
  color: var(--c-warning-ink-deep, #7a5c10);
}

.sidebar-item-badge.badge-info {
  background: var(--c-info-bg);
  color: #3e5f7a;
}

.sidebar-item-badge.badge-neutral {
  background: var(--c-brand-soft);
  color: var(--c-brand-deep);
}

/* ── 低频入口：更多功能 ── */
.sidebar-more {
  margin-top: 4px;
  padding-top: 5px;
  border-top: 1px dashed var(--border-color, #c6dacb);
}

.sidebar-more-toggle {
  color: var(--text-muted, #4c6354);
  font-size: 12.5px;
}

.sidebar-more-count {
  flex-shrink: 0;
  min-width: 20px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--r-pill, 9999px);
  background: var(--bg-hover, rgb(44 122 63 / 8%));
  color: var(--text-muted, #4c6354);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}

.sidebar-more-chevron {
  flex-shrink: 0;
  color: var(--shell-text-2);
  stroke-width: 1.75;
  transition: transform 0.2s cubic-bezier(0.32, 0.72, 0, 1);
}

.sidebar-more-chevron.is-open {
  transform: rotate(180deg);
}

.sidebar-sublist {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 4px 0 0;
  padding: 0 0 0 10px;
  list-style: none;
  border-left: 1px solid var(--border-color, #c6dacb);
}

.sidebar-subitem {
  padding: 6px 10px;
  font-size: 12.5px;
  font-weight: 500;
}

.sidebar-subitem .sidebar-item-icon {
  opacity: 0.78;
}

.sidebar-empty {
  margin: var(--sp-24, 24px) var(--sp-16, 16px);
  color: var(--text-muted, #4c6354);
  font-size: 13px;
  text-align: center;
}

/* ── 键盘聚焦 ── */
.sidebar-item:focus-visible {
  outline: 2px solid var(--primary, #2c7a3f);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .sidebar-item,
  .sidebar-item-indicator {
    transition: none;
  }
}

/* ── 图标语法 v1（2026-12 修订）：图标直接落在深绿外壳上 ──
   禁止「圆形底 + 1px 描边 + 半透明背景」装饰气泡；尺寸 18px、stroke 1.75，
   默认 --shell-text-2，激活只变亮（不加底、不加边）。 */
.sidebar-item-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  color: var(--shell-text-2, #f2f8f3);
  stroke-width: 1.75;
}

.sidebar-item.is-active .sidebar-item-icon {
  color: var(--shell-text, #f2f8f3);
}

.sidebar-item-badge,
.sidebar-item-badge.badge-neutral {
  background: rgb(48 189 25 / 18%);
  color: #c9f2b9;
}

.sidebar-item-badge.badge-danger {
  background: rgb(210 154 154 / 22%);
  color: #f3cccc;
}

.sidebar-item-badge.badge-warning {
  background: rgb(224 196 154 / 22%);
  color: #f3ddb4;
}

.sidebar-item-badge.badge-info {
  background: rgb(163 187 216 / 22%);
  color: #d3e3f6;
}

.sidebar-more-count {
  background: rgb(255 255 255 / 10%);
  color: var(--shell-text-2, #f2f8f3);
}

/* ── 折叠态（仅桌面 >1024px，宽度由 MainLayout 的 aside 驱动）──
   图标居中、组标题由模板隐藏、标签走 sr-only（读屏仍可读，不用 display:none）、
   徽标缩成 8px 圆点但保留文字与 aria-label 的数量。 */
.sidebar-nav.is-collapsed .sidebar-list {
  gap: var(--sp-8, 8px);
}

.sidebar-nav.is-collapsed .sidebar-item {
  justify-content: center;
  gap: 0;
  padding-right: 0;
  padding-left: 0;
}

.sidebar-nav.is-collapsed .sidebar-item-badge.is-dot {
  position: absolute;
  top: 5px;
  right: 6px;
  width: 8px;
  height: 8px;
  min-width: 0;
  padding: 0;
  border-radius: var(--r-pill, 9999px);
}

.sidebar-nav.is-collapsed .sidebar-more-count,
.sidebar-nav.is-collapsed .sidebar-more-chevron {
  display: none;
}
</style>
