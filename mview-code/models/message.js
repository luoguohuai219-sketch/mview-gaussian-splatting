// 好友消息数据模型
const { getPool } = require('./db');

/**
 * 发送消息
 * @param {Number} senderId - 发送者用户ID
 * @param {Number} receiverId - 接收者用户ID
 * @param {String} content - 消息内容
 * @param {Number} messageType - 消息类型：1=文本，2=图片，3=文件，4=系统消息，5=资产分享
 * @param {String} attachmentUrl - 附件URL（可选）
 * @param {Number} assetId - 资产ID（可选，用于分享资产）
 * @param {Number} shareId - 分享记录ID（可选，关联到 friend_shares 表）
 * @returns {Number} 消息ID
 */
/**
 * 发送消息（支持私聊和群聊）
 * @param {Number} senderId - 发送者用户ID
 * @param {Number} receiverId - 接收者用户ID（群聊时为NULL）
 * @param {String} content - 消息内容
 * @param {Number} messageType - 消息类型：1=文本，2=图片，3=文件，4=系统消息，5=资产分享
 * @param {String} attachmentUrl - 附件URL（可选）
 * @param {Number} assetId - 资产ID（可选，用于分享资产）
 * @param {Number} shareId - 分享记录ID（可选，关联到 friend_shares 表）
 * @param {Number} groupId - 群聊ID（可选，如果提供则为群聊消息）
 * @param {String} feedbackType - 反馈类型（可选，仅对发送给系统客服的消息有效）：bug, feature, question, other
 * @param {Object} deviceInfo - 设备信息（可选，JSON对象，仅对发送给系统客服的消息有效）
 * @returns {Number} 消息ID
 */
async function sendMessage(senderId, receiverId, content, messageType = 1, attachmentUrl = null, assetId = null, shareId = null, groupId = null, feedbackType = null, deviceInfo = null) {
  const pool = getPool();
  
  // 🔒 严格隔离：私聊和群聊不能同时存在
  // 私聊：receiverId 有值，groupId 必须为 NULL
  // 群聊：groupId 有值，receiverId 必须为 NULL
  if (groupId && receiverId) {
    throw new Error('消息不能同时是私聊和群聊');
  }
  if (!groupId && !receiverId) {
    throw new Error('消息必须指定接收者或群聊');
  }
  
  // 检查 group_id 字段是否存在（兼容旧数据库）
  let hasGroupIdColumn = false;
  try {
    const [columns] = await pool.execute(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'messages' 
        AND COLUMN_NAME = 'group_id'
    `);
    hasGroupIdColumn = columns.length > 0;
  } catch (error) {
    // 如果检查失败，假设字段不存在
    hasGroupIdColumn = false;
  }
  
  // 检查反馈相关字段是否存在（feedback_type, feedback_status, device_info）
  let hasFeedbackFields = false;
  try {
    const [feedbackColumns] = await pool.execute(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'messages' 
        AND COLUMN_NAME IN ('feedback_type', 'feedback_status', 'device_info')
    `);
    hasFeedbackFields = feedbackColumns.length >= 3; // 三个字段都存在
  } catch (error) {
    hasFeedbackFields = false;
  }
  
  // 构建插入语句（根据字段是否存在）
  let insertSql, insertParams;
  if (hasGroupIdColumn) {
    // 如果 group_id 字段存在，包含它
    // 🔒 严格隔离：私聊时 groupId 必须是 NULL，群聊时 receiverId 必须是 NULL
    if (hasFeedbackFields) {
      // 包含反馈字段
      const feedbackStatus = (receiverId === 0 && feedbackType) ? 'pending' : null; // 如果是反馈，默认状态为pending
      const deviceInfoJson = deviceInfo ? JSON.stringify(deviceInfo) : null;
      insertSql = `INSERT INTO messages (sender_id, receiver_id, content, message_type, asset_id, share_id, group_id, is_read, status, feedback_type, feedback_status, device_info)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`;
      insertParams = [senderId, receiverId, content, messageType, assetId, shareId, groupId, feedbackType, feedbackStatus, deviceInfoJson];
    } else {
    insertSql = `INSERT INTO messages (sender_id, receiver_id, content, message_type, asset_id, share_id, group_id, is_read, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)`;
    insertParams = [senderId, receiverId, content, messageType, assetId, shareId, groupId];
    }
  } else {
    // 如果 group_id 字段不存在，不包含它（只支持私聊）
    if (groupId) {
      throw new Error('数据库不支持群聊功能（缺少 group_id 字段）');
    }
    if (hasFeedbackFields) {
      // 包含反馈字段
      const feedbackStatus = (receiverId === 0 && feedbackType) ? 'pending' : null;
      const deviceInfoJson = deviceInfo ? JSON.stringify(deviceInfo) : null;
      insertSql = `INSERT INTO messages (sender_id, receiver_id, content, message_type, asset_id, share_id, is_read, status, feedback_type, feedback_status, device_info)
                   VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`;
      insertParams = [senderId, receiverId, content, messageType, assetId, shareId, feedbackType, feedbackStatus, deviceInfoJson];
    } else {
    insertSql = `INSERT INTO messages (sender_id, receiver_id, content, message_type, asset_id, share_id, is_read, status)
                 VALUES (?, ?, ?, ?, ?, ?, 0, 1)`;
    insertParams = [senderId, receiverId, content, messageType, assetId, shareId];
    }
  }
  
  const [result] = await pool.execute(insertSql, insertParams);
  const messageId = result.insertId;
  
  // 如果是私聊消息，更新对话列表（发送者和接收者都更新）
  // 🔧 修复问题4：直接传入 isSender 参数，避免重复查询数据库
  if (!groupId && receiverId) {
    await updateConversation(senderId, receiverId, messageId, content, true);  // 发送者
    await updateConversation(receiverId, senderId, messageId, content, false); // 接收者
    
    // 不再为私聊消息创建系统消息通知（真人/AI 的聊天消息均不推送到系统消息）
    // 用户可通过聊天入口的未读红点获知新消息
  }
  // 群聊消息不需要更新conversations表（群聊有自己的管理方式）
  
  return messageId;
}

/**
 * 发送群聊消息
 * @param {Number} senderId - 发送者用户ID
 * @param {Number} groupId - 群聊ID
 * @param {String} content - 消息内容
 * @param {Number} messageType - 消息类型：1=文本，2=图片，3=文件，4=系统消息，5=资产分享
 * @param {Number} assetId - 资产ID（可选，用于分享资产）
 * @param {Number} shareId - 分享记录ID（可选）
 * @returns {Number} 消息ID
 */
async function sendGroupMessage(senderId, groupId, content, messageType = 1, assetId = null, shareId = null) {
  return await sendMessage(senderId, null, content, messageType, null, assetId, shareId, groupId);
}

/**
 * 更新对话列表
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @param {Number} lastMessageId - 最后一条消息ID
 * @param {String} lastMessageContent - 最后一条消息内容
 * @param {Boolean} isSender - 是否是发送者（可选，如果未提供则查询数据库）
 */
async function updateConversation(userId, friendId, lastMessageId, lastMessageContent, isSender = null) {
  const pool = getPool();
  
  // 🔧 修复问题1和问题4：如果未传入 isSender，查询数据库判断（向后兼容）
  if (isSender === null) {
    // 🔒 严格隔离：只查询私聊消息（group_id 必须为 NULL）
    const [lastMsg] = await pool.execute(`
      SELECT sender_id FROM messages WHERE id = ? AND group_id IS NULL
    `, [lastMessageId]);
    isSender = lastMsg.length > 0 && lastMsg[0].sender_id === userId;
  }
  
  // 检查对话是否存在
  const [existing] = await pool.execute(`
    SELECT id, unread_count FROM conversations
    WHERE user_id = ? AND friend_id = ?
  `, [userId, friendId]);
  
  if (existing.length > 0) {
    // 更新现有对话
    const conversation = existing[0];
    // 🔧 修复问题1：发送者发送消息时，未读数应该重置为0（不是保持原值）
    // 接收者收到消息时，未读数应该增加1
    const newUnreadCount = isSender ? 0 : (conversation.unread_count + 1);
    
    await pool.execute(`
      UPDATE conversations
      SET last_message_id = ?,
          last_message_content = ?,
          last_message_time = NOW(),
          unread_count = ?,
          updated_at = NOW()
      WHERE id = ?
    `, [lastMessageId, lastMessageContent.substring(0, 100), newUnreadCount, conversation.id]);
  } else {
    // 创建新对话
    // 🔧 修复问题1：发送者创建对话时，未读数应该是0；接收者创建对话时，未读数应该是1
    const initialUnreadCount = isSender ? 0 : 1;
    
    await pool.execute(`
      INSERT INTO conversations (user_id, friend_id, last_message_id, last_message_content, last_message_time, unread_count)
      VALUES (?, ?, ?, ?, NOW(), ?)
    `, [userId, friendId, lastMessageId, lastMessageContent.substring(0, 100), initialUnreadCount]);
  }
}

/**
 * 获取两个用户之间的聊天记录
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @param {Number} page - 页码（从1开始）
 * @param {Number} pageSize - 每页数量
 * @returns {Object} { messages: Array, total: Number }
 */
async function getChatHistory(userId, friendId, page = 1, pageSize = 50) {
  const pool = getPool();
  const offset = (page - 1) * pageSize;
  
  // 检查 group_id 字段是否存在（兼容旧数据库）
  let hasGroupIdColumn = false;
  try {
    const [columns] = await pool.execute(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'messages' 
        AND COLUMN_NAME = 'group_id'
    `);
    hasGroupIdColumn = columns.length > 0;
  } catch (error) {
    // 如果检查失败，假设字段不存在
    hasGroupIdColumn = false;
  }
  
  // 🔒 严格隔离：私聊消息的 group_id 必须为 NULL（不能是 0）
  const groupIdCondition = hasGroupIdColumn ? 'AND group_id IS NULL' : '';
  
  // 获取总数（修复问题3：包含已撤回的消息，但排除已删除的消息）
  const [countRows] = await pool.execute(`
    SELECT COUNT(*) as total
    FROM messages
    WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
      AND status != 0
      ${groupIdCondition}
  `, [userId, friendId, friendId, userId]);
  const total = countRows[0].total;
  
  // 构建 SELECT 字段列表（如果 group_id 字段存在，包含它）
  const groupIdSelect = hasGroupIdColumn ? 'm.group_id,' : '';
  
  // 获取消息列表（按时间降序，最新的在前）
  // 注意：LIMIT 和 OFFSET 不能使用占位符，需要直接拼接（已验证为安全的整数）
  // LEFT JOIN friend_shares 表，获取分享状态（如果消息是资产分享类型）
  // 修复问题3：LEFT JOIN assets 表，检查文件是否存在
  const [rows] = await pool.execute(`
    SELECT 
      m.id,
      m.sender_id,
      m.receiver_id,
      m.content,
      m.message_type,
      m.asset_id,
      m.share_id,
      m.is_read,
      m.created_at,
      m.status,
      ${groupIdSelect}
      fs.status as share_status,
      CASE WHEN a.id IS NULL THEN 0 ELSE 1 END as asset_exists
    FROM messages m
    LEFT JOIN friend_shares fs ON m.share_id = fs.id
    LEFT JOIN assets a ON m.asset_id = a.id
    WHERE ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
      AND m.status != 0
      ${groupIdCondition}
    ORDER BY m.created_at DESC
    LIMIT ${parseInt(pageSize)} OFFSET ${parseInt(offset)}
  `, [userId, friendId, friendId, userId]);
  
  // 反转顺序，让最早的消息在前面（用于聊天界面显示）
  return {
    messages: rows.reverse(),
    total,
    page,
    pageSize
  };
}

/**
 * 获取群聊消息记录
 * @param {Number} groupId - 群聊ID
 * @param {Number} page - 页码（从1开始）
 * @param {Number} pageSize - 每页数量
 * @returns {Object} { messages: Array, total: Number }
 */
/**
 * 获取群聊消息记录
 * @param {Number} groupId - 群聊ID
 * @param {Number} page - 页码（从1开始）
 * @param {Number} pageSize - 每页数量
 * @param {Number} userId - 用户ID（可选，用于验证权限）
 * @returns {Object} { messages: Array, total: Number }
 */
async function getGroupChatHistory(groupId, page = 1, pageSize = 50, userId = null) {
  const pool = getPool();
  const offset = (page - 1) * pageSize;
  
  // 🔧 修复问题10：如果提供了userId，验证用户是否在群中
  if (userId !== null) {
    const { getGroupMemberIds } = require('./friend-group');
    const { getGroupById } = require('./friend-group');
    const group = await getGroupById(groupId, userId);
    if (!group) {
      // 用户不在群中，返回空结果
      return {
        messages: [],
        total: 0,
        page,
        pageSize
      };
    }
  }
  
  // 检查 group_id 字段是否存在（兼容旧数据库）
  let hasGroupIdColumn = false;
  try {
    const [columns] = await pool.execute(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'messages' 
        AND COLUMN_NAME = 'group_id'
    `);
    hasGroupIdColumn = columns.length > 0;
  } catch (error) {
    // 如果检查失败，假设字段不存在
    hasGroupIdColumn = false;
  }
  
  // 如果 group_id 字段不存在，返回空结果（群聊功能需要该字段）
  if (!hasGroupIdColumn) {
    return {
      messages: [],
      total: 0,
      page,
      pageSize
    };
  }
  
  // 🔒 严格隔离：群聊消息的 receiver_id 必须为 NULL，group_id 必须匹配
  // 获取总数
  const [countRows] = await pool.execute(`
    SELECT COUNT(*) as total
    FROM messages
    WHERE group_id = ? AND receiver_id IS NULL AND status != 0
  `, [groupId]);
  const total = countRows[0].total;
  
  // 获取消息列表（按时间降序，最新的在前）
  // LEFT JOIN users 表，获取发送者信息（昵称、头像等）
  // LEFT JOIN friend_shares 表，获取分享状态
  // LEFT JOIN assets 表，检查文件是否存在
  const [rows] = await pool.execute(`
    SELECT 
      m.id,
      m.sender_id,
      m.receiver_id,
      m.content,
      m.message_type,
      m.asset_id,
      m.share_id,
      m.is_read,
      m.created_at,
      m.status,
      m.group_id,
      u.nickname as sender_nickname,
      u.phone as sender_phone,
      u.avatar_url as sender_avatar,
      fs.status as share_status,
      CASE WHEN a.id IS NULL THEN 0 ELSE 1 END as asset_exists
    FROM messages m
    LEFT JOIN users u ON m.sender_id = u.id
    LEFT JOIN friend_shares fs ON m.share_id = fs.id
    LEFT JOIN assets a ON m.asset_id = a.id
    WHERE m.group_id = ? AND m.receiver_id IS NULL AND m.status != 0
    ORDER BY m.created_at DESC
    LIMIT ${parseInt(pageSize)} OFFSET ${parseInt(offset)}
  `, [groupId]);
  
  // 反转顺序，让最早的消息在前面（用于聊天界面显示）
  return {
    messages: rows.reverse(),
    total,
    page,
    pageSize
  };
}

/**
 * 获取对话列表
 * @param {Number} userId - 用户ID
 * @returns {Array} 对话列表
 */
async function getConversationList(userId) {
  const pool = getPool();
  
  const [rows] = await pool.execute(`
    SELECT 
      c.id,
      c.friend_id,
      c.last_message_content,
      c.last_message_time,
      c.unread_count,
      u.nickname,
      u.avatar_url,
      u.phone
    FROM conversations c
    JOIN users u ON c.friend_id = u.id
    WHERE c.user_id = ?
    ORDER BY c.last_message_time DESC
  `, [userId]);
  
  return rows;
}

/**
 * 标记消息为已读
 * @param {Number} userId - 用户ID（接收者）
 * @param {Number} friendId - 好友ID（发送者）
 * @returns {Number} 标记的消息数量
 */
async function markMessagesAsRead(userId, friendId) {
  const pool = getPool();
  
  // 🔒 严格隔离：只标记私聊消息为已读（group_id 必须为 NULL）
  const [result] = await pool.execute(`
    UPDATE messages
    SET is_read = 1
    WHERE receiver_id = ? AND sender_id = ? AND is_read = 0 AND group_id IS NULL
  `, [userId, friendId]);
  
  // 更新对话列表的未读数量
  await pool.execute(`
    UPDATE conversations
    SET unread_count = 0
    WHERE user_id = ? AND friend_id = ?
  `, [userId, friendId]);
  
  return result.affectedRows;
}

/**
 * 获取未读消息总数
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID（可选，如果提供则只返回该好友的未读数）
 * @returns {Number} 未读消息总数
 */
async function getUnreadMessageCount(userId) {
  const pool = getPool();
  
  const [rows] = await pool.execute(`
    SELECT SUM(unread_count) as total
    FROM conversations
    WHERE user_id = ?
  `, [userId]);
  
  return rows[0].total || 0;
}

/**
 * 获取未读消息数（支持按好友筛选）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID（可选）
 * @returns {Number} 未读消息数
 */
async function getUnreadCount(userId, friendId = null) {
  const pool = getPool();
  
  if (friendId) {
    const [rows] = await pool.execute(`
      SELECT unread_count as total
      FROM conversations
      WHERE user_id = ? AND friend_id = ?
    `, [userId, friendId]);
    return rows[0]?.total || 0;
  } else {
    return await getUnreadMessageCount(userId);
  }
}

/**
 * 获取最近聊天列表
 * @param {Number} userId - 用户ID
 * @param {Number} limit - 限制数量
 * @returns {Array} 最近聊天列表
 */
async function getRecentChats(userId, limit = 20) {
  const pool = getPool();
  
  const [rows] = await pool.execute(`
    SELECT 
      c.id,
      c.friend_id,
      c.last_message_content,
      c.last_message_time,
      c.unread_count,
      u.nickname,
      u.avatar_url,
      u.phone
    FROM conversations c
    JOIN users u ON c.friend_id = u.id
    WHERE c.user_id = ?
    ORDER BY c.last_message_time DESC
    LIMIT ${parseInt(limit)}
  `, [userId]);
  
  // 🔧 确保系统客服助手（ID=0）始终出现在列表顶部
  // 如果没有对话记录，创建一个虚拟的客服助手条目
  const hasServiceChat = rows.some(row => row.friend_id === 0);
  if (!hasServiceChat) {
    // 获取系统客服用户信息
    const [serviceUser] = await pool.execute(
      'SELECT id, nickname, avatar_url, phone FROM users WHERE id = 0'
    );
    
    if (serviceUser.length > 0) {
      const serviceUserInfo = serviceUser[0];
      // 插入到列表顶部
      rows.unshift({
        id: null,
        friend_id: 0,
        last_message_content: '有什么问题随时反馈给我们',
        last_message_time: new Date(),
        unread_count: 0,
        nickname: serviceUserInfo.nickname || '客服助手',
        avatar_url: serviceUserInfo.avatar_url || '/images/service-avatar.png',
        phone: serviceUserInfo.phone || 'system'
      });
    }
  } else {
    // 如果已有客服对话，移动到顶部
    const serviceIndex = rows.findIndex(row => row.friend_id === 0);
    if (serviceIndex > 0) {
      const serviceRow = rows.splice(serviceIndex, 1)[0];
      rows.unshift(serviceRow);
    }
  }
  
  return rows;
}

/**
 * 获取多个群的最后一条消息
 * @param {Array<Number>} groupIds - 群ID数组
 * @returns {Object} groupId -> { content, created_at }
 */
async function getLastGroupMessages(groupIds) {
  if (!groupIds || groupIds.length === 0) return {};
  const pool = getPool();
  const placeholders = groupIds.map(() => '?').join(',');
  const [rows] = await pool.execute(`
    SELECT m.group_id, m.content, m.created_at
    FROM messages m
    INNER JOIN (
      SELECT group_id, MAX(created_at) as max_time
      FROM messages
      WHERE group_id IN (${placeholders}) AND receiver_id IS NULL AND status != 0
      GROUP BY group_id
    ) t ON m.group_id = t.group_id AND m.created_at = t.max_time
    WHERE m.receiver_id IS NULL AND m.status != 0
  `, groupIds);
  const map = {};
  rows.forEach(r => {
    if (!map[r.group_id]) map[r.group_id] = { content: r.content, created_at: r.created_at };
  });
  return map;
}

/**
 * 删除消息（软删除）
 * @param {Number} messageId - 消息ID
 * @param {Number} userId - 用户ID（验证权限）
 * @returns {Boolean} 是否删除成功
 */
async function deleteMessage(messageId, userId) {
  const pool = getPool();
  
  // 只有发送者可以删除消息
  const [result] = await pool.execute(`
    UPDATE messages
    SET status = 0
    WHERE id = ? AND sender_id = ?
  `, [messageId, userId]);
  
  return result.affectedRows > 0;
}

/**
 * 清空私聊记录（软删除，仅清除当前用户参与的消息）
 * @param {Number} userId - 当前用户ID
 * @param {Number} friendId - 好友ID
 * @returns {Number} 清除的消息数量
 */
async function clearChatHistory(userId, friendId) {
  const pool = getPool();
  let hasGroupIdColumn = false;
  try {
    const [columns] = await pool.execute(`
      SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages' AND COLUMN_NAME = 'group_id'
    `);
    hasGroupIdColumn = columns.length > 0;
  } catch (_) {}
  const groupCond = hasGroupIdColumn ? 'AND (group_id IS NULL)' : '';
  const [result] = await pool.execute(`
    UPDATE messages SET status = 0
    WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
      AND status != 0 ${groupCond}
  `, [userId, friendId, friendId, userId]);
  return result.affectedRows;
}

/**
 * 清空群聊记录（软删除）
 * @param {Number} groupId - 群组ID
 * @param {Number} userId - 用户ID（验证群成员）
 * @returns {Number} 清除的消息数量
 */
async function clearGroupChatHistory(groupId, userId) {
  const { getGroupMemberIds } = require('./friend-group');
  const memberIds = await getGroupMemberIds(groupId);
  if (!memberIds || !memberIds.includes(userId)) {
    return 0;
  }
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE messages
    SET status = 0
    WHERE group_id = ? AND receiver_id IS NULL AND status != 0
  `, [groupId]);
  return result.affectedRows;
}

/**
 * 修复问题16：更新与资产相关的消息，标记为文件已永久删除
 * @param {Array<Number>} assetIds - 资产ID数组
 * @returns {Number} 更新的消息数量
 */
async function markMessagesAsAssetDeleted(assetIds) {
  if (!assetIds || assetIds.length === 0) {
    return 0;
  }
  
  const pool = getPool();
  const placeholders = assetIds.map(() => '?').join(',');
  
  // 更新消息状态为3（文件已永久删除），并更新内容
  // status: 0=已删除, 1=正常, 2=已撤回, 3=文件已永久删除
  const [result] = await pool.execute(`
    UPDATE messages
    SET status = 3,
        content = CONCAT('⚠️ 分享的文件已被发送者永久删除：', COALESCE(content, ''))
    WHERE asset_id IN (${placeholders})
      AND message_type = 5
      AND status = 1
  `, assetIds);
  
  return result.affectedRows;
}

/**
 * 根据消息ID获取单条私聊消息（用于 WebSocket 推送，与 getChatHistory 单条格式一致）
 * @param {Number} messageId - 消息ID
 * @returns {Object|null} 消息对象，含 share_status、asset_exists
 */
async function getMessageById(messageId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      m.id,
      m.sender_id,
      m.receiver_id,
      m.content,
      m.message_type,
      m.asset_id,
      m.share_id,
      m.is_read,
      m.created_at,
      m.status,
      m.group_id,
      fs.status as share_status,
      CASE WHEN a.id IS NULL THEN 0 ELSE 1 END as asset_exists
    FROM messages m
    LEFT JOIN friend_shares fs ON m.share_id = fs.id
    LEFT JOIN assets a ON m.asset_id = a.id
    WHERE m.id = ? AND m.status != 0
  `, [messageId]);
  return rows.length ? rows[0] : null;
}

/**
 * 根据消息ID获取单条群聊消息（含发送者昵称，用于 WebSocket 推送）
 * @param {Number} messageId - 消息ID
 * @returns {Object|null} 消息对象，含 sender_nickname、sender_phone、sender_avatar、share_status、asset_exists
 */
async function getGroupMessageById(messageId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      m.id,
      m.sender_id,
      m.receiver_id,
      m.content,
      m.message_type,
      m.asset_id,
      m.share_id,
      m.is_read,
      m.created_at,
      m.status,
      m.group_id,
      u.nickname as sender_nickname,
      u.phone as sender_phone,
      u.avatar_url as sender_avatar,
      fs.status as share_status,
      CASE WHEN a.id IS NULL THEN 0 ELSE 1 END as asset_exists
    FROM messages m
    LEFT JOIN users u ON m.sender_id = u.id
    LEFT JOIN friend_shares fs ON m.share_id = fs.id
    LEFT JOIN assets a ON m.asset_id = a.id
    WHERE m.id = ? AND m.status != 0
  `, [messageId]);
  return rows.length ? rows[0] : null;
}

module.exports = {
  sendMessage,
  sendGroupMessage,
  getChatHistory,
  getGroupChatHistory,
  getConversationList,
  markMessagesAsRead,
  getUnreadMessageCount,
  getUnreadCount,
  getRecentChats,
  getLastGroupMessages,
  deleteMessage,
  clearChatHistory,
  clearGroupChatHistory,
  markMessagesAsAssetDeleted,
  getMessageById,
  getGroupMessageById
};
