/**
 * 资金服务 —— 冻结 / 解冻 / 转账，全部在事务中完成，保证原子性
 */
const { getDB } = require('../database/init');

function getDBInstance() {
  return getDB();
}

/**
 * 冻结余额：发布任务时调用
 * 需求方 available = balance - frozen_balance
 * 成功后冻结对应金额，写入 freeze 流水
 */
function freezeFunds(requesterId, amount, taskId) {
  const db = getDBInstance();
  const freezeTransaction = db.transaction(() => {
    const user = db.prepare('SELECT balance, frozen_balance FROM users WHERE id = ?').get(requesterId);
    if (!user) throw new Error('用户不存在');

    const available = user.balance - user.frozen_balance;
    if (available < amount) {
      throw new Error(`余额不足：可用 ${available}，需要 ${amount}`);
    }

    const newFrozen = user.frozen_balance + amount;
    db.prepare('UPDATE users SET frozen_balance = ? WHERE id = ?').run(newFrozen, requesterId);

    db.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, related_task_id, description)
       VALUES (?, 'freeze', ?, ?, ?, ?, ?)`
    ).run(
      requesterId, amount,
      user.balance - user.frozen_balance,
      user.balance - newFrozen,
      taskId,
      `冻结任务 #${taskId} 报酬 ${amount}`
    );
  });

  freezeTransaction();
}

/**
 * 结算：任务完成时，需求方冻结资金 → 接单方余额
 */
function settleFunds(taskId, requesterId, helperId, amount) {
  const db = getDBInstance();
  const settleTransaction = db.transaction(() => {
    const requester = db.prepare('SELECT balance, frozen_balance FROM users WHERE id = ?').get(requesterId);
    const helper = db.prepare('SELECT balance FROM users WHERE id = ?').get(helperId);
    if (!requester || !helper) throw new Error('用户不存在');

    if (requester.frozen_balance < amount) {
      throw new Error(`冻结金额不足：冻结 ${requester.frozen_balance}，需要 ${amount}`);
    }

    // 需求方：解冻 + 扣余额
    const reqNewFrozen = requester.frozen_balance - amount;
    const reqNewBalance = requester.balance - amount;
    db.prepare('UPDATE users SET balance = ?, frozen_balance = ? WHERE id = ?')
      .run(reqNewBalance, reqNewFrozen, requesterId);

    // 需求方流水：支出
    db.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, related_task_id, description)
       VALUES (?, 'transfer_out', ?, ?, ?, ?, ?)`
    ).run(requesterId, amount, requester.balance, reqNewBalance, taskId, `任务 #${taskId} 支付报酬`);

    // 接单方：加余额
    const helperNewBalance = helper.balance + amount;
    db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(helperNewBalance, helperId);

    // 接单方流水：收入
    db.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, related_task_id, description)
       VALUES (?, 'transfer_in', ?, ?, ?, ?, ?)`
    ).run(helperId, amount, helper.balance, helperNewBalance, taskId, `任务 #${taskId} 获得报酬`);
  });

  settleTransaction();
}

/**
 * 退款：争议裁决 → 退还给需求方
 */
function refundFunds(taskId, requesterId, amount) {
  const db = getDBInstance();
  const refundTransaction = db.transaction(() => {
    const requester = db.prepare('SELECT balance, frozen_balance FROM users WHERE id = ?').get(requesterId);
    if (!requester) throw new Error('用户不存在');

    const actualRefund = Math.min(amount, requester.frozen_balance);
    if (actualRefund <= 0) return;

    const newFrozen = requester.frozen_balance - actualRefund;
    const newBalance = requester.balance;

    db.prepare('UPDATE users SET frozen_balance = ? WHERE id = ?').run(newFrozen, requesterId);

    db.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, related_task_id, description)
       VALUES (?, 'refund', ?, ?, ?, ?, ?)`
    ).run(
      requesterId, actualRefund,
      requester.balance - requester.frozen_balance,
      newBalance - newFrozen,
      taskId,
      `任务 #${taskId} 争议退款 ${actualRefund}`
    );
  });

  refundTransaction();
}

/**
 * 充值
 */
function deposit(userId, amount) {
  const db = getDBInstance();
  const depositTransaction = db.transaction(() => {
    const user = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
    if (!user) throw new Error('用户不存在');

    const newBalance = user.balance + amount;
    db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(newBalance, userId);

    db.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, description)
       VALUES (?, 'deposit', ?, ?, ?, ?)`
    ).run(userId, amount, user.balance, newBalance, `充值 ${amount}`);
  });

  depositTransaction();
}

/**
 * 取出
 */
function withdraw(userId, amount) {
  const db = getDBInstance();
  const withdrawTransaction = db.transaction(() => {
    const user = db.prepare('SELECT balance, frozen_balance FROM users WHERE id = ?').get(userId);
    if (!user) throw new Error('用户不存在');

    const available = user.balance - user.frozen_balance;
    if (available < amount) {
      throw new Error(`可取出余额不足：可用 ${available}，需要 ${amount}`);
    }

    const newBalance = user.balance - amount;
    db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(newBalance, userId);

    db.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, description)
       VALUES (?, 'withdraw', ?, ?, ?, ?)`
    ).run(userId, amount, user.balance, newBalance, `取出 ${amount}`);
  });

  withdrawTransaction();
}

module.exports = { freezeFunds, settleFunds, refundFunds, deposit, withdraw };