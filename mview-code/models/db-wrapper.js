// 数据库查询包装器，用于慢查询监控
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 包装execute方法，记录慢查询
 */
async function execute(sql, params = []) {
  const startTime = Date.now();
  try {
    const pool = getPool();
    const result = await pool.execute(sql, params);
    const duration = Date.now() - startTime;
    
    // 记录慢查询
    Logger.slowQuery(sql, duration, params);
    
    return result;
  } catch (error) {
    const duration = Date.now() - startTime;
    Logger.error('Database query error', {
      sql: sql.substring(0, 200),
      params,
      duration: `${duration}ms`,
      error: error.message
    });
    throw error;
  }
}

/**
 * 包装query方法（用于批量操作）
 */
async function query(sql, params = []) {
  const startTime = Date.now();
  try {
    const pool = getPool();
    const result = await pool.query(sql, params);
    const duration = Date.now() - startTime;
    
    Logger.slowQuery(sql, duration, params);
    
    return result;
  } catch (error) {
    const duration = Date.now() - startTime;
    Logger.error('Database query error', {
      sql: sql.substring(0, 200),
      params,
      duration: `${duration}ms`,
      error: error.message
    });
    throw error;
  }
}

module.exports = {
  execute,
  query,
  getPool // 保留原接口用于连接管理
};

