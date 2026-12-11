<script setup>
/**
 * icon-disaster-* 基础图元（Phase 2-E 线稿版：撤回剪影）
 *
 * 规范：
 *   · 线稿 + 现象组统一地平线 **y=17** 锚定（`M2 17 H18`）。
 *   · 现象组：滑坡=坡面斜线+落石点；崩塌=断块错位+落石点；裂缝=地表断口、锯齿贴地；
 *     水位=水面线+刻度；雨量=雨滴+地面；倾角=基线+角度弧。
 *   · 设备组：统一设备框（x=2..18 / y=2..18，r=2，2px 内缩）；框内符号：
 *     摄像机、十字定位、喇叭+声波（不用竖条）、插头、天线+波、网关双向箭头进出框。
 *   · 硬约束：不得使用与数据图形同构的形状（折线/柱/散点/面积）；裂缝不得再被读成折线。
 *
 * 规格：20px 网格 / 1.5px 线宽 / 单色 currentColor。
 */
import { computed } from 'vue'

const props = defineProps({
  name: {
    type: String,
    default: 'landslide',
  },
})

const HORIZON = 'M2 17 H18'
const DEVICE_FRAME =
  'M4 2 H16 A2 2 0 0 1 18 4 V16 A2 2 0 0 1 16 18 H4 A2 2 0 0 1 2 16 V4 A2 2 0 0 1 4 2 Z'

const ICONS = {
  // ── 现象组：地平线 + 线稿 + 落石点 ──
  landslide: {
    group: 'phenomenon',
    paths: ['M4 17 L11 6 L14 9 L17 5'],
    dots: [
      { cx: 7, cy: 15.2, r: 0.8 },
      { cx: 10, cy: 16, r: 0.6 },
      { cx: 14, cy: 15.2, r: 0.7 },
    ],
  },
  collapse: {
    group: 'phenomenon',
    paths: ['M4 17 V9 H8 V13 H13 V7 H17 V17'],
    dots: [
      { cx: 9, cy: 15.2, r: 0.7 },
      { cx: 12, cy: 16.1, r: 0.6 },
    ],
  },
  crack: {
    group: 'phenomenon',
    // 锯齿必须贴地：起点 y=17，不悬空
    paths: ['M9 17 L10 13 L8 11 L11 8 L9.5 5.5 L11 3'],
    dots: [{ cx: 12, cy: 16.2, r: 0.6 }],
  },
  'water-level': {
    group: 'phenomenon',
    paths: ['M2 13 q3 -1.5 6 0 t6 0 t4 0', 'M15 9 v3', 'M17 10 v2'],
  },
  rainfall: {
    group: 'phenomenon',
    paths: ['M5 9 a3 2 0 0 1 6 -1 a2 2 0 0 1 3 2', 'M6 12 V15', 'M10 12 V16', 'M14 12 V15'],
  },
  tilt: {
    group: 'phenomenon',
    paths: ['M4 17 L13 8', 'M9 17 a5 5 0 0 0 2 -3'],
  },
  // ── 设备组：外框 + 框内单一强符号（线稿）──
  gnss: {
    group: 'device',
    paths: ['M10 7 V13', 'M7 10 H13', 'M10 7 a3 3 0 1 0 0.01 0'],
  },
  camera: {
    group: 'device',
    paths: ['M6 8 H12 V14 H6 Z', 'M12 10 L15 8.5 V13.5 L12 12', 'M8 11 a1.2 1.2 0 1 0 0.01 0'],
  },
  siren: {
    group: 'device',
    paths: ['M6 13 H8 L12 10 V16 L8 13 H6 Z', 'M13 8 q2 2 0 4', 'M15 6 q4 4 0 8'],
  },
  power: {
    group: 'device',
    paths: ['M8 8 V6', 'M12 8 V6', 'M7 8 H13 V13 a3 3 0 0 1 -6 0 Z'],
  },
  comm: {
    group: 'device',
    paths: ['M10 16 V8', 'M7 8 q3 -3 6 0', 'M5 5 q5 -5 10 0', 'M8 16 H12'],
  },
  gateway: {
    group: 'device',
    paths: ['M5 10 H15', 'M7 8 L5 10 L7 12', 'M13 8 L15 10 L13 12'],
  },
}

const icon = computed(() => ICONS[props.name] ?? ICONS.landslide)
const isPhenomenon = computed(() => icon.value.group === 'phenomenon')
const isDevice = computed(() => icon.value.group === 'device')
const paths = computed(() =>
  isPhenomenon.value ? [HORIZON, ...icon.value.paths] : icon.value.paths
)
</script>

<template>
  <svg
    class="icon-disaster"
    :class="`icon-disaster--${icon.group}`"
    width="1em"
    height="1em"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-if="isDevice" :d="DEVICE_FRAME" />
    <path v-for="(d, i) in paths" :key="i" :d="d" />
    <circle
      v-for="(c, i) in icon.dots ?? []"
      :key="`d${i}`"
      :cx="c.cx"
      :cy="c.cy"
      :r="c.r"
      fill="currentColor"
      stroke="none"
    />
  </svg>
</template>

<style scoped>
.icon-disaster {
  display: inline-block;
  flex: 0 0 auto;
  vertical-align: -0.15em;
  border: 0 solid var(--c-border-2);
}
</style>
