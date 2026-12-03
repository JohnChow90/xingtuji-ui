/**
 * track.js — 事件埋点工具（裂变混合模式）
 *
 * 使用 wx.reportEvent 上报事件（需在微信公众平台「数据」→「事件」中预配置事件ID）。
 * 开发/未配置时降级为 console.log 输出。
 */

function report(name, data) {
  if (typeof wx !== 'undefined' && wx.reportEvent) {
    try {
      wx.reportEvent(name, data || {});
    } catch (e) {
      console.log('[track]', name, data);
    }
  } else {
    console.log('[track]', name, data);
  }
}

// 诗星海进入入口枚举（P0-G §1.1 修订 2026-11-07：+ home_notice 首页上线公告、+ home_entry 首页常驻通栏）
// F3 教训：上报值跑出枚举会污染数据——poetStarEntry 对非法 entry 丢弃不上报
var POET_STAR_ENTRY_ENUM = ['association', 'starry_entry', 'home_notice', 'home_entry', 'poet_map_recite', 'starry_global'];

// ===== 任务 C（2026-11-24）：六节点五段漏斗 evt_recite_funnel =====
// 节点：card_view → card_tap → poem_view → recite_view → recite_pass → sky_arrive（C1 白名单，非法 step 丢弃）
var RECITE_FUNNEL_STEPS = ['card_view', 'card_tap', 'poem_view', 'recite_view', 'recite_pass', 'sky_arrive'];
// 同一 flow_id 内同 step 内存去重（C2-4）；无 flow_id 的 card_view 用会话级键
var _funnelSeen = {};
// C1-7 隐私红线：强制剥离敏感字段（页面误传也拦在出口）
var FUNNEL_SENSITIVE = ['openId', 'openid', 'phone', 'mobile', 'nickName', 'nickname', 'avatar', 'unionId'];

module.exports = {
  /** 任务 C2：诵读漏斗统一封装（页面禁止直接拼 evt_ 字符串）。
   *  payload 必含 step（C1 事件结构）；合并公共字段：from（来源链）/ ver（清单快照版本，Repo 单一来源）/
   *  flow_id（C1-7 card_tap 生成，经页面参数/globalData 传递到星空）。
   *  白名单外 step 直接丢弃并 console.warn（C1-8 防污染）；同 flow 同 step 去重（C2-4）；
   *  敏感字段强制剥离（C1-7）；上报失败不阻塞（report 内部已兜底）。 */
  reciteFunnel: function (step, params) {
    if (RECITE_FUNNEL_STEPS.indexOf(step) < 0) {
      console.warn('[track] reciteFunnel 非法 step，已丢弃:', step);
      return;
    }
    var p = params || {};
    var flow = p.flow_id || '';
    var dedupKey = (flow || '_session_') + ':' + step;
    if (_funnelSeen[dedupKey]) return; // C2-4：同 flow 同 step 内存去重
    _funnelSeen[dedupKey] = true;
    var base = { step: step, from: 'recite_tab', ver: '', flow_id: flow };
    try { base.ver = require('./checklist-repository.js').version() || ''; } catch (e) { /* ver 缺省 */ }
    for (var k in base) { if (p[k] === undefined) p[k] = base[k]; }
    FUNNEL_SENSITIVE.forEach(function (s) { if (s in p) delete p[s]; });
    report('evt_recite_funnel', p);
  },
  /** 测试注入口：清空漏斗去重（C4 单测逐 step 断言用） */
  _resetFunnelForTest: function () { _funnelSeen = {}; },
  /** R6-D：UI 变体分流上报（onLaunch 一次；ui_variant=new/classic，source=explicit 前缀或 default 前缀，env=develop/trial/release） */
  uiVariant: function (params) {
    report('evt_ui_variant', params);
  },

  /** R6-D：学习策略版本上报（onLaunch 一次；learning_policy_version=review-planner POLICY.policyVersion） */
  learningPolicy: function (params) {
    report('evt_learning_policy', params);
  },
  /** 进入里程碑过渡页 */
  milestoneShow: function (params) {
    report('evt_milestone_show', params);
  },

  /** 进入解锁引导页 */
  unlockPageShow: function (params) {
    report('evt_unlock_page_show', params);
  },

  /** 点击分享按钮 */
  shareClick: function (params) {
    report('evt_share_click', params);
  },

  /** 分享成功（唤起好友选择器） */
  shareSuccess: function (params) {
    report('evt_share_success', params);
  },

  /** 试学奖励发放成功 */
  shareTrialGrant: function (params) {
    report('evt_share_trial_grant', params);
  },

  /** 好友首次进入验证成功 */
  inviteVerified: function (params) {
    report('evt_invite_verified', params);
  },

  /** 完整阶梯解锁（客户端刷新到新状态时） */
  unlockFull: function (params) {
    report('evt_unlock_full', params);
  },

  /** 解锁成功（兼容旧事件） */
  unlockSuccess: function (params) {
    report('evt_unlock_success', params);
  },

  /** 被邀请者进入小程序 */
  inviteeEnter: function (params) {
    report('evt_invitee_enter', params);
  },

  /** 进入单元课程列表页 */
  unitDetailView: function (params) {
    report('evt_unit_detail_view', params);
  },

  /** 从单元课程列表页选课 */
  lessonPickFromUnit: function (params) {
    report('evt_lesson_pick_from_unit', params);
  },

  /** 课程完成 */
  lessonComplete: function (params) {
    report('evt_lesson_complete', params);
  },

  /** 老用户检测（老用户豁免机制触发） */
  legacyDetected: function (params) {
    report('evt_legacy_detected', params);
  },

  /** 主题切换（固定事件 ID + 属性 from / to / source，后台可穷举配置） */
  themeSwitch: function (fromId, toId, source) {
    report('evt_theme_switch', { from: fromId, to: toId, source: source || '' });
  },

  /** 主题解锁流程开始（点击未解锁主题弹确认框；固定事件 ID + 属性 theme_id） */
  themeUnlockStart: function (themeId) {
    report('evt_theme_unlock_start', { theme_id: themeId });
  },

  /** 主题解锁成功（固定事件 ID + 属性 theme_id） */
  themeUnlockSuccess: function (themeId) {
    report('evt_theme_unlock_success', { theme_id: themeId });
  },

  /** 建档完成（适龄建档 P1-A） */
  profileCreated: function (params) {
    report('evt_profile_created', params);
  },

  /** 家长切换年级（学习档案，二次确认后） */
  gradeSwitch: function (params) {
    report('evt_grade_switch', params);
  },

  /** 保存出生年月（学习档案） */
  birthdaySet: function (params) {
    report('evt_birthday_set', params);
  },

  /** 建档/设置页挑选免费主题 */
  themePicked: function (params) {
    report('evt_theme_picked', params);
  },

  /** 浏览非适龄册（计量归属验证） */
  offGradeBrowse: function (params) {
    report('evt_off_grade_browse', params);
  },

  /** 闯关练习通用事件（0-5）：name 取 practice_level_start / practice_level_end /
   *  practice_pass_use / practice_invite / practice_purchase / practice_entry_show */
  practiceEvent: function (name, params) {
    // 全部带 from 参数（idiom / feihua / zi / bundle / entry）
    report('evt_' + name, params || {});
  },

  /** 家长中心：六档区间切换（range: today/week/month/quarter/term/year） */
  parentRangeSwitch: function (params) {
    report('evt_parent_range_switch', params);
  },

  /** 家长中心：空状态引导按钮（range + empty_type: all/period） */
  parentEmptyCta: function (params) {
    report('evt_parent_empty_cta', params);
  },

  /** 已停用：直连改造后不再调用（保留备回滚）。原全局分享双出口：分享面板打开（scene） */
  shareSheetOpen: function (params) {
    report('evt_share_sheet_open', params);
  },

  /** 已停用：直连改造后不再调用（保留备回滚）。原全局分享双出口：面板内渠道点击（channel: chat/poster） */
  shareChannelClick: function (params) {
    report('evt_share_channel_click', params);
  },

  /** 全局分享双出口：竖版卡生成（ok: 1/0） */
  shareCardGen: function (params) {
    report('evt_share_card_gen', params);
  },

  /** 已停用：直连改造后不再调用（保留备回滚）。原全局分享双出口：竖版卡动作（action: save/moments） */
  shareCardAction: function (params) {
    report('evt_share_card_action', params);
  },

  /** 双出口直连改造：原生图片分享面板唤起成功/失败（ok: 1/0） */
  sharePanelOpen: function (params) {
    report('evt_share_panel_open', params);
  },

  /** 权益中心：进入（from=入口来源，当前为 me） */
  benefitsEnter: function (from) {
    report('evt_benefits_enter', { from: from || '' });
  },

  /** 权益中心：点击条目（item=条目ID，state: owned/locked） */
  benefitsItemClick: function (item, state) {
    report('evt_benefits_item_click', { item: item, state: state });
  },

  /** D3 付费墙：曝光（entry=home_focus/poem_intro/recite/checklist，term=学期键 gX/tY；D4 漏斗分母） */
  paywallView: function (entry, term) {
    report('evt_paywall_view', { entry: entry || '', term: term || '' });
  },

  /** D3 付费墙：购买按钮点击（下单/支付成功复用现有 pay 事件链，D4 单细化核对） */
  paywallBuyTap: function (entry, term) {
    report('evt_paywall_buy_tap', { entry: entry || '', term: term || '' });
  },

  /** 加桌引导：展示（from=classic/feihua/idiom/zi/unknown，shown_count=本次展示后累计次数，added_known=已加桌识别是否成功 1/0） */
  addTipShow: function (params) {
    report('evt_add_tip_show', params || {});
  },

  /** 加桌引导：点主按钮「知道了」（from/shown_count） */
  addTipAck: function (params) {
    report('evt_add_tip_ack', params || {});
  },

  /** 加桌引导：点次按钮「以后再说」或点遮罩（from/shown_count） */
  addTipDismiss: function (params) {
    report('evt_add_tip_dismiss', params || {});
  },

  /** 跟读月卡：引导弹窗展示（source: quota=额度用完/entry=额度条点击） */
  reciteMonthGuideShow: function (source) {
    report('evt_recite_month_guide_show', { source: source || '' });
  },

  /** 跟读月卡：点「开通月卡」（进入支付前；source 同上） */
  reciteMonthClick: function (source) {
    report('evt_recite_month_click', { source: source || '' });
  },

  /** 跟读月卡：支付结果（result: success/cancel/fail；reason 透传后端） */
  reciteMonthResult: function (source, result, reason) {
    report('evt_recite_month_result', { source: source || '', result: result || '', reason: reason || '' });
  },

  /** 订阅授权：通用上报（B1 埋点复用：evt_subscribe_ask / evt_subscribe_result） */
  report: report,

  // ===== 课内练习聚合（第一轮漏斗）=====

  /** 中枢任务首次可渲染：source / primary_mode / wrong_count / book_key */
  practiceHubView: function (params) {
    report('evt_practice_hub_view', params || {});
  },

  /** 点击默认任务或快捷方式：source / mode / reason / unit_index / lesson_id */
  practiceHubStart: function (params) {
    report('evt_practice_hub_start', params || {});
  },

  /** 从任务返回中枢：mode / completed / duration_bucket */
  practiceHubReturn: function (params) {
    report('evt_practice_hub_return', params || {});
  },

  /** 听写提交小结：from_hub / total / wrong_count / book_key / unit_id */
  dictationComplete: function (params) {
    report('evt_dictation_complete', params || {});
  },

  /** 中枢模式页签切换：from_mode / to_mode / book_key（切换不算任务开始） */
  practiceHubModeSwitch: function (params) {
    report('evt_practice_hub_mode_switch', params || {});
  },

  /** 中枢面板选中具体条目（课文/字表/关卡/错题）：mode / unit_id / range_key / level_no */
  practiceHubItemStart: function (params) {
    report('evt_practice_hub_item_start', params || {});
  },

  // ===== 诗星海（P1 · P0-G §1.1 命名，17 事件；公共字段 scene/ver/src/ab 统一合并）=====

  /** 诗星海埋点通用上报（ver = 内容版本，随 data/courses.json version 更新） */
  poetstar: function (name, params) {
    // F4 整改：ver 单一来源 = poetstar-service CONTENT_VERSION（与 data/courses.json 同步），此处不再各写一份
    var Service = require('./poetstar-service.js');
    var base = { scene: 'sea', ver: Service.CONTENT_VERSION, src: 'ext', ab: 'base' };
    var p = params || {};
    for (var k in base) { if (p[k] === undefined) p[k] = base[k]; }
    report('evt_' + name, p);
  },

  /** 进入诗星海（P0-G §1.1 修订：entry: association|starry_entry|home_notice|home_entry|poet_map_recite|starry_global + from_poem_id；
   *  星空入口由 starry-sky.js 触发，联想入口由 poetstar onLoad 补发，首页公告/通栏由 home.js 触发，
   *  starry_global = 星空 tab 全景星图入口（1.14.0：星空 tab 直达全局知识星图）；
   *  entry 出现且非法 → 丢弃不上报（F3 教训：跑出枚举会污染数据） */
  poetStarEntry: function (params) {
    var p = params || {};
    if (p.entry !== undefined && POET_STAR_ENTRY_ENUM.indexOf(p.entry) < 0) {
      console.warn('[track] poet_star_entry 非法 entry，已丢弃:', p.entry);
      return;
    }
    module.exports.poetstar('poet_star_entry', p);
  },
  /** 首页「诗星海上线」公告曝光（P2 发版公告；曝光是转化率分母，与 poet_star_entry 点击分开；
   *  ⚠️ 新事件需在微信公众平台「数据→事件」配置 poetstar_notice_show 后才有数据 */
  poetstarNoticeShow: function () {
    module.exports.poetstar('poetstar_notice_show', {});
  },
  /** 星系页曝光（首屏，poet_id） */
  poetStarView: function (params) {
    module.exports.poetstar('poet_star_view', params);
  },
  /** 行星曝光/点开（poet_id / poem_id / tier） */
  poetPlanetView: function (params) {
    module.exports.poetstar('poet_planet_view', params);
  },
  /** 诗学习开始（poet_id / poem_id） */
  poetPoemStart: function (params) {
    module.exports.poetstar('poet_poem_start', params);
  },
  /** 诗学习完成（poet_id / poem_id） */
  poetPoemComplete: function (params) {
    module.exports.poetstar('poet_poem_complete', params);
  },
  /** 听读完成（2026-11-16 完成口径迁移：朗读听完只记听读事件，不再计完成——完成唯一出口=背诵通过） */
  poetPoemListen: function (params) {
    module.exports.poetstar('poet_poem_listen', params);
  },
  /** 联想模块曝光（完成页，from_poem_id） */
  poetAssociationShow: function (params) {
    module.exports.poetstar('poet_association_show', params);
  },
  /** 联想模块点击（from_poem_id → poet_id） */
  poetAssociationClick: function (params) {
    module.exports.poetstar('poet_association_click', params);
  },
  /** 诗人星图曝光（轻量诗人星图 2026-11-12：source: lesson|classic|sky；poet_id / from_poem_id） */
  poetMapShow: function (params) {
    module.exports.poetstar('poet_map_show', params);
  },
  /** 背诵开始（poem_id / segment） */
  recitationStart: function (params) {
    module.exports.poetstar('recitation_start', params);
  },
  /** 背诵提交（poem_id / asr_len / duration_bucket） */
  recitationSubmit: function (params) {
    module.exports.poetstar('recitation_submit', params);
  },
  /** 候选字确认（poem_id / tip_type: homophone|variant|rare|polyphone，取值映射见 recite.js TIP_TYPE_MAP） */
  recitationCandidateConfirm: function (params) {
    module.exports.poetstar('recitation_candidate_confirm', params);
  },
  /** 原声回放（poem_id / play_completed） */
  recitationPlayback: function (params) {
    module.exports.poetstar('recitation_playback', params);
  },
  /** 背诵通过（poem_id / score） */
  recitationPass: function (params) {
    module.exports.poetstar('recitation_pass', params);
  },
  /** 背诵重录（poem_id / reason） */
  recitationRetry: function (params) {
    module.exports.poetstar('recitation_retry', params);
  },
  /** 星卡升级（from_level / to_level / source: semester|route / ref_id） */
  cardLevelUp: function (params) {
    module.exports.poetstar('card_level_up', params);
  },
  /** 星卡失败态（C3：poet_id / scene: child|sea / fail_stage: detail|progress|exception / code） */
  cardError: function (params) {
    module.exports.poetstar('card_error', params);
  },
  /** 航线进入（route_id） */
  routeEnter: function (params) {
    module.exports.poetstar('route_enter', params);
  },
  /** 航线完成（route_id） */
  routeComplete: function (params) {
    module.exports.poetstar('route_complete', params);
  },
  /** 航线礼包展示（route_id） */
  routePackShow: function (params) {
    module.exports.poetstar('route_pack_show', params);
  },

  // ===== P2-G 埋点扩展（多诗人切换 / 星座 / 星卡册 / 航线 / 回访）=====

  /** P2-G 新增事件清单（可枚举；事件 ID 与 P0-G 命名一致，均带 evt_ 前缀） */
  P2G_EVENTS: [
    'poet_switch', 'constellation_view', 'card_view',
    'route_progress', 'route_share', 'return_d1', 'return_d7'
  ],

  /** P2 收口事件清单（C3；与 P2-G 已验收清单分开维护，不改变其口径） */
  CLOSURE_EVENTS: [
    'card_error'
  ],

  /** P2 指标事件清单（第二首完成率；与 P2-G / C3 清单分开维护） */
  SECOND_POEM_EVENTS: ['poet_second_poem'],

  /** 多诗人切换（poet_id 目标 / from_poet_id 来源 / source: relation|constellation|band） */
  poetSwitch: function (params) {
    module.exports.poetstar('poet_switch', params);
  },

  /** 星座筛选选中（constellation_id / poet_id；取消筛选不报） */
  constellationView: function (params) {
    module.exports.poetstar('constellation_view', params);
  },

  /** 星卡查看（poet_id；进入星卡页时报一次） */
  cardView: function (params) {
    module.exports.poetstar('card_view', params);
  },

  /** 航线进度变化（route_id / mastered / total / completed；进度签名不变不报） */
  routeProgress: function (params) {
    module.exports.poetstar('route_progress', params);
  },

  /** 航线分享（route_id；分享入口唤起时报） */
  routeShare: function (params) {
    module.exports.poetstar('route_share', params);
  },

  /** 次日回访（day_index：距首次进入诗星海的自然日差） */
  returnD1: function (params) {
    module.exports.poetstar('return_d1', params);
  },

  /** 7 日回访（day_index：距首次进入诗星海的自然日差） */
  returnD7: function (params) {
    module.exports.poetstar('return_d7', params);
  },

  /** 同诗人第二首完成（P2 指标：学完第一首后 72h 内完成同诗人第二首；端上判定后上报一次） */
  poetSecondPoem: function (params) {
    module.exports.poetstar('poet_second_poem', params);
  }
};
