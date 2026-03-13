// 分享点赞数据模型
const { getPool } = require('./db');

/**
 * 点赞或取消点赞
 * @param {Number} shareId - 分享ID
 * @param {Number|null} userId - 点赞者ID（可为null，匿名点赞）
 * @returns {Object} { liked: Boolean, action: 'like' | 'unlike' }
 */
async function toggleLike(shareId, userId) {
  const pool = getPool();
  
  // 检查是否已点赞
  const [existing] = await pool.execute(`
    SELECT id FROM share_likes
    WHERE share_id = ? AND user_id = ?
  `, [shareId, userId]);
  
  if (existing.length > 0) {
    // 取消点赞
    await pool.execute(`
      DELETE FROM share_likes
      WHERE share_id = ? AND user_id = ?
    `, [shareId, userId]);
    
    return { liked: false, action: 'unlike' };
  } else {
    // 点赞
    await pool.execute(`
      INSERT INTO share_likes (share_id, user_id)
      VALUES (?, ?)
    `, [shareId, userId]);
    
    return { liked: true, action: 'like' };
  }
}

/**
 * 检查用户是否已点赞
 * @param {Number} shareId - 分享ID
 * @param {Number|null} userId - 用户ID
 * @returns {Boolean} 是否已点赞
 */
async function isLiked(shareId, userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT id FROM share_likes
    WHERE share_id = ? AND user_id = ?
  `, [shareId, userId]);
  
  return rows.length > 0;
}

/**
 * 获取点赞数量
 * @param {Number} shareId - 分享ID
 * @returns {Number} 点赞数量
 */
async function getLikeCount(shareId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT COUNT(*) as count
    FROM share_likes
    WHERE share_id = ?
  `, [shareId]);
  
  return rows[0].count;
}

/**
 * 获取点赞列表（可选，用于显示点赞用户）
 * @param {Number} shareId - 分享ID
 * @param {Number} limit - 限制数量
 * @returns {Array} 点赞列表
 */
async function getLikeList(shareId, limit = 10) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      l.id,
      l.user_id,
      l.created_at,
      u.nickname,
      u.avatar_url
    FROM share_likes l
    LEFT JOIN users u ON l.user_id = u.id
    WHERE l.share_id = ?
    ORDER BY l.created_at DESC
    LIMIT ${parseInt(limit)}
  `, [shareId]);
  
  return rows;
}

module.exports = {
  toggleLike,
  isLiked,
  getLikeCount,
  getLikeList
};

