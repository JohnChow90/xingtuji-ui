/**
 * 学习进度本地存储模块（微信小程序适配版）
 *
 * 存储介质：wx.getStorageSync / wx.setStorageSync
 * 键名：'psa:progress'
 *
 * 状态机：not_started → in_progress → completed
 *   - 进入课程页 → in_progress
 *   - 所有互动题目答完 → completed
 *
 * 数据结构：
 *   {
 *     "g1/t1/chinese/u1/l1": { state: "in_progress", updatedAt: 1700000000000, answered: 2 },
 *     ...completed 的条目另有 completedAt（首次完成）/ lastCompletedAt（最近完成）/ scoreUpdatedAt
 *   }
 */

var STORAGE_KEY = 'psa:progress';
// R4 二轮 U3：进度按学生分档（读写统一走 student-store 薄封装，实际落盘 psa:s:<sid>:psa:progress）
var StudentStore = require('./student-store.js');
var STATE = {
  NOT_STARTED: 'not_started',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed'
};

/** 将 lessonPath 对象转为存储键字符串 */
function pathToKey(lessonPath) {
  return [lessonPath.gradeId, lessonPath.termId, lessonPath.subjectId, lessonPath.unitId, lessonPath.lessonId].join('/');
}

/** 读取全部进度数据 */
function readAll() {
  try {
    var raw = StudentStore.get(STORAGE_KEY);
    return raw || {};
  } catch (e) {
    return {};
  }
}

/** 写入全部进度数据（R13-⑤：不再静默失败——返回写入结果并留痕，供调用方回读校验） */
function writeAll(map) {
  try {
    StudentStore.set(STORAGE_KEY, map);
    return true;
  } catch (e) {
    console.warn('[progress] 进度存储写入失败（存储空间可能已满）', e);
    return false;
  }
}

/**
 * 获取单课进度
 * @param {object} lessonPath - { gradeId, termId, subjectId, unitId, lessonId }
 * @returns {'not_started'|'in_progress'|'completed'}
 */
function get(lessonPath) {
  var map = readAll();
  var entry = map[pathToKey(lessonPath)];
  return entry ? entry.state : STATE.NOT_STARTED;
}

/**
 * 设置单课进度
 * @param {object} lessonPath - { gradeId, termId, subjectId, unitId, lessonId }
 * @param {'not_started'|'in_progress'|'completed'} status
 * @param {object} [extra] - 附加字段（如 { score: 85 }，家长中心「平均分」数据源）
 */
function set(lessonPath, status, extra) {
  var map = readAll();
  var k = pathToKey(lessonPath);
  var entry = map[k] || { state: STATE.NOT_STARTED, updatedAt: 0, answered: 0 };
  entry.state = status;
  entry.updatedAt = Date.now();
  if (status === STATE.COMPLETED) {
    if (!entry.completedAt) entry.completedAt = Date.now();   // 首次完成时间，不覆盖
    entry.lastCompletedAt = Date.now();                        // 每次完成都刷新
    if (extra && typeof extra.score === 'number') entry.scoreUpdatedAt = Date.now();
  }
  if (extra && typeof extra === 'object') {
    for (var f in extra) entry[f] = extra[f];
  }
  map[k] = entry;
  // 渐进解锁 S7：学习进度云同步脏标记（防抖批量推送；push 时读最新 storage，先标记后写盘等价）
  try { require('./progress-sync.js').markDirty(STORAGE_KEY); } catch (e) {}
  return writeAll(map);
}

/**
 * 获取所有课程进度
 * @returns {Object<string, {state: string, updatedAt: number, answered: number}>}
 */
function getAll() {
  return readAll();
}

/**
 * 获取某年级某学期某科目的进度统计
 * @param {string} gradeId
 * @param {string} termId
 * @param {string} subjectId
 * @returns {{ total: number, completed: number, inProgress: number, notStarted: number, lessons: Array }}
 */
function getProgress(gradeId, termId, subjectId) {
  var prefix = gradeId + '/' + termId + '/' + subjectId + '/';
  var map = readAll();
  var total = 0;
  var completed = 0;
  var inProgress = 0;
  var notStarted = 0;
  var lessons = [];

  for (var key in map) {
    if (key.indexOf(prefix) === 0) {
      total++;
      var entry = map[key];
      lessons.push({
        path: key,
        state: entry.state,
        updatedAt: entry.updatedAt,
        answered: entry.answered || 0
      });
      if (entry.state === STATE.COMPLETED) completed++;
      else if (entry.state === STATE.IN_PROGRESS) inProgress++;
      else notStarted++;
    }
  }

  return {
    total: total,
    completed: completed,
    inProgress: inProgress,
    notStarted: notStarted,
    lessons: lessons
  };
}

module.exports = {
  STATE: STATE,
  get: get,
  set: set,
  getAll: getAll,
  getProgress: getProgress
};