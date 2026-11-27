/**
 * poetstar-service.js — 诗星海客户端服务层（P1-B）
 *
 * 调用策略（P2-C2）：
 *   1. 云优先：wx.cloud.callFunction({ name: 'poetstar' })，超时 6s；
 *   2. 云端不可用（未初始化 / 未部署 / 断网 / 超时）/ 返回异常形态 / 业务非 0
 *      → 一律返回错误态（code + COPY 文案），不再执行本地内容；
 *   3. 业务错误码 4001（参数）/ 4002（不存在）/ 4003（未审核）/ 5000（内部）原样透传；
 *      无 wx.cloud 环境（本地/测试）返回 5000；
 *   4. 出参一律判 code：0 正常；非 0 各有降级文案（COPY），页面给「错误态 + 重试」，不得白屏；
 *      via 恒为 'cloud'（内容侧不再出现 'local'）。
 *
 * 注意：callLocal 只服务 R14 本地进度链路（进度 / 星卡 / 航线进度），不用于内容兜底。
 *
 * 进度桥接（P1-B3）见 poetstar-core.js 头注释。
 * 埋点公共字段（P1-F2）：scene=sea / ver=内容版本 / src=course|ext / ab=base，由 buildTrackParams 提供。
 */

var Core = require('./poetstar-core.js');
var Progress = require('./progress.js');
var INDEX = require('./poetstar-data.js'); // P3-A0-4：极小索引（诗人清单/课本诗反查/航线清单），不再是全量内容

// 进度桥接：课本完成进度（psa:progress）作为点亮推导源
Core.setCourseProgressReader(function () { return Progress.getAll(); });

var CLOUD_TIMEOUT_MS = 6000;
var CONTENT_VERSION = '10.6'; // 与 data/courses.json version 同步（P1-A 起为 10.6）
var DEFAULT_POET_ID = 'poet_libai';

// ---------- code → 降级文案（B2：不得白屏） ----------
var COPY = {
  0: '',
  4001: '内容走丢了，稍后再试试',
  4002: '这首诗还在准备中，先看看别的诗吧',
  4003: '内容还没准备好，先逛逛星空吧',
  5000: '星空信号不太好，稍后再来试试'
};
function copyFor(code) {
  if (code === 0) return '';
  return COPY[code] || COPY[5000];
}

// ---------- 云调用 ----------

function cloudAvailable() {
  return typeof wx !== 'undefined' && wx.cloud && typeof wx.cloud.callFunction === 'function';
}

// 测试注入点（node 环境无 wx；真机不需要）
var _cloudCallImpl = null;

function callCloud(action, params) {
  if (_cloudCallImpl) return _cloudCallImpl(action, params);
  return new Promise(function (resolve) {
    var settled = false;
    var timer = setTimeout(function () {
      if (!settled) { settled = true; resolve({ __error: 'timeout' }); }
    }, CLOUD_TIMEOUT_MS);
    try {
      wx.cloud.callFunction({
        name: 'poetstar',
        data: params,
        success: function (res) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ result: res && res.result });
        },
        fail: function (err) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ __error: (err && err.errMsg) || 'cloud fail' });
        }
      });
    } catch (e) {
      if (!settled) { settled = true; clearTimeout(timer); resolve({ __error: (e && e.message) || 'cloud exception' }); }
    }
  });
}

// ---------- 本地执行（R14 进度链路专用，不用于内容兜底） ----------

var _sharedStore = null;
function localStore() {
  if (!_sharedStore) _sharedStore = Core.createClientStore();
  return _sharedStore;
}

function callLocal(event) {
  try {
    return Core.dispatch(localStore(), event);
  } catch (e) {
    return { code: Core.ERR.INTERNAL, msg: '本地执行异常: ' + (e && e.message) };
  }
}

// ---------- P3-A0-4：poemId → poetId 会话缓存（索引态诗人归因） ----------
// 背诵链路需要 poetId 归因；来源：云端详情/行星响应（publicPoem 自 P3 起携带 poetId）+ 索引反查。
var _poemPoetRefs = {};
function cachePoemRef(poemId, poetId) {
  if (poemId && poetId && !_poemPoetRefs[poemId]) _poemPoetRefs[poemId] = poetId;
}
function poetIdFor(poemId) {
  if (!poemId) return '';
  if (_poemPoetRefs[poemId]) return _poemPoetRefs[poemId];
  // 索引反查：课本诗 ∪ 航线内诗
  var list = INDEX.coursePoems || [];
  for (var i = 0; i < list.length; i++) { if (list[i].i === poemId) return list[i].p; }
  var routes = INDEX.routes || [];
  for (var j = 0; j < routes.length; j++) {
    var ext = routes[j].extPoems || [];
    for (var k = 0; k < ext.length; k++) { if (ext[k].i === poemId) return ext[k].p; }
  }
  return '';
}

// ---------- B5：诗词正文会话缓存（弹窗提速） ----------
// 正文云端按需拉取后落本地缓存（内存 + wx storage），带内容版本校验；
// 上限 60 首（最近使用保留）防膨胀；键不入云同步白名单（正文不跨设备同步，控云成本）。
// A4 儿童模式合规：条目带 childOk 适龄凭证——儿童模式下只有凭证为 true 的条目可命中
// （凭证来源：儿童模式链路云端确认 / 极小索引反查 c=1；凭证缺失保守放行走云端复核）。
var POEM_TEXT_CACHE_KEY = 'psa:poetstarPoemTextCache';
var POEM_TEXT_CACHE_MAX = 60;
var _poemTextCache = null;

// 索引适龄反查（极小索引 coursePoems c + routes extPoems c；索引外 ext 诗 → undefined 保守处理）
var INDEX_CHILD_ELIGIBLE = {};
(INDEX.coursePoems || []).forEach(function (e) { INDEX_CHILD_ELIGIBLE[e.i] = e.c === 1; });
(INDEX.routes || []).forEach(function (r) {
  (r.extPoems || []).forEach(function (e) { INDEX_CHILD_ELIGIBLE[e.i] = e.c === 1; });
});
function indexChildEligible(poemId) { return INDEX_CHILD_ELIGIBLE[poemId]; }

function readPoemTextCache() {
  if (_poemTextCache) return _poemTextCache;
  try { _poemTextCache = wx.getStorageSync(POEM_TEXT_CACHE_KEY) || null; } catch (e) { _poemTextCache = null; }
  // 版本校验：内容版本变化即整体作废（B5 风险条款）
  if (!_poemTextCache || _poemTextCache.ver !== CONTENT_VERSION || !_poemTextCache.byId) {
    _poemTextCache = { ver: CONTENT_VERSION, byId: {} };
  }
  return _poemTextCache;
}

function writePoemTextCache(poemId, poem, childOk) {
  if (!poemId || !poem) return;
  var c = readPoemTextCache();
  c.byId[poemId] = { poem: poem, at: Date.now(), childOk: childOk === true };
  var keys = Object.keys(c.byId);
  if (keys.length > POEM_TEXT_CACHE_MAX) {
    keys.sort(function (a, b) { return (c.byId[a].at || 0) - (c.byId[b].at || 0); });
    keys.slice(0, keys.length - POEM_TEXT_CACHE_MAX).forEach(function (k) { delete c.byId[k]; });
  }
  _poemTextCache = c;
  try { wx.setStorageSync(POEM_TEXT_CACHE_KEY, c); } catch (e) { /* 存储满保留内存态 */ }
}

/**
 * 命中返回与 getPoemDetail 同构的 {code,data}（近即时渲染正文），未命中返回 null。
 * @param {string} poemId
 * @param {boolean} [childMode] 儿童模式下仅 childOk 凭证为 true 的条目可命中（A4）
 */
function getCachedPoemDetail(poemId, childMode) {
  if (!poemId) return null;
  var hit = readPoemTextCache().byId[poemId];
  if (!hit || !hit.poem || !hit.poem.text) return null;
  if (childMode === true && hit.childOk !== true) return null; // 无凭证保守放行走云端复核
  return { code: 0, data: { poem: hit.poem }, via: 'cache', toast: '' };
}

// ---------- 对外 API ----------

/**
 * call(action, params) → Promise<{ code, msg?, data?, via: 'cloud', toast }>
 * 内容只走云端：不可用 / 网络失败 / 异常形态 / 业务非 0 一律错误态，不执行本地内容。
 */
function call(action, params) {
  var event = Object.assign({ action: action }, params || {});
  if (!cloudAvailable()) {
    // 无云环境（本地/测试）：返回可重试错误态，不取本地内容
    return Promise.resolve(withCopy({ code: Core.ERR.INTERNAL, msg: '云开发不可用' }, 'cloud'));
  }
  return callCloud(action, event).then(function (res) {
    if (res && res.__error) {
      // 断网 / 超时 / 未部署 → 错误态（页面可重试），不执行本地内容
      return withCopy({ code: Core.ERR.INTERNAL, msg: res.__error }, 'cloud');
    }
    var r = res && res.result;
    if (!r || typeof r.code !== 'number') {
      // 云端返回异常形态 → 错误态
      return withCopy({ code: Core.ERR.INTERNAL, msg: '云端返回异常' }, 'cloud');
    }
    // 业务错误码原样透传（4001/4002/4003/5000），不执行本地内容
    return withCopy(r, 'cloud');
  });
}

function withCopy(res, via) {
  res = res || { code: Core.ERR.INTERNAL };
  res.via = via;
  res.toast = copyFor(res.code);
  return res;
}

// ---------- 常用封装 ----------

// P3-A2-2：星系按需拉诗摘要——单页上限 20（与云端 CONTENT_LIMITS.POEMS_PAGE 对齐）
var POET_POEMS_PAGE_SIZE = 20;

function getPoetPoems(poetId, opts) {
  // R14：行星点亮/掌握态以本地进度为准。云端提供内容 + 云端进度（P3 CloudStore 已落库），
  // 返回后用本地进度（psa:poetstarProgress + psa:progress 课本完成桥接）覆盖 lit/mastered。
  // P3-A0-4：本地合并不再经过本地行星列表（索引态无全量诗），直接按进度记录逐行星覆盖。
  // P3-A2-2：opts.page/pageSize 分页拉取（星系页首屏 20 条，更多星球按需续拉）；
  //   无分页参数时整表返回（P1/P2 兼容，上限由云端 POEMS_BY_POET_CAP 保证）。
  opts = opts || {};
  var pid = poetId || DEFAULT_POET_ID;
  var params = { poetId: pid, userId: 'local' };
  if (opts.page) params.page = opts.page;
  if (opts.pageSize) params.pageSize = opts.pageSize;
  return call('getPoetPoems', params).then(function (res) {
    return mergeLocalProgress(pid, res, !!(opts.page || opts.pageSize));
  });
}

/**
 * R14/P3-A0-4：行星 lit/mastered 本地进度合并。
 * 本地真值 = psa:poetstarProgress 记录（背诵掌握/点亮） ∪ 课本完成推导点亮（courseKey 桥接，索引反查）。
 * 按诗 id 直接覆盖云端结果并重算 stats；本地合并失败不阻塞内容展示（返回云端原结果）。
 * P3-A2-2：paged=true 时 stats 不能按返回切片重算（切片只是部分行星）——
 *   lit/mastered = 已加载切片的本地命中 ∪ 本地记录中按 poetId 归因的页外命中（全量口径不变）。
 */
function mergeLocalProgress(poetId, res, paged) {
  if (!res || res.code !== 0 || !res.data || !Array.isArray(res.data.planets) || !res.data.planets.length) return res;
  var localMap = {};
  try {
    localStore().getProgressByUser('local').forEach(function (p) {
      if (p && p.poemId) localMap[p.poemId] = p;
    });
  } catch (e) {
    return res;
  }
  var litCount = 0;
  var masteredCount = 0;
  var onPage = {};
  res.data.planets.forEach(function (p) {
    onPage[p.id] = true;
    var lp = localMap[p.id];
    if (lp) {
      p.lit = lp.lit === true;
      p.mastered = lp.mastered === true;
    }
    if (p.lit) litCount++;
    if (p.mastered) masteredCount++;
  });
  if (res.data.stats && paged) {
    Object.keys(localMap).forEach(function (k) {
      var lp = localMap[k];
      if (!lp || onPage[lp.poemId]) return;
      if (lp.poetId !== poetId) return;
      if (lp.lit === true) litCount++;
      if (lp.mastered === true) masteredCount++;
    });
    res.data.stats.lit = litCount;
    res.data.stats.mastered = masteredCount;
  } else if (res.data.stats) {
    res.data.stats.lit = litCount;
    res.data.stats.mastered = masteredCount;
  }
  return res;
}

function getPoetDetail(poetId) {
  return call('getPoetDetail', { poetId: poetId || DEFAULT_POET_ID });
}

function getPoemDetail(poemId, opts) {
  opts = opts || {};
  return call('getPoemDetail', { poemId: poemId, childMode: opts.childMode === true }).then(function (res) {
    // P3-A0-4：详情带 poetId（publicPoem 自 P3 起下发），缓存供背诵链路归因
    if (res && res.code === 0 && res.data && res.data.poem) {
      cachePoemRef(res.data.poem.id, res.data.poem.poetId);
      // B5：正文落本地缓存（带内容版本校验），弹窗二次打开近即时。
      // A4 适龄凭证：儿童模式链路云端确认 → true；否则索引反查（c=0 → false，索引外 → undefined 保守）
      var childOk = opts.childMode === true ? true : indexChildEligible(poemId);
      writePoemTextCache(res.data.poem.id, res.data.poem, childOk);
    }
    return res;
  });
}

function getRelatedPoems(poemId, relType, limit) {
  var params = { poemId: poemId, relType: relType || 'same_poet' };
  if (limit) params.limit = limit;
  return call('getRelatedPoems', params).then(function (res) {
    if (res && res.code === 0 && res.data && Array.isArray(res.data.poems)) {
      res.data.poems.forEach(function (p) { cachePoemRef(p.id, p.poetId); });
      return res;
    }
    // A1 真机回归兜底（2026-11-11）：联想入口只在云端成功时展示，弱网/云冷启动下入口不出现
    // （页面注释承诺的「云端失败自动本地兜底」随 P2-C2 改造失真）。云端不可用/失败时用本地
    // 索引态复算 same_poet 可荐诗恢复入口出现率；本地也失败才返回云端原错误态。
    // 仅兜底 same_poet（联想入口唯一用法；same_theme 需 theme 参数走原路）。
    if (res && res.code !== 0 && params.relType === 'same_poet') {
      var localRes = callLocal({ action: 'getRelatedPoems', poemId: poemId, relType: 'same_poet', limit: limit || 5 });
      if (localRes && localRes.code === 0 && localRes.data && Array.isArray(localRes.data.poems) && localRes.data.poems.length) {
        return withCopy(localRes, 'local');
      }
    }
    return res;
  });
}

function getUserPoetProgress(poetId, userId, opts) {
  opts = opts || {};
  // R14：进度/星卡读收敛本地——云端 store 无落库适配器（index.js createStore(null)），
  // 云端进度为实例内存态（写完即丢、多实例不共享），云读必空；本地持久层数据为准
  return Promise.resolve(withCopy(callLocal({
    action: 'getUserPoetProgress',
    poetId: poetId || DEFAULT_POET_ID,
    userId: userId || 'local',
    childMode: opts.childMode === true
  }), 'local'));
}

function saveRecitationAttempt(poemId, attempt, userId) {
  // R14：写路径收敛本地——背诵 passed 落 psa:poetstarProgress（lit/mastered）+ attempt 本地留痕。
  // P3-A0-4：poetId 归因（索引态可能不含该诗）——缓存/索引反查后随事件下发（core 兜底归因）
  return Promise.resolve(withCopy(callLocal({
    action: 'saveRecitationAttempt',
    poemId: poemId,
    poetId: poetIdFor(poemId),
    attempt: attempt,
    userId: userId || 'local'
  }), 'local'));
}

function getCardProgress(poetId, userId) {
  // R14：星卡由本地 recitation_attempt 计算（云端 attemptStore 同为内存态），读本地
  return Promise.resolve(withCopy(callLocal({
    action: 'getCardProgress',
    poetId: poetId || DEFAULT_POET_ID,
    userId: userId || 'local'
  }), 'local'));
}

/** 首次进入默认诗人（B2） */
function defaultPoetId() { return DEFAULT_POET_ID; }

/** P3 §十一 方案甲：星卡册/星卡读前确保诗人会话已注水（尽力而为；失败回落课本诗人聚合） */
function ensurePoetsHydrated(childMode) {
  if (Core.registeredPoets().length) return Promise.resolve();
  return call('getPoets', { childMode: childMode === true }).then(function (res) {
    registerPoetsFromResponse(res);
  }).catch(function () { /* 注水失败回落索引课本诗人，不阻塞 */ });
}

/** P2-D2 星卡册：批量星卡读本地（R14 口径，云端进度不可信） */
function getCards(opts) {
  opts = opts || {};
  return ensurePoetsHydrated(opts.childMode === true).then(function () {
    return Promise.resolve(withCopy(callLocal({
      action: 'getCards',
      userId: opts.userId || 'local',
      childMode: opts.childMode === true
    }), 'local'));
  });
}

// ---------- P2-E：主题航线 ----------

/** P2-E1 航线列表（内容走云优先；儿童模式只给适龄航线） */
function getRoutes(opts) {
  opts = opts || {};
  return call('getRoutes', { childMode: opts.childMode === true });
}

/**
 * P2-E1 航线进度：只认本地掌握态（R14），completed 由「全部诗掌握」复算。
 * @param {string} routeId
 * @param {Object} [opts] { userId }
 */
function getRouteProgress(routeId, opts) {
  opts = opts || {};
  return Promise.resolve(withCopy(callLocal({
    action: 'getRouteProgress',
    userId: opts.userId || 'local',
    routeId: routeId || '',
    childMode: opts.childMode === true
  }), 'local'));
}

/** P2-E2 落库航线进度（幂等；completed 只由掌握态决定） */
function saveRouteProgress(routeId, opts) {
  opts = opts || {};
  return Promise.resolve(withCopy(callLocal({
    action: 'saveRouteProgress',
    userId: opts.userId || 'local',
    routeId: routeId || '',
    childMode: opts.childMode === true
  }), 'local'));
}

/**
 * P2-E1/E2 航线详情：航线信息 + 本地进度 + 每首诗标题/掌握态。
 * 任何一环失败都返回可判 code，不白屏。
 */
function getRouteDetail(routeId, opts) {
  opts = opts || {};
  var childMode = opts.childMode === true;
  return getRoutes(opts).then(function (listRes) {
    if (listRes.code !== 0) return listRes;
    var route = (listRes.data.routes || []).filter(function (r) { return r.id === routeId; })[0];
    if (!route) return withCopy({ code: 4002, msg: '航线不存在' }, listRes.via || 'cloud');
    return getRouteProgress(routeId, opts).then(function (pr) {
      if (pr.code !== 0) return pr;
      var ids = route.poemIds || [];
      return Promise.all(ids.map(function (id) { return getPoemDetail(id, { childMode: childMode }); })).then(function (arr) {
        var poems = [];
        ids.forEach(function (id, i) {
          var x = arr[i];
          // R1：儿童模式下非适龄诗 getPoemDetail 返回 404，直接从航线展示里剔除
          if (childMode && (!x || x.code !== 0)) return;
          var poem = x && x.code === 0 && x.data && x.data.poem;
          poems.push({
            id: id,
            title: (poem && poem.title) || '',
            author: (poem && poem.author) || '',
            dynasty: (poem && poem.dynasty) || '',
            text: (poem && poem.text) || '',
            mastered: (pr.data.masteredPoemIds || []).indexOf(id) >= 0
          });
        });
        return withCopy({
          code: 0,
          data: { route: route, progress: pr.data, poems: poems }
        }, listRes.via || 'cloud');
      });
    });
  });
}

// ---------- P2-C：多诗人 / 星座导航 / LOD ----------
// C2 清理（2026-11-11）：星海总览/诗人星系/航线页已随降级下线——
// getPoetsPaged/getOverview/getPoemsByTheme/getPoetRelations/getConstellations/
// buildGalaxyView 客户端包装已删（云端 poetstar 协议保留，core 镜像层不动）。
// 联想（lesson/classic）、星卡（card/cards）、背诵（recite）链路函数保留。
// p1-c/p1-r/p2-f/p2-r 测试仍引用的 getPoetPoems/nextUnlitPlanet/getPoetsByBand/
// getRouteDetail 作兼容层保留，待测试收口时统一定夺。

var MY_STARMAP_PATH = '/pages/starry-sky/starry-sky';

/** P3 §十一 风险 1 方案甲：云端诗人响应 → Core 会话注入（诗人维度不进包，按需拉取） */
function registerPoetsFromResponse(res) {
  try {
    if (res && res.code === 0 && res.data && Array.isArray(res.data.poets) && res.data.poets.length) {
      Core.registerPoets(res.data.poets);
    }
  } catch (e) { /* 注入失败不影响内容展示 */ }
}

/** 接入诗人列表（P2-C1；儿童模式按审核态过滤在 core/dispatcher 内完成） */
function getPoets(opts) {
  opts = opts || {};
  return call('getPoets', { childMode: opts.childMode === true }).then(function (res) {
    registerPoetsFromResponse(res);
    return res;
  });
}

/** 按年龄/年级/册分批（P2-F 复用；childMode 下 grade 必填） */
function getPoetsByBand(opts) {
  opts = opts || {};
  return call('getPoetsByBand', {
    childMode: opts.childMode === true,
    grade: opts.grade || '',
    term: opts.term || '',
    limit: opts.limit
  }).then(function (res) {
    registerPoetsFromResponse(res);
    return res;
  });
}

/** 会话内诗人兜底（P2-T2 口径的方案甲形态：详情失败时用会话缓存，不再扫内嵌全量） */
function getCachedPoet(poetId) {
  return Core.registeredPoets().filter(function (p) { return p.id === poetId; })[0] || null;
}

// ---------- 埋点公共参数（P1-F2） ----------

function buildTrackParams(extra) {
  return Object.assign({
    scene: 'sea',
    ver: CONTENT_VERSION,
    src: 'ext',
    ab: 'base'
  }, extra || {});
}

/** 课内诗（tier=course）src=course，扩展诗 src=ext */
function srcForPoem(poem) {
  return poem && poem.tier === 'course' ? 'course' : 'ext';
}

// ---------- 联想模块（P1-C；P3-A0-4/方案甲 改走极小索引 coursePoets/coursePoems） ----------

/** 索引内查课本诗人（仅课本诗人入索引；全量诗人走云端会话注入） */
function indexPoet(poetId) {
  var poets = INDEX.coursePoets || [];
  for (var i = 0; i < poets.length; i++) {
    if (poets[i].id === poetId) return poets[i];
  }
  return null;
}

/**
 * 课本课完成 → 是否展示联想模块（C1/C3）
 * 只对「作者是已过审诗人、且同诗人还有其他已过审诗」的课本诗词课展示；
 * P3-A0-4：courseKey → 诗反查走索引 coursePoems；others = poet.poemCount - 1（全量聚合计数）。
 * @returns {null | { poemId, poetId, poetName, others }}
 */
function associationForCourse(courseKey) {
  if (!courseKey) return null;
  var list = INDEX.coursePoems || [];
  var entry = null;
  for (var i = 0; i < list.length; i++) {
    if (list[i].k === courseKey) { entry = list[i]; break; }
  }
  if (!entry) return null;
  var poet = indexPoet(entry.p);
  if (!poet) return null;
  // P2-F1：多诗人星系已开放，任一位首批诗人读完都可进自己的星系
  var others = typeof poet.poemCount === 'number' ? Math.max(poet.poemCount - 1, 0) : 0;
  return { poemId: entry.i, poetId: poet.id, poetName: poet.name, others: others };
}

/**
 * 经典诵读完成页联想（R7）：按 title + author 反查该篇目是否属于诗星海已过审条目。
 * P3-A0-4：走索引 coursePoems（title+poetName 匹配）；作者取诗人名。
 * title 归一化：去掉「（…）」后缀（如 古朗月行 ↔ 古朗月行（节选））；author 需完全一致。
 * 范围说明：索引只含课本诗（course tier）——非课本的经典篇目不再本地联想（内容按需化的既定取舍）。
 * @returns null | { poemId, poetId, poetName, others }
 */
function associationForClassic(title, author) {
  if (!title || !author) return null;
  function normTitle(t) { return String(t).replace(/（[^）]*）/g, '').trim(); }
  var target = normTitle(title);
  if (!target) return null;
  var list = INDEX.coursePoems || [];
  var entry = null;
  for (var i = 0; i < list.length; i++) {
    if (normTitle(list[i].t || '') === target) { entry = list[i]; break; }
  }
  if (!entry) return null;
  var poet = indexPoet(entry.p);
  if (!poet || poet.name !== author) return null;
  var others = typeof poet.poemCount === 'number' ? Math.max(poet.poemCount - 1, 0) : 0;
  return { poemId: entry.i, poetId: poet.id, poetName: poet.name, others: others };
}

/**
 * 高亮目标（C2）：从 from_poem_id 起向后找第一颗未点亮行星，找不到则从头找；
 * 全点亮返回 null。planets 为 getPoetPoems 返回顺序（课本序 + 扩展）。
 */
function nextUnlitPlanet(planets, fromPoemId) {
  if (!planets || !planets.length) return null;
  var start = 0;
  if (fromPoemId) {
    for (var i = 0; i < planets.length; i++) {
      if (planets[i].id === fromPoemId) { start = i + 1; break; }
    }
    if (start >= planets.length) start = 0;
  }
  for (var k = 0; k < planets.length; k++) {
    var p = planets[(start + k) % planets.length];
    if (!p.lit) return p.id;
  }
  return null;
}

/**
 * 星卡等级跃迁检测（P1-E2）：对比背诵通过前后的星卡，产出 card_level_up 参数。
 * source/ref_id 从 trace 差集推导：新增学期线 → 'semester' + 学期键；新增航线 → 'route' + 航线 id。
 * @returns null | { from_level, to_level, source:'semester'|'route', ref_id:string }
 */
function cardLevelDelta(oldCard, newCard) {
  if (!oldCard || !newCard) return null;
  var from = oldCard.level || 0;
  var to = newCard.level || 0;
  if (to <= from) return null;
  var oldTerms = (oldCard.trace && oldCard.trace.semesterTermsMastered) || [];
  var newTerms = (newCard.trace && newCard.trace.semesterTermsMastered) || [];
  var oldRoutes = (oldCard.trace && oldCard.trace.routesMastered) || [];
  var newRoutes = (newCard.trace && newCard.trace.routesMastered) || [];
  for (var i = 0; i < newTerms.length; i++) {
    if (oldTerms.indexOf(newTerms[i]) < 0) {
      return { from_level: from, to_level: to, source: 'semester', ref_id: newTerms[i] };
    }
  }
  for (var j = 0; j < newRoutes.length; j++) {
    if (oldRoutes.indexOf(newRoutes[j]) < 0) {
      return { from_level: from, to_level: to, source: 'route', ref_id: newRoutes[j] };
    }
  }
  return { from_level: from, to_level: to, source: 'semester', ref_id: '' };
}

// ---------- 测试辅助 ----------

function _setCloudCallImpl(fn) { _cloudCallImpl = fn; }
function _resetForTest() {
  _cloudCallImpl = null;
  _sharedStore = null;
  _poemPoetRefs = {};
  _poemTextCache = null;
  try { wx.removeStorageSync(POEM_TEXT_CACHE_KEY); } catch (e) {}
  Core.setCourseProgressReader(function () { return {}; });
  Core._resetLocalProgressForTest();
  try { wx.removeStorageSync(Core.LOCAL_PROGRESS_KEY); } catch (e) {}
}

/** B5 测试注入口：直接放置正文缓存（含构造旧版本脏数据用例） */
function _setPoemTextCacheForTest(cache) { _poemTextCache = cache; }

module.exports = {
  CONTENT_VERSION: CONTENT_VERSION,
  COPY: COPY,
  copyFor: copyFor,
  call: call,
  POET_POEMS_PAGE_SIZE: POET_POEMS_PAGE_SIZE,
  getPoetPoems: getPoetPoems,
  getPoetDetail: getPoetDetail,
  getPoemDetail: getPoemDetail,
  getCachedPoemDetail: getCachedPoemDetail,
  getRelatedPoems: getRelatedPoems,
  getUserPoetProgress: getUserPoetProgress,
  saveRecitationAttempt: saveRecitationAttempt,
  getCardProgress: getCardProgress,
  defaultPoetId: defaultPoetId,
  getCards: getCards,
  getRoutes: getRoutes,
  getRouteProgress: getRouteProgress,
  saveRouteProgress: saveRouteProgress,
  getRouteDetail: getRouteDetail,
  MY_STARMAP_PATH: MY_STARMAP_PATH,
  getPoets: getPoets,
  getPoetsByBand: getPoetsByBand,
  getCachedPoet: getCachedPoet,
  buildTrackParams: buildTrackParams,
  srcForPoem: srcForPoem,
  associationForCourse: associationForCourse,
  associationForClassic: associationForClassic,
  nextUnlitPlanet: nextUnlitPlanet,
  cardLevelDelta: cardLevelDelta,
  _setCloudCallImpl: _setCloudCallImpl,
  _setPoemTextCacheForTest: _setPoemTextCacheForTest,
  _resetForTest: _resetForTest
};
