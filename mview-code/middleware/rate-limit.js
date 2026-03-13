// API限流中间件
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1分钟窗口
const RATE_LIMIT_MAX = 300; // 每分钟最大请求数（本地开发环境提高限制）
const RATE_LIMIT_MAX_LOCALHOST = 1000; // localhost 更高的限制

/**
 * 基于IP的API限流
 * 开发/测试环境：完全禁用
 * 生产环境：应用频率限制
 */
function rateLimiter(req, res, next) {
  // 🔥 开发/测试环境：完全禁用API频率限制
  if (process.env.NODE_ENV !== 'production' || process.env.DISABLE_RATE_LIMIT === 'true' || process.env.AUTH_MODE === 'local') {
    // 设置响应头但不限制
    res.setHeader('X-RateLimit-Limit', '10000');
    res.setHeader('X-RateLimit-Remaining', '9999');
    res.setHeader('X-RateLimit-Reset', Math.ceil((Date.now() + 60000) / 1000));
    return next();
  }
  
  // 生产环境：应用频率限制
  const ip = req.ip || req.connection.remoteAddress || 'unknown';
  const isLocalhost = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || 
                      req.headers.host?.includes('localhost') || 
                      req.headers.host?.includes('127.0.0.1');
  
  // 本地开发环境使用更宽松的限制
  const maxRequests = isLocalhost ? RATE_LIMIT_MAX_LOCALHOST : RATE_LIMIT_MAX;
  
  const now = Date.now();
  
  // 获取或创建该IP的记录
  let record = rateLimitMap.get(ip);
  
  if (!record) {
    record = {
      count: 0,
      resetTime: now + RATE_LIMIT_WINDOW
    };
    rateLimitMap.set(ip, record);
  }
  
  // 如果窗口已过期，重置计数
  if (now > record.resetTime) {
    record.count = 0;
    record.resetTime = now + RATE_LIMIT_WINDOW;
  }
  
  // 增加计数
  record.count++;
  
  // 设置响应头
  res.setHeader('X-RateLimit-Limit', maxRequests);
  res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - record.count));
  res.setHeader('X-RateLimit-Reset', Math.ceil(record.resetTime / 1000));
  
  // 检查是否超过限制
  if (record.count > maxRequests) {
    return res.status(429).json({
      error: '请求过于频繁，请稍后再试',
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfter: Math.ceil((record.resetTime - now) / 1000)
    });
  }
  
  // 定期清理过期记录（每5分钟清理一次）
  if (Math.random() < 0.01) { // 1%的概率触发清理
    const cutoff = now - RATE_LIMIT_WINDOW;
    for (const [key, value] of rateLimitMap.entries()) {
      if (value.resetTime < cutoff) {
        rateLimitMap.delete(key);
      }
    }
  }
  
  next();
}

module.exports = { rateLimiter };

