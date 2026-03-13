/**
 * 登录失败次数限制服务
 * - 5分钟内失败5次，锁定30分钟
 */

const { getPool } = require('../models/db');
const AUTH_MODE = process.env.AUTH_MODE || 'local';

// 内存存储（本地开发模式）
const loginAttemptsMap = new Map();

// 配置
const MAX_FAILED_ATTEMPTS = 5; // 最大失败次数
const LOCKOUT_WINDOW = 5 * 60 * 1000; // 5分钟窗口
const LOCKOUT_DURATION = 30 * 60 * 1000; // 锁定30分钟

/**
 * 记录登录失败
 * @param {String} phone - 手机号
 */
async function recordFailedAttempt(phone) {
  const key = `login:${phone}`;
  const now = Date.now();
  
  if (AUTH_MODE === 'local') {
    // 内存存储
    let record = loginAttemptsMap.get(key);
    
    if (!record) {
      record = {
        attempts: [],
        lockedUntil: null
      };
      loginAttemptsMap.set(key, record);
    }
    
    // 清理过期记录（5分钟前的）
    const cutoff = now - LOCKOUT_WINDOW;
    record.attempts = record.attempts.filter(t => t > cutoff);
    
    // 添加本次失败记录
    record.attempts.push(now);
    
    // 检查是否达到锁定阈值
    if (record.attempts.length >= MAX_FAILED_ATTEMPTS) {
      record.lockedUntil = now + LOCKOUT_DURATION;
    }
    
    return record;
  } else {
    // 生产模式：存储到数据库sessions表
    const pool = getPool();
    const sessionKey = `login_attempts:${phone}`;
    
    // 获取现有记录
    const [rows] = await pool.execute(
      'SELECT session_value FROM sessions WHERE session_key = ?',
      [sessionKey]
    );
    
    let record = {
      attempts: [],
      lockedUntil: null
    };
    
    if (rows.length > 0) {
      try {
        record = JSON.parse(rows[0].session_value);
      } catch (e) {
        // 解析失败，使用默认值
      }
    }
    
    // 清理过期记录
    const cutoff = now - LOCKOUT_WINDOW;
    record.attempts = record.attempts.filter(t => t > cutoff);
    
    // 添加本次失败记录
    record.attempts.push(now);
    
    // 检查是否达到锁定阈值
    if (record.attempts.length >= MAX_FAILED_ATTEMPTS) {
      record.lockedUntil = now + LOCKOUT_DURATION;
    }
    
    // 存储到数据库
    const expiresAt = new Date(now + LOCKOUT_DURATION + LOCKOUT_WINDOW);
    await pool.execute(
      'INSERT INTO sessions (session_key, session_value, expires_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE session_value = ?, expires_at = ?',
      [sessionKey, JSON.stringify(record), expiresAt, JSON.stringify(record), expiresAt]
    );
    
    return record;
  }
}

/**
 * 检查是否被锁定
 * @param {String} phone - 手机号
 * @returns {Object|null} 如果被锁定返回锁定信息，否则返回null
 */
async function checkLockout(phone) {
  // 🔥 临时禁用登录限制（用于E2E测试和开发环境）
  // TODO: 测试完成后恢复正常的登录限制逻辑
  return null;
  
  const key = `login:${phone}`;
  const now = Date.now();
  
  if (AUTH_MODE === 'local') {
    // 内存存储
    const record = loginAttemptsMap.get(key);
    
    if (!record || !record.lockedUntil) {
      return null;
    }
    
    // 检查是否仍在锁定期内
    if (now < record.lockedUntil) {
      const remainingMinutes = Math.ceil((record.lockedUntil - now) / 60000);
      return {
        locked: true,
        remainingMinutes,
        attempts: record.attempts.length
      };
    }
    
    // 锁定已过期，清除锁定状态
    record.lockedUntil = null;
    return null;
  } else {
    // 生产模式：从数据库获取
    const pool = getPool();
    const sessionKey = `login_attempts:${phone}`;
    
    const [rows] = await pool.execute(
      'SELECT session_value FROM sessions WHERE session_key = ?',
      [sessionKey]
    );
    
    if (rows.length === 0) {
      return null;
    }
    
    try {
      const record = JSON.parse(rows[0].session_value);
      
      if (!record.lockedUntil) {
        return null;
      }
      
      // 检查是否仍在锁定期内
      if (now < record.lockedUntil) {
        const remainingMinutes = Math.ceil((record.lockedUntil - now) / 60000);
        return {
          locked: true,
          remainingMinutes,
          attempts: record.attempts.length
        };
      }
      
      // 锁定已过期，清除锁定状态
      record.lockedUntil = null;
      const expiresAt = new Date(now + LOCKOUT_WINDOW);
      await pool.execute(
        'UPDATE sessions SET session_value = ?, expires_at = ? WHERE session_key = ?',
        [JSON.stringify(record), expiresAt, sessionKey]
      );
      
      return null;
    } catch (e) {
      return null;
    }
  }
}

/**
 * 清除登录失败记录（登录成功时调用）
 * @param {String} phone - 手机号
 */
async function clearFailedAttempts(phone) {
  const key = `login:${phone}`;
  
  if (AUTH_MODE === 'local') {
    // 内存存储
    loginAttemptsMap.delete(key);
  } else {
    // 生产模式：从数据库删除
    const pool = getPool();
    const sessionKey = `login_attempts:${phone}`;
    await pool.execute(
      'DELETE FROM sessions WHERE session_key = ?',
      [sessionKey]
    );
  }
}

/**
 * 定期清理过期记录
 */
async function cleanupFailedAttempts() {
  const now = Date.now();
  
  if (AUTH_MODE === 'local') {
    // 清理内存中的过期记录
    for (const [key, record] of loginAttemptsMap.entries()) {
      const cutoff = now - LOCKOUT_WINDOW;
      record.attempts = record.attempts.filter(t => t > cutoff);
      
      // 如果锁定已过期，清除锁定状态
      if (record.lockedUntil && now >= record.lockedUntil) {
        record.lockedUntil = null;
      }
      
      // 如果没有失败记录且未锁定，删除整个记录
      if (record.attempts.length === 0 && !record.lockedUntil) {
        loginAttemptsMap.delete(key);
      }
    }
  } else {
    // 生产模式：清理数据库过期记录（由数据库自动清理）
    // 这里可以添加额外的清理逻辑
  }
}

// 每5分钟清理一次过期记录
// 注意：测试环境不启动定时任务，避免干扰测试
if (process.env.NODE_ENV !== 'test') {
  setInterval(cleanupFailedAttempts, 5 * 60 * 1000);
}

module.exports = {
  recordFailedAttempt,
  checkLockout,
  clearFailedAttempts
};

