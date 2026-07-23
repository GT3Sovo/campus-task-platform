const express = require('express');
const { TransactionModel } = require('../models');
const { requireAuth } = require('../middleware/auth');
const { deposit, withdraw } = require('../services/fundService');

const router = express.Router();

// 资金中心页面
router.get('/', requireAuth, async (req, res) => {
  const transactions = TransactionModel.listByUser(res.locals.user.id);
  const { UserModel } = require('../models');
  const user = UserModel.findById(res.locals.user.id);
  res.render('transactions/list', { transactions, user, typeLabels: getTypeLabels() });
});

// 充值的处理
router.post('/deposit', requireAuth, async (req, res) => {
  const amount = parseInt(req.body.amount);
  if (!amount || amount <= 0) {
    return res.redirect('/transactions');
  }

  try {
    deposit(res.locals.user.id, amount);
  } catch (err) {
    console.error('充值失败:', err.message);
  }

  res.redirect('/transactions');
});

// 取出
router.post('/withdraw', requireAuth, async (req, res) => {
  const amount = parseInt(req.body.amount);
  if (!amount || amount <= 0) {
    return res.redirect('/transactions');
  }

  try {
    withdraw(res.locals.user.id, amount);
  } catch (err) {
    console.error('取出失败:', err.message);
  }

  res.redirect('/transactions');
});

function getTypeLabels() {
  return {
    deposit: '充值',
    freeze: '冻结',
    unfreeze: '解冻',
    transfer_in: '收入',
    transfer_out: '支出',
    refund: '退款',
    withdraw: '取出'
  };
}

module.exports = router;