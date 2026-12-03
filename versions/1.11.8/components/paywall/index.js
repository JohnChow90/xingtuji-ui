/**
 * paywall — 星图记付费墙（D3 2026-11-20）
 *
 * 定位：29 元/学期全解锁（内容对齐非时间制）；墙在「点超出免费额度的诗」出现，
 * 不在完成页出现（保护庆祝情绪）。容器复用 bottom-sheet（遮罩 + 底部面板）。
 * 文案口径：[[星图记_聚焦验证_D3_付费墙_任务清单_20261120]] §四 定稿；讲结果不讲功能，
 * 不写「课程/上课/辅导/提分」「永久免费」。
 * 事件：bindclose / bind:purchased（{ termKey }，页面据此刷新门禁渲染）
 * 自愈：展示后后台 refresh 权益，若发现该学期实际已解锁（缓存缺失误弹）→ toast + 关墙，防重复购买。
 */
var PoemAccess = require('../../utils/poem-access.js');
var Pay = require('../../utils/pay.js');
var Track = require('../../utils/track.js');

/** 支付失败 reason → 用户文案（与 packages/games/pages/idiom/idiom.js purchaseFailMsg 同口径） */
function purchaseFailMsg(ret) {
  var reason = (ret && ret.reason) || '';
  if (ret && ret.reasonText) return ret.reasonText;
  if (reason === 'not_enabled') return '支付功能在本端未开启，请更新小程序后重试';
  if (reason === 'xpay_not_configured') return '支付服务正在配置中，稍后再试试';
  if (reason === 'verify_failed' || reason === 'cloud_error_paid' || reason === 'pending_sync') return '支付结果确认中，稍后回来会自动解锁';
  if (reason === 'login_failed') return '登录状态失效，请重新进入小程序再试';
  return '支付没有完成，可以稍后再试';
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    show: { type: Boolean, value: false },
    termKey: { type: String, value: '' },   // 学期键 gX/tY（墙对应的学期）
    termLabel: { type: String, value: '' }, // 中文短名（三年级上）
    entry: { type: String, value: '' }      // 埋点入口：home_focus / poem_intro / recite / checklist
  },
  data: {
    bs: { show: false, title: '' },
    supporter: false, // 老用户早期支持者态（防御展示，正常不该弹墙）
    paying: false
  },
  observers: {
    'show, termKey': function (show, termKey) {
      if (!show || !termKey) {
        this.setData({ bs: { show: false, title: '' }, paying: false });
        return;
      }
      var s = PoemAccess.state();
      this.setData({
        bs: { show: true, title: '帮孩子把「本学期古诗」全解锁' },
        supporter: s.earlySupporter || s.poemAllTerms,
        paying: false
      });
      Track.paywallView(this.data.entry, termKey);
      // 后台自愈：缓存缺失误弹时刷新权益即关墙（不给已购用户二次扣费机会）
      var self = this;
      PoemAccess.refresh(function () {
        if (!self.data.bs.show) return; // 已被关闭（页面卸载/手动）
        if (self.data.termKey && (PoemAccess.hasTerm(self.data.termKey) || PoemAccess.isPoemAllUnlocked())) {
          wx.showToast({ title: '已解锁', icon: 'success' });
          self.setData({ bs: { show: false, title: '' } });
          self.triggerEvent('purchased', { termKey: self.data.termKey, autoHeal: true });
          self.triggerEvent('close');
        }
      });
    }
  },
  methods: {
    onClose: function () {
      this.setData({ bs: { show: false, title: '' } });
      this.triggerEvent('close', {});
    },
    /** 购买：29 元解锁当前学期（termKey 由页面按锁定诗的册传入） */
    onBuy: function () {
      if (this.data.paying) return;
      var termKey = this.data.termKey;
      if (!termKey) return;
      this.setData({ paying: true });
      Track.paywallBuyTap(this.data.entry, termKey);
      var self = this;
      Pay.requestPoemAllPurchase(termKey).then(function (ret) {
        self.setData({ paying: false });
        if (ret.ok) {
          // 本地先合并（立即解除门禁），云端全量权益静默刷新
          PoemAccess.markTermOwned(termKey);
          PoemAccess.refresh(function () {});
          wx.showToast({ title: '已解锁', icon: 'success' });
          self.setData({ bs: { show: false, title: '' } });
          self.triggerEvent('purchased', { termKey: termKey });
          self.triggerEvent('close');
          return;
        }
        if (ret.reason === 'cancelled') return;
        wx.showModal({
          title: '暂时没有解锁成功',
          content: purchaseFailMsg(ret),
          showCancel: false,
          confirmText: '知道了'
        });
      });
    },
    /** 权益中心入口 */
    onBenefits: function () {
      this.setData({ bs: { show: false, title: '' } });
      this.triggerEvent('close', {});
      wx.navigateTo({ url: '/pages/benefits/benefits' });
    },
    noop: function () {}
  }
});
