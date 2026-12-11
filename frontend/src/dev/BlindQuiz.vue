<script setup>
/**
 * 开发专用：Phase 2-C 三选一盲测页（非业务路由，仅 DEV 门控）。
 * 地址：/__dev/blind-quiz
 *
 * 6 题，每题给 3 个同类图标（A/B/C），题面给目标含义；选择结果只记录在页面上，
 * 不显示答案（答案在每题容器 data-answer 属性中，供评分人核对）。
 * 评审构成：≥1 运维 + 2 非业务人员；AI 仅作筛查，不计验收分。
 */
import IconDisasterLandslide from '../components/icons/IconDisasterLandslide.vue'
import IconDisasterCollapse from '../components/icons/IconDisasterCollapse.vue'
import IconDisasterCrack from '../components/icons/IconDisasterCrack.vue'
import IconDisasterWaterLevel from '../components/icons/IconDisasterWaterLevel.vue'
import IconDisasterRainfall from '../components/icons/IconDisasterRainfall.vue'
import IconDisasterTilt from '../components/icons/IconDisasterTilt.vue'
import IconDisasterGnss from '../components/icons/IconDisasterGnss.vue'
import IconDisasterCamera from '../components/icons/IconDisasterCamera.vue'
import IconDisasterGateway from '../components/icons/IconDisasterGateway.vue'
import IconDisasterSiren from '../components/icons/IconDisasterSiren.vue'
import IconDisasterPower from '../components/icons/IconDisasterPower.vue'
import IconDisasterComm from '../components/icons/IconDisasterComm.vue'
import { reactive } from 'vue'

// 重点 6 类必须覆盖：摄像头 / 裂缝 / 水位 / 雨量 / GNSS / 倾角
const QUESTIONS = [
  {
    prompt: '选出表示「摄像头」的图标',
    options: [IconDisasterCamera, IconDisasterGnss, IconDisasterGateway],
    answer: 0,
  },
  {
    prompt: '选出表示「裂缝」的图标',
    options: [IconDisasterLandslide, IconDisasterCrack, IconDisasterCollapse],
    answer: 1,
  },
  {
    prompt: '选出表示「水位」的图标',
    options: [IconDisasterWaterLevel, IconDisasterRainfall, IconDisasterTilt],
    answer: 0,
  },
  {
    prompt: '选出表示「雨量」的图标',
    options: [IconDisasterRainfall, IconDisasterWaterLevel, IconDisasterTilt],
    answer: 0,
  },
  {
    prompt: '选出表示「GNSS」的图标',
    options: [IconDisasterCamera, IconDisasterGnss, IconDisasterGateway],
    answer: 1,
  },
  {
    prompt: '选出表示「倾角」的图标',
    options: [IconDisasterTilt, IconDisasterWaterLevel, IconDisasterRainfall],
    answer: 0,
  },
]

const picked = reactive({})
</script>

<template>
  <div class="quiz">
    <h1>图标三选一盲测（6 题）</h1>
    <p class="note">
      合格判定：1 名运维人员跑 6 题，≥5/6 通过（重点 6 类：摄像头/裂缝/水位/雨量/GNSS/倾角）。
      非业务评审只用于发现「被读成图表」硬伤，不计入合格判定；AI 筛查记录仅供参考。
      判定优先级：「被读成图表/数据图形」= 硬失败；「认不出专业术语」= 软失败（可接受）。
    </p>

    <section
      v-for="(q, qi) in QUESTIONS"
      :key="qi"
      class="q"
      :data-answer="String.fromCharCode(65 + q.answer)"
    >
      <h2>{{ qi + 1 }}. {{ q.prompt }}</h2>
      <div class="options">
        <button
          v-for="(Icon, oi) in q.options"
          :key="oi"
          type="button"
          class="opt"
          :class="{ active: picked[qi] === oi }"
          @click="picked[qi] = oi"
        >
          <Icon class="icon-20" />
          <span>{{ String.fromCharCode(65 + oi) }}</span>
        </button>
      </div>
    </section>

    <p class="note">本页不显示答案；评分人按每题 `data-answer` 核对。</p>
  </div>
</template>

<style scoped>
.quiz {
  padding: 28px;
  background: #fff;
  color: #000;
  min-height: 100vh;
}

h1 {
  font-size: 18px;
  margin: 0 0 8px;
}

.note {
  font-size: 12px;
  line-height: 1.6;
  color: #333;
}

.q {
  margin-top: 18px;
}

h2 {
  font-size: 14px;
  margin: 0 0 8px;
}

.options {
  display: flex;
  gap: 16px;
}

.opt {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 64px;
  padding: 8px;
  border: 1px solid #999;
  border-radius: 6px;
  background: #fff;
  color: #000;
  cursor: pointer;
}

.opt.active {
  border-color: #000;
  outline: 2px solid #000;
}

.icon-20 {
  width: 20px;
  height: 20px;
  color: #000;
}
</style>
