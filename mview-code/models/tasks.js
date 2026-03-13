const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取任务列表
 * @param {String} type - 任务类型（daily, growth, limited, newbie）
 * @returns {Array} 任务列表
 */
async function getTasks(type = null) {
  const pool = getPool();
  let query = 'SELECT * FROM tasks WHERE enabled = TRUE';
  const params = [];
  
  if (type) {
    query += ' AND task_type = ?';
    params.push(type);
  }
  
  query += ' ORDER BY task_type, id';
  
  const [rows] = await pool.execute(query, params);
  return rows;
}

/**
 * 获取任务详情
 * @param {Number} taskId - 任务ID
 * @returns {Object} 任务详情
 */
async function getTask(taskId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM tasks WHERE id = ?',
    [taskId]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 根据任务标识获取任务
 * @param {String} taskKey - 任务标识
 * @returns {Object} 任务详情
 */
async function getTaskByKey(taskKey) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM tasks WHERE task_key = ? AND enabled = TRUE',
    [taskKey]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 获取用户任务完成情况（增强版，包含详细进度信息）
 * @param {Number} userId - 用户ID
 * @param {String} taskType - 任务类型
 * @returns {Array} 任务完成情况列表
 */
async function getUserTaskProgress(userId, taskType = null) {
  const pool = getPool();
  
  let query = `
    SELECT 
      t.*,
      COALESCE(SUM(CASE WHEN t.task_type = 'daily' AND DATE(tc.completed_at) = CURDATE() THEN tc.completed_count ELSE 0 END), 0) as today_completed,
      COALESCE(SUM(tc.completed_count), 0) as total_completed,
      CASE 
        WHEN t.max_times = 0 THEN FALSE
        WHEN t.task_type = 'daily' THEN 
          CASE WHEN DATE(MAX(tc.completed_at)) = CURDATE() AND COALESCE(SUM(CASE WHEN DATE(tc.completed_at) = CURDATE() THEN tc.completed_count ELSE 0 END), 0) >= t.max_times THEN TRUE ELSE FALSE END
        ELSE COALESCE(SUM(tc.completed_count), 0) >= t.max_times
      END as is_completed,
      CASE 
        WHEN t.max_times = 0 THEN 0
        WHEN t.task_type = 'daily' THEN 
          LEAST(COALESCE(SUM(CASE WHEN DATE(tc.completed_at) = CURDATE() THEN tc.completed_count ELSE 0 END), 0) * 100.0 / t.max_times, 100)
        ELSE LEAST(COALESCE(SUM(tc.completed_count), 0) * 100.0 / t.max_times, 100)
      END as progress_percent
    FROM tasks t
    LEFT JOIN task_completions tc ON t.id = tc.task_id AND tc.user_id = ?
    WHERE t.enabled = TRUE
  `;
  const params = [userId];
  
  if (taskType) {
    query += ' AND t.task_type = ?';
    params.push(taskType);
  }
  
  query += ' GROUP BY t.id ORDER BY t.task_type, t.id';
  
  const [rows] = await pool.execute(query, params);
  
  // 对于成长任务，需要获取实际进度（如上传文件数、分享次数等）
  const enhancedRows = await Promise.all(rows.map(async (row) => {
    let actualProgress = row.total_completed;
    
    // 根据任务类型获取实际进度
    if (row.task_type === 'growth') {
      try {
        const { findById } = require('./user');
        const user = await findById(userId);
        
        // 根据任务key获取实际进度
        if (row.task_key?.includes('upload')) {
          // 获取用户上传的文件数
          const pool = getPool();
          const [assetRows] = await pool.execute(
            'SELECT COUNT(*) as count FROM assets WHERE user_id = ?',
            [userId]
          );
          actualProgress = assetRows[0]?.count || 0;
        } else if (row.task_key?.includes('share')) {
          // 获取用户分享次数
          const [shareRows] = await pool.execute(
            'SELECT COUNT(*) as count FROM shares WHERE user_id = ?',
            [userId]
          );
          actualProgress = shareRows[0]?.count || 0;
        } else if (row.task_key?.includes('friend')) {
          // 获取用户好友数
          const [friendRows] = await pool.execute(
            'SELECT COUNT(*) as count FROM friends WHERE user_id = ?',
            [userId]
          );
          actualProgress = friendRows[0]?.count || 0;
        } else if (row.task_key?.includes('storage')) {
          // 获取用户存储使用量
          actualProgress = user?.storage_used || 0;
        }
        
        // 重新计算进度百分比
        if (row.condition_value) {
          row.progress_percent = Math.min((actualProgress / row.condition_value) * 100, 100);
        }
      } catch (error) {
        // 如果获取失败，使用默认值
        Logger.warn('Failed to get actual progress for task', { taskId: row.id, error: error.message });
      }
    }
    
    return {
      ...row,
      actualProgress,
      completedCount: row.task_type === 'daily' ? row.today_completed : row.total_completed
    };
  }));
  
  return enhancedRows;
}

/**
 * 检查任务是否可以完成
 * @param {Number} userId - 用户ID
 * @param {Number} taskId - 任务ID
 * @returns {Boolean} 是否可以完成
 */
async function canCompleteTask(userId, taskId) {
  const pool = getPool();
  const task = await getTask(taskId);
  
  if (!task || !task.enabled) {
    return false;
  }
  
  // 检查每日任务的完成次数
  if (task.task_type === 'daily') {
    const [rows] = await pool.execute(
      'SELECT COUNT(*) as count FROM task_completions WHERE user_id = ? AND task_id = ? AND DATE(completed_at) = CURDATE()',
      [userId, taskId]
    );
    return rows[0].count < task.max_times;
  }
  
  // 检查成长任务的完成次数
  if (task.max_times > 0) {
    const [rows] = await pool.execute(
      'SELECT SUM(completed_count) as total FROM task_completions WHERE user_id = ? AND task_id = ?',
      [userId, taskId]
    );
    const total = rows[0].total || 0;
    return total < task.max_times;
  }
  
  return true;
}

/**
 * 完成任务
 * @param {Number} userId - 用户ID
 * @param {Number} taskId - 任务ID
 * @param {Number} progress - 进度（可选）
 * @returns {Object} 任务完成结果
 */
async function completeTask(userId, taskId, progress = 1) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    // 检查表是否存在
    try {
      await connection.execute('SELECT 1 FROM task_completions LIMIT 1');
    } catch (tableError) {
      connection.release();
      if (tableError.code === 'ER_NO_SUCH_TABLE') {
        Logger.error('task_completions table does not exist', { userId, taskId });
        throw new Error('任务功能未初始化，请联系管理员创建数据库表');
      }
      throw tableError;
    }
    
    await connection.beginTransaction();
    
    const task = await getTask(taskId);
    if (!task || !task.enabled) {
      throw new Error('Task not found or disabled');
    }
    
    // 检查是否可以完成
    const canComplete = await canCompleteTask(userId, taskId);
    if (!canComplete) {
      throw new Error('Task already completed or limit reached');
    }
    
    // 记录任务完成
    await connection.execute(
      'INSERT INTO task_completions (user_id, task_id, completed_count, points_awarded) VALUES (?, ?, ?, ?)',
      [userId, taskId, progress, task.points_reward]
    );
    
    // 在事务中直接发放积分（避免嵌套事务）
    // 更新用户积分
    await connection.execute(
      'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
      [task.points_reward, task.points_reward, userId]
    );
    
    // 记录积分历史
    await connection.execute(
      'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
      [userId, task.points_reward, 'task', `完成任务：${task.task_name}`, taskId]
    );
    
    // 清除用户缓存，确保积分数据同步
    try {
      const { clearUserCache } = require('../services/user-cache.service');
      clearUserCache(userId);
    } catch (error) {
      // 如果清除缓存失败，不影响任务完成
      console.warn('Failed to clear user cache after completing task:', error);
    }
    
    await connection.commit();
    
    // 记录操作日志
    Logger.operation('TASK_COMPLETED', userId, {
      taskId,
      taskName: task.task_name,
      points: task.points_reward,
      progress
    });
    
    Logger.operation('POINTS_AWARDED', userId, {
      points: task.points_reward,
      type: 'task',
      description: `完成任务：${task.task_name}`,
      relatedId: taskId
    });
    
    return {
      success: true,
      points: task.points_reward,
      task: task
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      Logger.error('Failed to rollback transaction', { userId, taskId, error: rollbackError.message });
    }
    Logger.error('Failed to complete task', { userId, taskId, error: error.message, stack: error.stack });
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 根据任务标识完成任务
 * @param {Number} userId - 用户ID
 * @param {String} taskKey - 任务标识
 * @param {Number} progress - 进度（可选）
 * @returns {Object} 任务完成结果
 */
async function completeTaskByKey(userId, taskKey, progress = 1) {
  const task = await getTaskByKey(taskKey);
  if (!task) {
    throw new Error('Task not found');
  }
  return await completeTask(userId, task.id, progress);
}

module.exports = {
  getTasks,
  getTask,
  getTaskByKey,
  getUserTaskProgress,
  canCompleteTask,
  completeTask,
  completeTaskByKey
};

