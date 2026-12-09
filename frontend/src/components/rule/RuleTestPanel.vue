<script setup>
/**
 * 规则测试面板组件
 */
import { computed, onMounted, reactive, ref } from "vue"
import { Check, Loader2, Play, X } from "lucide-vue-next"

const props = defineProps({
  rule: { type: Object, required: true },
})

const emit = defineEmits(["close", "notify"])

const testing = ref(false)
const result = ref(null)

const testData = reactive({
  rainfall_24h: 55,
  rainfall_7d: 150,
  slope: 35,
  displacement_rate: 6,
  soil_moisture: 0.82,
  water_level: 28,
  earthquake_mag: 0,
  temperature: 25,
  crack_width: 8,
  tilt_angle: 2,
})

const fieldOptions = [
  { value: "rainfall_24h", label: "降雨量 (24h)", unit: "mm" },
  { value: "rainfall_7d", label: "降雨量 (7d)", unit: "mm" },
  { value: "slope", label: "坡度", unit: "°" },
  { value: "displacement_rate", label: "位移速率", unit: "mm/d" },
  { value: "soil_moisture", label: "土壤湿度", unit: "%" },
  { value: "water_level", label: "河流水位", unit: "m" },
  { value: "earthquake_mag", label: "地震震级", unit: "M" },
  { value: "temperature", label: "温度", unit: "°C" },
  { value: "crack_width", label: "裂缝宽度", unit: "mm" },
  { value: "tilt_angle", label: "倾斜角", unit: "°" },
]

const fieldMap = Object.fromEntries(fieldOptions.map(f => [f.value, f]))

async function runTest() {
  testing.value = true
  result.value = null

  try {
    const { testRule } = await import("../../services/_architecture/domain/ruleEngineService")
    const request = {
      ruleId: props.rule.id,
      inputData: { ...testData },
    }
    result.value = await testRule(request)
  } catch (e) {
    // 后端 /rules/test 不可用时的本地预演：只做条件表达式的字面比对，
    // 结果必须显式标注为"本地预演"，不能冒充规则引擎的真实执行结论。
    const matched = []
    const failed = []

    const conditions = props.rule.conditions?.items || []
    for (const cond of conditions) {
      const actual = testData[cond.field]
      const threshold = cond.value
      let passed = false

      switch (cond.op) {
        case ">": passed = actual > threshold; break
        case "<": passed = actual < threshold; break
        case ">=": passed = actual >= threshold; break
        case "<=": passed = actual <= threshold; break
        case "==": passed = actual === threshold; break
        case "!=": passed = actual !== threshold; break
      }

      const unit = fieldMap[cond.field]?.unit || ""
      const desc = `${cond.field} ${cond.op} ${threshold}${unit}（实际: ${actual}${unit}）`

      if (passed) matched.push(desc)
      else failed.push(desc)
    }

    const triggered = matched.length === conditions.length && conditions.length > 0

    result.value = {
      triggered,
      source: "local",
      warning: `后端规则引擎调用失败（${e?.message ?? "接口不可用"}），以下为前端本地预演，未经过后端规则引擎。`,
      message: triggered
        ? `条件满足（${matched.length}/${conditions.length}）`
        : `条件不满足（满足 ${matched.length} 项，失败 ${failed.length} 项）`,
      matchedConditions: matched,
      failedConditions: failed,
      actionResults: [],
    }
  } finally {
    testing.value = false
  }
}

function close() {
  emit("close")
}
</script>

<template>
  <div class="test-panel">
    <header class="panel-header">
      <div>
        <h4>规则测试</h4>
        <small>{{ rule.name }}</small>
      </div>
      <button class="close-btn" title="关闭规则测试面板" aria-label="关闭规则测试面板" @click="close">
        <X :size="16" />
      </button>
    </header>

    <div class="panel-body">
      <div class="test-data">
        <h5>输入数据</h5>
        <div class="data-grid">
          <label v-for="field in fieldOptions" :key="field.value" class="data-item">
            <span>{{ field.label }}</span>
            <div class="input-with-unit">
              <input
                type="number"
                v-model.number="testData[field.value]"
                step="0.1"
              />
              <span class="unit">{{ field.unit }}</span>
            </div>
          </label>
        </div>
      </div>

      <div class="test-actions">
        <button class="run-btn" @click="runTest" :disabled="testing">
          <Loader2 v-if="testing" :size="16" class="spin" />
          <Play v-else :size="16" />
          运行测试
        </button>
      </div>

      <div v-if="result" class="test-result">
        <h5>测试结果</h5>
        <div class="result-summary" :class="{ passed: result.triggered, failed: !result.triggered }">
          <div class="result-icon">
            <Check v-if="result.triggered" :size="20" />
            <X v-else :size="20" />
          </div>
          <div class="result-text">
            <strong>{{ result.triggered ? "条件触发" : "条件未触发" }}</strong>
            <span>{{ result.message }}</span>
          </div>
        </div>

        <p v-if="result.warning" class="result-warning">{{ result.warning }}</p>

        <div v-if="result.matchedConditions?.length" class="condition-list">
          <h6>满足的条件</h6>
          <ul>
            <li v-for="(cond, i) in result.matchedConditions" :key="i" class="passed">
              {{ cond }}
            </li>
          </ul>
        </div>

        <div v-if="result.failedConditions?.length" class="condition-list">
          <h6>未满足的条件</h6>
          <ul>
            <li v-for="(cond, i) in result.failedConditions" :key="i" class="failed">
              {{ cond }}
            </li>
          </ul>
        </div>

        <div v-if="result.actionResults?.length" class="action-list">
          <h6>动作执行结果</h6>
          <div v-for="(action, i) in result.actionResults" :key="i" class="action-item">
            <span class="action-type">{{ action.type }}</span>
            <span class="action-result" :class="{ success: action.executed, error: !action.executed }">
              {{ action.executed ? "已执行" : "失败" }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.test-panel {
  background: var(--c-surface);
  border: 1px solid var(--c-brand-soft);
  border-radius: var(--r-lg);
  overflow: hidden;
}

.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 18px;
  border-bottom: 1px solid var(--c-brand-soft);
  background: var(--c-surface-2);
}

.panel-header h4 {
  margin: 0;
  font-size: 14px;
  color: var(--c-text);
}

.panel-header small {
  color: var(--c-text-2);
  font-size: 12px;
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--c-brand-deep);
  border-radius: var(--r-sm);
  cursor: pointer;
}

/* 触控设备：28px 关闭按钮放大到 44px */
@media (pointer: coarse) {
  .close-btn {
    flex: 0 0 auto;
    width: 44px;
    height: 44px;
  }
}

.close-btn:hover {
  background: var(--c-brand-mist);
}

.panel-body {
  padding: 18px;
}

.test-data h5,
.test-result h5 {
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--c-text);
  font-weight: 600;
}

.data-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}

.data-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.data-item span {
  font-size: 11px;
  color: var(--c-text-2);
}

.input-with-unit {
  display: flex;
  align-items: center;
  gap: 4px;
}

.input-with-unit input {
  flex: 1;
  padding: 6px 8px;
  border: 1px solid rgb(60 60 67 / 10%);
  border-radius: var(--r-xs);
  font-size: 13px;
  background: var(--c-surface-2);
}

.input-with-unit .unit {
  font-size: 11px;
  color: var(--c-text-2);
  min-width: 24px;
}

.test-actions {
  margin: 16px 0;
  padding-top: 16px;
  border-top: 1px dashed var(--c-brand-soft);
}

.run-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 10px 20px;
  border: none;
  background: var(--c-brand);
  color: var(--c-on-brand);
  border-radius: var(--r-sm);
  font-size: 13px;
  cursor: pointer;
}

.run-btn:hover:not(:disabled) {
  background: #2c5282;
}

.run-btn:disabled {
  opacity: 0.6;
}

.result-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border-radius: var(--r-sm);
  margin-bottom: 16px;
}

.result-summary.passed {
  background: var(--c-brand-mist);
  color: var(--c-success);
}

.result-summary.failed {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.result-warning {
  margin: 10px 0 0;
  padding: 8px 12px;
  background: var(--c-warning-bg, #fdf6e3);
  color: var(--c-warning-ink, #8a6d1f);
  border-radius: var(--r-sm, 6px);
  font-size: 12px;
  line-height: 1.6;
}

.result-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: rgb(255 255 255 / 50%);
}

.result-summary.passed .result-icon {
  background: rgb(56 161 105 / 20%);
}

.result-summary.failed .result-icon {
  background: rgb(199 85 59 / 20%);
}

.result-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.result-text strong {
  font-size: 14px;
}

.result-text span {
  font-size: 12px;
  opacity: 0.8;
}

.condition-list,
.action-list {
  margin-bottom: 12px;
}

.condition-list h6,
.action-list h6 {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--c-brand-deep);
  font-weight: 600;
}

.condition-list ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

.condition-list li {
  padding: 6px 10px;
  border-radius: var(--r-xs);
  font-size: 12px;
  font-family: monospace;
  margin-bottom: 4px;
}

.condition-list li.passed {
  background: var(--c-brand-mist);
  color: var(--c-success);
}

.condition-list li.failed {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.action-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 10px;
  background: var(--c-surface-2);
  border-radius: var(--r-sm);
  margin-bottom: 6px;
}

.action-type {
  font-size: 12px;
  color: var(--c-text);
}

.action-result {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: var(--r-xs);
}

.action-result.success {
  background: var(--c-brand-mist);
  color: var(--c-success);
}

.action-result.error {
  background: var(--c-danger-bg);
  color: var(--c-danger-strong);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}
</style>
