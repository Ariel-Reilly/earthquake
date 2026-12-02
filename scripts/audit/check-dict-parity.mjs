/**
 * 静态检查：后端状态字典与前端识别能力是否对齐。
 *
 * 背景（R12）：后端返回 `AVAILABLE/DEPLOYED`，前端表格与筛选全用中文「可用/已派出」，
 * 状态列显示英文、筛选永远为空。同类风险还有预警状态、事件状态、风险等级。
 *
 * 判定分两档：
 *   - **精确**（登记了 frontendMap 的字典）：前端必须有一份「枚举 → 中文」映射表，
 *     后端每个枚举值都要在表里、中文非空。缺键即失败。
 *   - **粗检**（只有中文值域的字典）：只断言该中文值在前端 src 出现过。
 *     这是弱判定 —— 同词根的文案（如空状态里的「已归档」）会造成假阴性，
 *     只作兜底，不当强保证。
 *
 * 反向（前端出现后端没有的值）无法自动判定，需人工评审，故不在此检查。
 *
 * 用法：node scripts/audit/check-dict-parity.mjs
 * 退出码：0 = 全部对齐；1 = 存在前端无法识别的状态值
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根：脚本位于 <repo>/scripts/audit/，上溯两级 —— 保证在任何 cwd 下都能跑。 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend/src');

/** 需要保持两端一致的字典。新增字典时在这里登记。 */
const DICTS = [
  {
    name: '预警状态（中文值域）',
    file: path.join(REPO_ROOT, 'backend/src/main/java/cn/disasterguard/warning/WarningStatus.java'),
    // public static final String PENDING = "待确认";
    extract: (src) => [...src.matchAll(/public\s+static\s+final\s+String\s+\w+\s*=\s*"([^"]+)"/g)]
      .map((m) => m[1]),
  },
  {
    name: '统一事件状态（英文枚举 → 中文页签）',
    file: path.join(REPO_ROOT, 'backend/src/main/java/cn/disasterguard/event/EventState.java'),
    extract: (src) => {
      const body = src.slice(src.indexOf('{') + 1, src.lastIndexOf('}'));
      return [...body.matchAll(/^\s{2}([A-Z][A-Z0-9_]+)\s*[,;]/gm)].map((m) => m[1]);
    },
    frontendMap: {
      file: path.join(REPO_ROOT, 'frontend/src/services/dashboardApi.js'),
      key: 'QUEUE_STATE_STATUS',
    },
  },
  {
    name: 'AI 风险等级',
    file: path.join(REPO_ROOT, 'backend/src/main/java/cn/disasterguard/ai/AiController.java'),
    extract: (src) => {
      const match = src.match(/riskLevels"\s*,\s*List\.of\(([^)]+)\)/);
      return match ? [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
    },
  },
];

function walk(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(p);
  }
  return out;
}

/** 解析前端某对象字面量里的 `KEY: '中文'`，返回 Map<key, value>。 */
function parseFrontendMap(file, keyName) {
  if (!fs.existsSync(file)) return null;
  const src = fs.readFileSync(file, 'utf8');
  const block = src.match(new RegExp(`const\\s+${keyName}\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!block) return null;
  const map = new Map();
  for (const m of block[1].matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*:\s*['"]([^'"]*)['"]/gm)) {
    map.set(m[1], m[2]);
  }
  return map;
}

const frontendText = walk(FRONTEND_ROOT, ['.js', '.vue'])
  .map((f) => fs.readFileSync(f, 'utf8'))
  .join('\n');

let failures = 0;

for (const dict of DICTS) {
  if (!fs.existsSync(dict.file)) {
    console.log(`⚠ 跳过「${dict.name}」：未找到 ${dict.file}`);
    continue;
  }
  const values = dict.extract(fs.readFileSync(dict.file, 'utf8'));
  if (values.length === 0) {
    console.log(`⚠ 跳过「${dict.name}」：未解析到任何取值（提取规则可能需要更新）`);
    continue;
  }

  if (dict.frontendMap) {
    const map = parseFrontendMap(dict.frontendMap.file, dict.frontendMap.key);
    if (!map) {
      failures += 1;
      console.log(`✗ ${dict.name}：前端未找到映射表 ${dict.frontendMap.key}`);
      continue;
    }
    const missing = values.filter((v) => !map.has(v));
    const emptyLabel = values.filter((v) => map.has(v) && !map.get(v).trim());
    if (missing.length === 0 && emptyLabel.length === 0) {
      console.log(`✓ ${dict.name}：${values.length} 个枚举值均在前端映射表中且中文非空（精确）`);
    } else {
      failures += missing.length + emptyLabel.length;
      console.log(`✗ ${dict.name}：前端映射表不完整`);
      missing.forEach((v) => console.log(`    · 缺键 ${v}`));
      emptyLabel.forEach((v) => console.log(`    · 中文为空 ${v}`));
    }
    continue;
  }

  const missing = values.filter((v) => !frontendText.includes(v));
  if (missing.length === 0) {
    console.log(`✓ ${dict.name}：${values.length} 个取值前端均可识别（粗检）`);
  } else {
    failures += missing.length;
    console.log(`✗ ${dict.name}：前端缺失 ${missing.length}/${values.length} 个取值（粗检）`);
    missing.forEach((v) => console.log(`    · ${v}`));
  }
}

if (failures > 0) {
  console.log(`\n共 ${failures} 处字典缺口（前端可能无法正确展示或筛选）`);
  process.exit(1);
}

console.log('\n所有登记字典两端一致');
process.exit(0);
