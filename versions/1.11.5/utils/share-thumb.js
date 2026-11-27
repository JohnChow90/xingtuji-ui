/**
 * share-thumb.js — 微信转发卡「专用缩略图」唯一绘制出口（2026-10-02）
 *
 * 背景：onShareAppMessage 不带 imageUrl 时，微信默认截当前页面上半部分当缩略图，
 * 会截到灰遮罩 / ✕ / 💯 / 按钮等页面残留。本工具在离屏 canvas 上按模板画一张
 * 5:4（500×400）专用图，转发时以 imageUrl 返回；生成失败由调用方静默吞掉，
 * 微信回落自动截屏，绝不阻塞转发。
 *
 * 用法：
 *   var ShareThumb = require('../../utils/share-thumb.js');
 *   ShareThumb.make(this, 'shareThumb', {
 *     kind: 'stars',   // stars=T1 星星居中 | content=T5 内容卡 | duel=T6 比分卡 | parent=T3 横版数据卡
 *     stars: 5,        // T1：亮几颗
 *     label: '飞花令', // 右上场景标签
 *     title: '满星通关，太棒了！',
 *     sub: '',         // T1 副文案 / T5 左上小标
 *     a: 5, b: 3       // T6：甲/乙比分
 *   }).then(function (path) { ... imageUrl: path ... }).catch(function () {});
 *
 * 页面需自带离屏画布：
 *   <canvas type="2d" id="shareThumb" class="share-thumb-canvas"></canvas>
 *   .share-thumb-canvas { position: fixed; left: 0; top: 0; width: 500px; height: 400px;
 *                         opacity: 0; pointer-events: none; z-index: -1; }
 */

/** 主题色表（与 app.wxss 四主题 token 同值；亮/暗星取自缩略图定稿规格） */
var THEMES = {
  warm:     { primary: '#FF6B35', primaryDark: '#E8541F', lighter: '#FFF1E9', ink: '#211E1A', secondary: '#8B8378', hint: '#B7B0A6', border: '#ECE7E0', star: '#EFAF3C', starDim: '#E4DED5' },
  tianshui: { primary: '#2E9E8F', primaryDark: '#1F7F73', lighter: '#E0F2EF', ink: '#20312E', secondary: '#7E8C88', hint: '#A9B4B0', border: '#DCE8E3', star: '#E8A33D', starDim: '#DCE8E3' },
  qunqing:  { primary: '#1772B4', primaryDark: '#0F5790', lighter: '#E2F0FA', ink: '#1F2D3A', secondary: '#75838F', hint: '#A3AEB7', border: '#DCE6ED', star: '#D9A441', starDim: '#DCE6ED' },
  chahong:  { primary: '#B54A45', primaryDark: '#8E3734', lighter: '#F6E4E1', ink: '#3B2E2A', secondary: '#9A8A82', hint: '#B5A79E', border: '#EAE0D8', star: '#C9A063', starDim: '#EAE0D8' }
};

var W = 500, H = 400;


/** 超长截断（主标题保护：40px 字号下 420px 最多约 10 个字） */
function trunc(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 五角星路径（cx,cy 中心，r 外接半径） */
function starPath(ctx, cx, cy, r) {
  var inner = r * 0.44;
  ctx.beginPath();
  for (var i = 0; i < 10; i++) {
    var rad = -Math.PI / 2 + i * Math.PI / 5;
    var rr = i % 2 === 0 ? r : inner;
    var x = cx + Math.cos(rad) * rr;
    var y = cy + Math.sin(rad) * rr;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** 品牌行（T1/T5/T6 共用）：左橙色块「星」+ 品牌名，右上场景标签 */
function brandRow(ctx, P, label) {
  ctx.fillStyle = P.primary;
  roundRect(ctx, 28, 26, 30, 30, 9);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 17px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('星', 43, 47);
  ctx.fillStyle = P.primary;
  ctx.font = 'bold 19px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('星图记', 66, 48);
  if (label) {
    ctx.fillStyle = P.secondary;
    ctx.font = '17px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(trunc(label, 14), 472, 48);
  }
  ctx.textAlign = 'left';
}

/** T1 · 星星居中（满星场景） */
function drawStars(ctx, P, o) {
  ctx.fillStyle = P.lighter;
  ctx.fillRect(0, 0, W, H);
  // 右上白色 55% 装饰圆（允许出血）
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath();
  ctx.arc(448, 44, 120, 0, Math.PI * 2);
  ctx.fill();

  brandRow(ctx, P, o.label);

  // 5 颗星：单颗外接半径 30、间距 13、中心 (250,186)
  var n = o.stars >= 5 ? 5 : (o.stars || 0);
  for (var i = 0; i < 5; i++) {
    var cx = 250 + (i - 2) * (60 + 13);
    starPath(ctx, cx, 186, 30);
    ctx.fillStyle = i < n ? P.star : P.starDim;
    ctx.fill();
  }

  ctx.fillStyle = P.ink;
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(trunc(o.title || '满星通关，太棒了！', 12), 250, 274);
  ctx.fillStyle = P.secondary;
  ctx.font = '18px sans-serif';
  ctx.fillText(o.sub || '小学语文练一练 · 孩子自己就能用', 250, 320);

  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, 352);
  ctx.lineTo(460, 352);
  ctx.stroke();
}

/** T5 · 内容卡（非满星场景） */
function drawContent(ctx, P, o) {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  // 右下浅色装饰圆
  ctx.fillStyle = P.lighter;
  ctx.beginPath();
  ctx.arc(438, 306, 132, 0, Math.PI * 2);
  ctx.fill();

  brandRow(ctx, P, o.label);

  ctx.fillStyle = P.secondary;
  ctx.font = '22px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(trunc(o.sub || '来玩一局', 8), 40, 178);

  ctx.fillStyle = P.ink;
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText(trunc(o.title || '', 9), 40, 234);

  // 胶囊
  ctx.fillStyle = P.lighter;
  roundRect(ctx, 40, 262, 250, 42, 21);
  ctx.fill();
  ctx.fillStyle = P.primaryDark;
  ctx.font = '17px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('读一读 · 练一练 · 听一听', 165, 289);
  ctx.textAlign = 'left';

  ctx.strokeStyle = P.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, 336);
  ctx.lineTo(460, 336);
  ctx.stroke();

  ctx.fillStyle = P.secondary;
  ctx.font = '16px sans-serif';
  ctx.fillText('小学语文练一练，孩子自己就能用', 40, 368);
}

/** T6 · 比分卡（双人局） */
function drawDuel(ctx, P, o) {
  ctx.fillStyle = P.lighter;
  ctx.fillRect(0, 0, W, H);

  brandRow(ctx, P, o.label || '双人对战');

  // 两张白底卡（带柔和投影）
  ctx.save();
  ctx.shadowColor = 'rgba(33,30,26,0.10)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 56, 116, 158, 148, 22);
  ctx.fill();
  roundRect(ctx, 286, 116, 158, 148, 22);
  ctx.fill();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.fillStyle = P.ink;
  ctx.font = 'bold 60px sans-serif';
  ctx.fillText(String(o.a == null ? 0 : o.a), 135, 210);
  ctx.fillText(String(o.b == null ? 0 : o.b), 365, 210);

  ctx.fillStyle = P.secondary;
  ctx.font = '18px sans-serif';
  ctx.fillText('甲', 135, 242);
  ctx.fillText('乙', 365, 242);

  ctx.fillStyle = P.primary;
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('VS', 250, 206);

  ctx.fillStyle = P.primaryDark;
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(trunc(o.title || '', 18), 250, 318);

  ctx.fillStyle = P.secondary;
  ctx.font = '16px sans-serif';
  ctx.fillText(o.sub || '小学语文练一练，和孩子玩起来', 250, 356);
}

/** T3 · 横版数据卡（家长中心成长卡） */
function drawParent(ctx, P, o) {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = P.lighter;
  ctx.fillRect(0, 0, W, 108);

  // 品牌行
  ctx.fillStyle = P.primary;
  roundRect(ctx, 28, 24, 32, 32, 10);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 17px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('星', 44, 46);
  ctx.textAlign = 'left';
  ctx.fillStyle = P.ink;
  ctx.font = 'bold 21px sans-serif';
  ctx.fillText('星图记 · 成长足迹', 70, 47);
  ctx.fillStyle = P.secondary;
  ctx.font = '16px sans-serif';
  ctx.fillText(trunc(o.range || '', 10), 70, 74);
  ctx.fillStyle = P.primaryDark;
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('家长版', 472, 47);
  ctx.textAlign = 'left';

  // 三列数字：完成练习(个) / 坚持打卡(天) / 练习时长(分钟)
  var cols = [
    { x: 110, num: String(o.lessons == null ? 0 : o.lessons), unit: '个', label: '完成练习' },
    { x: 250, num: String(o.checkin == null ? 0 : o.checkin), unit: '天', label: '坚持打卡' },
    { x: 390, num: String(o.minutes == null ? 0 : o.minutes), unit: '分钟', label: '练习时长' }
  ];
  // 列间竖线
  ctx.strokeStyle = P.border;
  ctx.lineWidth = 2;
  for (var v = 0; v < 2; v++) {
    var vx = v === 0 ? 180 : 320;
    ctx.beginPath();
    ctx.moveTo(vx, 152);
    ctx.lineTo(vx, 262);
    ctx.stroke();
  }
  cols.forEach(function (c) {
    ctx.textAlign = 'center';
    ctx.fillStyle = P.ink;
    ctx.font = 'bold 50px sans-serif';
    ctx.fillText(c.num, c.x, 224);
    // 单位紧跟数字右下（+6px）
    var wNum = ctx.measureText(c.num).width;
    ctx.textAlign = 'left';
    ctx.fillStyle = P.secondary;
    ctx.font = '18px sans-serif';
    ctx.fillText(c.unit, c.x + wNum / 2 + 6, 224);
    ctx.textAlign = 'center';
    ctx.fillStyle = P.secondary;
    ctx.font = '17px sans-serif';
    ctx.fillText(c.label, c.x, 256);
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = P.primaryDark;
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('连续打卡 ' + (o.streak || 0) + ' 天 · 徽章 ' + (o.badges || 0) + ' 枚', 250, 318);

  ctx.fillStyle = P.secondary;
  ctx.font = '17px sans-serif';
  ctx.fillText('一起陪孩子积累成长足迹', 250, 356);
}

/**
 * 取主题色板（2026-10-02 起对成长卡开放：配色与分享缩略图同源，同一张 THEMES 表）
 * @param {string} [themeId] 不传 → 取当前用户主题（getApp().globalData.theme）
 * @returns {{primary, primaryDark, lighter, ink, secondary, hint, border, star, starDim}}
 */
function palette(themeId) {
  var t = 'warm';
  try {
    if (themeId) {
      t = themeId;
    } else {
      var app = getApp();
      if (app && app.globalData && app.globalData.theme) t = app.globalData.theme;
    }
  } catch (e) {}
  return THEMES[t] || THEMES.warm;
}

/**
 * 生成缩略图临时文件
 * @param {Object} pageCtx 页面/组件实例（用于 createSelectorQuery().in()）
 * @param {string} canvasId 离屏画布 id（页面需已放置 <canvas type="2d" .../>）
 * @param {Object} opts 见文件头
 * @returns {Promise<string>} tempFilePath；任一步失败 reject（调用方静默）
 */
function make(pageCtx, canvasId, opts) {
  return new Promise(function (resolve, reject) {
    if (!pageCtx || !canvasId) {
      reject(new Error('share-thumb: missing ctx/canvasId'));
      return;
    }
    var query = wx.createSelectorQuery().in(pageCtx);
    query.select('#' + canvasId).fields({ node: true, size: true }).exec(function (res) {
      try {
        if (!res || !res[0] || !res[0].node) {
          reject(new Error('share-thumb: canvas not found'));
          return;
        }
        var canvas = res[0].node;
        var ctx = canvas.getContext('2d');
        var dpr = Math.min(wx.getSystemInfoSync().pixelRatio || 2, 2);
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        ctx.scale(dpr, dpr);

        var P = palette();
        var o = opts || {};
        if (o.kind === 'content') drawContent(ctx, P, o);
        else if (o.kind === 'duel') drawDuel(ctx, P, o);
        else if (o.kind === 'parent') drawParent(ctx, P, o);
        else drawStars(ctx, P, o);

        wx.canvasToTempFilePath({
          canvas: canvas,
          x: 0, y: 0, width: W, height: H,
          destWidth: W * dpr, destHeight: H * dpr,
          success: function (r) { resolve(r.tempFilePath); },
          fail: function (e) { reject(e); }
        }, pageCtx);
      } catch (e) {
        reject(e);
      }
    });
  });
}

module.exports = { make: make, palette: palette, THEMES: THEMES };
