<template>
  <!-- 11 AI 研判 · 图像识别（真实 /api/ai/detect 推理，禁止伪造检测框） -->
  <div class="v7page dp-page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>图像识别</h1>
          <p>巡检照片上传　·　YOLOv8 业务模型实时推理　·　输出病害类别、位置框与置信度</p>
        </div>
        <div class="sp"></div>
        <span class="bd" :class="result ? (result.degraded ? 'y' : 'g') : 'k'">
          {{ result ? (result.degraded ? '降级结果' : '真实模型') : '等待识别' }}
        </span>
        <span class="bd k">{{ result?.model || 'yolov8n-business' }}</span>
      </div>

      <div class="v7err" v-if="error">
        <span>{{ error }}</span>
        <a v-if="file && !loading" class="lnk" @click="runDetect">重试</a>
      </div>

      <div class="dp-grid">
        <!-- 左：照片选择与预览 -->
        <div class="panel dp-left">
          <div class="ph2">
            <b>巡检照片</b>
            <s>{{ file ? fileName : '尚未选择' }}</s>
          </div>

          <div class="dp-stage">
            <input
              ref="inputRef"
              type="file"
              class="dp-file"
              accept="image/png,image/jpeg,image/webp"
              @change="onFileChange"
            />
            <div
              v-if="!previewUrl"
              class="dp-drop"
              role="button"
              tabindex="0"
              @click="pickFile"
              @keydown.enter.prevent="pickFile"
              @keydown.space.prevent="pickFile"
              @dragover.prevent="dragging = true"
              @dragleave.prevent="dragging = false"
              @drop.prevent="onDrop"
              :class="{ 'is-drag': dragging }"
            >
              <FileImage :size="34" aria-hidden="true" />
              <b>选择或拖入一张巡检照片</b>
              <span>支持 JPG / PNG / WebP，单张不超过 10MB</span>
              <em class="btn" @click.stop="pickFile">选择照片</em>
            </div>

            <div v-else class="dp-preview">
              <div class="dp-canvas" :style="canvasStyle">
                <img ref="imgRef" :src="previewUrl" alt="待识别巡检照片" @load="onImgLoad" />
                <span
                  v-for="(d, i) in detections"
                  :key="i"
                  class="dp-box"
                  :style="boxStyle(d, i)"
                  :title="`${classLabel(d)} · ${pct(d.confidence)}`"
                >
                  <i>{{ classLabel(d) }} {{ pct(d.confidence) }}</i>
                </span>
              </div>
              <div class="dp-meta">
                <span class="mono">{{ fileName }}</span>
                <span>{{ natural.w ? `${natural.w} × ${natural.h}px` : '' }}</span>
              </div>
            </div>
          </div>

          <div class="dp-actions">
            <button class="btn dp-main" type="button" :disabled="!file || loading" @click="runDetect">
              <ScanLine :size="14" aria-hidden="true" />
              {{ loading ? '识别中…' : result ? '重新识别' : '开始识别' }}
            </button>
            <button v-if="file" class="btn gh" type="button" :disabled="loading" @click="pickFile">
              <RotateCcw :size="14" aria-hidden="true" />
              更换照片
            </button>
          </div>
        </div>

        <!-- 右：识别结果 -->
        <div class="panel dp-right">
          <div class="ph2">
            <b>识别结果</b>
            <s>{{ result ? `共 ${result.detectionCount ?? detections.length} 个目标` : '—' }}</s>
          </div>

          <div class="dp-body scrolly">
            <div v-if="loading" class="v7load" style="height:180px">模型正在推理，请稍候…</div>

            <div v-else-if="!result" class="v7empty" style="height:220px">
              <b>尚未执行识别</b>
              <span>在左侧选择巡检照片，点击「开始识别」查看模型输出</span>
            </div>

            <template v-else>
              <div v-if="result.degraded" class="dp-warn">
                <ShieldAlert :size="15" aria-hidden="true" />
                当前识别结果为降级输出，不代表真实病害识别结论。
              </div>

              <div class="dp-summary">
                <div>
                  <span>识别目标</span>
                  <b class="mono">{{ detections.length }}</b>
                </div>
                <div>
                  <span>最高置信度</span>
                  <b class="mono">{{ detections.length ? pct(maxConfidence) : '—' }}</b>
                </div>
                <div>
                  <span>推理模型</span>
                  <b class="mono dp-model">{{ result.model || '—' }}</b>
                </div>
              </div>

              <div v-if="!detections.length" class="dp-empty">
                <CheckCircle2 :size="18" aria-hidden="true" />
                <div>
                  <b>未识别到裂缝或滑坡目标</b>
                  <span>照片中未检出业务类别；可更换更清晰、更近的巡检照片重试。</span>
                </div>
              </div>

              <div v-else class="dp-list">
                <div v-for="(d, i) in detections" :key="i" class="dp-item">
                  <span class="dp-mark" :class="'m' + (i % 4)">{{ String(i + 1).padStart(2, '0') }}</span>
                  <div class="dp-item-main">
                    <b>{{ classLabel(d) }}</b>
                    <span class="mono">bbox [{{ bboxText(d) }}]</span>
                  </div>
                  <div class="dp-conf">
                    <b class="mono">{{ pct(d.confidence) }}</b>
                    <div class="dp-bar"><i :style="{ width: pct(d.confidence) }"></i></div>
                  </div>
                </div>
              </div>

              <div class="dp-note">
                识别结果仅作巡检辅助参考，需人工核验后再写入隐患或事件处置流程。
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { FileImage, RotateCcw, ScanLine, ShieldAlert, CheckCircle2 } from 'lucide-vue-next'
import { aiApi } from '../../services/aiApi'

const emit = defineEmits(['notify'])

const inputRef = ref(null)
const imgRef = ref(null)
const file = ref(null)
const previewUrl = ref('')
const natural = ref({ w: 0, h: 0 })
const dragging = ref(false)
const loading = ref(false)
const error = ref('')
const result = ref(null)

const CLASS_LABELS = {
  crack: '裂缝',
  landslide: '滑坡 / 崩塌',
}

const fileName = computed(() => file.value?.name || '')
const detections = computed(() => {
  const list = result.value?.detections
  return Array.isArray(list) ? list : []
})
const maxConfidence = computed(() =>
  detections.value.reduce((m, d) => Math.max(m, Number(d.confidence) || 0), 0),
)
const canvasStyle = computed(() => {
  if (!natural.value.w || !natural.value.h) return {}
  return { aspectRatio: `${natural.value.w} / ${natural.value.h}` }
})

function pct(v) {
  const n = Number(v)
  return Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : '—'
}

function classLabel(d) {
  const raw = d?.className ?? d?.class_name ?? d?.label ?? 'unknown'
  return CLASS_LABELS[raw] || raw
}

function bboxText(d) {
  const b = d?.bbox
  if (!Array.isArray(b) || b.length < 4) return '—'
  return b.slice(0, 4).map((v) => Math.round(Number(v) || 0)).join(', ')
}

function boxStyle(d, i) {
  const b = d?.bbox
  if (!Array.isArray(b) || b.length < 4 || !natural.value.w || !natural.value.h) return {}
  const [x1, y1, x2, y2] = b.map((v) => Number(v) || 0)
  const left = Math.max(0, Math.min(100, (x1 / natural.value.w) * 100))
  const top = Math.max(0, Math.min(100, (y1 / natural.value.h) * 100))
  const width = Math.max(0, Math.min(100 - left, ((x2 - x1) / natural.value.w) * 100))
  const height = Math.max(0, Math.min(100 - top, ((y2 - y1) / natural.value.h) * 100))
  return { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }
}

function pickFile() {
  if (loading.value) return
  inputRef.value?.click()
}

function onFileChange(e) {
  const f = e.target.files?.[0]
  if (f) setFile(f)
  e.target.value = ''
}

function onDrop(e) {
  dragging.value = false
  if (loading.value) return
  const f = e.dataTransfer?.files?.[0]
  if (f) setFile(f)
}

function releasePreview() {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
  }
}

function setFile(f) {
  error.value = ''
  if (!f.type || !f.type.startsWith('image/')) {
    error.value = '请选择 JPG / PNG / WebP 格式的图片文件'
    emit('notify', error.value)
    return
  }
  if (f.size > 10 * 1024 * 1024) {
    error.value = '图片超过 10MB，请压缩后再上传'
    emit('notify', error.value)
    return
  }
  releasePreview()
  file.value = f
  result.value = null
  natural.value = { w: 0, h: 0 }
  previewUrl.value = URL.createObjectURL(f)
}

function onImgLoad(e) {
  const el = e.target
  natural.value = { w: el.naturalWidth || 0, h: el.naturalHeight || 0 }
}

async function runDetect() {
  if (!file.value) {
    error.value = '请先选择一张巡检照片'
    return
  }
  if (loading.value) return
  loading.value = true
  error.value = ''
  result.value = null
  try {
    const res = await aiApi.detect(file.value, 'yolo')
    result.value = {
      detections: Array.isArray(res?.detections) ? res.detections : [],
      model: res?.model || '',
      degraded: Boolean(res?.degraded ?? res?.mock),
      detectionCount: res?.detectionCount ?? res?.detections?.length ?? 0,
      processedImageUrl: res?.processedImageUrl || null,
    }
    const count = result.value.detections.length
    emit('notify', count ? `识别完成：检出 ${count} 个目标` : '识别完成：未检出病害目标')
  } catch (e) {
    error.value = '图像识别失败：' + (e?.message || '请检查 AI 服务是否在线')
  } finally {
    loading.value = false
  }
}

onBeforeUnmount(releasePreview)
</script>

<style scoped>
.dp-page .stage {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.dp-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(320px, 0.95fr);
  gap: 16px;
}
.dp-left,
.dp-right {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.dp-stage {
  flex: 1;
  min-height: 0;
  padding: 14px 16px 0;
  display: flex;
  flex-direction: column;
}
.dp-file {
  display: none;
}
.dp-drop {
  flex: 1;
  min-height: 260px;
  border: 1px dashed var(--line2);
  border-radius: 10px;
  background: #0F1214;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--ink3);
  cursor: pointer;
  transition: border-color 0.16s ease, background 0.16s ease;
}
.dp-drop:hover,
.dp-drop.is-drag {
  border-color: rgba(85, 223, 196, 0.55);
  background: #101918;
  color: var(--ink2);
}
.dp-drop b {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}
.dp-drop span {
  font-size: 12px;
  color: var(--ink3);
}
.dp-drop em {
  margin-top: 8px;
  font-style: normal;
}
.dp-preview {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dp-canvas {
  position: relative;
  flex: 1;
  min-height: 0;
  max-height: 410px;
  margin: 0 auto;
  width: 100%;
  background: #0A0D0F;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.dp-canvas img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.dp-box {
  position: absolute;
  border: 1.5px solid #55DFC4;
  background: rgba(85, 223, 196, 0.08);
  border-radius: 2px;
  pointer-events: none;
}
.dp-box i {
  position: absolute;
  left: -1.5px;
  top: -20px;
  height: 18px;
  padding: 0 5px;
  line-height: 18px;
  font-style: normal;
  font-size: 10.5px;
  white-space: nowrap;
  background: #55DFC4;
  color: #07110F;
  border-radius: 2px 2px 0 0;
  font-family: Consolas, monospace;
}
.dp-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
  color: var(--ink3);
}
.dp-actions {
  display: flex;
  gap: 10px;
  padding: 14px 16px 16px;
  border-top: 1px solid var(--line);
  margin-top: 12px;
}
.dp-actions .btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  cursor: pointer;
}
.dp-actions .btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.dp-main {
  flex: 1;
  background: var(--green);
  color: #07110F;
  font-weight: 600;
}
.dp-body {
  flex: 1;
  min-height: 0;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dp-warn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 7px;
  border: 1px solid rgba(226, 174, 88, 0.35);
  background: rgba(226, 174, 88, 0.08);
  color: #E9C47A;
  font-size: 12.5px;
}
.dp-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: #0F1214;
}
.dp-summary > div {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-left: 1px solid var(--line);
}
.dp-summary > div:first-child {
  border-left: 0;
}
.dp-summary span {
  font-size: 11.5px;
  color: var(--ink3);
}
.dp-summary b {
  font-size: 20px;
  line-height: 1.1;
  font-weight: 600;
  color: var(--ink);
}
.dp-summary .dp-model {
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dp-empty {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 14px;
  border: 1px dashed var(--line2);
  border-radius: 8px;
  color: var(--ink2);
}
.dp-empty svg {
  color: var(--green2);
  flex: none;
  margin-top: 1px;
}
.dp-empty div {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dp-empty b {
  font-size: 13px;
}
.dp-empty span {
  font-size: 12px;
  color: var(--ink3);
  line-height: 1.65;
}
.dp-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dp-item {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #101315;
}
.dp-mark {
  width: 26px;
  height: 26px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 6px;
  font-family: Consolas, monospace;
  font-size: 12px;
  background: #17201E;
  color: var(--green2);
}
.dp-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dp-item-main b {
  font-size: 13px;
}
.dp-item-main span {
  font-size: 11px;
  color: var(--ink3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dp-conf {
  width: 88px;
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}
.dp-conf b {
  font-size: 13px;
  color: var(--green2);
}
.dp-bar {
  width: 100%;
  height: 4px;
  border-radius: 2px;
  background: #1E2326;
  overflow: hidden;
}
.dp-bar i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--green);
}
.dp-note {
  margin-top: auto;
  padding-top: 4px;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--ink3);
}
@media (max-width: 1080px) {
  .dp-grid {
    grid-template-columns: 1fr;
  }
}
</style>