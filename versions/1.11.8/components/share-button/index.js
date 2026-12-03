/**
 * share-button — 「立即分享」入口按钮（2026-10-02 直连改造）
 *
 * 点击触发 'tap' 事件并阻断冒泡（不再直接 open-type=share）——
 * 由页面调 utils/share-native.js 直连微信原生图片分享面板
 * （转发给朋友 / 朋友圈 / 收藏 / 保存图片均在原生面板内完成）。
 * variant: line=主橙描边（默认）| solid=主橙实心白字；颜色全部走主题 token。
 * scene 仅回传给页面（bind:tap → e.detail.scene），供埋点用。
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    text: { type: String, value: '立即分享' },
    variant: { type: String, value: 'line' },   // line=橙色描边（默认） | solid=实心
    scene: { type: String, value: '' }           // 仅回传给页面，供埋点用
  },
  methods: {
    onTap: function () {
      this.triggerEvent('tap', { scene: this.data.scene });
    }
  }
});
