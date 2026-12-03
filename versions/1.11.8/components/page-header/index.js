/**
 * page-header — 页头（T4 组件 2/13）
 *
 * 规格（定稿 v2.2 §五）：高 88rpx + 状态栏动态偏移（不写死）；
 * variant: plain(奶油底墨字) / transparent(透明叠深空) / dark(深空底浅字)；
 * 返回热区 ≥88×88rpx。事件：bindback（页面自行 navigateBack）。
 * 属性：title showBack variant rightText backLabel
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    title: { type: String, value: '' },
    showBack: { type: Boolean, value: true },
    variant: { type: String, value: 'plain' },
    rightText: { type: String, value: '' },
    backLabel: { type: String, value: '返回' },
    topExtra: { type: Number, value: 0 }
  },
  data: { statusBarHeight: 0 },
  lifetimes: {
    attached: function () {
      // 状态栏高度动态获取，不写死（v2.2 §三）
      var win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      // 状态栏取值兜底 max(statusBarHeight, safeArea.top)：iPhone 无变化，上报不足机型防遮挡
      var sb = Math.max((win && win.statusBarHeight) || 0, (win && win.safeArea && win.safeArea.top) || 0) || 20;
      this.setData({ statusBarHeight: sb });
    }
  },
  methods: {
    onBack: function () {
      this.triggerEvent('back', {});
    }
  }
});
