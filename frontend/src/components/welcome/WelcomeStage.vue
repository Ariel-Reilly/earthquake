<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import './welcome.css'
import { createWelcomeStage } from './stage'

const emit = defineEmits(['enter'])
const root = ref(null)
let destroy = null

/* 欢迎页是整屏 fixed 的，挂载期间把 html/body 底色压深并锁滚动，
   这样窗口边缘（移动端工具栏、橡皮筋回弹）不会露出应用浅色底 */
onMounted(() => {
  document.documentElement.classList.add('dg-welcome-live')
  destroy = createWelcomeStage(root.value, {
    onEnter: () => emit('enter'),
  })
})

onBeforeUnmount(() => {
  document.documentElement.classList.remove('dg-welcome-live')
  if (destroy) destroy()
  destroy = null
})
</script>

<template>
  <div ref="root" class="dg-welcome">
    <main id="stage">
      <div id="zoom">
        <div id="photo">
          <img alt="山地—河谷—平原—河口的地貌影像" src="/welcome/geo-web.webp" fetchpriority="high" decoding="async" />
        </div>
      </div>
      <div id="near"
        ><img id="nearImg" alt="近景观测影像" /><video
          id="nearVid"
          muted
          playsinline
          preload="none"
        ></video
      ></div>
      <div id="grade"></div>
      <div id="tone"></div>
      <div id="sun"></div>
      <div id="grid"></div>
      <div id="sweep"></div>
      <div id="veil"></div>
      <div id="corners"><i></i><i></i><i></i><i></i></div>

      <div id="bar">
        <div class="brand">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3.2 20.4 7v5.1c0 4.2-3.3 7.4-8.4 8.7-5.1-1.3-8.4-4.5-8.4-8.7V7z" />
            <path d="M3.9 13.4h4.2l1.7-2.6 2 4.3 1.8-2.7 1.3 1.9h5.2" opacity=".85" />
          </svg>
          <b>御灾智巡</b><span class="subname">基于多源数据融合与 AI 智能研判的自然灾害监测预警与应急指挥平台</span>
          <span class="clock" id="phase" aria-hidden="true">黄昏</span>
          <span class="clock" id="clock" aria-hidden="true">CST --:--</span>
        </div>
        <nav id="nav"><span class="cur">核心能力</span></nav>
        <div id="readout"><span class="idx">00</span><span class="ttl">平台概述</span></div>
        <button id="portal" type="button">进入业务系统 →</button>
      </div>
      <div id="ruler"></div>
      <div id="rnote">场景示意影像 · 非实时监测画面</div>

      <div id="intro">
        <div class="no"><b>00 /</b><span>PLATFORM OVERVIEW</span></div>
        <h1>让风险信息贯通<br />监测与处置</h1>
        <p>
          融合雨量、水位、位移及影像多源监测，结合业务规则与 AI
          辅助分析，衔接风险研判、预警流转与应急任务处置，构建自然灾害风险管理的全过程业务链路。
        </p>
        <div class="met">
          <div><b>06</b><span>灾种覆盖</span></div>
          <div><b>24</b><span>监测指标</span></div>
          <div><b class="t">省·市·县</b><span>三级业务场景</span></div>
        </div>
      </div>

      <div class="co" style="left: 30%; top: 21%" data-i="1">
        <i class="dot"></i>
        <div class="plate">
          <div class="no"><b>01</b>监测</div>
          <h3>多源监测</h3>
          <p>汇聚多类型监测信息，关联点位档案、设备信息与运行状态。</p>
          <span class="cta">探索监测能力 →</span>
        </div>
      </div>

      <div class="co" style="left: 53%; top: 31%" data-i="2">
        <i class="dot"></i>
        <div class="plate">
          <div class="no"><b>02</b>研判</div>
          <h3>智能研判</h3>
          <p>结合规则引擎与 AI 模型分析，识别风险线索并支持人工复核。</p>
          <span class="cta">探索研判能力 →</span>
        </div>
      </div>

      <div class="co" style="left: 46%; top: 57%" data-i="3">
        <i class="dot"></i>
        <div class="plate">
          <div class="no"><b>03</b>预警</div>
          <h3>预警联动</h3>
          <p>关联预警生成、多渠道发布、人员签收与反馈记录。</p>
          <span class="cta">探索预警能力 →</span>
        </div>
      </div>

      <div class="co" style="left: 37%; top: 18%" data-i="4">
        <i class="dot"></i>
        <div class="plate">
          <div class="no"><b>04</b>处置</div>
          <h3>协同处置</h3>
          <p>衔接事件核实、任务派发、现场反馈与结果归档。</p>
          <span class="cta">探索处置能力 →</span>
        </div>
      </div>

      <div id="end"></div>

      <!-- 底部流程轴：透明背景 + 细线连接，不使用整块色块 -->
      <div id="flow">
        <div class="fl-h"><span>DISASTERGUARD / WORKFLOW</span><span>全流程业务闭环</span></div>
        <ol>
          <li>
            <div class="hd"><i>01</i><em></em><span class="ch">›</span></div>
            <h4>数据汇聚</h4>
            <p>多源信息接入</p>
          </li>
          <li>
            <div class="hd"><i>02</i><em></em><span class="ch">›</span></div>
            <h4>风险研判</h4>
            <p>智能分析与复核</p>
          </li>
          <li>
            <div class="hd"><i>03</i><em></em><span class="ch">›</span></div>
            <h4>预警触达</h4>
            <p>发布与签收跟踪</p>
          </li>
          <li>
            <div class="hd"><i>04</i><em></em></div>
            <h4>任务处置</h4>
            <p>反馈与结果归档</p>
          </li>
        </ol>
      </div>

      <div id="tele"></div>

      <div id="anno" class="anl"></div>
      <div class="anl" id="amonl">
        <div id="amon" class="an flip up" style="left: auto; right: 4.5%; bottom: 14%; top: auto">
          <i class="dt"></i>
          <div class="card">
            <span class="k">关键指标</span>
            <div class="v vmono" id="amonv"></div>
          </div>
        </div>
      </div>

      <div id="focus">
        <div class="fh"><b>01</b><span>监测</span></div>
        <h3>点位、设备与实时数据汇在一张图</h3>
        <p> 雨量站、水位计、位移计与摄像头按点位注册，数据经 WebSocket 推上实时地图。 </p>
        <ul id="fl"></ul>
        <div class="fmono" id="fmono"></div>
        <div class="fm">
          <span>示意场景</span><b id="fview">高山源区</b><span>视角高度</span><b id="falt">320 m</b>
        </div>
        <button id="fclose" type="button">
          <svg viewBox="0 0 24 24"><path d="M15 5 8 12l7 7" /></svg>返回首页
        </button>
      </div>

      <div id="prog"><i></i></div>
    </main>
  </div>
</template>

<style>
html.dg-welcome-live,
html.dg-welcome-live body {
  background: #05080a;
  overflow: hidden;
}
</style>
