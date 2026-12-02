/**
 * UI 文案审计：找出页面里「靠文字解释自己」的地方。
 *
 * 背景：平台要求「砍掉标语、提示文字和次要标签；一个页面非得靠这些东西才看得懂，
 * 就去改布局」。但凭印象改会漏、会误删，所以先量化再决策。
 *
 * 判定是启发式的，输出**建议**而非结论 —— 最终哪些能删，要看它是否承担功能
 * （例如「备用码刷新后不再展示」删了会让用户丢码，属于必须保留的功能性警告）。
 *
 * 扫描范围：.vue 的 <template> 段（跳过 script/style/注释）。
 * 只统计**纯静态中文文本**（含 {{ }} 的是动态内容，不算文案噪音）。
 *
 * 用法：node scripts/audit/audit-ui-copy.mjs [--top N]
 * 退出码：始终 0（这是报告工具，不作门禁）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(REPO_ROOT, 'frontend/src');

const argTop = (() => {
  const idx = process.argv.indexOf('--top');
  return idx > 0 ? Number(process.argv[idx + 1]) || 40 : 40;
})();

/** 提示语特征词：出现这些基本可以认定是"在解释自己"。 */
const HINT_WORDS = ['提示', '注意', '说明', '目前', '暂未', '暂不', '请先', '仅支持', '需', '将会', '无法'];
/** 品牌/理念类词：多出现在标题区，属于标语。 */
const SLOGAN_WORDS = ['赋能', '打造', '构建', '助力', '引领', '一体化', '全方位', '智慧', '平台'];
/** 承载次要标签的 class 片段。 */
const LABEL_CLASS = /class="[^"]*\b(eyebrow|label|tag|chip|badge|kicker|overline|footnote|hint|tip|desc|subtitle)\b[^"]*"/;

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

function score(text, line) {
  const len = text.length;
  let s = len >= 40 ? 3 : len >= 25 ? 2 : len >= 15 ? 1 : 0;
  if (HINT_WORDS.some((w) => text.includes(w))) s += 2;
  if (SLOGAN_WORDS.some((w) => text.includes(w))) s += 2;
  if (LABEL_CLASS.test(line)) s += 1;
  return s;
}

const findings = [];

for (const file of walk(SRC)) {
  const raw = fs.readFileSync(file, 'utf8');
  const tpl = templateSection(raw);
  if (!tpl) continue;
  const lines = tpl.body.split('\n');

  lines.forEach((line, i) => {
    // 跳过注释行
    if (/^\s*<!--/.test(line)) return;
    // 文本节点：>...< 之间，且含中文、不含插值
    for (const m of line.matchAll(/>([^<>{}]*[\u4e00-\u9fa5][^<>{}]*)</g)) {
      const text = m[1].replace(/\s+/g, ' ').trim();
      if (!text || text.length < 6) continue;
      if (text.includes('{{')) continue;
      const s = score(text, line);
      if (s < 2) continue;
      findings.push({
        file: path.relative(REPO_ROOT, file).replace(/\\/g, '/'),
        line: tpl.startLine + i,
        text,
        score: s,
        len: text.length,
        flagged: LABEL_CLASS.test(line) ? 'label-class' : '',
      });
    }
  });
}

findings.sort((a, b) => b.score - a.score || b.len - a.len);

console.log(`扫描 ${walk(SRC).length} 个 .vue，命中 ${findings.length} 处可疑文案\n`);
console.log(`（按噪音分排序，仅列前 ${argTop} 条）\n`);
for (const f of findings.slice(0, argTop)) {
  const tag = f.flagged ? ` [${f.flagged}]` : '';
  console.log(`[${f.score}] ${f.file}:${f.line}${tag}`);
  console.log(`     ${f.text.length > 90 ? f.text.slice(0, 90) + '…' : f.text}`);
}

const byFile = new Map();
for (const f of findings) byFile.set(f.file, (byFile.get(f.file) ?? 0) + 1);
console.log('\n按文件聚合（前 15）:');
[...byFile.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 15)
  .forEach(([file, count]) => console.log(`  ${String(count).padStart(3)}  ${file}`));
