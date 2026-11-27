/**
 * today-plan.js — 今日计划输出（连续学习内核 T2-C，纯函数）
 *
 * 契约：Obsidian《伴学小程序_连续学习T1_契约与范围冻结_20261112.md》§五（冻结）
 *
 * ★ 三处同源（T1 验收核心）：首页首屏 / 学习中枢顶部 / 完成页下一步，
 *   三处都调 buildTodayPlan——同 ctx.now 输入 → 输出深度相等（p6-c 锁死）。
 *
 * 主任务优先级（契约 §5.2）：
 *   1. 复习包非空 → 复习包第一项（kind='review'，reason='review_due'）
 *   2. psa:progress 有 in_progress → 继续该课（沿用 practice-hub findInProgress）
 *   3. 最近 7 天有错题 → 错题重练（reason='recent_wrong'）
 *   4. 否则 → 下一节新课（reason='next_lesson'）
 *   5. 全无 → 听写兜底（与 practice-hub 现有口径一致）
 *
 * 回退链（契约 §5.4，任务单 §二.7）：
 *   - 功能开关 continuousLearning=false → mode='legacy'，UI 读 fallback（= practice-hub 原结果）
 *   - 账本/复习态损坏 → review-planner/ledger 自愈重建，本模块照常输出 kernel
 *   - 本函数任何异常 → catch 后返回 legacy 结构（degraded:true 供诊断埋点），不白屏
 *
 * deepLink 说明：映射为结构化默认值（T3 接线时按各页真实参数校准，只改本文件 DEEP_LINK 段）。
 * 输入 courseSnapshot.units 的 lessons[].state 必须已合并 psa:progress 状态
 * （与现有 practice-hub.buildTasks 的输入同源同形，页面侧已具备该装配）。
 */

var PracticeHub = require('./practice-hub.js');
var Planner = require('./review-planner.js');
var Ledger = require('./learning-ledger.js');

var FLAGS_KEY = 'psa:featureFlags';
var CHECKIN_KEY = 'psa:checkin';
var WRONG_BOOK_KEY = 'psa:wrongBook';
var DICTATION_KEY = 'psa:dictation';

var POLICY_VERSION = Planner.POLICY.policyVersion;

/** 任务级估时（分钟，表现层常量，T4 可调） */
var EST_MINUTES = { lesson: 5, dictation: 5, wrong: 5, literacy: 3, classic: 5 };

/** bookKey（g2_t1）→ { gradeId: 'g2', termId: 't1' } */
function splitBookKey(bookKey) {
  var parts = String(bookKey || '').split('_');
  return { gradeId: parts[0] || '', termId: parts[1] || '' };
}

/** 读错题本条目数组（容错） */
function readWrongItems(adapter) {
  try {
    var wb = adapter.get(WRONG_BOOK_KEY);
    if (wb && wb.items && typeof wb.items === 'object') {
      return Object.keys(wb.items).map(function (k) { return wb.items[k]; });
    }
  } catch (e) {}
  return [];
}

/** 读听写错词数组（容错） */
function readDictationItems(adapter) {
  try {
    var d = adapter.get(DICTATION_KEY);
    if (d && d.wrong && typeof d.wrong === 'object') {
      return Object.keys(d.wrong).map(function (k) { return d.wrong[k]; });
    }
  } catch (e) {}
  return [];
}

/** 读打卡状态（容错） */
function readCheckin(adapter) {
  try {
    var c = adapter.get(CHECKIN_KEY);
    if (c && typeof c === 'object') return c;
  } catch (e) {}
  return null;
}

/** 功能开关（缺省=连续学习开启；显式 false 才关闭） */
function featureEnabled(adapter) {
  try {
    var f = adapter.get(FLAGS_KEY);
    if (f && typeof f === 'object' && f.continuousLearning === false) return false;
  } catch (e) {}
  return true;
}

// ---------- deepLink 映射（T3 校准段） ----------

function lessonDeepLink(bookKey, unitId, lessonId) {
  var g = splitBookKey(bookKey);
  // lesson 页真实参数口径（lesson.js practiceUrl 同款）：grade/term/subject/unit/lesson
  return '/pages/lesson/lesson?grade=' + encodeURIComponent(g.gradeId) + '&term=' + encodeURIComponent(g.termId) +
    '&subject=chinese&unit=' + encodeURIComponent(unitId) + '&lesson=' + encodeURIComponent(lessonId) + '&from=today';
}

function dictationDeepLink(bookKey, unitId) {
  var g = splitBookKey(bookKey);
  // dictation 页真实参数口径：grade/term/unit（+range）；复习入口带 autostart 直进
  return '/pages/dictation/dictation?grade=' + encodeURIComponent(g.gradeId) + '&term=' + encodeURIComponent(g.termId) +
    (unitId ? '&unit=' + encodeURIComponent(unitId) : '') + '&from=today&autostart=1';
}

/** 复习项 deepLink（按 domain 分派；古诗=两阶段问答卡入口（平野拍板：先轻量问答再无提示背诵）） */
function reviewDeepLink(item) {
  var ck = item.contentKey || '';
  if (ck.indexOf('poem:') === 0) {
    // 阶段一问答卡 → 通过后由问答卡携带 reviewCk 进入 recite（第二阶段）
    return '/packages/poetstar/review?poemId=' + ck.slice(5) + '&ck=' + encodeURIComponent(ck);
  }
  if (ck.indexOf('lesson:') === 0) {
    // lesson 页真实参数口径：grade/term/subject/unit/lesson（lesson.js practiceUrl 同款）
    var it = item.meta || {};
    var g = splitBookKey(it.bookKey || '');
    // T4-3 真机整改 T3-2：存量复习项 meta 无 unitId（旧版 onLearned 丢弃）→ 兜底从 contentKey 解析。
    //   contentKey = lesson:<grade>/<term>/<subject>/<unitId>/<lessonId>，取 parts[3]/parts[4]；
    //   已有值优先（仅对应字段为空时兜底）—— 只补 unitId 修不了存量，必须在此兜底。
    var uid = it.unitId || '';
    var lid = it.lessonId || '';
    if (!uid || !lid) {
      var parts = ck.slice(7).split('/');
      if (!uid && parts[3]) uid = parts[3];
      if (!lid && parts[4]) lid = parts[4];
    }
    return '/pages/lesson/lesson?grade=' + encodeURIComponent(g.gradeId) + '&term=' + encodeURIComponent(g.termId) +
      '&subject=chinese&unit=' + encodeURIComponent(uid) + '&lesson=' + encodeURIComponent(lid) + '&from=today';
  }
  if (ck.indexOf('classic:') === 0) return '/pages/classic/classic?from=today';
  if (ck.indexOf('dict:') === 0) return '/pages/wrong-book/wrong-book?from=today'; // 错词重练入口在错题本页（startRun fromWrong 链路）
  if (ck.indexOf('wrong:') === 0) return '/pages/wrong-book/wrong-book?from=today';
  if (ck.indexOf('zi:') === 0) return '/pages/practice-zi/practice-zi?from=today';
  return '';
}

// ---------- 任务构造 ----------

function daysSinceLearned(item, now) {
  var days = Math.floor((now - (item.firstLearnedAt || 0)) / 86400000);
  if (days < 0) days = 0;
  return days;
}

/** 复习主任务（来自复习包第一项） */
function reviewMainTask(item, estimatedMinutes, now) {
  return {
    kind: 'review',
    contentKey: item.contentKey,
    title: item.title ? '复习《' + item.title + '》' : '复习任务',
    subText: daysSinceLearned(item, now) + ' 天前学的 · 约 ' + estimatedMinutes + ' 分钟',
    deepLink: reviewDeepLink(item),
    reason: 'review_due',
    estimatedMinutes: estimatedMinutes,
    domain: item.domain
  };
}

/** 任务级主任务（来自 practice-hub primary：lesson/dictation/wrong/literacy） */
function baseMainTask(base, bookKey) {
  var mode = base.primaryMode;
  var task = base.tasks[mode] || {};
  var contentKey = '';
  var deepLink = '';
  if (mode === 'lesson') {
    contentKey = 'lesson:' + bookKey.replace('_', '/') + '/chinese/' + task.unitId + '/' + task.lessonId;
    deepLink = lessonDeepLink(bookKey, task.unitId, task.lessonId);
  } else if (mode === 'dictation') {
    deepLink = dictationDeepLink(bookKey, task.unitId);
  } else if (mode === 'wrong') {
    deepLink = '/pages/wrong-book/wrong-book?from=today';
  } else if (mode === 'literacy') {
    deepLink = '/pages/practice-zi/practice-zi?from=today';
  }
  return {
    kind: mode,
    contentKey: contentKey,
    title: task.titleText || '',
    subText: task.subText || '',
    deepLink: deepLink,
    reason: base.primary.reason || '',
    estimatedMinutes: EST_MINUTES[mode] || 5,
    domain: mode
  };
}

/** 找到除 excludeLessonId 外第一个未开始课程（afterComplete 用） */
function findNextNotStarted(units, excludeLessonId) {
  for (var i = 0; i < units.length; i++) {
    var u = units[i];
    if (!u || u.isLocked) continue;
    var lessons = u.lessons || [];
    for (var j = 0; j < lessons.length; j++) {
      var l = lessons[j];
      if (l && l.id !== excludeLessonId && (!l.state || l.state === 'not_started')) {
        return { unit: u, lesson: l };
      }
    }
  }
  return null;
}

/**
 * afterComplete 推导（契约 §5.2：复习包剩余项 → 新课；不让各页自造文案）。
 * 排除刚完成的 mainTask（复习项按 contentKey、课程按 lessonId）。
 */
function deriveAfterComplete(ctx, input, base, pack, mainTask, now) {
  var units = (input.courseSnapshot && input.courseSnapshot.units) || [];
  var bookKey = base.bookKey;
  var wrong = base.wrong;

  function lessonTask(unit, lesson) {
    return {
      kind: 'lesson',
      contentKey: 'lesson:' + bookKey.replace('_', '/') + '/chinese/' + (unit.id || '') + '/' + (lesson.id || ''),
      title: '开始《' + (lesson.title || '') + '》',
      subText: (unit.name || '') + ' · 完成有结果',
      deepLink: lessonDeepLink(bookKey, unit.id || '', lesson.id || ''),
      reason: 'next_lesson',
      estimatedMinutes: EST_MINUTES.lesson,
      domain: 'lesson'
    };
  }
  function dictationTask() {
    var t = base.tasks.dictation || {};
    return {
      kind: 'dictation',
      contentKey: '',
      title: t.titleText || '听写练习',
      subText: t.subText || '写完自己对答案，错词自动记录',
      deepLink: dictationDeepLink(bookKey, t.unitId || ''),
      reason: 'dictation_fallback',
      estimatedMinutes: EST_MINUTES.dictation,
      domain: 'dictation'
    };
  }
  function wrongTask() {
    var t = base.tasks.wrong || {};
    return {
      kind: 'wrong',
      contentKey: '',
      title: t.titleText || '',
      subText: t.subText || '',
      deepLink: '/pages/wrong-book/wrong-book?from=today',
      reason: 'recent_wrong',
      estimatedMinutes: EST_MINUTES.wrong,
      domain: 'wrong'
    };
  }

  // 1. 复习包剩余项（排除刚完成的复习项）
  if (pack && pack.items && pack.items.length) {
    for (var i = 0; i < pack.items.length; i++) {
      var item = pack.items[i];
      if (item.contentKey && item.contentKey === mainTask.contentKey) continue;
      var r = {
        kind: 'review',
        contentKey: item.contentKey,
        title: item.title ? '复习《' + item.title + '》' : '复习任务',
        subText: daysSinceLearned(item, now) + ' 天前学的 · 约 ' + Planner.POLICY.reviewPackMaxMinutes + ' 分钟',
        deepLink: reviewDeepLink(item),
        reason: 'review_due',
        estimatedMinutes: Planner.POLICY.reviewPackMaxMinutes,
        domain: item.domain
      };
      return r;
    }
  }

  // 2. 主任务是复习 → 优先续课程；主任务是课程 → 优先下一课
  if (mainTask.kind !== 'lesson') {
    var inProg = PracticeHub.findInProgress(units);
    if (inProg) return lessonTask(inProg.unit, inProg.lesson);
  }
  var excludeLessonId = mainTask.kind === 'lesson' ? (mainTask.contentKey.split('/').pop() || '') : '';
  var next = findNextNotStarted(units, excludeLessonId);
  if (next) return lessonTask(next.unit, next.lesson);

  // 3. 错题（刚做过错题的不再连排两次）
  if (mainTask.kind !== 'wrong' && wrong && wrong.recent > 0) return wrongTask();

  // 4. 听写兜底
  return dictationTask();
}

// ---------- legacy 结构 ----------

function buildLegacyPlan(base, checkin, today) {
  return {
    day: today,
    policyVersion: POLICY_VERSION,
    mode: 'legacy',
    degraded: false,
    mainTask: null,
    reviewPack: null,
    afterComplete: null,
    streak: {
      days: (checkin && checkin.streak) || 0,
      todayDone: !!(checkin && checkin.lastDate === today)
    },
    fallback: { primaryMode: base.primaryMode, primary: base.primary, tasks: base.tasks, wrong: base.wrong, bookKey: base.bookKey }
  };
}

// ---------- 表现层投影（T4-3 T1-1） ----------

var KIND_LABELS = { review: '复习', lesson: '单元练习', dictation: '听写', literacy: '识字闯关', wrong: '错题重练' };

/**
 * toCardView(plan) — 把 buildTodayPlan 的输出投影成「今天先做」主卡视图对象（纯函数）。
 *
 * T4-3：首页与中枢两处「今天先做」主卡共用此投影，统一 reviewCount 口径。
 *   - 不改 buildTodayPlan 的任何输出字段（p6-c 契约锁死；本函数只读 plan）。
 *   - 兼容 legacy/degraded（mode !== 'kernel' 或无 mainTask → 返回 null，调用方走 legacy 兜底）。
 *
 * 返回 { kind, kindLabel, title, subText, deepLink, cta, reviewHint } 或 null。
 *   reviewHint：复习包剩余项数文案（= reviewPack.items.length - (mainTask.kind==='review' ? 1 : 0)），
 *   ≤ 0 或无复习包时为 ''（调用方按 truthy 渲染）。
 */
function toCardView(plan) {
  if (!plan || plan.mode !== 'kernel' || !plan.mainTask) return null;
  var mt = plan.mainTask;
  var packCount = (plan.reviewPack && plan.reviewPack.items) ? plan.reviewPack.items.length : 0;
  var hint = packCount - (mt.kind === 'review' ? 1 : 0);
  return {
    kind: mt.kind,
    kindLabel: KIND_LABELS[mt.kind] || '任务',
    title: mt.title || '',
    subText: mt.subText || '',
    deepLink: mt.deepLink || '',
    cta: '继续今天的学习',
    reviewHint: hint > 0 ? '复习包还有 ' + hint + ' 项，做完这项继续' : '',
    // task-card hero 态读取字段（mode/state 用于 tc-review/tc-done 类派生）
    mode: mt.kind === 'review' ? 'review' : mt.kind,
    state: 'idle'
  };
}

// ---------- 主入口 ----------

/**
 * 构建今日计划（契约 §5.1 冻结输出结构）。
 * @param {object} ctx { adapter, now }
 * @param {object} input { gradeId, termId, courseSnapshot?: { units }, preferredMode? }
 * @returns {Plan}
 */
function buildTodayPlan(ctx, input) {
  var o = input || {};
  var now = (ctx && ctx.now) || 0;
  var adapter = ctx && ctx.adapter;
  var today = Planner.dayStr(now);

  // legacy 判定：无 adapter（环境异常防御）或开关关闭（任何异常在下方 catch 兜底）
  if (!adapter || !featureEnabled(adapter)) {
    var baseL = PracticeHub.buildTasks({
      units: (o.courseSnapshot && o.courseSnapshot.units) || [],
      wrongBookItems: readWrongItems(adapter),
      dictationItems: readDictationItems(adapter),
      preferredMode: o.preferredMode || '',
      now: now,
      gradeId: o.gradeId || '',
      termId: o.termId || ''
    });
    return buildLegacyPlan(baseL, readCheckin(adapter), today);
  }

  try {
    var bookKey = PracticeHub.deriveBookKey(o.gradeId, o.termId);
    var base = PracticeHub.buildTasks({
      units: (o.courseSnapshot && o.courseSnapshot.units) || [],
      wrongBookItems: readWrongItems(adapter),
      dictationItems: readDictationItems(adapter),
      preferredMode: o.preferredMode || '',
      now: now,
      gradeId: o.gradeId || '',
      termId: o.termId || ''
    });
    var pack = Planner.buildReviewPack(ctx, { now: now, bookKey: bookKey });

    var mainTask = (pack.items && pack.items.length)
      ? reviewMainTask(pack.items[0], Math.max(1, Math.min(pack.estimatedMinutes, Planner.POLICY.reviewPackMaxMinutes)), now)
      : baseMainTask(base, bookKey);

    var afterComplete = adapter
      ? deriveAfterComplete(ctx, o, base, pack, mainTask, now)
      : null;

    var checkin = readCheckin(adapter);

    return {
      day: today,
      policyVersion: POLICY_VERSION,
      mode: 'kernel',
      degraded: false,
      mainTask: mainTask,
      reviewPack: pack,
      afterComplete: afterComplete,
      streak: {
        days: (checkin && checkin.streak) || 0,
        todayDone: !!(checkin && checkin.lastDate === today)
      },
      fallback: null
    };
  } catch (e) {
    // 契约 §5.4：任何异常回 legacy，不白屏、不阻塞原学习
    try {
      var baseF = PracticeHub.buildTasks({
        units: (o.courseSnapshot && o.courseSnapshot.units) || [],
        wrongBookItems: readWrongItems(adapter),
        dictationItems: readDictationItems(adapter),
        preferredMode: o.preferredMode || '',
        now: now,
        gradeId: o.gradeId || '',
        termId: o.termId || ''
      });
      var legacy = buildLegacyPlan(baseF, adapter ? readCheckin(adapter) : null, today);
      legacy.degraded = true;
      return legacy;
    } catch (e2) {
      // 连 practice-hub 都失败（无课程数据）：最小 legacy 骨架，首页可读 primaryMode 渲染兜底
      return {
        day: today, policyVersion: POLICY_VERSION, mode: 'legacy', degraded: true,
        mainTask: null, reviewPack: null, afterComplete: null,
        streak: { days: 0, todayDone: false },
        fallback: { primaryMode: 'dictation', primary: null, tasks: null, wrong: { total: 0, recent: 0 }, bookKey: '' }
      };
    }
  }
}

module.exports = {
  FLAGS_KEY: FLAGS_KEY,
  EST_MINUTES: EST_MINUTES,
  buildTodayPlan: buildTodayPlan,
  toCardView: toCardView,
  reviewDeepLink: reviewDeepLink
};
