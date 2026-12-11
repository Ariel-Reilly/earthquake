import { ref } from 'vue'

/**
 * 侧边栏折叠状态（★ 单一来源）
 *
 * 口径（task-12）：
 *   · 折叠状态只由本 composable 维护，持久化到 localStorage
 *     `disasterguard_sidebar_collapsed`（'1' = 折叠，'0' = 展开）；
 *   · MainLayout 调用一次拿到状态与 setter，SidebarNav 只通过 prop 接收；
 *   · localStorage 读写全部 try/catch —— 隐私模式 / 配额异常时退化为内存态，
 *     不影响导航可用性；
 *   · 折叠只在桌面（>1024px）生效；≤1024px 抽屉行为不变（由 CSS 媒体查询控制，
 *     状态本身仍保留，回到桌面时沿用用户上次选择）。
 */
const STORAGE_KEY = 'disasterguard_sidebar_collapsed'

function readStored() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const collapsed = ref(readStored())

export function useSidebarCollapse() {
  function setCollapsed(value) {
    collapsed.value = Boolean(value)
    try {
      window.localStorage.setItem(STORAGE_KEY, collapsed.value ? '1' : '0')
    } catch {
      /* 隐私模式 / 配额异常：仅保留内存态 */
    }
  }

  function toggle() {
    setCollapsed(!collapsed.value)
  }

  return { collapsed, toggle, setCollapsed }
}
