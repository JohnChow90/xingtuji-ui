/**
 * task-card — 今日任务主卡（T4 组件 4/13）
 *
 * 规格（定稿 v2.2 §五）：一屏仅 1 张（页面保证）；文案全部由页面传入
 * （首页/中枢同源 Store.getTodayPlan().mainTask，组件不自造文案）；
 * state: idle(未开始)/doing(进行中，progress 0-100)/done(已完成)；mode=review 显示金色标记；
 * hero=true 时为深空 Hero 变体（11-06 皮肤 × v2 结构，CTA 黄底墨字）。
 * 属性：task{title,subText,cta,state,mode,progress,icon} hero disabled
 * 事件：bindstart
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    task: { type: Object, value: null },
    hero: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false }
  },
  methods: {
    onStart: function () {
      if (this.data.disabled) return;
      this.triggerEvent('start', this.data.task || {});
    }
  }
});
