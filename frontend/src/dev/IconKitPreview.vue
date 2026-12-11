<script setup>
/**
 * 开发专用：Phase 2-A 图标/数据图形预览页（非业务路由，仅 DEV 门控）。
 * 地址：/__dev/iconkit（生产构建中被 import.meta.env.DEV 摇树移除）。
 */
import IconDisasterLandslide from '../components/icons/IconDisasterLandslide.vue'
import IconDisasterCollapse from '../components/icons/IconDisasterCollapse.vue'
import IconDisasterCrack from '../components/icons/IconDisasterCrack.vue'
import IconDisasterWaterLevel from '../components/icons/IconDisasterWaterLevel.vue'
import IconDisasterRainfall from '../components/icons/IconDisasterRainfall.vue'
import IconDisasterTilt from '../components/icons/IconDisasterTilt.vue'
import IconDisasterGnss from '../components/icons/IconDisasterGnss.vue'
import IconDisasterCamera from '../components/icons/IconDisasterCamera.vue'
import IconDisasterSiren from '../components/icons/IconDisasterSiren.vue'
import IconDisasterGateway from '../components/icons/IconDisasterGateway.vue'
import IconDisasterPower from '../components/icons/IconDisasterPower.vue'
import IconDisasterComm from '../components/icons/IconDisasterComm.vue'
import SignalBars from '../components/ui/SignalBars.vue'
import BatteryRing from '../components/ui/BatteryRing.vue'
import AiHealthMatrix from '../components/ui/AiHealthMatrix.vue'
import OnlineRateBar from '../components/ui/OnlineRateBar.vue'

const phenomenon = [
  ['滑坡', IconDisasterLandslide],
  ['崩塌', IconDisasterCollapse],
  ['裂缝', IconDisasterCrack],
  ['水位', IconDisasterWaterLevel],
  ['雨量', IconDisasterRainfall],
  ['倾角', IconDisasterTilt],
]
const devices = [
  ['GNSS', IconDisasterGnss],
  ['摄像头', IconDisasterCamera],
  ['声光报警', IconDisasterSiren],
  ['网关', IconDisasterGateway],
  ['供电', IconDisasterPower],
  ['通信', IconDisasterComm],
]
</script>

<template>
  <div class="dev-iconkit">
    <h1>Phase 2-A · 图标与数据图形预览</h1>
    <p class="hint"
      >非业务页（DEV 门控）；现象组统一地平线 y=17 无框，设备组统一 2px 内缩设备框。</p
    >

    <h2>现象组（无框 · 地平线 y=17）</h2>
    <div class="grid">
      <div v-for="[label, Icon] in phenomenon" :key="label" class="cell">
        <component :is="Icon" class="icon-20" />
        <span>{{ label }}</span>
      </div>
    </div>

    <h2>设备组（有框 · 16×16 / r=2 / 2px 内缩）</h2>
    <div class="grid">
      <div v-for="[label, Icon] in devices" :key="label" class="cell">
        <component :is="Icon" class="icon-20" />
        <span>{{ label }}</span>
      </div>
    </div>

    <h2>尺寸阶梯</h2>
    <div class="grid">
      <IconDisasterLandslide class="icon-16" />
      <IconDisasterLandslide class="icon-20" />
      <IconDisasterLandslide class="icon-24" />
      <span class="hint">16 / 20 / 24</span>
    </div>

    <h2>数据图形（含无数据回落）</h2>
    <div class="grid">
      <div class="cell"><SignalBars :value="2" /><span>信号（有数据）</span></div>
      <div class="cell"><SignalBars :value="null" /><span>信号（无数据）</span></div>
      <div class="cell"><BatteryRing :value="68" /><span>电量（有数据）</span></div>
      <div class="cell"><BatteryRing :value="null" /><span>电量（无数据）</span></div>
      <div class="cell"
        ><AiHealthMatrix :value="'39.1/100'" style="width: 32px" /><span>点阵 32px</span></div
      >
      <div class="cell"
        ><AiHealthMatrix :value="'39.1/100'" style="width: 20px" /><span>文本 20px</span></div
      >
      <div class="cell"><OnlineRateBar :value="92" /><span>在线率</span></div>
      <div class="cell"><OnlineRateBar :value="null" /><span>在线率（无数据）</span></div>
    </div>
  </div>
</template>

<style scoped>
.dev-iconkit {
  padding: 24px;
  color: var(--c-ink-1, #16291f);
  background: var(--c-surface, #fff);
  min-height: 100vh;
}

h1 {
  font-size: 18px;
  margin: 0 0 6px;
}

h2 {
  font-size: 14px;
  margin: 22px 0 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--c-border-2, #dde7df);
}

.hint {
  font-size: 12px;
  color: var(--c-text-3-ink, #6b7f74);
}

.grid {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  align-items: center;
}

.cell {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.icon-16 {
  width: 16px;
  height: 16px;
}

.icon-20 {
  width: 20px;
  height: 20px;
}

.icon-24 {
  width: 24px;
  height: 24px;
}
</style>
