/**
 * unlock.js — 解锁状态管理模块（裂变混合模式）
 *
 * 负责：
 * 1. 计算指定路径下的免费/已解锁单元
 * 2. 判断单元是否锁定、是否为试学单元
 * 3. 管理分享试学 + 好友回访验证流程
 * 4. 与云函数 invite 交互获取/更新解锁状态
 *
 * 解锁规则（混合模式）：
 * - 前3单元(1-3)永远免费
 * - 分享 → 解锁当前阶梯第1单元（试学），每阶梯幂等
 * - 好友首次回访 → 解锁当前阶梯完整内容（3个单元），进入下一阶梯
 * - 最多3个阶梯，单元数不足时自动封顶
 */

var FREE_UNITS = 3;
var UNITS_PER_TIER = 3;
var MAX_TIERS = 3;

var localCache = {};
var openIdCache = null;
var legacyCache = null;

/**
 * 生成路径key
 */
function makePathKey(grade, term, subject) {
  return [grade, term, subject].join('_');
}

/**
 * 获取 openId（本地缓存，登录成功后设置）
 */
function getOpenId() {
  if (openIdCache) return openIdCache;
  try {
    openIdCache = wx.getStorageSync('psa:openId') || null;
  } catch (e) {}
  return openIdCache;
}

function setOpenId(openId) {
  openIdCache = openId;
  try {
    wx.setStorageSync('psa:openId', openId);
  } catch (e) {}
}

/**
 * 计算阶梯范围
 */
function tierRange(tier, totalUnits) {
  var start = FREE_UNITS + (tier - 1) * UNITS_PER_TIER + 1;
  var end = Math.min(FREE_UNITS + tier * UNITS_PER_TIER, totalUnits);
  return { start: start, end: end };
}

/**
 * 计算已解锁单元（本地计算，与服务端 computeUnlockedUnits 一致）
 */
function computeUnlocked(verifiedInvites, trialTiers, totalUnits) {
  var unlocked = [];
  for (var i = 1; i <= FREE_UNITS; i++) unlocked.push(i);

  for (var t = 1; t <= (verifiedInvites || 0); t++) {
    var range = tierRange(t, totalUnits);
    for (var u = range.start; u <= range.end; u++) {
      if (unlocked.indexOf(u) < 0) unlocked.push(u);
    }
  }

  var currentTier = Math.min((verifiedInvites || 0) + 1, MAX_TIERS);
  if (trialTiers && trialTiers.indexOf(currentTier) >= 0) {
    var trialRange = tierRange(currentTier, totalUnits);
    if (trialRange.start <= totalUnits && unlocked.indexOf(trialRange.start) < 0) {
      unlocked.push(trialRange.start);
    }
  }

  return unlocked.sort(function (a, b) { return a - b; });
}

/**
 * 判断某单元是否已解锁
 */
function isUnitUnlocked(grade, term, subject, unitIndex, totalUnits) {
  var pathKey = makePathKey(grade, term, subject);
  var info = localCache[pathKey];
  if (!info) {
    info = { verifiedInvites: 0, trialTiers: [] };
  }
  var unlocked = computeUnlocked(info.verifiedInvites || 0, info.trialTiers || [], totalUnits);
  return unlocked.indexOf(unitIndex) >= 0;
}

/**
 * 获取路径下的解锁信息（同步，基于本地缓存）
 */
function getLocalUnlockInfo(grade, term, subject, totalUnits) {
  var pathKey = makePathKey(grade, term, subject);
  var info = localCache[pathKey] || { verifiedInvites: 0, trialTiers: [] };
  var verifiedInvites = info.verifiedInvites || 0;
  var trialTiers = info.trialTiers || [];
  var unlocked = computeUnlocked(verifiedInvites, trialTiers, totalUnits);
  var currentTier = Math.min(verifiedInvites + 1, MAX_TIERS);
  var range = tierRange(currentTier, totalUnits);
  var isMaxed = verifiedInvites >= MAX_TIERS || (FREE_UNITS + verifiedInvites * UNITS_PER_TIER >= totalUnits);

  return {
    shareCount: info.shareCount || 0,
    verifiedInvites: verifiedInvites,
    trialTiers: trialTiers,
    unlockedUnits: unlocked,
    currentTier: currentTier,
    trialUnit: trialTiers.indexOf(currentTier) >= 0 ? range.start : null,
    tierStart: range.start,
    tierEnd: range.end,
    isMaxed: isMaxed
  };
}

/**
 * 标记老用户（调用云函数 markLegacy，幂等）
 * 失败静默，不影响使用
 */
function markLegacy() {
  return new Promise(function (resolve) {
    var openId = getOpenId();
    if (!openId) { resolve(false); return; }

    wx.cloud.callFunction({
      name: 'invite',
      data: { action: 'markLegacy' },
      success: function (res) {
        if (res.result && res.result.legacy) {
          legacyCache = true;
          try {
            wx.setStorageSync('psa:legacy', true);
          } catch (e) {}
          resolve(true);
        } else {
          resolve(false);
        }
      },
      fail: function () {
        resolve(false);
      }
    });
  });
}

/**
 * 检查是否为老用户
 * 优先从本地缓存读取，避免重复请求
 */
function isLegacy() {
  if (legacyCache !== null) return legacyCache;
  try {
    var cached = wx.getStorageSync('psa:legacy');
    if (cached) {
      legacyCache = true;
      return true;
    }
  } catch (e) {}
  return false;
}

/**
 * 从云端获取解锁信息
 */
function fetchUnlockInfo(grade, term, subject, totalUnits) {
  return new Promise(function (resolve) {
    var openId = getOpenId();
    var isLegacyUser = isLegacy();

    // 老用户：返回全部解锁
    if (isLegacyUser) {
      var allUnits = [];
      for (var i = 1; i <= totalUnits; i++) allUnits.push(i);
      resolve({
        legacy: true,
        shareCount: 0,
        verifiedInvites: 0,
        trialTiers: [],
        unlockedUnits: allUnits,
        currentTier: MAX_TIERS,
        trialUnit: null,
        tierStart: 1,
        tierEnd: totalUnits,
        isMaxed: true,
        fromCloud: false
      });
      return;
    }

    if (!openId) {
      resolve({
        legacy: false,
        shareCount: 0,
        verifiedInvites: 0,
        trialTiers: [],
        unlockedUnits: computeUnlocked(0, [], totalUnits),
        currentTier: 1,
        trialUnit: null,
        tierStart: 4,
        tierEnd: Math.min(6, totalUnits),
        isMaxed: false,
        fromCloud: false
      });
      return;
    }

    wx.cloud.callFunction({
      name: 'invite',
      data: {
        action: 'getUnlockInfo',
        grade: grade,
        term: term,
        subject: subject,
        totalUnits: totalUnits
      },
      success: function (res) {
        if (res.result && !res.result.error) {
          var pathKey = makePathKey(grade, term, subject);
          var r = res.result;
          // 如果服务端返回 legacy=true，更新本地缓存
          if (r.legacy) {
            legacyCache = true;
            try { wx.setStorageSync('psa:legacy', true); } catch (e) {}
            var all = [];
            for (var i = 1; i <= totalUnits; i++) all.push(i);
            resolve({
              legacy: true,
              shareCount: 0,
              verifiedInvites: 0,
              trialTiers: [],
              unlockedUnits: all,
              currentTier: MAX_TIERS,
              trialUnit: null,
              tierStart: 1,
              tierEnd: totalUnits,
              isMaxed: true,
              fromCloud: true
            });
            return;
          }
          localCache[pathKey] = {
            shareCount: r.shareCount || 0,
            verifiedInvites: r.verifiedInvites || 0,
            trialTiers: r.trialTiers || []
          };
          resolve({
            legacy: false,
            shareCount: r.shareCount || 0,
            verifiedInvites: r.verifiedInvites || 0,
            trialTiers: r.trialTiers || [],
            unlockedUnits: r.unlockedUnits || computeUnlocked(0, [], totalUnits),
            currentTier: r.currentTier || 1,
            trialUnit: r.trialUnit || null,
            tierStart: r.tierStart,
            tierEnd: r.tierEnd,
            isMaxed: r.isMaxed || false,
            fromCloud: true
          });
        } else {
          resolve({
            legacy: false,
            shareCount: 0, verifiedInvites: 0, trialTiers: [],
            unlockedUnits: computeUnlocked(0, [], totalUnits),
            currentTier: 1, trialUnit: null,
            tierStart: 4, tierEnd: Math.min(6, totalUnits),
            isMaxed: false, fromCloud: false
          });
        }
      },
      fail: function () {
        resolve({
          legacy: false,
          shareCount: 0, verifiedInvites: 0, trialTiers: [],
          unlockedUnits: computeUnlocked(0, [], totalUnits),
          currentTier: 1, trialUnit: null,
          tierStart: 4, tierEnd: Math.min(6, totalUnits),
          isMaxed: false, fromCloud: false
        });
      }
    });
  });
}

/**
 * 记录分享并试学解锁
 * 返回 trialGranted（新发放）/ trialAlreadyClaimed（已领过）/ error
 */
function recordShareAndUnlock(grade, term, subject) {
  return new Promise(function (resolve) {
    var openId = getOpenId();
    if (!openId) {
      resolve({ success: false, error: 'not logged in' });
      return;
    }

    wx.cloud.callFunction({
      name: 'invite',
      data: {
        action: 'recordShare',
        grade: grade,
        term: term,
        subject: subject
      },
      success: function (res) {
        if (res.result && !res.result.error) {
          var pathKey = makePathKey(grade, term, subject);
          var r = res.result;
          // 更新本地缓存
          var existing = localCache[pathKey] || { verifiedInvites: 0, trialTiers: [] };
          var trialTiers = existing.trialTiers || [];
          if (r.trialAlreadyClaimed !== true && r.trialTier && trialTiers.indexOf(r.trialTier) < 0) {
            trialTiers.push(r.trialTier);
          }
          localCache[pathKey] = {
            shareCount: (existing.shareCount || 0) + (r.trialAlreadyClaimed ? 0 : 1),
            verifiedInvites: existing.verifiedInvites || 0,
            trialTiers: trialTiers
          };
          resolve({
            success: true,
            trialTier: r.trialTier,
            trialUnit: r.trialUnit,
            trialGranted: !r.trialAlreadyClaimed,
            trialAlreadyClaimed: r.trialAlreadyClaimed || false,
            message: r.message || '',
            unlockedUnits: r.unlockedUnits || []
          });
        } else {
          resolve({ success: false, error: (res.result && res.result.error) || 'unknown' });
        }
      },
      fail: function () {
        resolve({ success: false, error: 'network error' });
      }
    });
  });
}

/**
 * 处理邀请链接（好友进入，回访验证）
 * 需要透传 grade/term/subject 给云函数
 */
function handleInvite(inviterOpenId, grade, term, subject) {
  return new Promise(function (resolve) {
    if (!inviterOpenId) { resolve({}); return; }
    var openId = getOpenId();
    if (!openId) { resolve({}); return; }

    wx.cloud.callFunction({
      name: 'invite',
      data: {
        action: 'handleInvite',
        inviterOpenId: inviterOpenId,
        grade: grade || '',
        term: term || '',
        subject: subject || ''
      },
      success: function (res) {
        if (res.result && res.result.verified) {
          resolve({ handled: true, verified: true, tier: res.result.tier });
        } else {
          resolve({ handled: true, verified: false });
        }
      },
      fail: function () { resolve({}); }
    });
  });
}

/**
 * 标记已看过里程碑过渡页
 */
function markMilestoneSeen() {
  try {
    require('./student-store.js').set('psa:milestoneSeen', '1');
  } catch (e) {}
  wx.cloud.callFunction({
    name: 'invite',
    data: { action: 'markMilestoneSeen' }
  });
}

/**
 * 检查是否已看过里程碑
 */
function hasSeenMilestone() {
  try {
    return require('./student-store.js').get('psa:milestoneSeen') === '1';
  } catch (e) {
    return false;
  }
}

/**
 * 登录并初始化用户
 */
function login() {
  return new Promise(function (resolve) {
    if (!wx.cloud) { resolve(null); return; }
    wx.cloud.callFunction({
      name: 'login',
      success: function (res) {
        if (res.result && res.result.openId) {
          setOpenId(res.result.openId);
          resolve(res.result);
        } else {
          resolve(null);
        }
      },
      fail: function () {
        resolve(null);
      }
    });
  });
}

/**
 * 清除本地缓存（切换路径时调用）
 */
function clearCache() {
  localCache = {};
}

module.exports = {
  FREE_UNITS: FREE_UNITS,
  MAX_TIERS: MAX_TIERS,
  computeUnlocked: computeUnlocked,
  isUnitUnlocked: isUnitUnlocked,
  getLocalUnlockInfo: getLocalUnlockInfo,
  tierRange: tierRange,
  fetchUnlockInfo: fetchUnlockInfo,
  recordShareAndUnlock: recordShareAndUnlock,
  handleInvite: handleInvite,
  markMilestoneSeen: markMilestoneSeen,
  hasSeenMilestone: hasSeenMilestone,
  login: login,
  getOpenId: getOpenId,
  setOpenId: setOpenId,
  clearCache: clearCache,
  markLegacy: markLegacy,
  isLegacy: isLegacy
};