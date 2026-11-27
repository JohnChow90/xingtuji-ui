/**
 * checklist-repository.js — 课标清单统一数据源层（A4，2026-11-24 清单云化）
 *
 * 数据源三级（A4-1）：内存缓存 → 本地缓存（psa:checklistSnapshot）→ 打包兜底（poetstar-checklist-data.js）。
 * getSnapshot() 同步返回当前快照（形态与打包 CLIST 同构：{kind,version,schemaVersion,counts,gradeCounts,items}），
 * 全站四消费方（home-focus / poem-access / checklist-entry / packages/checklist）统一从这里取，
 * 保证清单版本、总数、免费边界、推荐集合同源（A4-4 收口）。
 *
 * refresh()（A4-2 缓存策略）：
 *   - 单飞（同一冷启动最多 1 个并发请求）；成功后 24h TTL 内静默跳过
 *   - 服务端 poetstar getChecklist（A3）；knownVersion 协商，notModified 只刷新时间戳
 *   - 响应校验（A3-6/A4-2 数据防护）：schemaVersion 必须等于打包版本（旧响应不得覆盖新版本）、
 *     items 非空、无重复 poemId、counts.total 一致；不合法 → 静默丢弃，不动本地缓存
 *   - 失败静默：不 toast、不白屏、不阻塞启动（A4-5 首屏先用本地兜底立即渲染）
 *   - 成功换版本 → 内存快照原子替换 + 通知订阅方（A4-7 进程内一致性）
 */

var PACKAGED = require('./poetstar-checklist-data.js'); // 打包兜底快照（生成产物）
var STORAGE_KEY = 'psa:checklistSnapshot';
var TTL_MS = 24 * 60 * 60 * 1000; // A4-2：24 小时 TTL

var _memory = null;        // 当前内存快照（启动时懒加载：本地缓存 → 打包兜底）
var _loaded = false;
var _inFlight = null;      // 单飞锁（A4-1）
var _lastSuccessAt = 0;    // 上次成功刷新时间戳（TTL）
var _listeners = [];       // 订阅方（A4-7 轻量事件通知）

function packaged() { return PACKAGED; }

/** 客户端快照校验（与服务端 A3-6 同口径的客户端防线；旧版本响应不得覆盖） */
function validSnapshot(s) {
  if (!s || typeof s !== 'object') return false;
  if (s.schemaVersion !== PACKAGED.schemaVersion) return false; // 旧版本/未知 schema 拒收
  if (typeof s.version !== 'string' || !s.version) return false;
  if (!Array.isArray(s.items) || s.items.length === 0) return false;
  if (!s.counts || s.counts.total !== s.items.length) return false;
  var seen = {};
  for (var i = 0; i < s.items.length; i++) {
    var it = s.items[i];
    if (!it || !it.grade || !it.term) return false;
    var pid = it.poemId || '';
    if (pid) {
      if (seen[pid]) return false;
      seen[pid] = 1;
    }
  }
  return true;
}

/**
 * A4-2/P0-5 版本新旧比较：version 格式 YYYY.MM.DD.N → 逐段数值比较。
 * 返回 1(a 更新) / -1(a 更旧) / 0(同版) / null(任一无法解析 → 不参与比较，调用方放行兜底)。
 */
function compareVersion(a, b) {
  if (a === b) return 0;
  function parts(v) {
    var m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(v || ''));
    return m ? [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10), parseInt(m[4], 10)] : null;
  }
  var pa = parts(a), pb = parts(b);
  if (!pa || !pb) return null; // 非标准版本号：不做新旧判断（交由 schemaVersion 等其他防线）
  for (var i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

function loadCachedSnapshot() {
  try {
    var raw = wx.getStorageSync(STORAGE_KEY);
    if (raw && typeof raw === 'object' && raw.snapshot) {
      if (raw.fetchedAt) _lastSuccessAt = raw.fetchedAt;
      if (validSnapshot(raw.snapshot)) {
        // A4-2/P0-5 版本保护：缓存与打包兜底取较新者（缓存回滚到旧版本时不覆盖打包基线）
        var cmp = compareVersion(raw.snapshot.version, PACKAGED.version);
        if (cmp !== null && cmp < 0) return null; // 缓存比打包更旧 → 弃缓存
        return raw.snapshot;
      }
    }
  } catch (e) { /* 存储不可用回落打包兜底 */ }
  return null;
}

function ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  var cached = loadCachedSnapshot();
  _memory = cached || packaged(); // A4-1：本地缓存优先，其次打包兜底
}

/** 同步取当前快照（内存 → 本地缓存 → 打包兜底；毫秒级，渲染内可用） */
function getSnapshot() {
  ensureLoaded();
  return _memory;
}

/** 当前清单版本号 */
function version() {
  return getSnapshot().version || '';
}

function notify() {
  var snap = getSnapshot();
  _listeners.forEach(function (fn) {
    try { fn(snap); } catch (e) { /* 订阅方异常不扩散 */ }
  });
}

/** 订阅快照更新（A4-7）；返回退订函数 */
function subscribe(fn) {
  if (typeof fn !== 'function') return function () {};
  _listeners.push(fn);
  return function () {
    var idx = _listeners.indexOf(fn);
    if (idx >= 0) _listeners.splice(idx, 1);
  };
}

/** 写本地缓存 + 原子替换内存快照 + 通知 */
function adopt(snap) {
  _memory = snap;
  _lastSuccessAt = Date.now();
  try {
    wx.setStorageSync(STORAGE_KEY, { schemaVersion: snap.schemaVersion, version: snap.version, fetchedAt: _lastSuccessAt, snapshot: snap });
  } catch (e) { /* 存储失败仅影响下次冷启 */ }
  notify();
}

/**
 * 拉云端快照（A4-1/A4-2）：单飞 + 24h TTL；失败静默。
 * @param {Object} [opts] { force?: boolean（绕过 TTL，测试用）, done?: function(ok:boolean) }
 * @returns {Promise<boolean>|null} 并发时返回进行中的 Promise（同飞共享结果）
 */
function refresh(opts) {
  opts = opts || {};
  ensureLoaded();
  var done = typeof opts.done === 'function' ? opts.done : null;
  if (!opts.force && _lastSuccessAt && (Date.now() - _lastSuccessAt) < TTL_MS) {
    if (done) done(true);
    return Promise.resolve(true);
  }
  if (_inFlight) {
    if (done) _inFlight.then(done, function () { done(false); });
    return _inFlight;
  }
  if (typeof wx === 'undefined' || !wx.cloud || !wx.cloud.callFunction) {
    if (done) done(false);
    return Promise.resolve(false);
  }
  _inFlight = new Promise(function (resolve) {
    wx.cloud.callFunction({
      name: 'poetstar',
      data: { action: 'getChecklist', knownVersion: _memory.version || '' },
      success: function (res) {
        var r = (res && res.result) || {};
        if (r.code === 0 && r.data) {
          if (r.data.notModified) {
            _lastSuccessAt = Date.now(); // 同版本：只刷新 TTL，不动快照
            resolve(true);
            return;
          }
          if (validSnapshot(r.data)) {
            // A4-2/P0-5 版本保护：旧版本响应不得覆盖新版本（乱序/回滚防护）
            var cmp = compareVersion(r.data.version, _memory.version || '');
            if (cmp === -1) {
              resolve(false); // 旧响应拒收，本地快照不动
              return;
            }
            adopt(r.data);
            resolve(true);
            return;
          }
        }
        resolve(false); // 非法/失败响应：静默丢弃，本地缓存不动（A4-2 防护）
      },
      fail: function () { resolve(false); }
    });
  });
  _inFlight.then(function (ok) { _inFlight = null; if (done) done(ok); }, function () { _inFlight = null; if (done) done(false); });
  return _inFlight;
}

module.exports = {
  getSnapshot: getSnapshot,
  version: version,
  refresh: refresh,
  subscribe: subscribe,
  // 测试注入口（A5-4：本地兜底/远端成功/远端失败/旧响应逆序/缓存污染/清缓存恢复）
  _resetForTest: function () {
    _memory = null; _loaded = false; _inFlight = null; _lastSuccessAt = 0; _listeners = [];
    try { wx.removeStorageSync(STORAGE_KEY); } catch (e) { /* 测试环境可能无 storage */ }
  },
  _setSnapshotForTest: function (snap, fetchedAt) {
    _loaded = true;
    if (snap) { _memory = snap; if (fetchedAt) _lastSuccessAt = fetchedAt; }
    else { _memory = packaged(); _lastSuccessAt = 0; }
  },
  _packaged: packaged,
  _validSnapshot: validSnapshot,
  _compareVersion: compareVersion
};
