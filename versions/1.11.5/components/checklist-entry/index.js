/**
 * components/checklist-entry/index.js — 课标必背清单入口卡片（C5-1/C5-3）
 *
 * 解耦口径：独立组件，任何页面 usingComponents 引用即可，不写死位置；
 * 跳转：wxml 根节点 <navigator> 直达分包页（SEO C1-2 链接图谱；A5 修正路径
 *   完整路径 /packages/checklist/checklist?from=recite——此前多拼一段 /checklist 导致真机 banner 跳转失败），
 *   页面通过 ?from= 识别来源埋点。
 * 进度口径：Core 本地掌握（与背诵链路/课本桥接同源）；清单走统一数据源层
 * checklist-repository（A4 清单云化：云端换版 → subscribe 通知 → 总数原地刷新）。
 */
var Core = require('../../utils/poetstar-core.js');
var Repo = require('../../utils/checklist-repository.js');

Component({
  options: { styleIsolation: 'apply-shared' }, // 黏土图标 ci-* 来自 app.wxss 全局体系（2026-11-15 图标收口）
  data: {
    totalReady: 0,
    totalMastered: 0
  },

  lifetimes: {
    attached: function () {
      this.render();
      // A4-7：云端快照换版 → 原地刷新总数（组件常驻 tab 页，订阅退随 detached）
      this._unsub = Repo.subscribe(function () { this.render(); }.bind(this));
    },
    detached: function () {
      if (this._unsub) { this._unsub(); this._unsub = null; }
    }
  },

  methods: {
    render: function () {
      var snap = Repo.getSnapshot();
      var mastered = 0;
      try {
        var store = Core.createClientStore();
        var map = {};
        (store.getProgressByUser('local') || []).forEach(function (p) {
          if (p && p.mastered === true) map[p.poemId] = true;
        });
        (snap.items || []).forEach(function (it) {
          if (it.poemId && map[it.poemId]) mastered++;
        });
      } catch (e) { /* 进度读取失败显示 0，不白屏 */ }
      this.setData({ totalReady: (snap.counts && snap.counts.ready) || 0, totalMastered: mastered });
    }
    // SEO C1-2：跳转改由 wxml 根节点 <navigator> 承担（单一导航入口，原 onTap+wx.navigateTo 移除）
  }
});
