/**
 * entry-card — 探索入口卡（T4 组件 5/13）
 *
 * 规格（定稿 v2.2 §五）：首页主入口固定 4 个；无红点无角标数字；
 * skin: mint/sky/gold/coral 四色浅底（皮肤层，只做卡底）；
 * state: normal/disabled/locked（locked 角标锁 icon，不可点）。
 * 属性：item{title,sub,chip,icon,skin,state}；事件：bindtap（locked/disabled 拦截）
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    item: { type: Object, value: null }
  },
  methods: {
    onTap: function () {
      var it = this.data.item || {};
      var st = it.state || 'normal';
      if (st !== 'normal') return;
      // SEO C1-2：带 url 的纯内容入口由内层 <navigator> 承担导航（tap 冒泡到此处时直接短路，防双触发）
      if (it.url) return;
      this.triggerEvent('tap', it);
    }
  }
});
