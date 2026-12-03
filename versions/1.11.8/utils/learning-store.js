/**
 * learning-store.js — 连续学习运行时胶水层（连续学习内核 T2-D）
 *
 * 职责：把 wx 存储适配成纯函数模块（learning-ledger / review-planner / today-plan）
 *       需要的 adapter；采集历史回填数据源；管理功能开关。
 *       ★ 新文件中唯一允许出现 wx.* 的地方（纯函数模块保持零 wx 依赖，p6-b/p6-c 已锁）。
 *
 * 存储（契约 §七.1，全部本地、全部不进 progress-sync SYNC_KEYS）：
 *   psa:learningLedger / psa:reviewState / psa:featureFlags / psa:planCache / psa:policyMeta
 *   （planCache/policyMeta 的读写接线随 T3，本层只备好 adapter 能力）
 *
 * 回退铁律（任务单 §二.7）：本层任何读写失败都不抛错向上——
 *   adapter.set 失败返回 false，调用方（纯函数模块）静默降级；孩子照常学习。
 */

var Planner = require('./review-planner.js');
var Ledger = require('./learning-ledger.js');
var TodayPlan = require('./today-plan.js');

var FLAGS_KEY = 'psa:featureFlags';
var PLAN_CACHE_KEY = 'psa:planCache';
var WRONG_BOOK_KEY = 'psa:wrongBook';
var DICTATION_KEY = 'psa:dictation';
var POETSTAR_PROGRESS_KEY = 'psa:poetstarProgress'; // 只读（星卡保护红线）
var PRACTICE_ZI_KEY = 'psa:practiceZiProgress';

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function dayStr(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/**
 * wx 存储 adapter（契约 §二.1：{ get(key), set(key, val) }）
 * 注意：本函数只能在真机/开发者工具环境调用（依赖 wx）；node 测试用内存 adapter 注入。
 * R4 二轮 U3：经 student-store 解析——学习键按学生分档（psa:s:<sid>:<key>），
 * 全局键（psa:featureFlags 等）原样透传，语义不变。
 */
function createWxAdapter() {
  var Store = require('./student-store.js');
  return {
    get: function (key) {
      try { return Store.get(key); } catch (e) { return null; }
    },
    set: function (key, val) {
      try { Store.set(key, val); return true; } catch (e) { return false; }
    }
  };
}

/** 默认上下文：{ adapter, now }（now 缺省取当前时间） */
function defaultCtx(now) {
  return { adapter: createWxAdapter(), now: now || Date.now() };
}

/** 读功能开关（缺省 continuousLearning=true） */
function getFlags(adapter) {
  var f = null;
  try { f = adapter.get(FLAGS_KEY); } catch (e) { f = null; }
  if (!f || typeof f !== 'object') f = {};
  return {
    continuousLearning: f.continuousLearning !== false,
    uiVariant: f.uiVariant || 'new',           // R6（2026-11-19）：切新转正——缺省 new；classic 仅显式回滚
    classicUiUntil: f.classicUiUntil || 0
  };
}

/**
 * UI 变体分流（R6 切新转正，2026-11-19；classic 仅作一键回滚）。
 * 注意：必须区分「未设置」与「显式 classic」——getFlags 把未设置归一为 new，不能用来判断显式性。
 *  - 显式 'new' → 'new'
 *  - 显式 'classic' → 'classic'（一键回滚开关，任何环境）
 *  - 未设置 → 'new'（develop/trial/release 全环境缺省 new——R6 切新）
 * @param {object} adapter
 * @param {string} [envVersion] wx.getAccountInfoSync().miniProgram.envVersion（R6 起不再影响缺省，保留参数兼容）
 * @returns {'new'|'classic'}
 */
function resolveUiVariant(adapter, envVersion) {
  var explicit = '';
  try {
    var f = adapter.get(FLAGS_KEY);
    if (f && typeof f === 'object' && typeof f.uiVariant === 'string' && f.uiVariant) explicit = f.uiVariant;
  } catch (e) { explicit = ''; }
  if (explicit === 'new') return 'new';
  if (explicit === 'classic') return 'classic';
  return 'new';
}

/**
 * 变体 + 来源元信息（R6-D 埋点口径）：source ∈ explicit_new/explicit_classic/default_release/default_develop。
 * 未设置（缺省切新）按环境记 default_release/default_develop——切新后的自然流量与显式白名单可区分。
 */
function resolveUiVariantMeta(adapter, envVersion) {
  var explicit = '';
  try {
    var f = adapter.get(FLAGS_KEY);
    if (f && typeof f === 'object' && typeof f.uiVariant === 'string' && f.uiVariant) explicit = f.uiVariant;
  } catch (e) { explicit = ''; }
  var variant = resolveUiVariant(adapter, envVersion);
  var source;
  if (explicit === 'new') source = 'explicit_new';
  else if (explicit === 'classic') source = 'explicit_classic';
  else source = envVersion === 'develop' ? 'default_develop' : 'default_release';
  return { variant: variant, source: source };
}

/** 设置连续学习开关（一键关闭/开启；保留其他 flag 字段）。返回是否写成功 */
function setContinuousLearning(adapter, on) {
  var flags = getFlags(adapter);
  flags.continuousLearning = !!on;
  try { return adapter.set(FLAGS_KEY, flags) !== false; } catch (e) { return false; }
}

/**
 * 采集历史回填数据源（契约 §4.4）。
 * @param {object} adapter
 * @param {object} [opts] { resolveLevelChars?(levelKey) -> ['字|拼音'], resolvePoemTitle?(contentKey) -> title }
 * @returns {{
 *   wrongBookItems: [{ key, title, gradeId, lastWrongAt }],
 *   dictationWrong: [{ key('字|拼音'), word, pinyin, lastWrongAt }],
 *   masteredPoems:  [{ contentKey('poem:id'), title, updatedAt }],
 *   literacyLevels: [{ key('bookKey-uN'), updatedAt, chars }]
 * }}
 */
function collectBackfillSources(adapter, opts) {
  var o = opts || {};
  var out = { wrongBookItems: [], dictationWrong: [], masteredPoems: [], literacyLevels: [] };
  if (!adapter) return out;

  // 错题本
  try {
    var wb = adapter.get(WRONG_BOOK_KEY);
    if (wb && wb.items && typeof wb.items === 'object') {
      Object.keys(wb.items).forEach(function (k) {
        var e = wb.items[k] || {};
        out.wrongBookItems.push({
          key: e.key || k,
          title: e.stem || e.title || '',
          gradeId: e.gradeId || '',
          lastWrongAt: e.lastWrongAt || 0
        });
      });
    }
  } catch (e) {}

  // 听写错词（判重键 = 字|拼音）
  try {
    var d = adapter.get(DICTATION_KEY);
    if (d && d.wrong && typeof d.wrong === 'object') {
      Object.keys(d.wrong).forEach(function (k) {
        var w = d.wrong[k] || {};
        out.dictationWrong.push({
          key: k,
          word: w.word || String(k).split('|')[0],
          pinyin: w.pinyin || '',
          lastWrongAt: w.lastWrongAt || 0
        });
      });
    }
  } catch (e) {}

  // 已掌握古诗（只读 poetstarProgress；30 天窗口过滤在 review-planner.backfill 内做）
  try {
    var pp = adapter.get(POETSTAR_PROGRESS_KEY);
    if (pp && typeof pp === 'object') {
      Object.keys(pp).forEach(function (id) {
        var p = pp[id];
        if (!p || p.mastered !== true) return;
        out.masteredPoems.push({
          contentKey: 'poem:' + id,
          title: (o.resolvePoemTitle && o.resolvePoemTitle('poem:' + id)) || '',
          poetId: p.poetId || '',
          updatedAt: p.updatedAt || 0
        });
      });
    }
  } catch (e) {}

  // 识字关卡成绩（字清单经注入 resolver 从 practice-zi 索引获取，本层不直接依赖数据文件）
  try {
    var pz = adapter.get(PRACTICE_ZI_KEY);
    if (pz && typeof pz === 'object') {
      Object.keys(pz).forEach(function (k) {
        var e = pz[k] || {};
        if (!e.updatedAt) return;
        out.literacyLevels.push({
          key: k,
          updatedAt: e.updatedAt,
          chars: (o.resolveLevelChars && o.resolveLevelChars(k)) || []
        });
      });
    }
  } catch (e) {}

  return out;
}

/** 一键回填（采集 + 调度，供 T3 在启用连续学习时调用）。返回 review-planner.backfill 结果 */
function runBackfill(adapter, now, opts) {
  var sources = collectBackfillSources(adapter, opts);
  return Planner.backfill({ adapter: adapter, now: now }, sources);
}

// ============ T3 接线层（事件写入点 → 账本 → 复习调度 → 计划缓存失效） ============
// 铁律（任务单 §二.7）：以下所有函数永不抛错——任何异常静默返回，
// 页面学习主流程零感知（学习优先，连续学习是叠加层）。

/** 模块内共享 ctx（真机路径；node 测试显式传 ctx/adapter 覆盖） */
var _sharedCtx = null;
function sharedCtx(now) {
  if (!_sharedCtx) _sharedCtx = defaultCtx();
  if (now) _sharedCtx.now = now;
  return _sharedCtx;
}

/**
 * 学习完成事件统一入口（六个写入点的唯一通道）。
 * 流程：append 账本（幂等）→ onLearned 建/保复习项 → 「已存在的复习项」按复习通过推进
 *       → 计划缓存失效。
 * 古诗两阶段复习的 pass/fail 走 recordReviewResult（recite/QA 页）；
 * dictation_done 会话级不推进复习项；wrong_resolved 由 onLearned 内部路由到 applyReviewResult。
 * @param {object} input { type, domain, contentKey, score?, meta? }
 * @param {object} [ctx] { adapter, now }（缺省共享 ctx）
 * @returns {{ ok, event?, reviewAdvanced?: object, reviewCreated?: boolean }}
 */
function recordLearned(input, ctx) {
  var out = { ok: false };
  try {
    var c = ctx || sharedCtx();
    if (!input || !input.type || !input.contentKey) return out;
    var existedBefore = Planner.hasItem(c.adapter, input.contentKey);
    var r = Ledger.append(c, input);
    out.ok = r.ok;
    out.event = r.event || null;
    out.reason = r.reason || '';
    // 真机修复（2026-11-12）：同天重做同一课 → 账本 dup（正确：同天不重复记账），
    // 但复习推进与计划失效**必须照常**——重做即复习通过，否则首页/中枢主任务卡死旧课名。
    if (r.ok || r.reason === 'dup') {
      var ev = r.event || input; // dup 时账本无新事件，用入参驱动复习层（onLearned 幂等）
      var ol = Planner.onLearned(c, ev);
      out.reviewCreated = !!(ol && ol.created);
      if (ol && ol.advanced && ol.advanced.ok) {
        out.reviewAdvanced = ol.advanced.item; // wrong_resolved 已由 onLearned 路由推进
      } else if (existedBefore && input.type !== Ledger.EVENTS.DICTATION_DONE &&
          input.type !== Ledger.EVENTS.LITERACY_PASS) {
        // 重练/重做即复习通过（首次学习只建项不推进）；识字项按字由调用方逐字推进
        var adv = Planner.applyReviewResult(c, input.contentKey, true);
        out.reviewAdvanced = adv && adv.ok ? adv.item : null;
      }
      // 完成面板数据源：刚推进的项优先，其次刚建的项
      out.reviewItem = out.reviewAdvanced ||
        ((ol && ol.items && ol.items.length && ol.items[0]) ? ol.items[0] : null);
      invalidatePlanCache(c);
    }
  } catch (e) { /* 静默：连续学习不阻塞学习主流程 */ }
  return out;
}

/**
 * 复习结果回写（古诗两阶段：QA 页失败 / recite from=review 通过或失败）。
 * @returns {{ ok, item? }}
 */
function recordReviewResult(contentKey, pass, ctx) {
  var out = { ok: false };
  try {
    var c = ctx || sharedCtx();
    if (!contentKey) return out;
    var adv = Planner.applyReviewResult(c, contentKey, !!pass);
    out.ok = adv.ok;
    out.item = adv.item || null;
    invalidatePlanCache(c);
  } catch (e) { /* 静默 */ }
  return out;
}

/** 错题/错词重练答对（复练成功必须留事件——任务单 §三.3）。wrongBookKey 为错题本判重键 */
function recordWrongResolved(wrongBookKey, meta, ctx) {
  if (!wrongBookKey) return { ok: false };
  return recordLearned({
    type: Ledger.EVENTS.WRONG_RESOLVED,
    domain: 'wrong',
    contentKey: 'wrong:' + wrongBookKey,
    meta: meta || {}
  }, ctx);
}

/** 答错入库时同步确保复习项存在（state=learning · 次日到期；不推进不记事件） */
function ensureReviewItemOnWrong(spec, ctx) {
  try {
    var c = ctx || sharedCtx();
    if (!spec || !spec.contentKey) return;
    var day = Planner.dayStr(c.now || Date.now());
    Planner.ensureItem(c, {
      contentKey: spec.contentKey,
      domain: spec.domain || 'wrong',
      title: spec.title || '',
      meta: spec.meta || {},
      firstLearnedAt: c.now || Date.now(),
      intervalDays: Planner.POLICY.firstReviewDelayDays,
      dueDay: Planner.addDays(day, 1),
      state: Planner.STATE.LEARNING
    });
    invalidatePlanCache(c);
  } catch (e) { /* 静默 */ }
}

/** 复习项是否存在（页面接线判「首学 vs 复习」用） */
function hasReviewItem(contentKey, ctx) {
  try {
    var c = ctx || sharedCtx();
    return Planner.hasItem(c.adapter, contentKey);
  } catch (e) { return false; }
}

/** 识字关卡通关：本关答对的字中「已有复习项的」按复习通过推进（首次学习的字不推进——D3 排期保持） */
function advanceReviewedChars(levelContentKey, chars, ctx) {
  try {
    var c = ctx || sharedCtx();
    var advanced = 0;
    (chars || []).forEach(function (cp) {
      var ck = levelContentKey + ':' + cp;
      if (Planner.hasItem(c.adapter, ck)) {
        var adv = Planner.applyReviewResult(c, ck, true);
        if (adv && adv.ok) advanced++;
      }
    });
    if (advanced) invalidatePlanCache(c);
    return { advanced: advanced };
  } catch (e) { return { advanced: 0 }; }
}

/**
 * 今日计划读取（三处同源：纯函数同输入同输出 + 完成事件失效重建）。
 * 真机修复（2026-11-12）：**每次重建 + 回写 psa:planCache 落盘**，不再做缓存命中读取——
 * 缓存命中依赖失效链零遗漏，任一遗漏就让首页/中枢卡死旧计划（真机已踩）；重建成本为纯本地读，毫秒级。
 * @param {number} [now] 毫秒（缺省当前时间）
 * @param {object} [planInput] { gradeId, termId, courseSnapshot: { units } }
 * @param {object} [ctx] { adapter, now }（node 测试注入；缺省共享 ctx）
 * @returns {Plan}
 */
function getTodayPlan(now, planInput, ctx) {
  var c = ctx || sharedCtx(now);
  var today = Planner.dayStr(c.now);
  var plan = TodayPlan.buildTodayPlan(c, planInput || {});
  try { c.adapter.set(PLAN_CACHE_KEY, { day: today, plan: plan }); } catch (e) { /* 写失败静默 */ }
  return plan;
}

/** 计划缓存失效（完成事件后下一次读取重建，保证「另一入口立即看到状态变化」） */
function invalidatePlanCache(ctx) {
  try {
    var c = ctx || sharedCtx();
    c.adapter.set(PLAN_CACHE_KEY, { day: '', stale: true });
  } catch (e) { /* 静默 */ }
}

/**
 * 异步装配今日计划输入（完成页面板用）。
 * 与首页 loadStudyCard 同源同规则：CourseData 课表 + Progress 状态合并 + 渐进解锁过滤。
 * 真机修复（2026-11-12）：1.5s 超时兜底——任一异步环节卡住（如解锁态云端未回）也保证回调，
 * 完成面板永不因装配卡住而消失（降级为无课表输入，面板仍渲染下一步/复习文案）。
 * @param {function} done({ gradeId, termId, courseSnapshot: { units } })——任何异常都回调，不阻塞
 */
function buildPlanInputAsync(done) {
  var settled = false;
  var timer = null;
  var finish = function (input) {
    if (settled) return;
    settled = true;
    if (timer) { clearTimeout(timer); timer = null; }
    try { done(input); } catch (e) { /* 静默 */ }
  };
  timer = setTimeout(function () {
    finish({ courseSnapshot: { units: [] } }); // 超时兜底：空课表输入（mainTask 落听写/复习兜底）
  }, 1500);
  try {
    var Profile = require('./profile.js');
    var CourseData = require('./course-data.js');
    var Progress = require('./progress.js');
    var Unlock = require('./unlock.js');
    var TermUnlock = require('./term-unlock.js');

    var sel = Profile.resolveSelection();
    var gradeId = sel.gradeId;
    var termId = sel.termId;

    // 渐进解锁（S3 口径）：学期被锁 → 回退最近已解锁学期
    TermUnlock.getUnlockState(null, function (state) {
      try {
        if (state && state.unlocked && !state.unlocked[TermUnlock.termKey(gradeId, termId)]) {
          var alt = TermUnlock.latestUnlockedTerm(state);
          if (alt && (alt.gradeId !== gradeId || alt.termId !== termId)) {
            gradeId = alt.gradeId;
            termId = alt.termId;
          }
        }
      } catch (e) { /* 解锁态异常不阻塞，用原学期 */ }

      CourseData.getUnits(gradeId, termId, 'chinese').then(function (units) {
        if (!units || !units.length) {
          finish({ gradeId: gradeId, termId: termId, courseSnapshot: { units: [] } });
          return;
        }
        var unitData = [];
        var chain = Promise.resolve();
        units.forEach(function (u, i) {
          chain = chain.then(function () {
            return CourseData.getLessons(gradeId, termId, 'chinese', u.id);
          }).then(function (lessons) {
            unitData.push({
              id: u.id,
              unitIndex: i + 1,
              name: u.name,
              isLocked: false,
              lessons: lessons.map(function (l) {
                return {
                  id: l.id,
                  title: l.title,
                  state: Progress.get({
                    gradeId: gradeId, termId: termId, subjectId: 'chinese',
                    unitId: u.id, lessonId: l.id
                  })
                };
              })
            });
          });
        });
        chain.then(function () {
          try {
            var legacy = Unlock.isLegacy();
            var lockInfo = Unlock.getLocalUnlockInfo(gradeId, termId, 'chinese', unitData.length);
            var unlocked = lockInfo.unlockedUnits || [];
            unitData.forEach(function (u) {
              u.isLocked = legacy ? false : unlocked.indexOf(u.unitIndex) < 0;
            });
          } catch (e) { /* 解锁过滤失败按全解锁处理 */ }
          finish({ gradeId: gradeId, termId: termId, courseSnapshot: { units: unitData } });
        }).catch(function () {
          finish({ gradeId: gradeId, termId: termId, courseSnapshot: { units: [] } });
        });
      }).catch(function () {
        finish({ gradeId: gradeId, termId: termId, courseSnapshot: { units: [] } });
      });
    });
  } catch (e) {
    try { finish({ courseSnapshot: { units: [] } }); } catch (e2) {}
  }
}

/**
 * 完成页统一面板装配（异步）：完成事件已写入 → 取重建后的 plan → buildResultPanel。
 * @param {object} lastResult { score?, correctCount?, totalCount?, reviewItem?, reviewCreated?, reviewWasAdvanced?, now? }
 * @param {function} done(panel)
 */
function loadResultPanelAsync(lastResult, done) {
  buildPlanInputAsync(function (planInput) {
    var plan = null;
    try {
      plan = getTodayPlan(lastResult && lastResult.now, planInput);
    } catch (e) { plan = null; }
    done(buildResultPanel(plan, lastResult));
  });
}

/** 完成页统一面板文案（learning-result-panel 数据源；不让各页自造——契约 §5.2） */
function buildResultPanel(plan, lastResult) {
  try {
    var r = lastResult || {};
    var next = (plan && plan.afterComplete) || null;
    var panel = {
      visible: true,
      scoreText: '',
      masteryText: '',
      nextTitle: next ? next.title : '',
      nextSubText: next ? next.subText : '',
      nextDeepLink: next ? next.deepLink : '',
      nextKind: next ? next.kind : '',
      reviewNextText: ''
    };
    if (typeof r.score === 'number') {
      panel.scoreText = '得分 ' + r.score;
      if (r.correctCount >= 0 && r.totalCount > 0) {
        panel.scoreText = '正确率 ' + r.correctCount + '/' + r.totalCount;
      }
    } else {
      panel.scoreText = '完成';
    }
    // 掌握变化：复习推进 → 「N 天后再来复习」；首次学习 → 「N 天后第一次复习」（数字全部取策略参数）
    var it = r.reviewItem || null;
    if (it && r.reviewWasAdvanced) {
      panel.masteryText = (it.title ? '《' + it.title + '》' : '这个知识点') + '掌握更牢了';
      panel.reviewNextText = it.intervalDays + ' 天后再来复习它';
    } else if (it && r.reviewCreated) {
      panel.masteryText = (it.title ? '《' + it.title + '》' : '这个知识点') + '已加入复习计划';
      var dueDays = Math.max(1, Math.round(((it.dueAt || 0) - (r.now || 0)) / 86400000)) || Planner.POLICY.firstReviewDelayDays;
      panel.reviewNextText = dueDays + ' 天后第一次复习';
    }
    return panel;
  } catch (e) {
    return { visible: false, scoreText: '', masteryText: '', nextTitle: '', nextSubText: '', nextDeepLink: '', nextKind: '', reviewNextText: '' };
  }
}

module.exports = {
  resolveUiVariantMeta: resolveUiVariantMeta,
  FLAGS_KEY: FLAGS_KEY,
  PLAN_CACHE_KEY: PLAN_CACHE_KEY,
  createWxAdapter: createWxAdapter,
  defaultCtx: defaultCtx,
  sharedCtx: sharedCtx,
  getFlags: getFlags,
  resolveUiVariant: resolveUiVariant,
  setContinuousLearning: setContinuousLearning,
  collectBackfillSources: collectBackfillSources,
  runBackfill: runBackfill,
  recordLearned: recordLearned,
  recordReviewResult: recordReviewResult,
  recordWrongResolved: recordWrongResolved,
  ensureReviewItemOnWrong: ensureReviewItemOnWrong,
  hasReviewItem: hasReviewItem,
  advanceReviewedChars: advanceReviewedChars,
  getTodayPlan: getTodayPlan,
  invalidatePlanCache: invalidatePlanCache,
  buildPlanInputAsync: buildPlanInputAsync,
  loadResultPanelAsync: loadResultPanelAsync,
  buildResultPanel: buildResultPanel,
  dayStr: dayStr
};
