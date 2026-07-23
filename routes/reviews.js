const express = require('express');
const { ReviewModel } = require('../models');
const { requireAuth } = require('../middleware/auth');
const { updateCreditOnReview } = require('../services/creditService');
const { createNotification } = require('../services/notificationService');
const { getDB } = require('../database/init');

const router = express.Router();

// 提交评价
router.post('/submit', requireAuth, async (req, res) => {
  const { task_id, rating, comment } = req.body;
  const ratingNum = parseInt(rating);

  if (!task_id || !ratingNum || ratingNum < 1 || ratingNum > 5) {
    return res.status(400).json({ error: '请提供有效的评价信息' });
  }

  const db = getDB();
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(task_id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'completed') return res.status(400).json({ error: '只能评价已完成的任务' });
  if (task.requester_id !== res.locals.user.id && task.helper_id !== res.locals.user.id) {
    return res.status(403).json({ error: '只有任务参与方可以评价' });
  }

  if (ReviewModel.hasReviewed(task_id, res.locals.user.id)) {
    return res.status(400).json({ error: '您已经评价过该任务' });
  }

  const targetUserId = res.locals.user.id === task.requester_id ? task.helper_id : task.requester_id;

  ReviewModel.create({
    task_id,
    reviewer_id: res.locals.user.id,
    target_user_id: targetUserId,
    rating: ratingNum,
    comment: comment || ''
  });

  updateCreditOnReview(targetUserId, ratingNum);
  createNotification(targetUserId, 'new_review',
    `您在任务 "${task.title}" 中收到了新评价（${ratingNum} 星）`, parseInt(task_id));

  res.json({ success: true });
});

// 用户收到的评价列表
router.get('/received', requireAuth, async (req, res) => {
  const reviews = ReviewModel.findByUser(res.locals.user.id);
  res.render('reviews/list', { reviews });
});

module.exports = router;