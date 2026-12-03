/**
 * fx-bubble — L2 单题反馈气泡（2026-10-01）
 *
 * 职责：只负责「浮出 → 停留 → 淡出」的一段文案，不判分、不阻塞。
 * type: 'right' | 'wrong'；wrong 不用红色（主色浅底），无图标。
 * seed 变化 → alt 在 a/b 两套同值 keyframes 间交替，驱动同一页面连续答题每次都重播。
 * 气泡 pointer-events:none，「继续/下一题」全程可点。
 *
 * ⚠️ 动画结束必须卸载节点（visible=false）：部分机型 WebView 的 tap 命中测试
 * 不尊重 pointer-events:none，透明气泡残留在 top:24% 会挡住一条横向区域的点击
 * （曾导致连线题/选项「点击无效」）。0.72s 动画 + 余量后置空 visible。
 */
var HIDE_AFTER_MS = 780;

Component({
  options: { addGlobalClass: true },
  properties: {
    type: { type: String, value: 'right' },
    text: { type: String, value: '' },
    seed: { type: Number, value: 0 }
  },
  data: {
    alt: false,
    visible: false
  },
  observers: {
    seed: function (seed) {
      this.setData({ alt: ((seed | 0) % 2) === 1 });
    },
    'text, seed': function () {
      this.scheduleHide();
    }
  },
  lifetimes: {
    attached: function () {
      if (this.properties.text) this.scheduleHide();
    },
    detached: function () {
      this.clearHideTimer();
    }
  },
  methods: {
    scheduleHide: function () {
      if (!this.properties.text) return;
      this.clearHideTimer();
      this.setData({ visible: true });
      var that = this;
      this._hideTimer = setTimeout(function () {
        that._hideTimer = null;
        that.setData({ visible: false });
      }, HIDE_AFTER_MS);
    },
    clearHideTimer: function () {
      if (this._hideTimer) {
        clearTimeout(this._hideTimer);
        this._hideTimer = null;
      }
    }
  }
});
