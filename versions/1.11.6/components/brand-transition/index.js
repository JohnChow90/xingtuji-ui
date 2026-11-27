/**
 * brand-transition — R7 UI 焕新过渡（去 Logo 版，2026-11-20）
 *
 * 规格（R7 UI焕新过渡执行单 §一 + 11-06 demo ui 序列）：
 *   总轴 5000ms（CSS 驱动四相位：全新的星图记 → 换新装三卡扇面 → 焕新完成两步清单 → 就位保持）；
 *   全程无 Logo——不出现新旧 Logo 图与「新标志/小程序图标」类文案，视觉全走纯 CSS；
 *   0.9s 后「跳过」出现（is-jumped 瞬切直达就位态；「已看」标记由页面在「继续探索」时写 psa:brandTransition_v2，留痕用、不参与展示判定）；
 *   reduce-motion：CSS @media 下动画瞬时化 → 直通就位态（继续探索立即可点），不阻塞；
 *   完成点击「继续探索」→ triggerEvent('continue')，由页面收层 + 写标记（幂等）+ showTabBar。
 * 触发规则在页面（home.js）：variant=new + 非分享深链 + 会话一次；classic 不展示；每天只弹一次（2026-11-23 改频次：按 psa:brandTransition_day 去重、弹出即写当日日期，新用户首启不弹；不再读 v2 标记拦截）。
 */
Component({
  properties: {
    visible: { type: Boolean, value: false }
  },

  data: {
    canSkip: false
  },

  observers: {
    visible: function (v) {
      var self = this;
      if (v) {
        // 每次展示重置跳过钟（中途退出未标记 → 下次重新展示）
        this.setData({ canSkip: false });
        if (this._skipTimer) { clearTimeout(this._skipTimer); this._skipTimer = null; }
        this._skipTimer = setTimeout(function () {
          self.setData({ canSkip: true });
        }, 900);
      } else if (this._skipTimer) {
        clearTimeout(this._skipTimer);
        this._skipTimer = null;
        this.setData({ canSkip: false });
      }
    }
  },

  lifetimes: {
    detached: function () {
      if (this._skipTimer) { clearTimeout(this._skipTimer); this._skipTimer = null; }
    }
  },

  methods: {
    /** 跳过：直达就位态（CSS is-jumped 瞬切）；不写「已看」，标记由页面在「继续探索」时统一写 */
    onSkip: function () {
      this.setData({ jumped: true, canSkip: true });
    },

    /** 就位态「继续探索」→ 通知页面收层 + 写标记 */
    onContinue: function () {
      this.triggerEvent('continue', {});
    },

    /** 阻止冒泡（遮罩层不设点击关闭——迎新不因误触而跳过） */
    noop: function () {}
  }
});
