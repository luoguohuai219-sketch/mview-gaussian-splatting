const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 创建通知
 * @param {Object} notificationData - 通知数据
 * @param {Number} notificationData.userId - 用户ID
 * @param {String} notificationData.type - 通知类型
 * @param {String} notificationData.title - 通知标题
 * @param {String} notificationData.content - 通知内容
 * @param {String} notificationData.linkType - 链接类型（可选）
 * @param {String} notificationData.linkId - 链接ID（可选）
 * @returns {Promise<Number>} 通知ID
 */
async function createNotification(notificationData) {
  const pool = getPool();
  
  const {
    userId,
    type,
    title,
    content,
    linkType = null,
    linkId = null
  } = notificationData;
  
  if (!userId || !type || !title) {
    throw new Error('Missing required notification fields: userId, type, title');
  }
  
  const [result] = await pool.execute(`
    INSERT INTO notifications (user_id, type, title, content, link_type, link_id, is_read)
    VALUES (?, ?, ?, ?, ?, ?, 0)
  `, [userId, type, title, content || '', linkType, linkId]);
  
  Logger.operation('NOTIFICATION_CREATED', userId, {
    notificationId: result.insertId,
    type,
    title
  });
  
  return result.insertId;
}

module.exports = {
  createNotification
};

