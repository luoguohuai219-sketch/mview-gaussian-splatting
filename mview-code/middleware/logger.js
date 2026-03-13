// 访问日志中间件
const Logger = require('../utils/logger');

/**
 * 访问日志中间件
 */
function accessLogger(req, res, next) {
  const startTime = Date.now();
  
  // 记录响应完成时间
  res.on('finish', () => {
    const duration = Date.now() - startTime;
    Logger.access(req, res, duration);
  });
  
  next();
}

module.exports = { accessLogger };

