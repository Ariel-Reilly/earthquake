/**
 * 御灾智巡 · 欢迎页引擎
 *
 * 从单文件原型（御灾智巡-官网首页.html）移植：
 * - 整屏遥感影像 + 按北京时间推演的环境光色
 * - rAF 时间轴自动播放入场（主标题 / 流程轴 / 四张能力卡），播完停在终态
 * - 点击能力卡：以点位为原点俯冲推近 → 高速段切入该区域近景 → 近景继续前推落定
 *
 * 与原型的两点差异：
 * 1. 所有 DOM 查询都限定在传入的 root 内，避免与业务页的 id 相互污染；
 * 2. 定时器 / rAF / 事件监听全部登记，卸载时由 destroy() 一次性清干净。
 */
export function createWelcomeStage(root, options = {}) {
  if (!root) return () => {}
  const q = (sel) => root.querySelector(sel)
  const qa = (sel) => Array.prototype.slice.call(root.querySelectorAll(sel))

  const photo = q('#photo')
  const sweep = q('#sweep')
  const intro = q('#intro')
  const endEl = q('#end')
  const flowEl = q('#flow')
  const cos = qa('.co')
  const prog = q('#prog').firstElementChild
  const readout = q('#readout')
  const tone = q('#tone')
  const sun = q('#sun')
  const clockEl = q('#clock')
  const phaseEl = q('#phase')
  const ruler = q('#ruler')
  const stage = q('#stage')
  const zoom = q('#zoom')
  const focusPanel = q('#focus')
  const fNo = focusPanel.querySelector('.fh b')
  const fName = focusPanel.querySelector('.fh span')
  const fH3 = focusPanel.querySelector('h3')
  const fP = focusPanel.querySelector('p')
  const fView = q('#fview')
  const fClose = q('#fclose')
  const falt = q('#falt')
  const nearEl = q('#near')
  const nearImg = q('#nearImg')
  const nearVid = q('#nearVid')
  const fl = q('#fl')
  const fmono = q('#fmono')
  const teleEl = q('#tele')
  const anno = q('#anno')
  const amonv = q('#amonv')
  const portal = q('#portal')

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

  /* 光色由北京时间（CST / UTC+8）决定：
     小时, 色相, 亮度, 饱和, 对比, 光晕强度, 光晕 x, 光晕 y, 光晕色 */
  const KEYS = [
    [0.0, '#12325e', 0.82, 0.78, 1.12, 0.3, 18, 14, '176,206,255', 0.26],
    [4.5, '#16376a', 0.83, 0.82, 1.11, 0.24, 20, 16, '186,210,255', 0.24],
    [6.0, '#4a4478', 0.87, 0.9, 1.09, 0.34, 88, 32, '255,190,166', 0.3],
    [7.5, '#2f6a7e', 0.97, 1.02, 1.07, 0.58, 86, 22, '255,222,180', 0.24],
    [11.0, '#9aa48f', 1.12, 1.3, 1.06, 0.86, 76, 14, '255,246,224', 0.07],
    [14.0, '#a89a7e', 1.11, 1.28, 1.06, 0.8, 80, 16, '255,232,196', 0.12],
    [16.5, '#a5763c', 1.08, 1.3, 1.07, 0.9, 84, 26, '255,206,140', 0.2],
    [18.5, '#b2571f', 1.02, 1.32, 1.08, 0.98, 86, 40, '255,168,96', 0.32],
    [20.0, '#2b3a72', 0.89, 0.98, 1.1, 0.34, 88, 42, '255,150,120', 0.26],
    [22.0, '#142f5c', 0.83, 0.82, 1.12, 0.26, 20, 16, '176,206,255', 0.28],
    [24.0, '#12325e', 0.82, 0.78, 1.12, 0.3, 18, 14, '176,206,255', 0.26],
  ]
  const PHASES = [
    [5, '深夜'],
    [6, '破晓'],
    [8, '清晨'],
    [11, '上午'],
    [13, '正午'],
    [16, '午后'],
    [18.5, '黄昏'],
    [20, '入夜'],
    [24, '夜间'],
  ]

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
  const lerp = (a, b, t) => a + (b - a) * clamp(t)
  const eoc = (t) => 1 - Math.pow(1 - clamp(t), 3)
  const hex2rgb = (h) => [
    parseInt(h.substr(1, 2), 16),
    parseInt(h.substr(3, 2), 16),
    parseInt(h.substr(5, 2), 16),
  ]

  function cstHour() {
    const d = new Date()
    const ms = d.getTime() + d.getTimezoneOffset() * 60000 + 8 * 3600000
    const bj = new Date(ms)
    return { h: bj.getHours() + bj.getMinutes() / 60, hh: bj.getHours(), mm: bj.getMinutes() }
  }

  function paintLight() {
    const now = cstHour()
    const h = now.h
    let a = KEYS[0]
    let b = KEYS[KEYS.length - 1]
    for (let i = 0; i < KEYS.length - 1; i += 1) {
      if (h >= KEYS[i][0] && h <= KEYS[i + 1][0]) {
        a = KEYS[i]
        b = KEYS[i + 1]
        break
      }
    }
    const f = (h - a[0]) / Math.max(0.001, b[0] - a[0])
    const ca = hex2rgb(a[1])
    const cb = hex2rgb(b[1])
    const mix = (k) => Math.round(ca[k] + (cb[k] - ca[k]) * f)
    const sa = a[8].split(',')
    const sb = b[8].split(',')
    const sc = [0, 1, 2].map((k) => Math.round(+sa[k] + (+sb[k] - +sa[k]) * f)).join(',')
    tone.style.backgroundColor = 'rgb(' + mix(0) + ',' + mix(1) + ',' + mix(2) + ')'
    tone.style.opacity = lerp(a[9], b[9], f).toFixed(3)
    root.style.setProperty(
      '--imgf',
      'brightness(' +
        lerp(a[2], b[2], f).toFixed(3) +
        ') saturate(' +
        lerp(a[3], b[3], f).toFixed(3) +
        ') contrast(' +
        lerp(a[4], b[4], f).toFixed(3) +
        ')'
    )
    const sx = lerp(a[6], b[6], f)
    const sy = lerp(a[7], b[7], f)
    sun.style.background =
      'radial-gradient(46% 46% at ' +
      sx.toFixed(0) +
      '% ' +
      sy.toFixed(0) +
      '%,rgba(' +
      sc +
      ',.62),rgba(' +
      sc +
      ',.18) 46%,rgba(' +
      sc +
      ',0) 72%)'
    sun.style.opacity = lerp(a[5], b[5], f).toFixed(3)
    endEl.classList.toggle('warm', h >= 15.5 && h < 19.8)
    if (clockEl) {
      clockEl.textContent =
        'CST ' + String(now.hh).padStart(2, '0') + ':' + String(now.mm).padStart(2, '0')
    }
    if (phaseEl) {
      let ph = '夜间'
      for (let p = 0; p < PHASES.length; p += 1) {
        if (h < PHASES[p][0]) {
          ph = PHASES[p][1]
          break
        }
      }
      phaseEl.textContent = ph
    }
  }

  /* 顶部经度标尺 */
  function buildRuler() {
    ruler.innerHTML = ''
    const w = ruler.clientWidth
    for (let i = 0; i * 12 <= w; i += 1) {
      const t = document.createElement('span')
      t.className = i % 5 === 0 ? 'major' : 'minor'
      t.style.left = i * 12 + 'px'
      ruler.appendChild(t)
      if (i % 10 === 0) {
        const l = document.createElement('span')
        l.className = 'lab'
        l.style.left = i * 12 + 'px'
        l.textContent = (105.6 + i * 0.04).toFixed(1) + '°E'
        ruler.appendChild(l)
      }
    }
  }

  /* 时间轴：元素按秒入场，一次到底，播完停在终态 */
  const TOTAL = 14.8
  const STEPS = [
    [1.1, intro],
    [1.5, flowEl],
    [3.9, cos[0]],
    [6.4, cos[1]],
    [8.9, cos[2]],
    [11.4, cos[3]],
    [14.2, endEl],
  ]
  const TITLES = [
    ['00', '平台概述'],
    ['01', '多源监测'],
    ['02', '智能研判'],
    ['03', '预警联动'],
    ['04', '协同处置'],
  ]

  function show(el, on) {
    if (el.classList.contains('on') === on) return
    el.classList.toggle('on', on)
    el.style.opacity = on ? 1 : 0
    el.style.transform = on ? 'translateY(0)' : 'translateY(14px)'
  }

  /* 镜头：整段持续推近 + 缓慢横移，收尾后仍留一点呼吸，画面不会死住 */
  function camera(tRaw) {
    if (reduced) {
      photo.style.transform = 'scale(1.01)'
      return
    }
    const p = clamp(tRaw / TOTAL)
    const z = lerp(1.16, 1.3, eoc(p))
    let dx = lerp(-4.6, 3.0, p)
    let dy = lerp(2.0, -1.4, p)
    if (tRaw > TOTAL) {
      const a = Math.min(1, (tRaw - TOTAL) / 6)
      dx += 1.3 * Math.sin((tRaw - TOTAL) / 9) * a
      dy += 0.9 * Math.cos((tRaw - TOTAL) / 11) * a
    }
    photo.style.transform =
      'scale(' + z.toFixed(4) + ') translate(' + dx.toFixed(2) + '%,' + dy.toFixed(2) + '%)'
  }

  let lastT = 0

  function apply(tRaw) {
    const t = Math.min(tRaw, TOTAL)
    camera(tRaw)
    /* 首帧扫描 */
    if (t < 4.2 && !reduced) {
      sweep.style.opacity = (0.85 * (1 - t / 4.2)).toFixed(3)
      sweep.style.top = lerp(-4, 104, eoc(t / 4.2)).toFixed(2) + '%'
    } else {
      sweep.style.opacity = 0
    }

    STEPS.forEach((s) => show(s[1], t >= s[0]))

    let cur = 0
    if (t >= 3.9) cur = 1
    if (t >= 6.4) cur = 2
    if (t >= 8.9) cur = 3
    if (t >= 11.4) cur = 4
    if (t >= 14.2) cur = 5
    readout.innerHTML =
      cur <= 4
        ? '<span class="idx">' +
          TITLES[cur][0] +
          '</span><span class="ttl">' +
          TITLES[cur][1] +
          '</span>'
        : '<span class="idx">DG</span><span class="ttl">御灾智巡</span>'

    prog.style.width = (clamp(t / TOTAL) * 100).toFixed(2) + '%'
    lastT = t
  }

  /* CSS 过渡负责淡入，避免逐帧改 opacity 造成抖动 */
  ;[intro, flowEl, endEl].forEach((el) => {
    el.style.transition =
      'opacity 1.15s cubic-bezier(.22,.8,.28,1),transform 1.15s cubic-bezier(.22,.8,.28,1)'
  })
  cos.forEach((el) => {
    el.style.transition =
      'opacity 1.05s cubic-bezier(.22,.8,.28,1),transform 1.05s cubic-bezier(.22,.8,.28,1),' +
      'left .95s cubic-bezier(.16,.86,.2,1),top .95s cubic-bezier(.16,.86,.2,1)'
  })

  let t0 = 0
  let paused = false
  let done = false
  let pausedAt = 0

  function holdTimeline() {
    if (!paused) {
      paused = true
      pausedAt = performance.now()
    }
  }
  function freeTimeline() {
    if (paused) {
      t0 += performance.now() - pausedAt
      paused = false
    }
  }

  let loopId = 0
  function loop(now) {
    if (!t0) t0 = now
    if (!paused) {
      const t = (now - t0) / 1000
      apply(t)
      if (t >= TOTAL && !done) done = true
    }
    loopId = requestAnimationFrame(loop)
  }

  /* ---------- 点击能力卡：无人机式快推放大 ---------- */
  const DETAIL = [
    {
      title: '多源融合，构建统一监测体系',
      def: '汇聚雨量、水位、位移及影像等多源监测信息，建立监测点位、设备档案与实时数据之间的关联，实现监测资源与设备运行状态的统一管理。',
      items: [
        [
          '监测点位',
          '按行政区、流域和责任单位组织监测点位，支持地图定位、点位查询及关联设备信息查看。',
        ],
        [
          '设备台账',
          '记录设备类型、型号、量程、启用时间及所属单位，与监测点位建立关联，支持设备信息查询与历史记录追溯。',
        ],
        [
          '数据质量',
          '对缺测、超量程及字段异常等情况进行规则校验与标记，为后续风险研判提供数据质量提示。',
        ],
      ],
      mono: '实时数据接入 · 4 类设备 · 24 项指标 · 推送时延 < 800 ms',
      tele: [
        ['监测设备', '4 类 · 台账管理'],
        ['监测指标', '24 项'],
        ['数据接入', '实时推送 · 断线补传'],
        ['质量控制', '缺测 · 超量程 · 异常标记'],
      ],
    },
    {
      title: '规则与模型协同，辅助风险研判',
      def: '规则引擎依据配置阈值及组合条件触发研判，影像模型识别疑似变化区域并输出分析范围与置信度；两类分析结果关联呈现，存在差异时交由人工复核。',
      items: [
        [
          '规则引擎',
          '支持配置雨量、水位、位移等监测指标阈值及组合条件，触发规则后生成研判记录，并保留相应触发依据。',
        ],
        [
          '模型分析',
          '通过灾前、灾后影像对比识别疑似变化区域，输出分析范围与置信度，为风险研判提供辅助依据。',
        ],
        [
          '人工复核',
          '当规则判断与模型分析存在差异或达到复核条件时，进入待确认队列，关联分析依据和时间记录，经人工确认后进入后续业务流程。',
        ],
      ],
      mono: '规则阈值可配置 · 模型输出范围与置信度 · 结果支持人工复核',
      tele: [
        ['研判逻辑', '规则引擎 + 影像模型'],
        ['规则能力', '阈值与组合条件可配'],
        ['模型输出', '变化范围 · 置信度'],
        ['人工复核', '差异结果转待确认'],
      ],
    },
    {
      title: '多渠道联动，完善预警管理机制',
      def: '根据风险研判结果和预警等级生成规范化预警信息，通过已接入渠道进行发布，并对发布、送达、签收和反馈状态进行统一记录。',
      items: [
        [
          '预警生成',
          '根据预警等级调用对应模板，统一生成预警内容、影响范围与建议措施，保持多渠道发布信息一致。',
        ],
        [
          '多渠道通知',
          '支持站内消息、短信、大屏及声光报警等渠道发布预警信息，分别记录各渠道的发送状态与反馈结果。',
        ],
        [
          '签收与反馈',
          '将通知送达、阅读、签收与反馈状态关联至对应预警记录，支持查看各责任对象的通知进度与处理情况。',
        ],
      ],
      mono: '平台预警 4 级 · 多渠道发布 · 发送状态可追溯',
      tele: [
        ['预警分级', '平台内部 4 级'],
        ['通知渠道', '站内 · 短信 · 大屏 · 声光'],
        ['发送管理', '逐条记录发送状态'],
        ['签收反馈', '关联预警记录可追溯'],
      ],
    },
    {
      title: '任务协同，推动应急处置闭环',
      def: '围绕预警事件建立任务处置流程，关联核实、任务派发、处置反馈与结果归档等环节的责任主体和办理时间，推动 PC 端与移动端任务状态协同更新。',
      items: [
        [
          '任务状态流转',
          '应急任务按「待处置 → 处置中 → 已闭环」推进，记录每次状态变更对应的责任主体、操作时间与处理说明。',
        ],
        [
          '现场回传',
          '通过移动端照片与定位信息回传现场情况，将处置反馈关联至对应预警事件，形成可追溯的现场记录。',
        ],
        [
          '资源与路线',
          '在地图上关联处置队伍、物资及任务位置，支持查看路线信息与任务执行过程记录，便于追溯处置过程。',
        ],
      ],
      mono: '3 个任务状态 · PC / 移动端协同 · 全过程留痕',
      tele: [
        ['任务状态', '待处置 · 处置中 · 已闭环'],
        ['任务协同', 'PC 端 · 移动端'],
        ['现场记录', '照片 · 定位回传'],
        ['结果归档', '处置过程可追溯'],
      ],
    },
  ]

  /* 四个近景场景：与远景同一片山河的不同地貌，点击时切过去而不是硬放大 */
  const NEAR = [
    '/welcome/near1.jpg',
    '/welcome/near2.jpg',
    '/welcome/near3.jpg',
    '/welcome/near4.jpg',
  ]
  const SCENE = ['高山源区', '河谷县城', '峡谷水库', '河口三角洲']
  /* 每段近景的推近片段（生成后填 url）；为空时退回同场景的高清静帧 */
  const VIDEO = ['', '', '', '']
  /* 细目散点：每条细目在影像上各占一处，位置按板块不同、左右交错 */
  const ANNO = [
    [
      [40, 20, 0],
      [62, 53, 1],
      [24, 73, 0],
    ],
    [
      [38, 22, 0],
      [68, 35, 1],
      [20, 74, 0],
    ],
    [
      [43, 19, 0],
      [70, 57, 1],
      [22, 71, 0],
    ],
    [
      [36, 21, 0],
      [66, 46, 1],
      [18, 72, 0],
    ],
  ]

  /* 布点随窗口比例切换：宽屏用横向四散，竖屏/近方窗口改成不互压的错位布点 */
  const POS_W = [
    [37, 19],
    [61, 25],
    [42, 45],
    [66, 52],
  ]
  const POS_T = [
    [52, 15],
    [75, 15],
    [52, 47],
    [75, 47],
  ]
  const POS_M = [
    [9, 55],
    [52, 55],
    [9, 74],
    [52, 74],
  ]
  const POS_D = [
    [38, 12],
    [60, 12],
    [38, 40],
    [60, 40],
  ]

  let foc = false
  let focIdx = -1
  const flyIds = []
  const teleHome = teleEl.innerHTML

  function layoutPoints() {
    const w = innerWidth
    const h = innerHeight
    const r = w / h
    let P
    if (w <= 760) {
      P = POS_M
    } else if (w <= 1100) {
      /* 窄桌面：先看主介绍右侧还剩多少横向空间，够就两列并排，不够就落到主介绍下方 */
      const ir = intro.getBoundingClientRect()
      const tr = teleEl.getBoundingClientRect()
      const fr = flowEl.getBoundingClientRect()
      const botLimit = fr.height > 0 && fr.top > 4 ? fr.top - 16 : h - 24
      const teleTop = tr.top > 4 ? Math.min(tr.top, botLimit) : botLimit
      let ph = 0
      cos.forEach((c) => {
        const b = c.querySelector('.plate').getBoundingClientRect()
        if (b.height > ph) ph = b.height
      })
      if (w - ir.right >= 520 && h >= 560) {
        const c1 = ((ir.right + 22) / w) * 100
        const c2 = Math.min(64, c1 + (250 / w) * 100)
        P = [
          [c1, 18],
          [c2, 18],
          [c1, 48],
          [c2, 48],
        ]
      } else {
        const topPx = ir.bottom + 18
        const botPx = teleTop - 18
        const gap = Math.max(14, (botPx - topPx - ph * 2) / 3)
        const y1 = topPx + gap
        let y2 = y1 + ph + gap
        if (y2 + ph > botPx) {
          y2 = botPx - ph
        }
        P = [
          [8, ((y1 - 20) / h) * 100],
          [46, ((y1 - 20) / h) * 100],
          [8, ((y2 - 20) / h) * 100],
          [46, ((y2 - 20) / h) * 100],
        ]
      }
    } else {
      P = h < 720 ? POS_D : r >= 1.55 ? POS_W : POS_T
    }
    cos.forEach((c, i) => {
      if (foc && i === focIdx) return
      c.style.left = P[i][0] + '%'
      c.style.top = P[i][1] + '%'
      c.dataset.l = P[i][0] + '%'
      c.dataset.t = P[i][1] + '%'
      c.classList.toggle('flip', false)
    })
  }

  const timers = new Set()
  function later(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
    return id
  }

  /* 四张近景影像延迟预解码：
     原先初始化时立即并发拉 4 张（≈2.2MB），会与欢迎页主影像 geo-web 抢带宽；
     改为浏览器空闲后逐张加载（首张立即、其余间隔 120ms），点击点位时若尚未就绪
     仍由 openFocus 里的 load 兜底等待，展示效果不变。 */
  const nearReady = [false, false, false, false]
  let nearPrefetchIdle = null
  let nearPrefetchAborted = false
  function preloadNear(k) {
    if (nearPrefetchAborted || k >= NEAR.length) return
    const im = new Image()
    im.onload = () => {
      nearReady[k] = true
      if (im.decode) im.decode().catch(() => {})
      later(() => preloadNear(k + 1), 120)
    }
    im.onerror = () => later(() => preloadNear(k + 1), 120)
    im.src = NEAR[k]
  }
  const startNearPrefetch = () => preloadNear(0)
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    nearPrefetchIdle = window.requestIdleCallback(startNearPrefetch, { timeout: 1800 })
  } else {
    later(startNearPrefetch, 600)
  }

  let cutLoad = null

  function openFocus(i) {
    const c = cos[i]
    if (!c.classList.contains('on')) return
    foc = true
    focIdx = i
    holdTimeline()
    const px = parseFloat(c.dataset.l)
    const py = parseFloat(c.dataset.t)

    /* 无人机式俯冲：以该点位为缩放原点，四周地貌向外扩张（镜头朝那里直线飞过去）；
       推到高速中途切入该区域的近景，近景自己再飞落定，形成一段连续航拍 */
    if (nearImg.getAttribute('src') !== NEAR[i]) nearImg.src = NEAR[i]
    nearEl.classList.toggle('vid', !!VIDEO[i])
    if (VIDEO[i]) {
      nearVid.pause()
      if (nearVid.getAttribute('src') !== VIDEO[i]) nearVid.src = VIDEO[i]
      nearVid.currentTime = 0
    }
    let cam = 1.2
    try {
      const m = new DOMMatrixReadOnly(getComputedStyle(photo).transform)
      if (m.a > 0.5) cam = m.a
    } catch (err) {
      /* 老浏览器没有 DOMMatrixReadOnly，按默认相机高度算 */
    }
    const zMax = Math.min(1.34, 1.45 / cam) /* 底图 2048 / 视口 1404 ≈ 1.46，超了就发虚 */
    nearEl.style.transition = 'none'
    nearEl.style.opacity = 0
    zoom.style.transformOrigin = px + '% ' + py + '%'
    /* 接近线性的推进，让切换点仍处在高速段：镜头不停下来，近景才接得上 */
    zoom.style.transition = 'transform 1.5s cubic-bezier(.3,.24,.34,1)'
    zoom.style.transform = 'scale(' + zMax.toFixed(3) + ')'
    const ts = Date.now()
    const a0 = 1260
    const a1 = 320
    let cut = false

    function doCut() {
      if (cut || focIdx !== i) return
      cut = true
      nearEl.style.transition = 'opacity .34s cubic-bezier(.4,0,.4,1)'
      nearEl.style.opacity = 1
      if (VIDEO[i]) {
        const p = nearVid.play()
        if (p && p.catch) p.catch(() => {})
      }
    }
    /* 0.58s：镜头已到中高速时切进来；近景没解码完就等它就绪，绝不让上一张图顶场 */
    later(() => {
      if (focIdx !== i) return
      if (nearReady[i] || (nearImg.complete && nearImg.naturalWidth > 0)) {
        doCut()
      } else {
        cutLoad = doCut
        nearImg.addEventListener('load', doCut, { once: true })
        later(doCut, 1400)
      }
    }, 580)

    let flyId = 0
    function fly() {
      if (focIdx !== i) return
      const k = Math.min(1, (Date.now() - ts) / 2500)
      falt.textContent = Math.round(a0 + (a1 - a0) * (1 - Math.pow(1 - k, 3))) + ' m'
      if (k < 1) flyId = requestAnimationFrame(fly)
    }
    flyIds.push(() => cancelAnimationFrame(flyId))
    fly()

    cos.forEach((x) => x.classList.toggle('fo', x === c))
    stage.classList.add('fo')
    const nb = c.querySelector('.no b')
    const nm = c.querySelector('.no')
    fNo.textContent = nb.textContent
    fName.textContent = nm.textContent.replace(nb.textContent, '').trim()
    const d = DETAIL[i]
    fH3.textContent = d.title
    fP.textContent = d.def
    fl.innerHTML = d.items.map((it) => '<li><b>' + it[0] + '</b>' + it[1] + '</li>').join('')
    fmono.textContent = d.mono
    amonv.textContent = d.mono
    const A = ANNO[i]
    anno.innerHTML = d.items
      .map((it, k) => {
        const p = A[k]
        return (
          '<div class="an' +
          (p[2] ? ' flip' : '') +
          '" style="left:' +
          p[0] +
          '%;top:' +
          p[1] +
          '%;transition-delay:' +
          (0.62 + k * 0.16).toFixed(2) +
          's"><i class="dt"></i><div class="card"><span class="k">' +
          it[0] +
          '</span><div class="v">' +
          it[1] +
          '</div></div></div>'
        )
      })
      .join('')
    fView.textContent = SCENE[i]
    if (d.tele) {
      teleEl.innerHTML = d.tele
        .map((t) => '<div><em>' + t[0] + '</em><strong>' + t[1] + '</strong></div>')
        .join('')
    }
    readout.innerHTML =
      '<span class="idx">' +
      TITLES[i + 1][0] +
      '</span><span class="ttl">' +
      TITLES[i + 1][1] +
      '</span>'
  }

  function closeFocus() {
    if (!foc) return
    foc = false
    cos.forEach((x) => x.classList.remove('fo'))
    stage.classList.remove('fo')
    nearEl.style.transition = 'opacity .45s ease'
    nearEl.style.opacity = 0
    nearVid.pause()
    nearEl.classList.remove('vid')
    zoom.style.transition = 'transform 1.15s cubic-bezier(.4,.02,.28,1)'
    zoom.style.transform = 'scale(1)'
    anno.innerHTML = ''
    falt.textContent = '320 m'
    teleEl.innerHTML = teleHome
    focIdx = -1
    freeTimeline()
    apply(lastT)
  }

  const listeners = []
  function on(el, type, fn, opts) {
    el.addEventListener(type, fn, opts)
    listeners.push(() => el.removeEventListener(type, fn, opts))
  }

  cos.forEach((c, i) => {
    on(c, 'click', (e) => {
      e.stopPropagation()
      if (foc) {
        if (focIdx === i) closeFocus()
        return
      }
      openFocus(i)
    })
  })

  on(focusPanel, 'click', (e) => e.stopPropagation())
  on(fClose, 'click', (e) => {
    e.stopPropagation()
    closeFocus()
  })
  on(stage, 'click', () => {
    if (foc) closeFocus()
  })
  on(document, 'keydown', (e) => {
    if (e.key === 'Escape') closeFocus()
  })
  on(document, 'visibilitychange', () => {
    if (document.hidden) {
      paused = true
    } else if (!done && !foc) {
      t0 = 0
      paused = false
    }
  })
  on(window, 'resize', () => {
    buildRuler()
    layoutPoints()
  })
  if (portal) {
    on(portal, 'click', () => {
      if (typeof options.onEnter === 'function') options.onEnter()
    })
  }

  buildRuler()
  layoutPoints()
  paintLight()
  const lightTimer = setInterval(paintLight, 20000)
  apply(0)
  if (reduced) {
    apply(TOTAL)
    paused = true
  } else {
    loopId = requestAnimationFrame(loop)
  }

  /* 卸载：停 rAF / 定时器 / 监听，并把近景层状态复位 */
  return function destroy() {
    nearPrefetchAborted = true
    if (nearPrefetchIdle !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(nearPrefetchIdle)
    }
    cancelAnimationFrame(loopId)
    flyIds.forEach((fn) => fn())
    clearInterval(lightTimer)
    timers.forEach((id) => clearTimeout(id))
    timers.clear()
    if (cutLoad) nearImg.removeEventListener('load', cutLoad)
    listeners.forEach((fn) => fn())
    listeners.length = 0
    nearVid.pause()
    root.style.removeProperty('--imgf')
  }
}

export default createWelcomeStage
