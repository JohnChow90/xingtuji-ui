/**
 * empty-state — 空态/断网/错误（T4 组件 10/13）
 *
 * 规格（定稿 v2.2 §五）：四态 empty/offline/error/retryable；插画缺失不塌布局；
 * 不暴露技术细节；断网/可重试给 action 按钮。图标用 lin-icon（icon-alert/icon-book 等）。
 * 属性：es{type,title,desc,actionText,icon}；事件：bindaction
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    es: { type: Object, value: null }
  },
  methods: {
    onAction: function () {
      if (!this.data.es || !this.data.es.actionText) return;
      this.triggerEvent('action', {});
    }
  }
});
