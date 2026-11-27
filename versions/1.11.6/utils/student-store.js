/**
 * student-store.js — 多学生存储分档薄封装（R4 二轮 U3，唯一分档出口）
 *
 * 任务单《星图记_R4_整改二轮任务清单_20261117》§三：
 *   - 学生档案：psa:students（列表）+ psa:activeStudent（当前指针），仅本地保存（不新增云端账号体系）
 *   - 分档键（STUDENT_KEYS）：学习数据 + 身份/档案 + 购买资产，以及 R4 五轮补齐的
 *     学习档案/缓存（经典诵读、成就、当日时长、首页卡、探索站星级等）。
 *     读写统一走本层，实际落盘键 = `psa:s:<sid>:<key>`；禁止业务模块散落拼 key
 *   - 账户级键（psa:students / activeStudent / syncSid / openId / featureFlags /
 *     privacyAgreed / legacy / migrated_* / stars5Migrated / identityLegacyFixed /
 *     parentLock / parentAddTipShown / poetstarNotice_v1 / studyTimerEnabled /
 *     remindOn / ageConfirmed / psSecondReported / courseDataGz / nickname 等）
 *     原样透传，不进命名空间
 *   - 迁移：老用户现有数据「复制」进学生 1（建档幂等；每次按清单补齐 s1 空槽，
 *     目标已有值不覆盖；复制不删除旧键——回滚保险，与 identity psa:nickname 只读迁移同口径）
 *   - 上限 4 个学生；暂不支持删除（仅改名/切换）
 *
 * 云同步语义（V1 取舍，云函数零改动零部署）：progresssync 云端键白名单只认裸键，
 * 云镜像 = 「最近活跃学生」单槽。切换学生后 pull 跳过（psa:syncSid 守卫，防把
 * 上一学生的云镜像灌进当前学生），push 正常覆盖（云端随当前学生走）。
 */

// —— 分档键清单（任务单 §三逐项；清单外键一律透传，不得擅自扩大） ——
var STUDENT_KEYS = {
  // 学习数据 13 键
  'psa:progress': 1,
  'psa:checkin': 1,
  'psa:reviewState': 1,
  'psa:poetstarProgress': 1,
  'psa:poetstarRouteProgress': 1,
  'psa:poetstarCards': 1,
  'psa:dictation': 1,
  'psa:wrongBook': 1,
  'psa:practiceZiProgress': 1,
  'psa:studyDailyHistory': 1,
  'psa:readAloudLog': 1,
  'psa:learningLedger': 1,
  'psa:planCache': 1,
  // 身份 / 学习档案 2 键
  'psa:identity': 1,
  'psa:profile': 1,
  // 购买 / 权益资产 3 键（按学生分档，不共享）
  'psa:ownedThemes': 1,
  'psa:ownedPractices': 1,
  'psa:camp': 1,
  // R4 五轮 Y1：切换学生后仍跟错人的学习档案 / 缓存（必做）
  'psa:classicProgress': 1,
  'psa:achievements': 1,
  'psa:studyDaily': 1,
  'psa:practiceHubSession': 1,
  'psa:homeStudyCard': 1,
  'psa:milestoneSeen': 1,
  'psa:feihuaStars': 1,
  'psa:idiomStars': 1,
  'psa:feihuaAiBest': 1,
  'psa:idiomAiBest': 1,
  // R4 五轮 Y1 建议项（按推荐纳入；交付说明单独标注）
  'psa:voiceId': 1,
  'psa:theme': 1,
  'psa:birthGuideDismissed': 1
};

var MAX_STUDENTS = 4;

var USERS_KEY = 'psa:students';        // [{ sid, name, createdAt }]（全局键）
var ACTIVE_KEY = 'psa:activeStudent';  // 's1'（全局键）
var SYNC_SID_KEY = 'psa:syncSid';      // 云镜像当前对应的学生 sid（全局键，progress-sync 守卫用）

var DEFAULT_SID = 's1';
// 账户级补齐标记（不进 STUDENT_KEYS）：记下已经处理过的分档键。
// 新键第一次启动会补进 s1；之后目标被清空（例如重置进度）不再从裸键灌回去。
var KEYS_BACKFILL_FLAG = 'psa:migrated_studentKeys';

// —— 可注入后端（node 测试用；真机缺省 wx） ——

var _backend = null;

function backend() {
  if (_backend) return _backend;
  return {
    get: function (k) {
      try { return wx.getStorageSync(k); } catch (e) { return null; }
    },
    set: function (k, v) {
      try { wx.setStorageSync(k, v); return true; } catch (e) { return false; }
    },
    remove: function (k) {
      try { wx.removeStorageSync(k); } catch (e) {}
    }
  };
}

/** 测试注入（p8-k）：传 null 恢复 wx 缺省 */
function _setBackendForTest(b) { _backend = b; }

// —— 键解析 ——

/**
 * 分档键 → psa:s:<sid>:<key>；全局键原样返回。
 * 未迁移态（psa:students 不存在：迁移尚未执行/迁移失败/老键回退）→ 裸键直读，
 * 与历史行为一致（app.js 启动链保证 ensureMigrated 先于任何分档键读写）。
 */
function resolveKey(key) {
  if (!STUDENT_KEYS[key]) return key;
  if (readStudents() === null) return key;
  return 'psa:s:' + getActiveSid() + ':' + key;
}

function get(key) {
  return backend().get(resolveKey(key));
}

function set(key, val) {
  return backend().set(resolveKey(key), val);
}

function remove(key) {
  backend().remove(resolveKey(key));
}

/** 管理用途：按 sid 直读学生分档键（一次性修复等维护场景；业务读写一律走 get/set） */
function readStudentKey(sid, key) {
  if (!STUDENT_KEYS[key]) return backend().get(key);
  return backend().get('psa:s:' + sid + ':' + key);
}

/** 管理用途：按 sid 直写学生分档键（同上；不得用于业务数据链路） */
function writeStudentKey(sid, key, val) {
  if (!STUDENT_KEYS[key]) { backend().set(key, val); return; }
  backend().set('psa:s:' + sid + ':' + key, val);
}

// —— 学生列表与指针 ——

function readStudents() {
  var v = backend().get(USERS_KEY);
  if (v && typeof v === 'object' && Array.isArray(v.list)) return v.list;
  return null; // null = 未迁移/未初始化
}

function writeStudents(list) {
  backend().set(USERS_KEY, { list: list });
}

/** 当前学生 sid（未迁移时缺省 s1——迁移前模块早于页面渲染先跑 ensureMigrated） */
function getActiveSid() {
  var sid = backend().get(ACTIVE_KEY);
  return (typeof sid === 'string' && sid) ? sid : DEFAULT_SID;
}

/** 当前学生对象（未迁移时回落 { sid: 's1', name: '' }） */
function getActiveStudent() {
  var sid = getActiveSid();
  var list = readStudents() || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].sid === sid) return list[i];
  }
  return { sid: sid, name: '' };
}

/** 云镜像守卫键（progress-sync 用；空 = 从未同步过，允许 pull） */
function getSyncSid() {
  var v = backend().get(SYNC_SID_KEY);
  return (typeof v === 'string' && v) ? v : '';
}

function setSyncSid(sid) {
  backend().set(SYNC_SID_KEY, sid);
}

// —— 迁移（幂等） ——

/**
 * 迁移：老用户现有分档键数据复制进「学生 1」。
 * - 建档幂等：psa:students 已存在 → 不重复建学生、不改指针
 * - 按 STUDENT_KEYS 补齐 s1：后加入清单的键自动复制一次；目标已有值不覆盖；
 *   裸键保留作回滚保险（复制不删除）。补齐标记 psa:migrated_studentKeys 为账户级，
 *   同一键只处理一次，避免重置后把裸键旧值灌回。
 * - 学生 1 名称回落：旧 psa:identity.username（2-12 位）→ 「学生1」（仅首次建档）
 * - 首次迁移后 psa:activeStudent = 's1'（仅当未设置）
 * - 失败静默不阻塞启动（逐键 try/catch）
 */
function ensureMigrated() {
  try {
    var b = backend();
    var already = readStudents();
    if (!already) {
      var s1Name = '学生1';
      try {
        var idn = b.get('psa:identity');
        if (idn && typeof idn === 'object' && /^[\u4e00-\u9fa5A-Za-z0-9]{2,12}$/.test(String(idn.username || ''))) {
          s1Name = idn.username;
        }
      } catch (e1) {}
      writeStudents([{ sid: DEFAULT_SID, name: s1Name, createdAt: Date.now() }]);
      if (!b.get(ACTIVE_KEY)) b.set(ACTIVE_KEY, DEFAULT_SID);
    }
    // 清单驱动补齐 s1。已迁移用户也能吃到后加入的键；目标非空不覆盖；裸键不动。
    var done = b.get(KEYS_BACKFILL_FLAG);
    if (!done || typeof done !== 'object' || Array.isArray(done)) done = {};
    var flagChanged = false;
    Object.keys(STUDENT_KEYS).forEach(function (key) {
      if (done[key]) return;
      try {
        var targetKey = 'psa:s:' + DEFAULT_SID + ':' + key;
        var dst = b.get(targetKey);
        if (dst === null || dst === undefined || dst === '') {
          var src = b.get(key);
          if (src !== null && src !== undefined && src !== '') {
            b.set(targetKey, src);
          }
        }
        done[key] = 1;
        flagChanged = true;
      } catch (e2) { /* 单键失败不标记，下次启动重试 */ }
    });
    if (flagChanged) b.set(KEYS_BACKFILL_FLAG, done);
  } catch (e) { /* 迁移失败静默：下次启动重试（学生列表未写则重跑建档，未标记的键下次再补） */ }
}

// —— 管理：添加 / 切换 / 改名 ——

/**
 * 添加学生（上限 4；成功后自动切换为当前学生——家长随即给新学生建档设年级）
 * @param {string} [name] 展示名（本地标签；正式昵称走编辑资料页内容安全链路）
 * @returns {{ok, student?}|{ok:false, reason:'limit'|'error'}}
 */
function addStudent(name) {
  try {
    var list = readStudents();
    if (!list) return { ok: false, reason: 'error' }; // 未迁移先迁移
    if (list.length >= MAX_STUDENTS) return { ok: false, reason: 'limit' };
    var sid = 's' + (list.length + 1);
    var student = { sid: sid, name: (name && String(name).trim()) || ('学生' + (list.length + 1)), createdAt: Date.now() };
    list.push(student);
    writeStudents(list);
    switchStudent(sid);
    return { ok: true, student: student };
  } catch (e) { return { ok: false, reason: 'error' }; }
}

/**
 * 切换当前学生：写指针 + 失效诗星海内存缓存（_memMap/_routeMap/_cardMap 属上一个学生）。
 * planCache / homeStudyCard 等按学生分档（切换即读到新学生自己的缓存槽）。
 * 主题停在 globalData 里，切换后反映当前学生已存主题（不写默认值）。
 * @returns {{ok}} 
 */
function switchStudent(sid) {
  try {
    var list = readStudents() || [];
    var hit = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].sid === sid) { hit = true; break; }
    }
    if (!hit) return { ok: false };
    backend().set(ACTIVE_KEY, sid);
    // 失效 poetstar-core 内存缓存（延迟 require 防加载期循环依赖：core→progress-sync→本层）
    try { require('./poetstar-core.js').invalidateProgressCache(); } catch (e2) { /* 失效失败不阻塞切换 */ }
    // 主题内存态跟随当前学生（globalData.theme + tabBar）。只读已存值，空则回落 warm，不落盘。
    try { require('./theme.js').reflectActiveTheme(); } catch (e3) { /* 反映失败不阻塞切换 */ }
    try { require('./profile.js').syncSelectionGlobal(); } catch (e4) { /* 同步失败不阻塞切换 */ }
    try { require('./learning-store.js').invalidatePlanCache(); } catch (e5) { /* 失效失败不阻塞切换 */ }
    return { ok: true };
  } catch (e) { return { ok: false }; }
}

/**
 * 改学生展示名（本地标签；正式昵称在编辑资料页走 secCheck，saveUsername 成功后调 syncActiveName 同步）
 * @returns {{ok}}
 */
function renameStudent(sid, name) {
  try {
    var list = readStudents();
    if (!list) return { ok: false };
    var cleaned = String(name || '').trim();
    if (!cleaned) return { ok: false };
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].sid === sid) { list[i].name = cleaned; writeStudents(list); return { ok: true }; }
    }
    return { ok: false };
  } catch (e) { return { ok: false }; }
}

/** 编辑资料页保存正式昵称成功后同步列表展示名（当前学生） */
function syncActiveName(name) {
  return renameStudent(getActiveSid(), name);
}

// —— 测试复位 ——

function _resetForTest() {
  _backend = null;
}

module.exports = {
  STUDENT_KEYS: STUDENT_KEYS,
  MAX_STUDENTS: MAX_STUDENTS,
  USERS_KEY: USERS_KEY,
  ACTIVE_KEY: ACTIVE_KEY,
  SYNC_SID_KEY: SYNC_SID_KEY,
  DEFAULT_SID: DEFAULT_SID,
  resolveKey: resolveKey,
  get: get,
  set: set,
  remove: remove,
  readStudentKey: readStudentKey,
  writeStudentKey: writeStudentKey,
  ensureMigrated: ensureMigrated,
  listStudents: function () { return readStudents() || []; },
  getActiveSid: getActiveSid,
  getActiveStudent: getActiveStudent,
  getSyncSid: getSyncSid,
  setSyncSid: setSyncSid,
  addStudent: addStudent,
  switchStudent: switchStudent,
  renameStudent: renameStudent,
  syncActiveName: syncActiveName,
  _setBackendForTest: _setBackendForTest,
  _resetForTest: _resetForTest
};
