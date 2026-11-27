/**
 * section-heading — 区块标题（T4 组件 3/13）
 *
 * 规格：标题 H2 34rpx/600（每屏 ≤3 处由页面保证）；右侧操作文字型（Aux 24rpx，热区 ≥44px）。
 * 属性：title hint actionText；事件：bindaction
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    title: { type: String, value: '' },
    hint: { type: String, value: '' },
    actionText: { type: String, value: '' }
  },
  methods: {
    onAction: function () {
      if (!this.data.actionText) return;
      this.triggerEvent('action', {});
    }
  }
});
