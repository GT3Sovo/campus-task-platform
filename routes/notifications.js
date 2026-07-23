const express = require('express');
const { NotificationModel } = require('../models');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 通知列表
router.get('/', requireAuth, async (req, res) => {
  const notifications = NotificationModel.listByUser(res.locals.user.id);
  const unreadCount = NotificationModel.unreadCount(res.locals.user.id);
  res.render('notifications', { notifications, unreadCount });
});

// 标记已读
router.post('/:id/read', requireAuth, async (req, res) => {
  NotificationModel.markRead(req.params.id, res.locals.user.id);
  res.json({ success: true });
});

// 全部标记已读
router.post('/read-all', requireAuth, async (req, res) => {
  NotificationModel.markAllRead(res.locals.user.id);
  res.json({ success: true });
});

// API：获取未读数量
router.get('/unread-count', requireAuth, async (req, res) => {
  const count = NotificationModel.unreadCount(res.locals.user.id);
  res.json({ count });
});

module.exports = router;