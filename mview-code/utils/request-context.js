/**
 * 请求上下文辅助函数：从 req 中安全获取当前用户 ID、手机号、路径前缀等。
 * 供 server.js、routes、中间件复用，避免重复实现。
 */
const Logger = require('./logger');
const { extractToken } = require('./jwt');
const { sanitizeFilename } = require('./validator');

/**
 * 获取当前用户 ID（仅认证用户，不 fallback 到本地用户）
 * @param {object} req - Express request
 * @returns {Promise<number|null>}
 */
async function getCurrentUserId(req) {
  if (req.user && req.user.id) {
    Logger.info('getCurrentUserId: Using authenticated user', { userId: req.user.id, phone: req.user.phone });
    return req.user.id;
  }
  Logger.warn('getCurrentUserId: No authenticated user', {
    ip: req.ip,
    path: req.path,
    method: req.method,
    hasToken: !!extractToken(req)
  });
  return null;
}

/**
 * 获取用户手机号（用于构建路径），已做文件名安全处理
 */
function getUserPhone(req) {
  if (req.user && req.user.phone) {
    return sanitizeFilename(req.user.phone);
  }
  return null;
}

/**
 * 构建用户文件路径前缀（uploads/{phone} 或 uploads/user_{id}）
 */
function getUserPathPrefix(req, folderName = null) {
  const phone = getUserPhone(req);
  if (phone) {
    return folderName ? `uploads/${phone}/${folderName}` : `uploads/${phone}`;
  }
  const userId = req.user && req.user.id ? req.user.id : 'local';
  return folderName ? `uploads/user_${userId}/${folderName}` : `uploads/user_${userId}`;
}

/**
 * 从 ossKey 中提取文件夹名（跳过用户手机号目录）
 * @param {string} ossKey - 如 uploads/13800138000/folder1/file.obj
 * @param {string|null} userPhone - 用户手机号，用于跳过 parts[1]
 * @returns {string|null}
 */
function extractFolderNameFromOssKey(ossKey, userPhone = null) {
  if (!ossKey || !ossKey.startsWith('uploads/')) {
    return null;
  }
  const parts = ossKey.split('/');
  if (parts.length < 3) {
    return null;
  }
  if (userPhone && parts[1] === userPhone) {
    return parts.length >= 4 ? parts[2] : null;
  }
  return parts.length >= 3 ? parts[1] : null;
}

module.exports = {
  getCurrentUserId,
  getUserPhone,
  getUserPathPrefix,
  extractFolderNameFromOssKey
};
