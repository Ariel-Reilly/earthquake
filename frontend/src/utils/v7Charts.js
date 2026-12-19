// v7 页面图表绘制（按容器真实像素 1:1 绘制，禁用 preserveAspectRatio="none"）
const MONO = 'Consolas,monospace'
const GRID = '#1F2529'
const TICK = '#6E777E'

function sm(p) {
  let s = 'M' + p[0][0].toFixed(1) + ',' + p[0][1].toFixed(1)
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i]
    const p1 = p[i]
    const p2 = p[i + 1]
    const p3 = p[i + 2] || p2
    s +=
      ' C' + (p1[0] + (p2[0] - p0[0]) / 6).toFixed(1) + ',' + (p1[1] + (p2[1] - p0[1]) / 6).toFixed(1) +
      ' ' + (p2[0] - (p3[0] - p1[0]) / 6).toFixed(1) + ',' + (p2[1] - (p3[1] - p1[1]) / 6).toFixed(1) +
      ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1)
  }
  return s
}

function box(id) {
  const svg = document.getElementById(id)
  if (!svg) return null
  const r = svg.getBoundingClientRect()
  const W = Math.round(r.width)
  const H = Math.round(r.height)
  if (!W || !H) return null
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H)
  return { svg, W, H }
}

function niceRange(min, max, padRatio = 0.12) {
  if (!isFinite(min) || !isFinite(max)) return { vmin: 0, vmax: 1 }
  if (min === max) {
    const d = Math.abs(min) > 1 ? Math.abs(min) * 0.1 : 0.5
    return { vmin: min - d, vmax: max + d }
  }
  const pad = (max - min) * padRatio
  return { vmin: min - pad, vmax: max + pad }
}

function fmtVal(v, digits) {
  const d = digits ?? (Math.abs(v) >= 100 ? 1 : Math.abs(v) >= 10 ? 1 : 2)
  return Number(v).toFixed(d)
}

/**
 * 折线/面积时序图（容器宽度自适应，按真实像素绘制）。
 * @param {string} id  svg 元素 id
 * @param {object} cfg
 *   series:[{values:number[],color?,fill?:boolean,width?:number}]
 *   threshold?: {value:number,label?:string}
 *   unit?: string, yMin?, yMax?, ticks?: number[], xLabels?: string[], endLabel?: boolean
 *   compact?: boolean（小图：无坐标轴/只有阈值线）
 *   emptyText?: string
 */
export function drawSeriesChart(id, cfg = {}) {
  const b = box(id)
  if (!b) return
  const { svg, W, H } = b
  const compact = cfg.compact === true
  const L = compact ? 4 : 44
  const R = compact ? 4 : 14
  const T = compact ? 10 : 34
  const B = compact ? 6 : 28
  const list = (cfg.series || []).map((s) => ({ ...s, values: (s.values || []).filter((v) => typeof v === 'number' && isFinite(v)) }))
  const main = list[0]
  if (!main || main.values.length < 2) {
    svg.innerHTML = '<text x="' + W / 2 + '" y="' + H / 2 + '" text-anchor="middle" font-size="12" fill="' + TICK + '">' + (cfg.emptyText || '暂无时序数据') + '</text>'
    return
  }
  const n = main.values.length
  const all = list.flatMap((s) => s.values)
  if (cfg.threshold && typeof cfg.threshold.value === 'number') all.push(cfg.threshold.value)
  const { vmin, vmax } = niceRange(
    typeof cfg.yMin === 'number' ? cfg.yMin : Math.min(...all),
    typeof cfg.yMax === 'number' ? cfg.yMax : Math.max(...all)
  )
  const X = (i) => (n <= 1 ? L : L + ((W - L - R) * i) / (n - 1))
  const Y = (v) => T + ((vmax - v) / (vmax - vmin)) * (H - T - B)
  const M = MONO
  let h = ''
  // 网格与 Y 轴刻度
  if (!compact) {
    const ticks = cfg.ticks && cfg.ticks.length ? cfg.ticks : [vmax, (vmax + vmin) / 2, vmin]
    ticks.forEach((v) => {
      if (v < vmin - 1e-9 || v > vmax + 1e-9) return
      h += '<line x1="' + L + '" y1="' + Y(v).toFixed(1) + '" x2="' + (W - R) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + GRID + '" stroke-width="1"/>'
      h += '<text x="' + (L - 8) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end" font-family="' + M + '" font-size="11" fill="' + TICK + '">' + fmtVal(v, cfg.tickDigits) + '</text>'
    })
  }
  // 阈值线
  if (cfg.threshold && typeof cfg.threshold.value === 'number') {
    const ty = Y(cfg.threshold.value)
    if (ty >= T - 2 && ty <= H - B + 2) {
      h += '<line x1="' + L + '" y1="' + ty.toFixed(1) + '" x2="' + (W - R) + '" y2="' + ty.toFixed(1) + '" stroke="#E0AC55" stroke-width="' + (compact ? 1 : 1.2) + '" stroke-dasharray="' + (compact ? '4 4' : '6 5') + '"/>'
      if (cfg.threshold.label && !compact) {
        h += '<text x="' + (L + 6) + '" y="' + (ty - 7).toFixed(1) + '" text-anchor="start" font-family="' + M + '" font-size="11" fill="#E7B65E">' + cfg.threshold.label + '</text>'
      }
    }
  }
  // 各系列
  list.forEach((s, si) => {
    const pts = s.values.map((v, i) => [X(i), Y(v)])
    const last = pts[pts.length - 1]
    const color = s.color || (si === 0 ? '#55DFC4' : '#56726F')
    const w = s.width || (si === 0 ? 2.2 : 1.6)
    if (s.fill !== false && si === 0 && !compact) {
      const gid = 'v7g_' + id
      h += '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + color + '" stop-opacity=".24"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>'
      h += '<path d="' + sm(pts) + ' L' + last[0].toFixed(1) + ',' + (H - B) + ' L' + pts[0][0].toFixed(1) + ',' + (H - B) + ' Z" fill="url(#' + gid + ')"/>'
    } else if (s.fill !== false && si === 0 && compact) {
      h += '<path d="' + sm(pts) + ' L' + last[0].toFixed(1) + ',' + (H - B) + ' L' + pts[0][0].toFixed(1) + ',' + (H - B) + ' Z" fill="rgba(85,223,196,.12)"/>'
    }
    h += '<path d="' + sm(pts) + '" fill="none" stroke="' + color + '" stroke-width="' + w + '" stroke-linejoin="round" stroke-linecap="round"/>'
    h += '<circle cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="' + (compact ? 3.5 : 4.5) + '" fill="' + color + '" stroke="#0F1315" stroke-width="' + (compact ? 1.5 : 2) + '"/>'
    // 终点读数气泡
    if (si === 0 && !compact && cfg.endLabel !== false) {
      const txt = fmtVal(s.values[s.values.length - 1], cfg.valueDigits) + (cfg.unit ? ' ' + cfg.unit : '')
      const tw = Math.max(54, txt.length * 7 + 18)
      const th = 24
      let tx = last[0] - tw - 12
      if (tx < L + 2) tx = Math.min(last[0] + 10, W - R - tw)
      const ty = Math.max(2, Math.min(last[1] - th - 14, H - B - th - 2))
      h += '<line x1="' + last[0].toFixed(1) + '" y1="' + (last[1] + 10).toFixed(1) + '" x2="' + last[0].toFixed(1) + '" y2="' + (H - B) + '" stroke="#3E5250" stroke-width="1" stroke-dasharray="3 4"/>'
      h += '<rect x="' + tx.toFixed(1) + '" y="' + ty.toFixed(1) + '" width="' + tw + '" height="' + th + '" rx="5" fill="#15241F" stroke="rgba(85,223,196,.5)"/>'
      h += '<text x="' + (tx + tw / 2).toFixed(1) + '" y="' + (ty + 16).toFixed(1) + '" text-anchor="middle" font-family="' + M + '" font-size="11.5" fill="#8AF0DB">' + txt + '</text>'
    }
  })
  // X 轴标签
  if (!compact && Array.isArray(cfg.xLabels) && cfg.xLabels.length) {
    const labels = cfg.xLabels
    const step = labels.length > 7 ? Math.ceil(labels.length / 7) : 1
    labels.forEach((t, i) => {
      if (i % step !== 0 && i !== labels.length - 1) return
      const xx = X(i)
      const an = i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'
      h += '<text x="' + xx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + an + '" font-family="' + M + '" font-size="11" fill="' + (i === labels.length - 1 ? '#9AA4AB' : TICK) + '">' + t + '</text>'
    })
  }
  svg.innerHTML = h
}

/**
 * 柱状图（用于「本周处置量」等）。
 * @param {string} id
 * @param {Array<{label:string,value:number,highlight?:boolean}>} data
 */
export function drawBarChart(id, data = [], opts = {}) {
  const b = box(id)
  if (!b) return
  const { svg, W, H } = b
  const L = 26, R = 8, T = 18, B = 24
  const rows = Array.isArray(data) ? data : []
  if (!rows.length) {
    svg.innerHTML = '<text x="' + W / 2 + '" y="' + H / 2 + '" text-anchor="middle" font-size="12" fill="' + TICK + '">' + (opts.emptyText || '暂无数据') + '</text>'
    return
  }
  const maxVal = Math.max(1, ...rows.map((d) => Number(d.value) || 0))
  const vmax = maxVal <= 4 ? 4 : Math.ceil(maxVal / 2) * 2
  const Y = (v) => T + ((vmax - v) / vmax) * (H - T - B)
  const n = rows.length
  const cw = (W - L - R) / n
  const bw = Math.min(22, cw * 0.44)
  const hiIdx = rows.findIndex((d) => d.highlight)
  let h = ''
  ;[0, vmax / 2, vmax].forEach((v) => {
    h += '<line x1="' + L + '" y1="' + Y(v).toFixed(1) + '" x2="' + (W - R) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + GRID + '" stroke-width="1"/><text x="' + (L - 7) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end" font-family="' + MONO + '" font-size="10.5" fill="' + TICK + '">' + (Number.isInteger(v) ? v : v.toFixed(1)) + '</text>'
  })
  rows.forEach((d, i) => {
    const val = Number(d.value) || 0
    const cx = L + cw * i + cw / 2
    const x = cx - bw / 2
    const y = Y(val)
    const hh = Math.max(0, H - B - y)
    const hi = hiIdx >= 0 ? i === hiIdx : false
    h += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hh.toFixed(1) + '" rx="3" fill="' + (hi ? '#55DFC4' : '#2A6E60') + '"/>'
    h += '<text x="' + cx.toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" text-anchor="middle" font-family="' + MONO + '" font-size="11" fill="' + (hi ? '#8AF0DB' : '#8B959C') + '">' + val + '</text>'
    h += '<text x="' + cx.toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" font-size="11" fill="' + (hi ? '#F2F4F5' : '#7F8990') + '">' + d.label + '</text>'
  })
  svg.innerHTML = h
}

/** 监听容器尺寸变化并重绘；返回卸载函数 */
export function bindChartResize(redraw) {
  let raf = null
  const run = () => {
    redraw()
    if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
    raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(redraw) : null
  }
  run()
  window.addEventListener('resize', run)
  return () => {
    if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
    window.removeEventListener('resize', run)
  }
}