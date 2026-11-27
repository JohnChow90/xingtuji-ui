/**
 * poem-access.js — 星图记诗词门禁唯一判定出口（D3 付费墙，拍板 2026-11-20）
 *
 * ⚠️ 总开关 WALL_ENABLED = false（2026-11-25 拍板：本轮提审不带付费墙上线）。
 *    关闭态：所有 approved 诗词可学可背、不判锁、不弹墙；墙逻辑与 components/paywall 完整保留，
 *    后续启用 = 改回 true + 补支付证据（详见 [[星图记_提审收尾_任务清单_20261125]] §一）。
 *
 * 拍板口径（[[星图记_聚焦验证_D3_付费墙_任务清单_20261120]]）：
 *   - P2 免费额度：每册前 3 首可背的诗免费（仅 ready+approved 计入）+ 已学进度永不锁（mastered === true 放行）
 *   - P6 付费范围：29 元 = 一个学期（内容对齐非时间制）；权益 = users.poemTerms（termKey 集合），
 *     买过的学期永久解锁、天然覆盖该学期后续扩容；老用户（任意成功订单）= 全部学期 + 早期支持者
 *   - P3 生效范围：全量（含 classic 回退）；学期可见性沿用 utils/term-unlock.js（付费不改变学期可见性）
 *
 * 红线（页面禁止自写判定，统一调本模块）：
 *   - 已学不锁：mastered 恒放行；背诵功能不锁（recite 页每日识别额度 poetstar-quota.js 不动）
 *   - 课外 / 扩展诗（不在清单 101 内）不入墙；文言 pending / draft 未开放不判锁
 *   - 云端失败：有缓存按缓存，无缓存按免费口径（超额度锁，不误伤已学）——不放行超额度（防离线白嫖）；静默重试
 *
 * 同步出口：canLearn / hasTerm / state 全部走本地缓存（毫秒级，渲染内可用）；
 * 云端刷新走 refresh（异步，页面 onLoad/onShow 调一次，回来后重渲染）。
 */

var Repo = require('./checklist-repository.js'); // A4 清单云化：清单唯一数据源（打包兜底 + 云端快照收口）
var Core = require('./poetstar-core.js');

// ===== 付费墙总开关（2026-11-25 拍板：本轮提审不带付费墙上线，默认关闭）=====
// 关闭态：canLearn 对所有 approved 诗词恒放行（不判锁、不弹墙）；页面/组件墙态自然不触发。
// 后续启用 = 改回 true + 补支付证据。运行时只读 isWallEnabled()；测试用 _setWallEnabledForTest 切换。
var WALL_ENABLED = false;
function isWallEnabled() { return WALL_ENABLED; }

// 每册免费额度（拍板 P2）
var FREE_LIMIT = 3;

// 权益缓存键（psa: 前缀与其他本地态同风格）
var CACHE_KEY = 'psa:poemEntitlements';

var GRADE_ORDER = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'];
var GRADE_CN = ['一', '二', '三', '四', '五', '六'];

// 云端权益态（内存缓存；storage 兜底，换设备 / 清缓存后由 refresh 重建）
var _state = null;
// 静默重试（云端失败 30s 后重试，单会话最多 3 次；成功即复位）
var _retryTimer = null;
var _retryCount = 0;
var RETRY_DELAY_MS = 30 * 1000;
var RETRY_MAX = 3;

/** 合法学期键（与 term-unlock.js / 云端 POEM_TERM_KEY_RE 同口径） */
function isTermKey(tk) {
  return /^g[1-6]\/t[12]$/.test(String(tk || ''));
}

function termKeyOf(gradeId, termId) {
  return gradeId + '/' + termId;
}

/** 学期中文短名（'g3/t1' → '三年级上'；非法返回空串） */
function termLabel(termKey) {
  var parts = String(termKey || '').split('/');
  var gi = GRADE_ORDER.indexOf(parts[0]);
  if (gi < 0 || (parts[1] !== 't1' && parts[1] !== 't2')) return '';
  return GRADE_CN[gi] + '年级' + (parts[1] === 't2' ? '下' : '上');
}

// ---------- 本地缓存 ----------

function loadCached() {
  if (_state) return _state;
  try {
    var raw = wx.getStorageSync(CACHE_KEY);
    if (raw && typeof raw === 'object') {
      _state = {
        poemTerms: (raw.poemTerms || []).filter(isTermKey),
        poemAllTerms: raw.poemAllTerms === true,
        earlySupporter: raw.earlySupporter === true,
        fetchedAt: raw.fetchedAt || 0
      };
      return _state;
    }
  } catch (e) { /* 存储不可用按无缓存兜底 */ }
  _state = { poemTerms: [], poemAllTerms: false, earlySupporter: false, fetchedAt: 0 };
  return _state;
}

function saveCached() {
  try { wx.setStorageSync(CACHE_KEY, loadCached()); } catch (e) { /* 失败仅影响下次冷启 */ }
}

/** 当前权益态快照（同步；{ poemTerms, poemAllTerms, earlySupporter, fetchedAt }） */
function state() {
  var s = loadCached();
  return {
    poemTerms: s.poemTerms.slice(),
    poemAllTerms: s.poemAllTerms,
    earlySupporter: s.earlySupporter,
    fetchedAt: s.fetchedAt
  };
}

// ---------- 云端刷新（本地缓存 + 云端合并） ----------

/**
 * 把云端 getMyEntitlements 返回合并进缓存（只加不减）。
 * 供 refresh 内部与 benefits 等已自调权益接口的调用方复用（避免二次请求）。
 */
function mergeEntitlements(payload) {
  var r = payload || {};
  if (!r.success) return false;
  var s = loadCached();
  var terms = s.poemTerms.slice();
  ((r.poemTerms || [])).forEach(function (tk) {
    if (isTermKey(tk) && terms.indexOf(tk) < 0) terms.push(tk);
  });
  _state = {
    poemTerms: terms,
    poemAllTerms: s.poemAllTerms || r.poemAllTerms === true,
    earlySupporter: s.earlySupporter || r.earlySupporter === true,
    fetchedAt: Date.now()
  };
  saveCached();
  return true;
}

/** 云端拉权益并合并缓存；ok 回调 true/false（false 时已按降级口径继续用本地缓存） */
function refresh(cb) {
  if (_retryTimer) { clearTimeout(_retryTimer); _retryTimer = null; }
  if (typeof cb !== 'function') cb = function () {};
  if (typeof wx === 'undefined' || !wx.cloud || !wx.cloud.callFunction) { cb(false); return; }
  wx.cloud.callFunction({
    name: 'theme',
    data: { action: 'getMyEntitlements' },
    success: function (res) {
      var r = (res && res.result) || {};
      if (!r.success || !mergeEntitlements(r)) { scheduleRetry(cb); return; }
      _retryCount = 0;
      cb(true);
    },
    fail: function () { scheduleRetry(cb); }
  });
}

function scheduleRetry(cb) {
  cb(false);
  if (_retryCount >= RETRY_MAX) return; // 静默放弃，等页面下次 onShow 再试
  _retryCount++;
  if (_retryTimer) clearTimeout(_retryTimer);
  _retryTimer = setTimeout(function () {
    _retryTimer = null;
    refresh(function () { /* 静默重试，结果由下次 state()/refresh 体现 */ });
  }, RETRY_DELAY_MS);
}

// ---------- 门禁判定（唯一出口） ----------

/** 清单条目反查（poemId → { grade, term, no, status, poemStatus } | null；不在清单 = 课外诗不入墙） */
function findItem(poemId) {
  var items = (Repo.getSnapshot() && Repo.getSnapshot().items) || [];
  for (var i = 0; i < items.length; i++) {
    if (items[i] && items[i].poemId === poemId) return items[i];
  }
  return null;
}

// 可背位次表（惰性构建：{ poemId: 1..n }，册 = grade+term 分组，仅 ready+approved 按 no 升序计数）
// draft/pending/未审核诗不占免费额度，确保每册文案「已免费体验 3 首」与实际可背数量一致。
// A4 清单云化：位次表与快照版本绑定，云端换版后自动重建（A4-7 同一次调用内同源）。
var _bookPosMap = null;
var _bookPosVersion = '';
function bookPosMap() {
  var curVersion = Repo.version();
  if (_bookPosMap && _bookPosVersion === curVersion) return _bookPosMap;
  var items = (Repo.getSnapshot() && Repo.getSnapshot().items) || [];
  var byBook = {};
  items.forEach(function (it) {
    if (!isGated(it)) return;
    var k = it.grade + '/' + it.term;
    (byBook[k] = byBook[k] || []).push(it);
  });
  _bookPosMap = {};
  Object.keys(byBook).forEach(function (k) {
    byBook[k].sort(function (a, b) { return (a.no || 0) - (b.no || 0); });
    byBook[k].forEach(function (it, idx) { _bookPosMap[it.poemId] = idx + 1; });
  });
  _bookPosVersion = curVersion;
  return _bookPosMap;
}

/** 是否在门禁管辖内：清单内 && ready && approved（文言 pending → 即将上线；draft → 待上架；课外诗不入墙） */
function isGated(item) {
  return !!(item && item.poemId && item.status === 'ready' && item.poemStatus === 'approved');
}

/** 该诗所属学期是否已解锁（poemAllTerms/earlySupporter 恒真；否则查 poemTerms 集合） */
function hasTerm(termKey) {
  var s = loadCached();
  if (s.poemAllTerms || s.earlySupporter) return true;
  return s.poemTerms.indexOf(termKey) >= 0;
}

/** 老用户「全部学期」态（早期支持者或服务端标记 poemAllTerms） */
function isPoemAllUnlocked() {
  var s = loadCached();
  return s.poemAllTerms || s.earlySupporter;
}

/**
 * 门禁判定（同步，唯一出口）：
 *   ① 已掌握（无提示背诵通过，mastered === true）→ 放行（已学不锁，红线）
 *   ② 不在门禁管辖（课外诗 / 文言 / draft）→ 放行（保持现状）
 *   ③ 该诗所属学期 ∈ poemTerms（或全部学期）→ 放行
 *   ④ 可背位次 ≤ FREE_LIMIT（每册前 3 首可背的诗）→ 放行
 *   ⑤ 否则锁定（进墙）
 *
 * @param {string} poemId 诗 ID
 * @param {Object} [masteredMap] 可选注入的掌握表 { [poemId]: true }（调用方已读进度时传入，避免重复建 store）
 * @returns {boolean} true=可学 false=锁定
 */
function canLearn(poemId, masteredMap) {
  if (!poemId) return true; // 无 ID 与「不在清单」同口径不判锁（页面自行兜底空 ID）；文言 pending 条目 poemId 为空即走此路
  var item = findItem(poemId);
  if (!item) return true; // 课外 / 扩展诗不入墙
  if (!isGated(item)) return true; // 文言 / draft 未开放，不判锁
  // 总开关关闭态（拍板 2026-11-25）：所有 approved 诗词免费全开，不判锁、不弹墙
  if (!WALL_ENABLED) return true;
  // ① 已掌握（进度读取失败按未掌握兜底，不误放行）
  var mastered = false;
  try {
    if (masteredMap && typeof masteredMap === 'object') {
      mastered = masteredMap[poemId] === true;
    } else {
      var list = Core.createClientStore().getProgressByUser('local') || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].poemId === poemId) { mastered = list[i].mastered === true; break; }
      }
    }
  } catch (e) { mastered = false; }
  if (mastered) return true;
  // ③ 学期权益（本地缓存；云端失败无缓存时按免费口径，不放行超额度）
  if (hasTerm(termKeyOf(item.grade, item.term))) return true;
  // ④ 每册前 3 首可背的诗免费（draft/pending/未审核不占额度）
  var pos = bookPosMap()[poemId] || 0;
  if (pos > 0 && pos <= FREE_LIMIT) return true;
  // ⑤ 锁定
  return false;
}

// ---------- 购买回调与展示辅助 ----------

/** 购买成功后合并本地缓存（优先云端返回的全量集合；无返回则只加当前学期） */
function markTermOwned(termKey, serverPoemTerms) {
  var s = loadCached();
  var terms = s.poemTerms.slice();
  if (serverPoemTerms && serverPoemTerms.length) {
    terms = [];
    serverPoemTerms.forEach(function (tk) {
      if (isTermKey(tk) && terms.indexOf(tk) < 0) terms.push(tk);
    });
  }
  if (isTermKey(termKey) && terms.indexOf(termKey) < 0) terms.push(termKey);
  _state = { poemTerms: terms, poemAllTerms: s.poemAllTerms, earlySupporter: s.earlySupporter, fetchedAt: Date.now() };
  saveCached();
}

/** 已解锁学期中文短名列表（按年级/学期升序；供权益中心「已解锁学期列表」） */
function ownedTermLabels() {
  var s = loadCached();
  if (s.poemAllTerms || s.earlySupporter) return [];
  var keys = s.poemTerms.slice().sort(function (a, b) {
    var ga = GRADE_ORDER.indexOf(a.split('/')[0]);
    var gb = GRADE_ORDER.indexOf(b.split('/')[0]);
    if (ga !== gb) return ga - gb;
    return (a.split('/')[1] === 't2' ? 1 : 0) - (b.split('/')[1] === 't2' ? 1 : 0);
  });
  return keys.map(termLabel).filter(function (t) { return !!t; });
}

module.exports = {
  FREE_LIMIT: FREE_LIMIT,
  state: state,
  refresh: refresh,
  mergeEntitlements: mergeEntitlements,
  hasTerm: hasTerm,
  isPoemAllUnlocked: isPoemAllUnlocked,
  canLearn: canLearn,
  findItem: findItem,
  isGated: isGated,
  termKeyOf: termKeyOf,
  termLabel: termLabel,
  ownedTermLabels: ownedTermLabels,
  markTermOwned: markTermOwned,
  isWallEnabled: isWallEnabled,
  // 测试注入口
  _resetForTest: function () {
    _state = null; _retryTimer = null; _retryCount = 0; _bookPosMap = null; _bookPosVersion = '';
    try { wx.removeStorageSync(CACHE_KEY); } catch (e) { /* 测试环境可能无 storage */ }
  },
  _setBookPosMap: function (m) { _bookPosMap = m; },
  _setWallEnabledForTest: function (v) { WALL_ENABLED = !!v; }
};
