<script setup>
/**
 * 右侧主内容区组件（参考 GitHub Issues 页）
 *
 * 【维度二】排版要求：
 * - 顶部工具栏：64px 高度，Flex 布局，底部 1px 分割线
 * - 数据列表：padding: 24px，行高 ≥50px，1px 行分割
 * - 空状态：居中显示灰色图标 + 主标题 + 次级描述
 *
 * 【维度四】间距系统：
 * - 工具栏间距：var(--sp-16)
 * - 列表外层：padding: var(--sp-24)
 * - 列表行间距：var(--sp-12)
 *
 * @component
 */
import { ref, computed } from 'vue'
import { Search, Filter, Plus, Inbox } from 'lucide-vue-next'

const props = defineProps({
  /** 页面标题 */
  title: {
    type: String,
    default: '',
  },
  /** 所属一级大类（页头小字，如「系统管理」） */
  pageGroup: {
    type: String,
    default: '',
  },
  /** 是否显示搜索框 */
  showSearch: {
    type: Boolean,
    default: true,
  },
  /** 是否显示筛选按钮 */
  showFilter: {
    type: Boolean,
    default: true,
  },
  /** 是否显示新建按钮 */
  showCreate: {
    type: Boolean,
    default: true,
  },
  /** 新建按钮文字 */
  createText: {
    type: String,
    default: '新建',
  },
  /** 是否显示空状态 */
  isEmpty: {
    type: Boolean,
    default: false,
  },
  /** 空状态标题 */
  emptyTitle: {
    type: String,
    default: '暂无数据',
  },
  /** 空状态描述 */
  emptyDescription: {
    type: String,
    default: '当前列表为空，请尝试其他筛选条件',
  },
  /**
   * 是否让全局页头「视觉可见」。
   * 默认 false：页头保留在 DOM 里（含唯一 h1 语义），但用 .sr-only 视觉隐藏；
   * 仅当路由 meta.showPageTitle === true 的单页恢复显示。
   */
  showPageTitle: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['search', 'filter', 'create'])

// 搜索关键词
const searchKeyword = ref('')

/** 只要任一工具按钮可见就渲染工具栏；全关闭时不渲染，避免空占 64px */
const showToolbar = computed(() => props.showSearch || props.showFilter || props.showCreate)

/** 页头存在但被视觉隐藏时，内容区需要补回顶部呼吸，避免贴住顶栏/工具栏 */
const hiddenPageHead = computed(() => Boolean(props.title) && !props.showPageTitle)

/**
 * 处理搜索
 */
function handleSearch() {
  emit('search', searchKeyword.value)
}

/**
 * 处理筛选
 */
function handleFilter() {
  emit('filter')
}

/**
 * 处理新建
 */
function handleCreate() {
  emit('create')
}
</script>

<template>
  <div class="content-area">
    <!-- 全局页面头：由 MainLayout 按当前路由菜单名传入。
         默认视觉隐藏（.sr-only），但保留唯一 h1 语义给读屏；
         仅 route.meta.showPageTitle === true 的单页恢复可见。 -->
    <header v-if="title" class="content-page-head" :class="{ 'sr-only': !showPageTitle }">
      <div class="content-page-copy">
        <p v-if="pageGroup" class="content-page-crumb">{{ pageGroup }}</p>
        <h1 class="content-page-title">{{ title }}</h1>
      </div>
    </header>

    <!-- 【维度二】顶部工具栏：只在需要时渲染 -->
    <header v-if="showToolbar" class="content-toolbar">
      <!-- 左侧：搜索框 -->
      <div v-if="showSearch" class="toolbar-left">
        <div class="search-input-wrap">
          <Search :size="16" class="search-icon" />
          <input
            v-model="searchKeyword"
            type="text"
            class="search-input"
            placeholder="搜索…"
            @keyup.enter="handleSearch"
          />
        </div>
      </div>

      <!-- 右侧：筛选 + 新建按钮 -->
      <div class="toolbar-right">
        <button
          v-if="showFilter"
          type="button"
          class="toolbar-btn toolbar-btn-secondary"
          @click="handleFilter"
        >
          <Filter :size="16" />
          <span>筛选</span>
        </button>

        <button
          v-if="showCreate"
          type="button"
          class="toolbar-btn toolbar-btn-primary"
          @click="handleCreate"
        >
          <Plus :size="16" />
          <span>{{ createText }}</span>
        </button>
      </div>
    </header>

    <!-- 【维度二】数据列表区 -->
    <div class="content-body" :class="{ 'content-body--no-head': hiddenPageHead }">
      <!-- 空状态 -->
      <div v-if="isEmpty" class="empty-state">
        <div class="empty-icon-wrap">
          <Inbox :size="48" class="empty-icon" />
        </div>
        <h3 class="empty-title">{{ emptyTitle }}</h3>
        <p class="empty-description">{{ emptyDescription }}</p>
      </div>

      <!-- 插槽：业务页面内容 -->
      <div v-else class="content-slot">
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ── 内容区容器：浅雾绿渐层（2026-12 改版）──
   半透明渐层覆盖在 body 的雾绿网格之上，形成「深绿外壳 → 浅雾绿内容 → 白卡片」
   三层深度；不用纯色底，避免把 body 的柔和绿光完全遮住。 */
.content-area {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-block-size: 0;
  overflow: hidden;
  background: linear-gradient(180deg, rgb(255 255 255 / 62%), rgb(239 246 240 / 58%) 260px);
}

/* ── 全局页面头：默认视觉隐藏（.sr-only），只保留 h1 语义 ──
   视觉上不再出现「分组小字 + 页面大标题」；route.meta.showPageTitle === true 的单页
   才恢复可见。自带 h1 的页面通过 route.meta.hidePageTitle 让 MainLayout 不传 title，
   连 sr-only h1 也不输出，避免双 h1。 */
.content-page-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 20px var(--sp-24, 24px) 0;
}

.content-page-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.content-page-crumb {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: var(--font-semibold);
  letter-spacing: 0.12em;
  color: var(--color-muted-foreground);
}

.content-page-title {
  margin: 0;
  font-size: var(--text-3xl);
  font-weight: var(--font-extrabold);
  letter-spacing: -0.03em;
  color: var(--color-foreground);
}

/* ── 深色主题：内容区不再铺浅色渐变，改由 body 的深绿底 + 极淡高光承担 ──
   之前这里写死 rgb(255 255 255 / 62%)，深色下把内容区冲成灰白，
   页面标题/返回链接对比度掉到 2:1 左右（P2-7）。 */
:global(html[data-theme='dark']) .content-area,
:global(html.theme-dark) .content-area {
  background: linear-gradient(180deg, rgb(255 255 255 / 4%), transparent 260px);
}

:global(html[data-theme='dark']) .content-toolbar,
:global(html.theme-dark) .content-toolbar {
  background: rgb(255 255 255 / 4%);
}

:global(html[data-theme='dark']) .search-input,
:global(html.theme-dark) .search-input {
  background: var(--color-surface-1);
}

:global(html[data-theme='dark']) .toolbar-btn-secondary,
:global(html.theme-dark) .toolbar-btn-secondary {
  background: var(--color-surface-1);
}

/* ── 【维度二】顶部工具栏：64px 高度 ── */
.content-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 64px;
  padding: 0 var(--sp-24, 24px);
  background: rgb(255 255 255 / 55%);

  /* 雾绿分割线 */
  border-bottom: 1px solid var(--border-color, #c6dacb);
  flex-shrink: 0;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: var(--sp-16, 16px);
  flex: 1;
  min-width: 0;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: var(--sp-12, 12px);
  flex-shrink: 0;
}

/* ── 搜索框 ── */
.search-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  max-width: 400px;
}

.search-icon {
  position: absolute;
  left: var(--sp-12, 12px);
  color: var(--text-muted, #4c6354);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 38px;
  padding: 0 var(--sp-12, 12px) 0 calc(var(--sp-12, 12px) + 16px + var(--sp-8, 8px));
  border: 1px solid var(--border-color, #c6dacb);
  border-radius: var(--radius-inner, 12px);
  background: var(--bg-page, #eff6f0);
  color: var(--text-main, #16291f);
  font-size: 13px;
  transition:
    border-color var(--motion-base) var(--motion-ease-standard),
    background-color var(--motion-base) var(--motion-ease-standard),
    box-shadow var(--motion-base) var(--motion-ease-standard);
}

.search-input::placeholder {
  color: var(--text-muted, #4c6354);
  opacity: 0.6;
}

.search-input:focus {
  outline: none;
  border-color: var(--primary, #2c7a3f);
  background: var(--bg-card, #fff);
  box-shadow: var(--focus-ring, 0 0 0 3px rgb(44 122 63 / 16%));
}

/* ── 工具栏按钮 ── */
.toolbar-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-8, 8px);
  height: 38px;
  padding: 0 var(--sp-16, 16px);
  border: 0;
  border-radius: var(--radius-inner, 12px);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--motion-fast) var(--motion-ease-standard),
    color var(--motion-fast) var(--motion-ease-standard),
    transform var(--motion-fast) var(--motion-ease-standard),
    box-shadow var(--motion-base) var(--motion-ease-standard);
}

.toolbar-btn:active {
  transform: scale(0.97);
}

/* 次按钮 */
.toolbar-btn-secondary {
  background: var(--bg-page, #eff6f0);
  color: var(--text-main, #16291f);
  border: 1px solid var(--border-color, #c6dacb);
}

.toolbar-btn-secondary:hover {
  background: var(--bg-hover, rgb(44 122 63 / 8%));
  border-color: var(--border-hover, #a9c7b2);
  color: var(--primary, #2c7a3f);
}

/* 主按钮：亮绿底 + 深墨绿字（白字在亮绿上仅 2.5:1，不达 AA） */
.toolbar-btn-primary {
  background: var(--c-bright, #30bd19);
  color: var(--c-on-bright, #0f2a1b);
  box-shadow: var(--tech-accent-shadow-xs);
}

.toolbar-btn-primary:hover {
  background: var(--c-bright-hover, #3ecf26);
  box-shadow: var(--tech-accent-shadow-sm);
}

/* ── 【维度二·维度四】数据列表区：padding: 24px ──
   §13：这里不再滚动（旧 overflow:hidden auto 会和多级页面形成双滚动）；
   滚动下沉到业务页唯一的 .dg-scroll 容器。 */
.content-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-block-size: 0;
  padding: var(--sp-24, 24px);
  overflow: hidden;
}

/* 页头视觉隐藏后，把原页头自身的 padding-top（20px）折算回内容区，
   保证内容仍有与隐藏前一致的顶部呼吸，不贴住顶栏。 */
.content-body--no-head {
  padding-top: calc(var(--sp-24, 24px) + 20px);
}

/* ── 【维度二】空状态：居中显示 ── */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 400px;
  text-align: center;
  padding: var(--sp-32, 32px);
}

.empty-icon-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96px;
  height: 96px;
  margin-bottom: var(--sp-24, 24px);
  border-radius: var(--radius-inner, 24px);
  background: var(--bg-page, #eff6f0);
}

.empty-icon {
  color: var(--text-muted, #4c6354);
  opacity: 0.4;
}

.empty-title {
  margin: 0 0 var(--sp-12, 12px) 0;
  color: var(--text-main, #16291f);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.4;
}

.empty-description {
  margin: 0;
  color: var(--text-muted, #4c6354);
  font-size: 14px;
  line-height: 1.6;
  max-width: 400px;
}

/* ── 内容插槽 ── */
.content-slot {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  min-block-size: 0;

  /* 2K/超宽屏不再让卡片和图表无限拉伸；桌面上限 1600px，窄屏仍占满。 */
  max-width: 1600px;
  margin: 0 auto;
}

/* ── 【维度二】数据列表行样式（供业务页面使用） ── */
:deep(.data-list) {
  display: flex;
  flex-direction: column;
  gap: 0;
  background: var(--bg-card, #fff);
  border-radius: var(--r-lg, 12px);
  box-shadow: var(--shadow-card, 0 2px 8px rgb(27 65 45 / 4%));
  overflow: hidden;
}

:deep(.data-list-item) {
  display: flex;
  align-items: center;
  gap: var(--sp-16, 16px);
  min-height: 50px;
  padding: var(--sp-12, 12px) var(--sp-16, 16px);
  border-bottom: 1px solid var(--border-color, #c6dacb);
  transition: background-color var(--motion-fast) var(--motion-ease-standard);
}

:deep(.data-list-item:last-child) {
  border-bottom: none;
}

:deep(.data-list-item:hover) {
  background: var(--bg-hover, rgb(44 122 63 / 4%));
}

/* ── 响应式 ── */
@media (width <= 1024px) {
  .content-toolbar {
    padding: 0 var(--sp-16, 16px);
  }

  .content-body {
    padding: var(--sp-16, 16px);
  }

  .content-body--no-head {
    padding-top: calc(var(--sp-16, 16px) + 20px);
  }

  .search-input-wrap {
    max-width: 300px;
  }
}

/* §13 窄屏解锁：让 .content-body 恢复整页滚动，规则理由见 styles.css */
@media (width <= 900px) {
  .content-area,
  .content-body {
    block-size: auto;
    min-block-size: 0;
    overflow: visible;
  }
}

@media (width <= 768px) {
  .content-toolbar {
    flex-direction: column;
    height: auto;
    padding: var(--sp-12, 12px);
    gap: var(--sp-12, 12px);
  }

  .toolbar-left,
  .toolbar-right {
    width: 100%;
  }

  .search-input-wrap {
    max-width: none;
  }

  .toolbar-right {
    justify-content: flex-end;
  }
}
</style>
