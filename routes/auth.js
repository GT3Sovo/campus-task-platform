const express = require('express');
const bcrypt = require('bcryptjs');
const { UserModel } = require('../models');
const { generateToken } = require('../middleware/auth');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 注册页面
router.get('/register', (req, res) => {
  res.locals.user = null;
  res.render('register', { error: null });
});

// 注册处理
router.post('/register', (req, res) => {
  const { username, password, role, invite_code } = req.body;

  if (!username || !password) {
    return res.render('register', { error: '用户名和密码不能为空' });
  }

  if (username.length < 3 || password.length < 6) {
    return res.render('register', { error: '用户名至少3位，密码至少6位' });
  }

  let finalRole = role || 'requester';

  // 管理员需要邀请码（在角色校验之前判断）
  if (finalRole === 'admin') {
    if (invite_code !== process.env.ADMIN_INVITE_CODE) {
      return res.render('register', { error: '管理员邀请码不正确' });
    }
  }

  if (!['requester', 'helper', 'admin'].includes(finalRole)) {
    finalRole = 'requester';
  }

  const existing = UserModel.findByUsername(username);
  if (existing) {
    return res.render('register', { error: '用户名已被注册' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  UserModel.create(username, passwordHash, finalRole);

  const user = UserModel.findByUsername(username);
  const token = generateToken(user);
  res.cookie('token', token, { httpOnly: true, maxAge: 86400000 });
  res.redirect('/dashboard?token=' + token);
});

// 登录页面
router.get('/login', (req, res) => {
  res.locals.user = null;
  res.render('login', { error: null });
});

// 登录处理
router.post('/login', (req, res) => {
  const { username, password } = req.body;

  const user = UserModel.findByUsername(username);
  if (!user) {
    res.locals.user = null;
    return res.render('login', { error: '用户名或密码错误' });
  }

  if (!bcrypt.compareSync(password, user.password_hash)) {
    res.locals.user = null;
    return res.render('login', { error: '用户名或密码错误' });
  }

  const token = generateToken(user);
  res.cookie('token', token, { httpOnly: true, maxAge: 86400000 });
  res.redirect('/dashboard?token=' + token);
});

// 登出
router.get('/logout', (req, res) => {
  res.clearCookie('token');
  res.redirect('/auth/login');
});

// 获取当前用户信息 API
router.get('/me', requireAuth, (req, res) => {
  const user = UserModel.findById(res.locals.user.id);
  res.json(user);
});

module.exports = router;