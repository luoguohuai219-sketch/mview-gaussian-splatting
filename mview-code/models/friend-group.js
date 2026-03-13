// 亲友分享群数据模型（支持多对多关系：同一个好友可以在多个分享群中）
const { getPool } = require('./db');

/**
 * 获取用户的所有分享群（包括创建的群和作为成员的群）
 * @param {Number} userId - 用户ID
 * @returns {Array} 分享群列表
 */
async function listGroupsByUser(userId) {
  const pool = getPool();
  // 参考微信：用户可以看到自己创建的群 + 自己作为成员的群
  // 使用 UNION 确保查询正确（避免 LEFT JOIN 的 NULL 问题）
  // 注意：UNION 要求两个 SELECT 的字段顺序和类型必须完全一致
  const [rows] = await pool.execute(`
    SELECT 
      fg.id,
      fg.name,
      fg.description,
      fg.color,
      fg.status,
      fg.created_at,
      fg.updated_at,
      fg.user_id as creator_id,
      1 as is_creator
    FROM friend_groups fg
    WHERE fg.status = 1 AND fg.user_id = ?
    
    UNION
    
    SELECT 
      fg.id,
      fg.name,
      fg.description,
      fg.color,
      fg.status,
      fg.created_at,
      fg.updated_at,
      fg.user_id as creator_id,
      0 as is_creator
    FROM friend_groups fg
    INNER JOIN friend_group_members fgm ON fg.id = fgm.group_id
    WHERE fg.status = 1 AND fgm.friend_id = ?
    
    ORDER BY created_at DESC
  `, [userId, userId]);
  
  // 调试日志：记录查询结果
  const Logger = require('../utils/logger');
  Logger.info('listGroupsByUser query result', { 
    userId, 
    groupCount: rows.length, 
    groupIds: rows.map(r => r.id),
    groupNames: rows.map(r => r.name),
    isCreatorFlags: rows.map(r => r.is_creator)
  });
  
  // 🔒 额外验证：确保查询结果正确
  // 检查是否有重复的群（不应该有，但为了安全）
  const uniqueGroups = new Map();
  rows.forEach(row => {
    if (!uniqueGroups.has(row.id)) {
      uniqueGroups.set(row.id, row);
    } else {
      // 如果已存在，保留 is_creator=1 的记录（创建者优先）
      const existing = uniqueGroups.get(row.id);
      if (row.is_creator === 1 && existing.is_creator === 0) {
        uniqueGroups.set(row.id, row);
      }
    }
  });
  
  const finalRows = Array.from(uniqueGroups.values());
  
  if (finalRows.length !== rows.length) {
    Logger.warn('Duplicate groups found in query result', { 
      originalCount: rows.length, 
      uniqueCount: finalRows.length 
    });
  }
  
  return finalRows;
}

/**
 * 创建分享群
 * @param {Number} userId - 用户ID
 * @param {Object} groupData - 分享群数据
 * @param {String} groupData.name - 分享群名称
 * @param {String} groupData.description - 分享群描述（可选）
 * @param {String} groupData.color - 分享群颜色（可选）
 * @returns {Number} 分享群ID
 */
async function createGroup(userId, groupData) {
  const pool = getPool();
  const { name, description = null, color = '#667eea' } = groupData;
  
  const [result] = await pool.execute(`
    INSERT INTO friend_groups (user_id, name, description, color)
    VALUES (?, ?, ?, ?)
  `, [userId, name, description, color]);
  
  return result.insertId;
}

/**
 * 更新分享群信息
 * @param {Number} groupId - 分享群ID
 * @param {Number} userId - 用户ID（验证权限）
 * @param {Object} groupData - 更新的分享群数据
 * @returns {Boolean} 是否更新成功
 */
async function updateGroup(groupId, userId, groupData) {
  const pool = getPool();
  const { name, description, color } = groupData;
  
  const updates = [];
  const values = [];
  
  if (name !== undefined) {
    updates.push('name = ?');
    values.push(name);
  }
  if (description !== undefined) {
    updates.push('description = ?');
    values.push(description);
  }
  if (color !== undefined) {
    updates.push('color = ?');
    values.push(color);
  }
  
  if (updates.length === 0) {
    return false;
  }
  
  values.push(groupId, userId);
  
  const [result] = await pool.execute(`
    UPDATE friend_groups
    SET ${updates.join(', ')}
    WHERE id = ? AND user_id = ? AND status = 1
  `, values);
  
  return result.affectedRows > 0;
}

/**
 * 删除分享群（软删除）
 * @param {Number} groupId - 分享群ID
 * @param {Number} userId - 用户ID（验证权限）
 * @returns {Boolean} 是否删除成功
 */
async function deleteGroup(groupId, userId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_groups
    SET status = 0
    WHERE id = ? AND user_id = ? AND status = 1
  `, [groupId, userId]);
  
  return result.affectedRows > 0;
}

/**
 * 获取分享群详情（包含成员信息）
 * 参考微信：所有群成员都能看到群详情（不仅是创建者）
 * @param {Number} groupId - 分享群ID
 * @param {Number} userId - 用户ID（验证权限：必须是创建者或成员）
 * @returns {Object|null} 分享群详情
 */
async function getGroupById(groupId, userId) {
  const pool = getPool();
  
  // 先检查群是否存在且状态正常
  const [groupRows] = await pool.execute(`
    SELECT 
      id,
      name,
      description,
      color,
      status,
      user_id as creator_id,
      created_at,
      updated_at
    FROM friend_groups
    WHERE id = ? AND status = 1
  `, [groupId]);
  
  if (groupRows.length === 0) {
    return null;
  }
  
  const group = groupRows[0];
  
  // 检查用户是否是创建者或成员
  const isCreator = group.creator_id === userId;
  if (!isCreator) {
    // 检查用户是否是群成员
    const [memberRows] = await pool.execute(`
      SELECT friend_id
      FROM friend_group_members
      WHERE group_id = ? AND friend_id = ?
    `, [groupId, userId]);
    
    if (memberRows.length === 0) {
      // 用户既不是创建者也不是成员，无权访问
      return null;
    }
  }
  
  // 获取分享群成员（同一个好友可以在多个分享群中）
  const [members] = await pool.execute(`
    SELECT 
      fgm.friend_id,
      u.phone,
      u.nickname,
      u.avatar_url
    FROM friend_group_members fgm
    JOIN users u ON fgm.friend_id = u.id
    WHERE fgm.group_id = ?
    ORDER BY fgm.created_at ASC
  `, [groupId]);
  
  group.members = members;
  group.is_creator = isCreator;
  
  return group;
}

/**
 * 获取分享群的所有成员ID
 * @param {Number} groupId - 分享群ID
 * @returns {Array} 成员ID数组
 */
async function getGroupMemberIds(groupId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT friend_id
    FROM friend_group_members
    WHERE group_id = ?
  `, [groupId]);
  
  return rows.map(row => row.friend_id);
}

/**
 * 添加成员到分享群（同一个好友可以加入多个分享群）
 * @param {Number} groupId - 分享群ID
 * @param {Number} friendId - 亲友ID
 * @returns {Boolean} 是否添加成功
 */
async function addMemberToGroup(groupId, friendId) {
  const pool = getPool();
  
  try {
    const [result] = await pool.execute(`
      INSERT INTO friend_group_members (group_id, friend_id)
      VALUES (?, ?)
    `, [groupId, friendId]);
    
    return result.affectedRows > 0;
  } catch (error) {
    // 如果已存在（重复键），返回false（该好友已在此分享群中）
    if (error.code === 'ER_DUP_ENTRY') {
      return false;
    }
    throw error;
  }
}

/**
 * 从分享群移除成员（不影响该好友在其他分享群中的成员关系）
 * @param {Number} groupId - 分享群ID
 * @param {Number} friendId - 亲友ID
 * @returns {Boolean} 是否移除成功
 */
async function removeMemberFromGroup(groupId, friendId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    DELETE FROM friend_group_members
    WHERE group_id = ? AND friend_id = ?
  `, [groupId, friendId]);
  
  return result.affectedRows > 0;
}

/**
 * 批量添加成员到分享群（同一个好友可以加入多个分享群）
 * @param {Number} groupId - 分享群ID
 * @param {Array} friendIds - 亲友ID数组
 * @returns {Number} 成功添加的数量
 */
async function addMembersToGroup(groupId, friendIds) {
  const pool = getPool();
  let successCount = 0;
  const Logger = require('../utils/logger');
  
  Logger.info('addMembersToGroup called', { groupId, friendIds, count: friendIds.length });
  
  for (const friendId of friendIds) {
    try {
      const [result] = await pool.execute(`
        INSERT INTO friend_group_members (group_id, friend_id)
        VALUES (?, ?)
      `, [groupId, friendId]);
      
      if (result.affectedRows > 0) {
        successCount++;
        Logger.info('Member added to group', { groupId, friendId, insertId: result.insertId });
      } else {
        Logger.warn('Member add failed (no affected rows)', { groupId, friendId });
      }
    } catch (error) {
      // 忽略重复键错误（该好友已在此分享群中），继续处理下一个
      if (error.code === 'ER_DUP_ENTRY') {
        Logger.info('Member already in group (duplicate entry)', { groupId, friendId });
        // 即使已存在，也算作成功（因为目标状态已达成）
        successCount++;
      } else {
        Logger.error('Failed to add member to group', { groupId, friendId, error: error.message });
        throw error;
      }
    }
  }
  
  // 🔍 验证：查询实际添加的成员
  const [verifyRows] = await pool.execute(`
    SELECT friend_id FROM friend_group_members WHERE group_id = ?
  `, [groupId]);
  const actualMemberIds = verifyRows.map(r => r.friend_id);
  
  Logger.info('addMembersToGroup completed', { 
    groupId, 
    requestedCount: friendIds.length,
    successCount, 
    actualMemberCount: actualMemberIds.length,
    actualMemberIds 
  });
  
  return successCount;
}

/**
 * 批量从分享群移除成员（不影响该好友在其他分享群中的成员关系）
 * @param {Number} groupId - 分享群ID
 * @param {Array} friendIds - 亲友ID数组
 * @returns {Number} 成功移除的数量
 */
async function removeMembersFromGroup(groupId, friendIds) {
  const pool = getPool();
  const placeholders = friendIds.map(() => '?').join(',');
  const [result] = await pool.execute(`
    DELETE FROM friend_group_members
    WHERE group_id = ? AND friend_id IN (${placeholders})
  `, [groupId, ...friendIds]);
  
  return result.affectedRows;
}

/**
 * 验证分享群是否属于用户
 * @param {Number} groupId - 分享群ID
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否属于用户
 */
async function verifyGroupOwnership(groupId, userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT id
    FROM friend_groups
    WHERE id = ? AND user_id = ? AND status = 1
  `, [groupId, userId]);
  
  return rows.length > 0;
}

/**
 * 获取群成员头像URL列表（用于拼图展示，最多9个）
 * @param {Number} groupId - 群ID
 * @returns {Array} 头像URL数组
 */
async function getGroupMemberAvatarUrls(groupId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT u.avatar_url, u.nickname
    FROM friend_group_members fgm
    JOIN users u ON fgm.friend_id = u.id
    WHERE fgm.group_id = ?
    ORDER BY fgm.created_at ASC
    LIMIT 9
  `, [groupId]);
  return rows.map(r => r.avatar_url || null);
}

module.exports = {
  listGroupsByUser,
  createGroup,
  updateGroup,
  deleteGroup,
  getGroupById,
  getGroupMemberIds,
  addMemberToGroup,
  removeMemberFromGroup,
  addMembersToGroup,
  removeMembersFromGroup,
  verifyGroupOwnership,
  getGroupMemberAvatarUrls
};

