<script setup>
/**
 * 404 页面（路径不存在）。
 *
 * 2026-12 之前这里是 `{ template: '...' }` 的内联对象：Vue 3 运行时构建不含模板编译器，
 * 该写法在浏览器里直接报 "runtime compilation is not supported" → 路由切了但页面空白。
 * 改成 SFC 后由构建期编译，顺带把「页面不存在」与「无权访问」在视觉上区分开：
 * 404 说地址错了（给返回首页），越权则回落角色首页并提示（不再有整页错误）。
 */
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowLeft, Home, MapPinOff, MountainSnow } from "lucide-vue-next";

const route = useRoute();
const router = useRouter();

const requestedPath = computed(() => route.fullPath || route.path || "");

function backHome() {
  router.replace("/dashboard");
}

function goBack() {
  if (window.history.length > 1) {
    router.back();
    return;
  }
  backHome();
}
</script>

<template>
  <div class="error-shell">
    <div class="error-card">
      <div class="error-illustration">
        <MapPinOff :size="140" :stroke-width="1.4" />
      </div>

      <div class="error-code">404</div>
      <h1 class="error-title">页面不存在</h1>
      <p class="error-desc">地址可能已变更或输入有误</p>

      <div v-if="requestedPath" class="error-meta">
        <span class="meta-key">请求路径</span>
        <code>{{ requestedPath }}</code>
      </div>

      <div class="error-actions">
        <button class="btn btn-primary" @click="backHome">
          <Home :size="16" />
          返回首页
        </button>
        <button class="btn btn-secondary" @click="goBack">
          <ArrowLeft :size="16" />
          上一步
        </button>
      </div>

      <div class="error-brand">
        <MountainSnow :size="14" :stroke-width="2.4" />
        <span>地脉智巡 · GEO-SENTRY v1.7</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 页面骨架与 500 页共用全局 .error-* 样式；这里只补 404 的
   主 CTA 配色（与全站主按钮一致：亮绿底 + 深墨绿字）。
   注意：`.error-code` 是「渐变裁字」——scoped 里重写 background 时必须
   同时重述 background-clip/color，否则会退回成一条实心色块（2026-12 实测）。 */
.error-card {
  border-top: 4px solid var(--c-brand, var(--c-brand));
}

.error-code {
  background: linear-gradient(135deg, var(--c-brand, var(--c-brand)) 0%, var(--c-brand-hover) 100%);
  background-clip: text;
  color: transparent;
}

.btn-primary {
  background: var(--c-bright, #30bd19);
  border-color: var(--c-bright, #30bd19);
  color: var(--c-on-bright, #0f2a1b);
}

.btn-primary:hover {
  background: var(--c-bright-hover, #3ecf26);
  transform: translateY(-1px);
  box-shadow: var(--tech-accent-shadow-soft);
}

.btn-secondary {
  background: var(--c-surface);
  color: var(--c-brand, var(--c-brand));
  border-color: var(--c-border, #dde8e4);
}

.btn-secondary:hover {
  background: var(--c-brand-light, rgb(46 139 74 / 8%));
  border-color: var(--c-brand, var(--c-brand));
}

@media (width <= 520px) {
  .error-card {
    padding: 36px 24px 24px;
  }

  .error-code {
    font-size: 72px;
  }

  .error-title {
    font-size: 20px;
  }
}
</style>
