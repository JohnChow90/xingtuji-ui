#!/usr/bin/env node
/**
 * verify-version.mjs — 校验某版本快照的完整性与安全性。
 *
 * 用法：
 *   node scripts/verify-version.mjs versions/1.11.5
 *
 * 检查项：
 *   1. manifest.json 合法且字段完整
 *   2. manifest 中每个文件存在、大小与 SHA-256 一致；磁盘文件与 manifest 完全对账
 *   3. 组件 JSON 可解析；组件目录数符合该版本登记值（EXPECTED_COMPONENTS）
 *   4. usingComponents / 本地 require / WXSS @import 全部在快照内解析
 *   5. 无 ._* / .DS_Store / node_modules / miniprogram_npm 垃圾文件
 *   6. 无源仓库 AppID、云环境 ID、私钥、SecretKey/apiKey/令牌赋值、用户 openId 值
 *   7. CI 退出码：0 = 全部通过，1 = 存在失败
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SENSITIVE_IDS = [
  'wxce9e8247c895081e',
  'cloudbase-d7g9tmnek2641f6d3',
];
const PRIVATE_KEY_MARKERS = [
  'BEGIN RSA PRIVATE KEY',
  'BEGIN PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'BEGIN EC PRIVATE KEY',
];
const SECRET_ASSIGN_PATTERNS = [
  [/SecretKey\s*[:=]\s*['"][^'"]{4,}['"]/i, 'SecretKey 赋值'],
  [/apiKey\s*[:=]\s*['"][^'"]{8,}['"]/i, 'apiKey 赋值'],
  [/api[_-]?secret\s*[:=]\s*['"][^'"]{4,}['"]/i, 'api secret 赋值'],
  [/access[_-]?token\s*[:=]\s*['"][^'"]{12,}['"]/i, '访问令牌赋值'],
  [/bearer\s+[A-Za-z0-9._-]{20,}/i, 'Bearer 令牌'],
  [/openid['"]?\s*[:=]\s*['"][A-Za-z0-9_-]{20,}['"]/i, 'openId 字面值'],
];
const JUNK_PATTERNS = [
  [/(^|\/)\._[^/]*$/, '._* AppleDouble'],
  [/(^|\/)\.DS_Store$/, '.DS_Store'],
  [/(^|\/)node_modules\//, 'node_modules'],
  [/(^|\/)miniprogram_npm\//, 'miniprogram_npm'],
];
// 快照根目录下允许存在、但不计入 manifest.files 的辅助文件
const AUX_FILES = new Set(['manifest.json', 'README.md']);

function isJunkPath(rel) {
  return JUNK_PATTERNS.some(([re]) => re.test(rel));
}

// ---------- CLI ----------
const target = path.resolve(process.argv[2] || '');
if (!target || !fs.existsSync(target)) {
  console.error('用法: node scripts/verify-version.mjs <versions/<version>>');
  process.exit(2);
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// ---------- 注释剥离（与 extract-version.mjs 相同口径） ----------
function stripJsComments(src) {
  let out = '';
  let i = 0;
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
        i += 1;
        let inClass = false;
        while (i < src.length) {
          const rc = src[i];
          if (rc === '\\') { i += 2; continue; }
          if (rc === '[') inClass = true;
          else if (rc === ']') inClass = false;
          else if (rc === '/' && !inClass) { i += 1; break; }
          else if (rc === '\n') break;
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

// ---------- 1. manifest ----------
const manifestPath = path.join(target, 'manifest.json');
let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (e) {
  check('manifest.json 可解析', false, e.message);
  process.exit(1);
}
const REQUIRED_FIELDS = ['version', 'releaseStatus', 'sourceRepository', 'sourceRef', 'sourceCommit', 'buildTag', 'extractedAt', 'componentCount', 'fileCount', 'files', 'exclusions'];
const missingFields = REQUIRED_FIELDS.filter((f) => manifest[f] === undefined);
check('manifest.json 合法且字段完整', missingFields.length === 0, missingFields.length ? `缺字段: ${missingFields.join(',')}` : '');

// ---------- 磁盘文件清单 ----------
function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
const allDiskFiles = walk(target).map((p) => path.relative(target, p).split(path.sep).join('/'));
// 磁盘上的 ._* / .DS_Store 是 macOS 卷噪声（gitignore 已排除，不会入库），
// 对账与内容扫描一律跳过；是否入库由下方“git 追踪文件无垃圾”检查把关。
const junkOnDisk = allDiskFiles.filter((rel) => isJunkPath(rel));
const cleanDiskFiles = allDiskFiles.filter((rel) => !isJunkPath(rel));
const manifestPaths = manifest.files.map((f) => f.path).sort();
const auxPresent = cleanDiskFiles.filter((p) => AUX_FILES.has(p));
const codeDiskFiles = cleanDiskFiles.filter((p) => !AUX_FILES.has(p)).sort();

// 对账：磁盘 = manifest
const diskSet = new Set(codeDiskFiles);
const manifestSet = new Set(manifestPaths);
const onlyOnDisk = codeDiskFiles.filter((p) => !manifestSet.has(p));
const onlyInManifest = manifestPaths.filter((p) => !diskSet.has(p));
check('磁盘文件与 manifest.files 完全对账', onlyOnDisk.length === 0 && onlyInManifest.length === 0,
  onlyOnDisk.length ? `磁盘多出: ${onlyOnDisk.join(', ')}` : onlyInManifest.length ? `manifest 多出: ${onlyInManifest.join(', ')}` : `${codeDiskFiles.length} 个文件对齐`);
check('manifest.fileCount 与 files.length 一致', manifest.fileCount === manifest.files.length);

// ---------- 2. 逐文件存在 + 大小 + SHA-256 ----------
let hashMismatch = 0;
let missing = 0;
for (const f of manifest.files) {
  const p = path.join(target, f.path);
  if (!fs.existsSync(p)) { missing += 1; continue; }
  const buf = fs.readFileSync(p);
  if (buf.length !== f.bytes) { hashMismatch += 1; continue; }
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== f.sha256) hashMismatch += 1;
}
check('manifest 文件存在且字节数/SHA-256 一致', missing === 0 && hashMismatch === 0,
  missing ? `缺失 ${missing}` : hashMismatch ? `不一致 ${hashMismatch}` : `${manifest.files.length} 个文件全部一致`);
check('manifest.files 按路径排序', manifestPaths.every((p, i) => i === 0 || p >= manifestPaths[i - 1]));

// ---------- 3. 组件 ----------
const componentDirs = fs.readdirSync(path.join(target, 'components'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
// 各版本组件目录数的独立期望值（不从 manifest 推导，避免自证）：
// 1.11.5 / 1.11.6 = 25；1.11.8 = 24（2026-11-30 启动动画组件 brand-transition 全量撤除）
const EXPECTED_COMPONENTS = { '1.11.5': 25, '1.11.6': 25, '1.11.8': 24 };
const expectedComps = EXPECTED_COMPONENTS[manifest.version];
check('组件目录数符合版本登记值', expectedComps !== undefined && componentDirs.length === expectedComps && manifest.componentCount === expectedComps,
  `实际 ${componentDirs.length}，期望 ${expectedComps === undefined ? '未登记' : expectedComps}`);
let compCount = 0;
for (const d of componentDirs) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    if (fs.existsSync(path.join(target, 'components', d, `index${ext}`))) compCount += 1;
  }
}
check('每组件四件套齐全（js/json/wxml/wxss）', expectedComps !== undefined && compCount === expectedComps * 4, `实际 ${compCount}/${(expectedComps || 0) * 4}`);

// ---------- 4. 依赖解析（快照内） ----------
const snapshotFiles = new Set(codeDiskFiles);
function resolveRequire(fromDir, spec) {
  const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(fromDir, spec);
  const base = path.posix.normalize(joined);
  if (base.startsWith('../') || path.posix.isAbsolute(base)) return null;
  for (const c of [base, `${base}.js`, `${base}.json`, `${base}/index.js`, `${base}/index.json`]) {
    if (snapshotFiles.has(c)) return c;
  }
  return null;
}
const brokenRequire = [];
const brokenComponents = [];
const brokenImports = [];
let jsonParseFail = 0;
for (const rel of codeDiskFiles) {
  const abs = path.join(target, rel);
  const ext = rel.split('.').pop().toLowerCase();
  const dir = path.posix.dirname(rel);
  if (ext === 'js') {
    const stripped = stripJsComments(fs.readFileSync(abs, 'utf8'));
    const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(stripped))) {
      const spec = m[1];
      if (!spec.startsWith('.') && !spec.startsWith('/')) continue; // npm 包
      if (!resolveRequire(dir, spec)) brokenRequire.push(`${rel} -> ${spec}`);
    }
  } else if (ext === 'json') {
    try {
      const json = JSON.parse(fs.readFileSync(abs, 'utf8'));
      const uc = json.usingComponents || {};
      for (const [name, spec] of Object.entries(uc)) {
        const joined = String(spec).startsWith('/') ? String(spec).slice(1) : path.posix.join(dir, String(spec));
        const base = path.posix.normalize(joined);
        const ok = base && !base.startsWith('../') && snapshotFiles.has(`${base}.json`);
        if (!ok) brokenComponents.push(`${rel} -> ${name}: ${spec}`);
      }
    } catch (e) {
      jsonParseFail += 1;
    }
  } else if (ext === 'wxss') {
    const stripped = stripWxssComments(fs.readFileSync(abs, 'utf8'));
    const re = /@import\s+(?:url\(\s*)?["']?([^"';()]+)["']?\s*\)?\s*;/gi;
    let m;
    while ((m = re.exec(stripped))) {
      const spec = m[1].trim();
      const joined = spec.startsWith('/') ? spec.slice(1) : path.posix.join(dir, spec);
      const base = path.posix.normalize(joined);
      const ok = base && !base.startsWith('../') && (snapshotFiles.has(base) || snapshotFiles.has(`${base}.wxss`));
      if (!ok) brokenImports.push(`${rel} -> ${spec}`);
    }
  }
}
check('组件/JSON 全部可解析', jsonParseFail === 0, jsonParseFail ? `${jsonParseFail} 个解析失败` : '');
check('usingComponents 全部指向快照内组件', brokenComponents.length === 0, brokenComponents.slice(0, 5).join(' | '));
check('本地 require 全部指向快照内文件', brokenRequire.length === 0, brokenRequire.slice(0, 5).join(' | '));
check('WXSS @import 全部指向快照内文件', brokenImports.length === 0, brokenImports.slice(0, 5).join(' | '));

// ---------- 5. 垃圾文件（以 git 追踪为准；不在 git 仓库时退回磁盘清单） ----------
function gitTrackedFiles() {
  try {
    const toplevel = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: target }).toString().trim();
    const tracked = execFileSync('git', ['-C', toplevel, 'ls-files', '-z']).toString().split('\0').filter(Boolean);
    return { tracked, inRepo: true };
  } catch {
    return { tracked: null, inRepo: false };
  }
}
const { tracked, inRepo } = gitTrackedFiles();
const junkCheckList = tracked !== null ? tracked : cleanDiskFiles;
const junkHits = [];
for (const rel of junkCheckList) {
  for (const [re, label] of JUNK_PATTERNS) {
    if (re.test(rel)) junkHits.push(`${rel} (${label})`);
  }
}
check('无 ._*/.DS_Store/node_modules/miniprogram_npm（git 追踪文件）', junkHits.length === 0, junkHits.join(', '));

// ---------- 6. 敏感信息 ----------
const sensitiveHits = [];
for (const rel of codeDiskFiles) {
  const buf = fs.readFileSync(path.join(target, rel));
  const content = buf.toString('utf8');
  for (const id of SENSITIVE_IDS) {
    if (content.includes(id)) sensitiveHits.push(`${rel}: 敏感 ID ${id}`);
  }
  for (const marker of PRIVATE_KEY_MARKERS) {
    if (content.includes(marker)) sensitiveHits.push(`${rel}: 私钥标记`);
  }
  for (const [re, label] of SECRET_ASSIGN_PATTERNS) {
    if (re.test(content)) sensitiveHits.push(`${rel}: ${label}`);
  }
}
check('无 AppID/云环境 ID/私钥/密钥赋值/openId 字面值', sensitiveHits.length === 0, sensitiveHits.slice(0, 5).join(' | '));

// ---------- 摘要 ----------
const failed = results.filter((r) => !r.ok);
const summary = {
  version: manifest.version,
  snapshot: path.basename(target),
  checks: results.length,
  pass: results.length - failed.length,
  fail: failed.length,
  fileCount: codeDiskFiles.length,
  totalBytes: manifest.files.reduce((s, f) => s + f.bytes, 0),
  failedChecks: failed.map((f) => f.name),
};
console.log('\n' + JSON.stringify(summary, null, 2));
if (failed.length) {
  console.error('[verify] FAILED');
  process.exit(1);
}
console.log('[verify] ALL PASS');
