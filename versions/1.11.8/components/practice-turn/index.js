/**
 * practice-turn — 双人回合组件（飞花令 / 成语接龙共用 §0-3）
 *
 * 职责：回合数、当前答题方、「我接不上」次数（≤3）+ 用完置灰、系统补句展示。
 * 纯展示 + pass 事件，回合流转由页面驱动（同屏/异步共用）。
 *
 * properties:
 *   round          当前回合（1 起）
 *   totalRounds    总回合数
 *   currentPlayer  当前答题方称呼（如「妈妈」「宝贝」）
 *   isMyTurn       是否轮到本机玩家（异步模式用于置灰输入）
 *   passesLeft     「我接不上」剩余次数
 *   passEnabled    是否允许此刻点「我接不上」（轮到本机 && 有剩余 && 游戏未结束）
 *   systemSupply   系统补的一句（点「我接不上」后由页面传入展示）
 *   supplyBy       系统补句替代的是哪一方（称呼）
 *
 * events:
 *   pass  {}  点击「我接不上」：页面负责判次、补句、移交答题权
 */
Component({
  options: { addGlobalClass: true },
  properties: {
    round: { type: Number, value: 1 },
    totalRounds: { type: Number, value: 10 },
    currentPlayer: { type: String, value: '' },
    isMyTurn: { type: Boolean, value: true },
    passesLeft: { type: Number, value: 3 },
    passEnabled: { type: Boolean, value: false },
    systemSupply: { type: String, value: '' },
    supplyBy: { type: String, value: '' }
  },
  methods: {
    onPassTap: function () {
      if (!this.data.passEnabled || this.data.passesLeft <= 0) return;
      this.triggerEvent('pass', {});
    }
  }
});
