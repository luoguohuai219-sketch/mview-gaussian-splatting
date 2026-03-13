// 好友标签数据模型
const { getPool } = require('./db');

/**
 * 获取用户的所有标签
 * @param {Number} userId - 用户ID
 * @returns {Array} 标签列表
 */
async function listTagsByUser(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      id,
      name,
      color,
      created_at
    FROM friend_tags
    WHERE user_id = ?
    ORDER BY created_at DESC
  `, [userId]);
  
  return rows;
}

/**
 * 创建标签
 * @param {Number} userId - 用户ID
 * @param {String} name - 标签名称
 * @param {String} color - 标签颜色（可选）
 * @returns {Number} 标签ID
 */
async function createTag(userId, name, color = '#667eea') {
  const pool = getPool();
  
  try {
    const [result] = await pool.execute(`
      INSERT INTO friend_tags (user_id, name, color)
      VALUES (?, ?, ?)
    `, [userId, name.trim(), color]);
    
    return result.insertId;
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw new Error('标签名称已存在');
    }
    throw error;
  }
}

/**
 * 更新标签
 * @param {Number} tagId - 标签ID
 * @param {Number} userId - 用户ID（验证权限）
 * @param {Object} tagData - 标签数据
 * @returns {Boolean} 是否更新成功
 */
async function updateTag(tagId, userId, tagData) {
  const pool = getPool();
  const { name, color } = tagData;
  
  const updates = [];
  const values = [];
  
  if (name !== undefined) {
    updates.push('name = ?');
    values.push(name.trim());
  }
  if (color !== undefined) {
    updates.push('color = ?');
    values.push(color);
  }
  
  if (updates.length === 0) {
    return false;
  }
  
  values.push(tagId, userId);
  
  const [result] = await pool.execute(`
    UPDATE friend_tags
    SET ${updates.join(', ')}
    WHERE id = ? AND user_id = ?
  `, values);
  
  return result.affectedRows > 0;
}

/**
 * 删除标签（同时删除所有关联关系）
 * @param {Number} tagId - 标签ID
 * @param {Number} userId - 用户ID（验证权限）
 * @returns {Boolean} 是否删除成功
 */
async function deleteTag(tagId, userId) {
  const pool = getPool();
  
  // 先删除关联关系
  await pool.execute(`
    DELETE FROM friend_tag_relations
    WHERE tag_id = ? AND user_id = ?
  `, [tagId, userId]);
  
  // 再删除标签
  const [result] = await pool.execute(`
    DELETE FROM friend_tags
    WHERE id = ? AND user_id = ?
  `, [tagId, userId]);
  
  return result.affectedRows > 0;
}

/**
 * 为好友添加标签
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @param {Number} tagId - 标签ID
 * @returns {Boolean} 是否添加成功
 */
async function addTagToFriend(userId, friendId, tagId) {
  const pool = getPool();
  
  try {
    const [result] = await pool.execute(`
      INSERT INTO friend_tag_relations (user_id, friend_id, tag_id)
      VALUES (?, ?, ?)
    `, [userId, friendId, tagId]);
    
    return result.affectedRows > 0;
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return false; // 已存在
    }
    throw error;
  }
}

/**
 * 为好友移除标签
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @param {Number} tagId - 标签ID
 * @returns {Boolean} 是否移除成功
 */
async function removeTagFromFriend(userId, friendId, tagId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    DELETE FROM friend_tag_relations
    WHERE user_id = ? AND friend_id = ? AND tag_id = ?
  `, [userId, friendId, tagId]);
  
  return result.affectedRows > 0;
}

/**
 * 获取好友的所有标签
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @returns {Array} 标签列表
 */
async function getFriendTags(userId, friendId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      t.id,
      t.name,
      t.color
    FROM friend_tags t
    INNER JOIN friend_tag_relations r ON t.id = r.tag_id
    WHERE r.user_id = ? AND r.friend_id = ?
    ORDER BY t.created_at ASC
  `, [userId, friendId]);
  
  return rows;
}

/**
 * 批量设置好友标签（替换所有标签）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @param {Array} tagIds - 标签ID数组
 * @returns {Boolean} 是否成功
 */
async function setFriendTags(userId, friendId, tagIds) {
  const pool = getPool();
  
  // 先删除所有现有标签
  await pool.execute(`
    DELETE FROM friend_tag_relations
    WHERE user_id = ? AND friend_id = ?
  `, [userId, friendId]);
  
  // 再添加新标签
  if (tagIds && tagIds.length > 0) {
    for (const tagId of tagIds) {
      try {
        await pool.execute(`
          INSERT INTO friend_tag_relations (user_id, friend_id, tag_id)
          VALUES (?, ?, ?)
        `, [userId, friendId, tagId]);
      } catch (error) {
        // 忽略重复键错误
        if (error.code !== 'ER_DUP_ENTRY') {
          throw error;
        }
      }
    }
  }
  
  return true;
}

module.exports = {
  listTagsByUser,
  createTag,
  updateTag,
  deleteTag,
  addTagToFriend,
  removeTagFromFriend,
  getFriendTags,
  setFriendTags
};















