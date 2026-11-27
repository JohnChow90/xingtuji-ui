/**
 * review-planner.js — 复习调度引擎（连续学习内核 T2-B，纯函数）
 *
 * 契约：Obsidian《伴学小程序_连续学习T1_契约与范围冻结_20261112.md》§四/§六（冻结，字段不改名）
 * 存储：psa:reviewState —— 纯本地，不进 progress-sync SYNC_KEYS
 *
 * 红线（契约 §四.3，任务单 §二.5）：
 *   - 三态单向晋升 learning → reviewing → stable；失败不降档只推迟 dueAt
 *   - psa:poetstarProgress 只读（星卡等级永不因复习失败下降）——本模块不引用该键，
 *     它的读取发生在调用方（today-plan / T3 接线），本模块只接收已读出的数据
 *   - mastered 语义不改：复习结果不写 poetstarProgress
 *
 * 间隔阶梯（lp-v1）：3 → 7 → 14 → 30 → 30（低频抽检）
 *   创建即视为「当天主动回忆通过」（任务单 §二.4：当天回忆属学习环节）→ dueAt = 学习日+D3
 *   D3 通过 → reviewing · +D7；D7 通过 → stable · +14；14 通过 → +30；30 循环
 *   失败 → dueAt=次日 · failCount+1 · interval=1（记住失败前间隔 preFailInterval）
 *   失败后重试通过 → 原间隔续走（ladderNext(preFailInterval)，不是从头 D3）
 *
 * 古诗复习两阶段（平野拍板 2026-11-12，契约 §四.3）：问答+背诵均通过才算复习通过，
 *   reviewPassRequiresBothStages=true 可配置；本模块只接收最终 pass/fail 判定，
 *   两阶段交互编排属 T3 接线层。
 */

var Ledger = require('./learning-ledger.js');

var REVIEW_KEY = 'psa:reviewState';
var REVIEW_VERSION = 1;

/** lp-v1 策略参数（契约 §六.2 冻结；页面文案禁止写死间隔数字，一律读此处） */
var POLICY = {
  policyVersion: 'lp-v1',
  firstReviewDelayDays: 3,     // 首次延迟复习 D3，可调 2-4
  weekCheckDays: 7,            // 一周检验 D7
  stableIntervals: [14, 30],   // stable 后 14/30
  stableRecheckDays: 30,       // stable 低频抽检
  retryAfterFailDays: 1,       // 失败次日重试
  reviewPassRequiresBothStages: true, // 古诗复习两阶段判定（平野拍板）
  reviewPackMaxItems: 5,       // 每日复习包上限
  reviewPackMaxMinutes: 3,     // 或约 3 分钟
  ledgerMaxEvents: 500,
  reviewMaxItems: 800,
  backfillWindowDays: 30,
  versionedAt: '2026-11-12'
};

var STATE = { LEARNING: 'learning', REVIEWING: 'reviewing', STABLE: 'stable' };

var DAY_MS = 86400000;

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function dayStr(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 日期串 +n 天 → 日期串 */
function addDays(day, n) {
  var d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 日期串 → 当日 0 点毫秒 */
function tsOfDay(day) {
  return new Date(day + 'T00:00:00').getTime();
}

/** 间隔阶梯下一跳（契约状态机）：3→7→14→30→30 */
function ladderNext(interval) {
  if (interval <= POLICY.firstReviewDelayDays) return POLICY.weekCheckDays;
  if (interval <= POLICY.weekCheckDays) return POLICY.stableIntervals[0];
  if (interval <= POLICY.stableIntervals[0]) return POLICY.stableIntervals[1];
  return POLICY.stableRecheckDays;
}

/** 阶梯间隔对应的状态 */
function stateForInterval(interval) {
  if (interval <= POLICY.firstReviewDelayDays) return STATE.LEARNING;
  if (interval <= POLICY.weekCheckDays) return STATE.REVIEWING;
  return STATE.STABLE;
}

/** 读取复习态（损坏自愈：形状不对返回全新结构，不抛错） */
function load(adapter) {
  var raw = null;
  try { raw = adapter.get(REVIEW_KEY); } catch (e) { raw = null; }
  if (raw && typeof raw === 'object' && raw.v === REVIEW_VERSION &&
      raw.items && typeof raw.items === 'object' && !Array.isArray(raw.items)) {
    return raw;
  }
  return { v: REVIEW_VERSION, policyVersion: POLICY.policyVersion, backfill: null, items: {} };
}

/** 写回（静默失败） */
function save(adapter, data) {
  try { return adapter.set(REVIEW_KEY, data) !== false; } catch (e) { return false; }
}

/** 构造新 Item（契约 §4.2 冻结字段） */
function newItem(spec, now) {
  var dueDay = spec.dueDay || dayStr(spec.dueAt || now);
  return {
    contentKey: spec.contentKey,
    domain: spec.domain || '',
    title: spec.title || '',
    meta: spec.meta || {},
    state: spec.state || STATE.LEARNING,
    firstLearnedAt: spec.firstLearnedAt || now,
    lastReviewedAt: spec.lastReviewedAt || 0,
    dueAt: tsOfDay(dueDay),
    dueDay: dueDay,
    intervalDays: spec.intervalDays || POLICY.firstReviewDelayDays,
    streak: spec.streak || 0,
    failCount: spec.failCount || 0,
    lastResult: spec.lastResult || '',
    preFailInterval: spec.preFailInterval || 0,
    policyVersion: POLICY.policyVersion
  };
}

/**
 * upsert 复习项。已存在：只补缺失的展示字段（title/meta 空位），**不动 state/dueAt/进度**（回填不改已有进度）。
 * 容量超限淘汰（契约 §4.5）：先淘汰 stable 且 90 天未复习的，再淘汰最旧；刚写入的条目不淘汰。
 * @returns {{ created: boolean, item: object, evicted: number }}
 */
function ensureItem(ctx, spec) {
  var now = (ctx && ctx.now) || 0;
  var adapter = ctx && ctx.adapter;
  if (!adapter || !spec || !spec.contentKey) return { created: false, item: null, evicted: 0 };
  var data = load(adapter);
  var existed = data.items[spec.contentKey];
  if (existed) {
    if (!existed.title && spec.title) existed.title = spec.title;
    if ((!existed.meta || !Object.keys(existed.meta).length) && spec.meta) existed.meta = spec.meta;
    data.items[spec.contentKey] = existed;
    save(adapter, data);
    return { created: false, item: existed, evicted: 0 };
  }
  var item = newItem(spec, now);
  data.items[spec.contentKey] = item;

  // 容量淘汰
  var evicted = 0;
  var keys = Object.keys(data.items);
  var max = POLICY.reviewMaxItems;
  if (keys.length > max) {
    var ninetyDays = 90 * DAY_MS;
    var evictable = keys.filter(function (k) { return k !== spec.contentKey; });
    // 池1：stable 且 90 天未复习（lastReviewedAt 缺省看 firstLearnedAt）
    var pool1 = evictable.filter(function (k) {
      var it = data.items[k];
      return it.state === STATE.STABLE &&
        now - ((it.lastReviewedAt || it.firstLearnedAt) || 0) > ninetyDays;
    }).sort(function (a, b) {
      return (data.items[a].lastReviewedAt || data.items[a].firstLearnedAt || 0) -
             (data.items[b].lastReviewedAt || data.items[b].firstLearnedAt || 0);
    });
    // 池2：其余按最近活跃时间最旧优先
    var rest = evictable.filter(function (k) { return pool1.indexOf(k) < 0; }).sort(function (a, b) {
      return (data.items[a].lastReviewedAt || data.items[a].firstLearnedAt || 0) -
             (data.items[b].lastReviewedAt || data.items[b].firstLearnedAt || 0);
    });
    var queue = pool1.concat(rest);
    while (Object.keys(data.items).length > max && queue.length) {
      delete data.items[queue.shift()];
      evicted++;
    }
  }
  save(adapter, data);
  return { created: true, item: item, evicted: evicted };
}

/**
 * 学习事件 → 复习项（契约 §4.4 新事件入口）。
 * lesson/classic/poem：按事件 contentKey 建项（dueAt=学习日+D3，当天回忆视为通过）。
 * literacy_pass：按 meta.chars 逐字建项（单字粒度，平野拍板；答错字走 wrong 链路不在此列）。
 * dictation_done：会话级事件，不建项（错词项由 T3 markWrong 钩子/回填生成）。
 * wrong_resolved：复练答对 = 该错题复习通过 → 走 applyReviewResult。
 * @returns {{ created: number, items: Array, advanced?: object }}
 */
function onLearned(ctx, event) {
  var now = (ctx && ctx.now) || 0;
  if (!event || !event.type) return { created: 0, items: [] };
  var type = event.type;
  var meta = event.meta || {};

  // 复练答对：错题复习通过（契约：复练成功必须留事件并推进复习状态）
  if (type === Ledger.EVENTS.WRONG_RESOLVED) {
    var adv = applyReviewResult(ctx, event.contentKey, true, { now: now });
    return { created: adv.created || 0, items: adv.item ? [adv.item] : [], advanced: adv };
  }

  if (type === Ledger.EVENTS.DICTATION_DONE) {
    return { created: 0, items: [] }; // 会话级，无单点复习项
  }

  var day = dayStr(now);

  // 识字闯关：单字粒度（契约 §二.2 / 平野拍板）
  if (type === Ledger.EVENTS.LITERACY_PASS) {
    var chars = Array.isArray(meta.chars) ? meta.chars : [];
    // 事件级 contentKey = 'zi:<bookKey>-u<关卡>'（带前缀）；项级 = 'zi:<关卡>:<字>|<拼音>'
    var levelKey = String(event.contentKey || '').replace(/^zi:/, '');
    var created = 0, items = [];
    for (var i = 0; i < chars.length; i++) {
      var cp = String(chars[i] || '');
      if (!cp || cp.indexOf('|') < 0) continue;
      var charKey = 'zi:' + levelKey + ':' + cp;
      var r = ensureItem(ctx, {
        contentKey: charKey,
        domain: 'literacy',
        title: cp.split('|')[0],
        meta: { bookKey: meta.bookKey || '', levelNo: meta.levelNo || 0 },
        firstLearnedAt: now,
        intervalDays: POLICY.firstReviewDelayDays,
        dueDay: addDays(day, POLICY.firstReviewDelayDays),
        state: STATE.LEARNING
      });
      if (r.created) created++;
      items.push(r.item);
    }
    return { created: created, items: items };
  }

  // lesson / classic / poem：整点建项
  var domain = event.domain || '';
  var r2 = ensureItem(ctx, {
    contentKey: event.contentKey,
    domain: domain,
    title: meta.title || '',
    // T4-3 真机整改 T3-1：补 unitId —— 事件里本来就有（lesson.js recordLearned meta.unitId），
    //   旧版组装时丢弃 → 存量复习项 meta 无 unitId → reviewDeepLink 生成 unit= 空链接（真机 F13 根因）
    meta: { bookKey: meta.bookKey || '', unitId: meta.unitId || '', lessonId: meta.lessonId || '', poetId: meta.poetId || '' },
    firstLearnedAt: now,
    intervalDays: POLICY.firstReviewDelayDays,
    dueDay: addDays(day, POLICY.firstReviewDelayDays),
    state: STATE.LEARNING
  });
  return { created: r2.created ? 1 : 0, items: [r2.item] };
}

/**
 * 复习结果回写（状态机推进，契约 §4.3）。
 * @param {boolean} pass 两阶段判定后的最终结果（古诗=问答+背诵均过；其他域=问答过）
 * @returns {{ ok, item?, reason? }} reason: 'no_item' 无此复习项（不硬造进度）
 */
function applyReviewResult(ctx, contentKey, pass, opts) {
  var now = (opts && opts.now) || (ctx && ctx.now) || 0;
  var adapter = ctx && ctx.adapter;
  if (!adapter || !contentKey) return { ok: false, reason: 'bad_param' };
  var data = load(adapter);
  var it = data.items[contentKey];
  if (!it) return { ok: false, reason: 'no_item' };

  var day = dayStr(now);
  it.lastReviewedAt = now;
  it.policyVersion = POLICY.policyVersion;

  if (!pass) {
    // 失败：state 不降档，记住失败前间隔用于续走
    if (it.intervalDays !== POLICY.retryAfterFailDays) {
      it.preFailInterval = it.intervalDays;
    }
    it.intervalDays = POLICY.retryAfterFailDays;
    it.failCount = (it.failCount | 0) + 1;
    it.lastResult = 'fail';
    it.dueDay = addDays(day, POLICY.retryAfterFailDays);
    it.dueAt = tsOfDay(it.dueDay);
    data.items[contentKey] = it;
    data.policyVersion = POLICY.policyVersion;
    save(adapter, data);
    return { ok: true, item: it };
  }

  // 通过：原间隔续走（失败后用 preFailInterval），再沿阶梯前进
  var base = it.preFailInterval || it.intervalDays;
  var next = ladderNext(base);
  it.preFailInterval = 0;
  it.failCount = 0;
  it.streak = (it.streak | 0) + 1;
  it.lastResult = 'pass';
  it.intervalDays = next;
  it.state = stateForInterval(next);
  it.dueDay = addDays(day, next);
  it.dueAt = tsOfDay(it.dueDay);
  data.items[contentKey] = it;
  data.policyVersion = POLICY.policyVersion;
  save(adapter, data);
  return { ok: true, item: it, created: false };
}

/**
 * 每日复习包（契约 §4.5）：到期（dueDay ≤ 今天）且非当天新学；
 * 排序 = dueAt 早 → failCount 多 → 是否当前课本；上限 5 项。
 */
function buildReviewPack(ctx, input) {
  var o = input || {};
  var now = o.now || (ctx && ctx.now) || 0;
  var today = dayStr(now);
  var adapter = ctx && ctx.adapter;
  if (!adapter) return { items: [], estimatedMinutes: 0 };
  var data = load(adapter);
  var due = [];
  Object.keys(data.items).forEach(function (k) {
    var it = data.items[k];
    if (!it) return;
    if (dayStr(it.firstLearnedAt || 0) === today) return; // 当天新学不进包（当天回忆属学习环节）
    if (it.dueDay && it.dueDay <= today) due.push(it);
  });
  due.sort(function (a, b) {
    if (a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;          // 到期早优先
    if ((b.failCount | 0) !== (a.failCount | 0)) return (b.failCount | 0) - (a.failCount | 0); // 失败多优先
    var ab = a.meta && a.meta.bookKey === o.bookKey ? 1 : 0;
    var bb = b.meta && b.meta.bookKey === o.bookKey ? 1 : 0;
    return bb - ab;                                             // 当前课本优先
  });
  var items = due.slice(0, POLICY.reviewPackMaxItems).map(function (it) {
    return {
      contentKey: it.contentKey,
      title: it.title,
      domain: it.domain,
      state: it.state,
      dueDay: it.dueDay,
      failCount: it.failCount,
      bookKey: (it.meta && it.meta.bookKey) || '',
      // T4-3 真机整改 T1-1：补 firstLearnedAt —— 缺省则 daysSinceLearned 按 0 计 → 天数=1970 至今（首页「20773 天前学的」根因）
      firstLearnedAt: it.firstLearnedAt || 0,
      meta: it.meta || {}
    };
  });
  return {
    items: items,
    estimatedMinutes: items.length ? Math.min(POLICY.reviewPackMaxMinutes, items.length) : 0
  };
}

/**
 * 历史回填（契约 §4.4，一次性幂等）。
 * @param {object} sources 全部可选：
 *   wrongBookItems: [{ key, title, gradeId, lastWrongAt }]
 *   dictationWrong: [{ key('字|拼音'), word, pinyin, lastWrongAt }]
 *   masteredPoems:  [{ contentKey, title, updatedAt, poetId }]
 *   literacyLevels: [{ key('bookKey-uN'), updatedAt, chars: ['字|拼音'] }]
 *   无法确定时间的条目 → stable · dueAt=now+30d（低频抽检）
 * @returns {{ done, created, skipped }}
 */
function backfill(ctx, sources) {
  var now = (ctx && ctx.now) || 0;
  var adapter = ctx && ctx.adapter;
  if (!adapter) return { done: false, created: 0, skipped: false };
  var data = load(adapter);
  if (data.backfill && data.backfill.done) return { done: true, created: 0, skipped: true };

  var s = sources || {};
  var day = dayStr(now);
  var tomorrow = addDays(day, 1);
  var windowStart = now - POLICY.backfillWindowDays * DAY_MS;
  var created = 0;
  var i, arr, entry, r;

  // 错题：30 天内 → learning · dueAt=次日
  arr = Array.isArray(s.wrongBookItems) ? s.wrongBookItems : [];
  for (i = 0; i < arr.length; i++) {
    entry = arr[i] || {};
    if (!entry.key) continue;
    if (entry.lastWrongAt && entry.lastWrongAt >= windowStart) {
      r = ensureItem(ctx, {
        contentKey: 'wrong:' + entry.key, domain: 'wrong', title: entry.title || '',
        meta: { bookKey: entry.gradeId || '' }, firstLearnedAt: entry.lastWrongAt,
        intervalDays: POLICY.firstReviewDelayDays, dueDay: tomorrow, state: STATE.LEARNING
      });
      if (r.created) created++;
    } else if (!entry.lastWrongAt) {
      // 无时间戳：低频抽检（契约原文）
      r = ensureItem(ctx, {
        contentKey: 'wrong:' + entry.key, domain: 'wrong', title: entry.title || '',
        meta: { bookKey: entry.gradeId || '' }, firstLearnedAt: now,
        intervalDays: POLICY.stableRecheckDays,
        dueDay: addDays(day, POLICY.stableRecheckDays), state: STATE.STABLE
      });
      if (r.created) created++;
    }
  }

  // 听写错词：30 天内 → learning · dueAt=次日；无时间戳 → 低频抽检
  arr = Array.isArray(s.dictationWrong) ? s.dictationWrong : [];
  for (i = 0; i < arr.length; i++) {
    entry = arr[i] || {};
    if (!entry.key) continue;
    if (entry.lastWrongAt && entry.lastWrongAt >= windowStart) {
      r = ensureItem(ctx, {
        contentKey: 'dict:' + entry.key, domain: 'dictation', title: entry.word || entry.key,
        meta: {}, firstLearnedAt: entry.lastWrongAt,
        intervalDays: POLICY.firstReviewDelayDays, dueDay: tomorrow, state: STATE.LEARNING
      });
      if (r.created) created++;
    } else if (!entry.lastWrongAt) {
      r = ensureItem(ctx, {
        contentKey: 'dict:' + entry.key, domain: 'dictation', title: entry.word || entry.key,
        meta: {}, firstLearnedAt: now,
        intervalDays: POLICY.stableRecheckDays,
        dueDay: addDays(day, POLICY.stableRecheckDays), state: STATE.STABLE
      });
      if (r.created) created++;
    }
  }

  // 已掌握古诗：30 天内 → dueAt = max(次日, updatedAt+D3)
  arr = Array.isArray(s.masteredPoems) ? s.masteredPoems : [];
  for (i = 0; i < arr.length; i++) {
    entry = arr[i] || {};
    if (!entry.contentKey) continue;
    if (entry.updatedAt && entry.updatedAt >= windowStart) {
      var dueDay = dayStr(entry.updatedAt + POLICY.firstReviewDelayDays * DAY_MS);
      if (dueDay < tomorrow) dueDay = tomorrow;
      r = ensureItem(ctx, {
        contentKey: entry.contentKey, domain: 'poem', title: entry.title || '',
        meta: { poetId: entry.poetId || '' }, firstLearnedAt: entry.updatedAt,
        intervalDays: POLICY.firstReviewDelayDays, dueDay: dueDay, state: STATE.LEARNING
      });
      if (r.created) created++;
    } else if (!entry.updatedAt) {
      r = ensureItem(ctx, {
        contentKey: entry.contentKey, domain: 'poem', title: entry.title || '',
        meta: { poetId: entry.poetId || '' }, firstLearnedAt: now,
        intervalDays: POLICY.stableRecheckDays,
        dueDay: addDays(day, POLICY.stableRecheckDays), state: STATE.STABLE
      });
      if (r.created) created++;
    }
  }

  // 识字关卡：30 天内 → 关内字逐字建项（字清单由调用方经 practice-zi 索引提供）
  arr = Array.isArray(s.literacyLevels) ? s.literacyLevels : [];
  for (i = 0; i < arr.length; i++) {
    entry = arr[i] || {};
    var chars = Array.isArray(entry.chars) ? entry.chars : [];
    if (entry.updatedAt && entry.updatedAt >= windowStart && chars.length) {
      var lvlDue = dayStr(entry.updatedAt + POLICY.firstReviewDelayDays * DAY_MS);
      if (lvlDue < tomorrow) lvlDue = tomorrow;
      for (var c = 0; c < chars.length; c++) {
        var cp = String(chars[c] || '');
        if (!cp || cp.indexOf('|') < 0) continue;
        r = ensureItem(ctx, {
          contentKey: 'zi:' + entry.key + ':' + cp, domain: 'literacy', title: cp.split('|')[0],
          meta: { bookKey: (entry.key || '').split('-u')[0] || '' },
          firstLearnedAt: entry.updatedAt,
          intervalDays: POLICY.firstReviewDelayDays, dueDay: lvlDue, state: STATE.LEARNING
        });
        if (r.created) created++;
      }
    }
  }

  // 回填标记：必须重新 load 再写（ensureItem 逐条落库过，用入口快照整体回写会覆盖掉已建项）
  var final = load(adapter);
  final.backfill = { done: true, at: now, policyVersion: POLICY.policyVersion };
  final.policyVersion = POLICY.policyVersion;
  save(adapter, final);
  return { done: true, created: created, skipped: false };
}

/** 是否存在某复习项（接线层判「首学 vs 复习」用，不建项） */
function hasItem(adapter, contentKey) {
  if (!adapter || !contentKey) return false;
  return !!load(adapter).items[contentKey];
}

/** 按状态列出复习项 */
function listByState(ctx, state) {
  var adapter = ctx && ctx.adapter;
  var data = load(adapter);
  return Object.keys(data.items)
    .map(function (k) { return data.items[k]; })
    .filter(function (it) { return it.state === state; });
}

module.exports = {
  REVIEW_KEY: REVIEW_KEY,
  POLICY: POLICY,
  STATE: STATE,
  dayStr: dayStr,
  addDays: addDays,
  ladderNext: ladderNext,
  load: load,
  hasItem: hasItem,
  ensureItem: ensureItem,
  onLearned: onLearned,
  applyReviewResult: applyReviewResult,
  buildReviewPack: buildReviewPack,
  backfill: backfill,
  listByState: listByState
};
