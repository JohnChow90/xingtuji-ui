/**
 * components/practice-book-switcher — 课内练习中枢·统一册选择器
 *
 * 12 册短标签（一上/一下/…/六上/六下）4 列网格，当前册橙色选中。
 * 只负责「切换查看上下文」：点选触发 select 事件，由页面决定如何重载面板；
 * 本组件不读写档案、不拉数据。
 */
var BOOK_ORDER = (function () {
  var arr = [];
  var grades = ['一', '二', '三', '四', '五', '六'];
  grades.forEach(function (g) {
    arr.push(g + '年级上册');
    arr.push(g + '年级下册');
  });
  return arr;
})();

/** 册名短标签（「一年级上册」→「一上」；非标准名原样返回） */
function shortLabel(name) {
  var m = /^(一|二|三|四|五|六)年级(上|下)册$/.exec(String(name || ''));
  return m ? m[1] + m[2] : String(name || '');
}

Component({
  properties: {
    books: { type: Array, value: [] },   // [{ gradeId, name }]
    current: { type: String, value: '' } // 当前查看册 gradeId
  },

  data: {
    items: []
  },

  observers: {
    books: function (books) {
      var items = (books || []).map(function (b) {
        var at = BOOK_ORDER.indexOf(b.name);
        return {
          gradeId: b.gradeId,
          name: b.name,
          label: shortLabel(b.name),
          rank: at >= 0 ? at : 99
        };
      });
      items.sort(function (a, b) { return a.rank - b.rank; });
      this.setData({ items: items });
    }
  },

  methods: {
    onTap: function (e) {
      var gradeId = e.currentTarget.dataset.id;
      if (!gradeId || gradeId === this.data.current) return;
      this.triggerEvent('select', { gradeId: gradeId });
    }
  }
});
