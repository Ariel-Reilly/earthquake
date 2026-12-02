/**
 * 静态检查：后端从请求体里读取的字段，前端是否真的传过。
 *
 * 背景（R12 P2-3）：`/api/resources/assign` 后端读 `request.get("taskCode")`，
 * 前端却传 `hazardCode` → 点一次「一键指派」直接 400「缺少参数 taskCode」。
 *
 * 判定分两档，避免误报把门禁变成噪音：
 *   - **硬失败**：后端对该字段有「缺少 / 不能为空」的 400 校验（即必填），
 *     而前端 src 里连标识符都没出现过 → 必定是拼写/改名断裂。
 *   - **提示**：字段是可选读取，前端未使用 —— 只打印，不影响退出码。
 *
 * 前端匹配用标识符级 (\bkey\b)，因为 ES6 简写属性（`{ newPassword }`）、
 * 点号赋值（`body.time_range_hours = ...`）都不会产生 `key:` 这种字面量。
 *
 * 用法：node scripts/audit/check-api-body-params.mjs
 * 退出码：0 = 无必填字段断裂；1 = 存在必填字段前端从未传递
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根：脚本位于 <repo>/scripts/audit/，上溯两级 —— 保证在任何 cwd 下都能跑。 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const BACKEND_ROOT = path.join(REPO_ROOT, 'backend/src/main/java');
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend/src');

/** 后端会读、但不由本公司前端传入的字段。每条都要写清原因。 */
const EXTERNAL_FIELDS = new Map([
  ['taskCode', '历史入参别名：现由 hazardCode 取代，后端保留读取以兼容旧调用方'],
  ['webhook', '由第三方告警源调用，非前端发起'],
  ['metrics', '设备侧上报数据，由采集服务写入，非管理端前端'],
]);

function walk(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(p);
  }
  return out;
}

const javaFiles = walk(BACKEND_ROOT, ['.java']);
const frontendFiles = walk(FRONTEND_ROOT, ['.js', '.vue']);
const frontendText = frontendFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

const BODY_GET_LINE = /\b(?:request|body|payload)\.get\(\s*"([A-Za-z0-9_]+)"\s*\)/g;

/**
 * 收集 字段 → { files, required }。
 *
 * required 的判定：字段提取之后 12 行内出现 400 失败返回（`ApiResponse.fail(400`
 * 或 `AppException(400`）且带 if 分支 —— 这代表后端把它当必填处理。
 * 用「近邻窗口」而不是全局搜索，避免同一文件里别的接口的 400 把字段误判成必填。
 */
const usages = new Map();
for (const file of javaFiles) {
  const raw = fs.readFileSync(file, 'utf8');
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const lines = code.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    for (const match of lines[i].matchAll(BODY_GET_LINE)) {
      const key = match[1];
      const entry = usages.get(key) ?? { files: new Set(), required: false };
      entry.files.add(path.basename(file));
      const window = lines.slice(i, i + 12).join('\n');
      const has400 = /(ApiResponse\.fail\(\s*400|AppException\(\s*400)/.test(window);
      const hasGuard = /\bif\s*\(/.test(window);
      if (has400 && hasGuard) entry.required = true;
      usages.set(key, entry);
    }
  }
}

function appearsInFrontend(key) {
  return [
    `"${key}"`,
    `'${key}'`,
    `${key}:`,
    `?${key}=`,
    `&${key}=`,
  ].some((p) => frontendText.includes(p))
    || new RegExp(`\\b${key}\\b`).test(frontendText);
}

const hardFailures = [];
const hints = [];
const external = [];

for (const [key, info] of [...usages.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  if (appearsInFrontend(key)) continue;
  const where = [...info.files].join(', ');
  if (EXTERNAL_FIELDS.has(key)) {
    external.push(`  · ${key}（${where}）— ${EXTERNAL_FIELDS.get(key)}`);
  } else if (info.required) {
    hardFailures.push(`  ✗ ${key}（${where}）— 后端按必填校验，前端从未传递`);
  } else {
    hints.push(`  · ${key}（${where}）— 可选字段，前端暂未使用`);
  }
}

console.log(`扫描 Java 文件: ${javaFiles.length}，前端文件: ${frontendFiles.length}`);
console.log(`后端读取的请求体字段: ${usages.size} 个`);

if (external.length) {
  console.log('\n外部来源 / 历史别名（白名单）:');
  external.forEach((l) => console.log(l));
}
if (hints.length) {
  console.log('\n可选字段未使用（提示，不阻断）:');
  hints.forEach((l) => console.log(l));
}
if (hardFailures.length) {
  console.log('\n必填字段前端从未传递（契约断裂）:');
  hardFailures.forEach((l) => console.log(l));
  console.log(`\n共 ${hardFailures.length} 处必填契约断裂`);
  process.exit(1);
}

console.log('\n无必填字段断裂');
process.exit(0);
