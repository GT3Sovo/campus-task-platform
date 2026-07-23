const express = require('express');
const { TaskModel, UserModel, TransactionModel } = require('../models');
const { requireAuth, requireRole } = require('../middleware/auth');
const { getDB } = require('../database/init');
const { transition, getStatusLabel } = require('../services/taskStateMachine');
const { refundFunds, settleFunds } = require('../services/fundService');
const { createNotification, broadcastNotification } = require('../services/notificationService');

const router = express.Router();

// 管理员仪表盘
router.get('/dashboard', requireAuth, requireRole('admin'), async (req, res) => {
  const stats = TaskModel.stats();
  const userCount = getDB().prepare('SELECT COUNT(*) AS count FROM users').get().count;
  const disputedTasks = getDB().prepare(`
    SELECT t.*, r.username AS requester_name, r.credit_score AS requester_credit,
           h.username AS helper_name, h.credit_score AS helper_credit
    FROM tasks t
    JOIN users r ON t.requester_id = r.id
    LEFT JOIN users h ON t.helper_id = h.id
    WHERE t.status = 'disputed'
    ORDER BY t.updated_at DESC
  `).all();

  const flaggedCount = getDB().prepare('SELECT COUNT(*) AS count FROM tasks WHERE is_flagged = 1').get().count;

  res.render('admin/dashboard', { stats, userCount, disputedTasks, flaggedCount });
});

// 所有任务管理
router.get('/tasks', requireAuth, requireRole('admin'), async (req, res) => {
  const status = req.query.status || '';
  const tasks = TaskModel.listByStatus(status || null, 50, 0);
  res.render('admin/tasks', {
    tasks,
    currentStatus: status,
    getStatusLabel,
    statusLabel: {
      '': '全部',
      pending: '待接单',
      in_progress: '进行中',
      pending_review: '待验收',
      completed: '已完成',
      disputed: '争议中'
    }
  });
});

// 所有用户管理
router.get('/users', requireAuth, requireRole('admin'), async (req, res) => {
  const users = UserModel.all();
  res.render('admin/users', { users });
});

// 资金流水
router.get('/transactions', requireAuth, requireRole('admin'), async (req, res) => {
  const transactions = TransactionModel.listAll();
  res.render('admin/transactions', { transactions });
});

// 争议裁决
router.post('/resolve-dispute/:taskId', requireAuth, requireRole('admin'), async (req, res) => {
  const { resolution, reward_to_helper, requester_credit_deduct, helper_credit_deduct } = req.body;
  // reward_to_helper: 'all' | 'none' | amount
  // requester_credit_deduct: 扣需求方信用分 (0 或不传表示不扣)
  // helper_credit_deduct: 扣接单方信用分 (0 或不传表示不扣)

  const task = TaskModel.findById(req.params.taskId);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'disputed') return res.status(400).json({ error: '任务不在争议状态' });

  const db = getDB();
  const amount = task.reward;

  try {
    const txn = db.transaction(() => {
      transition(db, task.id, 'completed', res.locals.user.id,
        `管理员裁决: ${resolution || '无'}`);

      TaskModel.adminResolve(task.id, resolution, reward_to_helper === 'all' ? amount : (reward_to_helper === 'none' ? 0 : parseInt(reward_to_helper)));

      // 手动扣除信用分
      const reqDeduct = parseInt(requester_credit_deduct) || 0;
      const helpDeduct = parseInt(helper_credit_deduct) || 0;

      // 记录扣分值到任务表，供用户查看
      db.prepare('UPDATE tasks SET resolution_requester_deduct = ?, resolution_helper_deduct = ? WHERE id = ?')
        .run(reqDeduct, helpDeduct, task.id);

      if (reqDeduct > 0 && task.requester_id) {
        const reqUser = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(task.requester_id);
        if (reqUser) {
          const newScore = Math.max(0, reqUser.credit_score - reqDeduct);
          db.prepare('UPDATE users SET credit_score = ? WHERE id = ?').run(newScore, task.requester_id);
        }
      }

      if (helpDeduct > 0 && task.helper_id) {
        const helpUser = db.prepare('SELECT credit_score FROM users WHERE id = ?').get(task.helper_id);
        if (helpUser) {
          const newScore = Math.max(0, helpUser.credit_score - helpDeduct);
          db.prepare('UPDATE users SET credit_score = ? WHERE id = ?').run(newScore, task.helper_id);
        }
      }
    });

    txn();

    if (reward_to_helper === 'all') {
      settleFunds(task.id, task.requester_id, task.helper_id, amount);
    } else if (reward_to_helper === 'none') {
      refundFunds(task.id, task.requester_id, amount);
    } else {
      const helperAmount = parseInt(reward_to_helper) || 0;
      if (helperAmount > 0 && helperAmount < amount) {
        settleFunds(task.id, task.requester_id, task.helper_id, helperAmount);
        refundFunds(task.id, task.requester_id, amount - helperAmount);
      } else if (helperAmount >= amount) {
        settleFunds(task.id, task.requester_id, task.helper_id, amount);
      } else {
        refundFunds(task.id, task.requester_id, amount);
      }
    }

    createNotification(task.requester_id, 'admin_resolved',
      `争议任务 "${task.title}" 已被管理员裁决: ${resolution}`, task.id);
    if (task.helper_id) {
      createNotification(task.helper_id, 'admin_resolved',
        `争议任务 "${task.title}" 已被管理员裁决: ${resolution}`, task.id);
    }

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 管理员强制取消任务
router.post('/cancel-task/:taskId', requireAuth, requireRole('admin'), async (req, res) => {
  const task = TaskModel.findById(req.params.taskId);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status === 'completed') return res.status(400).json({ error: '已完成的任务不能取消' });

  const db = getDB();
  try {
    const txn = db.transaction(() => {
      transition(db, task.id, 'disputed', res.locals.user.id, '管理员强制取消');
    });
    txn();

    if (task.status === 'pending') {
      refundFunds(task.id, task.requester_id, task.reward);
    }

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 查看标记任务
router.get('/flagged', requireAuth, requireRole('admin'), async (req, res) => {
  const flaggedTasks = getDB().prepare(`
    SELECT t.*, r.username AS requester_name, h.username AS helper_name
    FROM tasks t
    JOIN users r ON t.requester_id = r.id
    LEFT JOIN users h ON t.helper_id = h.id
    WHERE t.is_flagged = 1
    ORDER BY t.created_at DESC
  `).all();

  res.render('admin/flagged', { flaggedTasks, getStatusLabel });
});

// 审核通过（清除标记）
router.post('/approve-flag/:taskId', requireAuth, requireRole('admin'), async (req, res) => {
  const task = TaskModel.findById(req.params.taskId);
  if (!task) return res.status(404).json({ error: '任务不存在' });

  getDB().prepare('UPDATE tasks SET is_flagged = 0, flag_reason = NULL WHERE id = ?')
    .run(req.params.taskId);

  createNotification(task.requester_id, 'system',
    `任务 "${task.title}" 已通过内容审核`, task.id);

  res.json({ success: true });
});

// 驳回标记任务
router.post('/reject-flag/:taskId', requireAuth, requireRole('admin'), async (req, res) => {
  const task = TaskModel.findById(req.params.taskId);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status === 'completed') return res.status(400).json({ error: '已完成的任务不能驳回' });

  const db = getDB();
  try {
    const txn = db.transaction(() => {
      transition(db, task.id, 'disputed', res.locals.user.id, '内容审核未通过，管理员驳回');
      db.prepare('UPDATE tasks SET is_flagged = 0, flag_reason = NULL WHERE id = ?')
        .run(req.params.taskId);
    });
    txn();

    refundFunds(task.id, task.requester_id, task.reward);
    createNotification(task.requester_id, 'system',
      `任务 "${task.title}" 内容审核未通过，已被驳回`, task.id);

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 发送公告
router.post('/broadcast', requireAuth, requireRole('admin'), async (req, res) => {
  const { content } = req.body;
  if (!content) return res.status(400).json({ error: '公告内容不能为空' });
  broadcastNotification(content);
  res.json({ success: true });
});

module.exports = router;