/**
 * 任务状态机
 * 状态流转规则：
 *   pending         → in_progress      (接单方接单)
 *   pending         → cancelled        (需求方取消，仅限无人接单)
 *   in_progress     → pending_review   (接单方上传凭证)
 *   pending_review  → completed        (需求方验收确认)
 *   pending_review  → disputed         (需求方申诉)
 *   in_progress     → disputed         (接单方申诉)
 *   pending         → disputed         (管理员介入)
 *   disputed        → completed        (管理员裁决)
 */

const VALID_TRANSITIONS = {
  pending:       ['in_progress', 'disputed', 'cancelled'],
  in_progress:   ['pending_review', 'disputed'],
  pending_review:['completed', 'disputed'],
  disputed:      ['completed'],
  completed:     [],
  cancelled:     []
};

const STATUS_LABELS = {
  pending:        '待接单',
  in_progress:    '进行中',
  pending_review: '待验收',
  completed:      '已完成',
  disputed:       '争议中',
  cancelled:      '已取消'
};

function canTransition(fromStatus, toStatus) {
  if (!VALID_TRANSITIONS[fromStatus]) return false;
  return VALID_TRANSITIONS[fromStatus].includes(toStatus);
}

function getStatusLabel(status) {
  return STATUS_LABELS[status] || status;
}

/**
 * 执行状态变更：校验 → 更新任务 → 写入日志
 * 调用方需自行管理事务
 */
function transition(db, taskId, toStatus, operatorId, remark = '') {
  const task = db.prepare('SELECT id, status FROM tasks WHERE id = ?').get(taskId);
  if (!task) {
    throw new Error('任务不存在');
  }

  if (!canTransition(task.status, toStatus)) {
    throw new Error(`不允许从 [${getStatusLabel(task.status)}] 变更为 [${getStatusLabel(toStatus)}]`);
  }

  db.prepare('UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(toStatus, taskId);

  db.prepare(
    'INSERT INTO task_status_logs (task_id, from_status, to_status, operator_id, remark) VALUES (?, ?, ?, ?, ?)'
  ).run(taskId, task.status, toStatus, operatorId, remark);

  return { from: task.status, to: toStatus };
}

module.exports = { canTransition, getStatusLabel, transition, STATUS_LABELS, VALID_TRANSITIONS };