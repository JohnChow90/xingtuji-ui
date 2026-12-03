#!/usr/bin/env node
/**
 * extract-version.mjs — 从源仓库指定 Git ref 提取星图记 UI 组件版本快照。
 *
 * 用法：
 *   node scripts/extract-version.mjs \
 *     --source /Volumes/Lenovo/Documents/小程序/小程序 \
 *     --ref 4e85c27 \
 *     --version 1.11.5 \
 *     --output versions/1.11.5 \
 *     --release-status released \
 *     --build-tag v-8f16fbf \
 *     --source-repo JohnChow90/primary-study-assistant
 *
 * 规则：
 *   - 只用 `git show` / `git ls-tree` 从指定 ref 读取，不读当前工作区。
 *   - 从全部 components/<name>/ 出发，递归复制依赖闭包：
 *     JS require、JSON usingComponents、WXSS @import、WXML 静态资源引用。
 *   - 复制 app.wxss 与 styles/*.wxss。
 *   - 复制完成后扫描敏感 ID（AppID / 云环境 ID / 私钥标记），命中立即失败退出。
 *   - 生成 manifest.json（含每文件字节数与 SHA-256）与版本 README.md。
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ---------- 敏感 ID（命中即停） ----------
const SENSITIVE_IDS = [
  'wxce9e8247c895081e', // 源仓库 AppID
  'cloudbase-d7g9tmnek2641f6d3', // 源仓库云环境 ID
];
const PRIVATE_KEY_MARKERS = [
  'BEGIN RSA PRIVATE KEY',
  'BEGIN PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'BEGIN EC PRIVATE KEY',
];

const EXCLUDE_PATTERNS = [
  /(^|\/)\._[^/]*$/,
  /(^|\/)\.DS_Store$/,
  /(^|\/)node_modules\//,
  /(^|\/)miniprogram_npm\//,
  /(^|\/)\.env(\.|$)/,
  /(^|\/)project\.private\.config\.json$/,
];

const ASSET_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico',
  'mp3', 'wav', 'aac', 'm4a', 'ogg',
  'ttf', 'woff', 'woff2', 'otf', 'eot',
]);

// ---------- CLI ----------
function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const REQUIRED = ['source', 'ref', 'version', 'output'];
for (const k of REQUIRED) {
  if (!args[k] || typeof args[k] !== 'string') {
    console.error(`缺少必需参数 --${k}`);
    process.exit(2);
  }
}
const sourceRepo = path.resolve(args.source);
const ref = args.ref;
const version = args.version;
const outputDir = path.resolve(args.output);
const releaseStatus = String(args['release-status'] || 'submitted');
const buildTag = String(args['build-tag'] || '');
const sourceRepoSlug = String(args['source-repo'] || 'JohnChow90/primary-study-assistant');

// ---------- Git 访问 ----------
function git(cwdArgs, opts = {}) {
  return execFileSync('git', cwdArgs, {
    cwd: sourceRepo,
    maxBuffer: 256 * 1024 * 1024,
    ...opts,
  });
}
function gitText(cmdArgs) {
  return git(cmdArgs).toString('utf8');
}
function gitBuffer(cmdArgs) {
  return git(cmdArgs, { encoding: 'buffer' });
}

const fullSha = gitText(['rev-parse', `${ref}^{commit}`]).trim();
console.log(`[extract] source=${sourceRepo}`);
console.log(`[extract] ref=${ref} -> commit=${fullSha}`);
console.log(`[extract] version=${version} output=${outputDir}`);

// ref 上全部文件清单
const allFiles = gitText(['ls-tree', '-r', '--name-only', '-z', fullSha])
  .split('\0')
  .filter(Boolean);
const filesAtRef = new Set(allFiles);

function existsAtRef(p) {
  return filesAtRef.has(p);
}

// ---------- 闭包状态 ----------
/** repoPath -> { role: 'component'|'seed'|'dep' } */
const copied = new Map();
const exclusionsHits = [];
const notes = {
  unresolvedRequires: [],
  unresolvedComponents: [],
  unresolvedImports: [],
  unresolvedAssets: [],
};

function isExcluded(p) {
  return EXCLUDE_PATTERNS.some((re) => re.test(p));
}

const queue = [];
function seed(repoPath, role) {
  if (isExcluded(repoPath)) {
    exclusionsHits.push(repoPath);
    return;
  }
  if (!existsAtRef(repoPath)) {
    notes.unresolvedAssets.push(`${role}:${repoPath} (ref 上不存在)`);
    return;
  }
  if (!copied.has(repoPath)) {
    copied.set(repoPath, { role });
    queue.push(repoPath);
  }
}

// ---------- 注释剥离（JS / WXSS / WXML） ----------
function stripJsComments(src) {
  let out = '';
  let i = 0;
  // prevSignificant: 判断 '/' 是否可能是正则字面量开头
  let prev = '';
  let state = 'code';
  while (i < src.length) {
    const c = src[i];
    const n = i + 1 < src.length ? src[i + 1] : '';
    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; out += ' '; i += 2; continue; }
      if (c === '/' && n === '*') { state = 'block'; out += ' '; i += 2; continue; }
      if (c === "'" || c === '"' || c === '`') { state = `str:${c}`; out += c; prev = c; i += 1; continue; }
      if (c === '/' && /[=(,:[!&|?{};+\-*%~^]|^$/.test(prev)) {
        // 正则字面量：跳过到收尾 '/'，避免内部引号被当成字符串
        i += 1;
        let inClass = false; // [..] 内的 '/' 不收尾
        while (i < src.length) {
          const rc = src[i];
          if (rc === '\\') { i += 2; continue; }
          if (rc === '[') inClass = true;
          else if (rc === ']') inClass = false;
          else if (rc === '/' && !inClass) { i += 1; break; }
          else if (rc === '\n') break; // 异常兜底
          i += 1;
        }
        out += '/re/';
        prev = '/';
        continue;
      }
      out += c;
      if (!/\s/.test(c)) prev = c;
      i += 1;
      continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out += '\n'; }
      i += 1;
      continue;
    }
    if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; out += ' '; i += 2; continue; }
      if (c === '\n') out += '\n';
      i += 1;
      continue;
    }
    // 字符串
    const quote = state.slice(4);
    if (c === '\\') { out += c + n; i += 2; continue; }
    if (c === quote) { state = 'code'; out += c; prev = c; i += 1; continue; }
    out += c;
    i += 1;
  }
  return out;
}

function stripWxssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function stripWxmlComments(src) {
  return src.replace(/<!--[\s\S]*?-->/g, ' ');
}

// ---------- 路径解析 ----------
function normalizeInRoot(p) {
  const n = path.posix.normalize(p);
  if (n.startsWith('../') || n === '..' || path.posix.isAbsolute(n)) return null;
  return n;
}

function resolveRequire(fromDir, spec) {
  const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(fromDir, spec);
  const base = normalizeInRoot(joined);
  if (!base) return null;
  const candidates = [base, `${base}.js`, `${base}.json`, `${base}/index.js`, `${base}/index.json`];
  for (const c of candidates) if (existsAtRef(c)) return c;
  return null;
}

function resolveComponentRef(fromDir, spec) {
  const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(fromDir, spec);
  const base = normalizeInRoot(joined);
  if (!base) return null;
  const candidates = [`${base}.json`, base, `${base}/index.json`];
  for (const c of candidates) if (existsAtRef(c) && c.endsWith('.json')) return c;
  return null;
}

function resolveImport(fromDir, spec) {
  const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(fromDir, spec);
  const base = normalizeInRoot(joined);
  if (!base) return null;
  const candidates = [base, `${base}.wxss`];
  for (const c of candidates) if (existsAtRef(c)) return c;
  return null;
}

function resolveAsset(fromDir, spec) {
  const ext = spec.split('.').pop().toLowerCase().split('?')[0];
  if (!ASSET_EXTENSIONS.has(ext)) return null;
  const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(fromDir, spec);
  const base = normalizeInRoot(joined.split('?')[0]);
  if (!base) return null;
  if (existsAtRef(base)) return base;
  return null;
}

// ---------- 依赖扫描 ----------
function scanJsFile(repoPath, content) {
  const dir = path.posix.dirname(repoPath);
  const stripped = stripJsComments(content);
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(stripped))) {
    const spec = m[1];
    if (spec.startsWith('miniprogram_npm/') || !spec.startsWith('.') && !spec.startsWith('/')) continue; // npm 包不跟
    const resolved = resolveRequire(dir, spec);
    if (resolved) seed(resolved, 'dep');
    else notes.unresolvedRequires.push(`${repoPath} -> ${spec}`);
  }
}

function scanJsonFile(repoPath, content) {
  let json;
  try {
    json = JSON.parse(content);
  } catch (e) {
    notes.unresolvedComponents.push(`${repoPath}: JSON 解析失败 ${e.message}`);
    return;
  }
  const dir = path.posix.dirname(repoPath);
  const uc = json.usingComponents || {};
  for (const [name, spec] of Object.entries(uc)) {
    const resolved = resolveComponentRef(dir, String(spec));
    if (resolved) {
      // 组件四件套一起收
      const base = resolved.slice(0, -5); // 去掉 .json
      for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
        if (existsAtRef(base + ext)) seed(base + ext, 'dep');
      }
    } else {
      notes.unresolvedComponents.push(`${repoPath} -> ${name}: ${spec}`);
    }
  }
  // JSON 内静态资源引用（如 template 配置）
  const assetRe = /['"]([^'"]+\.(?:png|jpe?g|gif|svg|webp|ico|mp3|wav|aac|m4a|ttf|woff2?|otf))(\?[^'"]*)?['"]/gi;
  let am;
  while ((am = assetRe.exec(content))) {
    const resolved = resolveAsset(dir, am[1]);
    if (resolved) seed(resolved, 'dep');
  }
}

function scanWxssFile(repoPath, content) {
  const dir = path.posix.dirname(repoPath);
  const stripped = stripWxssComments(content);
  const re = /@import\s+(?:url\(\s*)?["']?([^"';()]+)["']?\s*\)?\s*;/gi;
  let m;
  while ((m = re.exec(stripped))) {
    const spec = m[1].trim();
    const resolved = resolveImport(dir, spec);
    if (resolved) seed(resolved, 'dep');
    else notes.unresolvedImports.push(`${repoPath} -> ${spec}`);
  }
  // 本地字体 / 图片引用
  const urlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
  while ((m = urlRe.exec(stripped))) {
    const spec = m[1].trim();
    if (/^(data:|https?:|\/\/)/.test(spec)) continue;
    const resolved = resolveAsset(dir, spec);
    if (resolved) seed(resolved, 'dep');
  }
}

function scanWxmlFile(repoPath, content) {
  const dir = path.posix.dirname(repoPath);
  const stripped = stripWxmlComments(content);
  // src/href 静态引用（图片、音频、wxml include/import）
  const re = /(?:src|href)\s*=\s*["']([^"'{}]+)["']/gi;
  let m;
  while ((m = re.exec(stripped))) {
    const spec = m[1].trim();
    if (/^(https?:|\/\/|data:)/.test(spec)) continue;
    const ext = spec.split('.').pop().toLowerCase();
    let resolved = null;
    if (ext === 'wxml') {
      const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(dir, spec);
      const base = normalizeInRoot(joined);
      if (base && existsAtRef(base)) resolved = base;
      else if (base && existsAtRef(`${base}.wxml`)) resolved = `${base}.wxml`;
    } else {
      resolved = resolveAsset(dir, spec);
    }
    if (resolved) seed(resolved, 'dep');
    else if (ASSET_EXTENSIONS.has(ext) || ext === 'wxml') {
      notes.unresolvedAssets.push(`${repoPath} -> ${spec}`);
    }
  }
}

// ---------- 组装种子 ----------
const componentDirs = gitText(['ls-tree', '--name-only', fullSha, 'components/'])
  .split('\n')
  .map((s) => s.trim())
  .filter(Boolean);
console.log(`[extract] 组件目录数=${componentDirs.length}`);

for (const dir of componentDirs) {
  for (const f of allFiles) {
    if (f.startsWith(dir + '/')) seed(f, 'component');
  }
}
seed('app.wxss', 'seed');
for (const f of allFiles) {
  if (/^styles\/[^/]+\.wxss$/.test(f)) seed(f, 'seed');
}

// ---------- 闭包迭代（BFS） ----------
let scanned = 0;
while (queue.length) {
  const repoPath = queue.shift();
  const ext = repoPath.split('.').pop().toLowerCase();
  if (!['js', 'json', 'wxss', 'wxml'].includes(ext)) continue;
  const buf = gitBuffer(['show', `${fullSha}:${repoPath}`]);
  const content = buf.toString('utf8');
  if (ext === 'js') scanJsFile(repoPath, content);
  else if (ext === 'json') scanJsonFile(repoPath, content);
  else if (ext === 'wxss') scanWxssFile(repoPath, content);
  else if (ext === 'wxml') scanWxmlFile(repoPath, content);
  scanned += 1;
}
console.log(`[extract] 闭包收敛：共 ${copied.size} 个文件，扫描 ${scanned} 个文本文件`);

// ---------- 敏感扫描（复制前，全部闭包文本） ----------
const sensitiveFindings = [];
for (const repoPath of copied.keys()) {
  const ext = repoPath.split('.').pop().toLowerCase();
  if (!['js', 'json', 'wxss', 'wxml', 'css', 'html'].includes(ext)) continue;
  const content = gitBuffer(['show', `${fullSha}:${repoPath}`]).toString('utf8');
  for (const id of SENSITIVE_IDS) {
    if (content.includes(id)) sensitiveFindings.push(`${repoPath}: 命中敏感 ID ${id}`);
  }
  for (const marker of PRIVATE_KEY_MARKERS) {
    if (content.includes(marker)) sensitiveFindings.push(`${repoPath}: 命中私钥标记 ${marker}`);
  }
}
if (sensitiveFindings.length) {
  console.error('[extract] STOP：闭包内命中敏感信息，禁止提取。');
  for (const f of sensitiveFindings) console.error('  - ' + f);
  process.exit(3);
}

// ---------- 写出文件 ----------
if (fs.existsSync(outputDir) && fs.readdirSync(outputDir).length > 0) {
  console.error(`[extract] STOP：输出目录非空：${outputDir}`);
  process.exit(2);
}

const fileRecords = [];
for (const repoPath of [...copied.keys()].sort()) {
  const buf = gitBuffer(['show', `${fullSha}:${repoPath}`]);
  const dest = path.join(outputDir, repoPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  fileRecords.push({
    path: repoPath,
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  });
}

// ---------- manifest ----------
const manifest = {
  version,
  releaseStatus,
  sourceRepository: sourceRepoSlug,
  sourceRef: ref,
  sourceCommit: fullSha,
  buildTag,
  extractedAt: new Date().toISOString(),
  componentCount: componentDirs.length,
  fileCount: fileRecords.length,
  files: fileRecords,
  exclusions: [
    ...EXCLUDE_PATTERNS.map((re) => `rule:${re.source}`),
    ...exclusionsHits.map((p) => `hit:${p}`),
  ],
};
fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// ---------- 版本 README ----------
const compList = componentDirs.map((d) => '- `' + d.replace('components/', '') + '`').join('\n');
const readme = `# 星图记 UI 组件快照 · v${version}

- 发布状态：**${releaseStatus}**
- 构建标记：\`${buildTag || '(无)'}\`
- 源仓库：\`${sourceRepoSlug}\`
- 源提交：\`${fullSha}\`
- 提取时间：${manifest.extractedAt}
- 组件数：${componentDirs.length}
- 文件数：${fileRecords.length}
- 总字节数：${fileRecords.reduce((s, f) => s + f.bytes, 0)}

## 目录结构

- \`app.wxss\` — 全局样式（CSS 变量与基础底座），通过 \`@import\` 引入 \`styles/\` 下的样式源文件
- \`styles/\` — 设计 token、黏土图标、主题样式源文件
- \`components/\` — ${componentDirs.length} 个 UI 组件原始源码（js/json/wxml/wxss 原样提取）
- \`utils/\` — 组件依赖闭包中的宿主工具模块（业务依赖组件需要）
- \`data/\` — 组件依赖闭包中的数据模块

## 组件清单

${compList}

## 业务依赖组件

以下组件依赖宿主小程序的 \`utils\` / CloudBase / 业务状态，不能宣称零配置可移植：

- add-tip、checklist-entry、paywall、practice-level、share-sheet

## 使用方式

见仓库根目录 \`docs/USAGE.md\`。组件源码为原样提取（不做美化或改写），文件清单与校验和见 \`manifest.json\`。
`;
fs.writeFileSync(path.join(outputDir, 'README.md'), readme);

// ---------- 摘要 ----------
const summary = {
  version,
  sourceCommit: fullSha,
  buildTag,
  releaseStatus,
  componentCount: componentDirs.length,
  fileCount: fileRecords.length,
  totalBytes: fileRecords.reduce((s, f) => s + f.bytes, 0),
  byDir: fileRecords.reduce((acc, f) => {
    const top = f.path.split('/')[0];
    acc[top] = (acc[top] || 0) + 1;
    return acc;
  }, {}),
  notes,
};
fs.writeFileSync(path.join(outputDir, 'extract-summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
console.log('[extract] 完成');
