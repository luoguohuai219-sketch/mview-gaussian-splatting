// 分享评论数据模型
const { getPool } = require('./db');

/**
 * 创建评论
 * @param {Number} shareId - 分享ID
 * @param {Number|null} userId - 评论者ID（可为null，匿名评论）
 * @param {String} nickname - 评论者昵称（匿名时使用）
 * @param {String} content - 评论内容
 * @returns {Number} 评论ID
 */
async function createComment(shareId, userId, nickname, content) {
  const pool = getPool();
  const [result] = await pool.execute(`
    INSERT INTO share_comments (share_id, user_id, nickname, content, status)
    VALUES (?, ?, ?, ?, 1)
  `, [shareId, userId, nickname, content]);
  
  return result.insertId;
}

/**
 * 获取分享的评论列表
 * @param {Number} shareId - 分享ID
 * @param {Number} page - 页码（从1开始）
 * @param {Number} pageSize - 每页数量
 * @returns {Object} { comments: Array, total: Number }
 */
async function listCommentsByShare(shareId, page = 1, pageSize = 20) {
  const pool = getPool();
  const offset = (page - 1) * pageSize;
  
  // 获取总数
  const [countRows] = await pool.execute(`
    SELECT COUNT(*) as total
    FROM share_comments
    WHERE share_id = ? AND status = 1
  `, [shareId]);
  const total = countRows[0].total;
  
  // 获取评论列表
  const [rows] = await pool.execute(`
    SELECT 
      c.id,
      c.share_id,
      c.user_id,
      c.nickname,
      c.content,
      c.created_at,
      u.avatar_url,
      u.phone
    FROM share_comments c
    LEFT JOIN users u ON c.user_id = u.id
    WHERE c.share_id = ? AND c.status = 1
    ORDER BY c.created_at ASC
    LIMIT ${parseInt(pageSize)} OFFSET ${parseInt(offset)}
  `, [shareId]);
  
  return {
    comments: rows,
    total,
    page,
    pageSize
  };
}

/**
 * 获取评论详情
 * @param {Number} commentId - 评论ID
 * @returns {Object|null} 评论记录，不存在返回null
 */
async function getCommentById(commentId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      c.*,
      u.avatar_url,
      u.phone
    FROM share_comments c
    LEFT JOIN users u ON c.user_id = u.id
    WHERE c.id = ? AND c.status = 1
  `, [commentId]);
  
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 删除评论（软删除）
 * @param {Number} commentId - 评论ID
 * @param {Number|null} userId - 用户ID（验证权限，null表示管理员）
 * @returns {Boolean} 是否删除成功
 */
async function deleteComment(commentId, userId = null) {
  const pool = getPool();
  
  // 验证评论存在
  const comment = await getCommentById(commentId);
  if (!comment) {
    return false;
  }
  
  // 验证权限：只有评论者本人或管理员可以删除
  if (userId !== null && comment.user_id !== userId) {
    return false;
  }
  
  // 软删除
  await pool.execute(
    'UPDATE share_comments SET status = 0 WHERE id = ?',
    [commentId]
  );
  
  return true;
}

/**
 * 获取评论数量
 * @param {Number} shareId - 分享ID
 * @returns {Number} 评论数量
 */
async function getCommentCount(shareId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT COUNT(*) as count
    FROM share_comments
    WHERE share_id = ? AND status = 1
  `, [shareId]);
  
  return rows[0].count;
}

module.exports = {
  createComment,
  listCommentsByShare,
  getCommentById,
  deleteComment,
  getCommentCount
};

