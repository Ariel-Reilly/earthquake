#!/usr/bin/env node
/**
 * UI 文案审计 / 门禁：找出页面里「靠文字解释自己」的地方。
 *
 * 背景：平台要求「砍掉标语、提示文字和次要标签；一个页面非得靠这些东西才看得懂，
 * 就去改布局」。凭印象改会漏、会误删，所以先量化再决策。
 *
 * 两种运行方式：
 *   报告模式（默认，退出码 0）   node scripts/audit/audit-ui-copy.mjs [--top N] [--json]
 *   门禁模式（高危命中退出 1）   node scripts/audit/audit-ui-copy.mjs --gate
 *
 * 分类：
 *   eyebrow        装饰性英文 eyebrow / kicker / overline —— 高危，默认阻断
 *   section-desc   <h2> 后紧跟的静态说明 <p>，或 hero/section/登录弹窗里的说明段 —— 高危，默认阻断
 *   empty-hint-row 删字后只剩图标的空 <li> / 空提示 <p>（上一轮真实遗留缺陷）—— 高危，默认阻断
 *   slogan         理念/口号式用词（赋能、打造、一体化…）—— 建议
 *   hint           解释性用词（提示、注意、说明、请先…）—— 建议
 *   secondary-label 次要标签 class（label/tag/chip/badge/desc/subtitle…）—— 建议
 *   long-copy      长句静态文案 —— 建议
 *   impl-detail    后端实现细节（Java 注解/表名/API 路径/版本号…）—— 建议
 *
 * 判定是启发式的，报告只是**建议**；最终哪些能删，看它是否承担功能
 * （例如「备用码刷新后不再展示」删了会让用户丢码，属于必须保留的功能性警告）。
 *
 * 豁免：scripts/audit/copy-allowlist.json 里按文件 + 文本片段登记，必须写 reason；
 * 门禁同时校验豁免条目是否失效（改文案后没删豁免 → 同样阻断，防止豁免腐烂）。
 *
 * 扫描范围：.vue 的 <template> 段（跳过 script/style/注释）。
 * 只统计**纯静态文本**（含 {{ }} 的是动态内容，不算文案噪音）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(REPO_ROOT, 'frontend/src');
const ALLOWLIST_PATH = path.join(REPO_ROOT, 'scripts/audit/copy-allowlist.json');

const argTop = (() => {
  const idx = process.argv.indexOf('--top');
  return idx > 0 ? Number(process.argv[idx + 1]) || 40 : 40;
})();
const AS_JSON = process.argv.includes('--json');
const GATE = process.argv.includes('--gate');

/** 高危分类：--gate 模式下阻断。 */
const BLOCKING = new Set(['eyebrow', 'section-desc', 'empty-hint-row']);

/** 提示语特征词：出现这些基本可以认定是"在解释自己"。 */
const HINT_WORDS = ['提示', '注意', '说明', '目前', '暂未', '暂不', '请先', '仅支持', '需', '将会', '无法'];
/** 品牌/理念类词：多出现在标题区，属于标语。 */
const SLOGAN_WORDS = ['赋能', '打造', '构建', '助力', '引领', '一体化', '全方位', '智慧', '平台'];
/** 承载次要标签的 class 片段。 */
const LABEL_CLASS = /class="[^"]*\b(eyebrow|label|tag|chip|badge|kicker|overline|footnote|hint|tip|desc|subtitle)\b[^"]*"/;
/** 装饰性 eyebrow / kicker / overline。 */
const EYEBROW_CLASS = /class="[^"]*\b(eyebrow|kicker|overline)\b[^"]*"/;
const EYEBROW_CLASS_G = new RegExp(EYEBROW_CLASS.source, 'g');
/** 页级说明段的 class 片段（hero / section / 登录弹窗 / 空态副标题）。 */
const SECTION_DESC_CLASS =
  /class="[^"]*\b(hero-desc|dark-desc|section-desc|mega-story-desc|login-subtitle|cta-hint|dfp-subtitle|page-desc|section-subtitle|hero-subtitle)\b[^"]*"/;
/** 后端实现细节特征。 */
const IMPL_TOKENS = [
  /@OperationLog/,
  /\blogin_log\b/,
  /\bOperationLogArchiver\b/,
  /\bROLE_PERMISSION_MAP\b/,
  /\/api\//,
  /\bPostgreSQL\b/i,
  /\bTDengine\b/i,
  /\bMQTT\b/i,
  /\bv1\.\d+\.\d+/,
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith('.vue')) out.push(p);
  }
  return out;
}

/** 取出 <template> 段落及其在文件中的起始行号。 */
function templateSection(src) {
  const match = src.match(/<template>([\s\S]*)<\/template>/);
  if (!match) return null;
  const startIndex = src.indexOf('<template>') + '<template>'.length;
  const startLine = src.slice(0, startIndex).split('\n').length;
  return { body: match[1], startLine };
}

/** 注释替换为等长空白（保留换行），避免正则误命中注释里的示例文本。 */
function blankComments(tpl) {
  return tpl.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

const lineOf = (tpl, index) => tpl.slice(0, index).split('\n').length;

/** 去掉标签后是否还有可见文本（中文/字母/数字）。 */
function visibleText(inner) {
  return inner.replace(/<[^>]*>/g, '').replace(/\s|&nbsp;/g, '').trim();
}

/**
 * 把模板切成 tag / text 两种 token（正确处理引号里的 `>`，例如 `@click="x => y"`）。
 * 用于捕获跨行文本节点 —— 单行正则抓不到 `chart-hint` 那类多行静态文案。
 */
function tokenizeTemplate(tpl) {
  const tokens = [];
  let i = 0;
  let textStart = 0;
  const pushText = (end) => {
    if (end > textStart) tokens.push({ type: 'text', content: tpl.slice(textStart, end), index: textStart });
  };
  while (i < tpl.length) {
    if (tpl[i] !== '<') {
      i++;
      continue;
    }
    pushText(i);
    let j = i + 1;
    let quote = null;
    while (j < tpl.length) {
      const c = tpl[j];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        break;
      }
      j++;
    }
    const end = j < tpl.length ? j + 1 : tpl.length;
    tokens.push({ type: 'tag', content: tpl.slice(i, end), index: i });
    i = end;
    textStart = end;
  }
  pushText(tpl.length);
  return tokens;
}

function score(text, line) {
  const len = text.length;
  let s = len >= 40 ? 3 : len >= 25 ? 2 : len >= 15 ? 1 : 0;
  if (HINT_WORDS.some((w) => text.includes(w))) s += 2;
  if (SLOGAN_WORDS.some((w) => text.includes(w))) s += 2;
  if (LABEL_CLASS.test(line)) s += 1;
  return s;
}

function categorize(text, line) {
  if (SLOGAN_WORDS.some((w) => text.includes(w))) return 'slogan';
  if (IMPL_TOKENS.some((re) => re.test(text))) return 'impl-detail';
  if (HINT_WORDS.some((w) => text.includes(w))) return 'hint';
  if (LABEL_CLASS.test(line)) return 'secondary-label';
  return 'long-copy';
}

const findings = [];

for (const file of walk(SRC)) {
  const raw = fs.readFileSync(file, 'utf8');
  const tpl = templateSection(raw);
  if (!tpl) continue;
  const body = tpl.body;
  const clean = blankComments(body);
  const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');

  const add = (index, text, category, extra = {}) => {
    findings.push({
      file: rel,
      line: tpl.startLine + lineOf(clean, index) - 1,
      text: text.replace(/\s+/g, ' ').trim(),
      category,
      ...extra,
    });
  };

  // 1) eyebrow / kicker / overline：标签内的静态文本
  for (const m of clean.matchAll(EYEBROW_CLASS_G)) {
    const tagEnd = clean.indexOf('>', m.index);
    if (tagEnd < 0) continue;
    const tagEndsSelf = clean[tagEnd - 1] === '/';
    if (tagEndsSelf) continue;
    const textEnd = clean.indexOf('<', tagEnd + 1);
    if (textEnd < 0) continue;
    const text = clean.slice(tagEnd + 1, textEnd);
    if (!text.trim() || text.includes('{{')) continue;
    add(m.index, text, 'eyebrow');
  }

  // 1b) 组件 prop 形式的装饰 eyebrow（<FormModal eyebrow="REJECT APPLICATION">）
  for (const m of clean.matchAll(/(?:^|\s)(?:eyebrow|kicker|overline)="([^"]*)"/g)) {
    const text = m[1].trim();
    if (!text || text.includes('{{') || /^[:.]/.test(text)) continue;
    add(m.index + 1, text, 'eyebrow');
  }

  // 2) <h2> 后紧跟静态说明 <p>
  for (const m of clean.matchAll(/(<h2\b[^>]*>[\s\S]*?<\/h2>)\s*(<p\b[^>]*>)([\s\S]*?)<\/p>/g)) {
    const inner = m[3];
    if (inner.includes('{{') || inner.includes('<')) continue;
    if (!visibleText(inner) || !/[\u4e00-\u9fa5]/.test(inner)) continue;
    const pIndex = m.index + m[0].indexOf('<p');
    add(pIndex, inner, 'section-desc');
  }

  // 3) 页级说明段（class 命中 hero-desc / login-subtitle / cta-hint …）
  for (const m of clean.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
    if (!SECTION_DESC_CLASS.test(`class="${m[1]}"`)) continue;
    const inner = m[2];
    if (inner.includes('{{') || inner.includes('<')) continue;
    if (visibleText(inner).length < 4) continue;
    add(m.index, inner, 'section-desc');
  }

  // 4) 空提示行：只剩图标、没有文字的 <li> / <p class="hint|tip">（上一轮删文案留下的空壳）
  for (const m of clean.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)) {
    const inner = m[1];
    if (inner.includes('{{')) continue;
    if (visibleText(inner) === '') add(m.index, '<li> 内只剩图标，无可见文本', 'empty-hint-row');
  }
  for (const m of clean.matchAll(/<p\b[^>]*class="[^"]*\b(hint|tip)\b[^"]*"[^>]*>([\s\S]*?)<\/p>/g)) {
    const inner = m[2];
    if (inner.includes('{{')) continue;
    if (visibleText(inner) === '') add(m.index, '<p> 内只剩图标，无可见文本', 'empty-hint-row');
  }

  // 5) 启发式静态文案（含注释外的行内文本）
  const lines = clean.split('\n');
  lines.forEach((line, i) => {
    if (/^\s*<!--/.test(line)) return;
    for (const m of line.matchAll(/>([^<>{}]*[\u4e00-\u9fa5][^<>{}]*)</g)) {
      const text = m[1].replace(/\s+/g, ' ').trim();
      if (!text || text.length < 6) continue;
      if (text.includes('{{')) continue;
      const s = score(text, line);
      if (s < 2) continue;
      findings.push({
        file: rel,
        line: tpl.startLine + i,
        text,
        category: categorize(text, line),
        score: s,
      });
    }
  });

  // 6) 跨行 / 混合文本节点（单行启发式会漏：chart-hint 那类多行说明；
  //    含 {{ }} 但仍有大段静态解释的节点也计入 —— 只拿掉插值看剩下的静态字）
  let lastTag = '';
  for (const token of tokenizeTemplate(clean)) {
    if (token.type === 'tag') {
      lastTag = token.content;
      continue;
    }
    const content = token.content;
    if (!content.trim()) continue;
    const dynamic = content.includes('{{');
    const staticText = content.replace(/\{\{[\s\S]*?\}\}/g, ' ').replace(/\s+/g, ' ').trim();
    if (!/[\u4e00-\u9fa5]/.test(staticText)) continue;
    if (!dynamic && staticText.length < 12) continue;
    if (dynamic && staticText.length < 8) continue;
    const s = score(staticText, lastTag);
    if (s < 2) continue;
    const leading = content.match(/^\s*/)[0];
    const lineOffset = (leading.match(/\n/g) ?? []).length;
    findings.push({
      file: rel,
      line: tpl.startLine + lineOf(clean, token.index) + lineOffset - 1,
      text: content.replace(/\s+/g, ' ').trim(),
      category: categorize(staticText, lastTag),
      score: s,
      multiline: true,
      mixed: dynamic,
    });
  }

  // 7) 组件 prop 里的说明文字（如 <SkeletonSlowHint message="研判较慢，可先查看…">）。
  //    只扫 message/hint/desc/description/subtitle 这类「说明性 prop」（含 :message 绑定里的中文串）；
  //    placeholder / title / aria-label 属功能性可访问文案，不计。
  for (const m of clean.matchAll(/(?:^|\s)(:?)(message|hint|desc|description|subtitle)\s*=\s*"([^"]*)"/g)) {
    const text = m[3].trim();
    if (!text || !/[\u4e00-\u9fa5]/.test(text)) continue;
    const s = score(text, '');
    if (s < 2) continue;
    add(m.index + 1, text, categorize(text, ''), { attr: true, score: s });
  }
}

// 去重：同一文件同一文本只留一条（优先保留高危分类），避免 h2 规则与 class 规则重复计数
const seen = new Map();
for (const f of findings) {
  const key = `${f.file}::${f.text}`;
  const prev = seen.get(key);
  if (!prev || (BLOCKING.has(f.category) && !BLOCKING.has(prev.category))) seen.set(key, f);
}
let unique = [...seen.values()];

// 豁免表
let allowlist = [];
if (fs.existsSync(ALLOWLIST_PATH)) {
  const rawList = JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf8'));
  if (!Array.isArray(rawList)) throw new Error('copy-allowlist.json 必须是数组');
  allowlist = rawList;
}
const used = new Set();
for (const f of unique) {
  const idx = allowlist.findIndex((a, i) => {
    if (used.has(i)) return false;
    if (a.file !== f.file) return false;
    if (!a.match) return false;
    try {
      return f.text.includes(a.match) || new RegExp(a.match).test(f.text);
    } catch {
      return f.text.includes(a.match);
    }
  });
  if (idx >= 0) {
    used.add(idx);
    f.allowlisted = true;
    f.allowReason = allowlist[idx].reason;
  }
}
const stale = allowlist.filter((_, i) => !used.has(i));

unique.sort((a, b) => {
  const rank = (f) => (BLOCKING.has(f.category) ? 0 : 1);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  return (b.score ?? 0) - (a.score ?? 0) || b.text.length - a.text.length;
});

const blocked = unique.filter((f) => BLOCKING.has(f.category) && !f.allowlisted);
const advisory = unique.filter((f) => !BLOCKING.has(f.category));
const byCategory = {};
for (const f of unique) byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
const byFile = new Map();
for (const f of unique) byFile.set(f.file, (byFile.get(f.file) ?? 0) + 1);

if (AS_JSON) {
  console.log(
    JSON.stringify(
      {
        scanned: walk(SRC).length,
        findings: unique.map((f) => ({
          file: f.file,
          line: f.line,
          text: f.text,
          category: f.category,
          score: f.score ?? null,
          allowlisted: Boolean(f.allowlisted),
          allowReason: f.allowReason ?? null,
        })),
        summary: { total: unique.length, blocked: blocked.length, advisory: advisory.length, byCategory },
        allowlist: {
          total: allowlist.length,
          stale: stale.map((a) => ({ file: a.file, match: a.match, reason: a.reason })),
        },
      },
      null,
      2
    )
  );
  process.exit(GATE && (blocked.length > 0 || stale.length > 0) ? 1 : 0);
}

console.log(`扫描 ${walk(SRC).length} 个 .vue，命中 ${unique.length} 处可疑文案`);
console.log(`  高危（--gate 阻断）= ${blocked.length}；建议（仅报告）= ${advisory.length}`);
console.log(`  分类：${Object.entries(byCategory).map(([k, v]) => `${k}=${v}`).join('  ') || '—'}\n`);

if (blocked.length) {
  console.log('━━ 高危命中（删掉或改布局，不要加解释） ━━');
  for (const f of blocked) console.log(`  [${f.category}] ${f.file}:${f.line}\n      ${f.text.slice(0, 110)}`);
  console.log('');
}
if (advisory.length) {
  console.log(`━━ 建议复核（按噪音分排序，仅列前 ${argTop} 条） ━━`);
  for (const f of advisory.slice(0, argTop)) {
    console.log(`  [${f.score}] ${f.file}:${f.line}  (${f.category})`);
    console.log(`      ${f.text.length > 90 ? f.text.slice(0, 90) + '…' : f.text}`);
  }
  console.log('');
}

console.log('按文件聚合（前 15）:');
[...byFile.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 15)
  .forEach(([file, count]) => console.log(`  ${String(count).padStart(3)}  ${file}`));

console.log(`\n豁免表：${allowlist.length} 条，命中 ${used.size} 条，失效 ${stale.length} 条`);
for (const s of stale) console.log(`  ! 失效豁免：${s.file} :: ${s.match}（${s.reason}）`);

if (GATE) {
  const failed = blocked.length > 0 || stale.length > 0;
  console.log(failed ? '\n❌ 文案门禁失败' : '\n✅ 文案门禁通过');
  if (stale.length > 0) console.log('  失效豁免会掩盖回归：请更新文案或删除对应条目');
  if (blocked.length > 0) {
    console.log('  高危项处理：删除 / 并入 label / 改成图例·结构化布局 / 转 aria-label，');
    console.log('  确有功能必要性时写进 scripts/audit/copy-allowlist.json 并给 reason。');
  }
  process.exit(failed ? 1 : 0);
}
