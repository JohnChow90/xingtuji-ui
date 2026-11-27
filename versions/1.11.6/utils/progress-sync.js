/**
 * progress-sync.js — 学习进度云同步客户端（渐进解锁 S7）
 *
 * 目标：换设备/删小程序重开不丢学习进度。范围=学习数据（白名单 11 键），偏好不同步。
 *
 * 策略（V1，平野拍板「学习数据全量」）：
 *   - 身份：静默 openid（psa:openId 缓存 → login 云函数），无感知、无授权弹窗
 *   - pull（启动/前台限频 60s）：云端键数据回填本地
 *       · psa:progress / psa:poetstarProgress：逐条目 updatedAt 新者胜合并（map 型，条目自带 updatedAt）
 *       · 其余键：本地为空 → 云端回填；本地非空 → 跳过（本地为准）
 *   - push（写后防抖 5s）：markDirty 的键整键推送（updatedAt=now，云端新者胜跳过旧推）
 *   - 失败静默：全程 try/catch，失败保持本地不动，绝不阻塞学习；本地永远为准
 *   - 已知取舍（V1）：非 map 型键双设备并发写为「后同步者胜」，逐条合并待连续学习内核统一
 */

var SYNC_KEYS = [
  'psa:progress',
  'psa:checkin',
  'psa:studyDaily',
  'psa:studyDailyHistory',
  'psa:wrongBook',
  'psa:dictation',
  'psa:poetstarProgress',
  'psa:poetstarCards',
  'psa:poetstarRouteProgress',
  'psa:achievements',
  'psa:profile'
];
var WL = {};
SYNC_KEYS.forEach(function (k) { WL[k] = 1; });

// 逐条目合并键（条目含 updatedAt 的 map 型）
var MERGE_BY_ITEM = { 'psa:progress': 1, 'psa:poetstarProgress': 1 };

// 诗星海进度键（A2：pull 合并写盘后需失效 poetstar-core 内存缓存 _memMap/_routeMap/_cardMap）
var POETSTAR_CACHE_KEYS = { 'psa:poetstarProgress': 1, 'psa:poetstarCards': 1, 'psa:poetstarRouteProgress': 1 };

// 拉取合并完成监听（A2：星空页订阅后立即刷新点亮态，不需重启）
var _pullListeners = [];

var PULL_MIN_INTERVAL = 60 * 1000;
var PUSH_DEBOUNCE_MS = 5000;

// R4 二轮 U3：分档存储薄封装（学习键按学生命名空间落盘；云端键名保持裸键——云镜像=最近活跃学生）
var StudentStore = require('./student-store.js');

var DIRTY = {};
var _pushTimer = null;
var _lastPullAt = 0;
var _openid = '';
var _syncing = false;

// ---------- 基础 ----------

function readKey(key) {
  try {
    var v = StudentStore.get(key);
    return (v && typeof v === 'object') ? v : null;
  } catch (e) { return null; }
}

function writeKey(key, data) {
  try { StudentStore.set(key, data); } catch (e) {}
}

function callSync(action, payload) {
  return new Promise(function (resolve) {
    if (typeof wx === 'undefined' || !wx.cloud || !wx.cloud.callFunction) {
      resolve({ code: 5000, msg: '云能力不可用' });
      return;
    }
    var timer = setTimeout(function () { resolve({ code: 5000, msg: 'timeout' }); }, 8000);
    try {
      wx.cloud.callFunction({
        name: 'progresssync',
        data: Object.assign({ action: action }, payload || {}),
        success: function (res) {
          clearTimeout(timer);
          resolve((res && res.result) || { code: 5000, msg: '云端返回为空' });
        },
        fail: function (err) {
          clearTimeout(timer);
          resolve({ code: 5000, msg: (err && err.errMsg) || 'cloud fail' });
        }
      });
    } catch (e) {
      clearTimeout(timer);
      resolve({ code: 5000, msg: 'cloud exception' });
    }
  });
}

/** 静默 openid：psa:openId 缓存 → login 云函数（复用 unlock 链路口径，无授权弹窗） */
function ensureOpenId() {
  if (_openid) return Promise.resolve(_openid);
  try { _openid = wx.getStorageSync('psa:openId') || ''; } catch (e) {}
  if (_openid) return Promise.resolve(_openid);
  return new Promise(function (resolve) {
    if (typeof wx === 'undefined' || !wx.cloud || !wx.cloud.callFunction) { resolve(''); return; }
    wx.login({
      success: function (r) {
        if (!r || !r.code) { resolve(''); return; }
        wx.cloud.callFunction({
          name: 'login',
          data: { code: r.code },
          success: function (res) {
            var result = res && res.result;
            var openid = result && (result.openid || (result.data && result.data.openid)) || '';
            if (openid) {
              _openid = openid;
              try { wx.setStorageSync('psa:openId', openid); } catch (e) {}
            }
            resolve(openid);
          },
          fail: function () { resolve(''); }
        });
      },
      fail: function () { resolve(''); }
    });
  });
}

// ---------- 合并 ----------

/** map 型逐条合并：条目 updatedAt 新者胜；云端独有条目回填 */
function mergeMapKey(key, cloudData) {
  var local = readKey(key) || {};
  var changed = false;
  Object.keys(cloudData).forEach(function (ck) {
    var c = cloudData[ck];
    var l = local[ck];
    if (!l) { local[ck] = c; changed = true; return; }
    var cts = (c && c.updatedAt) || 0;
    var lts = (l && l.updatedAt) || 0;
    if (cts > lts) { local[ck] = c; changed = true; }
  });
  if (changed) writeKey(key, local);
  return changed;
}

/** 整键回填：本地为空/非对象 → 云端数据写入 */
function backfillKey(key, cloudData) {
  var local = readKey(key);
  if (!local || !Object.keys(local).length) {
    writeKey(key, cloudData);
    return true;
  }
  return false;
}

// ---------- 对外 ----------

/** 学习写入点标记（防抖批量推送） */
function markDirty(key) {
  if (!WL[key]) return;
  DIRTY[key] = 1;
  if (_pushTimer) return;
  _pushTimer = setTimeout(function () {
    _pushTimer = null;
    pushDirty();
  }, PUSH_DEBOUNCE_MS);
}

/** 推送脏键（整键覆盖推送；云端新者胜会跳过旧推；成功后云镜像=当前学生） */
function pushDirty() {
  var keys = Object.keys(DIRTY);
  if (!keys.length) return Promise.resolve();
  DIRTY = {};
  if (!_openid) return Promise.resolve();
  var now = Date.now();
  var entries = [];
  keys.forEach(function (k) {
    var data = readKey(k);
    entries.push({ key: k, data: data || {}, updatedAt: now });
  });
  return callSync('push', { entries: entries }).then(function (res) {
    if (!res || res.code !== 0) {
      // 失败：键放回 dirty 下次补推
      keys.forEach(function (k) { DIRTY[k] = 1; });
      if (!_pushTimer) {
        _pushTimer = setTimeout(function () { _pushTimer = null; pushDirty(); }, PUSH_DEBOUNCE_MS);
      }
    } else {
      // R4 二轮 U3：推送成功 → 云镜像已是当前学生，更新守卫
      try { StudentStore.setSyncSid(StudentStore.getActiveSid()); } catch (e) {}
    }
    return res;
  });
}

/** 合并完成通知（A2）：
 *  1) 诗星海键有变更 → 失效 poetstar-core 内存缓存（写盘后 _memMap 仍旧值会让星图读到旧进度）；
 *  2) 通知订阅者（星空页据此重读本地进度并刷新点亮态）。
 *  延迟 require 避免与 poetstar-core 形成加载期循环依赖（core 写盘时也延迟 require 本模块）。 */
function notifyPullMerged(changedKeys) {
  if (!changedKeys.length) return;
  var poetstarChanged = false;
  changedKeys.forEach(function (k) { if (POETSTAR_CACHE_KEYS[k]) poetstarChanged = true; });
  if (poetstarChanged) {
    try { require('./poetstar-core.js').invalidateProgressCache(); } catch (e) { /* 失效失败不阻塞同步 */ }
  }
  _pullListeners.slice().forEach(function (fn) {
    try { fn(changedKeys); } catch (e) { /* 监听器异常不影响同步链路 */ }
  });
}

/** 订阅云同步拉取合并完成（返回退订函数）。changedKeys = 实际写入本地的键 */
function onPullMerged(fn) {
  if (typeof fn !== 'function') return function () {};
  _pullListeners.push(fn);
  return function () {
    var i = _pullListeners.indexOf(fn);
    if (i >= 0) _pullListeners.splice(i, 1);
  };
}

/** 拉取合并（启动/前台调用；60s 限频） */
function pullAndMerge(now) {
  var ts = (now || Date.now());
  if (_syncing || ts - _lastPullAt < PULL_MIN_INTERVAL) return Promise.resolve();
  _lastPullAt = ts;
  _syncing = true;
  // R4 二轮 U3：云镜像守卫——psa:syncSid 记录云端当前镜像对应的学生；
  // 不一致（切换过学生）时跳过 pull，防把上一学生的云镜像灌进当前学生本地分档。
  // syncSid 为空（从未同步过/老用户首次）不拦截，保持原语义。
  try {
    var syncSid = StudentStore.getSyncSid();
    if (syncSid && syncSid !== StudentStore.getActiveSid()) { _syncing = false; return Promise.resolve(); }
  } catch (eGuard) { /* 守卫异常不拦截 */ }
  return ensureOpenId().then(function (openid) {
    if (!openid) { _syncing = false; return; }
    return callSync('pull', { keys: SYNC_KEYS }).then(function (res) {
      _syncing = false;
      if (!res || res.code !== 0 || !res.data || !Array.isArray(res.data.items)) return;
      var changedKeys = [];
      res.data.items.forEach(function (item) {
        if (!item || !item.key || !WL[item.key] || !item.data) return;
        var changed = false;
        if (MERGE_BY_ITEM[item.key]) {
          changed = mergeMapKey(item.key, item.data);
        } else {
          changed = backfillKey(item.key, item.data);
        }
        if (changed) changedKeys.push(item.key);
      });
      // 本次 pull 完成后本地与云镜像同源（当前学生）
      try { StudentStore.setSyncSid(StudentStore.getActiveSid()); } catch (e) {}
      notifyPullMerged(changedKeys);
    });
  }).catch(function () { _syncing = false; });
}

/** 测试注入口 */
function _setOpenId(id) { _openid = id; }
function _resetForTest() {
  DIRTY = {}; _pushTimer = null; _lastPullAt = 0; _openid = ''; _syncing = false;
  _pullListeners = [];
}

module.exports = {
  SYNC_KEYS: SYNC_KEYS,
  markDirty: markDirty,
  pushDirty: pushDirty,
  pullAndMerge: pullAndMerge,
  onPullMerged: onPullMerged,
  _setOpenId: _setOpenId,
  _resetForTest: _resetForTest
};
