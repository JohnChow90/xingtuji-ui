/**
 * profile.js — 孩子学习档案（本地 psa:profile）+ 学年制推算 + 学期/暑假判定
 *
 * 档案结构（仅存本地，不上云）：
 *   { gradeId: 'g3',          // 建档时选的年级（家长可在"我的"改）
 *     birthYm: '2018-05',     // 出生年月（可选，"我的"补全；只用于推荐年级）
 *     createdAt: 1700000000000 }
 *
 * 年级推算（学年制）：
 *   入学年 = 出生年 + 6 + (生日 ≥ 9月1日 ? 1 : 0)
 *   学年锚点 = 月份 ≥ 9 ? 当年 : 去年   →  9 月 1 日自动升入新学年
 *   年级 = 锚点年 - 入学年 + 1（<1 未入学；>6 已毕业按六年级）
 *
 * 学期判定（P0-F）：9-1 月 → 上册；2-6 月 → 下册；7-8 月暑假（复习本册下册
 *   + 预习下一学年上册的古诗词诵读）。
 */

var PROFILE_KEY = 'psa:profile';
// R4 二轮 U3：学习档案按学生分档（gradeId/startGrade/startTerm 属学生，走 student-store）
var StudentStore = require('./student-store.js');

var GRADE_NAMES = { g1: '一年级', g2: '二年级', g3: '三年级', g4: '四年级', g5: '五年级', g6: '六年级' };

/** 读取档案，无档案/损坏时返回 null */
function getProfile() {
  try {
    var p = StudentStore.get(PROFILE_KEY);
    if (p && p.gradeId && GRADE_NAMES[p.gradeId]) return p;
  } catch (e) {}
  return null;
}

/** 保存档案（整体覆盖），返回档案对象。建档学期固化：startGrade/startTerm 一次写入不随学年漂移（渐进解锁起点） */
function saveProfile(profile) {
  if (profile && !profile.startGrade) {
    profile.startGrade = profile.gradeId || getEffectiveGradeId();
    profile.startTerm = getTermContext().termId;
  }
  try { StudentStore.set(PROFILE_KEY, profile); } catch (e) {}
  // 渐进解锁 S7：云同步脏标记（档案含建档学期字段）
  try { require('./progress-sync.js').markDirty(PROFILE_KEY); } catch (e2) {}
  var app = getApp();
  if (app && app.globalData) app.globalData.profile = profile;
  return profile;
}

/**
 * 解析当前学习定位（首页/建档共同入口）：
 *   profile → 默认 g1 + 自动学期 + 语文（无档案直接回 g1，不读 lastSelection——2026-11-18 拍板）
 * 科目固定语文；学期按月份自动判定。
 */
function resolveSelection() {
  // 年级统一走 getEffectiveGradeId（手动档 > 生日推算 > 建档值）——
  // 学习页 / 首页 /「我的」共用这一个口径，保证三处同步（bug 修复）
  var gradeId = getEffectiveGradeId();
  var termId = '';
  try {
    if (!gradeId) gradeId = 'g1';
  } catch (e) {}
  var ctx = getTermContext();
  termId = ctx.isSummer ? 't2' : ctx.termId;
  return { gradeId: gradeId, termId: termId, subjectId: 'chinese', isSummer: ctx.isSummer };
}

/**
 * 把当前学生定位写回全局（R4 三轮 W1）：切换学生后调用——
 * resolveSelection() 结果同步进 getApp().globalData.selection 与 lastSelection 裸键
 * （lastSelection 为全局裸键，仅供旧消费方兼容读取，随当前学生走），保证星空页等仍读
 * globalData.selection 的消费方立即跟随当前学生。
 * @returns {sel} 同步后的定位对象（失败返回 null）
 */
function syncSelectionGlobal() {
  try {
    var sel = resolveSelection();
    var app = getApp();
    if (app && app.globalData) app.globalData.selection = { gradeId: sel.gradeId, termId: sel.termId, subjectId: sel.subjectId };
    try { wx.setStorageSync('lastSelection', { gradeId: sel.gradeId, termId: sel.termId, subjectId: sel.subjectId }); } catch (e2) {}
    if (app && app.globalData) app.globalData.profile = getProfile();
    return sel;
  } catch (e) { return null; }
}

/** 学年锚点年：9 月起算新学年 */
function anchorYear(now) {
  var d = now || new Date();
  return d.getMonth() + 1 >= 9 ? d.getFullYear() : d.getFullYear() - 1;
}

/**
 * 按出生年月（'YYYY-MM'）推算推荐年级。
 * @returns {{ gradeId: string|null, enrollYear: number, state: 'enrolled'|'notYet'|'graduated' }}
 *   notYet → 尚未入学（不推荐年级）；graduated → 超出六年级，按六年级返回
 */
function recommendGrade(birthYm, now) {
  var m = /^(\d{4})-(\d{1,2})$/.exec(birthYm || '');
  if (!m) return { gradeId: null, enrollYear: 0, state: 'notYet' };
  var birthYear = parseInt(m[1], 10);
  var birthMonth = parseInt(m[2], 10);
  // 生日 ≥ 9月1日 → 晚一年入学
  var enrollYear = birthYear + 6 + (birthMonth >= 9 ? 1 : 0);
  var gradeNum = anchorYear(now) - enrollYear + 1;
  if (gradeNum < 1) return { gradeId: null, enrollYear: enrollYear, state: 'notYet' };
  if (gradeNum > 6) return { gradeId: 'g6', enrollYear: enrollYear, state: 'graduated' };
  return { gradeId: 'g' + gradeNum, enrollYear: enrollYear, state: 'enrolled' };
}

/**
 * 生效年级：填了出生年月 → 学年制自动推算（9 月 1 日自动升年级，无需操作）；
 * 未填 → 用建档选的 gradeId（家长手动更新）。
 */
function getEffectiveGradeId(now) {
  var profile = getProfile();
  if (!profile) return 'g1';
  // 手动档优先（bug 修复：「我的」切过的年级就是权威，9/1 生日推算不再悄悄覆盖它）；
  // 未手动切换过的用户保留 9/1 生日自动升年级
  if (profile.manualGrade) return profile.gradeId;
  if (profile.birthYm) {
    var rec = recommendGrade(profile.birthYm, now);
    if (rec.gradeId) return rec.gradeId;
  }
  return profile.gradeId;
}

/**
 * 学期/暑假判定（P0-F）。
 * @returns {{ termId: 't1'|'t2', isSummer: boolean, previewGradeId: string|null, previewTermId: string|null }}
 *   暑假（7-8 月）：termId='t2'（复习本册），preview 指向下一学年上册（g6 无下一学段 → null）
 */
function getTermContext(now) {
  var d = now || new Date();
  var month = d.getMonth() + 1; // 1-12
  if (month >= 7 && month <= 8) {
    var gradeId = getEffectiveGradeId(d);
    var next = gradeId === 'g6' ? null : 'g' + (parseInt(gradeId.replace('g', ''), 10) + 1);
    return { termId: 't2', isSummer: true, previewGradeId: next, previewTermId: next ? 't1' : null };
  }
  return { termId: (month === 1 || month >= 9) ? 't1' : 't2', isSummer: false, previewGradeId: null, previewTermId: null };
}

/** 计量归属（验收 9）：当前课是否属于"档案年级 + 自动学期 + 语文"的适龄册 */
function isAgeAppropriate(gradeId, termId, subjectId) {
  var sel = resolveSelection();
  return gradeId === sel.gradeId && termId === sel.termId && subjectId === sel.subjectId;
}

/**
 * 完成建档（方案 A：三屏引导删除后，首页「选择年级」底部弹层与历史建档路径共用此函数）。
 * 写 profile（含建档学期固化 startGrade/startTerm，由 saveProfile 处理）+ selection + lastSelection
 * + 上报 evt_profile_created（带 source 区分来源）+ 云端 saveOnboarding（fire-and-forget）。
 * @param {string} gradeId 建档年级 g1~g6（非法回落 g1）
 * @param {string} source 埋点来源（onboarding_sheet / me_profile / ...）
 * @returns {{gradeId,termId,subjectId}} 写入的定位对象
 */
function completeProfile(gradeId, source) {
  if (!gradeId || !GRADE_NAMES[gradeId]) gradeId = 'g1';
  var termCtx = getTermContext();
  // saveProfile 会补 startGrade/startTerm（建档学期固化，渐进解锁起点）+ 触发云同步脏标记 + 同步 globalData.profile
  saveProfile({
    gradeId: gradeId,
    role: 'parent',           // R6 整改：身份不再采集，恒家长口吻（me-profile 可后改）
    birthYm: '',               // 出生年月在「我的 → 学习档案」补全，只做推荐
    createdAt: Date.now()
  });
  var sel = { gradeId: gradeId, termId: termCtx.isSummer ? 't2' : termCtx.termId, subjectId: 'chinese' };
  var app = getApp();
  if (app && app.globalData) app.globalData.selection = sel;
  try { wx.setStorageSync('lastSelection', sel); } catch (e) {}

  // 埋点：evt_profile_created 带 source（与旧引导路径区分；source 非必填，旧调用方不传也不报错）
  try {
    var themeId = 'warm';
    try { var Theme = require('./theme.js'); if (Theme && Theme.getTheme) themeId = Theme.getTheme() || 'warm'; } catch (eT) {}
    require('./track.js').profileCreated({
      grade_id: gradeId,
      term_id: sel.termId,
      theme_id: themeId,
      summer: termCtx.isSummer,
      source: source || ''
    });
  } catch (e) {}

  // 云端建档标记（fire-and-forget）：删小程序清本地缓存后，下次启动凭它后台恢复
  try {
    wx.cloud.callFunction({
      name: 'login',
      data: { action: 'saveOnboarding', gradeId: gradeId, birthYm: '', role: 'parent' }
    });
  } catch (e) {}

  return sel;
}

module.exports = {
  PROFILE_KEY: PROFILE_KEY,
  GRADE_NAMES: GRADE_NAMES,
  getProfile: getProfile,
  saveProfile: saveProfile,
  completeProfile: completeProfile,
  resolveSelection: resolveSelection,
  syncSelectionGlobal: syncSelectionGlobal,
  anchorYear: anchorYear,
  recommendGrade: recommendGrade,
  getEffectiveGradeId: getEffectiveGradeId,
  getTermContext: getTermContext,
  isAgeAppropriate: isAgeAppropriate
};
