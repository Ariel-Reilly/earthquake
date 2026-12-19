<script setup>
/**
 * 角色工作台加载骨架：沿用 v8 扁平工作面的实际布局（指标横条 + 双栏面板），
 * 仅在接口未返回时占位，数据到达后由各角色控制台原模板整体替换，最终视觉零变化。
 */
</script>

<template>
  <div class="rp-skeleton" role="status" aria-busy="true" aria-label="正在加载">
    <div class="rp-sk-strip">
      <div v-for="n in 4" :key="n" class="rp-sk-stat">
        <span class="rp-sk-bar" style="width: 38%; height: 10px"></span>
        <span class="rp-sk-bar" style="width: 52%; height: 22px"></span>
        <span class="rp-sk-bar" style="width: 70%; height: 9px"></span>
      </div>
    </div>
    <div class="rp-sk-grid">
      <div class="rp-sk-panel">
        <span class="rp-sk-bar" style="width: 38%; height: 13px"></span>
        <span v-for="n in 5" :key="n" class="rp-sk-row"></span>
      </div>
      <div class="rp-sk-panel">
        <span class="rp-sk-bar" style="width: 32%; height: 13px"></span>
        <span v-for="n in 4" :key="n" class="rp-sk-row"></span>
      </div>
    </div>
    <span class="sr-only">正在加载…</span>
  </div>
</template>

<style scoped>
.rp-skeleton {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 2px 0;
}
.rp-sk-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border: 1px solid var(--v8-line);
  background: var(--v8-work);
  border-radius: 6px;
  overflow: hidden;
}
.rp-sk-stat {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-right: 1px solid var(--v8-line);
}
.rp-sk-stat:last-child {
  border-right: 0;
}
.rp-sk-bar,
.rp-sk-row {
  display: block;
  border-radius: 4px;
  background: var(--v8-raised);
  animation: rp-sk-pulse 1.4s ease-in-out infinite;
}
.rp-sk-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 14px;
}
.rp-sk-panel {
  border: 1px solid var(--v8-line);
  background: var(--v8-work);
  border-radius: 6px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 280px;
}
.rp-sk-row {
  height: 46px;
  width: 100%;
}
@keyframes rp-sk-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}
@media (max-width: 1100px) {
  .rp-sk-strip {
    grid-template-columns: repeat(2, 1fr);
  }
  .rp-sk-stat:nth-child(2) {
    border-right: 0;
  }
  .rp-sk-grid {
    grid-template-columns: 1fr;
  }
}
@media (prefers-reduced-motion: reduce) {
  .rp-sk-bar,
  .rp-sk-row {
    animation: none;
  }
}
</style>