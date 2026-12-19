/**
 * v3 顶栏时间分段（实时 / 24 小时 / 7 天）的轻量共享状态。
 * 页面在 onMounted 里调用 setSeg(['今日', '近 7 天', '近 30 天'], 0) 声明本页的段，
 * 顶栏渲染对应分段，当前激活索引可在页面里读取（用于让列表跟着时间段刷新）。
 */
import { reactive } from 'vue'

const state = reactive({ seg: null, active: 0 })

export function useV3Topbar() {
  function setSeg(items, active = 0) {
    state.seg = items
    state.active = active
  }
  function setActive(i) {
    state.active = i
  }
  function clearSeg() {
    state.seg = null
    state.active = 0
  }
  return { state, setSeg, setActive, clearSeg }
}