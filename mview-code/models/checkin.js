const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 签到
 * @param {Number} userId - 用户ID
 * @returns {Object} 签到结果
 */
async function checkin(userId) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    // 检查表是否存在
    try {
      await connection.execute('SELECT 1 FROM checkins LIMIT 1');
    } catch (tableError) {
      connection.release();
      if (tableError.code === 'ER_NO_SUCH_TABLE') {
        Logger.error('checkins table does not exist', { userId });
        throw new Error('签到功能未初始化，请联系管理员创建数据库表');
      }
      throw tableError;
    }
    
    // 检查用户表字段是否存在
    try {
      await connection.execute('SELECT checkin_streak, last_checkin_date FROM users WHERE id = ? LIMIT 1', [userId]);
    } catch (fieldError) {
      connection.release();
      if (fieldError.code === 'ER_BAD_FIELD_ERROR') {
        Logger.error('users table missing checkin fields', { userId, error: fieldError.message });
        throw new Error('签到功能未初始化，请联系管理员更新数据库表结构');
      }
      throw fieldError;
    }
    
    await connection.beginTransaction();
    
    // 检查今天是否已经签到
    const [todayCheckin] = await connection.execute(
      'SELECT * FROM checkins WHERE user_id = ? AND checkin_date = CURDATE()',
      [userId]
    );
    
    if (todayCheckin.length > 0) {
      throw new Error('Already checked in today');
    }
    
    // 获取用户信息
    const [userRows] = await connection.execute(
      'SELECT checkin_streak, last_checkin_date FROM users WHERE id = ?',
      [userId]
    );
    
    if (userRows.length === 0) {
      throw new Error('User not found');
    }
    
    const user = userRows[0];
    const lastCheckinDate = user.last_checkin_date ? new Date(user.last_checkin_date) : null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // 计算连续签到天数
    let consecutiveDays = 1;
    if (lastCheckinDate) {
      lastCheckinDate.setHours(0, 0, 0, 0);
      const daysDiff = Math.floor((today - lastCheckinDate) / (1000 * 60 * 60 * 24));
      
      if (daysDiff === 1) {
        // 连续签到
        consecutiveDays = user.checkin_streak + 1;
      } else if (daysDiff > 1) {
        // 断签，重新开始
        consecutiveDays = 1;
      } else {
        // 同一天，不应该到这里
        throw new Error('Already checked in today');
      }
    }
    
    // 计算签到奖励
    let pointsAwarded = 10; // 基础奖励
    let bonusPoints = 0;
    
    // 连续签到奖励
    if (consecutiveDays >= 30) {
      bonusPoints = 200;
    } else if (consecutiveDays >= 15) {
      bonusPoints = 100;
    } else if (consecutiveDays >= 7) {
      bonusPoints = 50;
    } else if (consecutiveDays >= 3) {
      bonusPoints = 20;
    }
    
    const totalPoints = pointsAwarded + bonusPoints;
    
    // 记录签到
    await connection.execute(
      'INSERT INTO checkins (user_id, checkin_date, points_awarded, consecutive_days, bonus_points) VALUES (?, CURDATE(), ?, ?, ?)',
      [userId, totalPoints, consecutiveDays, bonusPoints]
    );
    
    // 更新用户签到信息
    await connection.execute(
      'UPDATE users SET checkin_streak = ?, last_checkin_date = CURDATE() WHERE id = ?',
      [consecutiveDays, userId]
    );
    
    // 在事务中直接发放积分（避免嵌套事务）
    // 更新用户积分
    await connection.execute(
      'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
      [totalPoints, totalPoints, userId]
    );
    
    // 记录积分历史（基础奖励）
    await connection.execute(
      'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
      [userId, pointsAwarded, 'checkin', `每日签到（连续${consecutiveDays}天）`, null]
    );
    
    // 如果有额外奖励，记录额外积分历史
    if (bonusPoints > 0) {
      await connection.execute(
        'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
        [userId, bonusPoints, 'checkin_bonus', `连续签到奖励（连续${consecutiveDays}天）`, null]
      );
    }
    
    // 清除用户缓存，确保积分数据同步
    try {
      const { clearUserCache } = require('../services/user-cache.service');
      clearUserCache(userId);
    } catch (error) {
      // 如果清除缓存失败，不影响签到
      console.warn('Failed to clear user cache after checkin:', error);
    }
    
    // 记录操作日志
    Logger.operation('POINTS_AWARDED', userId, {
      points: pointsAwarded,
      type: 'checkin',
      description: `每日签到（连续${consecutiveDays}天）`,
      relatedId: null
    });
    
    if (bonusPoints > 0) {
      Logger.operation('POINTS_AWARDED', userId, {
        points: bonusPoints,
        type: 'checkin_bonus',
        description: `连续签到奖励（连续${consecutiveDays}天）`,
        relatedId: null
      });
    }
    
    // 连续30天签到，赠送1个月标准版会员
    if (consecutiveDays === 30) {
      const { updateUserMembershipLevel } = require('./membership');
      const expiresAt = new Date();
      expiresAt.setMonth(expiresAt.getMonth() + 1);
      await updateUserMembershipLevel(userId, 1, expiresAt);
    }
    
    await connection.commit();
    
    Logger.operation('CHECKIN', userId, {
      consecutiveDays,
      pointsAwarded,
      bonusPoints,
      totalPoints
    });
    
    return {
      success: true,
      consecutiveDays,
      pointsAwarded,
      bonusPoints,
      totalPoints
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      Logger.error('Failed to rollback transaction', { userId, error: rollbackError.message });
    }
    Logger.error('Failed to checkin', { userId, error: error.message, stack: error.stack });
    
    // 提供更友好的错误信息
    if (error.code === 'ER_NO_SUCH_TABLE') {
      throw new Error('签到功能未初始化，请联系管理员创建数据库表');
    } else if (error.code === 'ER_BAD_FIELD_ERROR') {
      throw new Error('签到功能未初始化，请联系管理员更新数据库表结构');
    } else if (error.message === 'Already checked in today') {
      throw new Error('今日已签到，请明天再来');
    } else if (error.message === 'User not found') {
      throw new Error('用户不存在');
    }
    
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 获取签到状态
 * @param {Number} userId - 用户ID
 * @returns {Object} 签到状态
 */
async function getCheckinStatus(userId) {
  const pool = getPool();
  
  // 获取用户签到信息
  const [userRows] = await pool.execute(
    'SELECT checkin_streak, last_checkin_date FROM users WHERE id = ?',
    [userId]
  );
  
  if (userRows.length === 0) {
    return null;
  }
  
  const user = userRows[0];
  const lastCheckinDate = user.last_checkin_date ? new Date(user.last_checkin_date) : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  // 检查今天是否已签到
  let isCheckedInToday = false;
  if (lastCheckinDate) {
    lastCheckinDate.setHours(0, 0, 0, 0);
    isCheckedInToday = lastCheckinDate.getTime() === today.getTime();
  }
  
  // 检查是否断签
  let isStreakBroken = false;
  if (lastCheckinDate && !isCheckedInToday) {
    const daysDiff = Math.floor((today - lastCheckinDate) / (1000 * 60 * 60 * 24));
    isStreakBroken = daysDiff > 1;
  }
  
  return {
    consecutiveDays: user.checkin_streak || 0,
    lastCheckinDate: user.last_checkin_date,
    isCheckedInToday,
    isStreakBroken
  };
}

/**
 * 获取签到历史
 * @param {Number} userId - 用户ID
 * @param {Number} limit - 限制数量
 * @param {Number} offset - 偏移量
 * @returns {Array} 签到历史列表
 */
async function getCheckinHistory(userId, limit = 30, offset = 0) {
  const pool = getPool();
  const limitNum = parseInt(limit, 10);
  const offsetNum = parseInt(offset, 10);
  const [rows] = await pool.execute(
    `SELECT * FROM checkins WHERE user_id = ? ORDER BY checkin_date DESC LIMIT ${limitNum} OFFSET ${offsetNum}`,
    [userId]
  );
  return rows;
}

module.exports = {
  checkin,
  getCheckinStatus,
  getCheckinHistory
};

