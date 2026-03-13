/**
 * Token黑名单服务
 * - 退出登录时将Token加入黑名单
 * - 验证Token时检查黑名单
 */

const { getPool } = require('../models/db');
const { verifyToken } = require('../utils/jwt');
const AUTH_MODE = process.env.AUTH_MODE || 'local';

// 内存存储（本地开发模式）
const tokenBlacklist = new Set();

/**
 * 将Token加入黑名单
 * @param {String} token - JWT Token
 */
async function addToBlacklist(token) {
  try {
    // 验证Token并获取过期时间
    const decoded = verifyToken(token);
    if (!decoded) {
      return; // Token无效，无需加入黑名单
    }
    
    // 计算Token剩余过期时间
    const expiresAt = decoded.exp * 1000; // JWT的exp是秒
    const now = Date.now();
    const ttl = expiresAt - now;
    
    if (ttl <= 0) {
      return; // Token已过期，无需加入黑名单
    }
    
    if (AUTH_MODE === 'local') {
      // 内存存储
      tokenBlacklist.add(token);
      
      // 设置自动清理（Token过期后自动移除）
      setTimeout(() => {
        tokenBlacklist.delete(token);
      }, ttl);
    } else {
      // 生产模式：存储到数据库sessions表
      const pool = getPool();
      const sessionKey = `token_blacklist:${token}`;
      const expiresAtDate = new Date(expiresAt);
      
      await pool.execute(
        'INSERT INTO sessions (session_key, session_value, expires_at) VALUES (?, ?, ?)',
        [sessionKey, '1', expiresAtDate]
      );
    }
  } catch (error) {
    console.error('Add to blacklist error:', error);
  }
}

/**
 * 检查Token是否在黑名单中
 * @param {String} token - JWT Token
 * @returns {Boolean} 如果在黑名单中返回true，否则返回false
 */
async function isBlacklisted(token) {
  if (!token) {
    return false;
  }
  
  if (AUTH_MODE === 'local') {
    // 内存存储
    return tokenBlacklist.has(token);
  } else {
    // 生产模式：从数据库查询
    try {
      const pool = getPool();
      const sessionKey = `token_blacklist:${token}`;
      
      const [rows] = await pool.execute(
        'SELECT 1 FROM sessions WHERE session_key = ? AND expires_at > NOW()',
        [sessionKey]
      );
      
      return rows.length > 0;
    } catch (error) {
      console.error('Check blacklist error:', error);
      return false; // 出错时允许继续，避免影响正常流程
    }
  }
}

/**
 * 清理过期的黑名单Token（内存模式）
 */
function cleanupBlacklist() {
  // 对于内存模式，我们已经使用setTimeout自动清理
  // 这里可以添加额外的清理逻辑
}

module.exports = {
  addToBlacklist,
  isBlacklisted,
  cleanupBlacklist
};

