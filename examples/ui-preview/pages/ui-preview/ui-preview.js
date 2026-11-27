// ui-preview — 星图记 UI 组件预览（示例工程版）
//
// 改编自源仓库 pages/ui-preview（v1.11.5, ref 4e85c27）：
// 去掉业务门禁与 learning-store 依赖，全部数据为 mock，仅用于展示组件渲染。
// 覆盖 12 个零业务依赖组件；5 个业务依赖组件见根 README 与 docs/COMPONENTS.md。
Page({
  data: {
    allowed: true,
    // app-button
    btnRows: [
      { title: 'primary · 暖橙底白字', type: 'primary', text: '开始学习' },
      { title: 'secondary', type: 'secondary', text: '再练一次' },
      { title: 'danger · 白字 5.4:1', type: 'danger', text: '删除' },
      { title: 'text', type: 'text', text: '换一首诗' }
    ],
    // task-card 四态 + hero
    taskIdle: { title: '课内练习 · 古诗《夜宿山寺》', subText: '约 5 分钟 · 完成点亮一颗星', cta: '开始学习', state: 'idle', mode: 'lesson' },
    taskDoing: { title: '课内练习 · 古诗《夜宿山寺》', subText: '已完成 3/8 题', cta: '继续学习', state: 'doing', mode: 'lesson', progress: 40 },
    taskDone: { title: '今日任务已完成', subText: '《夜宿山寺》· 正确率 90%', cta: '再练一次', state: 'done', mode: 'lesson' },
    taskReview: { title: '复习 · 《夜宿山寺》', subText: '轻量问答两题 · 3 天前学的', cta: '开始复习', state: 'idle', mode: 'review' },
    taskHero: { title: '课内练习 · 古诗《夜宿山寺》', subText: '约 5 分钟 · 完成点亮一颗星', cta: '开始学习', state: 'idle', mode: 'lesson', barTitle: '本册进度', barNow: 9, barTotal: 27, progress: 33 },
    // entry-card 四色
    entries: [
      { title: '诵读', sub: '跟着课本读古诗', chip: '继续进行', icon: 'ci-book-open', clay: 'ci-book-open', skin: 'mint', state: 'normal' },
      { title: '星空', sub: '今晚的星图缺 2 颗星', chip: '还差 2 颗', icon: 'ci-star', clay: 'clay-moon', skin: 'sky', state: 'normal' },
      { title: '识字闯关', sub: '拼一拼字块', chip: '第 6 关', icon: 'ci-zi', clay: 'ci-zi', skin: 'gold', state: 'normal' },
      { title: '课表', sub: '这学期要学的', chip: '二上 · 12 单元', icon: 'ci-calendar', clay: 'ci-calendar', skin: 'coral', state: 'normal' },
      { title: '课表（禁用）', sub: '离线不可用', icon: 'ci-calendar', clay: 'ci-calendar', skin: 'coral', state: 'disabled' },
      { title: '识字闯关（锁态）', sub: '选好年级后解锁', icon: 'ci-zi', clay: 'ci-zi', skin: 'gold', state: 'locked' }
    ],
    // adv-entry（D2 v2.2）
    advs: [
      { title: '飞花令', sub: '接住飘下来的诗句', icon: 'ci-flower', clay: 'ci-flower', state: 'normal' },
      { title: '成语接龙', sub: '一条龙接到底', icon: 'ci-chain', clay: 'ci-chain', state: 'normal' },
      { title: '飞花令（锁）', sub: '学完第一课解锁', icon: 'ci-flower', clay: 'ci-flower', state: 'locked' }
    ],
    // star-progress 打卡日历三态（D3 v2.2）
    weeks: [
      { key: 'zero', title: '本周打卡', streak: 0, tip: '还没有打卡 · 今晚点亮第一天', days: [
        { label: '一', state: 'off' }, { label: '二', state: 'off' }, { label: '三', state: 'off' }, { label: '四', state: 'off' },
        { label: '五', state: 'off' }, { label: '六', state: 'off' }, { label: '日', state: 'off' }
      ] },
      { key: 'part', title: '本周打卡', streak: 5, tip: '再坚持 2 天点亮「小行星」', days: [
        { label: '一', state: 'done' }, { label: '二', state: 'done' }, { label: '三', state: 'done' }, { label: '四', state: 'done' },
        { label: '五', state: 'done' }, { label: '六', state: 'today' }, { label: '日', state: 'off' }
      ] },
      { key: 'full', title: '本周打卡', streak: 6, tip: '今天点亮了一颗星 · 下次复习：3 天后', days: [
        { label: '一', state: 'done' }, { label: '二', state: 'done' }, { label: '三', state: 'done' }, { label: '四', state: 'done' },
        { label: '五', state: 'done' }, { label: '六', state: 'done' }, { label: '日', state: 'off' }
      ] }
    ],
    // option-card 五态
    options: [
      { key: 'A', text: '手可摘星辰（默认）', state: 'default' },
      { key: 'B', text: '不敢高声语（选中）', state: 'selected' },
      { key: 'C', text: '恐惊天上人（正确）', state: 'correct' },
      { key: 'D', text: '天上白玉京（错误）', state: 'wrong' },
      { key: 'E', text: '已提交（禁用）', state: 'disabled' }
    ],
    // feedback-panel 四态 + deep
    fbs: [
      { type: 'correct', title: '答对了', text: '「危楼高百尺」的下一句是「手可摘星辰」。摘，是伸手去取的意思。' },
      { type: 'wrong', title: '差一点点', text: '下一句是「手可摘星辰」。再试一次，你可以的。', retryText: '再试一次' },
      { type: 'hint', title: '小提示', text: '先想一想「楼有百尺高」，人站在最高处够得到什么？' },
      { type: 'loading', title: '正在批改', text: '不阻塞已答选项，批改完成后自动展开结果。' },
      { type: 'deep', title: '答对了，星星正在发光', text: '下一句是「手可摘星辰」。氛围归 11-06，解析结构归 v2。' }
    ],
    // empty-state 四态
    empties: [
      { type: 'empty', title: '还没有内容', desc: '完成第一课就会出现在这里', icon: 'ci-star-simple', clay: 'ci-star' },
      { type: 'offline', title: '网络开小差了', desc: '学习数据都存在本机，放心', icon: 'ci-alert', clay: 'ci-alert', actionText: '重试' },
      { type: 'error', title: '出了点小问题', desc: '稍后再来看看吧', icon: 'ci-alert', clay: 'ci-alert' },
      { type: 'retryable', title: '同步没完成', desc: '点一下再试一次', icon: 'ci-alert', clay: 'ci-alert', actionText: '重新同步' }
    ],
    // reward-overlay
    rewardShow: false,
    reward: { show: false, type: 'complete', title: '今日任务完成', subText: '正确率 90% · 获得四颗星', stars: 4, ctaText: '收下星光' },
    // bottom-sheet
    sheetShow: false,
    sheet: { show: false, title: '《夜宿山寺》· 唐 · 李白' }
  },

  // —— 交互演示 ——
  onRewardOpen: function () { this.setData({ 'reward.show': true, rewardShow: true }); },
  onRewardClose: function () { this.setData({ 'reward.show': false, rewardShow: false }); },
  onSheetOpen: function () { this.setData({ 'sheet.show': true, sheetShow: true }); },
  onSheetClose: function () { this.setData({ 'sheet.show': false, sheetShow: false }); },
  onDemoTap: function () { wx.showToast({ title: '演示：bindtap 已触发', icon: 'none' }); },
  onDemoRetry: function () { wx.showToast({ title: '演示：重试已触发', icon: 'none' }); }
});
