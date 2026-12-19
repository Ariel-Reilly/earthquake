<script setup>
/**
 * 主内容承载区（v3）：只负责把路由页面的 .sheet 撑满顶栏以下的剩余视口。
 * 页面语义标题以 sr-only h1 保留。
 */
defineProps({
  title: { type: String, default: '' },
})
</script>

<template>
  <div class="content-host">
    <h1 v-if="title" class="sr-only">{{ title }}</h1>
    <slot />
  </div>
</template>