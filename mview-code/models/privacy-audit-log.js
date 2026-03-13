/**
 * 隐私审计日志模型
 * 记录个人信息访问、数据导出等敏感操作
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 记录隐私访问日志
 * @param {Number} userId - 被访问用户ID
 * @param {Number} accessedBy - 访问者ID
 * @param {String} accessType - 访问类型：view, export, delete, withdraw_consent
 * @param {Object} accessedData - 访问的数据类型（可选）
 * @param {String} ipAddress - IP地址
 * @param {String} userAgent - User-Agent
 * @returns {Promise<Number>} 日志ID
 */
async function logPrivacyAccess(userId, accessedBy, accessType, accessedData = null, ipAddress = null, userAgent = null) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `INSERT INTO privacy_audit_logs 
       (user_id, accessed_by, access_type, accessed_data, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [
        userId,
        accessedBy,
        accessType,
        accessedData ? JSON.stringify(accessedData) : null,
        ipAddress,
        userAgent
      ]
    );
    
    Logger.info('Privacy access logged', {
      userId,
      accessedBy,
      accessType,
      logId: result.insertId
    });
    
    return result.insertId;
  } catch (error) {
    Logger.error('Failed to log privacy access', {
      userId,
      accessedBy,
      accessType,
      error: error.message
    });
    // 不抛出错误，避免影响主流程
    return null;
  }
}

/**
 * 获取用户的隐私访问日志
 * @param {Number} userId - 用户ID
 * @param {Number} page - 页码
 * @param {Number} pageSize - 每页数量
 * @returns {Promise<Object>} { logs, total }
 */
async function getUserPrivacyLogs(userId, page = 1, pageSize = 50) {
  const pool = getPool();
  try {
    const offset = (page - 1) * pageSize;
    
    // 获取总数
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total 
       FROM privacy_audit_logs 
       WHERE user_id = ?`,
      [userId]
    );
    const total = countRows[0].total;
    
    // 获取日志列表
    const [rows] = await pool.execute(
      `SELECT 
         id,
         user_id,
         accessed_by,
         access_type,
         accessed_data,
         ip_address,
         user_agent,
         created_at
       FROM privacy_audit_logs 
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
      [userId, pageSize, offset]
    );
    
    // 解析JSON数据
    const logs = rows.map(row => ({
      ...row,
      accessed_data: row.accessed_data ? JSON.parse(row.accessed_data) : null
    }));
    
    return {
      logs,
      total,
      page,
      pageSize
    };
  } catch (error) {
    Logger.error('Failed to get user privacy logs', {
      userId,
      error: error.message
    });
    throw error;
  }
}

/**
 * 获取访问者的隐私访问日志（管理员查看）
 * @param {Number} accessedBy - 访问者ID
 * @param {Number} page - 页码
 * @param {Number} pageSize - 每页数量
 * @returns {Promise<Object>} { logs, total }
 */
async function getAccessorPrivacyLogs(accessedBy, page = 1, pageSize = 50) {
  const pool = getPool();
  try {
    const offset = (page - 1) * pageSize;
    
    // 获取总数
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total 
       FROM privacy_audit_logs 
       WHERE accessed_by = ?`,
      [accessedBy]
    );
    const total = countRows[0].total;
    
    // 获取日志列表
    const [rows] = await pool.execute(
      `SELECT 
         id,
         user_id,
         accessed_by,
         access_type,
         accessed_data,
         ip_address,
         user_agent,
         created_at
       FROM privacy_audit_logs 
       WHERE accessed_by = ?
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
      [accessedBy, pageSize, offset]
    );
    
    // 解析JSON数据
    const logs = rows.map(row => ({
      ...row,
      accessed_data: row.accessed_data ? JSON.parse(row.accessed_data) : null
    }));
    
    return {
      logs,
      total,
      page,
      pageSize
    };
  } catch (error) {
    Logger.error('Failed to get accessor privacy logs', {
      accessedBy,
      error: error.message
    });
    throw error;
  }
}

/**
 * 生成审计报告（管理员）
 * @param {Date} startDate - 开始日期
 * @param {Date} endDate - 结束日期
 * @returns {Promise<Object>} 审计报告
 */
async function generateAuditReport(startDate = null, endDate = null) {
  const pool = getPool();
  try {
    let query = `
      SELECT 
        access_type,
        COUNT(*) as count,
        COUNT(DISTINCT user_id) as unique_users,
        COUNT(DISTINCT accessed_by) as unique_accessors
      FROM privacy_audit_logs
      WHERE 1=1
    `;
    const params = [];
    
    if (startDate) {
      query += ' AND created_at >= ?';
      params.push(startDate);
    }
    
    if (endDate) {
      query += ' AND created_at <= ?';
      params.push(endDate);
    }
    
    query += ' GROUP BY access_type';
    
    const [rows] = await pool.execute(query, params);
    
    // 获取总访问次数
    let totalQuery = `
      SELECT COUNT(*) as total
      FROM privacy_audit_logs
      WHERE 1=1
    `;
    const totalParams = [];
    
    if (startDate) {
      totalQuery += ' AND created_at >= ?';
      totalParams.push(startDate);
    }
    
    if (endDate) {
      totalQuery += ' AND created_at <= ?';
      totalParams.push(endDate);
    }
    
    const [totalRows] = await pool.execute(totalQuery, totalParams);
    const total = totalRows[0].total;
    
    return {
      period: {
        startDate: startDate || null,
        endDate: endDate || null
      },
      summary: {
        total,
        byType: rows
      },
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    Logger.error('Failed to generate audit report', {
      error: error.message
    });
    throw error;
  }
}

module.exports = {
  logPrivacyAccess,
  getUserPrivacyLogs,
  getAccessorPrivacyLogs,
  generateAuditReport
};
