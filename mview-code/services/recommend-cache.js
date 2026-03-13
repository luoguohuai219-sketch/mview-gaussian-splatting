/**
 * 推荐缓存服务
 * 
 * 内存级推荐缓存，支持：
 * - 用户级推荐结果缓存（30分钟TTL）
 * - 热门/趋势数据缓存（15分钟TTL）
 * - 用户行为触发刷新
 * - LRU淘汰（最大5000条缓存）
 * 
 * 注：当前使用内存缓存，后续可平滑迁移到Redis
 */

const Logger = require('../utils/logger');

// ===== 缓存配置 =====
const CACHE_CONFIG = {
  // 用户推荐缓存
  recommendation: {
    ttl: 30 * 60 * 1000,     // 30分钟
    maxEntries: 5000
  },
  // 热门趋势缓存
  trending: {
    ttl: 15 * 60 * 1000,     // 15分钟
    maxEntries: 50
  },
  // 智能体候选列表缓存（粗筛结果）
  candidates: {
    ttl: 10 * 60 * 1000,     // 10分钟
    maxEntries: 10
  },
  // 用户画像缓存
  profile: {
    ttl: 30 * 60 * 1000,     // 30分钟
    maxEntries: 2000
  }
};

// 缓存存储
const cacheStore = {
  recommendation: new Map(),
  trending: new Map(),
  candidates: new Map(),
  profile: new Map()
};

// 缓存统计
const cacheStats = {
  hits: 0,
  misses: 0,
  evictions: 0,
  invalidations: 0
};

/**
 * 生成缓存key
 */
function buildCacheKey(type, params = {}) {
  switch (type) {
    case 'recommendation':
      return `rec:${params.userId || 'anon'}:${params.scene || 'default'}:${params.source || 'mixed'}:${params.page || 1}:${params.limit || 20}`;
    case 'trending':
      return `trending:${params.agentIds?.length || 'all'}`;
    case 'candidates':
      return `candidates:${params.filterHash || 'default'}`;
    case 'profile':
      return `profile:${params.userId}`;
    default:
      return `${type}:${JSON.stringify(params)}`;
  }
}

/**
 * 获取缓存
 * @param {string} type - 缓存类型
 * @param {string} key - 缓存key
 * @returns {any|null} 缓存数据或null
 */
function getCache(type, key) {
  const store = cacheStore[type];
  if (!store) return null;

  const entry = store.get(key);
  if (!entry) {
    cacheStats.misses++;
    return null;
  }

  // 检查过期
  if (Date.now() - entry.createdAt > CACHE_CONFIG[type].ttl) {
    store.delete(key);
    cacheStats.misses++;
    return null;
  }

  cacheStats.hits++;
  entry.lastAccessedAt = Date.now();
  return entry.data;
}

/**
 * 设置缓存
 * @param {string} type - 缓存类型
 * @param {string} key - 缓存key
 * @param {any} data - 缓存数据
 */
function setCache(type, key, data) {
  const store = cacheStore[type];
  const config = CACHE_CONFIG[type];
  if (!store || !config) return;

  // LRU淘汰：超过最大条目数时移除最旧的
  if (store.size >= config.maxEntries) {
    evictOldest(store, Math.floor(config.maxEntries * 0.1)); // 淘汰10%
  }

  store.set(key, {
    data,
    createdAt: Date.now(),
    lastAccessedAt: Date.now()
  });
}

/**
 * LRU淘汰：移除最久未访问的条目
 */
function evictOldest(store, count) {
  const entries = [...store.entries()]
    .sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);

  for (let i = 0; i < Math.min(count, entries.length); i++) {
    store.delete(entries[i][0]);
    cacheStats.evictions++;
  }
}

/**
 * 使用户相关缓存失效
 * 在用户行为发生变化时调用（关注/取关/新对话等）
 * @param {number} userId - 用户ID
 */
function invalidateUserCache(userId) {
  if (!userId) return;

  const recStore = cacheStore.recommendation;
  const profileStore = cacheStore.profile;

  // 清除该用户的所有推荐缓存
  const prefix = `rec:${userId}:`;
  for (const key of recStore.keys()) {
    if (key.startsWith(prefix)) {
      recStore.delete(key);
      cacheStats.invalidations++;
    }
  }

  // 清除用户画像缓存
  const profileKey = `profile:${userId}`;
  if (profileStore.has(profileKey)) {
    profileStore.delete(profileKey);
    cacheStats.invalidations++;
  }
}

/**
 * 清除指定类型的所有缓存
 * @param {string} type - 缓存类型，不传则清除全部
 */
function clearCache(type = null) {
  if (type && cacheStore[type]) {
    cacheStore[type].clear();
  } else {
    Object.values(cacheStore).forEach(store => store.clear());
  }
}

/**
 * 获取缓存统计
 */
function getCacheStats() {
  const sizes = {};
  Object.entries(cacheStore).forEach(([type, store]) => {
    sizes[type] = store.size;
  });

  const hitRate = cacheStats.hits + cacheStats.misses > 0
    ? (cacheStats.hits / (cacheStats.hits + cacheStats.misses) * 100).toFixed(1) + '%'
    : '0%';

  return {
    ...cacheStats,
    hitRate,
    sizes,
    totalEntries: Object.values(sizes).reduce((s, v) => s + v, 0)
  };
}

/**
 * 定时清理过期缓存（每5分钟执行）
 */
function startCleanupTimer() {
  setInterval(() => {
    let cleaned = 0;
    Object.entries(cacheStore).forEach(([type, store]) => {
      const ttl = CACHE_CONFIG[type]?.ttl || 30 * 60 * 1000;
      const now = Date.now();
      for (const [key, entry] of store.entries()) {
        if (now - entry.createdAt > ttl) {
          store.delete(key);
          cleaned++;
        }
      }
    });
    if (cleaned > 0) {
      Logger.debug(`[推荐缓存] 清理过期缓存 ${cleaned} 条`);
    }
  }, 5 * 60 * 1000); // 每5分钟
}

// 启动定时清理（仅在作为服务运行时，避免命令行测试时阻塞）
if (require.main !== module) {
  startCleanupTimer();
}

module.exports = {
  buildCacheKey,
  getCache,
  setCache,
  invalidateUserCache,
  clearCache,
  getCacheStats,
  CACHE_CONFIG
};
