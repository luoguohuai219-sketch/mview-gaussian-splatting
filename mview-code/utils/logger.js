// 日志系统
const fs = require('fs');
const path = require('path');
const LogRotator = require('./log-rotator');

// 确保logs目录存在
const logsDir = path.join(__dirname, '../logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// 日志轮转配置（可通过环境变量配置）
const ROTATION_CONFIG = {
  maxFileSize: parseInt(process.env.LOG_MAX_FILE_SIZE || '10485760', 10), // 默认10MB
  maxFiles: parseInt(process.env.LOG_MAX_FILES || '5', 10), // 默认保留5个文件
  maxDays: parseInt(process.env.LOG_MAX_DAYS || '5', 10), // 默认保留5天
  compress: process.env.LOG_COMPRESS !== 'false', // 默认启用压缩
  logsDir: logsDir
};

// 初始化日志轮转器
const logRotator = new LogRotator(ROTATION_CONFIG);

// 日志级别
const LOG_LEVELS = {
  ERROR: 'ERROR',
  WARN: 'WARN',
  INFO: 'INFO',
  DEBUG: 'DEBUG'
};

// 日志文件
const logFiles = {
  error: path.join(logsDir, 'error.log'),
  access: path.join(logsDir, 'access.log'),
  operation: path.join(logsDir, 'operation.log'),
  slow: path.join(logsDir, 'slow-query.log')
};

// 记录上次轮转检查时间（避免频繁检查）
const lastRotationCheck = {
  error: 0,
  access: 0,
  operation: 0,
  slow: 0
};

// 轮转检查间隔（毫秒），默认5分钟
const ROTATION_CHECK_INTERVAL = parseInt(process.env.LOG_ROTATION_CHECK_INTERVAL || '300000', 10);

/**
 * 格式化日志时间戳
 */
function formatTimestamp() {
  return new Date().toISOString().replace('T', ' ').substring(0, 19);
}

/**
 * 检查并执行日志轮转（异步，不阻塞日志写入）
 */
async function checkAndRotate(file, fileKey) {
  const now = Date.now();
  
  // 如果距离上次检查时间太短，跳过（避免频繁检查）
  if (now - lastRotationCheck[fileKey] < ROTATION_CHECK_INTERVAL) {
    return;
  }
  
  lastRotationCheck[fileKey] = now;
  
  // 异步执行轮转检查（不阻塞日志写入）
  setImmediate(async () => {
    try {
      await logRotator.rotate(file, 'size');
    } catch (err) {
      // 轮转失败不影响日志写入
      console.error(`[Logger] 日志轮转失败 ${file}:`, err.message);
    }
  });
}

/**
 * 写入日志文件
 */
function writeLog(file, level, message, metadata = {}) {
  const timestamp = formatTimestamp();
  const metaStr = Object.keys(metadata).length > 0 
    ? ' ' + JSON.stringify(metadata)
    : '';
  const logLine = `[${timestamp}] [${level}] ${message}${metaStr}\n`;
  
  try {
    // 写入日志前检查是否需要轮转（异步，不阻塞）
    const fileKey = Object.keys(logFiles).find(key => logFiles[key] === file) || 'unknown';
    checkAndRotate(file, fileKey);
    
    // 写入日志
    fs.appendFileSync(file, logLine, 'utf8');
  } catch (err) {
    console.error('Failed to write log:', err.message);
  }
}

/**
 * 日志工具类
 */
class Logger {
  /**
   * 错误日志
   */
  static error(message, metadata = {}) {
    const meta = {
      ...metadata,
      stack: metadata.error?.stack
    };
    writeLog(logFiles.error, LOG_LEVELS.ERROR, message, meta);
    if (process.env.NODE_ENV !== 'production') {
      console.error(`[ERROR] ${message}`, meta);
    }
  }

  /**
   * 警告日志
   */
  static warn(message, metadata = {}) {
    writeLog(logFiles.error, LOG_LEVELS.WARN, message, metadata);
    if (process.env.NODE_ENV !== 'production') {
      console.warn(`[WARN] ${message}`, metadata);
    }
  }

  /**
   * 信息日志
   */
  static info(message, metadata = {}) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[INFO] ${message}`, metadata);
    }
  }

  /**
   * 调试日志
   */
  static debug(message, metadata = {}) {
    if (process.env.NODE_ENV === 'development') {
      console.debug(`[DEBUG] ${message}`, metadata);
    }
  }

  /**
   * 访问日志
   */
  static access(req, res, responseTime) {
    const log = {
      method: req.method,
      url: req.url,
      ip: req.ip || req.connection.remoteAddress,
      userAgent: req.get('user-agent'),
      statusCode: res.statusCode,
      responseTime: `${responseTime}ms`,
      timestamp: formatTimestamp()
    };
    writeLog(logFiles.access, LOG_LEVELS.INFO, 
      `${req.method} ${req.url} ${res.statusCode} ${responseTime}ms`, log);
  }

  /**
   * 操作日志
   */
  static operation(action, userId, details = {}) {
    const log = {
      action,
      userId,
      ...details,
      timestamp: formatTimestamp()
    };
    writeLog(logFiles.operation, LOG_LEVELS.INFO, 
      `[${action}] User:${userId}`, log);
  }

  /**
   * 慢查询日志
   */
  static slowQuery(query, duration, params = {}) {
    const threshold = parseInt(process.env.SLOW_QUERY_THRESHOLD || '100', 10);
    if (duration > threshold) {
      const log = {
        query: query.substring(0, 200), // 限制长度
        duration: `${duration}ms`,
        params: params,
        timestamp: formatTimestamp()
      };
      writeLog(logFiles.slow, LOG_LEVELS.WARN, 
        `Slow query: ${duration}ms`, log);
      
      if (process.env.NODE_ENV !== 'production') {
        console.warn(`[SLOW QUERY] ${duration}ms:`, query.substring(0, 100));
      }
    }
  }

  /**
   * 文件操作日志
   */
  static fileOperation(operation, filename, userId, success = true, error = null) {
    this.operation(`FILE_${operation.toUpperCase()}`, userId, {
      filename,
      success,
      error: error?.message
    });
  }

  /**
   * 手动触发日志轮转（用于定时任务）
   */
  static async rotateLogs() {
    try {
      for (const [key, filePath] of Object.entries(logFiles)) {
        await logRotator.rotate(filePath, 'size');
      }
      console.log('[Logger] 日志轮转完成');
    } catch (err) {
      console.error('[Logger] 日志轮转失败:', err.message);
    }
  }

  /**
   * 清理所有旧日志（用于定时任务）
   */
  static async cleanOldLogs() {
    try {
      await logRotator.cleanAllOldLogs();
      console.log('[Logger] 旧日志清理完成');
    } catch (err) {
      console.error('[Logger] 旧日志清理失败:', err.message);
    }
  }

  /**
   * 获取日志轮转器实例（用于外部配置）
   */
  static getRotator() {
    return logRotator;
  }
}

module.exports = Logger;

