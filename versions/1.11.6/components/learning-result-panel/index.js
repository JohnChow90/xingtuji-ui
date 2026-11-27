/**
 * learning-result-panel — 完成页统一结果面板（连续学习 T3-4）
 *
 * 所有学习类型共用的「结果 + 掌握变化 + 下一步」面板（任务单 T3：不让各页自造文案）。
 * 数据源：Store.buildResultPanel / Store.loadResultPanelAsync（plan.afterComplete 统一推导）。
 * 视觉规范：T4 设计 token 阶段重绘，本版为功能可用样式。
 *
 * 属性：
 *   panel { visible, scoreText, masteryText, reviewNextText, nextTitle, nextSubText, nextDeepLink }
 *   showHome { Boolean } 是否显示「回首页」次按钮
 * 事件：
 *   bindnext  下一步（页面自行 navigateTo deepLink / 或用默认行为）
 *   bindhome  回首页（默认 switchTab home）
 */
Component({
  properties: {
    panel: { type: Object, value: null },
    showHome: { type: Boolean, value: true }
  },

  methods: {
    onNext: function () {
      var p = this.data.panel || {};
      if (p.nextDeepLink) {
        wx.navigateTo({ url: p.nextDeepLink, fail: function () { wx.switchTab({ url: '/pages/home/home' }); } });
      } else {
        wx.switchTab({ url: '/pages/home/home' });
      }
      this.triggerEvent('next', p);
    },
    onHome: function () {
      wx.switchTab({ url: '/pages/home/home' });
      this.triggerEvent('home', {});
    }
  }
});
