const { getPool } = require('./db');
const { findByPhone, findById } = require('./user');

/**
 * 获取用户的亲友列表（只返回双向确认的好友，包含备注和标签）
 * @param {Number} userId - 用户ID
 * @returns {Array} 亲友列表，包含用户信息、备注、标签
 */
async function listFriendsByUser(userId) {
  const pool = getPool();
  
  // 只返回普通用户好友（排除智能体虚拟用户）
  // 需要检查：A->B 和 B->A 都必须是 status=1
  const [rows] = await pool.execute(`
    SELECT 
      f1.id,
      f1.friend_id,
      f1.remark,
      f1.status,
      f1.created_at,
      u.phone,
      u.nickname,
      u.avatar_url,
      u.id as user_id
    FROM friends f1
    JOIN users u ON f1.friend_id = u.id
    WHERE f1.user_id = ? 
      AND f1.status = 1
      -- 排除智能体虚拟用户（负数ID或phone以agent_开头）
      AND u.id >= 0
      AND u.phone NOT LIKE 'agent_%'
      -- 普通用户：需要双向关系
      AND EXISTS (
        SELECT 1 FROM friends f2 
        WHERE f2.user_id = f1.friend_id 
          AND f2.friend_id = f1.user_id 
          AND f2.status = 1
      )
    ORDER BY f1.created_at DESC
  `, [userId]);
  
  // 为每个好友加载标签
  const { getFriendTags } = require('./friend-tag');
  const friendsWithTags = await Promise.all(rows.map(async (friend) => {
    const tags = await getFriendTags(userId, friend.friend_id);
    return {
      ...friend,
      tags: tags || [],
      isAgent: false // 普通好友列表不包含智能体
    };
  }));
  
  return friendsWithTags;
}

/**
 * 检查两个用户是否已经是亲友关系（包括待验证状态和已删除状态）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 亲友ID
 * @param {Boolean} includePending - 是否包含待验证状态（status=2）
 * @param {Boolean} includeDeleted - 是否包含已删除状态（status=0）
 * @returns {Object|null} 亲友关系记录，不存在返回null
 */
async function findFriendship(userId, friendId, includePending = false, includeDeleted = false) {
  const pool = getPool();
  let statusCondition;
  if (includeDeleted) {
    statusCondition = 'status IN (0, 1, 2)'; // 包含所有状态
  } else if (includePending) {
    statusCondition = 'status IN (1, 2)'; // 包含正常和待验证
  } else {
    statusCondition = 'status = 1'; // 只包含正常状态
  }
  const [rows] = await pool.execute(
    `SELECT * FROM friends WHERE user_id = ? AND friend_id = ? AND ${statusCondition}`,
    [userId, friendId]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 发送好友请求（创建待验证关系）
 * 参考微信逻辑：只创建单向请求记录（发送方 -> 接收方）
 * @param {Number} userId - 发送请求的用户ID
 * @param {Number} friendId - 接收请求的用户ID
 * @returns {Number} 请求记录的ID
 */
async function sendFriendRequest(userId, friendId) {
  const pool = getPool();
  
  // 检查是否已经是好友
  const existing = await findFriendship(userId, friendId, true, true);
  if (existing && existing.status === 1) {
    throw new Error('该用户已经是您的亲友');
  }
  
  // 检查是否已经发送过请求
  if (existing && existing.status === 2) {
    throw new Error('已发送好友请求，等待对方验证');
  }
  
  // 检查反向关系（对方是否已经发送过请求给我）
  const reverseExisting = await findFriendship(friendId, userId, true, true);
  if (reverseExisting && reverseExisting.status === 1) {
    throw new Error('该用户已经是您的亲友');
  }
  // 如果对方已经发送过请求给我，应该提示用户去同意对方的请求
  if (reverseExisting && reverseExisting.status === 2) {
    throw new Error('对方已向您发送好友请求，请先处理该请求');
  }
  
  // 创建单向的好友请求记录（只创建发送方 -> 接收方的记录）
  // 参考微信：发送请求时只创建一条记录，接收方同意后才创建双向关系
  let result;
  try {
    if (existing && existing.status === 0) {
      // 如果之前删除过，恢复为待验证状态
      await pool.execute(
        'UPDATE friends SET status = 2, updated_at = NOW() WHERE id = ?',
        [existing.id]
      );
      const [updated] = await pool.execute(
        'SELECT id FROM friends WHERE user_id = ? AND friend_id = ?',
        [userId, friendId]
      );
      result = { insertId: updated[0].id };
    } else {
      // 创建新的请求记录
      const [insertResult] = await pool.execute(
        'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 2)',
        [userId, friendId]
      );
      result = insertResult;
    }
  } catch (error) {
    // 如果违反唯一约束，说明记录已存在，更新它
    if (error.code === 'ER_DUP_ENTRY') {
      await pool.execute(
        'UPDATE friends SET status = 2, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
        [userId, friendId]
      );
      const [updated] = await pool.execute(
        'SELECT id FROM friends WHERE user_id = ? AND friend_id = ?',
        [userId, friendId]
      );
      result = { insertId: updated[0].id };
    } else {
      throw error;
    }
  }
  
  // 创建好友请求通知
  try {
    const { createNotification } = require('./notification');
    const requesterUser = await findById(userId);
    if (requesterUser) {
      const requesterName = requesterUser.nickname || requesterUser.phone || '用户';
      await createNotification({
        userId: friendId, // 接收请求的用户
        type: 'friend_request',
        title: '新的好友请求',
        content: `${requesterName} 向您发送了好友请求`,
        linkType: null,
        linkId: null
      });
    }
  } catch (notifError) {
    // 通知创建失败不影响好友请求的创建
    const Logger = require('../utils/logger');
    Logger.warn('Failed to send friend request notification', { 
      requesterId: userId, 
      receiverId: friendId,
      error: notifError.message 
    });
  }
  
  return result.insertId;
}

/**
 * 添加亲友关系（直接添加，用于同意请求后）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 亲友ID
 * @returns {Number} 新创建的亲友关系ID
 */
async function createFriendship(userId, friendId) {
  const pool = getPool();
  
  // 检查是否已存在关系（包括已删除）
  const existing = await findFriendship(userId, friendId, true, true);
  if (existing) {
    // 如果已存在但状态为0（已删除），则恢复
    if (existing.status === 0) {
      await pool.execute(
        'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
        [existing.id]
      );
      // 同时恢复反向关系
      const reverseExisting = await findFriendship(friendId, userId, true, true);
      if (reverseExisting && reverseExisting.status === 0) {
        await pool.execute(
          'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
          [reverseExisting.id]
        );
      } else if (!reverseExisting) {
        await pool.execute(
          'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
          [friendId, userId]
        );
      }
      
      // 恢复之前被取消的分享（删除好友时取消的分享）
      const { restoreSharesBetweenUsers } = require('./friend-share');
      const restoredCount = await restoreSharesBetweenUsers(userId, friendId);
      if (restoredCount > 0) {
        console.log(`✅ 恢复已取消的分享: ${restoredCount} 个`);
      }
      
      return existing.id;
    }
    // 如果已存在且状态为1，抛出错误
    if (existing.status === 1) {
      throw new Error('该用户已经是您的亲友');
    }
    // 如果状态为2（待验证），更新为已同意
    if (existing.status === 2) {
      await pool.execute(
        'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
        [existing.id]
      );
      // 同时更新反向关系
      const reverseExisting = await findFriendship(friendId, userId, true, true);
      if (reverseExisting && reverseExisting.status === 2) {
        await pool.execute(
          'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
          [reverseExisting.id]
        );
      } else if (!reverseExisting) {
        await pool.execute(
          'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
          [friendId, userId]
        );
      }
      return existing.id;
    }
  }
  
  // 检查是否为智能体虚拟用户（负数ID）
  const { isAgentUser } = require('./agent-user');
  const isAgent = isAgentUser(friendId);
  
  // 创建双向关系
  const [result] = await pool.execute(
    'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
    [userId, friendId]
  );
  
  // 对于智能体虚拟用户，也创建反向关系（虽然智能体不会主动操作，但保持数据一致性）
  // 对于普通用户，创建反向关系
  const reverseExisting = await findFriendship(friendId, userId, true, true);
  if (!reverseExisting) {
    await pool.execute(
      'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
      [friendId, userId]
    );
  } else if (reverseExisting.status === 0 || reverseExisting.status === 2) {
    await pool.execute(
      'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
      [reverseExisting.id]
    );
  }
  
  return result.insertId;
}

/**
 * 移除亲友关系（软删除，同时删除双向关系和所有相关分享）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 亲友ID
 * @returns {Object} { success: Boolean, canceledShareCount: Number } 是否移除成功和取消的分享数量
 */
async function removeFriendship(userId, friendId) {
  const pool = getPool();
  
  // 删除双向关系
  await pool.execute(
    'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
    [userId, friendId]
  );
  await pool.execute(
    'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
    [friendId, userId]
  );
  
  // 取消双方之间的所有分享
  const { cancelSharesBetweenUsers } = require('./friend-share');
  const canceledShareCount = await cancelSharesBetweenUsers(userId, friendId);
  
  // 修复问题17：从双方创建的所有群中移除对方（无论谁删除谁）
  const { listGroupsByUser, removeMembersFromGroup } = require('./friend-group');
  const Logger = require('../utils/logger');
  
  // 从 userId 创建的所有群中移除 friendId
  try {
    const userGroups = await listGroupsByUser(userId);
    let removedFromUserGroupsCount = 0;
    
    for (const group of userGroups) {
      const removed = await removeMembersFromGroup(group.id, [friendId]);
      if (removed > 0) {
        removedFromUserGroupsCount++;
      }
    }
    
    if (removedFromUserGroupsCount > 0) {
      Logger.info('Removed friend from user groups', { 
        userId, 
        friendId, 
        groupsCount: removedFromUserGroupsCount 
      });
    }
  } catch (groupError) {
    Logger.warn('Failed to remove friend from user groups', { 
      userId, 
      friendId, 
      error: groupError.message 
    });
  }
  
  // 从 friendId 创建的所有群中移除 userId（确保双向移除）
  try {
    const friendGroups = await listGroupsByUser(friendId);
    let removedFromFriendGroupsCount = 0;
    
    for (const group of friendGroups) {
      const removed = await removeMembersFromGroup(group.id, [userId]);
      if (removed > 0) {
        removedFromFriendGroupsCount++;
      }
    }
    
    if (removedFromFriendGroupsCount > 0) {
      Logger.info('Removed user from friend groups', { 
        userId, 
        friendId, 
        groupsCount: removedFromFriendGroupsCount 
      });
    }
  } catch (groupError) {
    Logger.warn('Failed to remove user from friend groups', { 
      userId, 
      friendId, 
      error: groupError.message 
    });
  }
  
  // 🔔 创建系统通知：通知被删除的用户
  try {
    const { createNotification } = require('./notification');
    const removerUser = await findById(userId);
    
    if (removerUser) {
      const removerName = removerUser.nickname || removerUser.phone || '用户';
      await createNotification({
        userId: friendId, // 被删除的用户
        type: 'friend_removed',
        title: '好友关系已解除',
        content: `${removerName} 已将您从好友列表中移除`,
        linkType: null,
        linkId: null
      });
      
      Logger.info('Created friend removal notification', { 
        removerId: userId, 
        removedId: friendId,
        removerName 
      });
    } else {
      Logger.warn('Failed to create friend removal notification: remover user not found', { 
        userId, 
        friendId 
      });
    }
  } catch (notificationError) {
    // 通知创建失败不应该影响删除好友的操作
    Logger.warn('Failed to create friend removal notification', { 
      userId, 
      friendId, 
      error: notificationError.message 
    });
  }
  
  return { success: true, canceledShareCount };
}

/**
 * 根据手机号查找用户（用于添加亲友）
 * @param {String} phone - 手机号
 * @returns {Object|null} 用户对象，不存在返回null
 */
async function findUserByPhone(phone) {
  const user = await findByPhone(phone);
  // 只返回正常状态的用户
  if (user && user.status === 1) {
    return user;
  }
  return null;
}

/**
 * 获取待处理的好友请求（别人发给我的）
 * 注意：只返回别人主动发送给我的请求，不包括我发送给别人的请求
 * 
 * 逻辑说明：
 * - 当用户A添加用户B时，创建两条记录：
 *   1. user_id=A, friend_id=B, status=2 (A发给B的请求)
 *   2. user_id=B, friend_id=A, status=2 (反向记录)
 * - 用户B查看"待处理请求"时，应该看到记录1（A发给B）
 * - 用户A查看"待处理请求"时，不应该看到记录2（反向记录）
 * 
 * 解决方法：只返回创建时间更早的那条记录（主动发送的请求）
 * 
 * @param {Number} userId - 用户ID（接收者）
 * @returns {Array} 待处理的好友请求列表
 */
/**
 * 获取待处理的好友请求（别人发给我的）
 * 参考微信逻辑：只查询 friend_id = 当前用户 的记录
 * @param {Number} userId - 用户ID（接收者）
 * @returns {Array} 待处理的好友请求列表
 */
/**
 * 获取待处理的好友请求（别人发给我的）
 * 参考微信逻辑：只查询 friend_id = 当前用户 的记录
 * @param {Number} userId - 用户ID（接收者）
 * @returns {Array} 待处理的好友请求列表
 */
/**
 * 获取待处理的好友请求（别人发给我的）
 * 参考微信逻辑：只查询 friend_id = 当前用户 的记录
 * 完全简化：不需要复杂的反向记录判断，因为现在只创建单向记录
 * @param {Number} userId - 用户ID（接收者）
 * @returns {Array} 待处理的好友请求列表
 */
async function getPendingFriendRequests(userId) {
  const pool = getPool();
  // 查询逻辑（参考微信，完全简化）：
  // 1. friend_id = 当前用户ID（别人发给我的）
  // 2. status = 2（待处理）
  // 3. user_id != friend_id（不是自己发给自己的）
  // 
  // 说明：
  // - 当用户A添加用户B时，只创建一条记录：user_id=A, friend_id=B, status=2
  // - 用户B查看待处理请求时，查询 friend_id=B，会看到 user_id=A 的记录 ✅
  // - 用户A查看待处理请求时，查询 friend_id=A，不会看到任何记录（因为没有 friend_id=A 的记录）✅
  // 
  // 如果数据库中有旧的双向记录，在API层进行过滤（routes/friends.js）
  const [rows] = await pool.execute(`
    SELECT 
      f.id,
      f.user_id as requester_id,
      f.friend_id,
      f.status,
      f.created_at,
      u.phone,
      u.nickname,
      u.avatar_url
    FROM friends f
    JOIN users u ON f.user_id = u.id
    WHERE f.friend_id = ? 
      AND f.status = 2
      AND f.user_id != f.friend_id
    ORDER BY f.created_at DESC
  `, [userId]);
  return rows;
}

/**
 * 获取我发送的待处理请求（我发给别人的）
 * @param {Number} userId - 用户ID
 * @returns {Array} 我发送的待处理请求列表
 */
async function getSentFriendRequests(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      f.id,
      f.user_id,
      f.friend_id,
      f.status,
      f.created_at,
      u.phone,
      u.nickname,
      u.avatar_url
    FROM friends f
    JOIN users u ON f.friend_id = u.id
    WHERE f.user_id = ? AND f.status = 2
    ORDER BY f.created_at DESC
  `, [userId]);
  return rows;
}

/**
 * 同意好友请求
 * 参考微信逻辑：同意后创建双向好友关系
 * @param {Number} userId - 同意请求的用户ID（接收者）
 * @param {Number} requesterId - 发送请求的用户ID（发送者）
 * @returns {Boolean} 是否成功
 */
async function acceptFriendRequest(userId, requesterId) {
  const pool = getPool();
  
  // 检查是否存在待处理的好友请求（发送方 -> 接收方）
  const existing = await findFriendship(requesterId, userId, true, true);
  if (!existing || existing.status !== 2) {
    throw new Error('未找到待处理的好友请求');
  }
  
  // 检查之前是否删除过好友（status=0）
  const wasDeleted = existing && existing.status === 0;
  
  // 1. 更新请求记录为已同意状态（发送方 -> 接收方）
  const [result1] = await pool.execute(
    'UPDATE friends SET status = 1, updated_at = NOW() WHERE user_id = ? AND friend_id = ? AND status = 2',
    [requesterId, userId]
  );
  
  if (result1.affectedRows === 0) {
    throw new Error('更新好友请求失败：未找到待处理的好友请求');
  }
  
  // 2. 创建反向好友关系（接收方 -> 发送方）
  // 参考微信：同意后创建双向关系
  const reverseExisting = await findFriendship(userId, requesterId, true, true);
  if (!reverseExisting) {
    // 如果反向关系不存在，创建新的好友关系
    await pool.execute(
      'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
      [userId, requesterId]
    );
  } else if (reverseExisting.status === 0) {
    // 如果反向关系是已删除状态，恢复为已同意
    await pool.execute(
      'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
      [reverseExisting.id]
    );
  } else if (reverseExisting.status === 2) {
    // 如果反向关系是待验证状态（不应该出现，但为了兼容性处理），更新为已同意
    await pool.execute(
      'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
      [reverseExisting.id]
    );
  }
  // 如果反向关系已经是status=1，说明已经是好友，不需要更新
  
  // 创建好友接受通知（通知发送请求的用户）
  try {
    const { createNotification } = require('./notification');
    const accepterUser = await findById(userId);
    if (accepterUser) {
      const accepterName = accepterUser.nickname || accepterUser.phone || '用户';
      await createNotification({
        userId: requesterId, // 发送请求的用户
        type: 'friend_accepted',
        title: '好友请求已接受',
        content: `${accepterName} 已接受您的好友请求`,
        linkType: null,
        linkId: null
      });
    }
  } catch (notifError) {
    // 通知创建失败不影响好友请求的接受
    const Logger = require('../utils/logger');
    Logger.warn('Failed to send friend acceptance notification', { 
      requesterId, 
      accepterId: userId,
      error: notifError.message 
    });
  }
  
  // 如果之前删除过好友，恢复之前被取消的分享
  if (wasDeleted) {
    const { restoreSharesBetweenUsers } = require('./friend-share');
    const restoredCount = await restoreSharesBetweenUsers(userId, requesterId);
    if (restoredCount > 0) {
      console.log(`✅ 恢复已取消的分享: ${restoredCount} 个`);
    }
  }
  
  return true;
}

/**
 * 拒绝好友请求
 * 参考微信逻辑：拒绝后删除请求记录
 * @param {Number} userId - 拒绝请求的用户ID（接收者）
 * @param {Number} requesterId - 发送请求的用户ID（发送者）
 * @returns {Boolean} 是否成功
 */
async function rejectFriendRequest(userId, requesterId) {
  const pool = getPool();
  
  // 检查是否存在待处理的好友请求
  const existing = await findFriendship(requesterId, userId, true, true);
  if (!existing || existing.status !== 2) {
    throw new Error('未找到待处理的好友请求');
  }
  
  // 删除待验证的请求记录（只删除发送方 -> 接收方的记录）
  // 参考微信：拒绝后删除请求，不创建反向记录
  const [result] = await pool.execute(
    'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ? AND status = 2',
    [requesterId, userId]
  );
  
  if (result.affectedRows === 0) {
    throw new Error('拒绝好友请求失败：未找到待处理的好友请求');
  }
  
  return true;
}

/**
 * 设置好友备注
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @param {String} remark - 备注名称
 * @returns {Boolean} 是否更新成功
 */
async function setFriendRemark(userId, friendId, remark) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friends 
    SET remark = ?, updated_at = NOW()
    WHERE user_id = ? AND friend_id = ? AND status = 1
  `, [remark ? remark.trim() : null, userId, friendId]);
  
  return result.affectedRows > 0;
}

/**
 * 获取好友备注
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @returns {String|null} 备注名称
 */
async function getFriendRemark(userId, friendId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT remark
    FROM friends
    WHERE user_id = ? AND friend_id = ? AND status = 1
  `, [userId, friendId]);
  
  return rows.length > 0 ? rows[0].remark : null;
}

module.exports = {
  listFriendsByUser,
  findFriendship,
  createFriendship,
  sendFriendRequest,
  removeFriendship,
  findUserByPhone,
  getPendingFriendRequests,
  getSentFriendRequests,
  acceptFriendRequest,
  rejectFriendRequest,
  setFriendRemark,
  getFriendRemark
};

