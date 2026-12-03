/**
 * share-poster.js — 全局分享双出口「竖版卡」唯一绘制出口（2026-10-02 一期）
 *
 * 9:16（540×960 逻辑像素，dpr=2 → 导出 1080×1920），骨架与家长中心成长卡同源，
 * 配色走 ShareThumb.palette()（同一张七色表、跟随当前主题）。
 *
 * 用法（share-sheet 组件内）：
 *   var SharePoster = require('../utils/share-poster.js');
 *   SharePoster.draw(this, 'shareCardCanvas', {
 *     type: 'stars',            // stars=成就卡 | big=战绩卡 | score=比分卡
 *     tag: '练习完成',           // 右上场景标签（≤8 字）
 *     hook: '又拿5颗星',         // 封面主钩子（≤9 字）
 *     sub: '小壁虎借尾巴',       // 封面副行（≤12 字）
 *     pill: '1–6 年级 · 免费使用 · 家长可查报告', // 数据胶囊（≤24 字）
 *     label: '本课星数',         // 卡内标签（≤8 字）
 *     stars: 5,                 // stars 型：0–5
 *     num: 12, unit: '句',      // big 型
 *     a: 5, b: 3,               // score 型
 *     evidence: '答对 9 / 10 题', // 证据行（≤26 字）
 *     qrScene: 'card_lesson'    // 云函数 scene（getShareCode，sc_ 短码）
 *   }).then(function (path) { ... }).catch(function () {});
 *
 * 带参码：wx.cloud.callFunction getShareCode { scene: qrScene, grade/term/subject }
 * → fileID → getTempFileURL → 画 128×128 @ (370,728)；失败 reject（组件统一 toast）。
 */

var ShareThumb = require('./share-thumb.js');
var Profile = require('./profile.js');

var W = 540, H = 960;
var FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif';

/** 当前运行环境（develop/trial/release）：体验版生成体验版码，正式版生成正式版码（正式版行为不变） */
function currentEnvVersion() {
  try {
    var info = wx.getAccountInfoSync();
    var v = info && info.miniProgram && info.miniProgram.envVersion;
    if (v === 'develop' || v === 'trial' || v === 'release') return v;
  } catch (e) {}
  return 'release';
}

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

/** 品牌行：橙块「星」+ 品牌名 + 右上场景标签 */
function brandRow(ctx, P, o) {
  ctx.fillStyle = 'rgba(255,255,255,0.24)';
  roundRect(ctx, 36, 40, 38, 38, 11);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 22px ' + FONT;
  ctx.textAlign = 'center';
  ctx.fillText('星', 55, 66);
  ctx.textAlign = 'left';
  ctx.font = '600 22px ' + FONT;
  ctx.fillText('星图记', 86, 66);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '17px ' + FONT;
  ctx.textAlign = 'right';
  ctx.fillText(trunc(o.tag, 8), 504, 66);
  ctx.textAlign = 'left';
}

/** 卡内标签（字距 4，居中基线 454） */
function drawLabel(ctx, P, label) {
  ctx.fillStyle = P.primaryDark;
  ctx.font = 'bold 17px ' + FONT;
  ctx.textAlign = 'left';
  var lw = 0;
  var i;
  for (i = 0; i < label.length; i++) lw += ctx.measureText(label[i]).width + (i < label.length - 1 ? 4 : 0);
  var lx = 270 - lw / 2;
  for (i = 0; i < label.length; i++) {
    ctx.fillText(label[i], lx, 454);
    lx += ctx.measureText(label[i]).width + 4;
  }
}

/** 卡内主体三型 */
function drawBody(ctx, P, o) {
  if (o.type === 'big') {
    var numStr = String(o.num == null ? 0 : o.num);
    var numSize = numStr.length >= 4 ? 84 : 108;
    var unitSize = numStr.length >= 4 ? 24 : 28;
    ctx.font = '600 ' + numSize + 'px ' + FONT;
    var wNum = ctx.measureText(numStr).width;
    ctx.fillStyle = P.ink;
    ctx.textAlign = 'left';
    ctx.fillText(numStr, 270 - wNum / 2 - 13, 552);
    ctx.fillStyle = P.secondary;
    ctx.font = unitSize + 'px ' + FONT;
    ctx.fillText(trunc(o.unit || '', 2), 270 + wNum / 2 + 3, 552);
  } else if (o.type === 'score') {
    ctx.textAlign = 'center';
    ctx.fillStyle = P.ink;
    ctx.font = '600 108px ' + FONT;
    ctx.fillText(String(o.a == null ? 0 : o.a), 186, 556);
    ctx.fillText(String(o.b == null ? 0 : o.b), 354, 556);
    ctx.fillStyle = P.secondary;
    ctx.font = '600 64px ' + FONT;
    ctx.fillText(':', 270, 546);
  } else {
    // stars（默认）：5 颗星 r=24 间距 62 中心 y=528 横向居中于 270
    var n = o.stars >= 5 ? 5 : (o.stars || 0);
    for (var i = 0; i < 5; i++) {
      starPath(ctx, 270 + (i - 2) * 62, 528, 24);
      ctx.fillStyle = i < n ? P.star : P.starDim;
      ctx.fill();
    }
  }
}

/** 骨架 + 主体（不含小程序码；码图由调用方在 onload 里画） */
function paint(ctx, P, o) {
  ctx.textBaseline = 'alphabetic';

  // 1 白底
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // 2 渐变封面（高 432）
  var cover = ctx.createLinearGradient(50, 0, 490, 432);
  cover.addColorStop(0, P.primary);
  cover.addColorStop(1, P.primaryDark);
  ctx.fillStyle = cover;
  ctx.fillRect(0, 0, W, 432);

  // 3 装饰圆（裁剪在封面内）
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, 432);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath(); ctx.arc(470, 26, 152, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.beginPath(); ctx.arc(50, 400, 84, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // 4-6 品牌行
  brandRow(ctx, P, o);

  // 7/8 钩子
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 54px ' + FONT;
  ctx.fillText(trunc(o.hook || '', 9), 36, 204);
  ctx.fillStyle = 'rgba(255,255,255,0.98)';
  ctx.font = '600 31px ' + FONT;
  ctx.fillText(trunc(o.sub || '', 12), 36, 252);

  // 9 数据胶囊
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  roundRect(ctx, 36, 288, 468, 48, 24);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '18px ' + FONT;
  ctx.textAlign = 'center';
  ctx.fillText(trunc(o.pill || '1–6 年级 · 免费使用 · 家长可查报告', 24), 270, 319);

  // 10 白色数据卡（压边）+ 投影
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.14)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 28, 392, 484, 264, 28);
  ctx.fill();
  ctx.restore();

  // 11 卡内标签
  drawLabel(ctx, P, trunc(o.label || '', 8));

  // 12 卡内主体三型
  drawBody(ctx, P, o);

  // 13 分隔线
  ctx.strokeStyle = P.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 608);
  ctx.lineTo(468, 608);
  ctx.stroke();

  // 14 证据行
  ctx.fillStyle = P.ink;
  ctx.font = '600 20px ' + FONT;
  ctx.textAlign = 'center';
  ctx.fillText(trunc(o.evidence || '', 26), 270, 642);

  // 15/16 行动区
  ctx.textAlign = 'left';
  ctx.fillStyle = P.ink;
  ctx.font = '600 30px ' + FONT;
  ctx.fillText(trunc(o.cta || '扫码就能用', 6), 36, 716);
  ctx.fillStyle = P.secondary;
  ctx.font = '17px ' + FONT;
  ctx.fillText('不用下载 · 打开就能玩 · 免费使用', 36, 754);

  // 17 实心按钮
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.16)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  var btn = ctx.createLinearGradient(36, 788, 36, 856);
  btn.addColorStop(0, P.primary);
  btn.addColorStop(1, P.primaryDark);
  ctx.fillStyle = btn;
  roundRect(ctx, 36, 788, 272, 68, 34);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 22px ' + FONT;
  ctx.textAlign = 'center';
  ctx.fillText(trunc(o.btnText || '长按识别，免费练一练', 11), 172, 831);

  // 18 小程序码白卡（描边 + 投影）与说明（码图调用方画）
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.12)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 354, 712, 160, 160, 16);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = P.border;
  ctx.lineWidth = 2;
  roundRect(ctx, 354, 712, 160, 160, 16);
  ctx.stroke();
  ctx.fillStyle = P.secondary;
  ctx.font = '15px ' + FONT;
  ctx.textAlign = 'center';
  ctx.fillText('长按识别小程序码', 434, 898);
}

/** 云函数取带参码 → 临时 URL（失败 reject） */
function fetchQrUrl(card) {
  return new Promise(function (resolve, reject) {
    var sel = { gradeId: 'g1', termId: 't1', subjectId: 'chinese' };
    try {
      var r = Profile.resolveSelection();
      if (r && r.gradeId) sel = r;
    } catch (e) {}
    wx.cloud.callFunction({
      name: 'getShareCode',
      data: {
        scene: card.qrScene || 'card_other',
        grade: sel.gradeId,
        term: sel.termId,
        subject: sel.subjectId,
        envVersion: currentEnvVersion()
      },
      success: function (res) {
        var r2 = (res && res.result) || {};
        if (!r2.success || !r2.fileID) {
          reject(new Error(r2.error || '小程序码生成失败'));
          return;
        }
        wx.cloud.getTempFileURL({
          fileList: [r2.fileID],
          success: function (ur) {
            var url = ur.fileList && ur.fileList[0] && ur.fileList[0].tempFileURL;
            if (!url) reject(new Error('码图地址获取失败'));
            else resolve(url);
          },
          fail: function (e) { reject(e); }
        });
      },
      fail: function (e) { reject(e); }
    });
  });
}

/**
 * 生成竖版分享卡
 * @param {Object} owner 页面/组件实例（selectorQuery 归属）
 * @param {string} canvasId 离屏画布 id（540×960 视口内透明层）
 * @param {Object} card 见文件头
 * @returns {Promise<string>} tempFilePath（1080×1920）
 */
function draw(owner, canvasId, card) {
  return new Promise(function (resolve, reject) {
    var o = card || {};
    if (!o.qrScene) {
      reject(new Error('share-poster: 缺少 qrScene'));
      return;
    }
    var query = wx.createSelectorQuery().in(owner);
    query.select('#' + canvasId).fields({ node: true, size: true }).exec(function (res) {
      try {
        if (!res || !res[0] || !res[0].node) {
          reject(new Error('share-poster: canvas not found'));
          return;
        }
        var canvas = res[0].node;
        var ctx = canvas.getContext('2d');
        var dpr = 2;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        ctx.scale(dpr, dpr);

        var P = ShareThumb.palette();
        paint(ctx, P, o);

        // 带参码 → 画码 → 导出；任何一步失败 reject（组件统一 toast 复原）
        fetchQrUrl(o).then(function (url) {
          var img = canvas.createImage();
          img.onload = function () {
            ctx.drawImage(img, 370, 728, 128, 128);
            wx.canvasToTempFilePath({
              canvas: canvas,
              x: 0, y: 0, width: W, height: H,
              destWidth: W * dpr, destHeight: H * dpr,
              success: function (r2) { resolve(r2.tempFilePath); },
              fail: function (e) { reject(e); }
            }, owner);
          };
          img.onerror = function () { reject(new Error('码图加载失败')); };
          img.src = url;
        }).catch(reject);
      } catch (e) {
        reject(e);
      }
    });
  });
}

module.exports = { draw: draw };
