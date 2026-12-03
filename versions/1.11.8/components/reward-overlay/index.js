/**
 * reward-overlay — 点亮/完成奖励层（T4 组件 11/13）
 *
 * 规格（定稿 v2.2 §五 + P1-c）：全屏遮罩（--ui-overlay）；中央黏土星观感由页面级
 * celebrate-layer 承担视觉（本组件为通用奖励层）；4★/5★ 五角星序列每颗 180ms（M6）；
 * 可跳过（点遮罩任意处）；动画期间不阻塞数据写入；同一任务不重复弹（页面保证）。
 * 属性：rw{type(star/complete),title,subText,stars(0-5),ctaText}
 * 事件：bindclose（点遮罩/按钮）
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    rw: { type: Object, value: null }
  },
  data: { starItems: [] },
  observers: {
    'rw.stars': function (stars) {
      var n = Math.max(0, Math.min(5, stars || 0));
      var arr = [];
      for (var i = 0; i < 5; i++) arr.push(i < n);
      this.setData({ starItems: arr });
    }
  },
  methods: {
    onClose: function () {
      this.triggerEvent('close', {});
    },
    noop: function () {}
  }
});
