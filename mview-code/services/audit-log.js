/**
 * 操作审计日志服务
 * 
 * 功能：
 * 1. 记录管理员的所有操作
 * 2. 支持操作类型分类
 * 3. 操作查询和统计
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 记录操作日志
 */
async function logOperation(operationData) {
  const pool = getPool();
  const {
    userId,
    operationType, // 'create_agent', 'update_agent', 'delete_agent', 'batch_import', etc.
    targetType, // 'agent', 'user', 'system', etc.
    targetId,
    description,
    metadata = null // JSON格式的额外信息
  } = operationData;

  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id INT PRIMARY KEY AUTO_INCREMENT,
        user_id INT NOT NULL COMMENT '操作人ID',
        operation_type VARCHAR(50) NOT NULL COMMENT '操作类型',
        target_type VARCHAR(50) NULL COMMENT '目标类型',
        target_id INT NULL COMMENT '目标ID',
        description TEXT COMMENT '操作描述',
        metadata JSON NULL COMMENT '额外信息',
        ip_address VARCHAR(50) NULL COMMENT 'IP地址',
        user_agent TEXT NULL COMMENT '用户代理',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user (user_id),
        INDEX idx_operation (operation_type),
        INDEX idx_target (target_type, target_id),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='操作审计日志'
    `);

    await pool.execute(
      `INSERT INTO audit_logs 
       (user_id, operation_type, target_type, target_id, description, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        userId,
        operationType,
        targetType || null,
        targetId || null,
        description,
        metadata ? JSON.stringify(metadata) : null
      ]
    );

    Logger.info('操作日志已记录', { userId, operationType, targetType, targetId });
  } catch (error) {
    Logger.error('记录操作日志失败', { error: error.message, operationData });
    // 不抛出错误，避免影响主流程
  }
}

/**
 * 查询操作日志
 */
async function getAuditLogs(options = {}) {
  const pool = getPool();
  const {
    userId = null,
    operationType = null,
    targetType = null,
    targetId = null,
    startDate = null,
    endDate = null,
    limit = 100,
    offset = 0
  } = options;

  try {
    let sql = `
      SELECT al.*, u.nickname, u.phone
      FROM audit_logs al
      LEFT JOIN users u ON al.user_id = u.id
      WHERE 1=1
    `;
    const params = [];

    if (userId) {
      sql += ` AND al.user_id = ?`;
      params.push(userId);
    }
    if (operationType) {
      sql += ` AND al.operation_type = ?`;
      params.push(operationType);
    }
    if (targetType) {
      sql += ` AND al.target_type = ?`;
      params.push(targetType);
    }
    if (targetId) {
      sql += ` AND al.target_id = ?`;
      params.push(targetId);
    }
    if (startDate) {
      sql += ` AND al.created_at >= ?`;
      params.push(startDate);
    }
    if (endDate) {
      sql += ` AND al.created_at <= ?`;
      params.push(endDate);
    }

    sql += ` ORDER BY al.created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const [rows] = await pool.execute(sql, params);

    return rows.map(row => ({
      ...row,
      metadata: row.metadata ? JSON.parse(row.metadata) : null
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('查询操作日志失败', { error: error.message });
    return [];
  }
}

/**
 * 获取操作统计
 */
async function getAuditStats(period = 'day') {
  const pool = getPool();
  
  try {
    let dateCondition = '';
    if (period === 'day') dateCondition = 'AND created_at >= CURDATE()';
    else if (period === 'week') dateCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    else if (period === 'month') dateCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';

    const [rows] = await pool.execute(
      `SELECT 
        operation_type,
        COUNT(*) as count
       FROM audit_logs
       WHERE 1=1 ${dateCondition}
       GROUP BY operation_type
       ORDER BY count DESC`,
      []
    );

    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取操作统计失败', { error: error.message });
    return [];
  }
}

module.exports = {
  logOperation,
  getAuditLogs,
  getAuditStats
};
