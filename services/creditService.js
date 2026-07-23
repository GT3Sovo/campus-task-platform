/**
 * 信用分服务
 * 初始分 100
 * 扣分项：接单后超时未操作 (-5)、争议败诉 (-10)
 * 加分项：完成任务获好评 (+2/次)
 * 评分影响：rating 1→-3, 2→-1, 3→0, 4→+1, 5→+3
 */
const { getDB } = require('../database/init');

function getDBInstance() {
  return getDB();
}

/**
 * 任务完成时更新双方信用分
 */
function updateCreditOnComplete(taskId, requesterId, helperId) {
  const db = getDBInstance();

  // 接单方：完成一次任务 +2
  const helper = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(helperId);
  if (helper) {
    db.prepare('UPDATE users SET credit_score = MAX(0, ?) WHERE id = ?')
      .run(helper.credit_score + 2, helperId);
  }
}

/**
 * 评价后更新被评者信用分
 */
function updateCreditOnReview(targetUserId, rating) {
  const db = getDBInstance();
  const scoreMap = { 1: -3, 2: -1, 3: 0, 4: 1, 5: 3 };
  const delta = scoreMap[rating] || 0;

  const user = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(targetUserId);
  if (user) {
    const newScore = Math.max(0, Math.min(200, user.credit_score + delta));
    db.prepare('UPDATE users SET credit_score = ? WHERE id = ?').run(newScore, targetUserId);
  }
}

/**
 * 接单超时违约扣分
 */
function penalizeTimeout(userId) {
  const db = getDBInstance();
  const user = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(userId);
  if (user) {
    const newScore = Math.max(0, user.credit_score - 5);
    db.prepare('UPDATE users SET credit_score = ? WHERE id = ?').run(newScore, userId);
  }
}

/**
 * 争议败诉扣分
 */
function penalizeDisputeLoss(userId) {
  const db = getDBInstance();
  const user = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(userId);
  if (user) {
    const newScore = Math.max(0, user.credit_score - 10);
    db.prepare('UPDATE users SET credit_score = ? WHERE id = ?').run(newScore, userId);
  }
}

/**
 * 违规内容扣分
 * severity: 'reject' → -15, 'flag' → -5
 */
function penalizeViolation(userId, severity) {
  const db = getDBInstance();
  const user = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(userId);
  if (user) {
    const deduction = severity === 'reject' ? 15 : 5;
    const newScore = Math.max(0, user.credit_score - deduction);
    db.prepare('UPDATE users SET credit_score = ? WHERE id = ?').run(newScore, userId);
    return deduction;
  }
  return 0;
}

module.exports = { updateCreditOnComplete, updateCreditOnReview, penalizeTimeout, penalizeDisputeLoss, penalizeViolation };