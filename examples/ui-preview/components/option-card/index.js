/**
 * option-card — 答题选项（T4 组件 8/13）
 *
 * 规格（定稿 v2.2 §五）：高 ≥96rpx；五态 default/selected/correct/wrong/disabled；
 * 反馈三通道：颜色 + 图标 + aria；正确态绿色圆徽章对勾（11-06 观感）。
 * 属性：option{text,key,state}；事件：bindtap（disabled/wrong/correct 已定局时拦截由页面控制，这里只拦 disabled）
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    option: { type: Object, value: null }
  },
  methods: {
    onTap: function () {
      var st = (this.data.option && this.data.option.state) || 'default';
      if (st === 'disabled') return;
      this.triggerEvent('tap', this.data.option || {});
    }
  }
});
