/**
 * 帮助中心 — /dashboard/help
 *
 * 功能概述:
 *   - 操作手册（按角色切换查看对应内容）
 *   - 常见问题 FAQ
 *   - API 文档（Swagger UI 链接）
 *   - 提交反馈 / 视频教程 / 联系我们
 *   - 事件状态机图（状态与可执行操作表）
 *
 * 版式：v8 扁平连续工作面（.v7page），细线分隔，不使用卡片嵌套。
 *
 * @author Cursor
 */

<script setup>
import { computed, ref } from "vue";
import {
  BookOpen,
  ExternalLink,
  HelpCircle,
  MessageSquare,
  Minus,
  Plus,
  ScrollText,
  Send,
  ShieldCheck,
  Terminal,
  Users,
  Video,
} from "lucide-vue-next";
import { getAuthUser } from "../../stores/auth";
import { dashboardApi } from "../../services/dashboardApi";

const operator = getAuthUser() ?? { name: "李晨曦", role: "admin" };

// ── 反馈表单 ──
const feedback = ref({ type: "question", subject: "", content: "", contact: "" });
const feedbackSending = ref(false);
const feedbackSuccess = ref(false);
const feedbackError = ref("");
const feedbackTicket = ref("");

async function submitFeedback() {
  if (!feedback.value.content.trim()) return;
  feedbackSending.value = true;
  feedbackError.value = "";
  try {
    const res = await dashboardApi.submitSupportFeedback({
      type: feedback.value.type,
      subject: feedback.value.subject,
      content: feedback.value.content,
      contact: feedback.value.contact,
    });
    feedbackTicket.value = res?.ticketId ?? "";
    feedbackSuccess.value = true;
    feedback.value = { type: "question", subject: "", content: "", contact: "" };
    setTimeout(() => { feedbackSuccess.value = false; }, 5000);
  } catch (e) {
    feedbackError.value = e?.message ?? "反馈提交失败";
  } finally {
    feedbackSending.value = false;
  }
}

// ── FAQ 展开 ──
const expandedFaq = ref(new Set([0, 4]));

function toggleFaq(i) {
  if (expandedFaq.value.has(i)) {
    expandedFaq.value.delete(i);
  } else {
    expandedFaq.value.add(i);
  }
}

// ── 手册目录 ──
const manuals = [
  {
    role: "admin",
    label: "管理员手册",
    icon: ShieldCheck,
    sections: [
      { title: "1. 用户与权限管理", items: ["创建用户", "分配角色", "配置菜单权限", "配置操作权限", "数据权限范围"] },
      { title: "2. 系统监控与告警", items: ["查看服务状态", "设置告警阈值", "处理告警"] },
      { title: "3. 审计日志", items: ["查询操作日志", "导出审计报告"] },
      { title: "4. 备份与恢复", items: ["执行备份", "恢复数据"] },
      { title: "5. AI 模型管理", items: ["上线新模型", "切换在线模型", "查看推理指标"] },
    ],
  },
  {
    role: "emergency_commander",
    label: "应急指挥官手册",
    icon: ScrollText,
    sections: [
      { title: "1. 预警发布", items: ["创建预警", "审批预警", "发布/解除预警"] },
      { title: "2. 应急事件处置", items: ["启动应急", "资源调度", "任务指派", "事件闭环"] },
      { title: "3. 预案管理", items: ["查看预案", "启动预案演练"] },
      { title: "4. 审批流", items: ["审批资源申请", "会签操作"] },
    ],
  },
  {
    role: "attendant",
    label: "值班员手册",
    icon: Users,
    sections: [
      { title: "1. 综合态势大屏", items: ["查看核心 KPI", "按角色切换视角", "下钻区域大屏"] },
      { title: "2. 人工确认工作台", items: ["认领任务", "确认/驳回灾害", "转派任务"] },
      { title: "3. 预警中心", items: ["查看预警列表", "订阅预警通知"] },
      { title: "4. 待办中心", items: ["处理待确认", "处理待审批", "跟踪任务"] },
    ],
  },
  {
    role: "expert",
    label: "专家手册",
    icon: BookOpen,
    sections: [
      { title: "1. AI 综合研判", items: ["查看融合评分", "理解可解释性推理", "给出专家意见"] },
      { title: "2. 灾损评估", items: ["评估受灾范围", "生成评估报告"] },
      { title: "3. 灾害预测", items: ["查看风险预测", "调整预测参数"] },
    ],
  },
];

// ── FAQ 列表 ──
const faqs = [
  {
    q: "如何发布一条预警？",
    a: "路径：预警与处置 → 预警中心 → 新建预警。首先需要在'灾害事件列表'中确认一个灾害点，然后在预警创建页选择该灾害点、设定预警等级（蓝/黄/橙/红）、选择发布范围和通知渠道，最后提交审批（橙/红色需审批）。",
  },
  {
    q: "橙色/红色预警需要哪些审批流？",
    a: "橙色预警：需经过应急指挥官（attendant 角色）审批 → 系统管理员审批。红色预警：需经过应急指挥官 → 首席专家 → 系统管理员三签会签。所有审批均可通过'审批中心'查看进度，超时未审批会自动升级。",
  },
  {
    q: "AI 发现的疑似事件如何处理？",
    a: "AI 推理结果会自动推送到'人工确认工作台'。值班员认领后进行二次确认：确认则进入灾害事件档案并可创建预警；驳回则注明原因后归档。所有操作自动留痕，可在审计日志中查询。",
  },
  {
    q: "如何添加新设备并接入数据？",
    a: "路径：数据与模型 → 设备管理 → 添加设备。填写设备基本信息（名称、类型、协议、位置坐标），保存后设备进入待认证状态。设备上报首次数据后自动完成认证。数据源接入在'数据源接入'页面配置。",
  },
  {
    q: "为什么收不到预警通知？",
    a: "检查以下三方面：①'通知模板管理'中对应灾种/等级/渠道的模板是否启用；②'通知渠道配置'中该渠道（短信/APP/邮件）是否配置并测试通过；③您的用户账号是否在预警发布范围内。",
  },
  {
    q: "如何申请数据权限？",
    a: "路径：数据与模型 → 数据资产目录。找到所需数据资源后点击'申请权限'，填写申请理由和数据范围，提交后由数据 Owner 审批。审批通过后可在有效期内访问该数据。",
  },
  {
    q: "OTA 固件升级失败如何处理？",
    a: "升级失败后设备会自动回滚到原固件。在'OTA 与边缘升级'页面查看失败详情：如果是网络问题等待重试；如果是固件包损坏重新上传包；如持续失败请联系设备厂商排查。",
  },
  {
    q: "如何导出历史灾害数据？",
    a: "路径：系统与统计 → 历史灾害库。使用筛选条件定位目标灾害记录后，点击'导出'按钮选择格式（Excel/CSV/PDF），系统会生成文件并发送下载链接。也可在统计分析页面按维度批量导出。",
  },
];

// ── 视频教程 ──
const videos = [
  { title: "系统快速入门（5分钟）", duration: "5:32" },
  { title: "预警发布完整流程", duration: "8:15" },
  { title: "应急事件处置实战", duration: "12:40" },
  { title: "AI 研判与人工确认", duration: "7:20" },
  { title: "资源调度指挥操作", duration: "6:50" },
  { title: "数据源接入配置", duration: "9:10" },
];

// ── API 示例 ──
const apis = [
  { method: "GET", path: "/api/v1/hazards", desc: "查询灾害事件列表" },
  { method: "POST", path: "/api/v1/warnings", desc: "创建预警" },
  { method: "GET", path: "/api/v1/ai/results", desc: "获取 AI 推理结果" },
  { method: "POST", path: "/api/v1/events/transition", desc: "推进事件状态" },
];

// 当前手册：默认定位到当前登录角色，可手动切换查看其他角色手册
const activeManualRole = ref(
  manuals.some((m) => m.role === operator.role) ? operator.role : manuals[0].role
);
const currentManual = computed(
  () => manuals.find((m) => m.role === activeManualRole.value) ?? manuals[0]
);

function selectManual(manual) {
  activeManualRole.value = manual.role;
}
</script>

<template>
  <div class="v7page help-page">
    <div class="stage" style="gap:12px">
      <!-- 页头 -->
      <div class="ph">
        <div>
          <h1>帮助中心</h1>
          <p>操作手册、常见问题、API 文档与事件状态说明　·　当前手册：{{ currentManual.label }}</p>
        </div>
        <div class="sp"></div>
        <span class="bd i">{{ currentManual.label }}</span>
      </div>

      <!-- 页内导航：纯文字页签 -->
      <nav class="hc-nav" aria-label="帮助中心导航">
        <a href="#manuals" class="hc-nav-item"><BookOpen :size="14" />操作手册</a>
        <a href="#faq" class="hc-nav-item"><HelpCircle :size="14" />常见问题</a>
        <a href="#state-machine" class="hc-nav-item"><ScrollText :size="14" />状态机</a>
        <a href="#api" class="hc-nav-item"><Terminal :size="14" />API 文档</a>
        <a href="#feedback" class="hc-nav-item"><MessageSquare :size="14" />提交反馈</a>
      </nav>

      <div class="hc-scroll">
        <div class="hc-body">
          <main class="hc-main">
            <!-- 操作手册 -->
            <section id="manuals" class="hc-section">
              <div class="hc-sec-head">
                <h2><BookOpen :size="15" />操作手册</h2>
                <span class="hc-sec-meta">按角色切换　·　{{ currentManual.sections.length }} 个章节</span>
              </div>

              <div class="hc-mtabs" role="tablist" aria-label="角色手册">
                <button
                  v-for="manual in manuals"
                  :key="manual.role"
                  type="button"
                  role="tab"
                  class="hc-mtab"
                  :class="{ on: manual.role === currentManual.role }"
                  :aria-selected="manual.role === currentManual.role"
                  @click="selectManual(manual)"
                >
                  <component :is="manual.icon" :size="14" />
                  {{ manual.label }}
                  <s>{{ manual.sections.length }}</s>
                </button>
              </div>

              <div class="hc-mrows">
                <div v-for="section in currentManual.sections" :key="section.title" class="hc-mrow">
                  <div class="hc-mrow-title">{{ section.title }}</div>
                  <ul class="hc-mrow-items">
                    <li v-for="item in section.items" :key="item">{{ item }}</li>
                  </ul>
                </div>
              </div>
            </section>

            <!-- 常见问题 -->
            <section id="faq" class="hc-section">
              <div class="hc-sec-head">
                <h2><HelpCircle :size="15" />常见问题</h2>
                <span class="hc-sec-meta">{{ faqs.length }} 条</span>
              </div>
              <div class="hc-faq">
                <div
                  v-for="(faq, i) in faqs"
                  :key="i"
                  class="hc-faq-item"
                  :class="{ open: expandedFaq.has(i) }"
                >
                  <button
                    type="button"
                    class="hc-faq-q"
                    :aria-expanded="expandedFaq.has(i)"
                    @click="toggleFaq(i)"
                  >
                    <span class="hc-faq-idx">{{ String(i + 1).padStart(2, "0") }}</span>
                    <span class="hc-faq-text">{{ faq.q }}</span>
                    <component :is="expandedFaq.has(i) ? Minus : Plus" :size="15" />
                  </button>
                  <p v-if="expandedFaq.has(i)" class="hc-faq-a">{{ faq.a }}</p>
                </div>
              </div>
            </section>

            <!-- 事件状态机 -->
            <section id="state-machine" class="hc-section">
              <div class="hc-sec-head">
                <h2><ScrollText :size="15" />事件状态机</h2>
                <span class="hc-sec-meta">7 个统一状态　·　与后端 EventState 一致</span>
              </div>
              <div class="hc-state" role="table" aria-label="统一事件状态与可执行操作">
                <div class="hc-state-row head" role="row">
                  <span role="columnheader">状态</span>
                  <span role="columnheader">说明</span>
                  <span role="columnheader">可执行操作</span>
                </div>
                <div v-for="s in stateRows" :key="s.state" class="hc-state-row" role="row">
                  <span class="hc-state-name" role="cell">
                    <i :style="{ background: s.color }"></i>{{ s.state }}
                  </span>
                  <span class="hc-state-desc" role="cell">{{ s.desc }}</span>
                  <span class="hc-state-ops" role="cell">{{ s.ops }}</span>
                </div>
              </div>
            </section>

            <!-- API 文档 -->
            <section id="api" class="hc-section">
              <div class="hc-sec-head">
                <h2><Terminal :size="15" />API 文档</h2>
                <a href="/swagger-ui.html" target="_blank" rel="noopener" class="hc-swagger">
                  <ExternalLink :size="13" />
                  打开 Swagger UI
                </a>
              </div>
              <div class="hc-api">
                <div v-for="api in apis" :key="api.path" class="hc-api-row">
                  <span class="hc-method" :class="api.method.toLowerCase()">{{ api.method }}</span>
                  <code>{{ api.path }}</code>
                  <span class="hc-api-desc">{{ api.desc }}</span>
                </div>
              </div>
            </section>
          </main>

          <aside class="hc-rail">
            <!-- 视频教程 -->
            <section class="hc-block">
              <h3 class="hc-block-title"><Video :size="14" />视频教程</h3>
              <div class="hc-videos">
                <div v-for="(v, i) in videos" :key="v.title" class="hc-video">
                  <span class="hc-video-idx">{{ String(i + 1).padStart(2, "0") }}</span>
                  <span class="hc-video-title">{{ v.title }}</span>
                  <span class="hc-video-dur">{{ v.duration }}</span>
                </div>
              </div>
            </section>

            <!-- 提交反馈 -->
            <section id="feedback" class="hc-block">
              <h3 class="hc-block-title"><MessageSquare :size="14" />提交反馈</h3>
              <div v-if="feedbackSuccess" class="hc-feedback-ok">
                <b>反馈已受理</b>
                <span v-if="feedbackTicket">受理号 <code>{{ feedbackTicket }}</code></span>
                <small>管理员可在「日志审计」中按支持模块查询</small>
              </div>
              <form v-else class="hc-form" @submit.prevent="submitFeedback">
                <div class="hc-field">
                  <label for="hc-fb-type">类型</label>
                  <select id="hc-fb-type" v-model="feedback.type" class="hc-input">
                    <option value="question">问题咨询</option>
                    <option value="bug">Bug 反馈</option>
                    <option value="suggestion">功能建议</option>
                    <option value="other">其他</option>
                  </select>
                </div>
                <div class="hc-field">
                  <label for="hc-fb-subject">主题</label>
                  <input
                    id="hc-fb-subject"
                    v-model="feedback.subject"
                    class="hc-input"
                    placeholder="简要描述问题"
                    maxlength="60"
                  />
                </div>
                <div class="hc-field">
                  <label for="hc-fb-content">详细描述 <span class="hc-req">*</span></label>
                  <textarea
                    id="hc-fb-content"
                    v-model="feedback.content"
                    class="hc-input hc-textarea"
                    placeholder="请详细描述您遇到的问题或建议…"
                    rows="4"
                    required
                  />
                </div>
                <div class="hc-field">
                  <label for="hc-fb-contact">联系方式（可选）</label>
                  <input id="hc-fb-contact" v-model="feedback.contact" class="hc-input" placeholder="手机号或邮箱" />
                </div>
                <p v-if="feedbackError" class="hc-form-err">提交失败：{{ feedbackError }}</p>
                <button type="submit" class="hc-submit" :disabled="feedbackSending || !feedback.content.trim()">
                  <Send :size="14" />
                  {{ feedbackSending ? "提交中…" : "提交反馈" }}
                </button>
              </form>
            </section>

            <!-- 联系我们 -->
            <section class="hc-block">
              <h3 class="hc-block-title"><Users :size="14" />联系我们</h3>
              <div class="hc-contact">
                <div class="hc-contact-row">
                  <span>技术支持</span>
                  <span>support@disasterguard.cn</span>
                </div>
                <div class="hc-contact-row">
                  <span>应急热线</span>
                  <span>400-888-0000</span>
                </div>
                <div class="hc-contact-row">
                  <span>工作时间</span>
                  <span>7×24 小时</span>
                </div>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
// 状态机说明：与后端 EventState 的 7 个状态一一对应（真源 EventStateMachineConfig.java），
// 「可执行操作」列对应 16 条流转里从该状态出发的 trigger；不要在这里另造状态。
const stateRows = [
  { state: "已发现", color: "#6f9e7f", desc: "AI 自动识别或人工上报，等待认领", ops: "认领 / 直接确认 / 标记误报" },
  { state: "确认中", color: "#cbaa76", desc: "已认领，等待复核签认", ops: "确认 / 驳回 / 标记误报" },
  { state: "已确认", color: "#638fc2", desc: "复核通过，待发布预警或升级应急", ops: "发布预警 / 升级应急 / 标记误报" },
  { state: "预警发布", color: "#d88561", desc: "预警已发布，等待处置", ops: "升级应急 / 解除关闭" },
  { state: "应急处置", color: "#e06060", desc: "应急处置进行中", ops: "关闭" },
  { state: "已关闭", color: "#9aab9f", desc: "处置完成 / 误报 / 自动解除", ops: "重开" },
  { state: "已驳回", color: "#76847a", desc: "复核不予立项", ops: "重开（重新进入确认）" },
];
</script>

<style scoped>
/* ── 页内导航：细线页签，不使用胶囊按钮 ── */
.hc-nav {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
  scrollbar-width: none;
}

.hc-nav::-webkit-scrollbar {
  display: none;
}

.hc-nav-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 11px 9px;
  margin-bottom: -1px;
  border-bottom: 2px solid transparent;
  font-size: 12.5px;
  color: var(--ink3);
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.15s, border-color 0.15s;
}

.hc-nav-item:first-child {
  padding-left: 2px;
}

.hc-nav-item:hover {
  color: var(--ink);
  border-bottom-color: var(--line2);
}

/* ── 滚动区与两栏布局 ── */
.hc-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scroll-behavior: smooth;
  scrollbar-color: var(--line2) transparent;
  padding-right: 4px;
}

.hc-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  align-items: start;
}

.hc-main {
  min-width: 0;
  padding-right: 24px;
}

.hc-rail {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 24px;
  border-left: 1px solid var(--line);
  padding-left: 22px;
}

/* ── 章节：只用细线分隔，不做外层卡片 ── */
.hc-section {
  padding: 16px 0 20px;
  border-bottom: 1px solid var(--line);
  scroll-margin-top: 8px;
}

.hc-section:first-child {
  padding-top: 2px;
}

.hc-section:last-child {
  border-bottom: none;
  padding-bottom: 4px;
}

.hc-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
  margin-bottom: 8px;
}

.hc-sec-head h2 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
  letter-spacing: 0.02em;
}

.hc-sec-head h2 svg {
  color: var(--ink3);
}

.hc-sec-meta {
  font-size: 11.5px;
  color: var(--ink4);
  white-space: nowrap;
}

/* ── 操作手册：角色页签 + 细线目录行 ── */
.hc-mtabs {
  display: flex;
  align-items: center;
  gap: 0;
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
  scrollbar-width: none;
}

.hc-mtabs::-webkit-scrollbar {
  display: none;
}

.hc-mtab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  margin-bottom: -1px;
  border: none;
  border-bottom: 2px solid transparent;
  background: none;
  font-family: inherit;
  font-size: 12.5px;
  color: var(--ink3);
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.15s, border-color 0.15s;
}

.hc-mtab:first-child {
  padding-left: 2px;
}

.hc-mtab:hover {
  color: var(--ink);
}

.hc-mtab s {
  font-size: 11px;
  color: var(--ink4);
  text-decoration: none;
}

.hc-mtab.on {
  color: var(--green2);
  border-bottom-color: var(--green2);
}

.hc-mrows {
  display: flex;
  flex-direction: column;
}

.hc-mrow {
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
}

.hc-mrow:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.hc-mrow-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
  line-height: 1.6;
}

.hc-mrow-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  row-gap: 4px;
  font-size: 12.5px;
  color: var(--ink2);
  line-height: 1.6;
}

.hc-mrow-items li {
  display: inline-flex;
  align-items: center;
}

.hc-mrow-items li + li::before {
  content: "·";
  margin: 0 9px;
  color: var(--ink4);
}

/* ── FAQ：手风琴行，无独立盒框 ── */
.hc-faq {
  display: flex;
  flex-direction: column;
}

.hc-faq-item {
  border-bottom: 1px solid var(--line);
}

.hc-faq-item:last-child {
  border-bottom: none;
}

.hc-faq-q {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 2px;
  background: none;
  border: none;
  font-family: inherit;
  font-size: 12.8px;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}

.hc-faq-idx {
  flex: none;
  width: 20px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--ink4);
}

.hc-faq-text {
  flex: 1;
  min-width: 0;
  font-weight: 500;
  transition: color 0.15s;
}

.hc-faq-q:hover .hc-faq-text {
  color: var(--green2);
}

.hc-faq-q svg {
  flex: none;
  color: var(--ink3);
}

.hc-faq-item.open .hc-faq-q svg {
  color: var(--green2);
}

.hc-faq-a {
  margin: 0;
  padding: 0 24px 14px 30px;
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--ink2);
}

/* ── 事件状态机：扁平表格 ── */
.hc-state {
  display: flex;
  flex-direction: column;
  font-size: 12.5px;
}

.hc-state-row {
  display: grid;
  grid-template-columns: 104px minmax(0, 1.2fr) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
  padding: 9px 2px;
  border-bottom: 1px solid var(--line);
}

.hc-state-row:last-child {
  border-bottom: none;
}

.hc-state-row.head {
  padding-top: 4px;
  padding-bottom: 7px;
  font-size: 11px;
  color: var(--ink4);
  letter-spacing: 0.04em;
  border-bottom-color: var(--line2);
}

.hc-state-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
  color: var(--ink);
}

.hc-state-name i {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.hc-state-desc {
  color: var(--ink2);
  line-height: 1.6;
}

.hc-state-ops {
  color: var(--ink2);
  line-height: 1.6;
}

/* ── API 文档：细线行 ── */
.hc-api {
  display: flex;
  flex-direction: column;
}

.hc-api-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 150px;
  gap: 12px;
  align-items: center;
  padding: 9px 2px;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
}

.hc-api-row:last-child {
  border-bottom: none;
}

.hc-method {
  display: inline-flex;
  justify-content: center;
  padding: 2px 0;
  border-radius: 3px;
  font-family: var(--mono);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
}

.hc-method.get {
  color: var(--v8-accent);
  background: var(--v8-tint);
}

.hc-method.post {
  color: var(--v8-blue-ink);
  background: var(--v8-blue-soft);
}

.hc-api-row code {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.hc-api-desc {
  font-size: 12px;
  color: var(--ink3);
  text-align: right;
}

.hc-swagger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--raised);
  font-size: 12px;
  color: var(--ink2);
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.15s, border-color 0.15s;
}

.hc-swagger:hover {
  color: var(--ink);
  border-color: var(--green2);
}

/* ── 右侧栏：细线分块，不做卡片 ── */
.hc-block {
  min-width: 0;
}

.hc-block-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 9px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink3);
  letter-spacing: 0.04em;
}

.hc-block-title svg {
  color: var(--ink4);
}

/* 视频教程 */
.hc-videos {
  display: flex;
  flex-direction: column;
}

.hc-video {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
}

.hc-video:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.hc-video-idx {
  flex: none;
  width: 18px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--ink4);
}

.hc-video-title {
  flex: 1;
  min-width: 0;
  color: var(--ink2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hc-video-dur {
  flex: none;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--ink4);
}

/* 提交反馈 */
.hc-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hc-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.hc-field label {
  font-size: 11.5px;
  color: var(--ink3);
}

.hc-req {
  color: var(--red-ink);
}

.hc-input {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--line2);
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.15s;
}

.hc-textarea {
  height: auto;
  padding: 7px 9px;
  min-height: 78px;
  line-height: 1.6;
  resize: vertical;
}

.hc-input::placeholder {
  color: var(--ink4);
}

.hc-input:focus {
  border-color: var(--green2);
}

.hc-form-err {
  margin: 0;
  font-size: 12px;
  color: var(--red-ink);
}

.hc-submit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 32px;
  border: none;
  border-radius: 4px;
  background: var(--green2);
  color: var(--green-ink);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s;
}

.hc-submit:hover:not(:disabled) {
  opacity: 0.88;
}

.hc-submit:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.hc-feedback-ok {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-left: 2px solid var(--green2);
  background: var(--green-tint);
  font-size: 12.5px;
  color: var(--ink);
}

.hc-feedback-ok b {
  font-weight: 600;
  color: var(--green2);
}

.hc-feedback-ok code {
  font-family: var(--mono);
  font-size: 12px;
}

.hc-feedback-ok small {
  font-size: 11.5px;
  color: var(--ink3);
}

/* 联系我们 */
.hc-contact {
  display: flex;
  flex-direction: column;
}

.hc-contact-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
}

.hc-contact-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.hc-contact-row span:first-child {
  color: var(--ink3);
  flex: none;
}

.hc-contact-row span:last-child {
  color: var(--ink);
  text-align: right;
  word-break: break-all;
}

/* ── 响应式 ── */
@media (width <= 980px) {
  .hc-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .hc-main {
    padding-right: 0;
  }

  .hc-rail {
    margin-top: 6px;
    padding: 20px 0 0;
    border-left: none;
    border-top: 1px solid var(--line);
  }
}

@media (width <= 640px) {
  .hc-mrow {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .hc-state-row {
    grid-template-columns: 92px minmax(0, 1fr);
  }

  .hc-state-row > :last-child {
    grid-column: 1 / -1;
  }

  .hc-api-row {
    grid-template-columns: 52px minmax(0, 1fr);
  }

  .hc-api-desc {
    grid-column: 2;
    text-align: left;
  }
}
</style>