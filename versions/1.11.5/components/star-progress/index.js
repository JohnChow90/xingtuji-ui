/**
 * star-progress — 本周打卡日历（T4 组件 7/13，D3 v2.2）
 *
 * 规格（定稿 v2.2 §五）：一周 7 格（周一起）；格内 state: done(金星)/today(今日高亮)/off(未来灰)；
 * 只表达连续性 + 下一奖励；无图表、无排行榜、无焦虑倒计时；中断不清零（沿用 checkin.streak 语义）。
 * 属性：week{title,streak,tip,days:[{label,state}]}
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    week: { type: Object, value: null }
  }
});
