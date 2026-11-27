/**
 * add-tip.js — 加桌引导频控（任务 A，纯前端：不写云端、不新增云函数、不改现有云函数）
 *
 * 频控口径（任务单 A2，硬性）：
 *   - 只在「当次真正完成一次练习/跟读并拿到结果」后由结果页调 shouldShow() 判定，不进页就弹
 *   - 打扰控制 = 全生命周期最多 2 次 + 拒绝后 7 天冷静期 + 点「知道了」永久关闭
 *     （2026-09-29 平野拍板 A 方案，不做老用户豁免）
 *
 * 本地键 psa:addTip：{ shownCount, lastAt, muted, acked, added, addedCheckedAt }
 *   added / addedCheckedAt 为二期新增（added:true = 官方确认已加桌，永久不再弹）；
 *   旧版本数据无这两个字段，读取时缺省合并，向后兼容。
 *
 * 二期新增已加桌识别（尽力而为）：
 *   wx.checkIsAddedToMyMiniProgram（基础库 2.29.1+，success 回调 res.added boolean）。
 *   API 不存在 / 调用失败 / 500ms 未回调 → 按「未知」处理，退回现有频控，绝不阻断流程。
 *   本会话内存缓存一次结果；added:true 落盘后永不再查。
 */

var STORAGE_KEY = 'psa:addTip';
var COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 天冷静期
var MAX_SHOWN = 2;                         // 全生命周期最多弹 2 次
var CHECK_TIMEOUT_MS = 1000;               // 已加桌识别超时：真机反馈 500ms 偏紧（已加桌仍被弹），放宽到 1s；超时按「未知」继续频控

// 本会话内存缓存：只查一次 API；added:true 后永不再查
var _session = { checked: false, known: false, added: false };

function read() {
  try {
    var raw = wx.getStorageSync(STORAGE_KEY);
    if (raw && typeof raw === 'object') {
      return {
        shownCount: raw.shownCount || 0,
        lastAt: raw.lastAt || 0,
        muted: !!raw.muted,
        acked: !!raw.acked,
        added: !!raw.added,                      // 二期新增：官方确认已加桌（缺省 false，兼容旧数据）
        addedCheckedAt: raw.addedCheckedAt || 0  // 二期新增：最近一次识别成功的时间戳
      };
    }
  } catch (e) {}
  return { shownCount: 0, lastAt: 0, muted: false, acked: false, added: false, addedCheckedAt: 0 };
}

function write(data) {
  try { wx.setStorageSync(STORAGE_KEY, data); } catch (e) {}
}

/** 是否允许弹（由结果页在真正完成一次练习后调用） */
function shouldShow() {
  var d = read();
  if (d.acked) return false;                                        // 点过「知道了」：永不再弹
  if (d.added) return false;                                        // 二期：官方确认已加桌：永不再弹
  if (d.shownCount >= MAX_SHOWN) return false;                      // 已弹满 2 次：永不再弹
  if (d.muted && Date.now() - d.lastAt < COOLDOWN_MS) return false; // 拒绝后 7 天冷静期
  return true;
}

/** 弹出即记一次（shownCount 1→2 封顶）；返回展示后的累计次数（供埋点 shown_count） */
function recordShown() {
  var d = read();
  d.shownCount += 1;
  d.lastAt = Date.now();
  write(d);
  return d.shownCount;
}

/**
 * 已加桌识别（二期，尽力而为）：callback(res) 一定会被回调且只回调一次。
 * res = { known, added }：
 *   known=true  → 官方返回了确定结果（added=true 已加桌 / added=false 未加桌）
 *   known=false → API 不存在 / 调用失败 / 500ms 未回调（按「未知」继续频控）
 */
function checkAdded(callback) {
  var done = false;
  function finish(known, added) {
    if (done) return;
    done = true;
    callback({ known: known, added: added });
  }
  // 已落盘确认加桌：永不再查
  if (read().added) { _session = { checked: true, known: true, added: true }; finish(true, true); return; }
  // 本会话已查过：直接用缓存
  if (_session.checked) { finish(_session.known, _session.added); return; }
  _session.checked = true; // 无论结果如何，本会话不再查（未知也缓存，避免每次触发都等超时）
  if (typeof wx === 'undefined' || typeof wx.checkIsAddedToMyMiniProgram !== 'function') {
    console.log('[add-tip] checkIsAddedToMyMiniProgram unavailable');
    finish(false, false); // API 不存在（低版本基础库）→ 未知
    return;
  }
  var timer = setTimeout(function () {
    console.log('[add-tip] checkAdded timeout');
    finish(false, false); // 超时 → 未知
  }, CHECK_TIMEOUT_MS);
  try {
    wx.checkIsAddedToMyMiniProgram({
      success: function (res) {
        clearTimeout(timer);
        console.log('[add-tip] checkAdded result: ' + JSON.stringify(res));
        var added = !!(res && res.added === true);
        if (added) {
          // 官方确认已加桌：落盘，永久不再弹
          var d = read();
          d.added = true;
          d.addedCheckedAt = Date.now();
          write(d);
        }
        _session = { checked: true, known: true, added: added };
        finish(true, added);
      },
      fail: function (err) {
        clearTimeout(timer);
        console.log('[add-tip] checkAdded fail: ' + ((err && err.errMsg) || 'unknown'));
        _session = { checked: true, known: false, added: false };
        finish(false, false);
      }
    });
  } catch (e) {
    clearTimeout(timer);
    _session = { checked: true, known: false, added: false };
    finish(false, false);
  }
}

/** 点「知道了」：永久关闭 */
function recordAck() {
  var d = read();
  d.acked = true;
  d.lastAt = Date.now();
  write(d);
}

/** 点「以后再说」/点遮罩关闭：7 天冷静期，7 天后最多再弹 1 次 */
function recordDismiss() {
  var d = read();
  d.muted = true;
  d.lastAt = Date.now();
  write(d);
}

module.exports = {
  shouldShow: shouldShow,
  checkAdded: checkAdded,
  recordShown: recordShown,
  recordAck: recordAck,
  recordDismiss: recordDismiss
};
