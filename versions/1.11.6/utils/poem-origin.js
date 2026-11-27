/**
 * poem-origin.js — 飞花令「出处 + 全文」数据准备（纯函数、零网络）（2026-10-02）
 *
 * 输入：feihua-index 的 sentence（含 sourceKey）+ 正确句文本
 * 输出：origin 对象（出处卡渲染用） | null（找不到出处 → 前端静默降级回气泡+解析卡）
 *
 * origin 结构：
 * {
 *   title:  '长歌行',                    // 诗：title；经典：source 以《开头用 source，否则用 title
 *   meta:   '汉 · 汉乐府',               // dynasty · author（缺作者只显示朝代；都缺为 ''）
 *   lines:  ['青青园中葵，朝露待日晞。', ...],  // 展示行（≤ maxLines，默认 6）
 *   answerLine: 4,                       // lines 里正确句所在行（0 起；-1 = 未定位到，不高亮）
 *   clippedTop: false,                   // 上方是否有截断（true → 首行上方显示「…」）
 *   clippedBottom: false                 // 下方是否有截断
 * }
 *
 * 数据源：
 *   poem:poem_N    → data/poems-origin-embed.js（98 首精简内嵌：id/title/author/dynasty/poem；
 *                     完整版 poems-complete.js 被 packOptions.ignore 排除出包，不能被客户端 require）
 *   classic:xxx    → data/classics-embed.js（40 篇蒙学/文言，rawText 全文；由 classics.json 自动生成）
 */

var Poems = require('../data/poems-origin-embed.js');
var Classics = require('../data/classics-embed.js');

var _poemMap = null;
var _classicMap = null;

function getPoemMap() {
  if (_poemMap) return _poemMap;
  _poemMap = {};
  (Poems || []).forEach(function (p) { if (p && p.id) _poemMap[p.id] = p; });
  return _poemMap;
}

function getClassicMap() {
  if (_classicMap) return _classicMap;
  _classicMap = {};
  (Classics || []).forEach(function (c) { if (c && c.id) _classicMap[c.id] = c; });
  return _classicMap;
}

/** 标点归一化：去掉句读、引号、括号与空白（用于文言文跨标点匹配） */
function normalize(s) {
  // \u201C\u201D = “ ” ；\u2018\u2019 = ‘ ’（用 unicode 转义避免字面量编码歧义）
  return String(s || '').replace(/[。！？；，、：\u201C\u201D\u2018\u2019「」『』《》〈〉…（）()\s]/g, '');
}

/** 按 。！？； 切句并保留标点；首尾引号剥掉 */
function splitSentences(text) {
  var out = [];
  var buf = '';
  var s = String(text || '');
  for (var i = 0; i < s.length; i++) {
    var ch = s[i];
    buf += ch;
    if (ch === '。' || ch === '！' || ch === '？' || ch === '；') {
      out.push(buf);
      buf = '';
    }
  }
  if (buf.replace(/\s/g, '').length) out.push(buf);
  // 首尾引号剥离（含弯引号）
  return out.map(function (line) {
    return line.replace(/^[\u201C\u201D\u2018\u2019「」『』\s]+/, '').replace(/[\u201C\u201D\u2018\u2019「」『』\s]+$/, '');
  }).filter(function (line) {
    return normalize(line).length > 0;
  });
}

/** 单行 > 24 字 → 从中间的「，」处断成两行（文言文长句；优先在「，」切） */
function breakLongLines(lines) {
  var out = [];
  lines.forEach(function (line) {
    if (line.length <= 24) { out.push(line); return; }
    var mid = Math.floor(line.length / 2);
    var cut = -1;
    for (var d = 0; d < line.length; d++) {
      if (mid + d < line.length && line[mid + d] === '，') { cut = mid + d; break; }
      if (mid - d >= 0 && line[mid - d] === '，') { cut = mid - d; break; }
    }
    if (cut < 0) { out.push(line); return; }
    var a = line.slice(0, cut + 1);
    var b = line.slice(cut + 1);
    if (normalize(a).length) out.push(a);
    if (normalize(b).length) out.push(b);
  });
  return out;
}

/** 在全文行中定位正确句（标点归一化匹配），返回行下标或 -1 */
function locateAnswer(lines, answerText) {
  var nAns = normalize(answerText);
  if (!nAns) return -1;
  // ① 逐行包含
  for (var i = 0; i < lines.length; i++) {
    if (normalize(lines[i]).indexOf(nAns) >= 0) return i;
  }
  // ② 跨行累积（正确句被切分行拆开等场景）
  var acc = '';
  for (var j = 0; j < lines.length; j++) {
    acc += normalize(lines[j]);
    if (acc.indexOf(nAns) >= 0) return j;
  }
  return -1;
}

/**
 * 窗口截取：全文 ≤ maxLines 全文展示；否则正确句 + 上下文（上文优先 3 句、下文补足，总行 ≤ maxLines）。
 * 总行仍超（长句拆分等）→ 从离正确句最远的行开始丢。
 */
function windowClip(lines, answerLine, maxLines) {
  var total = lines.length;
  if (total <= maxLines) {
    return { lines: lines, answerLine: answerLine, clippedTop: false, clippedBottom: false };
  }
  var ai = answerLine >= 0 ? answerLine : 0;
  var start = Math.max(0, ai - 3);
  var end = start + maxLines;
  if (end > total) { end = total; start = total - maxLines; }
  if (ai >= end) { end = ai + 1; start = Math.max(0, end - maxLines); }
  // 兜底 ④：仍超 maxLines（不应发生）→ 从离正确句最远端丢弃
  while (end - start > maxLines) {
    if (ai - start >= end - ai) end--; else start++;
  }
  return {
    lines: lines.slice(start, end),
    answerLine: answerLine >= 0 ? answerLine - start : -1,
    clippedTop: start > 0,
    clippedBottom: end < total
  };
}

/** 供组件在小屏（windowWidth < 375）二次收紧行数（6 → 5） */
function clamp(origin, maxLines) {
  if (!origin || !origin.lines || origin.lines.length <= maxLines) return origin;
  var clipped = windowClip(origin.lines, origin.answerLine, maxLines);
  return {
    title: origin.title,
    meta: origin.meta,
    lines: clipped.lines,
    answerLine: clipped.answerLine,
    clippedTop: origin.clippedTop || clipped.clippedTop,
    clippedBottom: origin.clippedBottom || clipped.clippedBottom
  };
}

/**
 * 构建出处对象
 * @param {Object} sentence feihua-index 的 sentence（{text,title,author,sourceKey}）
 * @param {string} answerText 正确句文本（选项内容）
 * @param {number} [maxLines=6] 展示行上限
 * @returns {Object|null} origin | null
 */
function build(sentence, answerText, maxLines) {
  maxLines = maxLines || 6;
  try {
    if (!sentence || !sentence.sourceKey) return null;
    var m = /^(poem|classic):(.+)$/.exec(sentence.sourceKey);
    if (!m) return null;
    var item, fullText, title;
    if (m[1] === 'poem') {
      item = getPoemMap()[m[2]];
      if (!item || !item.poem) return null;
      fullText = item.poem;
      title = item.title || '';
    } else {
      item = getClassicMap()[m[2]];
      if (!item) return null;
      fullText = item.rawText || (item.lines || []).map(function (l) { return l.text || ''; }).join('');
      if (!fullText) return null;
      // 展示标题（整改 4）：经典类 source 以《开头 → 完整保留（如《战国策》· 齐策二 节选）；
      // 古诗 source 为教材信息 → 用篇名 title。是否补书名号由组件 titleDisplay 统一处理
      title = (item.source && item.source.indexOf('《') === 0) ? item.source : (item.title || '');
    }

    var meta = '';
    var dynasty = item.dynasty || '';
    var author = item.author || '';
    if (dynasty && author) meta = dynasty + ' · ' + author;
    else if (dynasty) meta = dynasty;
    else if (author) meta = author;

    var lines = breakLongLines(splitSentences(fullText));
    var answerLine = locateAnswer(lines, answerText || sentence.text || '');
    var win = windowClip(lines, answerLine, maxLines);

    return {
      title: title,
      meta: meta,
      lines: win.lines,
      answerLine: win.answerLine,
      clippedTop: win.clippedTop,
      clippedBottom: win.clippedBottom
    };
  } catch (e) {
    return null;
  }
}

module.exports = {
  build: build,
  clamp: clamp,
  normalize: normalize
};
