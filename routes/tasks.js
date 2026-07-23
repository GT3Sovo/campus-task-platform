const express = require('express');
const multer = require('multer');
const path = require('path');
const { TaskModel, UserModel } = require('../models');
const { requireAuth, requireRole } = require('../middleware/auth');
const { canTransition, getStatusLabel } = require('../services/taskStateMachine');
const { freezeFunds, settleFunds, refundFunds } = require('../services/fundService');
const { createNotification } = require('../services/notificationService');
const { updateCreditOnComplete } = require('../services/creditService');
const { penalizeViolation } = require('../services/creditService');
const { checkContent, briefReport } = require('../services/contentModeration');

const router = express.Router();
const campusLocations = require('../data/campus_locations.json');

// 文件上传配置
const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', 'uploads'),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// 任务大厅
router.get('/hall', requireAuth, async (req, res) => {
  const status = req.query.status || 'pending';
  const page = parseInt(req.query.page) || 1;
  const limit = 20;
  const offset = (page - 1) * limit;

  const isAdmin = res.locals.user.role === 'admin';
  const tasks = isAdmin
    ? TaskModel.listByStatus(status, limit, offset)
    : TaskModel.listByStatusPublic(status, res.locals.user.id, limit, offset);
  const total = isAdmin
    ? TaskModel.countByStatus(status)
    : TaskModel.countByStatusPublic(status, res.locals.user.id);
  const totalPages = Math.ceil(total / limit);

  res.render('tasks/list', {
    tasks,
    currentStatus: status,
    page, totalPages,
    getStatusLabel,
    statusLabels: {
      pending: '待接单', in_progress: '进行中', pending_review: '待验收',
      completed: '已完成的', disputed: '争议中'
    }
  });
});

// 发布任务页面
router.get('/create', requireAuth, requireRole('requester', 'admin'), (req, res) => {
  const user = UserModel.findById(res.locals.user.id);
  res.render('tasks/create', {
    error: null,
    user,
    categories: campusLocations.categories
  });
});

// 发布任务处理
router.post('/create', requireAuth, requireRole('requester', 'admin'), async (req, res) => {
  const { title, description, category, reward, location_name, lat, lng } = req.body;
  const rewardNum = parseInt(reward);
  const user = UserModel.findById(res.locals.user.id);

  if (!title || !description || !rewardNum || rewardNum <= 0) {
    return res.render('tasks/create', {
      error: '请完整填写任务信息，报酬必须大于0',
      user,
      categories: campusLocations.categories
    });
  }

  const available = user.balance - user.frozen_balance;
  if (available < rewardNum) {
    return res.render('tasks/create', {
      error: `可用余额不足（可用 ${available}，需要 ${rewardNum}）`,
      user,
      categories: campusLocations.categories
    });
  }

  // AI 内容审核（本地 + DeepSeek 双层）
  const moderation = await checkContent(title + ' ' + description);
  const report = briefReport(moderation);

  if (!moderation.safe) {
    penalizeViolation(res.locals.user.id, 'reject');
    return res.render('tasks/create', {
      error: `内容审核不通过：${moderation.reasons.slice(0, 3).join('；')}（信用分 -15）`,
      moderation,
      user,
      categories: campusLocations.categories
    });
  }

  const isFlagged = moderation.flagged ? 1 : 0;
  const flagReason = moderation.flagged ? moderation.reasons.slice(0, 3).join('；') : null;

  try {
    const task = TaskModel.create({
      requester_id: res.locals.user.id,
      title, description, category: category || 'other', reward: rewardNum,
      lat: lat || null,
      lng: lng || null,
      location_name: location_name || null
    });

    // 如果被标记，更新标记状态
    if (isFlagged) {
      const { getDB } = require('../database/init');
      getDB().prepare('UPDATE tasks SET is_flagged = 1, flag_reason = ? WHERE id = ?')
        .run(flagReason, task.id);
      penalizeViolation(res.locals.user.id, 'flag');
    }

    freezeFunds(res.locals.user.id, rewardNum, task.id);
    createNotification(res.locals.user.id, 'system',
      `任务 "${title}" 发布成功${isFlagged ? '（标记待审）' : ''}，报酬 ${rewardNum} 已冻结`);

    res.redirect('/tasks/detail/' + task.id);
  } catch (err) {
    res.render('tasks/create', { error: err.message, user, categories: campusLocations.categories });
  }
});

// 任务详情页
router.get('/detail/:id', requireAuth, async (req, res) => {
  const task = TaskModel.findById(req.params.id);
  if (!task) return res.status(404).send('任务不存在');

  // 标记待审任务：仅需求方本人和管理员可见
  if (task.is_flagged && res.locals.user.role !== 'admin' && task.requester_id !== res.locals.user.id) {
    return res.status(404).send('任务不存在');
  }

  const logs = TaskModel.getStatusLogs(req.params.id);
  const { ReviewModel } = require('../models');
  const reviews = task.status === 'completed' ? ReviewModel.findByTask(req.params.id) : [];
  const hasReviewed = ReviewModel.hasReviewed(req.params.id, res.locals.user.id);

  // 低信用警告：需求方信用 < 60 且查看者不是需求方本人
  const requester = UserModel.findById(task.requester_id);
  const lowCreditWarning = requester && requester.credit_score < 60 && res.locals.user.id !== task.requester_id;

  res.render('tasks/detail', { task, logs, reviews, hasReviewed, getStatusLabel, canTransition, lowCreditWarning });
});

// 接单
router.post('/:id/accept', requireAuth, requireRole('helper', 'admin'), async (req, res) => {
  const task = TaskModel.findById(req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'pending') return res.status(400).json({ error: '任务已被接单或不在可接状态' });
  if (task.requester_id === res.locals.user.id) return res.status(400).json({ error: '不能接自己的任务' });

  try {
    const { getDB } = require('../database/init');
    const db = getDB();
    const { transition } = require('../services/taskStateMachine');

    const txn = db.transaction(() => {
      transition(db, task.id, 'in_progress', res.locals.user.id, '接单方接单');
      TaskModel.updateHelper(task.id, res.locals.user.id);
    });

    txn();

    createNotification(task.requester_id, 'task_accepted',
      `您的任务 "${task.title}" 已被接单`, task.id);
    createNotification(res.locals.user.id, 'system',
      `您已接单任务 "${task.title}"`, task.id);

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 上传完成凭证
router.post('/:id/submit-evidence', requireAuth, upload.single('evidence'), async (req, res) => {
  const task = TaskModel.findById(req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'in_progress') return res.status(400).json({ error: '任务状态不允许提交凭证' });
  if (task.helper_id !== res.locals.user.id) return res.status(403).json({ error: '只有接单方可以提交凭证' });

  try {
    const { getDB } = require('../database/init');
    const db = getDB();
    const { transition } = require('../services/taskStateMachine');

    const evidencePath = req.file ? '/uploads/' + req.file.filename : null;

    const txn = db.transaction(() => {
      transition(db, task.id, 'pending_review', res.locals.user.id,
        req.body.remark || '接单方提交完成凭证');
      if (evidencePath) {
        TaskModel.updateEvidence(task.id, evidencePath);
      }
    });

    txn();

    createNotification(task.requester_id, 'task_status_changed',
      `任务 "${task.title}" 已完成，请验收`, task.id);

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 需求方验收确认
router.post('/:id/confirm', requireAuth, async (req, res) => {
  const task = TaskModel.findById(req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'pending_review') return res.status(400).json({ error: '任务状态不允许验收' });
  if (task.requester_id !== res.locals.user.id) return res.status(403).json({ error: '只有需求方可以验收' });

  try {
    const { getDB } = require('../database/init');
    const db = getDB();
    const { transition } = require('../services/taskStateMachine');

    const txn = db.transaction(() => {
      transition(db, task.id, 'completed', res.locals.user.id, '需求方验收确认');
    });

    txn();

    settleFunds(task.id, task.requester_id, task.helper_id, task.reward);
    updateCreditOnComplete(task.id, task.requester_id, task.helper_id);

    createNotification(task.helper_id, 'task_completed',
      `任务 "${task.title}" 已被需求方确认完成，报酬已到账`, task.id);
    createNotification(task.requester_id, 'system',
      `任务 "${task.title}" 已完成，请为对方评价`, task.id);

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 发起争议（支持图片上传）
router.post('/:id/dispute', requireAuth, upload.single('dispute_image'), async (req, res) => {
  const task = TaskModel.findById(req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status === 'completed') {
    return res.status(400).json({ error: '已完成的任务不能发起争议' });
  }
  if (task.requester_id !== res.locals.user.id && task.helper_id !== res.locals.user.id) {
    return res.status(403).json({ error: '只有任务参与方可以发起争议' });
  }

  const reason = req.body.reason;
  if (!reason) return res.status(400).json({ error: '请填写争议原因' });

  const imagePath = req.file ? '/uploads/' + req.file.filename : null;

  // 拼接已有图片
  function appendImage(existingJson, newPath) {
    if (!newPath) return existingJson;
    let arr = [];
    try { arr = JSON.parse(existingJson || '[]'); } catch (e) { arr = []; }
    if (!Array.isArray(arr)) arr = [];
    arr.push(newPath);
    return JSON.stringify(arr);
  }

  // 如果已经处于争议状态，则另一方可以追加申诉理由
  if (task.status === 'disputed') {
    const isRequester = res.locals.user.id === task.requester_id;
    const isHelper = res.locals.user.id === task.helper_id;

    const existingDispute = task.dispute_reason || '';
    const marker = isRequester ? '需求方' : '接单方';
    if (existingDispute.includes(`【${marker}】`)) {
      return res.status(400).json({ error: '您已经提交过争议/申诉了' });
    }

    const newReason = existingDispute
      ? `${existingDispute}\n---【${marker}申诉】---\n${reason}`
      : `【${marker}】${reason}`;

    const db = getDB();
    db.prepare('UPDATE tasks SET dispute_reason = ?, dispute_images = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(newReason, appendImage(task.dispute_images, imagePath), task.id);

    const otherParty = isRequester ? task.helper_id : task.requester_id;
    createNotification(otherParty, 'dispute',
      `任务 "${task.title}" 对方已提交申诉`, task.id);

    return res.json({ success: true });
  }

  // 首次发起争议
  if (['completed'].includes(task.status)) {
    return res.status(400).json({ error: '当前状态不允许发起争议' });
  }

  try {
    const { getDB } = require('../database/init');
    const db = getDB();
    const { transition } = require('../services/taskStateMachine');

    const isRequester = res.locals.user.id === task.requester_id;
    const marker = isRequester ? '需求方' : '接单方';

    const txn = db.transaction(() => {
      transition(db, task.id, 'disputed', res.locals.user.id, `发起争议: ${reason}`);
      TaskModel.setDispute(task.id, `【${marker}】${reason}`);
      if (imagePath) {
        db.prepare('UPDATE tasks SET dispute_images = ? WHERE id = ?')
          .run(JSON.stringify([imagePath]), task.id);
      }
    });

    txn();

    const otherParty = task.requester_id === res.locals.user.id ? task.helper_id : task.requester_id;
    createNotification(otherParty, 'dispute',
      `任务 "${task.title}" 已被发起争议，请前往申诉`, task.id);

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 取消任务（仅需求方本人，仅 pending 状态）
router.post('/:id/cancel', requireAuth, async (req, res) => {
  const task = TaskModel.findById(req.params.id);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  if (task.status !== 'pending') return res.status(400).json({ error: '只能取消待接单状态的任务' });
  if (task.requester_id !== res.locals.user.id && res.locals.user.role !== 'admin') {
    return res.status(403).json({ error: '只有需求方本人或管理员可以取消任务' });
  }

  try {
    const { getDB } = require('../database/init');
    const db = getDB();
    const { transition } = require('../services/taskStateMachine');

    const txn = db.transaction(() => {
      transition(db, task.id, 'cancelled', res.locals.user.id, '需求方取消任务');
    });
    txn();

    refundFunds(task.id, task.requester_id, task.reward);

    createNotification(task.requester_id, 'system',
      `任务 "${task.title}" 已取消，冻结报酬 ${task.reward} 已退回`, task.id);

    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 我的任务
router.get('/my', requireAuth, async (req, res) => {
  const tasks = TaskModel.listByUser(res.locals.user.id, res.locals.user.role === 'helper' ? 'helper' : 'requester');
  res.render('tasks/my', { tasks, getStatusLabel });
});

module.exports = router;