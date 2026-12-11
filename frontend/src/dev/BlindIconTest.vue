<script setup>
/**
 * 开发专用：Phase 2-A 图标盲测页（非业务路由，仅 DEV 门控）。
 * 地址：/__dev/blind-icons
 * 要求：12 个图标 20px 实尺寸并排、隐藏文字标签、只留编号 1–12、白底黑图标、无装饰。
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

// 顺序故意打散（不按语义分组），避免编号顺序暗示分组
const icons = [
  IconDisasterCamera,
  IconDisasterLandslide,
  IconDisasterGateway,
  IconDisasterCrack,
  IconDisasterGnss,
  IconDisasterRainfall,
  IconDisasterSiren,
  IconDisasterWaterLevel,
  IconDisasterPower,
  IconDisasterCollapse,
  IconDisasterComm,
  IconDisasterTilt,
]
</script>

<template>
  <div class="blind">
    <div v-for="(Icon, idx) in icons" :key="idx" class="item">
      <component :is="Icon" class="blind-icon" />
      <span class="blind-index">{{ idx + 1 }}</span>
    </div>
  </div>
</template>

<style scoped>
.blind {
  display: flex;
  flex-wrap: wrap;
  gap: 28px;
  padding: 32px;
  background: #fff;
  color: #000;
  min-height: 100vh;
  align-items: flex-start;
}

.item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 40px;
}

/* 20px 实尺寸，黑图标、无装饰 */
.blind-icon {
  width: 20px;
  height: 20px;
  color: #000;
}

/* 编号不算提示：只给序号，无文字标签 */
.blind-index {
  font-size: 11px;
  line-height: 1;
  color: #000;
}
</style>
