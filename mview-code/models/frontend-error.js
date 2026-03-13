/**
 * 前端错误模型
 * 用于存储和管理前端自动收集的错误信息
 */

const { getPool } = require('./db');

/**
 * 创建或更新错误记录
 * 如果相同的错误已存在，则增加发生次数
 */
async function createOrUpdateError(errorData) {
  const pool = getPool();
  
  const {
    type,
    message,
    stack,
    filename,
    lineno,
    colno,
    url,
    userAgent,
    userId,
    sessionId,
    deviceInfo,
    apiUrl,
    apiMethod,
    apiStatus,
    apiError,
    apiCode,
    reason,
    errorName,
    errorMessage
  } = errorData;
  
  // 生成错误指纹（用于识别相同错误）
  // 基于错误类型、消息、文件名、行号等生成唯一标识
  const errorFingerprint = generateErrorFingerprint({
    type,
    message,
    filename,
    lineno,
    colno,
    apiUrl,
    apiMethod,
    apiStatus
  });
  
  try {
    // 检查是否存在相同的错误（基于指纹）
    const [existing] = await pool.execute(
      `SELECT id, occurrence_count FROM frontend_errors 
       WHERE type = ? AND message = ? AND filename = ? 
       AND (lineno = ? OR (lineno IS NULL AND ? IS NULL))
       AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
       ORDER BY last_seen_at DESC LIMIT 1`,
      [type, message.substring(0, 500), filename || null, lineno || null, lineno || null]
    );
    
    if (existing && existing.length > 0) {
      // 更新现有错误：增加发生次数和更新时间
      await pool.execute(
        `UPDATE frontend_errors 
         SET occurrence_count = occurrence_count + 1,
             last_seen_at = NOW(),
             user_id = COALESCE(?, user_id),
             session_id = COALESCE(?, session_id),
             device_info = COALESCE(?, device_info),
             url = COALESCE(?, url),
             user_agent = COALESCE(?, user_agent)
         WHERE id = ?`,
        [
          userId || null,
          sessionId || null,
          deviceInfo ? JSON.stringify(deviceInfo) : null,
          url || null,
          userAgent || null,
          existing[0].id
        ]
      );
      return existing[0].id;
    } else {
      // 创建新错误记录
      const [result] = await pool.execute(
        `INSERT INTO frontend_errors (
          type, message, stack, filename, lineno, colno, url, user_agent,
          user_id, session_id, device_info,
          api_url, api_method, api_status, api_error, api_code,
          reason, error_name, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          type || 'unknown',
          message ? message.substring(0, 2000) : 'No message',
          stack ? stack.substring(0, 5000) : null,
          filename || null,
          lineno || null,
          colno || null,
          url ? url.substring(0, 1000) : null,
          userAgent ? userAgent.substring(0, 500) : null,
          userId || null,
          sessionId || null,
          deviceInfo ? JSON.stringify(deviceInfo) : null,
          apiUrl || null,
          apiMethod || null,
          apiStatus || null,
          apiError ? apiError.substring(0, 1000) : null,
          apiCode || null,
          reason ? reason.substring(0, 1000) : null,
          errorName || null,
          errorMessage ? errorMessage.substring(0, 2000) : null
        ]
      );
      return result.insertId;
    }
  } catch (error) {
    console.error('Failed to save frontend error:', error);
    throw error;
  }
}

/**
 * 生成错误指纹（用于识别相同错误）
 */
function generateErrorFingerprint(errorData) {
  const { type, message, filename, lineno, colno, apiUrl, apiMethod, apiStatus } = errorData;
  const parts = [
    type,
    message ? message.substring(0, 200) : '',
    filename || '',
    lineno || '',
    colno || '',
    apiUrl || '',
    apiMethod || '',
    apiStatus || ''
  ];
  return parts.join('|');
}

/**
 * 获取错误列表（分页）
 */
async function getErrors(options = {}) {
  const pool = getPool();
  const {
    page = 1,
    pageSize = 20,
    type = null,
    resolved = null,
    userId = null,
    startDate = null,
    endDate = null,
    search = null
  } = options;
  
  // 确保page和pageSize是整数
  const pageNum = parseInt(page) || 1;
  const pageSizeNum = parseInt(pageSize) || 20;
  const offset = (pageNum - 1) * pageSizeNum;
  
  const conditions = [];
  const params = [];
  
  if (type && type !== 'all' && type !== '') {
    conditions.push('type = ?');
    params.push(String(type));
  }
  
  if (resolved !== null && resolved !== undefined && resolved !== 'all') {
    conditions.push('resolved = ?');
    // 确保转换为整数：true -> 1, false -> 0
    const resolvedValue = resolved === true || resolved === 1 || resolved === '1' || resolved === 'true' ? 1 : 0;
    params.push(resolvedValue);
  }
  
  if (userId) {
    const userIdNum = parseInt(userId);
    if (!isNaN(userIdNum) && userIdNum > 0) {
      conditions.push('user_id = ?');
      params.push(userIdNum);
    }
  }
  
  if (startDate && startDate !== '') {
    conditions.push('created_at >= ?');
    params.push(String(startDate));
  }
  
  if (endDate && endDate !== '') {
    conditions.push('created_at <= ?');
    params.push(String(endDate));
  }
  
  if (search && String(search).trim() !== '') {
    conditions.push('(message LIKE ? OR filename LIKE ? OR url LIKE ?)');
    const searchPattern = `%${String(search).trim()}%`;
    params.push(searchPattern, searchPattern, searchPattern);
  }
  
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  
  // 获取总数
  const countQuery = `SELECT COUNT(*) as total FROM frontend_errors ${whereClause}`;
  const [countResult] = await pool.execute(countQuery, params);
  const total = countResult[0] ? parseInt(countResult[0].total) : 0;
  
  // 获取错误列表
  // 注意：MySQL的LIMIT和OFFSET必须直接拼接到SQL中，不能使用占位符（与其他模型文件保持一致）
  const listQuery = `SELECT * FROM frontend_errors 
     ${whereClause}
     ORDER BY last_seen_at DESC 
     LIMIT ${parseInt(pageSizeNum)} OFFSET ${parseInt(offset)}`;
  
  const [errors] = await pool.execute(listQuery, params);
  
  // 解析JSON字段
  errors.forEach(error => {
    if (error.device_info) {
      try {
        error.device_info = JSON.parse(error.device_info);
      } catch (e) {
        error.device_info = null;
      }
    }
  });
  
  return {
    errors,
    total,
    page: pageNum,
    pageSize: pageSizeNum,
    totalPages: Math.ceil(total / pageSizeNum)
  };
}

/**
 * 获取错误详情
 */
async function getErrorById(id) {
  const pool = getPool();
  const [errors] = await pool.execute(
    'SELECT * FROM frontend_errors WHERE id = ?',
    [id]
  );
  
  if (errors.length === 0) {
    return null;
  }
  
  const error = errors[0];
  
  // 解析JSON字段
  if (error.device_info) {
    try {
      error.device_info = JSON.parse(error.device_info);
    } catch (e) {
      error.device_info = null;
    }
  }
  
  return error;
}

/**
 * 标记错误为已解决
 */
async function resolveError(id, resolvedBy, notes = null) {
  const pool = getPool();
  await pool.execute(
    `UPDATE frontend_errors 
     SET resolved = 1, resolved_at = NOW(), resolved_by = ?, notes = ?
     WHERE id = ?`,
    [resolvedBy, notes, id]
  );
}

/**
 * 获取错误统计信息
 */
async function getErrorStats(options = {}) {
  const pool = getPool();
  const { startDate = null, endDate = null } = options;
  
  const dateCondition = [];
  const params = [];
  
  if (startDate) {
    dateCondition.push('created_at >= ?');
    params.push(startDate);
  }
  
  if (endDate) {
    dateCondition.push('created_at <= ?');
    params.push(endDate);
  }
  
  const whereClause = dateCondition.length > 0 ? `WHERE ${dateCondition.join(' AND ')}` : '';
  
  // 按类型统计
  const [typeStats] = await pool.execute(
    `SELECT type, COUNT(*) as count, SUM(occurrence_count) as total_occurrences
     FROM frontend_errors ${whereClause}
     GROUP BY type`
  );
  
  // 按日期统计（最近7天）
  const [dateStats] = await pool.execute(
    `SELECT DATE(created_at) as date, COUNT(*) as count, SUM(occurrence_count) as total_occurrences
     FROM frontend_errors 
     ${whereClause}
     AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
     GROUP BY DATE(created_at)
     ORDER BY date DESC`
  );
  
  // 未解决错误数量
  const [unresolvedCount] = await pool.execute(
    `SELECT COUNT(*) as count FROM frontend_errors 
     ${whereClause}
     AND resolved = 0`
  );
  
  // 总错误数量
  const [totalCount] = await pool.execute(
    `SELECT COUNT(*) as count, SUM(occurrence_count) as total_occurrences
     FROM frontend_errors ${whereClause}`
  );
  
  return {
    byType: typeStats,
    byDate: dateStats,
    unresolved: unresolvedCount[0].count,
    total: totalCount[0].count || 0,
    totalOccurrences: totalCount[0].total_occurrences || 0
  };
}

/**
 * 删除错误记录
 */
async function deleteError(id) {
  const pool = getPool();
  await pool.execute(
    'DELETE FROM frontend_errors WHERE id = ?',
    [id]
  );
}

module.exports = {
  createOrUpdateError,
  getErrors,
  getErrorById,
  resolveError,
  getErrorStats,
  deleteError
};
