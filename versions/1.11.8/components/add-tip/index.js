/**
 * add-tip — 加桌引导弹窗（任务 A；二期新增已加桌识别 + 埋点）
 *
 * 文案照任务单 A3 逐字固定；图示为胶囊 →「添加到我的小程序」的静态示意
 * （纯 CSS 绘制，无动画、无手指位移演示）。
 *
 * 页面用法：wxml 放 <add-tip id="addTip" />；在「真正完成一次练习」的时机调：
 *   this.selectComponent('#addTip').maybeShow(onDone, meta)
 * meta.from 为来源页标识（classic/feihua/idiom/zi，缺省 unknown），用于埋点。
 * onDone 在「未弹」或「弹窗关闭后」都会回调（供页面续接原流程，如 classic 关庆祝层后返回）。
 *
 * 二期时序：同步频控通过 → 异步 checkAdded（尽力而为，500ms 超时兜底）
 *   → 已加桌（added:true）：不弹、直接回调 onDone；未加桌/未知：recordShown + 展示。
 */
var AddTip = require('../../utils/add-tip.js');
var Track = require('../../utils/track.js');

Component({
  options: { addGlobalClass: true },
  data: {
    visible: false
  },
  methods: {
    /** 结果页调用：频控通过 + 未加桌才弹（弹一次记一次数） */
    maybeShow: function (onDone, meta) {
      this._onDone = typeof onDone === 'function' ? onDone : null;
      this._from = (meta && meta.from) || 'unknown';
      if (!AddTip.shouldShow()) {
        this._finish();
        return;
      }
      var that = this;
      AddTip.checkAdded(function (res) {
        if (res.known && res.added) {
          console.log('[add-tip] already added, skip'); // 已加桌跳过（诊断日志，真机问题1）
          that._finish(); // 官方确认已加桌：永不再弹（识别结果已在 utils 内落盘）
          return;
        }
        that._addedKnown = !!(res && res.known); // 识别成功与否，随 show 事件上报 added_known
        var count = AddTip.recordShown();
        that._shownCount = count;
        that.setData({ visible: true });
        Track.addTipShow({
          from: that._from,
          shown_count: String(count),
          added_known: that._addedKnown ? '1' : '0'
        });
      });
    },

    /** 主按钮「知道了」：点掉即关闭，不跳转、不引导分享 */
    onAck: function () {
      Track.addTipAck({ from: this._from || 'unknown', shown_count: String(this._shownCount || 0) });
      AddTip.recordAck();
      this._close();
    },

    /** 次按钮「以后再说」：写标记，7 天内不再出现 */
    onDismiss: function () {
      Track.addTipDismiss({ from: this._from || 'unknown', shown_count: String(this._shownCount || 0) });
      AddTip.recordDismiss();
      this._close();
    },

    /** 点遮罩 = 关闭，与「以后再说」同口径 */
    onMaskTap: function () {
      this.onDismiss();
    },

    /** 阻断卡片内点击冒泡到遮罩 */
    noop: function () {},

    _close: function () {
      this.setData({ visible: false });
      this._finish();
    },

    _finish: function () {
      if (this._onDone) {
        var cb = this._onDone;
        this._onDone = null;
        cb();
      }
    }
  }
});
