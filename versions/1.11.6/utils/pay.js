/**
 * pay.js — 微信豆虚拟支付适配层（道具直购 short_series_goods）
 *
 * 流程：
 *   1. 补单检查：上次「支付成功但记账失败/进程被杀」的同商品订单，先幂等补记账（不二次扣费）
 *   2. wx.login 取 code → xpay 云函数 getPayParams（服务端生成双签名，密钥不进前端）
 *   3. wx.requestVirtualPayment 拉起支付
 *   4. 支付成功 → 业务云函数 purchase（服务端真实查单 + 金额校验 + 幂等记账）
 *
 * 补单机制：拉起支付前把 {outTradeNo, productType, productId} 写入本地存储 pendingXpayOrder，
 * 支付+记账全部成功后清除；若中途微信退出/断网，下次购买同商品时自动用旧订单号补记账。
 *
 * 【P0-1 防双花（2026-10-03 加固）】补单判定只认"服务端明确未支付"：
 * 服务端购买接口失败返回统一机器码 code——
 *   NOT_PAID      真实查单确认"未支付"（唯一允许清 pending、走新支付的语义）
 *   VERIFY_FAILED 订单存在但校验未通过（金额/商品/查单延迟等）
 *   INFRA         云函数内部/数据库/网关等基础设施错误（如集合缺失）
 * VERIFY_FAILED / INFRA / 网络失败 / 未知错误 → 一律保留 pending、阻止再次支付，
 * 提示「支付确认中」（reason 'pending_sync'），下次购买同商品时自动重新检查补单。
 *
 * 约定：支付调用、回调、记账全部封装在本文件，业务层不直接调微信支付接口；
 * 失败/取消均 resolve（不 reject），调用方按 result.ok / result.reason 判断。
 */

var CONFIG = {
  // 虚拟支付已开通（沙箱/现网由 xpay 云函数环境变量 XPAY_ENV 控制）
  virtualPayEnabled: true
};

// ===== 付费冻结总开关（P1 收费大调：已解除冻结，恢复正常购买路径） =====
// 如需再次全局冻结付费（如应急下架），把 PAY_FROZEN 改回 true：
// 页面将一律不展示金额、点击购买/解锁统一提示「开发中，敬请期待」，
// 不拉起支付面板、不写本地拥有状态、不调云端 purchase。
// 已购用户权益不受影响。
var PAY_FROZEN = false;
var FROZEN_TIP = '开发中，敬请期待';

/** 付费是否处于冻结期（页面在购买入口处检查） */
function isFrozen() {
  return PAY_FROZEN;
}

/** 冻结提示（统一文案） */
function frozenTip() {
  try { wx.showToast({ title: FROZEN_TIP, icon: 'none', duration: 2000 }); } catch (e) {}
}

// 本地待补单标记存储键
var PENDING_ORDER_KEY = 'pendingXpayOrder';

// 微信虚拟支付 errno → 用户可读文案（N6：错误码不再吞成"支付没有完成"）
var PAY_ERRNO_TEXT = {
  '-15014': '道具刚上架，稍后 10 分钟再试',
  '-15010': '道具未发布',
  '-15013': '价格不符',
  '-15005': '签名异常，请更新小程序后重试',
  '-15006': '签名异常，请更新小程序后重试'
};

/** 从 errMsg 中提取 errno 并翻译成用户文案（无匹配返回空串） */
function mapPayErrnoText(errMsg) {
  var m = /errno\s*(-?\d+)/.exec(String(errMsg || ''));
  return m ? (PAY_ERRNO_TEXT[m[1]] || '') : '';
}

// 商品类型 → 对应云函数（purchase action 统一记账）；practice 复用 theme 的查单→写拥有状态结构；
// recite（跟读月卡）同样复用 theme 云函数（reciteProMonthExpireAt 续期记账域）
var PRODUCT_CLOUD_FUNCTION = {
  theme: 'theme',
  camp: 'camp',
  material: 'materials',
  practice: 'theme',
  recite: 'theme',
  // 诗词解锁（D3 付费墙）：复用 theme 云函数 poem 记账域（poemTerms 学期集合）
  poem: 'theme',
  voice: 'voice'
};

// 跟读月卡商品（P1 收费大调）：价格真源在云端 theme/recite-entitlement.js（199 豆 = ¥19.9）
var RECITE_MONTH = {
  productId: 'recite_pro_month',
  priceBeans: 199,
  priceYuan: 19.9,
  days: 30
};

// 星图记诗词解锁（D3 付费墙 2026-11-20）：29 元/学期，内容对齐非时间制
// ⚠️ 价格唯一真源：与云端 theme 云函数 POEM_PRICES.poem_all 严格一致，改动两处同步
var POEM_ALL = {
  productId: 'poem_all',
  priceBeans: 290,
  priceYuan: 29
};

/** 虚拟支付是否可用 */
function isEnabled() {
  return CONFIG.virtualPayEnabled === true;
}

/** 清除本地待补单标记 */
function clearPendingOrder() {
  try { wx.removeStorageSync(PENDING_ORDER_KEY); } catch (e) { }
}

/** 读取本地待补单标记（仅同商品复用） */
function readPendingOrder(productId) {
  try {
    var pending = wx.getStorageSync(PENDING_ORDER_KEY);
    if (pending && pending.outTradeNo && pending.productId === productId) {
      return pending;
    }
  } catch (e) { }
  return null;
}

/**
 * 通用虚拟支付请求（所有付费商品共用）
 *
 * @param {string} productType 商品类型：theme / camp / material
 * @param {string} productId   商品ID（如 tianshui / poem21_v1 / g1_chinese）
 * @param {number} priceBeans  价格（微信豆，1元=10豆）
 * @param {object} [extra]     可选业务参数（D3：{ termKey } 随订单透传给云端记账域，并进待补单标记供补单复用）
 * @returns {Promise<{ok:boolean, orderId?:string, reason?:string}>}
 *   reason: not_enabled / invalid_* / cancelled / pay_failed / cloud_error_paid /
 *           verify_failed / pending_sync / login_failed / get_params_failed / xpay_not_configured
 */
function requestPayment(productType, productId, priceBeans, extra) {
  extra = extra || {};
  return new Promise(function (resolve) {
    // ===== 开关 + 参数校验（fail-fast，无需任何确认窗）=====
    if (!CONFIG.virtualPayEnabled) {
      resolve({ ok: false, reason: 'not_enabled' });
      return;
    }
    if (!productType || !PRODUCT_CLOUD_FUNCTION[productType]) {
      resolve({ ok: false, reason: 'invalid_product_type' });
      return;
    }
    if (!productId) {
      resolve({ ok: false, reason: 'invalid_product_id' });
      return;
    }
    if (!priceBeans || priceBeans <= 0) {
      resolve({ ok: false, reason: 'invalid_price' });
      return;
    }

    // ===== 1. 补单检查（先于 A2 门禁）：补单不扣费，不该被「真实扣款」确认窗拦住 =====
    // 复核修复（2026-11-23，问题#3）：旧实现把 A2 门禁放在补单检查之前，体验版下已付款订单的
    // 补记账会被「真实扣款 ¥29」确认窗误导性阻塞——用户取消则永不发货。补单是幂等无扣费的，
    // 故先跑补单；只有「确实要发起一笔新支付」时才走 A2 门禁。
    var pending = readPendingOrder(productId);
    if (pending) {
      // 老待补单标记可能没有 productType 字段：按 productId 前缀兜底
      var pendingType = pending.productType || (String(productId).indexOf('practice_') === 0 ? 'practice' : productType);
      // termKey 取补单标记里的（购买当时的学期），缺省回落本次参数
      var pendingTermKey = pending.termKey || extra.termKey || '';
      reconcilePendingOrder(pendingType, productId, pending.outTradeNo, pendingTermKey, function (backfilled, blockCode) {
        if (backfilled === 'cloud_error') {
          // P0-1：旧订单状态无法确认为"未支付"（校验未通过/基础设施故障/网络失败/旧版无 code）：
          // 保留 pending、阻止再次支付（防双花），提示稍后重试；blockCode 透传给页面展示
          resolve({ ok: false, reason: 'pending_sync', code: blockCode || '' });
          return;
        }
        if (backfilled === true) {
          // 旧订单已支付/已拥有：补记账完成直接解锁，不再拉起支付（不二次扣费）
          resolve({ ok: true, orderId: pending.outTradeNo });
          return;
        }
        // 旧订单未支付（服务端明确 NOT_PAID）：已清除旧单，接下来是真实新支付 → 走 A2 门禁
        gateAndStartNewPayment(productType, productId, priceBeans, extra, resolve);
      });
      return;
    }

    // ===== 2. 无补单 → 真实新支付 → 走 A2 门禁 =====
    gateAndStartNewPayment(productType, productId, priceBeans, extra, resolve);
  });
}

/**
 * A2 门禁 + 发起新支付（仅在「即将发起一笔真实扣款」时调用）。
 * 体验版/开发版（envVersion !== 'release'）拉起支付前弹二次确认，取消→不下单不拉面板；
 * 正式版/读取异常 → 直接放行（不误伤正式版）。门禁只防「真实扣款」，补单（已付订单的幂等记账）不走这里。
 *
 * @param {number} priceBeans 价格（用于防呆文案动态展示真实金额，复核修复问题#2）
 * @param {object} extra 业务参数（D3：{ termKey }）
 * @param {function} resolve Promise resolve（由 requestPayment 透传）
 */
function gateAndStartNewPayment(productType, productId, priceBeans, extra, resolve) {
  var envVersion = '';
  try {
    var accountInfo = wx.getAccountInfoSync();
    envVersion = (accountInfo && accountInfo.miniProgram && accountInfo.miniProgram.envVersion) || '';
  } catch (e) { envVersion = ''; }

  if (envVersion && envVersion !== 'release') {
    // 动态金额：priceBeans/10（1元=10豆）；与真实支付面板金额一致，避免硬编码 ¥29 对其它商品误报
    var priceYuan = priceBeans / 10;
    // 复核修复（问题#4）：清掉调用方可能残留的「支付中…」loading，避免遮罩叠在测试确认窗之上
    // （camp/materials 在调起支付前 showLoading；hideLoading 无 loading 时为空操作，对其它入口安全）
    try { wx.hideLoading(); } catch (eHide) {}
    wx.showModal({
      title: '测试支付确认',
      content: '本次为真实扣款测试（¥' + priceYuan + '），确认继续？',
      confirmText: '确认支付',
      cancelText: '取消',
      success: function (m) {
        if (m && m.confirm) {
          startNewPayment(productType, productId, priceBeans, resolve, extra.termKey || '');
        } else {
          // 复用既有 cancelled 语义（所有调用方均静默处理用户取消）；testGate 标记供日志区分
          resolve({ ok: false, reason: 'cancelled', testGate: true });
        }
      },
      fail: function () {
        // showModal 极端异常：按取消处理（不拉支付，防呆优先）
        resolve({ ok: false, reason: 'cancelled', testGate: true });
      }
    });
    return;
  }

  // 正式版 / envVersion 读取异常：直接放行（不拦截，避免误伤正式版）
  startNewPayment(productType, productId, priceBeans, resolve, extra.termKey || '');
}

/**
 * 用旧订单号调业务云函数 purchase 做幂等补记账
 * @returns callback(true)=已支付/已拥有补记账完成；callback(false)=服务端明确未支付（NOT_PAID）可重新支付；
 *          callback('cloud_error', code)=旧单状态无法确认（VERIFY_FAILED/INFRA/网络失败/旧版无 code），
 *          保留旧单，下次重试（防双花）
 */
function reconcilePendingOrder(productType, productId, oldOrderId, termKey, callback) {
  wx.cloud.callFunction({
    name: PRODUCT_CLOUD_FUNCTION[productType],
    data: {
      action: 'purchase',
      // P0-2：必须带 productType，theme 云函数按它区分主题/玩法记账域（漏传会被当 theme 拒单）
      productType: productType,
      productId: productId,
      orderId: oldOrderId,
      transactionId: '',
      termKey: termKey || ''
    },
    success: function (cfRes) {
      var r = cfRes.result || {};
      if (r.success) {
        // 旧订单已支付（duplicate）或用户已拥有（alreadyOwned/alreadyPurchased）：补记账完成
        clearPendingOrder();
        callback(true);
        return;
      }
      // P0-1：只有服务端"真实查单确认未支付"（code=NOT_PAID）才允许清标记重付；
      // VERIFY_FAILED / INFRA / 旧版服务端无 code 一律当作"无法确认"，保留 pending 阻止重付
      if (r.code === 'NOT_PAID') {
        clearPendingOrder();
        callback(false);
        return;
      }
      callback('cloud_error', r.code || '');
    },
    fail: function () {
      // 云函数不可达：保留 pendingOrder 供下次重试，本次阻止支付（防双花）
      callback('cloud_error', '');
    }
  });
}

/**
 * 发起新支付：wx.login → xpay.getPayParams（双签名）→ wx.requestVirtualPayment → 成功后记账
 */
function startNewPayment(productType, productId, priceBeans, resolve, termKey) {
  wx.login({
    success: function (loginRes) {
      if (!loginRes.code) {
        resolve({ ok: false, reason: 'login_failed' });
        return;
      }
      // 取服务端双签名支付参数（signData/paySig/signature 全部由 xpay 云函数生成）
      wx.cloud.callFunction({
        name: 'xpay',
        data: {
          action: 'getPayParams',
          productType: productType,
          productId: productId,
          priceBeans: priceBeans,
          loginCode: loginRes.code
        },
        success: function (cfRes) {
          var r = cfRes.result || {};
          console.log('[pay] getPayParams result =', r);
          if (!r.success) {
            // A3（2026-11-23 拍板）：服务端测试阻断开关 XPAY_TEST_BLOCK=1 → 拒绝并返回 TEST_BLOCKED，
            // 映射为友好文案「支付测试模式已关闭，请联系管理员」（不拉面板、不下单）。
            // 部署窗口 = 付费墙后续批次（2026-11-25 修订：无日期限制）；正式环境默认关闭（不设/0=放行），仅测试窗口临时开启。
            if (r.error === 'TEST_BLOCKED') {
              resolve({ ok: false, reason: 'test_blocked', reasonText: '支付测试模式已关闭，请联系管理员' });
              return;
            }
            resolve({ ok: false, reason: (r.error === 'XPAY_NOT_CONFIGURED') ? 'xpay_not_configured' : 'get_params_failed' });
            return;
          }

          // 写待补单标记（支付恢复机制：支付成功但记账失败时，下次自动补）
          try {
            wx.setStorageSync(PENDING_ORDER_KEY, {
              outTradeNo: r.outTradeNo,
              productType: productType,
              productId: productId,
              termKey: termKey || '',
              ts: Date.now()
            });
          } catch (e) { }

          // 拉起道具直购支付
          console.log('[pay] typeof wx.requestVirtualPayment =', typeof wx.requestVirtualPayment);
          try {
            wx.requestVirtualPayment({
              mode: 'short_series_goods',
              env: r.env,
              offerId: r.offerId,
              signData: r.signData,
              paySig: r.paySig,
              signature: r.signature,
              success: function () {
                // 支付成功 → 业务云函数验单+记账（服务端真实查单，防客户端伪造）
                confirmPurchase(productType, productId, r.outTradeNo, resolve, termKey || '');
              },
              fail: function (err) {
                clearPendingOrder();
                console.log('[pay] requestVirtualPayment fail err =', err);
                var msg = (err && err.errMsg) ? String(err.errMsg) : '';
                // 用户主动取消：不弹错误
                if (msg.indexOf('cancel') >= 0 || msg.indexOf('fail cancel') >= 0) {
                  resolve({ ok: false, reason: 'cancelled' });
                  return;
                }
                // N6：errno 优先翻译成用户能懂的话，调用方展示 reasonText
                var errnoText = mapPayErrnoText(msg);
                if (errnoText) {
                  resolve({ ok: false, reason: 'pay_errno', reasonText: errnoText, rawReason: msg });
                  return;
                }
                resolve({ ok: false, reason: msg || 'pay_failed' });
              }
            });
          } catch (e) {
            clearPendingOrder();
            console.log('[pay] requestVirtualPayment threw exception =', e);
            resolve({ ok: false, reason: (e && e.message) ? e.message : 'pay_api_error' });
          }
        },
        fail: function () {
          resolve({ ok: false, reason: 'get_params_failed' });
        }
      });
    },
    fail: function () {
      resolve({ ok: false, reason: 'login_failed' });
    }
  });
}

/**
 * 支付成功后调业务云函数验单+记账
 * 验单失败/云函数失败均保留 pendingOrder，下次购买时自动补单（防「已付钱但没解锁」）
 * P0-1：这里无论服务端返回什么（VERIFY_FAILED/INFRA/无 code）都不能清 pending——
 * 用户已真实付款，清标记+重付 = 双重扣款；NOT_PAID 也只可能是查单延迟，等补单重试。
 */
function confirmPurchase(productType, productId, orderId, resolve, termKey) {
  wx.cloud.callFunction({
    name: PRODUCT_CLOUD_FUNCTION[productType],
    data: {
      action: 'purchase',
      // P0-2：必须带 productType，theme 云函数按它区分主题/玩法记账域（漏传会被当 theme 拒单）
      productType: productType,
      productId: productId,
      orderId: orderId,
      transactionId: '',
      termKey: termKey || ''
    },
    success: function (cfRes) {
      var r = cfRes.result || {};
      if (r.success) {
        clearPendingOrder();
        resolve({ ok: true, orderId: orderId });
      } else {
        // 验单未通过（可能为查单延迟）或基础设施故障：保留 pendingOrder，下次自动补单重试
        // reason 按机器码细分（INFRA → cloud_error_paid），页面文案复用原有「同步失败」提示
        resolve({
          ok: false,
          reason: (r.code === 'INFRA') ? 'cloud_error_paid' : 'verify_failed',
          code: r.code || ''
        });
      }
    },
    fail: function () {
      // 支付已成功但记账失败：保留 pendingOrder（下次自动补记账），提示用户稍后回来
      resolve({ ok: false, reason: 'cloud_error_paid' });
    }
  });
}

/**
 * 请求购买主题（快捷方法，内部转调通用 requestPayment）
 * @param {string} themeId 主题 id（tianshui / qunqing）
 * @param {number} priceBeans 价格（微信豆）
 */
function requestThemePurchase(themeId, priceBeans) {
  return requestPayment('theme', themeId, priceBeans);
}

/**
 * 请求购买打卡营
 * @param {string} campId 打卡营 id（如 poem21_v1）
 * @param {number} priceBeans 价格（微信豆）
 */
function requestCampPurchase(campId, priceBeans) {
  return requestPayment('camp', campId, priceBeans);
}

/**
 * 请求购买资料包
 * @param {string} materialId 资料包 id（如 g1_chinese）
 * @param {number} priceBeans 价格（微信豆）
 */
function requestMaterialPurchase(materialId, priceBeans) {
  return requestPayment('material', materialId, priceBeans);
}

/**
 * 请求购买闯关玩法（成语接龙/飞花令/识字大闯关/玩法合集）
 * @param {string} productId 玩法商品 id（practice_idiom / practice_feihua / practice_zi / practice_bundle）
 * @param {number} priceBeans 价格（微信豆）
 */
function requestPracticePurchase(productId, priceBeans) {
  return requestPayment('practice', productId, priceBeans);
}

/**
 * 请求购买跟读月卡（¥19.9 / 30 天）
 * 续期口径在云端：新到期 = max(now, 现有到期) + 30 天；成功返回带 reciteProMonthExpireAt
 */
function requestReciteMonthPurchase() {
  return requestPayment('recite', RECITE_MONTH.productId, RECITE_MONTH.priceBeans);
}

/**
 * 请求购买音色额度卡（P1 支付闭环：voice_zhibin_1 等 9 个道具）
 * 价格（priceBeans）必须从 voice.getCatalog 的云端价目表传入，不写死在前端；
 * 记账在 voice 云函数 purchase（验单 + 价格校验 + 幂等 → 充对应音色钱包）
 * @param {string} productId 道具 ID（voice_zhibin_1 / voice_zhiju_3 / voice_zhilan_5 …）
 * @param {number} priceBeans 价格（微信豆，1元=10豆，来自云端价目表）
 */
function requestVoicePurchase(productId, priceBeans) {
  return requestPayment('voice', productId, priceBeans);
}

/**
 * 请求购买星图记诗词解锁（D3 付费墙：29 元/学期，内容对齐非时间制）
 * termKey = 购买时的当前学期（如 'g3/t1'，主流程 = 首页「今天背这首」所在册），
 * 随订单透传给 theme 云函数写入 users.poemTerms（买过的学期永久解锁）。
 * 服务端校验：termKey 缺失/非法一律拒绝记账（防错发；补单标记里存有购买当时的 termKey）。
 * @param {string} termKey 学期键（g1~g6/t1~t2）
 */
function requestPoemAllPurchase(termKey) {
  return requestPayment('poem', POEM_ALL.productId, POEM_ALL.priceBeans, { termKey: termKey || '' });
}

/**
 * 查询跟读权益（theme 云函数 getMyEntitlements，服务端时间权威）
 * @returns {Promise<{success,reciteProMonthExpireAt,reciteQuota,campActive,now}|null>}
 *   云端不可达 / 异常 resolve(null)，调用方按无权益降级展示
 */
function getReciteEntitlements() {
  return new Promise(function (resolve) {
    wx.cloud.callFunction({
      name: 'theme',
      data: { action: 'getMyEntitlements' },
      success: function (res) {
        resolve((res.result && res.result.success) ? res.result : null);
      },
      fail: function () {
        resolve(null);
      }
    });
  });
}

module.exports = {
  isEnabled: isEnabled,
  isFrozen: isFrozen,
  frozenTip: frozenTip,
  requestPayment: requestPayment,
  requestThemePurchase: requestThemePurchase,
  requestCampPurchase: requestCampPurchase,
  requestMaterialPurchase: requestMaterialPurchase,
  requestPracticePurchase: requestPracticePurchase,
  requestReciteMonthPurchase: requestReciteMonthPurchase,
  requestPoemAllPurchase: requestPoemAllPurchase,
  requestVoicePurchase: requestVoicePurchase,
  getReciteEntitlements: getReciteEntitlements,
  RECITE_MONTH: RECITE_MONTH,
  POEM_ALL: POEM_ALL
};
