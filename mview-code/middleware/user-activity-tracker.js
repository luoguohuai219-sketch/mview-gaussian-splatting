/**
 * 用户活动追踪中间件
 * 记录用户API调用，用于计算在线时长
 */

const { recordUserActivity } = require('../models/user-stats');

// 存储用户最后活动时间
const userLastActivity = new Map();

// 心跳间隔（秒）- 如果用户在这个时间内没有活动，认为已离线
const HEARTBEAT_INTERVAL = 300; // 5分钟

/**
 * 用户活动追踪中间件
 * 在需要认证的API路由中使用
 */
function trackUserActivity(req, res, next) {
  // 只在有用户ID时追踪（已认证用户）
  if (req.user && req.user.id) {
    const userId = req.user.id;
    const now = Date.now();
    
    // 获取用户上次活动时间
    const lastActivity = userLastActivity.get(userId);
    
    if (lastActivity) {
      // 计算距离上次活动的时间（秒）
      const secondsSinceLastActivity = Math.floor((now - lastActivity) / 1000);
      
      // 如果距离上次活动时间在合理范围内（小于心跳间隔），累加在线时长
      if (secondsSinceLastActivity > 0 && secondsSinceLastActivity <= HEARTBEAT_INTERVAL) {
        // 异步更新在线时长（不阻塞请求）
        recordUserActivity(userId, secondsSinceLastActivity).catch(err => {
          console.error('Failed to record user activity:', err);
        });
      }
    } else {
      // 首次活动，只记录活跃时间，不累加时长
      recordUserActivity(userId, 0).catch(err => {
        console.error('Failed to record user activity:', err);
      });
    }
    
    // 更新最后活动时间
    userLastActivity.set(userId, now);
  }
  
  next();
}

/**
 * 清理长时间未活动的用户记录（防止内存泄漏）
 */
function cleanupInactiveUsers() {
  const now = Date.now();
  const inactiveThreshold = HEARTBEAT_INTERVAL * 2 * 1000; // 10分钟未活动
  
  for (const [userId, lastActivity] of userLastActivity.entries()) {
    if (now - lastActivity > inactiveThreshold) {
      userLastActivity.delete(userId);
    }
  }
}

// 每5分钟清理一次
// 注意：测试环境不启动定时任务，避免干扰测试
if (process.env.NODE_ENV !== 'test') {
  setInterval(cleanupInactiveUsers, 5 * 60 * 1000);
}

module.exports = {
  trackUserActivity
};

