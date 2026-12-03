/**
 * feedback-panel — 答案解析/对错反馈（T4 组件 9/13）
 *
 * 规格（定稿 v2.2 §五）：四态 correct/wrong/hint/loading；必含「为什么」（explain 由页面传）；
 * 答错给一次即时重试（retryText + bindretry，不惩罚）；解析不阻塞已答选项。
 * 属性：fb{type,title,text,retryText}；事件：bindretry
 */
Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    fb: { type: Object, value: null }
  },
  methods: {
    onRetry: function () {
      if ((this.data.fb && this.data.fb.type) === 'loading') return;
      this.triggerEvent('retry', {});
    }
  }
});
