/**
 * B1 前两页主角图的数据归一化（纯函数，单测覆盖）。
 *
 * 原则：页面只搬运后端已经聚合好的值，不补点、不插值、不造缺失状态。
 * - Analytics：后端 riskTrend 是最近 7 个月计数，没有标签就按当前月份倒推；
 * - Workbench：后端 todo/status-stats 给全量状态计数，1 类落单值、≥3 类由 HeroChart 升分类条。
 */

const STATUS_LABELS = Object.freeze({
  PENDING: '待处理',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  OVERDUE: '已逾期',
})

/** 生成最近 n 个月的 `YYYY-MM` 标签（ oldest → newest）。 */
export function recentMonthLabels(count, now = new Date()) {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  const labels = []
  for (let offset = n - 1; offset >= 0; offset -= 1) {
    const at = new Date(now.getFullYear(), now.getMonth() - offset, 1)
    labels.push(`${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`)
  }
  return labels
}

/** 后端 7 个月计数 → HeroChart 序列；空/非数组/全零都原样交给 HeroChart 判空态。 */
export function toRiskTrendSeries(values, now = new Date()) {
  if (!Array.isArray(values)) {
    return []
  }
  const labels = recentMonthLabels(values.length, now)
  return values.map((value, index) => ({
    label: labels[index],
    value: Number(value) || 0,
  }))
}

/** 覆盖率百分比序列 → HeroChart 序列；没有数据就是空数组。 */
export function toCoverageSeries(values) {
  if (!Array.isArray(values)) {
    return []
  }
  return values.map((value, index) => ({ label: `第${index + 1}期`, value: Number(value) || 0 }))
}

/** 后端状态计数 → HeroChart 序列；未知状态保留原键，不翻译成「其他」骗总数。
 *
 * 每条同时写 `label` 与 `category`：状态不是时间轴，而是分类维度；
 * 只给 label 会被判成「4 个时间点的趋势线」（把待处理→已完成画成一条斜线），
 * 给了 category 才走「分类 ≥3 → 分类条」。单类时两者都只有 1 个 → 落单值。 */
export function toTodoStatusSeries(byStatus) {
  if (!byStatus || typeof byStatus !== 'object') {
    return []
  }
  return Object.entries(byStatus)
    .map(([status, count]) => {
      const label = STATUS_LABELS[status] ?? status
      return {
        label,
        category: label,
        value: Number(count) || 0,
        status,
      }
    })
    .filter((item) => item.value > 0)
}

export function statusCategoryCount(byStatus) {
  return toTodoStatusSeries(byStatus).length
}

/**
 * 计数序列 → 条形行（高度按峰值归一）。
 *
 * 为什么必须归一：后端 `monthlyInspection` / `warningType` 给的是**条数**，
 * 旧实现直接把条数当百分比写进 `height: ${value}%`，12 个月完成数 8–17 条
 * 全挤在图形底部、4 类预警 22 条直接撑破容器——那不是「少了一点」，是画错了。
 * 归一后 pct 只表示「相对峰值」，真实数值仍原样写在右侧，读数不靠条形长度。
 *
 * @param {Array<number>} values 原始计数
 * @param {Array<string>} [labels] 横轴标签（缺省用序号，调用方负责给真实标签）
 * @returns {Array<{label: string, value: number, pct: number}>}
 */
export function toNormalizedBars(values, labels) {
  if (!Array.isArray(values)) {
    return []
  }
  let max = 0
  for (const raw of values) {
    const value = Number(raw) || 0
    if (value > max) {
      max = value
    }
  }
  return values.map((raw, index) => {
    const value = Number(raw) || 0
    return {
      label: labels?.[index] ?? `第${index + 1}项`,
      value,
      pct: max > 0 ? Math.max(value > 0 ? 4 : 0, Math.round((value / max) * 100)) : 0,
    }
  })
}

/** 预警等级计数（后端已是 GROUP BY 结果）→ 条形行；颜色原样透传，不在前端配等级色。 */
export function toWarningTypeBars(items) {
  if (!Array.isArray(items)) {
    return []
  }
  const bars = toNormalizedBars(
    items.map((item) => item?.value),
    items.map((item) => item?.label)
  )
  return bars.map((bar, index) => ({ ...bar, color: items[index]?.color ?? '' }))
}

/**
 * 待办类型（todo_type）→ 展示文案 + 处理入口。
 *
 * 为什么放在前端：后端只存编码（CONFIRMATION / WARNING_DRAFT / …），
 * 文案与跳转是产品口径；把中文写进 SQL 会让「改文案要改库」。
 * 未知类型保留原编码（不吞掉），避免新类型在页面上凭空消失。
 */
export const TODO_TYPE_META = Object.freeze({
  CONFIRMATION: { label: '待确认事件', path: '/dashboard/confirmation-workbench' },
  WARNING_DRAFT: { label: '待发布预警', path: '/dashboard/warnings' },
  WARNING_CONFIRM: { label: '待确认预警', path: '/dashboard/warnings' },
  APPROVAL: { label: '待审批', path: '/dashboard/approvals' },
  EMERGENCY_UPDATE: { label: '应急处置', path: '/dashboard/emergency' },
  DEVICE_UPDATE: { label: '设备处置', path: '/dashboard/devices' },
  MODEL_TRAIN: { label: '模型任务', path: '/dashboard/ai-tasks' },
})

/** 类型计数 → 队列行（按数量降序；数量相同按文案稳定排序）。 */
export function toTodoTypeRows(byType) {
  if (!byType || typeof byType !== 'object') {
    return []
  }
  return Object.entries(byType)
    .map(([type, count]) => {
      const meta = TODO_TYPE_META[type]
      return {
        key: type,
        label: meta?.label ?? type,
        path: meta?.path ?? '',
        value: Number(count) || 0,
      }
    })
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'zh-Hans-CN'))
}
