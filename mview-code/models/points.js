const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取用户积分余额
 * @param {Number} userId - 用户ID
 * @returns {Number} 积分余额
 */
async function getPointsBalance(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT points FROM users WHERE id = ?',
    [userId]
  );
  if (rows.length === 0) {
    return 0;
  }
  // 处理 NULL 值，确保返回数字
  const points = rows[0].points;
  return points !== null && points !== undefined ? Number(points) : 0;
}

/**
 * 发放积分
 * @param {Number} userId - 用户ID
 * @param {Number} points - 积分数量
 * @param {String} type - 积分类型
 * @param {String} description - 描述
 * @param {Number} relatedId - 关联ID
 * @returns {Boolean} 是否成功
 */
async function awardPoints(userId, points, type, description = '', relatedId = null) {
  // 修复问题2：添加参数验证
  if (!userId || userId <= 0) {
    throw new Error('用户ID无效');
  }
  
  if (!points || points <= 0) {
    throw new Error('积分数量必须大于0');
  }
  
  if (points > 1000000) {
    throw new Error('单次发放积分不能超过100万');
  }
  
  if (!type || typeof type !== 'string') {
    throw new Error('积分类型无效');
  }
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    // 检查表是否存在（在事务之前）
    try {
      await connection.execute('SELECT 1 FROM points_history LIMIT 1');
    } catch (tableError) {
      connection.release();
      if (tableError.code === 'ER_NO_SUCH_TABLE') {
        Logger.error('points_history table does not exist', { userId });
        throw new Error('积分功能未初始化，请联系管理员创建数据库表');
      }
      throw tableError;
    }
    
    await connection.beginTransaction();
    
    // 更新用户积分
    await connection.execute(
      'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
      [points, points, userId]
    );
    
    // 记录积分历史
    await connection.execute(
      'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
      [userId, points, type, description, relatedId]
    );
    
    await connection.commit();
    
    // 清除用户缓存，确保积分数据同步
    try {
      const { clearUserCache } = require('../services/user-cache.service');
      clearUserCache(userId);
    } catch (error) {
      // 如果清除缓存失败，不影响积分发放
      console.warn('Failed to clear user cache after awarding points:', error);
    }
    
    Logger.operation('POINTS_AWARDED', userId, {
      points,
      type,
      description,
      relatedId
    });
    
    // 创建积分变动通知（只对特定类型发送通知）
    // 过滤掉不需要通知的类型：order_deduction（订单抵扣）、order_refund（订单退款）、admin_adjustment（管理员调整）
    const notificationTypes = ['register', 'recharge', 'referral', 'daily_task', 'task_complete', 'signin', 'checkin', 'chat_gift_receive'];
    if (notificationTypes.includes(type)) {
      try {
        const { createNotification } = require('./notification');
        const typeNames = {
          'register': '注册奖励',
          'recharge': '充值奖励',
          'referral': '推荐奖励',
          'daily_task': '每日任务',
          'task_complete': '任务完成',
          'signin': '签到奖励',
          'checkin': '签到奖励',
          'chat_gift_receive': '收到礼物'
        };
        const typeName = typeNames[type] || '积分奖励';
        await createNotification({
          userId: userId,
          type: 'points_earned',
          title: '获得积分',
          content: `恭喜您获得 ${points} 积分！${description ? `（${description}）` : ''}`,
          linkType: null,
          linkId: null
        });
      } catch (notifError) {
        // 通知创建失败不影响积分发放
        Logger.warn('Failed to send points earned notification', { 
          userId, 
          points, 
          type,
          error: notifError.message 
        });
      }
    }
    
    return true;
  } catch (error) {
    await connection.rollback();
    Logger.error('Failed to award points', { userId, points, type, error: error.message });
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 扣除积分
 * @param {Number} userId - 用户ID
 * @param {Number} points - 积分数量
 * @param {String} type - 积分类型
 * @param {String} description - 描述
 * @param {Number} relatedId - 关联ID
 * @returns {Boolean} 是否成功
 */
async function deductPoints(userId, points, type, description = '', relatedId = null) {
  // 修复问题2：添加参数验证
  if (!userId || userId <= 0) {
    throw new Error('用户ID无效');
  }
  
  if (!points || points <= 0) {
    throw new Error('积分数量必须大于0');
  }
  
  if (points > 1000000) {
    throw new Error('单次扣除积分不能超过100万');
  }
  
  if (!type || typeof type !== 'string') {
    throw new Error('积分类型无效');
  }
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 检查积分余额
    const [userRows] = await connection.execute(
      'SELECT points FROM users WHERE id = ?',
      [userId]
    );
    
    if (userRows.length === 0) {
      throw new Error('User not found');
    }
    
    const currentPoints = userRows[0].points || 0;
    if (currentPoints < points) {
      throw new Error('Insufficient points');
    }
    
    // 更新用户积分（必须命中 1 行，否则视为扣款未生效）
    const [updateResult] = await connection.execute(
      'UPDATE users SET points = points - ?, total_points_spent = total_points_spent + ? WHERE id = ?',
      [points, points, userId]
    );
    const affectedRows = updateResult && updateResult.affectedRows != null ? updateResult.affectedRows : 0;
    if (affectedRows !== 1) {
      throw new Error('扣款未生效：用户积分未更新（affectedRows=' + affectedRows + '）');
    }
    
    // 记录积分历史
    await connection.execute(
      'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
      [userId, -points, type, description, relatedId]
    );
    
    await connection.commit();
    
    // 清除用户缓存，确保积分数据同步
    try {
      const { clearUserCache } = require('../services/user-cache.service');
      clearUserCache(userId);
    } catch (error) {
      // 如果清除缓存失败，不影响积分扣除
      console.warn('Failed to clear user cache after deducting points:', error);
    }
    
    Logger.operation('POINTS_DEDUCTED', userId, {
      points,
      type,
      description,
      relatedId
    });
    
    return true;
  } catch (error) {
    await connection.rollback();
    Logger.error('Failed to deduct points', { userId, points, type, error: error.message });
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 获取积分记录
 * @param {Number} userId - 用户ID
 * @param {Number} limit - 限制数量
 * @param {Number} offset - 偏移量
 * @param {String} yearMonth - 年月筛选（格式：YYYY-MM），可选
 * @param {String} type - 类型筛选（'all' | 'earned' | 'spent'），可选
 * @returns {Array} 积分记录列表
 */
async function getPointsHistory(userId, limit = 50, offset = 0, yearMonth = null, type = 'all') {
  const pool = getPool();
  const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 50), 200);
  const offsetNum = Math.max(0, parseInt(offset, 10) || 0);
  
  let query = `SELECT * FROM points_history WHERE user_id = ?`;
  const params = [userId];
  
  // 按月筛选
  if (yearMonth) {
    query += ` AND DATE_FORMAT(created_at, '%Y-%m') = ?`;
    params.push(yearMonth);
  }
  
  // 按类型筛选
  if (type === 'earned') {
    query += ` AND points > 0`;
  } else if (type === 'spent') {
    query += ` AND points < 0`;
  }
  
  query += ` ORDER BY created_at DESC LIMIT ${limitNum} OFFSET ${offsetNum}`;
  
  const [rows] = await pool.execute(query, params);
  return rows;
}

/**
 * 获取月度积分统计
 * @param {Number} userId - 用户ID
 * @param {String} yearMonth - 年月（格式：YYYY-MM）
 * @returns {Object} 月度统计信息
 */
async function getMonthlyPointsStats(userId, yearMonth) {
  const pool = getPool();
  
  // 获取月度总获得、总消费、记录数
  const [statsRows] = await pool.execute(
    `SELECT 
      COALESCE(SUM(CASE WHEN points > 0 THEN points ELSE 0 END), 0) as total_earned,
      COALESCE(SUM(CASE WHEN points < 0 THEN ABS(points) ELSE 0 END), 0) as total_spent,
      COUNT(*) as total_count
    FROM points_history 
    WHERE user_id = ? AND DATE_FORMAT(created_at, '%Y-%m') = ?`,
    [userId, yearMonth]
  );
  
  // 按类型统计
  const [typeStatsRows] = await pool.execute(
    `SELECT 
      type,
      COALESCE(SUM(CASE WHEN points > 0 THEN points ELSE 0 END), 0) as earned,
      COALESCE(SUM(CASE WHEN points < 0 THEN ABS(points) ELSE 0 END), 0) as spent,
      COUNT(*) as count
    FROM points_history 
    WHERE user_id = ? AND DATE_FORMAT(created_at, '%Y-%m') = ?
    GROUP BY type
    ORDER BY spent DESC, earned DESC`,
    [userId, yearMonth]
  );
  
  return {
    totalEarned: statsRows[0]?.total_earned || 0,
    totalSpent: statsRows[0]?.total_spent || 0,
    totalCount: statsRows[0]?.total_count || 0,
    byType: typeStatsRows.map(row => ({
      type: row.type,
      earned: row.earned,
      spent: row.spent,
      count: row.count
    }))
  };
}

/**
 * 为「有余额但无流水」的用户补写一条积分流水（仅插入记录，不改变余额）
 * 用于老账户或曾未写入 points_history 的情况，使积分中心能显示至少一条记录
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否执行了补写
 */
async function ensurePointsHistoryBackfill(userId) {
  if (!userId || userId <= 0) return false;
  const pool = getPool();
  try {
    const [countRows] = await pool.execute(
      'SELECT COUNT(*) AS cnt FROM points_history WHERE user_id = ?',
      [userId]
    );
    if (countRows[0].cnt > 0) return false;
    const balance = await getPointsBalance(userId);
    if (balance <= 0) return false;
    await pool.execute(
      'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
      [userId, balance, 'history_backfill', '历史余额补录（此前积分已到账，此处补记流水）', null]
    );
    Logger.info('积分流水补录', { userId, points: balance });
    return true;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('points_history 表不存在，跳过补录', { userId });
      return false;
    }
    Logger.error('ensurePointsHistoryBackfill failed', { userId, error: e.message });
    return false;
  }
}

/**
 * 获取可用的年月列表（用户有积分记录的月份）
 * @param {Number} userId - 用户ID
 * @returns {Array} 年月列表（格式：YYYY-MM）
 */
async function getAvailableMonths(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT DISTINCT DATE_FORMAT(created_at, '%Y-%m') as \`year_month\`
    FROM points_history 
    WHERE user_id = ?
    ORDER BY \`year_month\` DESC
    LIMIT 12`,
    [userId]
  );
  return rows.map(row => row.year_month);
}

/**
 * 获取积分统计
 * @param {Number} userId - 用户ID
 * @returns {Object} 积分统计信息
 */
async function getPointsStats(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT points, total_points_earned, total_points_spent FROM users WHERE id = ?',
    [userId]
  );
  
  if (rows.length === 0) {
    return null;
  }
  
  return {
    balance: rows[0].points,
    totalEarned: rows[0].total_points_earned,
    totalSpent: rows[0].total_points_spent
  };
}

module.exports = {
  getPointsBalance,
  awardPoints,
  deductPoints,
  getPointsHistory,
  getPointsStats,
  getMonthlyPointsStats,
  getAvailableMonths,
  ensurePointsHistoryBackfill
};

