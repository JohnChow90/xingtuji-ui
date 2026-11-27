/**
 * app-button — 主/次/危险/文字按钮（T4 组件 1/13）
 *
 * 规格（定稿 v2.2 §五）：lg 96rpx / md 88rpx / sm 72rpx；圆角 md；
 * primary = 暖橙底白字（2026-11-17 平野口径更新）；danger 白字 5.4:1；
 * 四态：常态/按压(hover-class)/禁用/加载（aria-busy）。
 * 属性：type(primary/secondary/danger/text) size(lg/md/sm) loading disabled block
 * 事件：bind:tap（disabled/loading 时拦截；onTap 内 triggerEvent('tap') 给宿主）
 *
 * C1（2026-11-23 连跳修复）：内层 <button> 由 bindtap 改 catchtap——阻止原生 tap 冒泡出组件，
 * 仅 onTap 内 triggerEvent('tap') 这一条自定义事件到达宿主（页面只收到一次点击）。
 * 旧患：原生 tap 冒泡 + 自定义 tap 双触发，清单 onGoRecite 无守卫 → wx.navigateTo 两次 → 页面连跳。
 * 影响：全站 app-button 受益（点击统一只触发一次）；practice/lesson 原有 catchtap=noop 兜底保留作双保险。
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    type: { type: String, value: 'primary' },
    size: { type: String, value: 'md' },
    loading: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    block: { type: Boolean, value: false }
  },
  methods: {
    onTap: function () {
      if (this.data.disabled || this.data.loading) return;
      this.triggerEvent('tap', {});
    }
  }
});
