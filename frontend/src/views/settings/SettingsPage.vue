<template>
  <!-- 12 系统设置（v7 设计稿 + 真实 /settings 读写 / 服务监控） -->
  <div class="v7page">
    <div class="stage" style="gap:12px">
      <div class="ph">
        <div>
          <h1>系统设置</h1>
          <p>配置项 {{ itemCount }} 项　·　配置指纹 {{ fingerprint }}　·　待保存 {{ dirtyCount }} 项　·　服务在线 {{ upCount }}/{{ services.length }}</p>
        </div>
        <div class="sp"></div>
        <span class="bd" :class="draft.mfaEnabled ? 'g' : 'k'">{{ draft.mfaEnabled ? '已开启 MFA 保护' : 'MFA 未开启' }}</span>
        <span class="btn gh" :class="{ disabled: !dirtyCount || saving }" @click="discard">撤销修改</span>
        <span class="btn" :class="{ disabled: !dirtyCount || saving }" @click="save">{{ saving ? '保存中…' : '保存更改' }}</span>
      </div>

      <div class="v7err" v-if="error"><span>数据加载失败：{{ error }}</span><a class="lnk" @click="reload">重试</a></div>

      <!-- 单一工作面：自上而下一条线 —— 系统概览 → 配置分组 → 配置下发 → 服务状态 -->
      <div class="panel" style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden">
        <!-- ① 系统概览 -->
        <div style="flex:none;border-bottom:1px solid var(--line)">
          <div style="display:flex;align-items:center;gap:9px;height:40px;padding:0 26px">
            <i style="width:3px;height:13px;border-radius:2px;background:linear-gradient(180deg,var(--green2),var(--green));display:block"></i>
            <b style="font-size:13.5px;font-weight:600;letter-spacing:.02em">系统概览</b>
            <span style="font-size:12px;color:var(--ink3);margin-left:4px">配置指纹、待保存变更与备份状态</span>
            <span class="mono" style="margin-left:auto;font-size:11.5px;color:var(--ink4)">{{ lastSavedText }}</span>
          </div>
          <div style="display:grid;grid-template-columns:1.25fr .8fr .8fr 1fr 1.1fr;height:78px">
            <div style="display:flex;flex-direction:column;justify-content:center;gap:6px;padding:0 26px">
              <span style="font-size:12px;color:var(--ink3);letter-spacing:.04em">配置指纹</span>
              <span style="display:inline-flex;align-items:center;gap:10px"><b class="mono" style="font-size:18px;font-weight:600;letter-spacing:.02em">{{ fingerprint }}</b><span class="bd i" style="height:19px;font-size:11px">当前生效</span></span>
            </div>
            <div style="display:flex;flex-direction:column;justify-content:center;gap:4px;padding:0 24px;border-left:1px solid var(--line)">
              <span style="font-size:12px;color:var(--ink3);letter-spacing:.04em">配置项</span>
              <span style="display:inline-flex;align-items:baseline;gap:6px"><b class="mono" style="font-size:24px;font-weight:600;line-height:1">{{ itemCount }}</b><span style="font-size:12.5px;color:var(--ink2)">项</span></span>
            </div>
            <div style="display:flex;flex-direction:column;justify-content:center;gap:4px;padding:0 24px;border-left:1px solid var(--line)">
              <span style="font-size:12px;color:var(--ink3);letter-spacing:.04em">待保存修改</span>
              <span style="display:inline-flex;align-items:baseline;gap:6px"><b class="mono" :class="dirtyCount ? 'c-y' : ''" style="font-size:24px;font-weight:600;line-height:1">{{ dirtyCount }}</b><span style="font-size:12.5px;color:var(--ink2)">项</span></span>
            </div>
            <div style="display:flex;flex-direction:column;justify-content:center;gap:6px;padding:0 24px;border-left:1px solid var(--line)">
              <span style="font-size:12px;color:var(--ink3);letter-spacing:.04em">管理员 MFA</span>
              <span style="display:inline-flex;align-items:center;gap:8px"><span class="st" :class="draft.mfaEnabled ? 'g' : 'y'"><i></i></span><b style="font-size:14.5px;font-weight:600">{{ draft.mfaEnabled ? '已开启' : '未开启' }}</b></span>
            </div>
            <div style="display:flex;flex-direction:column;justify-content:center;gap:4px;padding:0 24px;border-left:1px solid var(--line)">
              <span style="font-size:12px;color:var(--ink3);letter-spacing:.04em">自动备份</span>
              <b style="font-size:15px;font-weight:600;line-height:1.35;white-space:nowrap">{{ draft.backupEnabled ? '每日 02:00' : '未启用' }}</b>
              <span style="font-size:11.5px;color:var(--ink3);white-space:nowrap">{{ backupSubText }}</span>
            </div>
          </div>
        </div>

        <!-- ② 配置分组（两列四组） -->
        <div style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid var(--line)">
          <!-- 左 -->
          <div style="display:flex;flex-direction:column;min-width:0;border-right:1px solid var(--line)">
            <div style="flex:none;display:flex;align-items:center;gap:9px;height:40px;padding:0 26px;border-bottom:1px solid #1B2023;background:#0F1315">
              <b style="font-size:13px;font-weight:600;color:var(--ink)">基础信息</b>
              <span style="font-size:12px;color:var(--ink3)">平台标识、时间基准、刷新与底图</span>
              <span class="mono" style="margin-left:auto;font-size:11px;color:var(--ink4)">4 项</span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('platformName')"></i>平台名称</span>
              <input v-model.trim="draft.platformName" class="setin" style="width:190px;text-align:right" placeholder="平台显示名称" />
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('timezone')"></i>默认时区</span>
              <select v-model="draft.timezone" class="setin" style="width:190px">
                <option value="Asia/Shanghai">Asia/Shanghai (UTC+8)</option>
                <option value="Asia/Hong_Kong">Asia/Hong_Kong (UTC+8)</option>
                <option value="UTC">UTC (UTC+0)</option>
                <option value="Asia/Tokyo">Asia/Tokyo (UTC+9)</option>
              </select>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('refreshInterval')"></i>数据刷新间隔</span>
              <span style="display:inline-flex;align-items:center;gap:16px;font-size:13px">
                <b :class="draft.refreshInterval === 10 ? 'c-g' : 'c-k'" style="font-weight:600;cursor:pointer" @click="draft.refreshInterval = 10">10 秒</b>
                <b :class="draft.refreshInterval === 30 ? 'c-g' : 'c-k'" style="font-weight:600;cursor:pointer" @click="draft.refreshInterval = 30">30 秒</b>
                <b :class="draft.refreshInterval === 60 ? 'c-g' : 'c-k'" style="font-weight:600;cursor:pointer" @click="draft.refreshInterval = 60">1 分钟</b>
              </span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1B2023">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('mapProvider')"></i>默认地图底图</span>
              <select v-model="draft.mapProvider" class="setin" style="width:190px">
                <option value="auto">自动（跟随系统）</option>
                <option value="satellite">卫星影像 · 原图</option>
                <option value="terrain">地形晕渲</option>
                <option value="standard">标准矢量底图</option>
              </select>
            </div>
            <div style="flex:none;display:flex;align-items:center;gap:9px;height:40px;padding:0 26px;border-bottom:1px solid #1B2023;background:#0F1315">
              <b style="font-size:13px;font-weight:600;color:var(--ink)">通知与阈值</b>
              <span style="font-size:12px;color:var(--ink3)">预警阈值、短信通知与免打扰</span>
              <span class="mono" style="margin-left:auto;font-size:11px;color:var(--ink4)">3 项</span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('displacementThreshold') || isDirty('rainfallThreshold')"></i>预警阈值（位移 / 降雨）</span>
              <span style="display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink3)">
                位移 <input v-model.number="draft.displacementThreshold" class="setin" type="number" min="0.1" step="0.5" style="width:62px;text-align:right" /> mm/d
                降雨 <input v-model.number="draft.rainfallThreshold" class="setin" type="number" min="1" step="1" style="width:62px;text-align:right" /> mm
              </span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('warningChannels.sms')"></i>短信通知</span>
              <span style="display:inline-flex;align-items:center;gap:10px">
                <span style="font-size:12.5px;color:var(--ink2)">{{ draft.warningChannels.sms ? '已开启' : '已关闭' }}</span>
                <span class="sw" :class="{ on: draft.warningChannels.sms }" @click="draft.warningChannels.sms = !draft.warningChannels.sms"></span>
              </span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('quietHoursEnabled') || isDirty('quietStart') || isDirty('quietEnd')"></i>免打扰时段</span>
              <span style="display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--ink)">
                <input v-model="draft.quietStart" class="setin mono" type="time" :disabled="!draft.quietHoursEnabled" style="width:86px" />
                <span style="color:var(--ink3)">–</span>
                <input v-model="draft.quietEnd" class="setin mono" type="time" :disabled="!draft.quietHoursEnabled" style="width:86px" />
                <span class="sw" :class="{ on: draft.quietHoursEnabled }" @click="draft.quietHoursEnabled = !draft.quietHoursEnabled"></span>
              </span>
            </div>
          </div>

          <!-- 右 -->
          <div style="display:flex;flex-direction:column;min-width:0">
            <div style="flex:none;display:flex;align-items:center;gap:9px;height:40px;padding:0 26px;border-bottom:1px solid #1B2023;background:#0F1315">
              <b style="font-size:13px;font-weight:600;color:var(--ink)">数据与备份</b>
              <span style="font-size:12px;color:var(--ink3)">备份开关、保留周期与自动退出</span>
              <span class="mono" style="margin-left:auto;font-size:11px;color:var(--ink4)">3 项</span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2)">自动备份</span>
              <span style="display:inline-flex;align-items:center;gap:10px">
                <span style="font-size:12.5px;color:var(--ink2)">{{ draft.backupEnabled ? '已开启' : '已关闭' }}</span>
                <span class="sw" :class="{ on: draft.backupEnabled }" @click="draft.backupEnabled = !draft.backupEnabled"></span>
              </span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('dataRetention')"></i>日志与数据保留</span>
              <select v-model.number="draft.dataRetention" class="setin" style="width:150px">
                <option :value="90">90 天</option><option :value="180">180 天</option><option :value="365">365 天</option>
              </select>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1B2023">
              <span style="font-size:13.5px;color:var(--ink2)">空闲自动退出</span>
              <span style="display:inline-flex;align-items:center;gap:10px">
                <span style="font-size:12.5px;color:var(--ink2)">{{ draft.autoSignOut ? '已开启' : '已关闭' }}</span>
                <span class="sw" :class="{ on: draft.autoSignOut }" @click="draft.autoSignOut = !draft.autoSignOut"></span>
              </span>
            </div>
            <div style="flex:none;display:flex;align-items:center;gap:9px;height:40px;padding:0 26px;border-bottom:1px solid #1B2023;background:#0F1315">
              <b style="font-size:13px;font-weight:600;color:var(--ink)">接口与安全</b>
              <span style="font-size:12px;color:var(--ink3)">通知渠道、界面语言与登录保护</span>
              <span class="mono" style="margin-left:auto;font-size:11px;color:var(--ink4)">4 项</span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('warningChannels.email') || isDirty('warningChannels.station') || isDirty('warningChannels.phone')"></i>预警通知渠道</span>
              <span style="display:inline-flex;align-items:center;gap:6px">
                <span v-for="c in CHANNELS" :key="c.key" class="bd" :class="draft.warningChannels[c.key] ? 'g' : 'k'" style="cursor:pointer" @click="draft.warningChannels[c.key] = !draft.warningChannels[c.key]">{{ c.label }}</span>
              </span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('theme') || isDirty('language')"></i>主题与语言</span>
              <span style="display:inline-flex;align-items:center;gap:8px">
                <select v-model="draft.theme" class="setin" style="width:96px"><option value="auto">跟随系统</option><option value="dark">深色</option><option value="light">浅色</option></select>
                <select v-model="draft.language" class="setin" style="width:96px"><option value="zh-CN">简体中文</option><option value="en-US">English</option></select>
              </span>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px;border-bottom:1px solid #1A2024">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('landingPage')"></i>默认登录首页</span>
              <select v-model="draft.landingPage" class="setin" style="width:190px">
                <option value="/dashboard">综合概览</option>
                <option value="/dashboard/map">实时监测</option>
                <option value="/dashboard/warnings">预警处置</option>
                <option value="/dashboard/workbench">我的工作台</option>
              </select>
            </div>
            <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 26px">
              <span style="font-size:13.5px;color:var(--ink2);display:inline-flex;align-items:center"><i class="mk-y" v-if="isDirty('mfaEnabled')"></i>管理员 MFA</span>
              <span style="display:inline-flex;align-items:center;gap:10px">
                <span style="font-size:12.5px;color:var(--ink2)">{{ draft.mfaEnabled ? '已开启' : '未开启' }}</span>
                <span class="sw" :class="{ on: draft.mfaEnabled }" @click="draft.mfaEnabled = !draft.mfaEnabled"></span>
              </span>
            </div>
          </div>
        </div>

        <!-- ③ 配置下发（保存后生效的后端服务节点） -->
        <div style="flex:none;display:flex;align-items:center;gap:24px;height:74px;padding:0 26px;border-bottom:1px solid var(--line)">
          <div style="flex:none;width:150px">
            <div style="display:flex;align-items:center;gap:9px"><i style="width:3px;height:13px;border-radius:2px;background:linear-gradient(180deg,var(--green2),var(--green));display:block"></i><b style="font-size:13.5px;font-weight:600;letter-spacing:.02em">配置下发</b></div>
            <div style="font-size:12px;color:var(--ink3);margin-top:5px;padding-left:12px">{{ nodes.length }} 个节点 · 保存后即时生效</div>
          </div>
          <div style="flex:1;display:grid;grid-template-columns:1fr 1fr 1fr;align-items:center">
            <div v-for="n in nodes" :key="n.name" style="padding-left:24px;border-left:1px solid var(--line);display:flex;flex-direction:column;gap:6px">
              <span style="display:inline-flex;align-items:center;gap:8px">
                <span class="st" :class="nodeTone(n.state)"><i></i></span>
                <span style="font-size:13px;color:var(--ink)">{{ n.name }}</span>
                <span class="mono" style="font-size:11px;color:var(--ink3)">{{ n.code }}</span>
              </span>
              <span style="font-size:12px;padding-left:15px" :class="n.state === 'UP' ? 'c-k' : n.state === 'DOWN' ? 'c-r' : 'c-y'">{{ nodeStateText(n) }}</span>
            </div>
          </div>
          <span class="mono" style="flex:none;font-size:11.5px;color:var(--ink4)">哈希 {{ fingerprint }}</span>
        </div>

        <!-- ④ 服务状态 -->
        <div style="flex:none;display:flex;align-items:center;gap:20px;height:58px;padding:0 26px;background:#0E1214;font-size:12.5px">
          <div style="flex:none;width:150px;display:flex;align-items:center;gap:9px">
            <i style="width:3px;height:13px;border-radius:2px;background:linear-gradient(180deg,var(--green2),var(--green));display:block"></i>
            <b style="font-size:13.5px;font-weight:600;letter-spacing:.02em">服务状态</b>
            <span style="font-size:12px;color:var(--ink3)">{{ services.length }} 项</span>
          </div>
          <div style="flex:1;display:grid;grid-template-columns:repeat(3, 1fr);row-gap:6px;align-items:center">
            <span v-for="(s, i) in services" :key="s.name" style="padding-left:24px;display:inline-flex;align-items:center;gap:7px" :style="i >= 3 ? 'border-left:1px solid transparent' : 'border-left:1px solid var(--line)'">
              <span class="st" :class="s.state === 'UP' ? 'g' : s.state === 'DOWN' ? 'r' : 'y'"><i style="width:6px;height:6px"></i></span>
              <span :class="s.state === 'UP' ? '' : s.state === 'DOWN' ? 'c-r' : 'c-y'" :style="{ color: s.state === 'UP' ? 'var(--ink2)' : '' }">{{ s.name }}</span>
              <span class="mono" style="font-size:11.5px;color:var(--ink3)">{{ s.state === 'UP' ? (s.latency > 0 ? s.latency + 'ms' : 'UP') : (s.state === 'DISABLED' ? '未启用' : s.state) }}</span>
            </span>
          </div>
          <span class="mono" style="flex:none;font-size:11px;color:var(--ink4)">最近心跳 {{ monitorAt ? fmtHms(monitorAt) : '—' }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref, onMounted } from 'vue'
import { dashboardApi } from '../../services/dashboardApi'
import { v7Confirm } from '../../composables/useV7Ui'
import { fmtMd, fmtHms } from '../../utils/v7Format'

const emit = defineEmits(['notify'])

const CHANNELS = [
  { key: 'email', label: '邮件' },
  { key: 'station', label: '站内' },
  { key: 'phone', label: '电话' },
]
const CHANNEL_LABEL = { email: '邮件', sms: '短信', station: '站内', phone: '电话' }

const error = ref('')
const saving = ref(false)
const savedJson = ref('')
const savedAt = ref(null)
const monitor = ref({})
const backupLastAt = ref('')
const loading = ref(false)

const draft = reactive({
  platformName: '',
  timezone: 'Asia/Shanghai',
  refreshInterval: 30,
  mapProvider: 'auto',
  warningChannels: { email: false, sms: false, station: false, phone: false },
  displacementThreshold: 10,
  rainfallThreshold: 50,
  mfaEnabled: false,
  autoSignOut: true,
  dataRetention: 180,
  backupEnabled: true,
  theme: 'auto',
  language: 'zh-CN',
  landingPage: '/dashboard',
  compactMode: false,
  quietHoursEnabled: false,
  quietStart: '22:00',
  quietEnd: '08:00',
})

const TRACK_KEYS = [
  'platformName', 'timezone', 'refreshInterval', 'mapProvider', 'warningChannels', 'displacementThreshold', 'rainfallThreshold',
  'mfaEnabled', 'autoSignOut', 'dataRetention', 'backupEnabled', 'theme', 'language', 'landingPage', 'quietHoursEnabled', 'quietStart', 'quietEnd',
]

function snapshot() {
  const o = {}
  for (const k of TRACK_KEYS) o[k] = JSON.parse(JSON.stringify(draft[k]))
  return o
}
function applyFrom(s) {
  const src = s || {}
  draft.platformName = src.platformName ?? '御灾智脑 · DisasterGuard'
  draft.timezone = src.timezone || 'Asia/Shanghai'
  draft.refreshInterval = Number(src.refreshInterval ?? 30)
  draft.mapProvider = src.mapProvider || 'auto'
  const wc = src.warningChannels || {}
  draft.warningChannels = { email: !!wc.email, sms: wc.sms !== false, station: wc.station !== false, phone: !!wc.phone }
  draft.displacementThreshold = Number(src.displacementThreshold ?? 10)
  draft.rainfallThreshold = Number(src.rainfallThreshold ?? 50)
  draft.mfaEnabled = !!src.mfaEnabled
  draft.autoSignOut = src.autoSignOut !== false
  draft.dataRetention = Number(src.dataRetention ?? 180)
  draft.backupEnabled = src.backupEnabled !== false
  draft.theme = src.theme || 'auto'
  draft.language = src.language || 'zh-CN'
  draft.landingPage = src.landingPage || '/dashboard'
  draft.compactMode = !!src.compactMode
  draft.quietHoursEnabled = !!src.quietHoursEnabled
  draft.quietStart = src.quietStart || '22:00'
  draft.quietEnd = src.quietEnd || '08:00'
}

// 配置项计数：基础 4 + 通知与阈值 3 + 数据与备份 3 + 接口与安全 4
const itemCount = 14

const savedObj = computed(() => {
  try {
    return JSON.parse(savedJson.value || '{}')
  } catch {
    return {}
  }
})

function isDirty(key) {
  return JSON.stringify(draft[key]) !== JSON.stringify(savedObj.value[key])
}
const dirtyKeys = computed(() => TRACK_KEYS.filter((k) => isDirty(k)))
const dirtyCount = computed(() => {
  let n = 0
  if (isDirty('platformName')) n++
  if (isDirty('timezone')) n++
  if (isDirty('refreshInterval')) n++
  if (isDirty('mapProvider')) n++
  if (isDirty('displacementThreshold') || isDirty('rainfallThreshold')) n++
  if (isDirty('warningChannels') && draft.warningChannels.sms !== savedObj.value.warningChannels?.sms) n++
  if (isDirty('quietHoursEnabled') || isDirty('quietStart') || isDirty('quietEnd')) n++
  if (isDirty('backupEnabled')) n++
  if (isDirty('dataRetention')) n++
  if (isDirty('autoSignOut')) n++
  if (isDirty('warningChannels') && ['email', 'station', 'phone'].some((c) => draft.warningChannels[c] !== savedObj.value.warningChannels?.[c])) n++
  if (isDirty('theme') || isDirty('language')) n++
  if (isDirty('landingPage')) n++
  if (isDirty('mfaEnabled')) n++
  return n
})

function hashOf(str) {
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0
  return h.toString(16).padStart(8, '0')
}
const fingerprint = computed(() => (savedJson.value ? 'cfg-' + hashOf(savedJson.value).slice(0, 6) : 'cfg-—'))

const lastSavedText = computed(() => {
  if (savedAt.value) return `最近保存 ${fmtHms(savedAt.value)}`
  return '已从服务端加载'
})

const services = computed(() => (Array.isArray(monitor.value.services) ? monitor.value.services : []))
const upCount = computed(() => services.value.filter((s) => s.state === 'UP').length)
const monitorAt = computed(() => monitor.value.timestamp || null)
const backupSubText = computed(() => {
  if (!draft.backupEnabled) return '自动备份已关闭'
  return backupLastAt.value ? `最近成功 ${fmtMd(backupLastAt.value)}` : '由后端备份调度执行'
})

const NODE_CODES = { 'Backend API': 'api-gateway', 'PostgreSQL': 'db-primary', 'AI Service': 'ai-inference' }
const nodes = computed(() => {
  const all = services.value
  const pick = ['Backend API', 'AI Service', 'PostgreSQL'].map((n) => all.find((s) => s.name === n)).filter(Boolean)
  const src = pick.length ? pick : all.slice(0, 3)
  return src.map((s) => ({ name: s.name, code: NODE_CODES[s.name] || s.name.toLowerCase().replace(/\s+/g, '-'), state: s.state, latency: s.latency }))
})
function nodeTone(state) {
  return state === 'UP' ? 'g' : state === 'DOWN' ? 'r' : 'y'
}
function nodeStateText(n) {
  if (n.state === 'UP') return `已同步 · ${monitorAt.value ? fmtHms(monitorAt.value) : '实时'}`
  if (n.state === 'DISABLED') return '未启用 · 暂不下发'
  return '连接异常 · 等待恢复'
}

function validate() {
  if (!draft.platformName) return '平台名称不能为空'
  if (!(Number(draft.displacementThreshold) > 0)) return '位移阈值需为大于 0 的数值'
  if (!(Number(draft.rainfallThreshold) > 0)) return '降雨阈值需为大于 0 的数值'
  if (draft.quietHoursEnabled && (!draft.quietStart || !draft.quietEnd)) return '免打扰时段需填写起止时间'
  return ''
}

async function save() {
  if (saving.value || !dirtyCount.value) return
  const msg = validate()
  if (msg) return emit('notify', msg)
  saving.value = true
  try {
    const payload = {
      platformName: draft.platformName,
      timezone: draft.timezone,
      refreshInterval: Number(draft.refreshInterval),
      mapProvider: draft.mapProvider,
      warningChannels: { ...draft.warningChannels },
      displacementThreshold: Number(draft.displacementThreshold),
      rainfallThreshold: Number(draft.rainfallThreshold),
      mfaEnabled: draft.mfaEnabled,
      autoSignOut: draft.autoSignOut,
      dataRetention: Number(draft.dataRetention),
      backupEnabled: draft.backupEnabled,
      theme: draft.theme,
      language: draft.language,
      landingPage: draft.landingPage,
      compactMode: draft.compactMode,
      quietHoursEnabled: draft.quietHoursEnabled,
      quietStart: draft.quietStart,
      quietEnd: draft.quietEnd,
    }
    await dashboardApi.saveSystemSettings(payload)
    savedAt.value = Date.now()
    emit('notify', `系统设置已保存 · 共变更 ${dirtyCount.value} 项`)
    await reload(true)
  } catch (e) {
    emit('notify', `保存失败：${e?.message || e}`)
  } finally {
    saving.value = false
  }
}

async function discard() {
  if (!dirtyCount.value || saving.value) return
  const ok = await v7Confirm({ title: '撤销修改', text: `将放弃 ${dirtyCount.value} 项未保存的修改，恢复为服务端当前配置。`, ok: '撤销修改' })
  if (!ok) return
  applyFrom(savedObj.value)
  emit('notify', '已撤销未保存的修改')
}

async function reload(keepSavedAt = false) {
  loading.value = true
  error.value = ''
  try {
    const [s, m] = await Promise.all([dashboardApi.getSystemSettings(), dashboardApi.getSystemMonitor().catch(() => ({}))])
    applyFrom(s)
    const snap = snapshot()
    savedJson.value = JSON.stringify(snap)
    if (!keepSavedAt) savedAt.value = null
    monitor.value = m || {}
    // 最近备份（只读，失败不影响页面）
    try {
      const b = await dashboardApi.listBackups({ page: 1, size: 5 })
      const rows = b?.records ?? b?.items ?? (Array.isArray(b) ? b : [])
      const ok = rows.filter((r) => String(r.status || '').toUpperCase() === 'SUCCESS' || r.status === '成功')
      const src = ok.length ? ok : rows
      const times = src.map((r) => r.createdAt || r.finishedAt || r.startedAt).filter(Boolean).sort()
      if (times.length) backupLastAt.value = times[times.length - 1]
    } catch {
      /* 备份记录接口不可用时保持默认文案 */
    }
  } catch (e) {
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

onMounted(() => reload())
</script>

<style scoped>
.setin {
  background: #0E1214;
  border: 1px solid #2A3237;
  border-radius: 6px;
  color: #F2F4F5;
  font: inherit;
  font-size: 12.5px;
  height: 28px;
  padding: 0 8px;
  outline: none;
  color-scheme: dark;
}
.setin:focus {
  border-color: #2EC4A6;
}
.setin:disabled {
  opacity: 0.4;
}
</style>