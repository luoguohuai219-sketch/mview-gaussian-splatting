/**
 * 验证码发送频率限制中间件
 * - 同一手机号60秒内只能发送一次
 * - 同一IP地址每小时最多发送10次
 */

const { getPool } = require('../models/db');
const AUTH_MODE = process.env.AUTH_MODE || 'local';

// 内存存储（本地开发模式）
const phoneRateLimitMap = new Map(); // 手机号频率限制
const ipRateLimitMap = new Map(); // IP频率限制

// 频率限制配置
const PHONE_RATE_LIMIT = 60 * 1000; // 手机号：60秒
const IP_RATE_LIMIT_WINDOW = 60 * 60 * 1000; // IP：1小时
const IP_RATE_LIMIT_MAX = 10; // IP：每小时最多10次

/**
 * 验证码发送频率限制中间件
 */
async function smsRateLimit(req, res, next) {
  try {
    const { phone } = req.body;
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    
    if (!phone) {
      return next(); // 如果没有手机号，跳过（由其他中间件验证）
    }
    
    // 1. 检查手机号频率限制
    const phoneKey = `sms:phone:${phone}`;
    const phoneLastSent = phoneRateLimitMap.get(phoneKey);
    const now = Date.now();
    
    if (phoneLastSent && (now - phoneLastSent < PHONE_RATE_LIMIT)) {
      const remainingSeconds = Math.ceil((PHONE_RATE_LIMIT - (now - phoneLastSent)) / 1000);
      return res.status(429).json({
        error: `发送过于频繁，请${remainingSeconds}秒后再试`,
        code: 'SMS_RATE_LIMIT_EXCEEDED',
        retryAfter: remainingSeconds
      });
    }
    
    // 2. 检查IP频率限制
    const ipKey = `sms:ip:${ip}`;
    let ipRecord = ipRateLimitMap.get(ipKey);
    
    if (!ipRecord) {
      ipRecord = {
        timestamps: [],
        resetTime: now + IP_RATE_LIMIT_WINDOW
      };
      ipRateLimitMap.set(ipKey, ipRecord);
    }
    
    // 清理过期记录
    const cutoff = now - IP_RATE_LIMIT_WINDOW;
    ipRecord.timestamps = ipRecord.timestamps.filter(t => t > cutoff);
    
    // 检查是否超过限制
    if (ipRecord.timestamps.length >= IP_RATE_LIMIT_MAX) {
      const oldestTimestamp = Math.min(...ipRecord.timestamps);
      const remainingMinutes = Math.ceil((IP_RATE_LIMIT_WINDOW - (now - oldestTimestamp)) / 60000);
      return res.status(429).json({
        error: `发送过于频繁，请${remainingMinutes}分钟后再试`,
        code: 'IP_SMS_RATE_LIMIT_EXCEEDED',
        retryAfter: Math.ceil((IP_RATE_LIMIT_WINDOW - (now - oldestTimestamp)) / 1000)
      });
    }
    
    // 记录本次发送
    if (AUTH_MODE === 'local') {
      // 内存存储
      phoneRateLimitMap.set(phoneKey, now);
      ipRecord.timestamps.push(now);
      ipRecord.resetTime = now + IP_RATE_LIMIT_WINDOW;
      
      // 自动清理过期记录（设置定时器）
      setTimeout(() => {
        phoneRateLimitMap.delete(phoneKey);
      }, PHONE_RATE_LIMIT);
    } else {
      // 生产模式：存储到数据库（可选，也可以继续使用内存）
      phoneRateLimitMap.set(phoneKey, now);
      ipRecord.timestamps.push(now);
      ipRecord.resetTime = now + IP_RATE_LIMIT_WINDOW;
    }
    
    next();
  } catch (error) {
    console.error('SMS rate limit error:', error);
    next(); // 出错时允许继续，避免影响正常流程
  }
}

/**
 * 定期清理过期记录
 */
function cleanupRateLimitRecords() {
  const now = Date.now();
  
  // 清理手机号过期记录
  for (const [key, lastSent] of phoneRateLimitMap.entries()) {
    if (now - lastSent >= PHONE_RATE_LIMIT) {
      phoneRateLimitMap.delete(key);
    }
  }
  
  // 清理IP过期记录
  for (const [key, record] of ipRateLimitMap.entries()) {
    const cutoff = now - IP_RATE_LIMIT_WINDOW;
    record.timestamps = record.timestamps.filter(t => t > cutoff);
    
    if (record.timestamps.length === 0 && now > record.resetTime) {
      ipRateLimitMap.delete(key);
    }
  }
}

// 每5分钟清理一次过期记录
setInterval(cleanupRateLimitRecords, 5 * 60 * 1000);

module.exports = { smsRateLimit };
