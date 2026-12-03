/**
 * practice-level — 闯关练习关卡组件（三玩法共用 §0-3）
 *
 * 职责：题干 / 选项 / 答错讲解 / 本关结算（正确率 + 用时 + 星级）
 * 无倒计时、无局数限制（红线）。
 *
 * properties:
 *   question { stem, options:[], answerIndex, explanation }  题目（mode=question 时必填）
 *   index      当前题序（0 起）
 *   total      本关总题数
 *   mode       'question' | 'summary'
 *   summary    { correct, total, seconds, stars }  结算数据（mode=summary 时；stars 1–5，全站统一 5 星制）
 *   bestStars  本关历史最好星级（1–5，mode=summary 展示「本关最好成绩」行）
 *
 * events:
 *   answer  { index: 选中项 }        选中即上报，由页面判分
 *   next                       「下一题/查看讲解」继续
 */
var Fx = require('../../utils/fx.js');
var ShareThumb = require('../../utils/share-thumb.js');
var PoemOrigin = require('../../utils/poem-origin.js');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    question: { type: Object, value: null },
    index: { type: Number, value: 0 },
    total: { type: Number, value: 0 },
    mode: { type: String, value: 'question' },
    summary: { type: Object, value: null },
    bestStars: { type: Number, value: 0 },
    shareScene: { type: String, value: '' },
    levelNo: { type: Number, value: 0 },
    // T4-3 T2-1b/T3-3：是否允许答错即时重试（仅识字闯关传 true；飞花令/成语/对战默认 false，行为不变）
    allowRetry: { type: Boolean, value: false }
  },
  data: {
    selected: -1,
    answered: false,
    isRight: false,
    fx: { type: '', text: '', seed: 0 },
    originView: null,
    // T4-3 T3-3：重试层叠字段（独立于首答 selected/answered/isRight；answer 事件保持单次触发）
    retryState: 'none',        // 'none' | 'active' | 'done'
    retrySelected: -1,
    retryRight: false
  },
  observers: {
    // P1-6：切题自动复位（题对象一变即清作答态），页面无需手动调 resetFor；
    // 同时预处理飞花令出处卡视图数据（小屏收紧行数）
    question: function (q) {
      this.setData({ selected: -1, answered: false, isRight: false, originView: this._prepOrigin(q), retryState: 'none', retrySelected: -1, retryRight: false });
      this.setData({ optionCards: this._buildOptionCards() });
    },
    // 转发缩略图：结算数据就绪即按 scene 出图（T1 满星 / T5 内容卡），完成后 thumbready 回传页面
    'summary, shareScene': function () {
      this._genThumb();
    }
  },
  methods: {
    /** 飞花令出处卡视图数据（2026-10-02）：question.origin 预处理；小屏（<375px）行数上限 6 → 5；
     *  titleDisplay：经典类 title 已带书名号（如《战国策》· 齐策二 节选）原样输出，否则统一包《》（整改 4） */
    _prepOrigin: function (q) {
      try {
        var o = q && q.origin;
        if (!o || !o.lines || !o.lines.length) return null;
        var w = 375;
        try { w = wx.getSystemInfoSync().windowWidth || 375; } catch (e) {}
        var v = PoemOrigin.clamp(o, w < 375 ? 5 : 6);
        return {
          title: v.title,
          meta: v.meta,
          lines: v.lines,
          answerLine: v.answerLine,
          clippedTop: v.clippedTop,
          clippedBottom: v.clippedBottom,
          titleDisplay: (v.title && v.title.indexOf('《') === 0) ? v.title : '《' + (v.title || '') + '》'
        };
      } catch (e) {
        return null;
      }
    },
    /** 生成转发缩略图（静默失败：不出图则微信回落自动截屏） */
    _genThumb: function () {
      var self = this;
      if (this.data.mode !== 'summary' || !this.data.summary) return;
      if (this._thumbTimer) clearTimeout(this._thumbTimer);
      // 等 summary DOM/离屏 canvas 挂载完成再画
      this._thumbTimer = setTimeout(function () {
        self._thumbTimer = null;
        var scene = self.data.shareScene || '';
        var isZi = scene.indexOf('zi') === 0;
        var isIdiom = scene.indexOf('idiom') === 0; // 成语接龙初级（2026-10-04 备选作答）复用本组件出图
        var levelNo = self.data.levelNo || 0;
        var label = isZi
          ? (levelNo > 0 ? '识字大闯关 · 第 ' + levelNo + ' 关' : '识字大闯关')
          : (scene.indexOf('feihua') === 0 ? '飞花令' : (isIdiom ? '成语接龙' : '星图记'));
        var title = isZi ? '识字大闯关' : (isIdiom ? '成语接龙' : '飞花令');
        var opts = self.data.summary.stars >= 5
          ? { kind: 'stars', stars: 5, label: label, title: '满星通关，太棒了！' }
          : { kind: 'content', label: label, sub: '来玩一局', title: title };
        ShareThumb.make(self, 'shareThumb', opts).then(function (path) {
          self.triggerEvent('thumbready', { path: path });
        }).catch(function () {});
      }, 120);
    },
    onOptionTap: function (e) {
      if (this.data.answered) return;
      var idx = e.currentTarget.dataset.index;
      var q = this.data.question;
      if (!q || !q.options || idx < 0 || idx >= q.options.length) return;
      var isRight = idx === q.answerIndex;
      this.setData({
        selected: idx,
        answered: true,
        isRight: isRight,
        // T4-3 真机整改 T4-1：答题反馈走 feedback-panel，不再设置 fx（避免与 fx-bubble 双重叠加）。
        //   fx 字段保持空 → <fx-bubble> text 为空不浮出（scheduleHide 早退）；答对轻震 buzz 保留。
        // T4-3 T3-3：允许重试且首答错 → 进入重试态（仅 allowRetry=true 的消费方，如识字闯关）
        retryState: (this.data.allowRetry && !isRight) ? 'active' : 'none'
      });
      this.setData({ optionCards: this._buildOptionCards() });
      if (isRight) Fx.buzz('right');
      // answer 事件保持单次触发（首答语义）：父级评分/星级不受重试影响
      this.triggerEvent('answer', { index: idx, isRight: isRight });
      // 飞花令出处卡：答题后把卡片顶部滚入视口（组件级查询 · 验收 P1-3 整改；失败静默）
      if (this.data.originView) {
        var self = this;
        setTimeout(function () {
          try {
            var q = self.createSelectorQuery();
            q.select('#plOrigin').boundingClientRect();
            q.selectViewport().scrollOffset();
            q.exec(function (r) {
              if (!r || !r[0] || !r[1]) return;
              wx.pageScrollTo({
                scrollTop: r[1].scrollTop + r[0].top - 24,
                duration: 200,
                fail: function () {}
              });
            });
          } catch (e) {}
        }, 150);
      }
    },

    /**
     * T4-3 T3-3：答错即时重试（仅 allowRetry=true 的消费方生效）。
     * 首答 selected/answered/isRight 保持不变（判分/星级 = 首答）；每题最多 1 次重试。
     */
    onRetryOptionTap: function (e) {
      if (!this.data.allowRetry || this.data.retryState !== 'active') return;
      var idx = e.currentTarget.dataset.index;
      var q = this.data.question;
      if (!q || !q.options || idx < 0 || idx >= q.options.length) return;
      var retryRight = idx === q.answerIndex;
      this.setData({ retryState: 'done', retrySelected: idx, retryRight: retryRight });
      this.setData({ optionCards: this._buildOptionCards() });
    },
    onNextTap: function () {
      if (!this.data.answered) return;
      this.triggerEvent('next', {});
    },
    /**
     * T4-3 T2-1b：option-card 视图对象派生（识字选项无拼音，走纯文本分支）。
     * state 覆盖首答 + 重试；answer 事件保持首答单次触发（判分/星级不变）。
     */
    _buildOptionCards: function () {
      var q = this.data.question || {};
      var opts = q.options || [];
      var cards = [];
      var sel = this.data.selected;
      var ans = q.answerIndex;
      var right = this.data.isRight;
      var answered = this.data.answered;
      var rs = this.data.retryState;
      var rSel = this.data.retrySelected;
      var rRight = this.data.retryRight;
      for (var i = 0; i < opts.length; i++) {
        var st = 'default';
        if (answered) {
          if (i === ans) st = 'correct';
          else if (rs === 'done' && i === rSel && !rRight) st = 'wrong';
          else if (i === sel && !right) st = 'wrong';
          else st = rs === 'active' ? 'default' : 'disabled';
        }
        cards.push({ key: (i === 0 ? 'A' : i === 1 ? 'B' : i === 2 ? 'C' : 'D'), text: opts[i], state: st, _idx: i });
      }
      return cards;
    },
    /** option-card tap 分发：未答 → 首答；重试态 → 重试 */
    onOptionCardTap: function (e) {
      var idx = (e && e.detail && e.detail._idx !== undefined) ? e.detail._idx : -1;
      if (idx < 0) return;
      if (!this.data.answered) {
        this.onOptionTap({ currentTarget: { dataset: { index: idx } } });
      } else {
        this.onRetryOptionTap({ currentTarget: { dataset: { index: idx } } });
      }
    },
    /** T4-3 T3-3：feedback-panel「再试一次」提示（重试机制为选项重选） */
    onRetryHint: function () {
      try { wx.showToast({ title: '再选一个试试', icon: 'none', duration: 1500 }); } catch (e) {}
    },
    /** 分享按钮点击：只回传场景给页面埋点（转发本身由 open-type=share 触发） */
    onShareTap: function (e) {
      this.triggerEvent('sharetap', e.detail || {});
    },
    /** 仅供 selectComponent 场景手动复位使用；正常切题靠上面的 observers 自动复位 */
    resetFor: function (question) {
      this.setData({ selected: -1, answered: false, isRight: false, question: question || this.data.question, retryState: 'none', retrySelected: -1, retryRight: false });
      this.setData({ optionCards: this._buildOptionCards() });
    }
  }
});
