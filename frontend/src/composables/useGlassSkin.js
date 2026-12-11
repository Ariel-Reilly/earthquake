import { watch, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'

/**
 * 氛围玻璃皮肤开关（★ data-skin 的唯一写入者）
 *
 * 口径（裁定 1a · data-skin 单一来源）：
 *   · 皮肤由路由 `meta.skin` 驱动，令牌唯一来源是 `router/index.js`；
 *     目前只有 overview 路由带 `meta: { skin: 'glass' }`。
 *   · 本文件是全站唯一允许写 `<html data-skin="…">` 的地方；页面 / 布局 /
 *     组件不得自己写 data-skin。门禁：`npm run check:skin`
 *     （scripts/verify-skin-scope.mjs 扫描 src，除本文件外出现写操作即失败）。
 *   · 导航离开带 skin 的路由时自动移除属性 —— 既有视觉层完全恢复，
 *     不需要「记得手动删属性」。
 *
 * 用法：布局层调用一次即可，跟随路由自动同步。
 *   import { useGlassSkin } from '../composables/useGlassSkin'
 *   useGlassSkin()
 */
const SKIN_ATTR = 'data-skin'

function applySkin(skin) {
  const root = document.documentElement
  if (skin) {
    root.setAttribute(SKIN_ATTR, skin)
  } else {
    root.removeAttribute(SKIN_ATTR)
  }
}

export function useGlassSkin() {
  const route = useRoute()
  watch(
    () => route.meta.skin,
    (skin) => applySkin(skin),
    { immediate: true }
  )
  onBeforeUnmount(() => applySkin(null))
}
