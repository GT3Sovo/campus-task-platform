const { getDB } = require('../database/init');

const UserModel = {
  db() { return getDB(); },

  create(username, passwordHash, role = 'requester') {
    return this.db().prepare(
      'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)'
    ).run(username, passwordHash, role);
  },

  findByUsername(username) {
    return this.db().prepare('SELECT * FROM users WHERE username = ?').get(username);
  },

  findById(id) {
    return this.db().prepare('SELECT id, username, role, balance, frozen_balance, credit_score, lat, lng, location_name, created_at FROM users WHERE id = ?').get(id);
  },

  getBalance(userId) {
    return this.db().prepare('SELECT balance, frozen_balance FROM users WHERE id = ?').get(userId);
  },

  all() {
    return this.db().prepare('SELECT id, username, role, balance, frozen_balance, credit_score, created_at FROM users ORDER BY id').all();
  }
};

const TaskModel = {
  db() { return getDB(); },

  create(data) {
    const result = this.db().prepare(
      `INSERT INTO tasks (requester_id, title, description, category, reward, lat, lng, location_name)
       VALUES (@requester_id, @title, @description, @category, @reward, @lat, @lng, @location_name)`
    ).run(data);
    return this.db().prepare('SELECT * FROM tasks WHERE id = ?').get(result.lastInsertRowid);
  },

  findById(id) {
    return this.db().prepare(`
      SELECT t.*,
             r.username AS requester_name, r.credit_score AS requester_credit,
             h.username AS helper_name, h.credit_score AS helper_credit
      FROM tasks t
      JOIN users r ON t.requester_id = r.id
      LEFT JOIN users h ON t.helper_id = h.id
      WHERE t.id = ?
    `).get(id);
  },

  listByStatus(status, limit = 20, offset = 0) {
    const query = status
      ? `SELECT t.*, r.username AS requester_name
         FROM tasks t JOIN users r ON t.requester_id = r.id
         WHERE t.status = ? ORDER BY t.created_at DESC LIMIT ? OFFSET ?`
      : `SELECT t.*, r.username AS requester_name
         FROM tasks t JOIN users r ON t.requester_id = r.id
         ORDER BY t.created_at DESC LIMIT ? OFFSET ?`;

    const params = status ? [status, limit, offset] : [limit, offset];
    return this.db().prepare(query).all(...params);
  },

  countByStatus(status) {
    const query = status
      ? 'SELECT COUNT(*) AS count FROM tasks WHERE status = ?'
      : 'SELECT COUNT(*) AS count FROM tasks';
    const params = status ? [status] : [];
    return this.db().prepare(query).get(...params).count;
  },

  // 公开查询：排除他人被标记任务（需求方自己和管理员可见全部）
  listByStatusPublic(status, userId, limit = 20, offset = 0) {
    const query = status
      ? `SELECT t.*, r.username AS requester_name
         FROM tasks t JOIN users r ON t.requester_id = r.id
         WHERE t.status = ? AND (t.is_flagged = 0 OR t.requester_id = ?)
         ORDER BY t.created_at DESC LIMIT ? OFFSET ?`
      : `SELECT t.*, r.username AS requester_name
         FROM tasks t JOIN users r ON t.requester_id = r.id
         WHERE (t.is_flagged = 0 OR t.requester_id = ?)
         ORDER BY t.created_at DESC LIMIT ? OFFSET ?`;
    const params = status ? [status, userId, limit, offset] : [userId, limit, offset];
    return this.db().prepare(query).all(...params);
  },

  countByStatusPublic(status, userId) {
    const query = status
      ? 'SELECT COUNT(*) AS count FROM tasks WHERE status = ? AND (is_flagged = 0 OR requester_id = ?)'
      : 'SELECT COUNT(*) AS count FROM tasks WHERE (is_flagged = 0 OR requester_id = ?)';
    const params = status ? [status, userId] : [userId];
    return this.db().prepare(query).get(...params).count;
  },

  listByUser(userId, role) {
    const field = role === 'requester' ? 'requester_id' : 'helper_id';
    return this.db().prepare(
      `SELECT t.*, r.username AS requester_name, h.username AS helper_name
       FROM tasks t
       JOIN users r ON t.requester_id = r.id
       LEFT JOIN users h ON t.helper_id = h.id
       WHERE t.${field} = ? ORDER BY t.created_at DESC`
    ).all(userId);
  },

  updateHelper(taskId, helperId) {
    return this.db().prepare(
      'UPDATE tasks SET helper_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(helperId, taskId);
  },

  updateEvidence(taskId, evidencePath) {
    return this.db().prepare(
      'UPDATE tasks SET evidence_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(evidencePath, taskId);
  },

  updateStatus(taskId, status) {
    return this.db().prepare(
      'UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(status, taskId);
  },

  setDispute(taskId, reason) {
    return this.db().prepare(
      'UPDATE tasks SET dispute_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(reason, taskId);
  },

  adminResolve(taskId, resolution, rewardAmount) {
    return this.db().prepare(
      'UPDATE tasks SET admin_resolution = ?, admin_resolution_reward_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(resolution, rewardAmount || null, taskId);
  },

  getStatusLogs(taskId) {
    return this.db().prepare(
      `SELECT l.*, u.username AS operator_name
       FROM task_status_logs l
       JOIN users u ON l.operator_id = u.id
       WHERE l.task_id = ? ORDER BY l.created_at ASC`
    ).all(taskId);
  },

  stats() {
    const db = this.db();
    return {
      total: db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count,
      pending: db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'pending'").get().count,
      inProgress: db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'in_progress'").get().count,
      completed: db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'completed'").get().count,
      disputed: db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'disputed'").get().count
    };
  }
};

const TransactionModel = {
  db() { return getDB(); },

  listByUser(userId, limit = 50) {
    return this.db().prepare(
      'SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    ).all(userId, limit);
  },

  listAll(limit = 100) {
    return this.db().prepare(
      `SELECT t.*, u.username
       FROM transactions t JOIN users u ON t.user_id = u.id
       ORDER BY t.created_at DESC LIMIT ?`
    ).all(limit);
  }
};

const ReviewModel = {
  db() { return getDB(); },

  create(data) {
    return this.db().prepare(
      `INSERT INTO reviews (task_id, reviewer_id, target_user_id, rating, comment)
       VALUES (@task_id, @reviewer_id, @target_user_id, @rating, @comment)`
    ).run(data);
  },

  findByTask(taskId) {
    return this.db().prepare(
      `SELECT r.*, u.username AS reviewer_name
       FROM reviews r JOIN users u ON r.reviewer_id = u.id
       WHERE r.task_id = ?`
    ).all(taskId);
  },

  findByUser(userId) {
    return this.db().prepare(
      `SELECT r.*, u.username AS reviewer_name, t.title AS task_title
       FROM reviews r
       JOIN users u ON r.reviewer_id = u.id
       JOIN tasks t ON r.task_id = t.id
       WHERE r.target_user_id = ? ORDER BY r.created_at DESC`
    ).all(userId);
  },

  hasReviewed(taskId, userId) {
    const row = this.db().prepare(
      'SELECT COUNT(*) AS count FROM reviews WHERE task_id = ? AND reviewer_id = ?'
    ).get(taskId, userId);
    return row.count > 0;
  }
};

const NotificationModel = {
  db() { return getDB(); },

  listByUser(userId, limit = 50) {
    return this.db().prepare(
      'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    ).all(userId, limit);
  },

  markRead(notificationId, userId) {
    return this.db().prepare(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?'
    ).run(notificationId, userId);
  },

  markAllRead(userId) {
    return this.db().prepare(
      'UPDATE notifications SET is_read = 1 WHERE user_id = ?'
    ).run(userId);
  },

  unreadCount(userId) {
    return this.db().prepare(
      'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0'
    ).get(userId).count;
  }
};

module.exports = { UserModel, TaskModel, TransactionModel, ReviewModel, NotificationModel };