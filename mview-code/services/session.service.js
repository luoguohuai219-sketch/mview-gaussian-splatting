/**
 * 会话服务：管理验证码和Token
 * 本地开发模式：使用内存存储
 * 生产模式：使用Redis
 */

const { getPool } = require('../models/db');

const AUTH_MODE = process.env.AUTH_MODE || 'local';

// 内存存储（本地开发模式）
const memoryStore = new Map();

/**
 * 存储验证码
 * @param {String} phone - 手机号
 * @param {String} code - 验证码
 * @param {Number} expiresIn - 过期时间（秒），默认600秒（10分钟）
 */
async function setCode(phone, code, expiresIn = 600) {
  if (AUTH_MODE === 'local') {
    // 内存存储
    const now = Date.now();
    const expiresAt = now + expiresIn * 1000;
    memoryStore.set(`sms:${phone}`, { code, expiresAt });
    console.log(`[验证码存储] 手机号: ${phone}, 验证码: ${code}, 过期时间: ${new Date(expiresAt).toLocaleString()}, 有效期: ${expiresIn}秒`);
    
    // 自动清理过期项
    setTimeout(() => {
      memoryStore.delete(`sms:${phone}`);
      console.log(`[验证码清理] 手机号: ${phone} 的验证码已自动清理`);
    }, expiresIn * 1000);
    
    return;
  }
  
  // 生产模式：存储到数据库sessions表
  const pool = getPool();
  const expiresAt = new Date(Date.now() + expiresIn * 1000);
  await pool.execute(
    'INSERT INTO sessions (session_key, session_value, expires_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE session_value = ?, expires_at = ?',
    [`sms:${phone}`, code, expiresAt, code, expiresAt]
  );
}

/**
 * 获取验证码
 * @param {String} phone - 手机号
 * @returns {String|null} 验证码，不存在或已过期返回null
 */
async function getCode(phone) {
  if (AUTH_MODE === 'local') {
    // 从内存获取
    const item = memoryStore.get(`sms:${phone}`);
    if (!item) {
      console.log(`[验证码读取] 手机号: ${phone}, 状态: 不存在`);
      return null;
    }
    
    const now = Date.now();
    if (now > item.expiresAt) {
      const expiredSeconds = Math.floor((now - item.expiresAt) / 1000);
      console.log(`[验证码读取] 手机号: ${phone}, 状态: 已过期 (${expiredSeconds}秒前过期)`);
      memoryStore.delete(`sms:${phone}`);
      return null;
    }
    
    const remainingSeconds = Math.floor((item.expiresAt - now) / 1000);
    console.log(`[验证码读取] 手机号: ${phone}, 状态: 有效, 剩余: ${remainingSeconds}秒`);
    return item.code;
  }
  
  // 生产模式：从数据库获取
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT session_value FROM sessions WHERE session_key = ? AND expires_at > NOW()',
    [`sms:${phone}`]
  );
  
  if (rows.length === 0) {
    return null;
  }
  
  return rows[0].session_value;
}

/**
 * 删除验证码（验证成功后）
 * @param {String} phone - 手机号
 */
async function deleteCode(phone) {
  if (AUTH_MODE === 'local') {
    memoryStore.delete(`sms:${phone}`);
    return;
  }
  
  // 生产模式：从数据库删除
  const pool = getPool();
  await pool.execute(
    'DELETE FROM sessions WHERE session_key = ?',
    [`sms:${phone}`]
  );
}

/**
 * 清理过期会话
 */
async function cleanupExpiredSessions() {
  if (AUTH_MODE === 'local') {
    // 清理内存中的过期项
    const now = Date.now();
    for (const [key, value] of memoryStore.entries()) {
      if (now > value.expiresAt) {
        memoryStore.delete(key);
      }
    }
    return;
  }
  
  // 生产模式：清理数据库过期项
  const pool = getPool();
  await pool.execute('DELETE FROM sessions WHERE expires_at < NOW()');
}

module.exports = {
  setCode,
  getCode,
  deleteCode,
  cleanupExpiredSessions
};
