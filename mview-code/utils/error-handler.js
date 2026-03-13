// 统一错误处理工具

/**
 * 错误码定义
 */
const ERROR_CODES = {
  // 通用错误
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  INVALID_REQUEST: 'INVALID_REQUEST',
  NOT_FOUND: 'NOT_FOUND',
  
  // 文件相关
  INVALID_FILENAME: 'INVALID_FILENAME',
  INVALID_FOLDERNAME: 'INVALID_FOLDERNAME',
  FILE_NOT_FOUND: 'FILE_NOT_FOUND',
  FILE_EXISTS: 'FILE_EXISTS',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  INVALID_FILE_TYPE: 'INVALID_FILE_TYPE',
  
  // 资源相关
  ASSET_NOT_FOUND: 'ASSET_NOT_FOUND',
  INVALID_ID: 'INVALID_ID',
  INVALID_OSS_KEY: 'INVALID_OSS_KEY',
  
  // 操作相关
  OPERATION_FAILED: 'OPERATION_FAILED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  
  // 数据库相关
  DB_ERROR: 'DB_ERROR',
  DUPLICATE_ENTRY: 'DUPLICATE_ENTRY',
  
  // 认证相关
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_CODE: 'INVALID_CODE',
  CODE_EXPIRED: 'CODE_EXPIRED',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  USER_DISABLED: 'USER_DISABLED',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  
  // 亲友相关
  FRIEND_NOT_FOUND: 'FRIEND_NOT_FOUND',
  
  // 分享相关
  SHARE_NOT_FOUND: 'SHARE_NOT_FOUND',
  SHARE_EXPIRED: 'SHARE_EXPIRED',
  SHARE_PASSWORD_REQUIRED: 'SHARE_PASSWORD_REQUIRED',
  INVALID_SHARE_PASSWORD: 'INVALID_SHARE_PASSWORD',
  
  // 积分相关
  INSUFFICIENT_POINTS: 'INSUFFICIENT_POINTS'
};

/**
 * 错误消息映射（用户友好）
 */
const ERROR_MESSAGES = {
  [ERROR_CODES.INTERNAL_ERROR]: '服务器内部错误，请稍后重试',
  [ERROR_CODES.INVALID_REQUEST]: '请求参数无效',
  [ERROR_CODES.NOT_FOUND]: '资源不存在',
  [ERROR_CODES.INVALID_FILENAME]: '文件名包含非法字符',
  [ERROR_CODES.INVALID_FOLDERNAME]: '文件夹名包含非法字符',
  [ERROR_CODES.FILE_NOT_FOUND]: '文件不存在',
  [ERROR_CODES.FILE_EXISTS]: '文件已存在',
  [ERROR_CODES.FILE_TOO_LARGE]: '文件大小超出限制',
  [ERROR_CODES.INVALID_FILE_TYPE]: '不支持的文件类型',
  [ERROR_CODES.ASSET_NOT_FOUND]: '资源不存在',
  [ERROR_CODES.INVALID_ID]: '无效的ID参数',
  [ERROR_CODES.INVALID_OSS_KEY]: '无效的存储键',
  [ERROR_CODES.OPERATION_FAILED]: '操作失败',
  [ERROR_CODES.PERMISSION_DENIED]: '权限不足',
  [ERROR_CODES.DB_ERROR]: '数据库操作失败',
  [ERROR_CODES.DUPLICATE_ENTRY]: '记录已存在',
  [ERROR_CODES.UNAUTHORIZED]: '需要登录',
  [ERROR_CODES.FORBIDDEN]: '权限不足',
  [ERROR_CODES.INVALID_CODE]: '验证码错误',
  [ERROR_CODES.CODE_EXPIRED]: '验证码已过期',
  [ERROR_CODES.USER_NOT_FOUND]: '用户不存在',
  [ERROR_CODES.USER_DISABLED]: '用户已被禁用',
  [ERROR_CODES.TOO_MANY_REQUESTS]: '请求过于频繁，请稍后再试',
  [ERROR_CODES.FRIEND_NOT_FOUND]: '亲友关系不存在',
  [ERROR_CODES.SHARE_NOT_FOUND]: '分享不存在或已过期',
  [ERROR_CODES.SHARE_EXPIRED]: '分享已过期',
  [ERROR_CODES.SHARE_PASSWORD_REQUIRED]: '此分享需要密码',
  [ERROR_CODES.INVALID_SHARE_PASSWORD]: '分享密码错误',
  [ERROR_CODES.INSUFFICIENT_POINTS]: '积分不足'
};

/**
 * 创建标准错误响应
 * @param {string} code - 错误码
 * @param {string} message - 自定义消息（可选）
 * @param {any} details - 详细信息（可选）
 * @returns {object} - 错误响应对象
 */
function createError(code, message = null, details = null) {
  return {
    error: message || ERROR_MESSAGES[code] || '未知错误',
    code: code,
    details: details || undefined
  };
}

/**
 * 处理错误并返回响应
 * @param {Error} err - 错误对象
 * @param {object} req - 请求对象
 * @param {object} res - 响应对象
 * @param {function} next - 下一个中间件
 */
function errorHandler(err, req, res, next) {
  const Logger = require('./logger');
  const { sanitizeForLog } = require('./security');
  
  // 对于multipart/form-data请求，不要尝试读取req.body（可能包含原始FormData字符串）
  const contentType = req.headers['content-type'] || '';
  const isMultipart = contentType.includes('multipart/form-data');
  
  // 构建日志对象，避免包含无法序列化的FormData，并脱敏敏感信息
  const logData = {
    error: err.message,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
    url: req.url,
    method: req.method,
    ip: req.ip || req.connection.remoteAddress
  };
  
  // 只有在非multipart请求时才记录body，并脱敏敏感信息
  if (!isMultipart && req.body) {
    try {
      logData.body = sanitizeForLog(req.body);
    } catch (e) {
      // 如果body无法序列化，跳过
      logData.body = '[无法序列化]';
    }
  } else if (isMultipart) {
    logData.body = '[multipart/form-data]';
  }
  
  // 脱敏请求头中的敏感信息
  if (req.headers) {
    logData.headers = sanitizeForLog(req.headers);
  }
  
  Logger.error('Request error', logData);

  // 处理JSON解析错误（通常是因为请求体格式不正确）
  if (err.type === 'entity.parse.failed' || err.message.includes('Unexpected token') || err.message.includes('is not valid JSON')) {
    // 如果是multipart/form-data请求，这个错误不应该发生（应该由multer处理）
    // 但如果是其他类型的请求，返回适当的错误
    if (isMultipart) {
      // multipart请求的JSON解析错误通常意味着中间件配置问题
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请求格式错误：文件上传请求应使用multipart/form-data格式'));
    }
    return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请求体格式错误：无法解析JSON'));
  }
  
  // 处理请求体过大错误
  if (err.type === 'entity.too.large' || err.message.includes('request entity too large')) {
    return res.status(413).json(createError(ERROR_CODES.FILE_TOO_LARGE, '请求体过大'));
  }

  // MySQL错误处理
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json(createError(ERROR_CODES.DUPLICATE_ENTRY));
  }

  if (err.code === 'ER_NO_SUCH_TABLE') {
    return res.status(500).json(createError(ERROR_CODES.DB_ERROR, '数据库表不存在'));
  }

  // MinIO/S3错误处理
  if (err.code === 'InvalidRequest' || err.code === 'NoSuchKey') {
    return res.status(404).json(createError(ERROR_CODES.FILE_NOT_FOUND));
  }

  // 默认错误
  const statusCode = err.statusCode || err.status || 500;
  
  // 生产环境隐藏详细错误信息，防止信息泄露
  let message = '服务器内部错误';
  if (process.env.NODE_ENV === 'development') {
    message = err.message || '服务器内部错误';
  } else {
    // 生产环境只返回通用错误信息
    if (statusCode >= 500) {
      message = '服务器内部错误，请稍后重试';
    } else {
      // 4xx错误可以返回具体信息（用户输入错误等）
      message = err.message || ERROR_MESSAGES[ERROR_CODES.INTERNAL_ERROR];
    }
  }
  
  res.status(statusCode).json({
    error: message,
    code: ERROR_CODES.INTERNAL_ERROR,
    ...(process.env.NODE_ENV === 'development' && { 
      stack: err.stack,
      details: err.details 
    })
  });
}

/**
 * 404处理
 */
function notFoundHandler(req, res) {
  res.status(404).json(createError(ERROR_CODES.NOT_FOUND, `路径 ${req.url} 不存在`));
}

module.exports = {
  ERROR_CODES,
  ERROR_MESSAGES,
  createError,
  errorHandler,
  notFoundHandler
};

