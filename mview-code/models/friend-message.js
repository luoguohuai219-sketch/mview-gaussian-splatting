// 好友聊天消息数据模型
const { getPool } = require('./db');

/**
 * 发送消息
 * @param {Number} senderId - 发送者用户ID
 * @param {Number} receiverId - 接收者用户ID
 * @param {String} content - 消息内容
 * @param {Number} messageType - 消息类型（1=文本，2=图片，3=文件）
 * @returns {Number} 消息ID
 */
async function createMessage(senderId, receiverId, content, messageType = 1) {
  const pool = getPool();
  const [result] = await pool.execute(`
    INSERT INTO friend_messages (sender_id, receiver_id, content, message_type, is_read)
    VALUES (?, ?, ?, ?, 0)
  `, [senderId, receiverId, content, messageType]);
  
  return result.insertId;
}

/**
 * 获取两个用户之间的聊天记录
 * @param {Number} userId1 - 用户1 ID
 * @param {Number} userId2 - 用户2 ID
 * @param {Number} limit - 限制数量
 * @param {Number} offset - 偏移量
 * @returns {Array} 消息列表
 */
async function getConversationMessages(userId1, userId2, limit = 50, offset = 0) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      m.id,
      m.sender_id,
      m.receiver_id,
      m.content,
      m.message_type,
      m.is_read,
      m.created_at,
      u1.nickname as sender_nickname,
      u1.avatar_url as sender_avatar,
      u2.nickname as receiver_nickname,
      u2.avatar_url as receiver_avatar
    FROM friend_messages m
    JOIN users u1 ON m.sender_id = u1.id
    JOIN users u2 ON m.receiver_id = u2.id
    WHERE (m.sender_id = ? AND m.receiver_id = ?) 
       OR (m.sender_id = ? AND m.receiver_id = ?)
    ORDER BY m.created_at DESC
    LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}
  `, [userId1, userId2, userId2, userId1]);
  
  return rows.reverse(); // 反转顺序，使最早的消息在前
}

/**
 * 标记消息为已读
 * @param {Number} messageId - 消息ID
 * @param {Number} userId - 用户ID（验证权限）
 * @returns {Boolean} 是否更新成功
 */
async function markMessageAsRead(messageId, userId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_messages 
    SET is_read = 1, updated_at = NOW()
    WHERE id = ? AND receiver_id = ? AND is_read = 0
  `, [messageId, userId]);
  
  return result.affectedRows > 0;
}

/**
 * 标记与某个好友的所有未读消息为已读
 * @param {Number} userId - 当前用户ID
 * @param {Number} friendId - 好友ID
 * @returns {Number} 更新的消息数量
 */
async function markAllMessagesAsRead(userId, friendId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_messages 
    SET is_read = 1, updated_at = NOW()
    WHERE receiver_id = ? AND sender_id = ? AND is_read = 0
  `, [userId, friendId]);
  
  return result.affectedRows;
}

/**
 * 获取用户的未读消息数量
 * @param {Number} userId - 用户ID
 * @returns {Number} 未读消息总数
 */
async function getUnreadMessageCount(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT COUNT(*) as count
    FROM friend_messages
    WHERE receiver_id = ? AND is_read = 0
  `, [userId]);
  
  return rows[0].count;
}

/**
 * 获取用户与每个好友的未读消息数量
 * @param {Number} userId - 用户ID
 * @returns {Array} 每个好友的未读消息数量 [{friendId, count}]
 */
async function getUnreadMessageCountByFriend(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      sender_id as friend_id,
      COUNT(*) as count
    FROM friend_messages
    WHERE receiver_id = ? AND is_read = 0
    GROUP BY sender_id
  `, [userId]);
  
  return rows;
}

/**
 * 获取用户的所有会话列表（最近一条消息）
 * @param {Number} userId - 用户ID
 * @returns {Array} 会话列表
 */
async function getConversationsList(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      m.id as last_message_id,
      m.content as last_message_content,
      m.message_type as last_message_type,
      m.created_at as last_message_time,
      m.is_read as last_message_read,
      CASE 
        WHEN m.sender_id = ? THEN m.receiver_id
        ELSE m.sender_id
      END as friend_id,
      CASE 
        WHEN m.sender_id = ? THEN u2.nickname
        ELSE u1.nickname
      END as friend_nickname,
      CASE 
        WHEN m.sender_id = ? THEN u2.avatar_url
        ELSE u1.avatar_url
      END as friend_avatar,
      CASE 
        WHEN m.sender_id = ? THEN u2.phone
        ELSE u1.phone
      END as friend_phone,
      (SELECT COUNT(*) FROM friend_messages 
       WHERE ((sender_id = ? AND receiver_id = friend_id) 
              OR (sender_id = friend_id AND receiver_id = ?))
       AND is_read = 0 AND receiver_id = ?) as unread_count
    FROM friend_messages m
    JOIN users u1 ON m.sender_id = u1.id
    JOIN users u2 ON m.receiver_id = u2.id
    WHERE m.id IN (
      SELECT MAX(id)
      FROM friend_messages
      WHERE sender_id = ? OR receiver_id = ?
      GROUP BY 
        CASE 
          WHEN sender_id = ? THEN receiver_id
          ELSE sender_id
        END
    )
    ORDER BY m.created_at DESC
  `, [
    userId, userId, userId, userId, userId, userId, userId, userId, userId, userId
  ]);
  
  return rows;
}

module.exports = {
  createMessage,
  getConversationMessages,
  markMessageAsRead,
  markAllMessagesAsRead,
  getUnreadMessageCount,
  getUnreadMessageCountByFriend,
  getConversationsList
};


