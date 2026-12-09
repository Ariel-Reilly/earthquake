<script setup>
/**
 * 全局通知抽屉容器
 * 
 * 功能：
 * - 三个 Tab：消息中心、待办中心、审批中心
 * - 右侧滑出（大屏）/ 全屏覆盖（移动端）
 * - 红点聚合显示
 * - Tab 间的未读数合计
 */
import { computed, ref, watch } from 'vue'
import { X, Mail, CheckSquare, FileText } from 'lucide-vue-next'
import MessageCenterTab from './tabs/MessageCenterTab.vue'
import TodoCenterTab from './tabs/TodoCenterTab.vue'
import ApprovalCenterTab from './tabs/ApprovalCenterTab.vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  badges: { type: Object, default: () => ({}) },
})

const emit = defineEmits(['close', 'badge-refresh'])

const activeTab = ref('messages')

const TABS = [
  { id: 'messages', label: '消息', icon: Mail, path: '/dashboard/message-center', tone: 'info' },
  { id: 'todos', label: '待办', icon: CheckSquare, path: '/dashboard/todo', tone: 'warning' },
  { id: 'approvals', label: '审批', icon: FileText, path: '/dashboard/approvals', tone: 'danger' },
]

// 从红点数据中提取每个 Tab 的计数
const tabBadges = computed(() => ({
  messages: parseInt(props.badges['/dashboard/message-center'] || 0),
  todos: (parseInt(props.badges['/dashboard/todo'] || 0) + 
           parseInt(props.badges['/dashboard/approvals'] || 0)),
  approvals: parseInt(props.badges['/dashboard/approvals'] || 0),
}))

const totalBadge = computed(() => 
  Object.values(tabBadges.value).reduce((sum, v) => sum + v, 0)
)

function handleBadgeRefresh() {
  emit('badge-refresh')
}
</script>

<template>
  <Transition name="drawer-overlay">
    <div v-if="visible" class="drawer-overlay" @click.self="$emit('close')" />
  </Transition>

  <Transition name="drawer-slide">
    <div v-if="visible" class="notification-drawer">
      <!-- Header -->
      <div class="drawer-header">
        <div class="header-title">
          <h2>通知中心</h2>
          <span v-if="totalBadge" class="header-badge">{{ totalBadge > 99 ? '99+' : totalBadge }}</span>
        </div>
        <button class="close-btn" @click="$emit('close')" aria-label="关闭">
          <X size="20" />
        </button>
      </div>

      <!-- Tabs -->
      <div class="drawer-tabs">
        <button
          v-for="tab in TABS"
          :key="tab.id"
          class="tab-btn"
          :class="{ active: activeTab === tab.id }"
          @click="activeTab = tab.id"
        >
          <component :is="tab.icon" size="16" />
          <span>{{ tab.label }}</span>
          <span
            v-if="tabBadges[tab.id]"
            class="tab-badge"
            :class="`tone-${tab.tone || 'neutral'}`"
          >{{ tabBadges[tab.id] }}</span>
        </button>
      </div>

      <!-- Content -->
      <div class="drawer-content">
        <MessageCenterTab
          v-show="activeTab === 'messages'"
          :compact="true"
          @badge-refresh="handleBadgeRefresh"
        />
        <TodoCenterTab
          v-show="activeTab === 'todos'"
          :compact="true"
          @badge-refresh="handleBadgeRefresh"
        />
        <ApprovalCenterTab
          v-show="activeTab === 'approvals'"
          :compact="true"
          @badge-refresh="handleBadgeRefresh"
        />
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.drawer-overlay {
  position: fixed;
  inset: 0;
  background: rgb(0 0 0 / 40%);
  z-index: 48;
  animation: fade-in 0.2s ease-out;
}

.notification-drawer {
  position: fixed;
  top: 64px;
  right: 0;
  bottom: 0;
  width: 420px;
  background: var(--c-surface, #fff);
  border-left: 1px solid var(--c-separator, #e0e0e0);
  z-index: 50;
  display: flex;
  flex-direction: column;
  box-shadow: -4px 0 12px rgb(0 0 0 / 8%);
  animation: slide-in-right 0.3s cubic-bezier(0.32, 0.72, 0, 1);
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px;
  border-bottom: 1px solid var(--c-separator);
  flex-shrink: 0;
}

.header-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-title h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--c-text);
}

.header-badge {
  padding: 2px 7px;
  border-radius: 10px;
  background: var(--c-danger-light);
  color: var(--c-danger-ink);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.4;
}

.close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--c-text-3-ink);
  border-radius: 6px;
  transition: all 0.2s;
}

/* 触控设备：32px 关闭按钮放大到 44px */
@media (pointer: coarse) {
  .close-btn {
    flex: 0 0 auto;
    width: 44px;
    height: 44px;
  }
}

.close-btn:hover {
  background: var(--c-surface-2);
  color: var(--c-text);
}

.drawer-tabs {
  display: flex;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--c-separator);
  background: var(--c-surface-2);
  flex-shrink: 0;
  overflow-x: auto;
}

.tab-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;

  /* 三级语义色当文字用对比不足（白底 2.6:1），文字场景统一改用 ink 版（5.3:1） */
  color: var(--c-text-3-ink);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  white-space: nowrap;
  flex-shrink: 0;
}

.tab-btn:hover {
  background: var(--c-surface);
  color: var(--c-text);
}

.tab-btn.active {
  border-color: var(--c-brand);
  background: var(--c-brand-light);

  /* --c-brand 在浅绿底上约 4.0:1，加深一档后才达标 */
  color: var(--c-brand-deep);
}

.tab-badge {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--c-brand-soft);
  color: var(--c-brand-deep);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
  min-width: 18px;
  text-align: center;
}

.tab-badge.tone-danger {
  background: var(--c-danger-light);
  color: var(--c-danger-ink);
}

.tab-badge.tone-warning {
  background: var(--c-warning-light);
  color: var(--c-warning-ink-deep);
}

.tab-badge.tone-info {
  background: var(--c-info-bg);
  color: #3e5f7a;
}

.drawer-content {
  flex: 1;
  overflow: hidden auto;
}

.drawer-overlay-enter-from {
  opacity: 0;
}

.drawer-overlay-leave-to {
  opacity: 0;
}

.drawer-overlay-enter-active,
.drawer-overlay-leave-active {
  transition: opacity 0.2s ease-out;
}

.drawer-slide-enter-from {
  transform: translateX(100%);
  opacity: 0;
}

.drawer-slide-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition:
    transform 0.3s cubic-bezier(0.32, 0.72, 0, 1),
    opacity 0.3s;
}

@keyframes fade-in {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@keyframes slide-in-right {
  from {
    transform: translateX(100%);
    opacity: 0;
  }

  to {
    transform: translateX(0);
    opacity: 1;
  }
}

/* 响应式：移动端全屏 */
@media (width <= 768px) {
  .notification-drawer {
    width: 100%;
    inset: auto auto 0 0;
    border-left: 0;
    border-top: 1px solid var(--c-separator);
    max-height: 80vh;
    border-radius: 16px 16px 0 0;
  }

  .drawer-slide-enter-from {
    transform: translateY(100%);
  }

  .drawer-slide-leave-to {
    transform: translateY(100%);
  }
}
</style>
