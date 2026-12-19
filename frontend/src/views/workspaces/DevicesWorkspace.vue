<template>
  <WorkspaceTabs :tabs="tabs" aria-label="设备工作区" />
</template>

<script setup>
/**
 * 设备工作区（2026-12-17）
 *
 * 原来「设备管理」和「OTA 升级」是两个独立菜单、两个独立整页，
 * 但 OTA 本来就是设备台账上的批量动作——从台账挑设备、发升级、看进度，
 * 拆成两页等于让人在两个界面之间来回搬上下文。
 * 现在合成一个工作区：台账 / OTA 升级在同一屏切换，路由仍然各自可达。
 */
import WorkspaceTabs from '../../components/layout/WorkspaceTabs.vue'
import DevicesPage from '../device/DevicesPage.vue'
import OtaManagePage from '../device/OtaManagePage.vue'

const tabs = [
  { key: 'list', label: '设备台账', component: DevicesPage },
  {
    key: 'ota',
    label: 'OTA 升级',
    component: OtaManagePage,
    note: '固件版本、升级批次与回滚都在这里处理，不用退回菜单另开一页。',
  },
]
</script>