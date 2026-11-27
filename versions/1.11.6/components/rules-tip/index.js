/**
 * rules-tip — 玩法规则说明卡（飞花令 / 成语接龙列表页共用）
 *
 * 弹出时机（平野 2026-09-30 拍板）：每个用户【当天第一次】进入对应列表页时弹出，
 * 当天内不再出现（弹出即记录日期，杀进程也不会重复弹）。
 * 用法：<rules-tip kind="idiom" /> / <rules-tip kind="feihua" />
 */
var STORAGE_KEY = 'psa:rulesTip';

Component({
  properties: {
    kind: { type: String, value: '' } // 'idiom' | 'feihua'
  },
  data: {
    visible: false
  },
  lifetimes: {
    attached: function () {
      var kind = this.data.kind;
      if (!kind) return;
      var today = this.today();
      var rec = {};
      try { rec = wx.getStorageSync(STORAGE_KEY) || {}; } catch (e) {}
      if (rec[kind] === today) return; // 当天已弹过
      rec[kind] = today;
      try { wx.setStorageSync(STORAGE_KEY, rec); } catch (e) {}
      this.setData({ visible: true });
    }
  },
  methods: {
    today: function () {
      var d = new Date();
      return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    },
    onClose: function () {
      this.setData({ visible: false });
    },
    /** 阻断卡片内点击冒泡到遮罩 */
    noop: function () {}
  }
});
