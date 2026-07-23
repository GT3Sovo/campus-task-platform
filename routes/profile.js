const express = require('express');
const { UserModel } = require('../models');
const { requireAuth } = require('../middleware/auth');
const { getDB } = require('../database/init');
const { getGroupedPOIs, getPOI } = require('../data/campus_location_pois');

const router = express.Router();

// 个人资料页面
router.get('/', requireAuth, async (req, res) => {
  const user = UserModel.findById(res.locals.user.id);
  const groupedPOIs = getGroupedPOIs().filter(g => g.category === '宿舍');
  res.render('profile', { user, groupedPOIs, message: null, error: null });
});

// 更新位置 (从地标选择)
router.post('/location', requireAuth, async (req, res) => {
  const { poi_id } = req.body;
  const groupedPOIs = getGroupedPOIs().filter(g => g.category === '宿舍');

  if (!poi_id) {
    const user = UserModel.findById(res.locals.user.id);
    return res.render('profile', { user, groupedPOIs, error: '请选择一个地标', message: null });
  }

  const poi = getPOI(poi_id);
  if (!poi) {
    const user = UserModel.findById(res.locals.user.id);
    return res.render('profile', { user, groupedPOIs, error: '无效的地标', message: null });
  }

  const db = getDB();
  db.prepare('UPDATE users SET lat = ?, lng = ?, location_name = ? WHERE id = ?')
    .run(poi.lat, poi.lng, poi.name, res.locals.user.id);

  const user = UserModel.findById(res.locals.user.id);
  res.render('profile', { user, groupedPOIs, message: `位置已更新为「${poi.name}」，任务大厅可按距离排序`, error: null });
});

module.exports = router;