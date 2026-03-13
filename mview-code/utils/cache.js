// 缓存工具模块
// 独立于 app.js，避免循环依赖

const { LRUCache } = require('lru-cache');

// 缓存配置
const CACHE_TTL = 60000; // 60秒
const CACHE_MAX_SIZE = process.env.CACHE_MAX_SIZE ? Number(process.env.CACHE_MAX_SIZE) : 10000;

const cache = new LRUCache({
  max: CACHE_MAX_SIZE,
  ttl: CACHE_TTL,
  updateAgeOnGet: true,
  allowStale: false
});

/**
 * 获取缓存值
 * @param {string} key - 缓存键
 * @returns {any|null} 缓存值或null
 */
function getCache(key) {
  return cache.get(key) || null;
}

/**
 * 设置缓存值
 * @param {string} key - 缓存键
 * @param {any} value - 缓存值
 * @param {number} ttl - 过期时间（毫秒），默认使用 CACHE_TTL
 */
function setCache(key, value, ttl = CACHE_TTL) {
  cache.set(key, value, { ttl: ttl });
}

/**
 * 清除缓存
 * @param {string} pattern - 匹配模式，如果提供则只清除匹配的键，否则清除所有
 */
function clearCache(pattern) {
  if (pattern) {
    for (const key of cache.keys()) {
      if (key.includes(pattern)) {
        cache.delete(key);
      }
    }
  } else {
    cache.clear();
  }
}

module.exports = {
  getCache,
  setCache,
  clearCache,
  CACHE_TTL,
  CACHE_MAX_SIZE
};

