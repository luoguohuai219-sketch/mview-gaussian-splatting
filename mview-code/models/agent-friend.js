/**
 * 智能体好友管理模型
 * 专门处理智能体作为好友的管理逻辑，与普通好友分开
 */

const { getPool } = require('./db');
const { ensureAgentUser, isAgentUser, getAgentIdFromUserId, getAgentIdFromPhone } = require('./agent-user');
const { getAgentById } = require('./ai-agents');

/**
 * 获取用户的智能体好友列表
 * @param {Number} userId - 用户ID
 * @returns {Array} 智能体好友列表
 */
async function listAgentFriendsByUser(userId) {
  const pool = getPool();
  
  // 查询智能体好友（负数ID或phone以agent_开头）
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
      AND (u.id < 0 OR u.phone LIKE 'agent_%')
    ORDER BY f1.created_at DESC
  `, [userId]);
  
  // 为每个智能体好友加载详细信息
  const agentFriends = await Promise.all(rows.map(async (friend) => {
    const agentId = getAgentIdFromUserId(friend.friend_id) || getAgentIdFromPhone(friend.phone);
    let agentInfo = null;
    
    if (agentId) {
      try {
        agentInfo = await getAgentById(agentId);
      } catch (error) {
        console.warn(`Failed to get agent info for agentId ${agentId}:`, error.message);
      }
    }
    
    return {
      ...friend,
      isAgent: true,
      agentId: agentId,
      agentInfo: agentInfo
    };
  }));
  
  return agentFriends;
}

/**
 * 添加智能体为好友
 * @param {Number} userId - 用户ID
 * @param {Number} agentId - 智能体ID
 * @returns {Object} 添加结果
 */
async function addAgentAsFriend(userId, agentId) {
  const pool = getPool();
  
  // 确保智能体虚拟用户存在
  const agentUserId = await ensureAgentUser(agentId);
  
  // 检查是否已经是好友
  const [existing] = await pool.execute(
    'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
    [userId, agentUserId]
  );
  
  if (existing.length > 0 && existing[0].status === 1) {
    throw new Error('该智能体已经是您的好友');
  }
  
  // 创建或更新好友关系
  if (existing.length > 0) {
    // 恢复已删除的关系
    await pool.execute(
      'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
      [existing[0].id]
    );
  } else {
    // 创建新的好友关系
    await pool.execute(
      'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
      [userId, agentUserId]
    );
  }
  
  // 创建反向关系（智能体->用户，用于数据一致性）
  const [reverseExisting] = await pool.execute(
    'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
    [agentUserId, userId]
  );
  
  if (reverseExisting.length === 0) {
    await pool.execute(
      'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
      [agentUserId, userId]
    );
  } else if (reverseExisting[0].status !== 1) {
    await pool.execute(
      'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
      [reverseExisting[0].id]
    );
  }
  
  // 获取智能体信息
  const agent = await getAgentById(agentId);
  const { findById } = require('./user');
  const agentUser = await findById(agentUserId);
  
  return {
    id: agentUserId,
    phone: agentUser.phone,
    nickname: agentUser.nickname || agent.agent_name,
    avatarUrl: agentUser.avatar_url || agent.avatar_url,
    isAgent: true,
    agentId: agentId,
    agentInfo: agent
  };
}

/**
 * 移除智能体好友
 * @param {Number} userId - 用户ID
 * @param {Number} agentId - 智能体ID
 * @returns {Boolean} 是否移除成功
 */
async function removeAgentFriend(userId, agentId) {
  const pool = getPool();
  
  const agentIdFromUserId = getAgentIdFromUserId(agentId);
  const actualAgentId = agentIdFromUserId || agentId;
  
  // 获取智能体虚拟用户ID
  const agentUserId = await ensureAgentUser(actualAgentId);
  
  // 软删除好友关系
  await pool.execute(
    'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
    [userId, agentUserId]
  );
  
  // 同时删除反向关系
  await pool.execute(
    'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
    [agentUserId, userId]
  );
  
  return true;
}

/**
 * 检查智能体是否已经是好友
 * @param {Number} userId - 用户ID
 * @param {Number} agentId - 智能体ID
 * @returns {Boolean} 是否已经是好友
 */
async function isAgentFriend(userId, agentId) {
  const pool = getPool();
  
  try {
    const agentUserId = await ensureAgentUser(agentId);
    const [rows] = await pool.execute(
      'SELECT id FROM friends WHERE user_id = ? AND friend_id = ? AND status = 1',
      [userId, agentUserId]
    );
    
    return rows.length > 0;
  } catch (error) {
    return false;
  }
}

/**
 * 批量分配智能体给所有用户
 * @param {Number} agentId - 智能体ID
 * @param {Array} excludeUserIds - 要排除的用户ID列表（可选）
 * @returns {Object} 分配结果 { totalUsers, successCount, skipCount, errors }
 */
async function batchAssignAgentToAllUsers(agentId, excludeUserIds = []) {
  const pool = getPool();
  
  // 确保智能体虚拟用户存在
  const agentUserId = await ensureAgentUser(agentId);
  
  // 获取所有用户（排除系统用户、客服助手和智能体虚拟用户）
  let query = `
    SELECT id FROM users 
    WHERE id > 0 
      AND id != 0
      AND phone NOT LIKE 'agent_%'
      AND phone != 'system-service'
      AND phone != 'local'
  `;
  const params = [];
  
  // 如果有排除的用户ID，添加到查询条件
  if (excludeUserIds && excludeUserIds.length > 0) {
    const placeholders = excludeUserIds.map(() => '?').join(',');
    query += ` AND id NOT IN (${placeholders})`;
    params.push(...excludeUserIds);
  }
  
  const [users] = await pool.execute(query, params);
  const totalUsers = users.length;
  
  if (totalUsers === 0) {
    return {
      totalUsers: 0,
      successCount: 0,
      skipCount: 0,
      errors: []
    };
  }
  
  let successCount = 0;
  let skipCount = 0;
  const errors = [];
  
  // 批量处理，每次处理100个用户
  const batchSize = 100;
  for (let i = 0; i < users.length; i += batchSize) {
    const batch = users.slice(i, i + batchSize);
    
    for (const user of batch) {
      try {
        const userId = user.id;
        
        // 检查是否已经是好友
        const [existing] = await pool.execute(
          'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
          [userId, agentUserId]
        );
        
        if (existing.length > 0) {
          if (existing[0].status === 1) {
            // 已经是好友，跳过
            skipCount++;
            continue;
          } else {
            // 恢复已删除的关系
            await pool.execute(
              'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
              [existing[0].id]
            );
          }
        } else {
          // 创建新的好友关系
          await pool.execute(
            'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
            [userId, agentUserId]
          );
        }
        
        // 创建或更新反向关系
        const [reverseExisting] = await pool.execute(
          'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
          [agentUserId, userId]
        );
        
        if (reverseExisting.length === 0) {
          await pool.execute(
            'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
            [agentUserId, userId]
          );
        } else if (reverseExisting[0].status !== 1) {
          await pool.execute(
            'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
            [reverseExisting[0].id]
          );
        }
        
        successCount++;
      } catch (error) {
        errors.push({
          userId: user.id,
          error: error.message
        });
      }
    }
  }
  
  return {
    totalUsers,
    successCount,
    skipCount,
    errors
  };
}

/**
 * 批量分配智能体给指定用户
 * @param {Number} agentId - 智能体ID
 * @param {Array} userIds - 用户ID列表
 * @returns {Object} 分配结果 { totalUsers, successCount, skipCount, errors }
 */
async function batchAssignAgentToUsers(agentId, userIds) {
  const pool = getPool();
  
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return {
      totalUsers: 0,
      successCount: 0,
      skipCount: 0,
      errors: []
    };
  }
  
  // 确保智能体虚拟用户存在
  const agentUserId = await ensureAgentUser(agentId);
  
  let successCount = 0;
  let skipCount = 0;
  const errors = [];
  
  // 批量处理
  for (const userId of userIds) {
    try {
      // 排除系统客服助手（ID=0）
      if (userId === 0 || userId === '0') {
        skipCount++;
        continue;
      }
      
      // 检查是否已经是好友
      const [existing] = await pool.execute(
        'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
        [userId, agentUserId]
      );
      
      if (existing.length > 0) {
        if (existing[0].status === 1) {
          // 已经是好友，跳过
          skipCount++;
          continue;
        } else {
          // 恢复已删除的关系
          await pool.execute(
            'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
            [existing[0].id]
          );
        }
      } else {
        // 创建新的好友关系
        await pool.execute(
          'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
          [userId, agentUserId]
        );
      }
      
      // 创建或更新反向关系
      const [reverseExisting] = await pool.execute(
        'SELECT id, status FROM friends WHERE user_id = ? AND friend_id = ?',
        [agentUserId, userId]
      );
      
      if (reverseExisting.length === 0) {
        await pool.execute(
          'INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, 1)',
          [agentUserId, userId]
        );
      } else if (reverseExisting[0].status !== 1) {
        await pool.execute(
          'UPDATE friends SET status = 1, updated_at = NOW() WHERE id = ?',
          [reverseExisting[0].id]
        );
      }
      
      successCount++;
    } catch (error) {
      errors.push({
        userId: userId,
        error: error.message
      });
    }
  }
  
  return {
    totalUsers: userIds.length,
    successCount,
    skipCount,
    errors
  };
}

/**
 * 获取拥有某个智能体作为好友的所有用户列表
 * @param {Number} agentId - 智能体ID
 * @returns {Array} 用户列表
 */
async function listUsersWithAgentAsFriend(agentId) {
  const pool = getPool();
  
  // 确保智能体虚拟用户存在
  const agentUserId = await ensureAgentUser(agentId);
  
  // 查询所有拥有该智能体作为好友的用户（排除系统客服助手）
  const [rows] = await pool.execute(`
    SELECT 
      u.id,
      u.phone,
      u.nickname,
      u.avatar_url,
      f.created_at,
      f.status
    FROM friends f
    JOIN users u ON f.user_id = u.id
    WHERE f.friend_id = ?
      AND f.status = 1
      AND u.id > 0
      AND u.id != 0
      AND u.phone NOT LIKE 'agent_%'
      AND u.phone != 'system-service'
      AND u.phone != 'local'
    ORDER BY f.created_at DESC
  `, [agentUserId]);
  
  return rows;
}

/**
 * 批量取消分配智能体（移除指定用户与智能体的好友关系）
 * @param {Number} agentId - 智能体ID
 * @param {Array} userIds - 用户ID列表
 * @returns {Object} 取消分配结果 { totalUsers, successCount, errors }
 */
async function batchUnassignAgentFromUsers(agentId, userIds) {
  const pool = getPool();
  
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return {
      totalUsers: 0,
      successCount: 0,
      errors: []
    };
  }
  
  // 确保智能体虚拟用户存在
  const agentUserId = await ensureAgentUser(agentId);
  
  let successCount = 0;
  const errors = [];
  
  // 批量处理
  for (const userId of userIds) {
    try {
      // 排除系统客服助手（ID=0）
      if (userId === 0 || userId === '0') {
        continue;
      }
      
      // 软删除好友关系
      await pool.execute(
        'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
        [userId, agentUserId]
      );
      
      // 同时删除反向关系
      await pool.execute(
        'UPDATE friends SET status = 0, updated_at = NOW() WHERE user_id = ? AND friend_id = ?',
        [agentUserId, userId]
      );
      
      successCount++;
    } catch (error) {
      errors.push({
        userId: userId,
        error: error.message
      });
    }
  }
  
  return {
    totalUsers: userIds.length,
    successCount,
    errors
  };
}

module.exports = {
  listAgentFriendsByUser,
  addAgentAsFriend,
  removeAgentFriend,
  isAgentFriend,
  batchAssignAgentToAllUsers,
  batchAssignAgentToUsers,
  listUsersWithAgentAsFriend,
  batchUnassignAgentFromUsers
};
