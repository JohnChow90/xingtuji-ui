/**
 * theme.js — 多主题系统（Stage 1）
 *
 * 四套主题共用同一 token 结构（app.wxss 的 .theme-* 类），本模块只管状态与持久化：
 * - warm 暖橙：默认主题，免费池，恒拥有（系统兜底）
 * - chahong 茶红·陈香：免费池第二套，建档时可免费挑选一套，终身拥有
 * - tianshui 天水碧 / qunqing 群青：付费主题（tier 'paid'）
 *
 * 免费池规则（适龄建档 P0-D）：免费挑选资格只有一次（freeThemePick），
 * 挑过 chahong 后，其余主题只能走付费或邀请；warm 始终拥有。
 *
 * 数据流：applyTheme → 写 psa:theme + getApp().globalData.theme → 各页 onShow 读 globalData
 *         setData({ themeId }) → 根节点 theme-{{themeId}} 类刷新，颜色即时切换
 */

var THEME_KEY = 'psa:theme';
var OWNED_KEY = 'psa:ownedThemes';
var FREE_PICK_KEY = 'psa:freeThemePick';

// ⚠️ 主题价格展示（priceBeans 为豆，1元=10豆；页面统一按 ¥ 展示）
// 价格唯一真源在云端：cloudfunctions/theme/index.js 的 THEME_PRICES，改动必须两处同步
var THEMES = {
  warm: {
    id: 'warm',
    name: '暖橙',
    desc: '默认主题',
    priceBeans: 0,
    free: true,
    tier: 'free',
    swatch: ['#FF6B35', '#FFF1E9', '#F3F1ED']
  },
  chahong: {
    id: 'chahong',
    name: '茶红·陈香',
    desc: '书卷 · 沉稳',
    priceBeans: 0,
    free: true,
    tier: 'free',
    swatch: ['#B54A45', '#F6E4E1', '#F7F1EC']
  },
  tianshui: {
    id: 'tianshui',
    name: '天水碧',
    desc: '清溪 · 国风',
    priceBeans: 10,
    free: false,
    tier: 'paid',
    swatch: ['#2E9E8F', '#E0F2EF', '#F3F7F4']
  },
  qunqing: {
    id: 'qunqing',
    name: '群青',
    desc: '夜海 · 知识感',
    priceBeans: 10,
    free: false,
    tier: 'paid',
    swatch: ['#1772B4', '#E2F0FA', '#F1F5F8']
  }
};

/** 免费池主题 id 列表（warm + chahong） */
function freeThemeIds() {
  var list = [];
  for (var key in THEMES) {
    if (Object.prototype.hasOwnProperty.call(THEMES, key) && THEMES[key].tier === 'free') list.push(key);
  }
  return list;
}

/** 当前主题 id（读 psa:theme，无效值回退 warm；R4 五轮：按学生分档） */
function getTheme() {
  try {
    var t = require('./student-store.js').get(THEME_KEY);
    if (t && THEMES[t]) return t;
  } catch (e) {}
  return 'warm';
}

/** 应用主题：写持久化 + 同步 globalData，返回主题 id（设置页再 setData 刷新根类） */
function applyTheme(themeId) {
  if (!THEMES[themeId]) themeId = 'warm';
  try { require('./student-store.js').set(THEME_KEY, themeId); } catch (e) {}
  reflectThemeId(themeId);
  return themeId;
}

/**
 * 把已存主题反映到内存（globalData + tabBar），不写存储。
 * 学生切换时调用：空槽回落 warm 的显示默认，不把默认值落进新学生的键。
 */
function reflectActiveTheme() {
  return reflectThemeId(getTheme());
}

function reflectThemeId(themeId) {
  if (!THEMES[themeId]) themeId = 'warm';
  try {
    var app = getApp();
    if (app && app.globalData) app.globalData.theme = themeId;
  } catch (e) {}
  // tabBar 选中色跟随主题（swatch[0] 即各主题主色），避免底部掉回默认橙
  try { wx.setTabBarStyle({ selectedColor: THEMES[themeId].swatch[0] }); } catch (e2) {}
  return themeId;
}

/** 已拥有主题列表（恒含 warm；R4 二轮 U3：购买资产按学生分档，走 student-store） */
function getOwnedThemes() {
  var owned = ['warm'];
  try {
    var saved = require('./student-store.js').get(OWNED_KEY);
    if (saved && saved.length) {
      for (var i = 0; i < saved.length; i++) {
        var id = saved[i];
        if (THEMES[id] && owned.indexOf(id) < 0) owned.push(id);
      }
    }
  } catch (e) {}
  return owned;
}

/** 买断判定：warm 恒解锁，其余看 ownedThemes */
function isUnlocked(themeId) {
  if (!THEMES[themeId]) return false;
  return getOwnedThemes().indexOf(themeId) >= 0;
}

/** 解锁主题：追加进 owned 并写 storage（幂等），返回最新列表 */
function unlockTheme(themeId) {
  if (!THEMES[themeId] || THEMES[themeId].free) return getOwnedThemes();
  var owned = getOwnedThemes();
  if (owned.indexOf(themeId) < 0) {
    owned.push(themeId);
    try { require('./student-store.js').set(OWNED_KEY, owned); } catch (e) {}
  }
  return owned;
}

/** 免费挑选资格是否已用掉 */
function isFreePickUsed() {
  try { return !!wx.getStorageSync(FREE_PICK_KEY); } catch (e) { return false; }
}

/** 是否还能免费挑一套（资格未用 && 免费池中除 warm 外尚未拥有） */
function canPickFree() {
  if (isFreePickUsed()) return false;
  var owned = getOwnedThemes();
  for (var i = 0; i < freeThemeIds().length; i++) {
    var id = freeThemeIds()[i];
    if (id !== 'warm' && owned.indexOf(id) >= 0) return false;
  }
  return true;
}

/**
 * 建档/设置页免费挑选：从免费池挑一套（终身拥有）。
 * warm 是系统默认（恒拥有），不占挑选资格、不可被"挑选"（T1 收敛）。
 * @returns {{ ok: boolean, reason: 'default'|'used'|'notFree'|'invalid' }}
 */
function pickFreeTheme(themeId) {
  if (!THEMES[themeId]) return { ok: false, reason: 'invalid' };
  if (themeId === 'warm') return { ok: false, reason: 'default' };
  if (THEMES[themeId].tier !== 'free') return { ok: false, reason: 'notFree' };
  if (isFreePickUsed()) return { ok: false, reason: 'used' };
  try { wx.setStorageSync(FREE_PICK_KEY, themeId); } catch (e) {}
  var owned = getOwnedThemes();
  if (owned.indexOf(themeId) < 0) {
    owned.push(themeId);
    try { require('./student-store.js').set(OWNED_KEY, owned); } catch (e) {}
  }
  applyTheme(themeId);
  return { ok: true };
}

/** 供设置页渲染：附 unlocked / tier / canPickFree 字段 */
function listThemes() {
  var owned = getOwnedThemes();
  var canPick = canPickFree();
  var list = [];
  for (var key in THEMES) {
    if (!Object.prototype.hasOwnProperty.call(THEMES, key)) continue;
    var t = THEMES[key];
    list.push({
      id: t.id,
      name: t.name,
      desc: t.desc,
      priceBeans: t.priceBeans,
      free: t.free,
      tier: t.tier,
      swatch: t.swatch,
      unlocked: owned.indexOf(t.id) >= 0,
      canPickFree: t.tier === 'free' && t.id !== 'warm' && canPick
    });
  }
  return list;
}

/**
 * 云端拥有状态拉取 + 合并（P0-3 重构：合并逻辑抽出，错误可感知）
 * @param {Function} callback callback(err, ownedList)
 *   err: null=成功；'no_cloud'=云 SDK 不可用；'server'=云函数返回失败；'network'=网络不可达
 * P0-3 红线：err 非空时调用方不得把"查询失败"当"未拥有"放行任何扣费入口。
 */
function fetchOwnedFromCloud(callback) {
  if (!wx.cloud || !wx.cloud.callFunction) {
    if (callback) callback('no_cloud');
    return;
  }
  wx.cloud.callFunction({
    name: 'theme',
    data: { action: 'getMyThemes' },
    success: function (res) {
      var r = res.result;
      if (!r || !r.success || !r.ownedThemes) {
        if (callback) callback('server');
        return;
      }
      mergeOwnedFromCloud(r.ownedThemes);
      if (callback) callback(null, getOwnedThemes());
    },
    fail: function () {
      if (callback) callback('network');
    }
  });
}

/** 把云端拥有列表合并进本地存储（fetchOwnedFromCloud 专用） */
function mergeOwnedFromCloud(ownedList) {
  if (!ownedList || !ownedList.length) return;
  var local = getOwnedThemes();
  var changed = false;
  for (var i = 0; i < ownedList.length; i++) {
    var id = ownedList[i];
    if (THEMES[id] && local.indexOf(id) < 0) {
      local.push(id);
      changed = true;
    }
  }
  if (changed) {
    try { require('./student-store.js').set(OWNED_KEY, local); } catch (e) {}
  }
}

/**
 * 云端拥有状态同步（换设备不丢）：登录后调一次，把云端 ownedThemes 合并进本地。
 * 静默失败（网络异常不影响本地体验）；解锁前确认闸门用 fetchOwnedFromCloud（P0-3）。
 */
function syncFromCloud() {
  fetchOwnedFromCloud(function () {
    // 静默：云端不可达不影响本地主题
  });
}

module.exports = {
  THEMES: THEMES,
  freeThemeIds: freeThemeIds,
  getTheme: getTheme,
  applyTheme: applyTheme,
  reflectActiveTheme: reflectActiveTheme,
  getOwnedThemes: getOwnedThemes,
  isUnlocked: isUnlocked,
  unlockTheme: unlockTheme,
  isFreePickUsed: isFreePickUsed,
  canPickFree: canPickFree,
  pickFreeTheme: pickFreeTheme,
  listThemes: listThemes,
  syncFromCloud: syncFromCloud,
  fetchOwnedFromCloud: fetchOwnedFromCloud
};
