// 推荐系统数据模型
const { getPool } = require('./db');
const crypto = require('crypto');

/**
 * 生成推荐码
 * @returns {String} 随机生成的推荐码
 */
function generateReferralCode() {
  // 生成8位随机码，格式：REF + 5位随机字符
  const randomPart = crypto.randomBytes(3).toString('hex').substring(0, 5).toUpperCase();
  return `REF${randomPart}`;
}

/**
 * 为用户生成或获取推荐码
 * @param {Number} userId - 用户ID
 * @returns {String} 推荐码
 */
async function getOrCreateReferralCode(userId) {
  const pool = getPool();
  
  // 检查是否已有推荐码
  const [rows] = await pool.execute(
    'SELECT referral_code FROM users WHERE id = ?',
    [userId]
  );
  
  if (rows.length > 0 && rows[0].referral_code) {
    return rows[0].referral_code;
  }
  
  // 生成新的推荐码
  let referralCode;
  let exists = true;
  
  // 确保推荐码唯一
  while (exists) {
    referralCode = generateReferralCode();
    const [check] = await pool.execute(
      'SELECT id FROM users WHERE referral_code = ?',
      [referralCode]
    );
    exists = check.length > 0;
  }
  
  // 保存推荐码
  await pool.execute(
    'UPDATE users SET referral_code = ? WHERE id = ?',
    [referralCode, userId]
  );
  
  return referralCode;
}

/**
 * 根据推荐码查找用户
 * @param {String} referralCode - 推荐码
 * @returns {Object|null} 用户对象，不存在返回null
 */
async function findUserByReferralCode(referralCode) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT id, phone, nickname FROM users WHERE referral_code = ? AND status = 1',
    [referralCode]
  );
  
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 创建推荐记录
 * @param {Number} referrerId - 推荐人ID
 * @param {Number} refereeId - 被推荐人ID
 * @param {Number} pointsAwarded - 获得的积分
 * @returns {Number} 推荐记录ID
 */
async function createReferral(referrerId, refereeId, pointsAwarded = 200) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    // 检查是否已存在推荐记录
    const [existing] = await connection.execute(
      'SELECT id FROM referrals WHERE referrer_id = ? AND referee_id = ?',
      [referrerId, refereeId]
    );
    
    if (existing.length > 0) {
      connection.release();
      return existing[0].id;
    }
    
    await connection.beginTransaction();
    
    // 创建推荐记录
    const [result] = await connection.execute(`
      INSERT INTO referrals (referrer_id, referee_id, points_awarded, status)
      VALUES (?, ?, ?, 1)
    `, [referrerId, refereeId, pointsAwarded]);
    
    // 更新推荐人的统计
    await connection.execute(`
      UPDATE users 
      SET total_referrals = total_referrals + 1
      WHERE id = ?
    `, [referrerId]);
    
    // 在事务中直接发放积分（避免嵌套事务）
    try {
      // 检查表是否存在
      await connection.execute('SELECT 1 FROM points_history LIMIT 1');
      
      // 更新用户积分
      await connection.execute(`
        UPDATE users 
        SET points = points + ?,
            total_points_earned = COALESCE(total_points_earned, 0) + ?
        WHERE id = ?
      `, [pointsAwarded, pointsAwarded, referrerId]);
      
      // 记录积分历史
      await connection.execute(
        'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
        [referrerId, pointsAwarded, 'referral', '推荐注册奖励', result.insertId]
      );
      
      // 清除用户缓存
      try {
        const { clearUserCache } = require('../services/user-cache.service');
        clearUserCache(referrerId);
      } catch (error) {
        console.warn('Failed to clear user cache after referral:', error);
      }
    } catch (pointsError) {
      // 如果积分系统还没初始化，使用旧的方式
      console.warn('Failed to award points via points system, using old method:', pointsError.message);
      await connection.execute(`
        UPDATE users 
        SET points = points + ?,
            total_points_earned = COALESCE(total_points_earned, 0) + ?
        WHERE id = ?
      `, [pointsAwarded, pointsAwarded, referrerId]);
    }
    
    await connection.commit();
    
    return result.insertId;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      Logger.error('Failed to rollback transaction', { referrerId, refereeId, error: rollbackError.message });
    }
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 获取用户的推荐统计
 * @param {Number} userId - 用户ID
 * @returns {Object} 推荐统计信息（totalReferrals、totalPoints 仅统计推荐获得的，不含用户总积分）
 */
async function getReferralStats(userId) {
  const pool = getPool();
  
  // 推荐总数：从 users 或 referrals 表取（保持一致）
  const [userRows] = await pool.execute(
    'SELECT total_referrals FROM users WHERE id = ?',
    [userId]
  );
  
  // 推荐获得积分：仅统计 referrals 表中该用户作为推荐人获得的积分总和
  const [sumRows] = await pool.execute(
    'SELECT COALESCE(SUM(points_awarded), 0) AS referral_points FROM referrals WHERE referrer_id = ? AND status = 1',
    [userId]
  );
  
  // 获取最近的推荐记录
  const [referralRows] = await pool.execute(`
    SELECT 
      r.id,
      r.referee_id,
      r.points_awarded,
      r.created_at,
      u.phone,
      u.nickname
    FROM referrals r
    JOIN users u ON r.referee_id = u.id
    WHERE r.referrer_id = ? AND r.status = 1
    ORDER BY r.created_at DESC
    LIMIT 10
  `, [userId]);
  
  return {
    totalReferrals: userRows[0]?.total_referrals || 0,
    totalPoints: Number(sumRows[0]?.referral_points) || 0,
    recentReferrals: referralRows
  };
}

/**
 * 检查用户是否已使用推荐码注册
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否已使用推荐码
 */
async function hasUsedReferralCode(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT referred_by FROM users WHERE id = ?',
    [userId]
  );
  
  return rows.length > 0 && rows[0].referred_by !== null;
}

module.exports = {
  generateReferralCode,
  getOrCreateReferralCode,
  findUserByReferralCode,
  createReferral,
  getReferralStats,
  hasUsedReferralCode
};


