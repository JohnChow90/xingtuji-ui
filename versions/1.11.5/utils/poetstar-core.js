/**
 * poetstar-core.js — 诗星海客户端本地核心（P1-B 降级底座 → P3-A0-4 索引化）
 *
 * 与 cloudfunctions/poetstar/dispatcher.js 保持逻辑镜像：
 *   - dispatch / 错误码 / 审核过滤 / 星卡计算同构（scripts/p1-b-test-galaxy.js 有 parity 断言）
 *   - 云函数可用时走 wx.cloud.callFunction；不可用（未部署/断网/超时）时内容一律错误态（P2-C2 口径），
 *     本地 dispatch 仅服务 R14 进度链路（进度 / 星卡 / 航线进度），不做内容兜底
 *
 * P3-A0-4 内容来源：
 *   - 运行时（真机）：utils/poetstar-data.js 极小索引（诗人清单/课本诗反查/航线清单），
 *     只支撑进度链路的计算；诗词正文等全量内容一律云端按需拉取
 *   - 测试：createClientStore({ content }) 注入全量 JSON 内容（与云端 dispatcher 同源，parity 断言用）
 *
 * 点亮唯一链路（P0 背诵验收规范 §4.2/4.4，平野拍板 2026-11-10）：
 *   - 点亮（lit）：只认无提示背诵通过产生的掌握态 —— resolveLit 口径为 mastered === true；
 *     课本完成推导的 lit 仅为历史兼容保留，不作为任何前台点亮判定（A3 统一定义）
 *   - 掌握（mastered）：仅由无提示背诵通过产生（saveRecitationAttempt status=passed）
 *
 * P3-A0 顺带修复 P2 遗留缺陷：诗词详情/背诵链路补 poetId 归因（index 内缺诗时由调用方传入 poetId 兜底）
 */

var DATA = require('./poetstar-data.js');
var ERR = {
  OK: 0,
  BAD_PARAM: 4001,
  NOT_FOUND: 4002,
  NOT_APPROVED: 4003,
  INTERNAL: 5000
};

// ---------- 客户端 store（实现与 cloudfunctions/poetstar/store.js 相同的接口） ----------

var LOCAL_PROGRESS_KEY = 'psa:poetstarProgress';

// 内存优先，wx 存储做持久化（无 wx 环境（node 测试）自动退化为纯内存）
var _memMap = null;

function readLocalMap() {
  if (_memMap) return _memMap;
  try {
    _memMap = require('./student-store.js').get(LOCAL_PROGRESS_KEY) || {}; // U3：按学生分档
  } catch (e) {
    _memMap = {};
  }
  return _memMap;
}

function writeLocalMap(map) {
  _memMap = map;
  try {
    require('./student-store.js').set(LOCAL_PROGRESS_KEY, map);
    // 渐进解锁 S7：云同步脏标记
    try { require('./progress-sync.js').markDirty(LOCAL_PROGRESS_KEY); } catch (e2) {}
  } catch (e) { /* 存储满时静默（内存态仍在） */ }
}

// P2：航线进度与星卡快照的本地持久层（云函数部署前先本地落盘，契约同 db-schema）
var LOCAL_ROUTE_KEY = 'psa:poetstarRouteProgress';
var LOCAL_CARD_KEY = 'psa:poetstarCards';
var _routeMap = null;
var _cardMap = null;

function readRouteMap() {
  if (_routeMap) return _routeMap;
  try { _routeMap = require('./student-store.js').get(LOCAL_ROUTE_KEY) || {}; } catch (e) { _routeMap = {}; }
  return _routeMap;
}
function writeRouteMap(map) {
  _routeMap = map;
  try { require('./student-store.js').set(LOCAL_ROUTE_KEY, map); try { require('./progress-sync.js').markDirty(LOCAL_ROUTE_KEY); } catch (e2) {} } catch (e) { /* 静默 */ }
}
function readCardMap() {
  if (_cardMap) return _cardMap;
  try { _cardMap = require('./student-store.js').get(LOCAL_CARD_KEY) || {}; } catch (e) { _cardMap = {}; }
  return _cardMap;
}
function writeCardMap(map) {
  _cardMap = map;
  try { require('./student-store.js').set(LOCAL_CARD_KEY, map); try { require('./progress-sync.js').markDirty(LOCAL_CARD_KEY); } catch (e2) {} } catch (e) { /* 静默 */ }
}

/** 课本课程完成进度（utils/progress.js 的 psa:progress；注入便于测试） */
var courseProgressReader = function () { return {}; };
function setCourseProgressReader(fn) { courseProgressReader = fn || function () { return {}; }; }

/** P3 §十一 风险 1 方案甲：运行时诗人表（云端 getPoets 按需拉取后会话注入；不进包） */
var _registeredPoets = [];
function registerPoets(list) {
  if (!Array.isArray(list)) return;
  list.forEach(function (p) {
    if (!p || !p.id) return;
    _registeredPoets = _registeredPoets.filter(function (x) { return x.id !== p.id; });
    _registeredPoets.push(p);
  });
}
function registeredPoets() { return _registeredPoets.slice(); }

/**
 * P3-A0-4 + 方案甲：从极小索引构建进度链路所需的内容子集。
 * 诗人表 = 课本诗人聚合（coursePoets，有界）；全量诗人由 livePoets() 在运行时动态并入
 * 会话注册表（registerPoets），注册发生在 store 创建之后也能生效。
 * 桩不含正文/拼音/注释——内容展示一律走云端；这里只给「哪些诗属于哪个诗人 / 课本归属 / 适龄」。
 */
function contentFromIndex() {
  var poets = (DATA.coursePoets || []).map(function (p) {
    return {
      id: p.id,
      name: p.name,
      title: '',
      dynasty: '',
      orderIndex: 999,
      childModeEligible: p.child === true,
      auditStatus: 'approved',
      poemCount: typeof p.poemCount === 'number' ? p.poemCount : undefined,
      childPoemCount: typeof p.childPoemCount === 'number' ? p.childPoemCount : undefined
    };
  });

  var poemStubs = [];
  (DATA.coursePoems || []).forEach(function (c) {
    poemStubs.push({
      id: c.i, poetId: c.p, title: c.t || '', tier: 'course',
      grade: c.g || '', term: c.m || '', courseKey: c.k || '',
      childModeEligible: c.c === 1, auditStatus: 'approved'
    });
  });
  (DATA.routes || []).forEach(function (r) {
    (r.extPoems || []).forEach(function (e) {
      poemStubs.push({
        id: e.i, poetId: e.p, title: '', tier: 'ext',
        grade: '', term: '', courseKey: '',
        childModeEligible: e.c === 1, auditStatus: 'approved'
      });
    });
  });

  var poetPoemRelations = poemStubs.map(function (s, i) {
    return { id: 'ppr_idx_' + i, poetId: s.poetId, poemId: s.id, relType: 'authored', auditStatus: 'approved' };
  });

  var routes = (DATA.routes || []).map(function (r) {
    return {
      id: r.id, title: r.title, theme: r.theme || '', description: r.description || '',
      poetIds: r.poetIds || [], poemIds: r.poemIds || [],
      childModeEligible: r.child === true, auditStatus: 'approved'
    };
  });

  return {
    poets: poets,
    poems: poemStubs,
    relations: { poetPoemRelations: poetPoemRelations, poemThemeRelations: [] },
    routes: routes,
    poetRelations: [],
    constellations: []
  };
}

function createClientStore(options) {
  options = options || {};
  // 测试注入全量内容（parity 断言 / 内容用例）；运行时用极小索引
  var isIndexMode = !options.content;
  var content = options.content || contentFromIndex();
  var poets = content.poets;
  var poems = content.poems;
  var relations = content.relations || { poetPoemRelations: [], poemThemeRelations: [] };
  var routes = content.routes || [];
  var poetRelations = (content.poetRelations || []).slice();
  var constellations = (content.constellations || []).slice();

  /** P3 §十一 方案甲：index 模式下动态并入会话注册诗人（注册发生在 store 创建之后也生效） */
  function livePoets() {
    if (!isIndexMode || !_registeredPoets.length) return poets;
    var byId = {};
    poets.forEach(function (p) { byId[p.id] = p; });
    _registeredPoets.forEach(function (p) {
      if (!p || !p.id) return;
      var prev = byId[p.id];
      byId[p.id] = {
        id: p.id,
        name: p.name,
        title: p.title || (prev && prev.title) || '',
        dynasty: p.dynasty || (prev && prev.dynasty) || '',
        orderIndex: typeof p.orderIndex === 'number' ? p.orderIndex : ((prev && prev.orderIndex) || 999),
        childModeEligible: p.childModeEligible === true || !!(prev && prev.childModeEligible),
        // P3-A3：诚实携带审核态——云端 getPoets 只回 approved，注入即 approved（缺省回退，兼容历史 fixture）；
        // 显式非 approved（如 draft）不得被洗白，isApproved 过滤层据此拦截
        auditStatus: p.auditStatus || (prev && prev.auditStatus) || 'approved',
        poemCount: typeof p.poemCount === 'number' ? p.poemCount : (prev && prev.poemCount),
        childPoemCount: typeof p.childPoemCount === 'number' ? p.childPoemCount : (prev && prev.childPoemCount)
      };
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  var poetById = {};
  poets.forEach(function (p) { poetById[p.id] = p; });
  var poemById = {};
  poems.forEach(function (p) { poemById[p.id] = p; });
  var constellationById = {};
  constellations.forEach(function (c) { constellationById[c.id] = c; });
  var routeById = {};
  routes.forEach(function (r) { routeById[r.id] = r; });

  var store = {
    getPoets: function () { return livePoets(); },
    getPoet: function (id) {
      var list = livePoets();
      for (var i = 0; i < list.length; i++) { if (list[i].id === id) return list[i]; }
      return null;
    },
    getPoem: function (id) { return poemById[id] || null; },

    getPoemsByPoet: function (poetId) {
      var ids = {};
      relations.poetPoemRelations.forEach(function (r) {
        if (r.poetId === poetId && r.relType === 'authored') ids[r.poemId] = true;
      });
      return Object.keys(ids).map(function (id) { return poemById[id]; }).filter(Boolean);
    },

    getPoemsByTheme: function (theme) {
      var ids = [];
      relations.poemThemeRelations.forEach(function (r) {
        if (r.theme === theme && ids.indexOf(r.poemId) < 0) ids.push(r.poemId);
      });
      return ids.map(function (id) { return poemById[id]; }).filter(Boolean);
    },

    // ---------- P3 分页/聚合（镜像 store.js buildContentApi；索引态为部分口径，运行时总览走云端） ----------
    getPoetsPaged: function (filter, params) {
      filter = filter || {};
      var page = Math.max(parseInt(params && params.page, 10) || 1, 1);
      var pageSize = Math.min(Math.max(parseInt(params && params.pageSize, 10) || 20, 1), 20);
      var themePoetIds = null;
      if (filter.theme) {
        themePoetIds = {};
        this.getPoemsByTheme(filter.theme).forEach(function (p) { if (p.poetId) themePoetIds[p.poetId] = true; });
      }
      var matched = livePoets().filter(function (p) {
        if (p.auditStatus !== 'approved') return false;
        if (filter.dynasty && p.dynasty !== filter.dynasty) return false;
        if (themePoetIds && !themePoetIds[p.id]) return false;
        if (filter.ageBand) {
          var bands = p.ageBands || [];
          if (bands.length && bands.indexOf(filter.ageBand) < 0) return false;
        }
        return true;
      }).sort(function (a, b) { return (a.orderIndex || 999) - (b.orderIndex || 999); });
      var start = (page - 1) * pageSize;
      var slice = matched.slice(start, start + pageSize);
      return { poets: slice, total: matched.length, page: page, hasMore: start + slice.length < matched.length };
    },

    getPoemsByPoetPaged: function (poetId, params) {
      var all = this.getPoemsByPoet(poetId).filter(function (p) { return p && p.auditStatus === 'approved'; });
      var page = Math.max(parseInt(params && params.page, 10) || 1, 1);
      var pageSize = Math.min(Math.max(parseInt(params && params.pageSize, 10) || 20, 1), 20);
      var start = (page - 1) * pageSize;
      var slice = all.slice(start, start + pageSize);
      return { poems: slice, total: all.length, page: page, hasMore: start + slice.length < all.length };
    },

    getPoemsByThemePaged: function (theme, params) {
      var all = this.getPoemsByTheme(theme).filter(function (p) { return p && p.auditStatus === 'approved'; });
      var page = Math.max(parseInt(params && params.page, 10) || 1, 1);
      var pageSize = Math.min(Math.max(parseInt(params && params.pageSize, 10) || 20, 1), 20);
      var start = (page - 1) * pageSize;
      var slice = all.slice(start, start + pageSize);
      return { poems: slice, total: all.length, page: page, hasMore: start + slice.length < all.length };
    },

    getPoemsMetaByIds: function (ids) {
      return (ids || []).map(function (id) { return poemById[id] || null; }).filter(function (p) { return p && p.auditStatus === 'approved'; });
    },

    /** 索引态口径：诗人计数来自索引聚合；主题分布索引未携带（运行时总览走云端 getOverview） */
    getOverview: function () {
      var dynastyPoets = {};
      livePoets().forEach(function (p) {
        if (p.auditStatus !== 'approved' || !p.dynasty) return;
        dynastyPoets[p.dynasty] = (dynastyPoets[p.dynasty] || 0) + 1;
      });
      var dynastyPoems = {};
      poems.forEach(function (p) {
        if (p.auditStatus !== 'approved' || !p.dynasty) return;
        dynastyPoems[p.dynasty] = (dynastyPoems[p.dynasty] || 0) + 1;
      });
      return {
        dynastyPoets: dynastyPoets,
        dynastyPoems: dynastyPoems,
        themePoems: {},
        totals: {
          poets: livePoets().filter(function (p) { return p.auditStatus === 'approved'; }).length,
          poems: typeof DATA.counts === 'object' && DATA.counts ? (DATA.counts.poems || poems.length) : poems.length,
          routes: routes.filter(function (r) { return r.auditStatus === 'approved'; }).length,
          constellations: constellations.filter(function (c) { return c.auditStatus === 'approved'; }).length
        }
      };
    },

    getRoutes: function () { return routes.slice(); },
    getRoute: function (id) { return routeById[id] || null; },

    /** P3 §十一 方案甲：诗人维度不进包——getPoets 出参携带聚合。
     *  index 模式：从 livePoets 的 poemCount 聚合（coursePoets/云端注入均带全量计数）；
     *  注入模式：从内容诗列表聚合（与云同步版同语义）。 */
    getPoemCountsByPoet: function () {
      var all = {};
      var child = {};
      if (isIndexMode) {
        livePoets().forEach(function (p) {
          if (typeof p.poemCount === 'number') all[p.id] = p.poemCount;
          if (typeof p.childPoemCount === 'number') child[p.id] = p.childPoemCount;
        });
        return { all: all, child: child };
      }
      poems.forEach(function (p) {
        if (p.auditStatus !== 'approved' || !p.poetId) return;
        all[p.poetId] = (all[p.poetId] || 0) + 1;
        if (p.childModeEligible === true) child[p.poetId] = (child[p.poetId] || 0) + 1;
      });
      return { all: all, child: child };
    },

    getPoetRelations: function (poetId) {
      return poetRelations.filter(function (r) {
        return !poetId || r.fromPoetId === poetId || r.toPoetId === poetId;
      });
    },

    getConstellations: function () { return constellations.slice(); },
    getConstellation: function (id) { return constellationById[id] || null; },

    /**
     * 进度合并：本地背诵进度 + 课本完成推导条目（历史兼容保留）。
     * 课本完成的 lit 为推导值（不落 psa:poetstarProgress），前台点亮判定只认 mastered
     * （A3 统一定义：星图 resolveLit 与星卡 stats 同口径，推导 lit 不计入已点亮）。
     */
    getProgressByUser: function (userId) {
      var out = {};
      var localMap = readLocalMap();
      Object.keys(localMap).forEach(function (k) {
        var p = localMap[k];
        if (p && p.userId === userId) out[p.poemId] = p;
      });
      var courseMap = courseProgressReader();
      poems.forEach(function (p) {
        if (!p.courseKey) return;
        var entry = courseMap[p.courseKey];
        var completed = !!(entry && entry.state === 'completed');
        if (!completed) return;
        var cur = out[p.id];
        out[p.id] = {
          userId: userId,
          poemId: p.id,
          poetId: p.poetId,
          lit: true,
          mastered: !!(cur && cur.mastered === true),
          readCount: (cur && cur.readCount) || 0,
          source: (cur && cur.source) || 'course',
          updatedAt: (cur && cur.updatedAt) || ''
        };
      });
      return Object.keys(out).map(function (k) { return out[k]; });
    },

    getProgress: function (userId, poemId) {
      var list = store.getProgressByUser(userId);
      for (var i = 0; i < list.length; i++) {
        if (list[i].poemId === poemId) return list[i];
      }
      return null;
    },

    saveProgress: function (progress) {
      progress.updatedAt = nowISO();
      var map = readLocalMap();
      map[progress.userId + '|' + progress.poemId] = progress;
      writeLocalMap(map);
      return progress;
    },

    saveRecitationAttempt: function (record) {
      var map = readLocalMap();
      map._attempts = map._attempts || [];
      map._attempts.push(record);
      // 只保留最近 200 条，防止无限膨胀
      if (map._attempts.length > 200) map._attempts = map._attempts.slice(-200);
      writeLocalMap(map);
      return record;
    },

    getRecitationAttempts: function (userId, poemId) {
      var map = readLocalMap();
      return (map._attempts || []).filter(function (r) {
        return (!userId || r.userId === userId) && (!poemId || r.poemId === poemId);
      });
    },

    // ---------- P2：航线进度 / 星卡快照（本地持久层，契约同 db-schema） ----------
    getRouteProgress: function (userId, routeId) {
      return readRouteMap()[userId + '|' + routeId] || null;
    },

    getRouteProgressByUser: function (userId) {
      var map = readRouteMap();
      return Object.keys(map).filter(function (k) {
        return map[k] && map[k].userId === userId;
      }).map(function (k) { return map[k]; });
    },

    saveRouteProgress: function (doc) {
      doc.updatedAt = nowISO();
      var map = readRouteMap();
      map[doc.userId + '|' + doc.routeId] = doc;
      writeRouteMap(map);
      return doc;
    },

    getCardDoc: function (userId, poetId) {
      return readCardMap()[userId + '|' + poetId] || null;
    },

    saveCardSnapshot: function (card) {
      if (!card) return null;
      var doc = {
        userId: card.userId,
        poetId: card.poetId,
        level: card.level,
        levelName: card.levelName,
        stars: card.stars,
        display: card.display,
        trace: card.trace || { semesterTermsMastered: [], routesMastered: [] },
        updatedAt: nowISO()
      };
      var map = readCardMap();
      map[doc.userId + '|' + doc.poetId] = doc;
      writeCardMap(map);
      return doc;
    }
  };

  return store;
}

// ---------- 分发逻辑（与 cloudfunctions/poetstar/dispatcher.js 镜像） ----------

function ok(data) { return { code: ERR.OK, data: data }; }
function bad(msg) { return { code: ERR.BAD_PARAM, msg: msg || '参数错误' }; }
function notFound(msg) { return { code: ERR.NOT_FOUND, msg: msg || '资源不存在' }; }

function isApproved(item) { return item && item.auditStatus === 'approved'; }
function childEligible(item) { return item && item.childModeEligible === true; }
function requireStr(v) { return typeof v === 'string' && v.length > 0; }

function publicPoem(p) {
  return {
    id: p.id, title: p.title, author: p.author, dynasty: p.dynasty, type: p.type,
    text: p.text, pinyinNote: p.pinyinNote || '', childNote: p.childNote || '',
    difficulty: p.difficulty,
    grade: p.grade || '', term: p.term || '', ageLevel: p.ageLevel || '',
    tier: p.tier, firstScreen: p.firstScreen === true, courseKey: p.courseKey || '', source: p.source,
    poetId: p.poetId,
    theme: p.theme || '', imagery: p.imagery || [], routeIds: p.routeIds || []
  };
}

function publicPoet(p) {
  return {
    id: p.id, name: p.name, title: p.title, dynasty: p.dynasty,
    dynastyGroup: p.dynastyGroup, verse: p.verse, introChild: p.introChild,
    starPosition: p.starPosition || null,
    constellationIds: p.constellationIds || [],
    ageBands: p.ageBands || [],
    gradeBands: p.gradeBands || [],
    termBands: p.termBands || [],
    orderIndex: typeof p.orderIndex === 'number' ? p.orderIndex : 999,
    poemCount: typeof p.poemCount === 'number' ? p.poemCount : undefined,
    childPoemCount: typeof p.childPoemCount === 'number' ? p.childPoemCount : undefined
  };
}

/** 分批匹配：无年级要求=全通过；指定年级时 band 为空（纯课外诗人）不命中（P3-A3：与 dispatcher 口径一致） */
function inBand(bands, value) {
  if (!value) return true;
  if (!bands || !bands.length) return false;
  return bands.indexOf(value) >= 0;
}

/**
 * 航线公开字段（R3）：儿童模式下不返回 price / priceNote。
 */
function publicRoute(route, childMode) {
  var out = {
    id: route.id, title: route.title, theme: route.theme, description: route.description,
    poetIds: route.poetIds || [], poemIds: route.poemIds || [],
    poemCount: (route.poemIds || []).length,
    childModeEligible: route.childModeEligible === true,
    free: true
  };
  if (childMode !== true) {
    out.price = route.price;
    out.priceNote = route.priceNote;
  }
  return out;
}

/** 航线进度复算（与 dispatcher.computeRouteState 镜像；客户端 store 恒同步） */
function computeRouteState(store, userId, route, childMode) {
  var poemIds = (route.poemIds || []).filter(function (id) {
    var p = store.getPoem(id);
    if (!isApproved(p)) return false;
    if (childMode === true && !childEligible(p)) return false;
    return true;
  });
  var pmap = {};
  store.getProgressByUser(userId).forEach(function (p) { pmap[p.poemId] = p; });
  var masteredIds = poemIds.filter(function (id) { return !!(pmap[id] && pmap[id].mastered === true); });
  var nextPoemId = '';
  for (var i = 0; i < poemIds.length; i++) {
    if (masteredIds.indexOf(poemIds[i]) < 0) { nextPoemId = poemIds[i]; break; }
  }
  return {
    poemIds: poemIds,
    masteredPoemIds: masteredIds,
    total: poemIds.length,
    mastered: masteredIds.length,
    completed: poemIds.length > 0 && masteredIds.length >= poemIds.length,
    nextPoemId: nextPoemId
  };
}

var actions = {

  getPoets: function (store, params) {
    params = params || {};
    var childMode = params.childMode === true;
    var poets = store.getPoets().filter(isApproved);
    if (childMode) poets = poets.filter(childEligible);
    if (params.dynasty) poets = poets.filter(function (p) { return p.dynasty === params.dynasty; });
    if (params.ageBand) poets = poets.filter(function (p) { return inBand(p.ageBands, params.ageBand); });
    if (params.theme) {
      var themeIds = {};
      store.getPoemsByTheme(params.theme).filter(isApproved).forEach(function (p) { if (p.poetId) themeIds[p.poetId] = true; });
      poets = poets.filter(function (p) { return themeIds[p.id]; });
    }
    // P3 §十一 方案甲镜像：出参携带全量聚合计数（与 dispatcher.annotatePoetCounts 同口径）
    var counts = store.getPoemCountsByPoet ? store.getPoemCountsByPoet() : null;
    if (counts && counts.all) {
      poets = poets.map(function (p) {
        return Object.assign({}, p, {
          poemCount: typeof counts.all[p.id] === 'number' ? counts.all[p.id] : p.poemCount,
          childPoemCount: counts.child && typeof counts.child[p.id] === 'number' ? counts.child[p.id] : p.childPoemCount
        });
      });
    }
    return pagePoets(poets, params);
  },

  getPoetDetail: function (store, params) {
    if (!requireStr(params.poetId)) return bad('poetId 必填');
    var poet = store.getPoet(params.poetId);
    if (!poet) return notFound('诗人不存在');
    if (!isApproved(poet)) return { code: ERR.NOT_APPROVED, msg: '内容未审核' };
    if (params.childMode === true && !childEligible(poet)) return notFound('诗人不存在');
    return ok({ poet: publicPoet(poet) });
  },

  getPoetPoems: function (store, params) {
    if (!requireStr(params.poetId)) return bad('poetId 必填');
    var poet = store.getPoet(params.poetId);
    if (!poet || !isApproved(poet)) return notFound('诗人不存在');

    var poems = store.getPoemsByPoet(params.poetId).filter(isApproved);
    if (params.childMode === true) poems = poems.filter(childEligible);

    var progressMap = {};
    if (params.userId) {
      store.getProgressByUser(params.userId).forEach(function (p) { progressMap[p.poemId] = p; });
    }

    var planets = poems.map(function (p) {
      var prog = progressMap[p.id];
      return {
        id: p.id, title: p.title, difficulty: p.difficulty,
        grade: p.grade || '', term: p.term || '', tier: p.tier,
        firstScreen: p.firstScreen === true, ageLevel: p.ageLevel || '',
        lit: !!(prog && prog.lit === true),
        mastered: !!(prog && prog.mastered === true)
      };
    });

    var stats = {
      total: planets.length,
      lit: planets.filter(function (x) { return x.lit; }).length,
      mastered: planets.filter(function (x) { return x.mastered; }).length
    };

    var total = planets.length;
    var out = { poetId: params.poetId, planets: planets, stats: stats, total: total, page: 1, hasMore: false };
    if (params.page || params.pageSize) {
      var page = Math.max(parseInt(params.page, 10) || 1, 1);
      var size = Math.min(Math.max(parseInt(params.pageSize, 10) || 20, 1), 20);
      var start = (page - 1) * size;
      var slice = planets.slice(start, start + size);
      out.planets = slice;
      out.page = page;
      out.hasMore = start + slice.length < total;
    }
    return ok(out);
  },

  getPoemDetail: function (store, params) {
    if (!requireStr(params.poemId)) return bad('poemId 必填');
    var poem = store.getPoem(params.poemId);
    if (!poem) return notFound('诗词不存在');
    if (!isApproved(poem)) return { code: ERR.NOT_APPROVED, msg: '内容未审核' };
    if (params.childMode === true && !childEligible(poem)) return notFound('诗词不存在');
    return ok({ poem: publicPoem(poem) });
  },

  getRelatedPoems: function (store, params) {
    if (!requireStr(params.poemId)) return bad('poemId 必填');
    var relType = params.relType || 'same_poet';
    var limit = Math.min(Math.max(parseInt(params.limit, 10) || 5, 1), 10);
    if (relType !== 'same_poet' && relType !== 'same_theme') return bad('relType 仅支持 same_poet | same_theme');
    if (relType === 'same_theme' && !requireStr(params.theme)) return bad('same_theme 需提供 theme');
    var poem = store.getPoem(params.poemId);
    if (!poem || !isApproved(poem)) return notFound('诗词不存在');

    var results = [];
    if (relType === 'same_poet') {
      results = store.getPoemsByPoet(poem.poetId)
        .filter(isApproved)
        .filter(function (p) { return p.id !== poem.id; });
    } else {
      var themePoems = store.getPoemsByTheme(params.theme).filter(isApproved);
      // 同主题时优先其他诗人，拓宽视野
      results = themePoems.filter(function (p) { return p.id !== poem.id; });
    }

    results = results.slice(0, limit).map(publicPoem);
    return ok({ poemId: params.poemId, relType: relType, poems: results });
  },

  getUserPoetProgress: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    if (!requireStr(params.poetId)) return bad('poetId 必填');
    var poet = store.getPoet(params.poetId);
    if (!poet) return notFound('诗人不存在');
    var childMode = params.childMode === true;
    var approved = store.getPoemsByPoet(params.poetId).filter(isApproved);
    var poems = childMode ? approved.filter(childEligible) : approved;
    var pmap = {};
    store.getProgressByUser(params.userId).forEach(function (p) { pmap[p.poemId] = p; });

    // stats.total：索引态取诗人全量聚合计数（childPoemCount/poemCount），注入态/DB 态取列表长度
    var statsTotal = childMode && typeof poet.childPoemCount === 'number'
      ? poet.childPoemCount
      : (typeof poet.poemCount === 'number' ? poet.poemCount : poems.length);
    var stats = { total: statsTotal, lit: 0, mastered: 0 };
    poems.forEach(function (p) {
      var prog = pmap[p.id];
      // A3 统一点亮定义（全站唯一口径）：点亮=无提示背诵通过（mastered），与星空图 resolveLit 一致；
      // 课本完成推导的 lit / 历史遗留 lit=true 不再计入
      if (prog && prog.mastered === true) { stats.mastered++; stats.lit++; }
    });

    var card = computeCardProgress(store, params.userId, params.poetId);
    if (store.saveCardSnapshot) store.saveCardSnapshot(card);
    return ok({ poetId: params.poetId, stats: stats, card: card });
  },

  saveLearningProgress: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    if (!requireStr(params.poemId)) return bad('poemId 必填');
    var action = params.type || 'lit';
    if (action !== 'lit' && action !== 'read') return bad('type 仅支持 lit | read');
    var poem = store.getPoem(params.poemId);
    // P3-A0-4：索引态可能不含该诗（非航线扩展诗）；云端详情已过审，允许调用方传 poetId 兜底归因
    if (!poem && !requireStr(params.poetId)) return notFound('诗词不存在或未审核');
    if (poem && !isApproved(poem)) return notFound('诗词不存在或未审核');

    var prev = store.getProgress(params.userId, params.poemId);
    var next = {
      userId: params.userId,
      poemId: params.poemId,
      poetId: (poem && poem.poetId) || params.poetId || '',
      lit: (prev && prev.lit === true) || action === 'lit',
      mastered: !!(prev && prev.mastered === true),
      readCount: ((prev && prev.readCount) || 0) + (action === 'read' ? 1 : 0),
      source: 'poetstar',
      updatedAt: nowISO()
    };
    store.saveProgress(next);
    return ok({ progress: { poemId: next.poemId, lit: next.lit, mastered: next.mastered, readCount: next.readCount } });
  },

  saveRecitationAttempt: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    if (!requireStr(params.poemId)) return bad('poemId 必填');
    var attempt = params.attempt || {};
    var status = attempt.status;
    if (['passed', 'retry', 'pending_review'].indexOf(status) < 0) {
      return bad('attempt.status 仅支持 passed | retry | pending_review');
    }
    var poem = store.getPoem(params.poemId);
    // P3-A0-4：索引态可能不含该诗（非航线扩展诗）；云端详情已过审，允许调用方传 poetId 兜底归因
    if (!poem && !requireStr(params.poetId)) return notFound('诗词不存在或未审核');
    if (poem && !isApproved(poem)) return notFound('诗词不存在或未审核');
    var poetId = (poem && poem.poetId) || params.poetId || '';

    var record = {
      id: 'ra_' + Date.now() + '_' + Math.floor(Math.random() * 100000),
      userId: params.userId,
      poemId: params.poemId,
      poetId: poetId,
      status: status,
      asrText: attempt.asrText || '',
      confirmedText: attempt.confirmedText || '',
      diff: attempt.diff || { missing: [], wrong: [], extra: [] },
      score: typeof attempt.score === 'number' ? attempt.score : null,
      candidates: attempt.candidates || [],
      extraRun: typeof attempt.extraRun === 'number' ? attempt.extraRun : null,
      extraText: attempt.extraText || '',
      createdAt: nowISO()
    };
    store.saveRecitationAttempt(record);

    var masteredWritten = false;
    if (status === 'passed') {
      var prev = store.getProgress(params.userId, params.poemId);
      var next = {
        userId: params.userId,
        poemId: params.poemId,
        poetId: poetId,
        lit: true,
        mastered: true,
        readCount: (prev && prev.readCount) || 0,
        source: 'recitation',
        updatedAt: nowISO()
      };
      store.saveProgress(next);
      masteredWritten = true;
      // R5/F1：掌握态落库后立即重算星卡快照（等级与模式无关）
      if (poetId && store.saveCardSnapshot) {
        store.saveCardSnapshot(computeCardProgress(store, params.userId, poetId));
      }
    }
    return ok({ attemptId: record.id, masteredWritten: masteredWritten });
  },

  getCardProgress: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    if (!requireStr(params.poetId)) return bad('poetId 必填');
    var poet = store.getPoet(params.poetId);
    if (!poet) return notFound('诗人不存在');
    var card = computeCardProgress(store, params.userId, params.poetId);
    if (store.saveCardSnapshot) store.saveCardSnapshot(card);
    return ok({ card: card });
  },

  getRoute: function (store, params) {
    if (!requireStr(params.routeId)) return bad('routeId 必填');
    var route = store.getRoute(params.routeId);
    if (!route) return notFound('航线不存在');
    if (!isApproved(route)) return { code: ERR.NOT_APPROVED, msg: '内容未审核' };

    var childMode = params.childMode === true;
    // R1：儿童模式过滤非适龄诗词，与 getPoetPoems / getPoemDetail 口径一致
    var poems = route.poemIds
      .map(function (id) { return store.getPoem(id); })
      .filter(isApproved)
      .filter(function (p) { return !childMode || childEligible(p); })
      .map(publicPoem);

    var progress = { total: poems.length, mastered: 0, completed: false };
    if (params.userId) {
      var pmap = {};
      store.getProgressByUser(params.userId).forEach(function (p) { pmap[p.poemId] = p; });
      poems.forEach(function (p) {
        var prog = pmap[p.id];
        if (prog && prog.mastered === true) progress.mastered++;
      });
      progress.completed = progress.mastered >= poems.length;
    }
    // R3：儿童模式不返回价格字段
    var routeOut = {
      id: route.id, title: route.title, theme: route.theme,
      description: route.description, poemCount: poems.length,
      childModeEligible: route.childModeEligible === true, free: true
    };
    if (!childMode) {
      routeOut.price = route.price;
      routeOut.priceNote = route.priceNote;
    }
    return ok({
      route: routeOut,
      poems: poems,
      progress: progress
    });
  },

  // ---------- P2 新增 action（与 dispatcher.js 11–17 镜像） ----------

  getPoetsByBand: function (store, params) {
    params = params || {};
    var childMode = params.childMode === true;
    var grade = params.grade || '';
    var term = params.term || '';
    if (childMode && !grade) return bad('childMode 下 grade 必填（按年级分批）');
    var limit = parseInt(params.limit, 10);
    if (!limit || limit < 1) limit = childMode ? 5 : 10;
    if (limit > 10) limit = 10;

    var all = store.getPoets().filter(isApproved).filter(function (p) {
      if (childMode && p.childModeEligible !== true) return false;
      // P3-A3：gradeBands 空=非课本诗人不命中年级分批；termBands 全库未分册（空）→ 视为不限册（与 dispatcher 口径一致）
      return inBand(p.gradeBands, grade) && (!p.termBands || !p.termBands.length || inBand(p.termBands, term));
    }).sort(function (a, b) {
      return (a.orderIndex || 999) - (b.orderIndex || 999);
    });

    var poets = all.slice(0, limit).map(publicPoet);
    return ok({
      band: { grade: grade, term: term, childMode: childMode },
      poets: poets, total: all.length,
      hasMore: all.length > poets.length, limit: limit
    });
  },

  getPoetRelations: function (store, params) {
    params = params || {};
    var poetId = params.poetId || '';
    if (poetId) {
      var poet = store.getPoet(poetId);
      if (!poet) return notFound('诗人不存在');
    }
    var relations = store.getPoetRelations(poetId).filter(isApproved).map(function (r) {
      return {
        id: r.id, fromPoetId: r.fromPoetId, toPoetId: r.toPoetId,
        relType: r.relType, note: r.note || ''
      };
    });
    return ok({ poetId: poetId, relations: relations, total: relations.length });
  },

  getConstellations: function (store, params) {
    params = params || {};
    var poetId = params.poetId || '';
    var list = store.getConstellations().filter(isApproved).filter(function (c) {
      return !poetId || (c.poetIds || []).indexOf(poetId) >= 0;
    }).sort(function (a, b) { return (a.orderIndex || 999) - (b.orderIndex || 999); });

    var constellations = list.map(function (c) {
      var poets = (c.poetIds || []).map(function (id) { return store.getPoet(id); })
        .filter(isApproved)
        .map(function (p) { return { id: p.id, name: p.name, title: p.title }; });
      return {
        id: c.id, name: c.name, type: c.type, theme: c.theme || '',
        poetIds: c.poetIds || [], poets: poets,
        childModeEligible: c.childModeEligible === true
      };
    });
    return ok({ poetId: poetId, constellations: constellations, total: constellations.length });
  },

  getRoutes: function (store, params) {
    params = params || {};
    var childMode = params.childMode === true;
    var routes = store.getRoutes().filter(isApproved).filter(function (r) {
      return !childMode || r.childModeEligible === true;
    });
    return ok({ routes: routes.map(function (r) { return publicRoute(r, childMode); }), total: routes.length });
  },

  getRouteProgress: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    if (!requireStr(params.routeId)) return bad('routeId 必填');
    var route = store.getRoute(params.routeId);
    if (!route) return notFound('航线不存在');
    if (!isApproved(route)) return { code: ERR.NOT_APPROVED, msg: '内容未审核' };

    var state = computeRouteState(store, params.userId, route, params.childMode === true);
    var saved = store.getRouteProgress ? store.getRouteProgress(params.userId, params.routeId) : null;
    return ok({
      routeId: route.id, total: state.total, mastered: state.mastered,
      completed: state.completed, nextPoemId: state.nextPoemId,
      masteredPoemIds: state.masteredPoemIds,
      enteredAt: (saved && saved.enteredAt) || '',
      completedAt: (saved && saved.completedAt) || ''
    });
  },

  saveRouteProgress: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    if (!requireStr(params.routeId)) return bad('routeId 必填');
    var route = store.getRoute(params.routeId);
    if (!route) return notFound('航线不存在');
    if (!isApproved(route)) return { code: ERR.NOT_APPROVED, msg: '内容未审核' };
    if (!store.saveRouteProgress) return bad('当前存储不支持航线进度');

    var state = computeRouteState(store, params.userId, route, params.childMode === true);
    var prev = store.getRouteProgress ? store.getRouteProgress(params.userId, params.routeId) : null;
    var doc = {
      userId: params.userId, routeId: route.id, poetIds: route.poetIds || [],
      poemIds: state.poemIds, masteredPoemIds: state.masteredPoemIds,
      enteredAt: (prev && prev.enteredAt) || nowISO(),
      completedAt: state.completed ? ((prev && prev.completedAt) || nowISO()) : '',
      completed: state.completed
    };
    store.saveRouteProgress(doc);

    return ok({
      routeId: route.id, total: state.total, mastered: state.mastered,
      completed: state.completed, nextPoemId: state.nextPoemId,
      masteredPoemIds: state.masteredPoemIds,
      enteredAt: doc.enteredAt, completedAt: doc.completedAt
    });
  },

  getCards: function (store, params) {
    if (!requireStr(params.userId)) return bad('userId 必填');
    var childMode = params.childMode === true;
    var wanted = params.poetIds || [];
    var poets = store.getPoets().filter(isApproved).filter(function (p) {
      if (childMode && p.childModeEligible !== true) return false;
      if (wanted.length && wanted.indexOf(p.id) < 0) return false;
      return true;
    }).sort(function (a, b) { return (a.orderIndex || 999) - (b.orderIndex || 999); });

    var cards = poets.map(function (p) {
      var card = computeCardProgress(store, params.userId, p.id);
      if (store.saveCardSnapshot) store.saveCardSnapshot(card);
      return {
        poetId: p.id, name: p.name, title: p.title,
        display: card.display, level: card.level, levelName: card.levelName,
        stars: card.stars, stats: card.stats, trace: card.trace
      };
    });
    return ok({ cards: cards, total: cards.length });
  },

  /** P3-A0-3 镜像：总览聚合（索引态部分口径；运行时总览走云端 getOverview） */
  getOverview: function (store, params) {
    if (typeof store.getOverview !== 'function') return bad('当前存储不支持总览聚合');
    return ok({ overview: store.getOverview() });
  }
};

/** 诗人列表分页出参（getPoets 复用；无分页参数时整表返回，P1/P2 兼容） */
function pagePoets(poets, params) {
  var total = poets.length;
  var mapped = poets.map(publicPoet);
  if (!params.page && !params.pageSize) {
    return ok({ poets: mapped, total: total, page: 1, hasMore: false });
  }
  var page = Math.max(parseInt(params.page, 10) || 1, 1);
  var size = Math.min(Math.max(parseInt(params.pageSize, 10) || 20, 1), 20);
  var start = (page - 1) * size;
  var slice = mapped.slice(start, start + size);
  return ok({ poets: slice, total: total, page: page, hasMore: start + slice.length < total });
}

// ---------- 星卡计算（镜像 dispatcher.computeCardProgress） ----------

function computeCardProgress(store, userId, poetId) {
  var LEVELS = ['未获得', '启蒙', '识韵', '知意', '成诵', '融通', '大家'];
  var level = 0;
  var stars = 0;
  var trace = { semesterTermsMastered: [], routesMastered: [] };

  // F2-A：等级只由进度决定，与 childMode 无关（同一份进度两端同一等级）
  // P3-A0-4：poet 计数来自索引聚合（stub store / 注入态无 poemCount 时回退列表长度，与 dispatcher 口径一致）
  var poet = (typeof store.getPoet === 'function' && store.getPoet(poetId)) || {};
  var poems = store.getPoemsByPoet(poetId).filter(isApproved);
  var pmap = {};
  store.getProgressByUser(userId).forEach(function (p) { pmap[p.poemId] = p; });
  var mastered = function (id) { return !!(pmap[id] && pmap[id].mastered === true); };

  // P3-A0-4：索引态「课本∪航线」桩不等于全量诗——stats.total 取诗人全量聚合计数（索引），注入态取列表长度
  var totalCount = typeof poet.poemCount === 'number' ? poet.poemCount : poems.length;
  var stats = { total: totalCount, lit: 0, mastered: 0 };
  poems.forEach(function (p) {
    var prog = pmap[p.id];
    // A3 统一点亮定义（全站唯一口径）：点亮=mastered，与星空图 resolveLit 同一标准；
    // 课本完成推导的 lit / 历史遗留 lit=true 不再计入，保证同一首诗星图与星卡状态一致
    if (prog && prog.mastered === true) { stats.mastered++; stats.lit++; }
  });

  var byTerm = {};
  poems.forEach(function (p) {
    if (p.tier !== 'course') return;
    var k = p.grade + '_' + p.term;
    if (!byTerm[k]) byTerm[k] = [];
    byTerm[k].push(p.id);
  });
  Object.keys(byTerm).forEach(function (k) {
    var ids = byTerm[k];
    var allMastered = ids.every(mastered);
    if (allMastered) {
      trace.semesterTermsMastered.push(k);
      level++;
    }
  });

  // 来源 2：该诗人在航线内的诗词全部掌握（R5：只算该诗人的诗，不要求整条航线完成）
  store.getRoutes().forEach(function (route) {
    if (!isApproved(route)) return;
    if ((route.poetIds || []).indexOf(poetId) < 0) return;
    var ids = (route.poemIds || []).filter(function (id) {
      var p = store.getPoem(id);
      return !!p && p.poetId === poetId && isApproved(p);
    });
    if (ids.length > 0 && ids.every(mastered)) {
      trace.routesMastered.push(route.id);
      // P3-A3：航线线升级来源设上限——每人最多计 3 条（内容扩容后航线变多，等级只取前 3 条，trace 仍全量记录）
      if (trace.routesMastered.length <= 3) level++;
    }
  });

  if (level > 6) {
    stars = Math.min(level - 6, 6);
    level = 6;
  }
  return {
    userId: userId,
    poetId: poetId,
    level: level,
    levelName: LEVELS[level],
    stars: stars,
    display: level === 0 ? '未获得' : (stars > 0 ? '大家 ' + stars + ' 星' : LEVELS[level]),
    maxLevel: 6,
    maxStars: 6,
    stats: stats,
    trace: trace,
    updatedAt: nowISO()
  };
}

function nowISO() { return new Date().toISOString(); }

/**
 * 云同步后失效本地内存缓存（A2）：progress-sync 拉取合并写盘后，_memMap/_routeMap/_cardMap
 * 仍是进程启动时的旧值，星空图/星卡会一直读到旧进度直到重启。置空后下一读自动回到 storage。
 */
function invalidateProgressCache() {
  _memMap = null;
  _routeMap = null;
  _cardMap = null;
}

function dispatch(store, event) {
  if (!event || !requireStr(event.action)) {
    return { code: ERR.BAD_PARAM, msg: 'action 必填' };
  }
  var fn = actions[event.action];
  if (!fn) {
    return { code: ERR.BAD_PARAM, msg: '未知 action: ' + event.action };
  }
  try {
    return fn(store, event);
  } catch (e) {
    return { code: ERR.INTERNAL, msg: '内部错误: ' + (e.message || e) };
  }
}

module.exports = {
  ERR: ERR,
  dispatch: dispatch,
  computeCardProgress: computeCardProgress,
  createClientStore: createClientStore,
  setCourseProgressReader: setCourseProgressReader,
  registerPoets: registerPoets,
  registeredPoets: registeredPoets,
  LOCAL_PROGRESS_KEY: LOCAL_PROGRESS_KEY,
  invalidateProgressCache: invalidateProgressCache,
  /** 测试专用：清空内存态进度与会话诗人表（下一读回到 storage） */
  _resetLocalProgressForTest: function () { _memMap = null; _registeredPoets = []; }
};
