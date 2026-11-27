/**
 * learning-ledger.js — 学习事件账本（连续学习内核 T2-A）
 *
 * 契约：Obsidian《伴学小程序_连续学习T1_契约与范围冻结_20261112.md》§三（冻结，字段不改名）
 * 存储：psa:learningLedger —— 纯本地，不进 progress-sync SYNC_KEYS（任务单 §二.7 账本不上云）
 *
 * 纯函数模块：不调用 wx / Date.now / Math.random 之外的任何环境 API。
 *   存储经 ctx.adapter 注入：{ get(key) -> any, set(key, val) -> boolean }
 *   时间经 ctx.now 注入（毫秒时间戳）。
 *
 * 事件 Event（契约 §3.2）：
 *   id          'evt_<基36时间戳>_<4位随机>'
 *   ts          毫秒时间戳
 *   day         'YYYY-MM-DD' 本地日期串
 *   type        见 EVENTS（6 枚举）
 *   domain      lesson|classic|poem|dictation|literacy|wrong
 *   contentKey  契约 §二.2：lesson:<progress键> / classic:<id> / poem:<id> /
 *               dict:<字|拼音> / zi:<bookKey>-u<关卡>（事件级=关卡）/ wrong:<wrongBook键>
 *   score       可选 0-100
 *   meta        可选轻量展示字段；带敏感字段或超长直接拒绝写入
 *
 * 写入规则（契约 §3.4）：
 *   - 幂等去重：同 day+type+contentKey 只保留一条（同天重做不算两次完成）
 *   - 追加不改：事件不编辑不删除；容量超限淘汰最旧（FIFO）
 *   - 写失败静默：adapter.set 失败仅返回 ok:false，不抛错——调用方（页面完成回调）不阻塞
 */

var LEDGER_KEY = 'psa:learningLedger';
var LEDGER_VERSION = 1;
var DEFAULT_MAX_EVENTS = 500; // 对应 lp-v1.ledgerMaxEvents（契约 §六.2）

var EVENTS = {
  LESSON_COMPLETE: 'lesson_complete',
  CLASSIC_COMPLETE: 'classic_complete',
  POEM_RECITE_PASS: 'poem_recite_pass',
  DICTATION_DONE: 'dictation_done',
  LITERACY_PASS: 'literacy_pass',
  WRONG_RESOLVED: 'wrong_resolved'
};

var DOMAINS = ['lesson', 'classic', 'poem', 'dictation', 'literacy', 'wrong'];

// 敏感字段拒绝清单（契约 §二.5：不存姓名/录音/位置/openid）
var SENSITIVE_META_KEYS = [
  'name', 'nickname', 'openid', 'openId', 'unionid', 'phone', 'mobile',
  'avatar', 'avatarUrl', 'recordPath', 'recordFile', 'recordUrl', 'tempFilePath',
  'location', 'latitude', 'longitude', 'address'
];

var META_MAX_CHARS = 600;   // meta 序列化长度上限
var CHARS_MAX_COUNT = 30;   // literacy 事件 meta.chars 上限（关卡 10 题留余量）

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

/** 毫秒时间戳 → 本地日期串（与 checkin/learning-stats 同口径） */
function dayStr(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 读取账本（缺失/损坏返回空账本结构，不抛错——损坏自愈见 load） */
function load(adapter) {
  var raw = null;
  try { raw = adapter.get(LEDGER_KEY); } catch (e) { raw = null; }
  if (raw && typeof raw === 'object' && Array.isArray(raw.events)) {
    return { v: LEDGER_VERSION, events: raw.events };
  }
  return { v: LEDGER_VERSION, events: [] };
}

/** 生成事件 id：evt_<基36时间戳>_<4位随机> */
function makeEventId(ts, random) {
  var rnd = random || Math.random;
  var r = '';
  for (var i = 0; i < 4; i++) {
    r += Math.floor(rnd() * 36).toString(36);
  }
  return 'evt_' + ts.toString(36) + '_' + r;
}

/** meta 校验：敏感字段 / 超长 / chars 超量。返回 reason 字符串或 '' */
function metaProblem(meta) {
  if (meta === undefined || meta === null) return '';
  if (typeof meta !== 'object' || Array.isArray(meta)) return 'meta_not_object';
  for (var k in meta) {
    if (Object.prototype.hasOwnProperty.call(meta, k) &&
        SENSITIVE_META_KEYS.indexOf(k) >= 0) return 'sensitive';
  }
  if (Array.isArray(meta.chars) && meta.chars.length > CHARS_MAX_COUNT) return 'chars_too_many';
  var s = '';
  try { s = JSON.stringify(meta); } catch (e) { return 'meta_not_serializable'; }
  if (s.length > META_MAX_CHARS) return 'meta_too_large';
  return '';
}

/** 事件体校验（契约冻结字段）。返回 reason 字符串或 '' */
function validateEvent(ev) {
  if (!ev || typeof ev !== 'object') return 'not_object';
  if (!ev.type || !EVENTS.hasOwnProperty(toEnumKey(ev.type)) ) {
    // 允许直接传枚举值本身
    var vals = Object.keys(EVENTS).map(function (k) { return EVENTS[k]; });
    if (vals.indexOf(ev.type) < 0) return 'bad_type';
  }
  if (DOMAINS.indexOf(ev.domain) < 0) return 'bad_domain';
  if (typeof ev.contentKey !== 'string' || !ev.contentKey) return 'bad_contentKey';
  if (ev.score !== undefined && ev.score !== null &&
      (typeof ev.score !== 'number' || ev.score < 0 || ev.score > 100)) return 'bad_score';
  return metaProblem(ev.meta);
}

function toEnumKey(type) {
  var map = {
    lesson_complete: 'LESSON_COMPLETE', classic_complete: 'CLASSIC_COMPLETE',
    poem_recite_pass: 'POEM_RECITE_PASS', dictation_done: 'DICTATION_DONE',
    literacy_pass: 'LITERACY_PASS', wrong_resolved: 'WRONG_RESOLVED'
  };
  return map[type] || '';
}

/**
 * 追加一条学习事件（幂等去重：同 day+type+contentKey 只留一条）。
 * @param {object} ctx { adapter, now, random? }
 * @param {object} event { type, domain, contentKey, score?, meta?, id? }
 * @returns {{ ok: boolean, event?: object, reason?: string }}
 *   reason: 'dup' 幂等命中 | 校验 reason | 'write_failed' 落盘失败
 */
function append(ctx, event) {
  var now = (ctx && ctx.now) || 0;
  var adapter = ctx && ctx.adapter;
  if (!adapter) return { ok: false, reason: 'no_adapter' };

  var problem = validateEvent(event);
  if (problem) return { ok: false, reason: problem };

  var data = load(adapter);
  var ts = event.ts || now;
  var day = event.day || dayStr(ts);

  // 幂等去重（契约 §3.4：同一天同类型同内容只算一次完成）
  for (var i = 0; i < data.events.length; i++) {
    var e = data.events[i];
    if (e.day === day && e.type === event.type && e.contentKey === event.contentKey) {
      return { ok: false, reason: 'dup', event: e };
    }
  }

  var clean = {
    id: event.id || makeEventId(ts, ctx.random),
    ts: ts,
    day: day,
    type: event.type,
    domain: event.domain,
    contentKey: event.contentKey
  };
  if (typeof event.score === 'number') clean.score = event.score;
  if (event.meta && typeof event.meta === 'object') clean.meta = event.meta;

  data.events.push(clean);

  // FIFO 容量淘汰：超出上限移除最旧（当前写入的不在淘汰范围起点，天然保留）
  var max = DEFAULT_MAX_EVENTS;
  if (data.events.length > max) {
    data.events = data.events.slice(data.events.length - max);
  }

  var saved = false;
  try { saved = adapter.set(LEDGER_KEY, data); } catch (e) { saved = false; }
  if (!saved) return { ok: false, reason: 'write_failed' };
  return { ok: true, event: clean };
}

/**
 * 查询事件（按注入的过滤条件）。
 * @param {object} ctx { adapter }
 * @param {object} [opts] { sinceDay?, type?, domain?, limit? }
 * @returns {Array} 按时间倒序（最新在前）
 */
function list(ctx, opts) {
  var o = opts || {};
  var data = load(ctx && ctx.adapter);
  var out = data.events.filter(function (e) {
    if (o.sinceDay && e.day < o.sinceDay) return false;
    if (o.type && e.type !== o.type) return false;
    if (o.domain && e.domain !== o.domain) return false;
    return true;
  });
  out.sort(function (a, b) { return b.ts - a.ts; });
  if (o.limit && o.limit > 0) out = out.slice(0, o.limit);
  return out;
}

/** 事件总数 */
function count(ctx) {
  return load(ctx && ctx.adapter).events.length;
}

/** 判断某事件是否已存在（幂等判定用，供测试与上层预检） */
function has(ctx, day, type, contentKey) {
  var data = load(ctx && ctx.adapter);
  for (var i = 0; i < data.events.length; i++) {
    var e = data.events[i];
    if (e.day === day && e.type === type && e.contentKey === contentKey) return true;
  }
  return false;
}

module.exports = {
  LEDGER_KEY: LEDGER_KEY,
  EVENTS: EVENTS,
  DOMAINS: DOMAINS,
  dayStr: dayStr,
  append: append,
  list: list,
  count: count,
  has: has
};
