/**
 * 通知服务 —— 入库 + WebSocket 推送
 */
const { getDB } = require('../database/init');

let io = null;

function setIO(socketIO) {
  io = socketIO;
}

function getDBInstance() {
  return getDB();
}

/**
 * 创建通知并实时推送
 */
function createNotification(userId, type, content, relatedTaskId = null) {
  const db = getDBInstance();
  const result = db.prepare(
    'INSERT INTO notifications (user_id, type, content, related_task_id) VALUES (?, ?, ?, ?)'
  ).run(userId, type, content, relatedTaskId);

  const notification = {
    id: result.lastInsertRowid,
    user_id: userId,
    type,
    content,
    related_task_id: relatedTaskId,
    is_read: 0,
    created_at: new Date().toISOString()
  };

  if (io) {
    io.to(`user_${userId}`).emit('notification', notification);
  }

  return notification;
}

/**
 * 公告通知（发给所有在线用户）
 */
function broadcastNotification(content) {
  if (io) {
    io.emit('broadcast', { content, time: new Date().toISOString() });
  }
}

module.exports = { setIO, createNotification, broadcastNotification };