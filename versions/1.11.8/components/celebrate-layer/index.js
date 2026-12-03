/**
 * celebrate-layer — L1 完成庆祝动效层（2026-10-01）
 *
 * 仅 4★/5★ 渲染（1–3★ 本层什么都不出）：
 *   5★ 满分档 = 满分徽 ci-trophy（居中偏上 5s；E4 收编自 💯 emoji）+ 烟花 ×2（5s 内 4 波）+ 左右下角各 10 条卷曲小彩带（2s）
 *   4★ 彩带档 = 左下角 8 条卷曲小彩带（2s）
 * 四轮拍板（2026-10-01）：不画礼花筒本体；本层渲染在庆祝弹窗**之上**（页面卡片 z2 / 本层 z3 / 满分徽 z5）；
 * 满分徽不进弹窗 DOM；pointer-events:none 不挡点击，点遮罩/按钮由页面原有关闭逻辑整层移除（跳过）。
 * 所有动画一次性、播完回 opacity:0，绝不无限循环；颜色全部走主题 token。
 *
 * properties:
 *   show     Boolean  显隐（随页面弹层/结算块一起挂载、卸载）
 *   level    Number   分档：5=满分档 / 4=彩带档 / 其余不渲染
 *   show100  any      满分档是否出「满分徽」；不传时默认 level===5 出（如经典诵读不想要可传 false）
 *   burst    Boolean  兼容旧属性：等价于 level 4/5；非 4★/5★ 一律不渲染礼花节点
 */

/** 卷曲小彩带颜色槽（对应组件 wxss 里的 .fx-curl.c0–c5，全走主题 token） */
var CURL_COLORS = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5'];

/** 生成一侧彩带：三种大小混喷，8 套轨迹轮换，300+i*85ms 错峰 */
function buildCurls(count) {
  var arr = [];
  for (var i = 0; i < count; i++) {
    var size = 48 + (i % 3) * 6; // 48 / 54 / 60rpx
    arr.push({
      k: i,
      cls: 'm' + (i % 3) + ' ' + CURL_COLORS[i % 6],
      style: 'animation-name:fxCurl' + ((i % 8) + 1) +
        ';animation-delay:' + (300 + i * 85) + 'ms' +
        ';bottom:' + (172 + (i % 4) * 10) + 'rpx' +
        ';left:' + (10 + (i % 3) * 6) + '%' +
        ';width:' + size + 'rpx;height:' + size + 'rpx;'
    });
  }
  return arr;
}

/** 生成一朵烟花的 8 个光点（方向一律向上偏，轨迹在 fwSpark1–8）；lateMs 用于第二朵错峰 */
function buildSparks(lateMs) {
  var arr = [];
  for (var i = 0; i < 8; i++) {
    arr.push({
      k: i,
      cls: 's' + (i % 4),
      style: 'animation-name:fwSpark' + (i + 1) +
        ';animation-delay:' + (lateMs + (i % 2) * 40) + 'ms;'
    });
  }
  return arr;
}

Component({
  options: { addGlobalClass: true },
  properties: {
    show: { type: Boolean, value: false },
    level: { type: Number, value: 0 },
    show100: { type: null, value: null },
    burst: { type: Boolean, value: false }
  },
  data: {
    fx100: false,
    sides: [],
    fwLeft: [],
    fwRight: []
  },
  observers: {
    'show, level, show100, burst': function () {
      this.rebuild();
    }
  },
  lifetimes: {
    attached: function () {
      this.rebuild();
    }
  },
  methods: {
    rebuild: function () {
      var props = this.properties;
      var level = props.level | 0;
      var effective = (level === 5 || level === 4) ? level : (props.burst ? 4 : 0);
      var perfect = effective === 5;
      var fx100 = false;
      if (perfect) {
        fx100 = (props.show100 === null || props.show100 === undefined) ? true : !!props.show100;
      }
      var sides = [];
      if (perfect) {
        sides.push({ key: 'l', curls: buildCurls(10) });
        sides.push({ key: 'r', curls: buildCurls(10) });
      } else if (effective === 4) {
        sides.push({ key: 'l', curls: buildCurls(8) });
      }
      this.setData({
        fx100: fx100,
        sides: sides,
        fwLeft: perfect ? buildSparks(0) : [],
        fwRight: perfect ? buildSparks(180) : []
      });
    }
  }
});
