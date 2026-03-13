const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 确保用户统计记录存在（如果不存在则创建）
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否成功
 */
async function ensureUserStats(userId) {
  const pool = getPool();
  try {
    // 使用 INSERT IGNORE 或 ON DUPLICATE KEY UPDATE
    await pool.execute(
      `INSERT INTO user_stats (user_id, total_online_time, today_online_time, week_online_time, month_online_time,
        total_share_count, today_share_count, week_share_count, month_share_count,
        total_consumption, today_consumption, week_consumption, month_consumption,
        last_active_at, stats_updated_at)
      VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, NOW(), NOW())
      ON DUPLICATE KEY UPDATE stats_updated_at = NOW()`,
      [userId]
    );
    return true;
  } catch (error) {
    Logger.error('Failed to ensure user stats', { userId, error: error.message });
    return false;
  }
}

/**
 * 记录用户活动（更新最后活跃时间）
 * @param {Number} userId - 用户ID
 * @param {Number} onlineSeconds - 本次活动的在线时长（秒），默认0
 * @returns {Boolean} 是否成功
 */
async function recordUserActivity(userId, onlineSeconds = 0) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 确保统计记录存在
    await ensureUserStats(userId);
    
    // 更新在线时长和最后活跃时间
    if (onlineSeconds > 0) {
      await connection.execute(
        `UPDATE user_stats SET
          total_online_time = total_online_time + ?,
          today_online_time = today_online_time + ?,
          week_online_time = week_online_time + ?,
          month_online_time = month_online_time + ?,
          last_active_at = NOW(),
          stats_updated_at = NOW()
        WHERE user_id = ?`,
        [onlineSeconds, onlineSeconds, onlineSeconds, onlineSeconds, userId]
      );
    } else {
      // 只更新最后活跃时间
      await connection.execute(
        `UPDATE user_stats SET
          last_active_at = NOW(),
          stats_updated_at = NOW()
        WHERE user_id = ?`,
        [userId]
      );
    }
    
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    Logger.error('Failed to record user activity', { userId, onlineSeconds, error: error.message });
    return false;
  } finally {
    connection.release();
  }
}

/**
 * 增加分享次数
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否成功
 */
async function incrementShareCount(userId) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 确保统计记录存在
    await ensureUserStats(userId);
    
    // 增加分享次数
    await connection.execute(
      `UPDATE user_stats SET
        total_share_count = total_share_count + 1,
        today_share_count = today_share_count + 1,
        week_share_count = week_share_count + 1,
        month_share_count = month_share_count + 1,
        stats_updated_at = NOW()
      WHERE user_id = ?`,
      [userId]
    );
    
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    Logger.error('Failed to increment share count', { userId, error: error.message });
    return false;
  } finally {
    connection.release();
  }
}

/**
 * 增加消费金额
 * @param {Number} userId - 用户ID
 * @param {Number} amount - 消费金额
 * @returns {Boolean} 是否成功
 */
async function incrementConsumption(userId, amount) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 确保统计记录存在
    await ensureUserStats(userId);
    
    // 增加消费金额
    await connection.execute(
      `UPDATE user_stats SET
        total_consumption = total_consumption + ?,
        today_consumption = today_consumption + ?,
        week_consumption = week_consumption + ?,
        month_consumption = month_consumption + ?,
        stats_updated_at = NOW()
      WHERE user_id = ?`,
      [amount, amount, amount, amount, userId]
    );
    
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    Logger.error('Failed to increment consumption', { userId, amount, error: error.message });
    return false;
  } finally {
    connection.release();
  }
}

/**
 * 获取用户统计数据
 * @param {Number} userId - 用户ID
 * @returns {Object|null} 统计数据对象
 */
async function getUserStats(userId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM user_stats WHERE user_id = ?',
      [userId]
    );
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    Logger.error('Failed to get user stats', { userId, error: error.message });
    return null;
  }
}

/**
 * 重置今日统计（定时任务调用）
 * @returns {Boolean} 是否成功
 */
async function resetTodayStats() {
  const pool = getPool();
  try {
    await pool.execute(
      `UPDATE user_stats SET
        today_online_time = 0,
        today_share_count = 0,
        today_consumption = 0,
        stats_updated_at = NOW()
      WHERE DATE(stats_updated_at) < CURDATE()`
    );
    Logger.info('Reset today stats completed');
    return true;
  } catch (error) {
    Logger.error('Failed to reset today stats', { error: error.message });
    return false;
  }
}

/**
 * 重置本周统计（定时任务调用）
 * @returns {Boolean} 是否成功
 */
async function resetWeekStats() {
  const pool = getPool();
  try {
    await pool.execute(
      `UPDATE user_stats SET
        week_online_time = 0,
        week_share_count = 0,
        week_consumption = 0,
        stats_updated_at = NOW()
      WHERE YEARWEEK(stats_updated_at, 1) < YEARWEEK(CURDATE(), 1)`
    );
    Logger.info('Reset week stats completed');
    return true;
  } catch (error) {
    Logger.error('Failed to reset week stats', { error: error.message });
    return false;
  }
}

/**
 * 重置本月统计（定时任务调用）
 * @returns {Boolean} 是否成功
 */
async function resetMonthStats() {
  const pool = getPool();
  try {
    await pool.execute(
      `UPDATE user_stats SET
        month_online_time = 0,
        month_share_count = 0,
        month_consumption = 0,
        stats_updated_at = NOW()
      WHERE DATE_FORMAT(stats_updated_at, '%Y-%m') < DATE_FORMAT(CURDATE(), '%Y-%m')`
    );
    Logger.info('Reset month stats completed');
    return true;
  } catch (error) {
    Logger.error('Failed to reset month stats', { error: error.message });
    return false;
  }
}

/**
 * 为所有现有用户初始化统计记录
 * @returns {Number} 初始化的用户数量
 */
async function initializeAllUserStats() {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `INSERT INTO user_stats (user_id, total_online_time, today_online_time, week_online_time, month_online_time,
        total_share_count, today_share_count, week_share_count, month_share_count,
        total_consumption, today_consumption, week_consumption, month_consumption,
        last_active_at, stats_updated_at)
      SELECT id, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, NULL, NOW()
      FROM users
      WHERE role = 0
      AND id NOT IN (SELECT user_id FROM user_stats)`
    );
    
    const count = result.affectedRows || 0;
    Logger.info(`Initialized user stats for ${count} users`);
    return count;
  } catch (error) {
    Logger.error('Failed to initialize all user stats', { error: error.message });
    return 0;
  }
}

module.exports = {
  ensureUserStats,
  recordUserActivity,
  incrementShareCount,
  incrementConsumption,
  getUserStats,
  resetTodayStats,
  resetWeekStats,
  resetMonthStats,
  initializeAllUserStats
};

