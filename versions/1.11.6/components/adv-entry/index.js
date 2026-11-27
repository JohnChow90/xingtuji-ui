/**
 * adv-entry — 高级探索窄条卡（T4 组件 6/13，D2 v2.2）
 *
 * 定位：飞花令/成语接龙等既有功能的「高级探索/附加值」折叠区入口；
 * 次级视觉（窄条卡），不计入主探索入口 ≤4；无红点无催促。
 * 属性：item{title,sub,icon,state(normal/locked)}；事件：bindtap（locked 拦截）
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    item: { type: Object, value: null }
  },
  methods: {
    onTap: function () {
      var st = (this.data.item && this.data.item.state) || 'normal';
      if (st !== 'normal') return;
      this.triggerEvent('tap', this.data.item || {});
    }
  }
});
