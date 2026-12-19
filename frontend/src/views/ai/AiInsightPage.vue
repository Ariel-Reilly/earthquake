<template>
  <!-- 11 AI 研判（v7 设计稿 + 真实综合研判 / 因子维度 / 设备健康 / 模型） -->
  <div class="v7page">
    <div class="stage">
      <div class="ph">
        <div>
          <h1>AI 研判</h1>
          <p>模型 {{ modelLabel }}　·　已研判 {{ items.length }} 处隐患点　·　今日完成 {{ doneToday }} 次　·　平均置信度 {{ avgConfidence }}</p>
        </div>
        <div class="sp"></div>
        <span class="bd i">AI 研判运行中</span>
        <span class="bd k">队列 {{ queueCount }}</span>
        <span class="bd g">平均置信度 {{ avgConfidence }}</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <div style="flex:1;min-height:0;display:grid;grid-template-columns:248px 1fr 292px;gap:16px">
        <!-- 任务列表 -->
        <div class="panel">
          <div class="ph2"><b>研判任务</b><s>{{ items.length }} 个 · 按风险分</s></div>
          <div class="scrolly" style="flex:1;min-height:0;padding:12px;display:flex;flex-direction:column;gap:8px">
            <div v-if="loading && !items.length" class="v7load" style="height:120px">正在加载研判结果…</div>
            <div v-else-if="!items.length" class="v7empty" style="height:140px"><b>暂无研判结果</b><span>可点击右侧「重新研判」触发</span></div>
            <div
              v-for="it in items"
              :key="it.hazardCode"
              style="padding:11px 13px;border-radius:8px;cursor:pointer"
              :style="sel?.hazardCode === it.hazardCode
                ? { background: it.tone === 'r' ? '#1A1513' : '#15201D', border: '1px solid ' + (it.tone === 'r' ? 'rgba(242,114,93,.4)' : 'rgba(85,223,196,.42)'), borderLeft: '3px solid ' + (it.tone === 'r' ? 'var(--red)' : 'var(--green2)') }
                : { background: '#131619', border: '1px solid var(--line)' }"
              @click="select(it.hazardCode)"
            >
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <b style="font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" :style="{ fontWeight: it.tone === 'r' ? 600 : 500 }">{{ it.name }}</b>
                <span class="mono" style="font-size:13px;flex:none" :class="'c-' + it.tone">{{ fmtConf(it.confidence) }}</span>
              </div>
              <div style="font-size:11.5px;color:var(--ink3);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ it.typeName }} · {{ it.modelShort }} · {{ fmtMd(it.analyzedAt) }}</div>
              <div style="margin-top:7px"><span class="bd" :class="it.tone">{{ it.riskLabel }} · 评分 {{ Math.round(it.riskScore) }}</span></div>
            </div>
          </div>
        </div>

        <!-- 结论主卡 -->
        <div class="panel" style="position:relative;overflow:hidden">
          <div style="position:absolute;inset:0;background:radial-gradient(420px 280px at 82% 18%,rgba(132,160,238,.12),transparent 70%),radial-gradient(360px 260px at 8% 92%,rgba(46,196,166,.09),transparent 70%);pointer-events:none"></div>
          <div class="ph2" style="position:relative">
            <b>研判结论</b><s>{{ sel ? sel.hazardCode + ' · ' + sel.name : '—' }}</s>
            <div class="r"><a class="lnk" style="cursor:pointer" @click="rawOpen = true">查看原始研判 →</a></div>
          </div>

          <div v-if="!sel" class="v7empty" style="position:relative;height:320px"><b>请选择左侧研判任务</b><span>或点击「重新研判」生成最新结论</span></div>
          <template v-else>
            <div style="position:relative;padding:18px 22px 0;display:flex;gap:18px;align-items:flex-start">
              <div style="flex:1;min-width:0">
                <div class="mono" style="font-size:11.5px;color:var(--ink3);letter-spacing:.1em">风险评分</div>
                <div style="display:flex;align-items:baseline;gap:10px;margin-top:4px">
                  <span class="mono" style="font-size:52px;font-weight:600;line-height:1;letter-spacing:-.02em" :class="'c-' + sel.tone">{{ Math.round(sel.riskScore ?? 0) }}</span>
                  <span class="bd" :class="sel.tone" style="height:24px">{{ sel.riskLabel }}</span>
                </div>
                <div style="font-size:20px;font-weight:600;margin-top:12px">{{ sel.typeName }} · {{ sel.aiLevelLabel || sel.riskLabel }}</div>
                <div style="font-size:12.5px;color:var(--ink2);margin-top:8px;line-height:1.75">
                  对象：{{ sel.regionName }} {{ sel.name }}<br>
                  {{ sel.reasoning[0] || '暂无研判说明' }}<br>
                  <span class="mono" style="color:var(--ink3)">{{ sel.model }} · 置信度 {{ fmtConf(sel.confidence) }} · 研判于 {{ fmtMd(sel.analyzedAt) }}</span>
                </div>
              </div>
              <!-- 因子关系图谱 -->
              <svg viewBox="0 0 280 196" style="width:280px;height:196px;flex:none;margin-top:-6px">
                <defs>
                  <radialGradient :id="'ng-' + sel.hazardCode" cx="50%" cy="50%"><stop offset="0" :stop-color="sel.color" stop-opacity=".42"/><stop offset="1" :stop-color="sel.color" stop-opacity="0"/></radialGradient>
                </defs>
                <circle cx="140" cy="98" r="46" :fill="`url(#ng-${sel.hazardCode})`" />
                <g stroke-width="1.2">
                  <template v-for="(f, i) in graphNodes" :key="i">
                    <line x1="140" y1="98" :x2="f.x" :y2="f.y" :stroke="f.color" :stroke-opacity="0.78" :stroke-dasharray="i === 3 ? '4 4' : undefined" />
                  </template>
                </g>
                <circle cx="140" cy="98" r="38" :fill="sel.tone === 'r' ? '#1A1112' : '#0F1A17'" :stroke="sel.color" stroke-width="1.5" />
                <text x="140" y="92" text-anchor="middle" font-size="11" fill="#F2F4F5" font-weight="600">{{ clip(sel.name, 6) }}</text>
                <text x="140" y="108" text-anchor="middle" font-size="10.5" :fill="sel.color" font-family="Consolas,monospace">risk {{ Math.round(sel.riskScore ?? 0) }}</text>
                <template v-for="(f, i) in graphNodes" :key="'n' + i">
                  <circle :cx="f.x" :cy="f.y" :r="f.r" :fill="f.bg" :stroke="f.color" stroke-opacity=".75" />
                  <text :x="f.x" :y="f.y - 3" text-anchor="middle" font-size="9.5" fill="#BAC3C9">{{ f.label }}</text>
                  <text :x="f.x" :y="f.y + 10" text-anchor="middle" font-size="10.5" :fill="f.color" font-family="Consolas,monospace" font-weight="600">{{ Math.round(f.score) }}</text>
                </template>
              </svg>
            </div>

            <!-- 风险因子 -->
            <div style="position:relative;padding:16px 22px 0">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
                <b style="font-size:13.5px;font-weight:600">风险因子</b>
                <span class="mono" style="font-size:11.5px;color:var(--ink3)">七维评分贡献 · 按得分排序</span>
                <span class="mono" style="font-size:11.5px;color:var(--ink3);margin-left:auto">合计权重 {{ weightSum }}</span>
              </div>
              <div style="display:flex;flex-direction:column;gap:13px">
                <div v-for="f in factors" :key="f.key" style="display:flex;align-items:center;gap:12px;font-size:13px">
                  <span style="width:68px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" :title="f.key">{{ f.label }}</span>
                  <div style="flex:1;height:7px;border-radius:4px;background:#1E2326;overflow:hidden"><u :style="{ display: 'block', height: '100%', width: f.barW + '%', borderRadius: '4px', background: f.barBg }"></u></div>
                  <span class="mono" style="width:36px;text-align:right">{{ f.weightText }}</span>
                  <span class="bd" :class="f.tone" style="width:84px;text-align:center">{{ f.word }}</span>
                </div>
              </div>
            </div>

            <!-- 同类型隐患点 -->
            <div style="position:relative;padding:18px 22px 0">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
                <b style="font-size:13.5px;font-weight:600">同类型隐患点</b>
                <span class="mono" style="font-size:11.5px;color:var(--ink3)">共 {{ sameType.length }} 处 {{ sel.typeName }} · 按风险评分</span>
                <a class="lnk" style="margin-left:auto;cursor:pointer" @click="go('/dashboard/hazards')">全部 →</a>
              </div>
              <div v-if="!sameType.length" style="font-size:12.5px;color:var(--ink3)">暂无同类型隐患点记录</div>
              <div v-else style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
                <div v-for="h in sameType.slice(0, 3)" :key="h.hazardCode" style="padding:11px 13px;border-radius:8px;border:1px solid var(--line);background:#0F1315;cursor:pointer" @click="go('/dashboard/hazards/' + h.id)">
                  <div style="font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ h.name }}</div>
                  <div class="mono" style="font-size:11.5px;color:var(--ink3);margin-top:4px">{{ fmtDate(h.discoveredAt) }} · {{ sel.typeName }} · {{ regionName(h.regionCode) }}</div>
                  <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:12px">
                    <span :class="'c-' + h.tone">{{ h.aiLevelLabel || h.level || '—' }}</span>
                    <span class="mono c-g">评分 {{ Math.round(h.aiScore ?? 0) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </template>

          <div style="margin-top:auto;position:relative;display:flex;align-items:center;gap:10px;padding:13px 22px;border-top:1px solid var(--line);font-size:12px;color:var(--ink3)">
            <span class="bd k">七维融合评分 · 气象 / 地形 / 传感 / 历史 / 支撑 / 舆情 / 遥感</span>
            <span class="mono" style="margin-left:auto">{{ sel ? 'ANALYZED ' + fmtMdHms(sel.analyzedAt) + ' · ' + sel.model : '—' }}</span>
          </div>
        </div>

        <!-- 右：建议动作 -->
        <div class="panel">
          <div class="ph2"><b>建议动作</b><s>按优先级</s></div>
          <div class="scrolly" style="flex:1;min-height:0;padding:14px 16px;display:flex;flex-direction:column;gap:10px">
            <div v-if="sel && !sel.suggestedActions.length" class="v7empty" style="min-height:100px"><b>暂无建议动作</b></div>
            <div
              v-for="(a, i) in (sel?.suggestedActions || [])"
              :key="i"
              style="display:flex;gap:12px;padding:13px 14px;border-radius:8px"
              :style="i === 0 ? 'background:#1A1513;border:1px solid rgba(242,114,93,.35)' : 'background:#131619;border:1px solid var(--line)'"
            >
              <span class="mono" style="font-size:18px;font-weight:600;line-height:1.1;flex:none" :class="i === 0 ? 'c-r' : i === 1 ? 'c-y' : ''" :style="i >= 2 ? 'color:#7FD4EC' : ''">{{ String(i + 1).padStart(2, '0') }}</span>
              <div>
                <b style="font-size:13.5px;font-weight:600;line-height:1.55">{{ a }}</b>
                <div v-if="i === 0 && sel" style="font-size:12px;color:var(--ink3);margin-top:4px">{{ sel.name }} · 评分 {{ Math.round(sel.riskScore ?? 0) }} / 100</div>
              </div>
            </div>
            <div v-if="sel && sel.reasoning.length" style="margin-top:6px;padding:12px 14px;border-radius:8px;border:1px dashed var(--line2);font-size:12px;color:var(--ink2);line-height:1.7">
              <div v-for="(r, i) in sel.reasoning.slice(0, 4)" :key="i">· {{ r }}</div>
            </div>
            <div style="padding:12px 14px;border-radius:8px;border:1px dashed var(--line2);font-size:12px;color:var(--ink3);line-height:1.7">AI 建议仅供参考，高等级结论需人工核验后写入事件处置流程。</div>
          </div>
          <div style="flex:none;padding:14px 16px 16px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:10px">
            <span class="btn" style="width:100%" :class="{ disabled: !sel }" @click="goHazard">{{ sel && sel.hazardId ? '查看隐患点详情' : '前往隐患点列表' }}</span>
            <div style="display:flex;gap:10px">
              <span class="btn gh" style="flex:1" @click="rerun">{{ refreshing ? '研判中…' : '重新研判' }}</span>
              <span class="btn gh" style="flex:1" @click="openModels">查看模型</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 原始研判 -->
    <V7Modal :open="rawOpen" :title="'原始研判 · ' + (sel?.hazardCode || '')" :width="620" @close="rawOpen = false">
      <template v-if="sel">
        <div class="v7ov-grid">
          <div><div class="v7ov-note">模型</div><div class="mono">{{ sel.model }}</div></div>
          <div><div class="v7ov-note">置信度</div><div class="mono">{{ fmtConf(sel.confidence) }}</div></div>
          <div><div class="v7ov-note">风险分 / 等级</div><div class="mono">{{ sel.riskScore }} / {{ sel.riskLevel }}</div></div>
          <div><div class="v7ov-note">研判时间</div><div class="mono">{{ fmtFull(sel.analyzedAt) }}</div></div>
        </div>
        <div class="v7ov-note" style="margin:10px 0 4px">研判依据</div>
        <ul style="margin:0 0 10px;padding-left:18px;font-size:12.5px;line-height:1.8;color:#D6DCE0">
          <li v-for="(r, i) in sel.reasoning" :key="i">{{ r }}</li>
        </ul>
        <div class="v7ov-note" style="margin:10px 0 4px">七维评分明细</div>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead><tr style="color:#7F8990;text-align:left"><th style="padding:5px 4px">维度</th><th style="padding:5px 4px">得分</th><th style="padding:5px 4px">等级</th><th style="padding:5px 4px">说明</th></tr></thead>
          <tbody>
            <tr v-for="d in sel.dimRows" :key="d.key" style="border-top:1px solid #222A2E">
              <td style="padding:6px 4px;white-space:nowrap">{{ d.label }}</td>
              <td style="padding:6px 4px" class="mono">{{ d.score == null ? '—' : Number(d.score).toFixed(1) }}</td>
              <td style="padding:6px 4px">{{ d.level || '—' }}</td>
              <td style="padding:6px 4px;color:#9AA4AA">{{ d.details || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </template>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="rawOpen = false">关闭</button>
      </template>
    </V7Modal>

    <!-- 模型列表 -->
    <V7Modal :open="modelsOpen" title="AI 模型（真实库）" :width="600" @close="modelsOpen = false">
      <div v-if="!models.length" class="v7ov-note">暂无模型记录</div>
      <div v-for="m in models" :key="m.versionId" style="padding:10px 0;border-bottom:1px solid #222A2E">
        <div style="display:flex;align-items:center;gap:8px">
          <b style="font-size:13.5px;font-weight:600">{{ m.name }}</b>
          <span class="mono" style="font-size:11.5px;color:#7F8990">{{ m.version }}</span>
          <span class="bd" :class="m.status === 'ONLINE' ? 'g' : 'k'" style="margin-left:auto">{{ m.status === 'ONLINE' ? '在线' : m.status }}</span>
        </div>
        <div style="font-size:12px;color:#7F8990;margin-top:4px">{{ m.description }}</div>
        <div v-if="m.metrics" class="mono" style="font-size:11.5px;color:#5ED9C0;margin-top:4px">
          <span v-for="(v, k) in m.metrics" :key="k" style="margin-right:12px">{{ k }} {{ v }}</span>
        </div>
      </div>
      <template #footer>
        <button class="v7ov-btn gh" type="button" @click="modelsOpen = false">关闭</button>
      </template>
    </V7Modal>
  </div>
</template>

<script setup>
import { computed, ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { dashboardApi } from '../../services/dashboardApi'
import V7Modal from '../../components/v7/V7Modal.vue'
import { fmtMd, fmtMdHms, fmtFull, regionName, hazardTypeName, riskTone } from '../../utils/v7Format'

const emit = defineEmits(['notify'])
const router = useRouter()

const loading = ref(false)
const refreshing = ref(false)
const error = ref('')
const comps = ref([])
const hazards = ref([])
const models = ref([])
const selCode = ref('')
const rawOpen = ref(false)
const modelsOpen = ref(false)

const DIM_KEYS = ['meteorology', 'device', 'terrain', 'geographic', 'historical', 'supporting', 'precipitation', 'sensor', 'remote_sensing', 'social_media']
const DIM_LABEL = {
  meteorology: '气象水文', device: '地面传感', terrain: '地形地貌', geographic: '地理环境', historical: '历史灾害',
  supporting: '基础支撑', precipitation: '降水条件', sensor: '传感监测', remote_sensing: '遥感影像', social_media: '社情舆情',
}
const COLORS = { r: '#F2725D', y: '#E2AE58', i: '#5CC0DF', g: '#55DFC4' }
const BGS = { r: '#151012', y: '#16140F', i: '#0F1517', g: '#0E1614' }
const GRAD = {
  r: 'linear-gradient(90deg,rgba(242,114,93,.45),#F2725D)',
  y: 'linear-gradient(90deg,rgba(226,174,88,.4),#E2AE58)',
  i: 'linear-gradient(90deg,rgba(92,192,223,.4),#5CC0DF)',
  g: 'linear-gradient(90deg,rgba(85,223,196,.4),#55DFC4)',
}
const RISK_LABEL = { HIGH: '高风险', MEDIUM: '中风险', LOW: '低风险', CRITICAL: '极高风险' }
const RISK_WORD = { HIGH: '高贡献', MEDIUM: '中等贡献', LOW: '低贡献' }

function go(p) {
  router.push(p)
}
function clip(s, n) {
  s = String(s || '')
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
function fmtConf(c) {
  return c == null ? '—' : Number(c).toFixed(2)
}
function fmtDate(v) {
  if (!v) return '—'
  const d = new Date(v)
  if (isNaN(d)) return '—'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function toneByScore(s, level) {
  if (s == null) return riskTone(level).replace('k', 'g')
  if (s >= 70) return 'r'
  if (s >= 50) return 'y'
  if (s >= 30) return 'i'
  return 'g'
}
function shortModel(m) {
  const s = String(m || '')
  if (s.includes('heuristic')) return 'heuristic'
  if (s.includes('xgboost')) return 'xgboost'
  if (s.includes('lstm')) return 'lstm'
  return clip(s, 12)
}
function modelLabelOf(m) {
  return String(m || '—')
}

const hazardMap = computed(() => {
  const m = {}
  for (const h of hazards.value) m[h.hazardCode] = h
  return m
})

const items = computed(() => {
  return comps.value
    .map((c) => {
      const h = hazardMap.value[c.hazardCode]
      const score = Number(c.riskScore ?? h?.aiScore ?? 0)
      const tone = toneByScore(score, c.riskLevel)
      const dims = c.dimensions || {}
      const dimRows = Object.keys(dims).filter((k) => dims[k] && typeof dims[k] === 'object').map((k) => ({
        key: k, label: DIM_LABEL[k] || k, score: dims[k].score == null ? null : Number(dims[k].score), level: dims[k].level || '', details: dims[k].details || '',
      }))
      return {
        hazardCode: c.hazardCode,
        hazardId: h?.id ?? null,
        name: h?.name || c.hazardCode,
        type: h?.type || '',
        typeName: hazardTypeName(h?.type, '未分类'),
        regionCode: h?.regionCode || '',
        regionName: regionName(h?.regionCode, '—'),
        riskScore: score,
        riskLevel: c.riskLevel || '',
        riskLabel: RISK_LABEL[c.riskLevel] || c.riskLevel || '待评估',
        tone,
        color: COLORS[tone],
        confidence: c.confidence,
        model: c.model || '—',
        modelShort: shortModel(c.model),
        analyzedAt: c.analyzedAt || c.updatedAt,
        reasoning: Array.isArray(c.reasoning) ? c.reasoning : [],
        suggestedActions: Array.isArray(c.suggestedActions) ? c.suggestedActions : [],
        dimensions: dims,
        dimRows,
        aiLevelLabel: h?.aiLevelLabel || '',
      }
    })
    .sort((a, b) => b.riskScore - a.riskScore)
})

const sel = computed(() => items.value.find((i) => i.hazardCode === selCode.value) || items.value[0] || null)

const primaryModel = computed(() => models.value.find((m) => m.family === 'comprehensive') || models.value[0] || null)
const modelLabel = computed(() => (primaryModel.value ? `${primaryModel.value.name} ${primaryModel.value.version}` : '—'))

const doneToday = computed(() => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return items.value.filter((it) => {
    const t = new Date(it.analyzedAt)
    return !isNaN(t) && `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}` === today
  }).length
})
const avgConfidence = computed(() => {
  const arr = items.value.map((i) => Number(i.confidence)).filter((x) => isFinite(x))
  if (!arr.length) return '—'
  return (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)
})
const queueCount = computed(() => {
  const have = new Set(items.value.map((i) => i.hazardCode))
  return hazards.value.filter((h) => h.status !== '已消除' && !have.has(h.hazardCode)).length
})

// 七维因子：按得分取前 4 个可用维度，权重 = 得分 / 前四维之和
const factors = computed(() => {
  if (!sel.value) return []
  const rows = sel.value.dimRows.filter((d) => d.score != null && d.score > 0).sort((a, b) => b.score - a.score).slice(0, 4)
  const sum = rows.reduce((a, d) => a + d.score, 0) || 1
  const max = rows[0]?.score || 1
  return rows.map((d, i) => {
    const score = Math.min(100, Math.max(0, d.score))
    const weight = score / sum
    const tone = i === 0 && score >= 45 ? 'r' : i <= 1 && score >= 30 ? 'y' : i <= 2 ? 'i' : 'g'
    const word = score >= 55 ? '强贡献' : score >= 40 ? '主要贡献' : score >= 25 ? '中等贡献' : '弱贡献'
    return { ...d, weight, weightText: weight.toFixed(2), barW: Math.max(6, Math.round((score / max) * 100)), barBg: GRAD[tone], tone, word }
  })
})
const weightSum = computed(() => factors.value.reduce((a, f) => a + f.weight, 0).toFixed(2))
const graphNodes = computed(() => {
  const pos = [{ x: 58, y: 44, r: 25 }, { x: 226, y: 50, r: 25 }, { x: 52, y: 152, r: 23 }, { x: 224, y: 154, r: 23 }]
  return factors.value.map((f, i) => ({
    label: clip(f.label, 4), score: f.score, x: pos[i].x, y: pos[i].y, r: pos[i].r, color: COLORS[f.tone], bg: BGS[f.tone],
  }))
})

const sameType = computed(() => {
  if (!sel.value) return []
  return hazards.value
    .filter((h) => h.type === sel.value.type && h.hazardCode !== sel.value.hazardCode)
    .map((h) => {
      const s = Number(h.aiScore ?? 0)
      return { ...h, aiScore: s, tone: toneByScore(h.aiScore, h.aiLevelLabel) }
    })
    .sort((a, b) => b.aiScore - a.aiScore)
})

function select(code) {
  selCode.value = code
}

function goHazard() {
  if (sel.value?.hazardId) router.push('/dashboard/hazards/' + sel.value.hazardId)
  else router.push('/dashboard/hazards')
}
function openModels() {
  modelsOpen.value = true
}

async function rerun() {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await dashboardApi.refreshAiComprehensive()
    emit('notify', '已触发综合研判刷新')
    await reload(true)
  } catch (e) {
    emit('notify', `重新研判失败：${e?.message || e}`)
  } finally {
    refreshing.value = false
  }
}

async function reload(keepSel = false) {
  loading.value = true
  error.value = ''
  const prev = selCode.value
  try {
    const [comp, hz, dv, ml] = await Promise.all([
      dashboardApi.getAiComprehensiveAll(),
      dashboardApi.getHazards(),
      dashboardApi.getDevices(200).catch(() => []),
      dashboardApi.listModels().catch(() => ({ items: [] })),
    ])
    comps.value = Array.isArray(comp) ? comp : comp?.items ?? []
    hazards.value = hz?.list ?? hz?.items ?? hz?.records ?? (Array.isArray(hz) ? hz : [])
    models.value = ml?.records ?? ml?.items ?? ml?.list ?? []
    const codes = comps.value.map((c) => c.hazardCode)
    if (keepSel && prev && codes.includes(prev)) selCode.value = prev
    else if (!codes.includes(selCode.value)) selCode.value = ''
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

onMounted(() => reload())
</script>