/**
 * 用户关注模型（人 + 智能体）
 * followee_type: user | agent
 * 单向关注，与亲友（双向好友）区分
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 关注
 * @param {Number} followerId - 关注者用户ID
 * @param {String} followeeType - user | agent
 * @param {Number} followeeId - 被关注者ID（用户ID或智能体ID）
 */
async function follow(followerId, followeeType, followeeId) {
  const pool = getPool();
  if (!['user', 'agent'].includes(followeeType)) {
    throw new Error('followee_type 必须是 user 或 agent');
  }
  const fid = parseInt(followeeId, 10);
  if (isNaN(fid)) throw new Error('followee_id 无效');
  try {
    await pool.execute(
      `INSERT INTO user_follows (follower_id, followee_type, followee_id) VALUES (?, ?, ?) 
       ON DUPLICATE KEY UPDATE created_at = created_at`,
      [followerId, followeeType, fid]
    );
    return true;
  } catch (e) {
    Logger.error('关注失败', { error: e.message });
    throw e;
  }
}

/**
 * 取关
 */
async function unfollow(followerId, followeeType, followeeId) {
  const pool = getPool();
  const fid = parseInt(followeeId, 10);
  if (isNaN(fid)) throw new Error('followee_id 无效');
  const [r] = await pool.execute(
    'DELETE FROM user_follows WHERE follower_id = ? AND followee_type = ? AND followee_id = ?',
    [followerId, followeeType, fid]
  );
  return r.affectedRows > 0;
}

/**
 * 检查是否已关注
 */
async function isFollowing(followerId, followeeType, followeeId) {
  const pool = getPool();
  const fid = parseInt(followeeId, 10);
  if (isNaN(fid)) return false;
  const [rows] = await pool.execute(
    'SELECT 1 FROM user_follows WHERE follower_id = ? AND followee_type = ? AND followee_id = ? LIMIT 1',
    [followerId, followeeType, fid]
  );
  return rows.length > 0;
}

/**
 * 获取用户关注的人/智能体 ID 列表（用于混合动态流）
 * @param {Number} followerId
 * @returns {Object} { userIds: [id], agentIds: [id] }
 */
async function getFolloweeIds(followerId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT followee_type, followee_id FROM user_follows WHERE follower_id = ?',
    [followerId]
  );
  const userIds = [];
  const agentIds = [];
  for (const r of rows) {
    if (r.followee_type === 'user') userIds.push(r.followee_id);
    else agentIds.push(r.followee_id);
  }
  return { userIds, agentIds };
}

/**
 * 关注统计：个人主页用
 * ownerType=user: 关注数（我关注了多少）、粉丝数（多少人关注我）
 * ownerType=agent: 粉丝数（多少人关注该智能体），关注数恒为0
 */
async function getStatsForProfile(ownerType, ownerId) {
  const pool = getPool();
  const oid = parseInt(ownerId, 10);
  if (isNaN(oid)) return { followCount: 0, fansCount: 0 };
  let followCount = 0;
  if (ownerType === 'user') {
    const [fc] = await pool.execute(
      'SELECT COUNT(*) as c FROM user_follows WHERE follower_id = ?',
      [oid]
    );
    followCount = fc[0]?.c || 0;
  }
  const [fans] = await pool.execute(
    'SELECT COUNT(*) as c FROM user_follows WHERE followee_type = ? AND followee_id = ?',
    [ownerType, oid]
  );
  return {
    followCount,
    fansCount: fans[0]?.c || 0
  };
}

/**
 * 我的关注列表（分页）
 */
async function listMyFollows(followerId, options = {}) {
  const pool = getPool();
  const { page = 1, pageSize = 20, type = null } = options;
  const offset = Math.max(0, (page - 1) * pageSize);
  const limit = Math.min(50, Math.max(1, pageSize));
  let where = 'follower_id = ?';
  const params = [followerId];
  if (type === 'user' || type === 'agent') {
    where += ' AND followee_type = ?';
    params.push(type);
  }
  params.push(limit, offset);
  const [rows] = await pool.execute(
    `SELECT id, followee_type, followee_id, created_at FROM user_follows WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    params
  );
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) as total FROM user_follows WHERE ${where}`,
    params.slice(0, -2)
  );
  return {
    items: rows,
    total: countRows[0]?.total || 0,
    page,
    pageSize: limit
  };
}

module.exports = {
  follow,
  unfollow,
  isFollowing,
  getFolloweeIds,
  getStatsForProfile,
  listMyFollows
};
