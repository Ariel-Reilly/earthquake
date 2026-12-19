<template>
  <WorkspaceTabs :tabs="tabs" aria-label="专项分析工作区" />
</template>

<script setup>
/**
 * 专项分析工作区（2026-12-17）
 *
 * 区域专项 / 时相对比 / 气象分析 / 统计分析 原本是四个并列菜单、四个整页，
 * 但它们回答的是同一个问题的四个侧面：这块地方现在怎么样、和灾前比变了多少、
 * 天气在推什么、放长看是什么趋势。拆成四页的结果是看一次灾情要来回跳四次菜单。
 * 现在收进一个工作区，四段同屏切换；旧地址保留为深链（带 tab 参数）。
 */
import WorkspaceTabs from '../../components/layout/WorkspaceTabs.vue'
import ZoneDashboardPage from '../monitor/ZoneDashboardPage.vue'
import SatelliteComparePage from '../ai/SatelliteComparePage.vue'
import WeatherPage from '../monitor/WeatherPage.vue'
import AnalyticsPage from '../data/AnalyticsPage.vue'

const tabs = [
  {
    key: 'zone',
    label: '区域专项',
    component: ZoneDashboardPage,
    note: '按区域看风险评分与专项指标，默认已选中「全部专项」。',
  },
  {
    key: 'compare',
    label: '时相对比',
    component: SatelliteComparePage,
    note: '灾前 / 灾后影像对照，用来看形变范围的推进。',
  },
  {
    key: 'weather',
    label: '气象分析',
    component: WeatherPage,
    note: '降雨、风力等驱动因子，与上面的风险评分同源。',
  },
  {
    key: 'analytics',
    label: '统计分析',
    component: AnalyticsPage,
    note: '跨区域、跨时段的长周期统计，用来回看趋势。',
  },
]
</script>