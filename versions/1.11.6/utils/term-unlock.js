/**
 * term-unlock.js — 学期渐进解锁引擎（平野拍板 2026-11-11）
 *
 * 规则（全项目唯一判定出口，各页面禁止自写）：
 *   1. 学期序列：建档学期起跑 → 同年级另一册 → 其后各年级 t1→t2，封顶 g6t2。
 *      起点之前的年级不在序列内（已读年级，见规则 4 恒解锁）；起点之后未解锁学期严格隐藏。
 *   2. 解锁水位 = 学年水位 ∪ 完成链水位（两者取高，拍板口径）：
 *      - 学年水位：孩子当前学期随学年自动解锁（2 月开学下册自动放出，不拦学校进度）；
 *        暑假按下学期 + 下学年上册预开放（沿用 getTermContext 口径）。
 *      - 完成链水位：序列内逐学期判定「该学期全部课 completed」→ 解锁下一学期
 *        （比学年更超前的提前学习需完成制解锁）。扩展诗不在 courses，天然不拦。
 *   3. 严格隐藏：未解锁学期内容一律隐藏（存量用户已学内容也不豁免，判定粒度是学期整体）。
 *   4. 下沿水位：全部早于建档起点的年级（孩子已读过的年级）t1/t2 恒解锁，并入 unlocked；
 *      锚点 = 建档起点（一次固化，不随学年漂移），只增解锁、不回溯上锁。
 */

var Profile = require('./profile.js');
var Progress = require('./progress.js');
var CourseData = require('./course-data.js');

var GRADE_ORDER = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'];

function termKey(gradeId, termId) { return gradeId + '/' + termId; }

/** 建档起点学期：profile.startGrade/startTerm（新档固化）→ 存量按 createdAt 时点推算 → 当前定位兜底 */
function resolveStartTerm(now) {
  var profile = Profile.getProfile();
  if (profile && profile.startGrade && profile.startTerm) {
    return { gradeId: profile.startGrade, termId: profile.startTerm };
  }
  if (profile && profile.createdAt) {
    var at = new Date(profile.createdAt);
    var rec = Profile.recommendGrade(profile.birthYm, at);
    var gradeId = rec.gradeId || profile.gradeId || 'g1';
    var ctx = Profile.getTermContext(at);
    return { gradeId: gradeId, termId: ctx.termId };
  }
  return { gradeId: Profile.getEffectiveGradeId(now) || 'g1', termId: Profile.getTermContext(now).termId };
}

/** 学期序列（纯函数）：起点 → 同年级另一册 → 其后各年级 t1→t2，封顶 g6t2 */
function buildTermSequence(startGradeId, startTermId) {
  var seq = [];
  var gi = GRADE_ORDER.indexOf(startGradeId);
  if (gi < 0) gi = 0;
  var first = startTermId === 't2' ? 't2' : 't1';
  var second = first === 't1' ? 't2' : 't1';
  seq.push({ gradeId: startGradeId, termId: first });
  seq.push({ gradeId: startGradeId, termId: second });
  for (var i = gi + 1; i < GRADE_ORDER.length; i++) {
    seq.push({ gradeId: GRADE_ORDER[i], termId: 't1' });
    seq.push({ gradeId: GRADE_ORDER[i], termId: 't2' });
  }
  return seq;
}

/** 下沿水位（纯函数）：严格早于建档起点的年级（已读年级）t1/t2 全部恒解锁；起点非法或为 g1 时返回空集 */
function lowerBoundUnlocked(startGradeId) {
  var set = {};
  var gi = GRADE_ORDER.indexOf(startGradeId);
  if (gi <= 0) return set; // 非法起点 / g1：无下沿
  for (var i = 0; i < gi; i++) {
    set[termKey(GRADE_ORDER[i], 't1')] = 1;
    set[termKey(GRADE_ORDER[i], 't2')] = 1;
  }
  return set;
}

/** 学年解锁集（纯函数）：当前学期随学年自动解锁；暑假预开放下学年上册 */
function schoolYearUnlocked(now) {
  var ctx = Profile.getTermContext(now);
  var gradeId = Profile.getEffectiveGradeId(now);
  var set = {};
  set[termKey(gradeId, 't1')] = 1; // 同年级 t1 恒在学年水位内（t2 学期时 t1 学年上已过）
  set[termKey(gradeId, ctx.termId)] = 1;
  if (ctx.isSummer && ctx.previewGradeId) {
    set[termKey(ctx.previewGradeId, ctx.previewTermId)] = 1;
  }
  return set;
}

/** 完成链解锁集（纯函数）：序列内逐学期「全部课 completed」→ 解锁下一学期；一旦断链后续全锁 */
function completionChainUnlocked(sequence, termStats) {
  var set = {};
  set[termKey(sequence[0].gradeId, sequence[0].termId)] = 1; // 起点恒解锁
  for (var i = 1; i < sequence.length; i++) {
    var prev = sequence[i - 1];
    var st = termStats[termKey(prev.gradeId, prev.termId)];
    // 前一学期课数未知（课程数据未就绪）→ 保守不解锁后续
    if (!st || st.total <= 0 || st.completed < st.total) break;
    set[termKey(sequence[i].gradeId, sequence[i].termId)] = 1;
  }
  return set;
}

/** 课程数据 → 每学期课数（纯函数）：{ 'g1/t1': { total: 45 } } */
function countByTerm(coursesData) {
  var stats = {};
  (coursesData && coursesData.grades || []).forEach(function (g) {
    (g.terms || []).forEach(function (t) {
      var total = 0;
      (t.subjects || []).forEach(function (s) {
        (s.units || []).forEach(function (u) { total += (u.lessons || []).length; });
      });
      stats[termKey(g.id, t.id)] = { total: total };
    });
  });
  return stats;
}

/** 完成数（读 psa:progress，按 g/t 前缀统计，复用 progress.js 既有口径） */
function completedByTerm() {
  var out = {};
  var all = Progress.getAll();
  Object.keys(all).forEach(function (k) {
    if (all[k] && all[k].state === Progress.STATE.COMPLETED) {
      var parts = k.split('/');
      var key = parts[0] + '/' + parts[1];
      out[key] = (out[key] || 0) + 1;
    }
  });
  return out;
}

// ---------- 页面侧出口（内部缓存课程统计，异步初始化一次） ----------

var _courseStats = null;
var _loading = false;
var _waiters = [];
var _lastState = null; // 最近一次解锁态快照（同步缓存出口，供 onLoad 拦截等同步场景）

function ensureReady(cb) {
  if (_courseStats) { cb(_courseStats); return; }
  _waiters.push(cb);
  if (_loading) return;
  _loading = true;
  CourseData.load().then(function (data) {
    _courseStats = countByTerm(data);
    _loading = false;
    var ws = _waiters.splice(0);
    ws.forEach(function (w) { w(_courseStats); });
  }).catch(function () {
    _loading = false;
    _courseStats = {}; // 拉取失败：课数未知 → 完成链保守不解锁，仅学年水位生效
    var ws = _waiters.splice(0);
    ws.forEach(function (w) { w(_courseStats); });
  });
}

/** 解锁态（异步）：{ unlocked: {'g1/t1':true}, nextTerm, nextRemaining, sequence } */
function getUnlockState(now, cb) {
  ensureReady(function (courseStats) {
    var start = resolveStartTerm(now);
    var sequence = buildTermSequence(start.gradeId, start.termId);
    var completed = completedByTerm();
    var termStats = {};
    sequence.forEach(function (s) {
      var k = termKey(s.gradeId, s.termId);
      termStats[k] = {
        total: (courseStats[k] && courseStats[k].total) || 0,
        completed: completed[k] || 0
      };
    });
    var chain = completionChainUnlocked(sequence, termStats);
    var year = schoolYearUnlocked(now);
    var unlocked = {};
    var nextTerm = null;
    var nextRemaining = 0;
    for (var i = 0; i < sequence.length; i++) {
      var k = termKey(sequence[i].gradeId, sequence[i].termId);
      if (chain[k] || year[k]) {
        unlocked[k] = true;
      } else {
        if (!nextTerm) {
          nextTerm = sequence[i];
          // 前进被拦的根因在序列前一学期未完成：remaining 取「阻塞学期」的待完成数
          var blocker = i > 0 ? termStats[termKey(sequence[i - 1].gradeId, sequence[i - 1].termId)] : termStats[k];
          nextRemaining = Math.max(0, (blocker.total || 0) - (blocker.completed || 0));
        }
      }
    }
    // 规则 4 下沿水位：起点之前的年级恒解锁（只并入 unlocked，不参与 nextTerm/nextRemaining 计算）
    var lower = lowerBoundUnlocked(start.gradeId);
    Object.keys(lower).forEach(function (k) { unlocked[k] = true; });
    var state = { unlocked: unlocked, nextTerm: nextTerm, nextRemaining: nextRemaining, sequence: sequence, termStats: termStats };
    _lastState = state; // 同步缓存出口
    cb(state);
  });
}

/** 同步缓存出口：返回 true/false；null=暂无缓存（首次启动未拉取，调用方保守放行） */
function getCachedUnlocked(gradeId, termId) {
  if (!_lastState) return null;
  return !!_lastState.unlocked[termKey(gradeId, termId)];
}

/** 单学期判定（异步便捷出口） */
function isTermUnlocked(gradeId, termId, now, cb) {
  getUnlockState(now, function (state) {
    cb(!!state.unlocked[termKey(gradeId, termId)]);
  });
}

/** 最近已解锁学期（展示回退用）：selection 学期被锁时，学习入口回退到序列内最靠后的已解锁学期 */
function latestUnlockedTerm(state) {
  if (!state || !state.sequence) return null;
  var seq = state.sequence;
  for (var i = seq.length - 1; i >= 0; i--) {
    if (state.unlocked[termKey(seq[i].gradeId, seq[i].termId)]) return seq[i];
  }
  return seq[0];
}

/** 测试注入口：绕过 CourseData.load 直接注入课统计 */
function _setCourseStats(stats) { _courseStats = stats; }
function _resetForTest() { _courseStats = null; _loading = false; _waiters = []; _lastState = null; }

module.exports = {
  termKey: termKey,
  resolveStartTerm: resolveStartTerm,
  buildTermSequence: buildTermSequence,
  lowerBoundUnlocked: lowerBoundUnlocked,
  schoolYearUnlocked: schoolYearUnlocked,
  completionChainUnlocked: completionChainUnlocked,
  countByTerm: countByTerm,
  ensureReady: ensureReady,
  getUnlockState: getUnlockState,
  isTermUnlocked: isTermUnlocked,
  getCachedUnlocked: getCachedUnlocked,
  latestUnlockedTerm: latestUnlockedTerm,
  _setCourseStats: _setCourseStats,
  _resetForTest: _resetForTest
};
