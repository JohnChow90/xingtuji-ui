/**
 * bottom-sheet — 底部面板（T4 组件 12/13）
 *
 * 规格（定稿 v2.2 §五）：圆角 lg 顶部两角；最大高 75% 视口；遮罩点击关闭；
 * 展开/收起 240ms（M3）；拖拽为可选未实现（无拖拽仍可关闭）。
 * 属性：bs{show,title}；slot 内容；事件：bindclose
 */
Component({
  options: { styleIsolation: 'apply-shared', multipleSlots: false },
  properties: {
    bs: { type: Object, value: null }
  },
  data: { vh: 75 },
  methods: {
    onClose: function () {
      this.triggerEvent('close', {});
    },
    noop: function () {}
  }
});
