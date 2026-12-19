<script setup>
/**
 * v7 通用弹窗：标题 + 内容插槽 + 底部按钮插槽。
 * Teleport 到 body；样式在 dg-v7.css「v7 浮层」段（v7ov-*）。
 */
defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  width: { type: Number, default: 520 },
})
const emit = defineEmits(['close'])
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="v7ov-mask" @click.self="emit('close')">
      <div class="v7ov-box" :style="{ width: width + 'px' }" role="dialog" aria-modal="true">
        <div class="v7ov-hd">
          <b>{{ title }}</b>
          <button class="v7ov-x" type="button" aria-label="关闭" @click="emit('close')">✕</button>
        </div>
        <div class="v7ov-bd"><slot /></div>
        <div v-if="$slots.footer" class="v7ov-ft"><slot name="footer" /></div>
      </div>
    </div>
  </Teleport>
</template>