/**
 * fx.js — 即时激励反馈工具箱（无网络、无存储依赖）
 * pickText：文案轮换，相邻不重复
 * buzz：答对 light / 完成 medium；答错不震动
 * gradeOf：0-100 分 → 完成分档
 */
var POOL = {
  right: ['你真棒！', '答对了！', '太厉害了！', '就是这样！'],
  wrong: ['没关系，下一题加油', '继续努力', '再想想，你可以的'],
  readRetry: ['再读一遍，你可以的']
};
var last = {};
function pickText(kind) {
  var pool = POOL[kind] || POOL.right;
  if (pool.length === 1) return pool[0];
  var t = pool[Math.floor(Math.random() * pool.length)];
  if (last[kind] === t) t = pool[(pool.indexOf(t) + 1) % pool.length];
  last[kind] = t;
  return t;
}
function buzz(kind) {
  try {
    if (kind === 'right') wx.vibrateShort({ type: 'light' });
    else if (kind === 'complete') wx.vibrateShort({ type: 'medium' });
  } catch (e) {}
}
function gradeOf(score) {
  if (score >= 100) return { stars: 5, level: 'perfect' };
  if (score >= 85) return { stars: 4, level: 'great' };
  if (score >= 70) return { stars: 3, level: 'good' };
  if (score >= 40) return { stars: 2, level: 'try' };
  return { stars: 1, level: 'refocus' };
}
module.exports = { pickText: pickText, buzz: buzz, gradeOf: gradeOf };
