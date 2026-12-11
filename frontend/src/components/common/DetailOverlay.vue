<script setup>
/**
 * 详情「查看全部」覆盖层（§13 第四类：覆盖层 / overlay）。
 *
 * 为什么不是第三个滚动层：
 *   §13 的三层契约只约束「页面内容层」（外壳 / 主滚动 / 次级滚动）。
 *   本组件 Teleport 到 body 且 position:fixed，既不进入页面滚动容器，
 *   也不参与「每页最多 1 个次级滚动容器」的计数；它自身允许滚动，
 *   属于第四节明确列出的第四类「覆盖层」。
 *
 * 用途：详情区字段上限 8 行，超出部分不裁切、不在详情区滚动，改由本抽屉承载。
 */
import { useEscapeClose } from '../../composables/useEscapeClose'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '全部字段' },
  subtitle: { type: String, default: '' },
  /** [{ key, label, value }] */
  fields: { type: Array, default: () => [] },
})

const emit = defineEmits(['close'])

useEscapeClose(
  () => emit('close'),
  () => props.open,
)
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="dg-overlay" @click.self="emit('close')">
      <aside class="dg-overlay-panel" role="dialog" aria-modal="true" :aria-label="title">
        <header class="dg-overlay-head">
          <div>
            <h2>{{ title }}</h2>
            <p v-if="subtitle">{{ subtitle }}</p>
          </div>
          <button type="button" class="dg-overlay-close" aria-label="关闭" @click="emit('close')">×</button>
        </header>
        <ul class="dg-overlay-fields dg-scroll">
          <li v-for="f in fields" :key="f.key">
            <span>{{ f.label }}</span>
            <strong>{{ f.value }}</strong>
          </li>
        </ul>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.dg-overlay {
  position: fixed;
  z-index: var(--z-modal, 50);
  inset: 0;
  display: flex;
  justify-content: flex-end;
  background: rgb(20 32 26 / 32%);
}

.dg-overlay-panel {
  display: flex;
  flex-direction: column;
  width: min(440px, 92vw);
  block-size: 100%;
  padding: 24px;
  background: var(--c-surface);
  border-left: 1px solid var(--c-border-2);
  box-shadow: var(--shadow-lg);
}

.dg-overlay-head {
  display: flex;
  flex: 0 0 auto;
  gap: 16px;
  align-items: flex-start;
  justify-content: space-between;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--c-border-2);
}

.dg-overlay-head h2 {
  margin: 0;
  color: var(--c-ink-1);
  font-size: 16px;
  font-weight: 600;
}

.dg-overlay-head p {
  margin: 4px 0 0;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.dg-overlay-close {
  width: 28px;
  height: 28px;
  color: var(--c-text-3-ink);
  font-size: 18px;
  line-height: 1;
  background: none;
  border: 0;
  border-radius: var(--r-sm, 8px);
  cursor: pointer;
}

.dg-overlay-close:hover {
  background: var(--c-brand-mist);
  color: var(--c-ink-1);
}

/* 覆盖层自身的滚动：不进入页面滚动容器计数（§13 第四类） */
.dg-overlay-fields {
  flex: 1 1 auto;
  min-block-size: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.dg-overlay-fields li {
  display: flex;
  gap: 16px;
  align-items: baseline;
  justify-content: space-between;
  padding: 12px 0;
  border-bottom: 1px solid var(--c-border-2);
}

.dg-overlay-fields span {
  flex: 0 0 auto;
  color: var(--c-text-3-ink);
  font-size: 12px;
}

.dg-overlay-fields strong {
  color: var(--c-ink-1);
  font-size: 13px;
  font-weight: 500;
  text-align: right;
  overflow-wrap: anywhere;
}
</style>
