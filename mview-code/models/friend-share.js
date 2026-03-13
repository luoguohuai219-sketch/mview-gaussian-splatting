// 好友分享数据模型
const { getPool } = require('./db');

/**
 * 创建好友分享
 * @param {Number} userId - 分享者用户ID
 * @param {Number} friendId - 接收者用户ID
 * @param {Number} assetId - 资源ID
 * @param {String} message - 分享留言（可选）
 * @returns {Number} 分享ID
 */
async function createFriendShare(userId, friendId, assetId, message = null) {
  const pool = getPool();
  const [result] = await pool.execute(`
    INSERT INTO friend_shares (user_id, friend_id, asset_id, message, status)
    VALUES (?, ?, ?, ?, 0)
  `, [userId, friendId, assetId, message]);
  
  return result.insertId;
}

/**
 * 批量创建好友分享
 * @param {Number} userId - 分享者用户ID
 * @param {Array} friendIds - 接收者用户ID数组
 * @param {Number} assetId - 资源ID
 * @param {String} message - 分享留言（可选）
 * @returns {Array} 创建的分享ID数组
 */
async function createFriendShares(userId, friendIds, assetId, message = null) {
  const pool = getPool();
  const shareIds = [];
  const stats = { created: 0, restored: 0, skipped: 0 };
  
  for (const friendId of friendIds) {
    // 检查是否已存在分享（同一用户、同一好友、同一资产）
    const [existing] = await pool.execute(`
      SELECT id, status FROM friend_shares
      WHERE user_id = ? AND friend_id = ? AND asset_id = ?
    `, [userId, friendId, assetId]);
    
    if (existing.length > 0) {
      const existingShare = existing[0];
      
      // 如果已存在且状态为已取消（status=2），恢复为未读状态
      if (existingShare.status === 2) {
        await pool.execute(`
          UPDATE friend_shares 
          SET status = 0, message = ?, updated_at = NOW()
          WHERE id = ?
        `, [message, existingShare.id]);
        shareIds.push(existingShare.id);
        stats.restored++;
        console.log(`✅ 恢复已取消的分享: shareId=${existingShare.id}`);
      } else {
        // 如果已存在且状态为正常（status=0或1），跳过（不重复分享）
        console.log(`⚠️ 分享已存在，跳过重复分享: shareId=${existingShare.id}, status=${existingShare.status}`);
        shareIds.push(existingShare.id);
        stats.skipped++;
      }
    } else {
      // 不存在，创建新的分享
      const [result] = await pool.execute(`
        INSERT INTO friend_shares (user_id, friend_id, asset_id, message, status)
        VALUES (?, ?, ?, ?, 0)
      `, [userId, friendId, assetId, message]);
      shareIds.push(result.insertId);
      stats.created++;
      console.log(`✅ 创建新分享: shareId=${result.insertId}`);
      
      // 创建分享接收通知（只对新创建的分享发送通知）
      try {
        const { createNotification } = require('./notification');
        const { findById } = require('./user');
        const { getAssetById } = require('./asset');
        
        const sharerUser = await findById(userId);
        const asset = await getAssetById(assetId);
        
        if (sharerUser && asset) {
          const sharerName = sharerUser.nickname || sharerUser.phone || '用户';
          const assetName = asset.name || '资源';
          await createNotification({
            userId: friendId, // 接收分享的用户
            type: 'share_received',
            title: '收到分享',
            content: `${sharerName} 向您分享了「${assetName}」${message ? `：${message}` : ''}`,
            linkType: 'asset',
            linkId: assetId.toString()
          });
        }
      } catch (notifError) {
        // 通知创建失败不影响分享创建
        const Logger = require('../utils/logger');
        Logger.warn('Failed to send share received notification', { 
          sharerId: userId, 
          receiverId: friendId,
          assetId,
          error: notifError.message 
        });
      }
    }
  }
  
  return { shareIds, stats };
}

/**
 * 获取用户收到的分享列表（只返回来自有效好友的分享）
 * @param {Number} friendId - 接收者用户ID
 * @returns {Array} 分享列表
 */
async function listReceivedShares(friendId) {
  const pool = getPool();
  // 只返回来自双向确认的好友的分享
  // 需要检查：分享者->接收者 和 接收者->分享者 都必须是 status=1
  const [rows] = await pool.execute(`
    SELECT 
      fs.id,
      fs.asset_id,
      fs.message,
      fs.status,
      fs.created_at,
      a.name as asset_name,
      a.type as asset_type,
      a.size,
      a.thumbnail_url,
      a.id as asset_exists,
      u.id as share_user_id,
      u.nickname as share_user_nickname,
      u.avatar_url as share_user_avatar
    FROM friend_shares fs
    LEFT JOIN assets a ON fs.asset_id = a.id
    JOIN users u ON fs.user_id = u.id
    INNER JOIN friends f1 ON f1.user_id = fs.user_id AND f1.friend_id = fs.friend_id AND f1.status = 1
    INNER JOIN friends f2 ON f2.user_id = fs.friend_id AND f2.friend_id = fs.user_id AND f2.status = 1
    WHERE fs.friend_id = ? AND fs.status != 2
    ORDER BY fs.created_at DESC
  `, [friendId]);
  
  // 过滤掉原文件已删除的分享
  return rows.filter(row => row.asset_exists !== null);
}

/**
 * 标记分享为已读
 * @param {Number} shareId - 分享ID
 * @param {Number} friendId - 接收者用户ID（验证权限）
 * @returns {Boolean} 是否更新成功
 */
async function markShareAsRead(shareId, friendId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 1, updated_at = NOW()
    WHERE id = ? AND friend_id = ? AND status = 0
  `, [shareId, friendId]);
  
  return result.affectedRows > 0;
}

/**
 * 删除收到的分享（软删除）
 * @param {Number} shareId - 分享ID
 * @param {Number} friendId - 接收者用户ID（验证权限）
 * @returns {Boolean} 是否删除成功
 */
async function deleteFriendShare(shareId, friendId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 2, updated_at = NOW()
    WHERE id = ? AND friend_id = ?
  `, [shareId, friendId]);
  
  return result.affectedRows > 0;
}

/**
 * 获取未读分享数量
 * @param {Number} friendId - 接收者用户ID
 * @returns {Number} 未读数量
 */
async function getUnreadShareCount(friendId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT COUNT(*) as count
    FROM friend_shares
    WHERE friend_id = ? AND status = 0
  `, [friendId]);
  
  return rows[0].count;
}

/**
 * 获取用户分享给好友的分享列表（只返回分享给双向确认的好友）
 * @param {Number} userId - 分享者用户ID
 * @returns {Array} 分享列表，按资源分组
 */
async function listFriendSharesByUser(userId) {
  const pool = getPool();
  // 只返回分享给双向确认的好友的分享
  // 需要检查：分享者->接收者 和 接收者->分享者 都必须是 status=1
  const [rows] = await pool.execute(`
    SELECT 
      fs.id,
      fs.asset_id,
      fs.friend_id,
      fs.message,
      fs.status,
      fs.created_at,
      a.name as asset_name,
      a.type as asset_type,
      a.size,
      a.thumbnail_url,
      u.id as friend_user_id,
      u.nickname as friend_nickname,
      u.phone as friend_phone,
      u.avatar_url as friend_avatar
    FROM friend_shares fs
    JOIN assets a ON fs.asset_id = a.id
    JOIN users u ON fs.friend_id = u.id
    INNER JOIN friends f1 ON f1.user_id = fs.user_id AND f1.friend_id = fs.friend_id AND f1.status = 1
    INNER JOIN friends f2 ON f2.user_id = fs.friend_id AND f2.friend_id = fs.user_id AND f2.status = 1
    WHERE fs.user_id = ? AND fs.status != 2
    ORDER BY fs.created_at DESC
  `, [userId]);
  
  return rows;
}

/**
 * 取消分享给好友（分享者取消）
 * @param {Number} shareId - 分享ID
 * @param {Number} userId - 分享者用户ID（验证权限）
 * @returns {Boolean} 是否取消成功
 */
async function cancelFriendShare(shareId, userId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 2, updated_at = NOW()
    WHERE id = ? AND user_id = ?
  `, [shareId, userId]);
  
  return result.affectedRows > 0;
}

/**
 * 取消某个资源的所有分享（当资源被删除时调用）
 * @param {Number} assetId - 资源ID
 * @returns {Number} 取消的分享数量
 */
async function cancelSharesByAsset(assetId) {
  const pool = getPool();
  const [result] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 2, updated_at = NOW()
    WHERE asset_id = ? AND status != 2
  `, [assetId]);
  
  return result.affectedRows;
}

/**
 * 修复问题10：恢复某个资源的所有已取消分享（当资源被恢复时调用）
 * @param {Number} assetId - 资源ID
 * @returns {Number} 恢复的分享数量
 */
async function restoreSharesByAsset(assetId) {
  const pool = getPool();
  // 只恢复状态为已取消（status=2）的分享，恢复为未读状态（status=0）
  const [result] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 0, updated_at = NOW()
    WHERE asset_id = ? AND status = 2
  `, [assetId]);
  
  return result.affectedRows;
}

/**
 * 检查资源是否有活跃的分享
 * @param {Number} assetId - 资源ID
 * @returns {Number} 活跃分享的数量
 */
async function countActiveSharesByAsset(assetId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT COUNT(*) as count
    FROM friend_shares
    WHERE asset_id = ? AND status != 2
  `, [assetId]);
  
  return rows[0].count;
}

/**
 * 检查资产是否分享给指定用户（只检查双向好友的分享）
 * @param {Number} assetId - 资产ID
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否已分享
 */
async function checkIfAssetSharedToUser(assetId, userId) {
  const pool = getPool();
  // 只检查双向好友的分享
  const [rows] = await pool.execute(`
    SELECT fs.id 
    FROM friend_shares fs
    INNER JOIN friends f1 ON f1.user_id = fs.user_id AND f1.friend_id = fs.friend_id AND f1.status = 1
    INNER JOIN friends f2 ON f2.user_id = fs.friend_id AND f2.friend_id = fs.user_id AND f2.status = 1
    WHERE fs.asset_id = ? AND fs.friend_id = ? AND fs.status IN (0, 1)
  `, [assetId, userId]);
  
  return rows.length > 0;
}

/**
 * 取消两个用户之间的所有分享（删除好友时调用）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @returns {Object} { canceledCount: 取消的分享数量 }
 */
async function cancelSharesBetweenUsers(userId, friendId) {
  const pool = getPool();
  
  // 取消用户分享给好友的所有分享（user_id = userId AND friend_id = friendId）
  const [result1] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 2, updated_at = NOW()
    WHERE user_id = ? AND friend_id = ? AND status != 2
  `, [userId, friendId]);
  
  // 取消好友分享给用户的所有分享（user_id = friendId AND friend_id = userId）
  const [result2] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 2, updated_at = NOW()
    WHERE user_id = ? AND friend_id = ? AND status != 2
  `, [friendId, userId]);
  
  const canceledCount = result1.affectedRows + result2.affectedRows;
  
  return canceledCount;
}

/**
 * 恢复两个用户之间的已取消分享（删除好友后重新添加时使用）
 * @param {Number} userId - 用户ID
 * @param {Number} friendId - 好友ID
 * @returns {Number} 恢复的分享数量
 */
async function restoreSharesBetweenUsers(userId, friendId) {
  const pool = getPool();
  
  // 恢复用户分享给好友的所有已取消分享（status=2 → status=0）
  const [result1] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 0, updated_at = NOW()
    WHERE user_id = ? AND friend_id = ? AND status = 2
  `, [userId, friendId]);
  
  // 恢复好友分享给用户的所有已取消分享（status=2 → status=0）
  const [result2] = await pool.execute(`
    UPDATE friend_shares 
    SET status = 0, updated_at = NOW()
    WHERE user_id = ? AND friend_id = ? AND status = 2
  `, [friendId, userId]);
  
  const restoredCount = result1.affectedRows + result2.affectedRows;
  
  return restoredCount;
}

module.exports = {
  createFriendShare,
  createFriendShares,
  listReceivedShares,
  listFriendSharesByUser,
  markShareAsRead,
  deleteFriendShare,
  cancelFriendShare,
  cancelSharesByAsset,
  restoreSharesByAsset,
  countActiveSharesByAsset,
  getUnreadShareCount,
  checkIfAssetSharedToUser,
  cancelSharesBetweenUsers,
  restoreSharesBetweenUsers
};

