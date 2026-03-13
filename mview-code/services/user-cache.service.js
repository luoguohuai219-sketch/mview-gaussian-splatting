/**
 * 用户信息缓存服务
 * 减少数据库查询，提升性能
 */

const { getPool } = require('../models/db');
const AUTH_MODE = process.env.AUTH_MODE || 'local';

// 内存缓存（本地开发模式）
const userCache = new Map();

// 缓存配置
const CACHE_TTL = 5 * 60 * 1000; // 5分钟

/**
 * 获取用户信息（带缓存）
 * @param {Number} userId - 用户ID
 * @returns {Object|null} 用户对象，不存在返回null
 */
async function getUserById(userId) {
  // 注意：userId=0 是合法的系统账号，不能用 !userId 判断
  if (userId === undefined || userId === null) {
    return null;
  }
  
  const cacheKey = `user:${userId}`;
  const now = Date.now();
  
  if (AUTH_MODE === 'local') {
    // 内存缓存
    const cached = userCache.get(cacheKey);
    
    if (cached && now < cached.expiresAt) {
      return cached.user;
    }
    
    // 缓存未命中或已过期，从数据库查询
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT id, phone, nickname, avatar_url, role, status, storage_quota, storage_used, bio, email, admin_level, admin_city_id, admin_outlet_id, city_id, outlet_id, points, membership_level, created_at FROM users WHERE id = ?',
      [userId]
    );
    
    if (rows.length === 0) {
      return null;
    }
    
    const user = rows[0];
    
    // 存入缓存
    userCache.set(cacheKey, {
      user,
      expiresAt: now + CACHE_TTL
    });
    
    return user;
  } else {
    // 生产模式：也可以使用内存缓存，或使用Redis
    // 这里先使用内存缓存，后续可以改为Redis
    const cached = userCache.get(cacheKey);
    
    if (cached && now < cached.expiresAt) {
      return cached.user;
    }
    
    const pool = getPool();
    const [rows] = await pool.execute(
      'SELECT id, phone, nickname, avatar_url, role, status, storage_quota, storage_used, bio, email, admin_level, admin_city_id, admin_outlet_id, city_id, outlet_id, points, membership_level, created_at FROM users WHERE id = ?',
      [userId]
    );
    
    if (rows.length === 0) {
      return null;
    }
    
    const user = rows[0];
    
    userCache.set(cacheKey, {
      user,
      expiresAt: now + CACHE_TTL
    });
    
    return user;
  }
}

/**
 * 清除用户缓存
 * @param {Number} userId - 用户ID
 */
function clearUserCache(userId) {
  if (userId === undefined || userId === null) {
    return;
  }
  const cacheKey = `user:${userId}`;
  userCache.delete(cacheKey);
}

/**
 * 清除所有用户缓存
 */
function clearAllUserCache() {
  userCache.clear();
}

/**
 * 定期清理过期缓存
 */
function cleanupExpiredCache() {
  const now = Date.now();
  
  for (const [key, value] of userCache.entries()) {
    if (now >= value.expiresAt) {
      userCache.delete(key);
    }
  }
}

// 每5分钟清理一次过期缓存
// 注意：测试环境不启动定时任务，避免干扰测试
if (process.env.NODE_ENV !== 'test') {
  setInterval(cleanupExpiredCache, 5 * 60 * 1000);
}

module.exports = {
  getUserById,
  clearUserCache,
  clearAllUserCache
};

