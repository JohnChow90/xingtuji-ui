/**
 * 伴学小程序 — 课程数据访问层
 *
 * 通过云函数 getCourses 获取 gzip 压缩后的课程数据，用 pako 解压后缓存。
 * 云函数响应体 gzip->base64 约 270KB，远低于 1MB 上限，且不依赖云存储文件权限。
 * 每个查询方法返回 Promise，保持接口一致。
 */

var pako = require('./pako.js');
var cache = null;
var _pending = null; // 并发去重：多个页面同时 load 只发一次 getCourses

// 本地持久缓存：gzip base64（约 270KB，微信单 key 上限 1MB）
var STORAGE_KEY = 'psa:courseDataGz';
var CACHE_VER = 1;                 // 缓存结构/课程格式变更时递增
var CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h 内直接命中，不打扰云函数
var MAX_STORED_B64 = 900 * 1024;   // 超过则不持久化（仅内存），避免撞单 key 上限
var RETRY_DELAY_MS = 1200;         // -501003 请求限额：短延迟重试一次（月配额未耗尽时多为启动瞬间并发峰）
var MAX_RETRY = 1;

/**
 * 科目白名单（P0-E 聚焦语文）：主路径（建档/首页/单元/课文）只暴露语文。
 * 2026-09-27 合规整改：数学/英语/科学三科内容已清理，仅保留语文。
 */
var SUBJECT_WHITELIST = ['chinese'];

function isSubjectWhitelisted(subjectId) {
  return SUBJECT_WHITELIST.indexOf(subjectId) >= 0;
}

/** 过滤科目列表（主路径用）；数据层查询本身不过滤，便于回滚 */
function filterSubjectsByWhitelist(subjects) {
  return (subjects || []).filter(function (s) { return isSubjectWhitelisted(s.id); });
}

/** 解压 gzip base64 → 课程数据对象（校验 grades 数组） */
function decodePayload(b64) {
  var binaryStr = wx.base64ToArrayBuffer(b64);
  var jsonStr = pako.ungzip(binaryStr, { to: 'string' });
  var data = JSON.parse(jsonStr);
  if (!data || !Array.isArray(data.grades)) throw new Error('课程数据格式错误：缺少 grades 数组');
  return data;
}

/** 读本地持久缓存：版本不符/损坏/缺失一律视为无缓存 */
function readStored() {
  try {
    var rec = wx.getStorageSync(STORAGE_KEY);
    if (rec && rec.ver === CACHE_VER && typeof rec.data === 'string' && rec.data) return rec;
  } catch (e) { /* 读存储失败按无缓存处理 */ }
  return null;
}

function isFresh(rec) {
  return !!rec && (Date.now() - (rec.savedAt || 0)) < CACHE_TTL_MS;
}

/** 解本地缓存；失败返回 null（不抛，交给云端路径兜底） */
function decodeStored(rec) {
  if (!rec) return null;
  try {
    var data = decodePayload(rec.data);
    cache = data;
    return data;
  } catch (e) {
    return null;
  }
}

/** 持久化压缩体（失败静默：内存缓存仍可用） */
function writeStored(b64) {
  if (typeof b64 !== 'string' || b64.length > MAX_STORED_B64) return;
  try {
    wx.setStorageSync(STORAGE_KEY, { ver: CACHE_VER, savedAt: Date.now(), data: b64 });
  } catch (e) { /* 存储配额不足：放弃持久化 */ }
}

/** 是否平台请求限额（-501003 EXCEED_REQUEST_LIMIT） */
function isRequestLimit(err) {
  var msg = (err && (err.errMsg || err.message)) || '';
  return msg.indexOf('-501003') >= 0 || msg.indexOf('EXCEED_REQUEST_LIMIT') >= 0;
}

/**
 * 异步获取课程数据。
 * 三层缓存（降云函数调用峰，规避 -501003 请求限额）：
 *   1. 内存缓存：同次运行直接复用；
 *   2. 并发去重：多个页面同时 load 只发一次 getCourses；
 *   3. 本地持久缓存：24h 内直接命中；云端失败（限额/断网）时回退本地（即使过期），
 *      仅首次安装且云端失败才 reject。
 */
function load() {
  if (cache) return Promise.resolve(cache);
  if (_pending) return _pending;

  var stored = readStored();
  if (isFresh(stored)) {
    var cachedData = decodeStored(stored);
    if (cachedData) return Promise.resolve(cachedData);
  }

  _pending = new Promise(function (resolve, reject) {
    var attempt = 0;
    function request() {
      wx.cloud.callFunction({
        name: 'getCourses',
        success: function (res) {
          var result = res && res.result;
          if (!result || !result.success || !result.data) {
            var fallback = decodeStored(stored);
            if (fallback) { resolve(fallback); return; }
            reject(new Error('课程数据获取失败：' + ((result && result.error) || '云函数返回为空，请检查 getCourses 是否已部署')));
            return;
          }
          try {
            // 解压 gzip base64 数据（pako 直接返回字符串，无需 TextDecoder）
            var data = decodePayload(result.data);
            cache = data;
            writeStored(result.data);
            resolve(cache);
          } catch (e) {
            var fallback2 = decodeStored(stored);
            if (fallback2) { resolve(fallback2); return; }
            reject(new Error('课程数据解压/解析失败：' + e.message));
          }
        },
        fail: function (err) {
          // -501003 等限额/断网：优先回退本地缓存（即使已过期），避免学习页整页不可用
          var fallback = decodeStored(stored);
          if (fallback) { resolve(fallback); return; }
          // 短时频率限制：退避 1.2s 重试一次（月配额未耗尽时多为启动瞬间并发峰）
          if (attempt < MAX_RETRY && isRequestLimit(err)) {
            attempt++;
            setTimeout(request, RETRY_DELAY_MS);
            return;
          }
          reject(new Error('课程数据获取失败：' + (err && err.errMsg ? err.errMsg : '云函数调用失败')));
        }
      });
    }
    request();
  }).then(function (data) {
    _pending = null;
    return data;
  }, function (err) {
    _pending = null;
    throw err;
  });
  return _pending;
}

/** 清空缓存（用于强制刷新）：内存 + 本地持久缓存一并失效 */
function invalidate() {
  cache = null;
  try { wx.removeStorageSync(STORAGE_KEY); } catch (e) { /* 忽略 */ }
}

// ---------- 层级查询 ----------

function getGrades() {
  return load().then(function (d) {
    return d.grades.map(function (g) {
      return { id: g.id, name: g.name };
    });
  });
}

function getTerms(gradeId) {
  return load().then(function (d) {
    var g = find(d.grades, gradeId);
    return g && g.terms ? g.terms.map(function (t) {
      return { id: t.id, name: t.name };
    }) : [];
  });
}

function getSubjects(gradeId, termId) {
  return load().then(function (d) {
    var t = findTerm(d, gradeId, termId);
    return t && t.subjects ? t.subjects.map(function (s) {
      return { id: s.id, name: s.name };
    }) : [];
  });
}

function getUnits(gradeId, termId, subjectId) {
  return load().then(function (d) {
    var s = findSubject(d, gradeId, termId, subjectId);
    return s && s.units ? s.units.map(function (u) {
      return { id: u.id, name: u.name, title: u.title, unitType: u.unitType || '' };
    }) : [];
  });
}

function getLessons(gradeId, termId, subjectId, unitId) {
  return load().then(function (d) {
    var u = findUnit(d, gradeId, termId, subjectId, unitId);
    return u && u.lessons ? u.lessons.map(function (l) {
      return {
        id: l.id, no: l.no, title: l.title, type: l.type,
        skim: !!l.skim,
        groupTitle: l.groupTitle || '',
        part: l.part || 0,
        videoUrl: l.videoUrl || '',
        interactionCount: (l.interactions || []).length
      };
    }) : [];
  });
}

/**
 * 取单节课详情（含互动题目，但不含正确答案索引）。
 * @returns {Promise<object|null>}
 */
function getLesson(gradeId, termId, subjectId, unitId, lessonId) {
  return load().then(function (d) {
    var l = findLesson(d, gradeId, termId, subjectId, unitId, lessonId);
    if (!l) return null;
    return {
      id: l.id, no: l.no, title: l.title, type: l.type,
      skim: !!l.skim,
      groupTitle: l.groupTitle || '',
      part: l.part || 0,
      videoUrl: l.videoUrl || '',
      imageUrl: l.imageUrl || '',
      author: l.author || '',
      dynasty: l.dynasty || '',
      poem: l.poem || '',
      content: l.content || '',
      contentHtml: l.contentHtml || '',
      keyPoints: l.keyPoints || [],
      newWords: l.newWords || [],
      translation: l.translation || '',
      appreciation: l.appreciation || '',
      learnTip: l.learnTip || '',
      discussion: l.discussion || '',
      interactions: (l.interactions || []).map(function (q) {
        return normalizeInteraction(q);
      })
    };
  });
}

/**
 * 按题型标准化单道题数据（透传所有字段，避免 options.slice() 在非选择题型报错）
 */
function normalizeInteraction(q) {
  var base = {
    id: q.id,
    type: q.type || 'choice',
    question: q.question,
    explanation: q.explanation || ''
  };
  if (q.type === 'choice' || q.type === 'judge' || !q.type) {
    base.options = (q.options || []).slice();
    base.answerIndex = q.answerIndex;
  }
  if (q.type === 'match') {
    base.pairs = (q.pairs || []).slice();
  }
  if (q.type === 'calculation') {
    base.answer = q.answer;
    base.hint = q.hint;
    base.unit = q.unit;
  }
  if (q.type === 'read-aloud') {
    base.text = q.text;
    base.expectedText = q.expectedText;
    base.tip = q.tip;
    base.passScore = q.passScore;
  }
  return base;
}

/**
 * 一站式取课程详情：包含年级/学期/科目/单元上下文 + 当前课 + 下一课。
 * @returns {Promise<object|null>}
 */
function getLessonDetail(gradeId, termId, subjectId, unitId, lessonId) {
  return load().then(function (d) {
    var g = find(d.grades, gradeId);
    var t = findTerm(d, gradeId, termId);
    var s = findSubject(d, gradeId, termId, subjectId);
    var u = findUnit(d, gradeId, termId, subjectId, unitId);
    var l = findLesson(d, gradeId, termId, subjectId, unitId, lessonId);
    if (!g || !t || !s || !u || !l) return null;

    var nextLesson = null;
    var units = s.units;
    var unitIdx = units.indexOf(u);
    var lessons = u.lessons || [];
    var lessonIdx = lessons.indexOf(l);
    if (lessonIdx >= 0 && lessonIdx < lessons.length - 1) {
      var nl = lessons[lessonIdx + 1];
      nextLesson = makeLessonRef(gradeId, termId, subjectId, unitId, nl);
    } else if (unitIdx >= 0 && unitIdx < units.length - 1) {
      var nextUnit = units[unitIdx + 1];
      var nextUnitLessons = nextUnit.lessons || [];
      if (nextUnitLessons.length) {
        nextLesson = makeLessonRef(gradeId, termId, subjectId, nextUnit.id, nextUnitLessons[0]);
      }
    }

    return {
      grade: { id: g.id, name: g.name },
      term: { id: t.id, name: t.name },
      subject: { id: s.id, name: s.name },
      unit: { id: u.id, name: u.name, title: u.title, unitType: u.unitType || '' },
      lesson: {
        id: l.id, no: l.no, title: l.title, type: l.type,
        skim: !!l.skim,
        groupTitle: l.groupTitle || '',
        part: l.part || 0,
        videoUrl: l.videoUrl || '',
        imageUrl: l.imageUrl || '',
        author: l.author || '',
        dynasty: l.dynasty || '',
        poem: l.poem || '',
        content: l.content || '',
        contentHtml: l.contentHtml || '',
        keyPoints: l.keyPoints || [],
        newWords: l.newWords || [],
        translation: l.translation || '',
        appreciation: l.appreciation || '',
        learnTip: l.learnTip || '',
        discussion: l.discussion || '',
        interactions: (l.interactions || []).map(function (q) {
          return normalizeInteraction(q);
        })
      },
      nextLesson: nextLesson
    };
  });
}

function makeLessonRef(gradeId, termId, subjectId, unitId, lesson) {
  return {
    gradeId: gradeId, termId: termId, subjectId: subjectId,
    unitId: unitId, lessonId: lesson.id,
    no: lesson.no, title: lesson.title, type: lesson.type
  };
}

/**
 * 校验某题作答是否正确。正确答案不暴露给前端，统一由此方法判定。
 * @param {string} gradeId
 * @param {string} termId
 * @param {string} subjectId
 * @param {string} unitId
 * @param {string} lessonId
 * @param {string} questionId
 * @param {number} answer - 用户选择的选项索引（选择题/判断题）
 * @returns {Promise<{correct: boolean, answerIndex: number, explanation: string}>}
 */
function checkAnswer(gradeId, termId, subjectId, unitId, lessonId, questionId, answer) {
  return load().then(function (d) {
    var l = findLesson(d, gradeId, termId, subjectId, unitId, lessonId);
    if (!l) return { correct: false, answerIndex: -1, explanation: '' };
    var q = find(l.interactions || [], questionId);
    if (!q) return { correct: false, answerIndex: -1, explanation: '' };
    return {
      correct: q.answerIndex === answer,
      answerIndex: q.answerIndex,
      explanation: q.explanation || ''
    };
  });
}

/**
 * 校验连线题配对是否正确
 * @returns {Promise<{correct: boolean, pairs: Array}>}
 */
function checkMatch(gradeId, termId, subjectId, unitId, lessonId, questionId, userPairs) {
  return load().then(function (d) {
    var l = findLesson(d, gradeId, termId, subjectId, unitId, lessonId);
    if (!l) return { correct: false, pairs: [] };
    var q = find(l.interactions || [], questionId);
    if (!q || q.type !== 'match') return { correct: false, pairs: [] };
    var correctPairs = q.pairs || [];
    // 检查所有配对是否正确
    var allCorrect = true;
    for (var i = 0; i < correctPairs.length; i++) {
      var found = false;
      for (var j = 0; j < userPairs.length; j++) {
        if (userPairs[j].left === correctPairs[i].left &&
            userPairs[j].right === correctPairs[i].right) {
          found = true;
          break;
        }
      }
      if (!found) { allCorrect = false; break; }
    }
    return {
      correct: allCorrect && userPairs.length === correctPairs.length,
      pairs: correctPairs
    };
  });
}

/**
 * 校验计算题答案
 * @returns {Promise<{correct: boolean, answer: *, explanation: string}>}
 */
function checkCalculation(gradeId, termId, subjectId, unitId, lessonId, questionId, userAnswer) {
  return load().then(function (d) {
    var l = findLesson(d, gradeId, termId, subjectId, unitId, lessonId);
    if (!l) return { correct: false, answer: null, explanation: '' };
    var q = find(l.interactions || [], questionId);
    if (!q || q.type !== 'calculation') return { correct: false, answer: null, explanation: '' };
    var correct = false;
    if (typeof q.answer === 'number') {
      var userNum = parseFloat(userAnswer);
      correct = !isNaN(userNum) && Math.abs(userNum - q.answer) < 0.01;
    } else {
      correct = String(userAnswer).trim() === String(q.answer).trim();
    }
    return {
      correct: correct,
      answer: q.answer,
      explanation: q.explanation || ''
    };
  });
}

/**
 * 校验跟读题（比较文本相似度）
 * @returns {Promise<{similarity: number, expectedText: string}>}
 */
function checkReadAloud(gradeId, termId, subjectId, unitId, lessonId, questionId, recognizedText) {
  return load().then(function (d) {
    var l = findLesson(d, gradeId, termId, subjectId, unitId, lessonId);
    if (!l) return { similarity: 0, expectedText: '' };
    var q = find(l.interactions || [], questionId);
    if (!q || q.type !== 'read-aloud') return { similarity: 0, expectedText: '' };
    var expected = q.expectedText || (q.text || '');
    // 标准化比较
    var norm = function (t) {
      return (t || '').toLowerCase().replace(/[^a-z0-9\s']/g, '').replace(/\s+/g, ' ').trim();
    };
    var r = norm(recognizedText);
    var e = norm(expected);
    if (r === e) return { similarity: 100, expectedText: expected };
    var rWords = r.split(' ');
    var eWords = e.split(' ');
    var matched = 0;
    for (var i = 0; i < Math.min(rWords.length, eWords.length); i++) {
      if (rWords[i] === eWords[i]) matched++;
    }
    var maxLen = Math.max(rWords.length, eWords.length);
    return {
      similarity: Math.round((matched / maxLen) * 100),
      expectedText: expected
    };
  });
}

// ---------- 内部查找工具 ----------

function find(list, id) {
  if (!list) return null;
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i];
  }
  return null;
}

function findTerm(d, gradeId, termId) {
  var g = find(d.grades, gradeId);
  return g && find(g.terms, termId);
}

function findSubject(d, gradeId, termId, subjectId) {
  var t = findTerm(d, gradeId, termId);
  return t && find(t.subjects, subjectId);
}

function findUnit(d, gradeId, termId, subjectId, unitId) {
  var s = findSubject(d, gradeId, termId, subjectId);
  return s && find(s.units, unitId);
}

function findLesson(d, gradeId, termId, subjectId, unitId, lessonId) {
  var u = findUnit(d, gradeId, termId, subjectId, unitId);
  return u && find(u.lessons, lessonId);
}

module.exports = {
  load: load,
  invalidate: invalidate,
  _STORAGE_KEY: STORAGE_KEY,
  _resetForTest: function () { cache = null; _pending = null; },
  SUBJECT_WHITELIST: SUBJECT_WHITELIST,
  isSubjectWhitelisted: isSubjectWhitelisted,
  filterSubjectsByWhitelist: filterSubjectsByWhitelist,
  getGrades: getGrades,
  getTerms: getTerms,
  getSubjects: getSubjects,
  getUnits: getUnits,
  getLessons: getLessons,
  getLesson: getLesson,
  getLessonDetail: getLessonDetail,
  checkAnswer: checkAnswer,
  checkMatch: checkMatch,
  checkCalculation: checkCalculation,
  checkReadAloud: checkReadAloud
};