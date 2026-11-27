/**
 * practice-hub.js — 课内练习中枢：默认任务推荐（纯函数）
 *
 * 红线：本模块不调用 wx、CourseData、云函数或任何页面 API；不读其他用户数据；
 *      不输出 OpenID / 姓名 / 录音等敏感信息。
 *
 * 当前册统一 key：bookKey = gradeId + '_' + termId（例：g2_t1）
 */

var DAY_MS = 86400000;
var DEFAULT_RECENT_WINDOW_MS = 7 * DAY_MS;

/** 当前册 key */
function deriveBookKey(gradeId, termId) {
  if (!gradeId || !termId) return '';
  return gradeId + '_' + termId;
}

/**
 * 从听写错词的 source 解析册 key
 * 新格式 '<bookKey>|<unitId>|<rangeKey>|<字>'；旧格式 3 段无册；'repractice' 无册
 */
function dictationBookKey(source) {
  var s = String(source || '');
  if (!s || s === 'repractice' || s.indexOf('|') < 0) return '';
  var parts = s.split('|');
  return parts.length >= 4 ? parts[0] : '';
}

/**
 * 统计当前册错题数量（课程/识字/飞花令错题 + 听写错词）
 * @param {Array} wrongBookItems 全局错题本条目（含 gradeId / lastWrongAt）
 * @param {Array} dictationItems 听写错词（含 source / lastWrongAt）
 * @param {string} bookKey 当前册
 * @param {number} now 当前时间戳
 * @param {number} recentWindowMs 近期窗口（默认 7 天）
 * @returns {{total:number, recent:number}}
 */
function countBookWrongs(wrongBookItems, dictationItems, bookKey, now, recentWindowMs) {
  var total = 0;
  var recent = 0;
  var win = recentWindowMs || DEFAULT_RECENT_WINDOW_MS;
  var nowTs = now || Date.now();

  function addOne(ts) {
    total++;
    if (nowTs - (ts || 0) <= win) recent++;
  }

  (wrongBookItems || []).forEach(function (it) {
    if (!it || !bookKey || it.gradeId !== bookKey) return;
    addOne(it.lastWrongAt);
  });
  (dictationItems || []).forEach(function (it) {
    if (!it || !bookKey) return;
    if (dictationBookKey(it.source) !== bookKey) return;
    addOne(it.lastWrongAt);
  });

  return { total: total, recent: recent };
}

/** 未锁定单元里第一个「练习中」课程（按课本顺序） */
function findInProgress(units) {
  for (var i = 0; i < units.length; i++) {
    var u = units[i];
    if (!u || u.isLocked) continue;
    var lessons = u.lessons || [];
    for (var j = 0; j < lessons.length; j++) {
      if (lessons[j] && lessons[j].state === 'in_progress') {
        return { unit: u, lesson: lessons[j], unitIndex: u.unitIndex || (i + 1) };
      }
    }
  }
  return null;
}

/** 未锁定单元里第一个「未开始」课程（按课本顺序） */
function findNotStarted(units) {
  for (var i = 0; i < units.length; i++) {
    var u = units[i];
    if (!u || u.isLocked) continue;
    var lessons = u.lessons || [];
    for (var j = 0; j < lessons.length; j++) {
      if (lessons[j] && (!lessons[j].state || lessons[j].state === 'not_started')) {
        return { unit: u, lesson: lessons[j], unitIndex: u.unitIndex || (i + 1) };
      }
    }
  }
  return null;
}

/** 第一个已解锁单元；都没有则第一个单元 */
function pickDictationUnit(units) {
  for (var i = 0; i < units.length; i++) {
    if (units[i] && !units[i].isLocked) return units[i];
  }
  return units.length ? units[0] : null;
}

/**
 * 构建默认任务与三个模式
 * @param {object} input
 *   units: [{ id, unitIndex, name, isLocked, lessons: [{ id, title, state }] }]
 *   wrongBookItems / dictationItems / preferredMode / now / gradeId / termId
 * @returns {object} { bookKey, wrong, primaryMode, tasks }
 */
function buildTasks(input) {
  var src = input || {};
  var units = src.units || [];
  var now = src.now || Date.now();
  var preferred = String(src.preferredMode || '');
  var bookKey = src.bookKey || deriveBookKey(src.gradeId, src.termId);

  var wrong = countBookWrongs(src.wrongBookItems, src.dictationItems, bookKey, now, src.recentWindowMs);
  var inProgress = findInProgress(units);
  var nextNew = findNotStarted(units);

  // 课程推荐：练习中优先，其次第一个未开始
  var lessonTarget = inProgress || nextNew;
  var lessonAvailable = !!lessonTarget;

  // 听写推荐单元：练习中所在单元 → 未完成课程所在单元 → 第一个已解锁单元 → 第一个单元
  var dictUnit = null;
  if (inProgress) dictUnit = inProgress.unit;
  else if (nextNew) dictUnit = nextNew.unit;
  else dictUnit = pickDictationUnit(units);

  var lessonTask = {
    available: lessonAvailable,
    unitIndex: lessonAvailable ? lessonTarget.unitIndex : 0,
    unitId: lessonAvailable ? (lessonTarget.unit.id || '') : '',
    unitName: lessonAvailable ? (lessonTarget.unit.name || '') : '',
    lessonId: lessonAvailable ? (lessonTarget.lesson.id || '') : '',
    title: lessonAvailable ? (lessonTarget.lesson.title || '') : '',
    reason: lessonAvailable ? (inProgress ? 'in_progress' : 'next_lesson') : '',
    titleText: lessonAvailable
      ? (inProgress ? '继续《' + lessonTarget.lesson.title + '》' : '开始《' + lessonTarget.lesson.title + '》')
      : '',
    subText: lessonAvailable
      ? ((lessonTarget.unit.name || '') + ' · 完成有结果')
      : ''
  };

  var dictationTask = {
    available: true, // 无册/无单元时仍可回退选册页
    unitIndex: dictUnit ? (dictUnit.unitIndex || 0) : 0,
    unitId: dictUnit ? (dictUnit.id || '') : '',
    unitName: dictUnit ? (dictUnit.name || '') : '',
    titleText: dictUnit && dictUnit.name ? ('听写' + dictUnit.name) : '听写练习',
    subText: '写完自己对答案，错词自动记录'
  };

  var wrongTask = {
    available: wrong.total > 0,
    count: wrong.total,
    recent: wrong.recent,
    titleText: '当前册有 ' + wrong.total + ' 道错题',
    subText: '先复习最近的错题，答对会自动移出'
  };

  // 识字闯关：作为第四种可切换方式，默认可用（无册数据时仍可进入选册页）；
  // 不进入自动推荐优先级（验收更正：不改变用户原有默认任务）
  var literacyTask = {
    available: true,
    bookKey: bookKey,
    titleText: '识字闯关',
    subText: '闯一关认一组字，前三关免费'
  };

  // 默认任务优先级（命中即停）；preferredMode 只在任务可用时生效
  var primaryMode = 'dictation';
  var reason = 'dictation';
  if (preferred === 'lesson' && lessonAvailable) {
    primaryMode = 'lesson';
    reason = 'preferred';
  } else if (preferred === 'dictation' && dictationTask.available) {
    primaryMode = 'dictation';
    reason = 'preferred';
  } else if (preferred === 'wrong' && wrongTask.available) {
    primaryMode = 'wrong';
    reason = 'preferred';
  } else if (preferred === 'literacy' && literacyTask.available) {
    primaryMode = 'literacy';
    reason = 'preferred';
  } else if (inProgress) {
    primaryMode = 'lesson';
    reason = 'in_progress';
  } else if (wrong.recent > 0) {
    primaryMode = 'wrong';
    reason = 'recent_wrong';
  } else if (nextNew) {
    primaryMode = 'lesson';
    reason = 'next_lesson';
  } else if (wrong.total > 0) {
    primaryMode = 'wrong';
    reason = 'older_wrong';
  }

  return {
    bookKey: bookKey,
    wrong: wrong,
    primaryMode: primaryMode,
    primary: {
      mode: primaryMode,
      reason: reason,
      titleText: primaryMode === 'lesson' ? lessonTask.titleText
        : (primaryMode === 'wrong' ? wrongTask.titleText
          : (primaryMode === 'literacy' ? literacyTask.titleText : dictationTask.titleText)),
      subText: primaryMode === 'lesson' ? lessonTask.subText
        : (primaryMode === 'wrong' ? wrongTask.subText
          : (primaryMode === 'literacy' ? literacyTask.subText : dictationTask.subText)),
      unitIndex: primaryMode === 'lesson' ? lessonTask.unitIndex : dictationTask.unitIndex
    },
    tasks: {
      lesson: lessonTask,
      dictation: dictationTask,
      literacy: literacyTask,
      wrong: wrongTask
    }
  };
}

module.exports = {
  deriveBookKey: deriveBookKey,
  countBookWrongs: countBookWrongs,
  buildTasks: buildTasks,
  // T2-C 连续学习 today-plan 复用（连续学习失败回退 practice-hub 原推荐，需要同一查找逻辑）
  findInProgress: findInProgress,
  findNotStarted: findNotStarted
};
