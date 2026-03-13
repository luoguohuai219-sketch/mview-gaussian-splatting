const jwt = require('jsonwebtoken');
const config = require('../config');
const { secret, refreshSecret, expiresIn, refreshExpiresIn } = config.jwt;

/**
 * 生成JWT Token（兼容旧版本，返回单个Token）
 */
function generateToken(payload) {
  return jwt.sign(
    { userId: payload.userId, phone: payload.phone, role: payload.role || 0 },
    secret,
    { expiresIn }
  );
}

/**
 * 生成双Token（Access Token + Refresh Token）
 */
function generateTokens(payload) {
  const accessToken = jwt.sign(
    { userId: payload.userId, phone: payload.phone, role: payload.role || 0, type: 'access' },
    secret,
    { expiresIn }
  );
  const refreshToken = jwt.sign(
    { userId: payload.userId, phone: payload.phone, role: payload.role || 0, type: 'refresh' },
    refreshSecret,
    { expiresIn: refreshExpiresIn }
  );
  return { accessToken, refreshToken };
}

/**
 * 验证JWT Token
 */
function verifyToken(token) {
  try {
    return jwt.verify(token, secret);
  } catch (error) {
    return null;
  }
}

/**
 * 验证Refresh Token
 */
function verifyRefreshToken(token) {
  try {
    const decoded = jwt.verify(token, refreshSecret);
    if (decoded.type !== 'refresh') return null;
    return decoded;
  } catch (error) {
    return null;
  }
}

/**
 * 从请求头中提取Token
 * @param {Object} req - Express请求对象
 * @returns {String|null} Token字符串，不存在返回null
 */
function extractToken(req) {
  // 优先从 Authorization header 读取
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7); // 移除 "Bearer " 前缀
  }
  // 如果没有 Authorization header，尝试从 cookie 读取（图片请求会携带 cookie）
  if (req.cookies && req.cookies.token) {
    return req.cookies.token;
  }
  return null;
}

/**
 * 获取用户手机号（用于构建文件夹路径）
 * @param {Object} req - Express请求对象
 * @returns {String|null} 用户手机号，不存在返回null
 */
function getUserPhone(req) {
  if (req.user && req.user.phone) {
    const { sanitizeFilename } = require('./validator');
    return sanitizeFilename(req.user.phone);
  }
  return null;
}

/**
 * 将 JWT expiresIn 字符串转为毫秒（供 cookie maxAge 等使用）
 */
function getAccessTokenMaxAgeMs() {
  const raw = config.jwt.expiresIn || '8h';
  const m = raw.match(/^(\d+)([hd])$/i);
  if (!m) return 8 * 60 * 60 * 1000;
  const n = parseInt(m[1], 10);
  if (m[2].toLowerCase() === 'h') return n * 60 * 60 * 1000;
  if (m[2].toLowerCase() === 'd') return n * 24 * 60 * 60 * 1000;
  return 8 * 60 * 60 * 1000;
}

module.exports = {
  generateToken,
  generateTokens,
  verifyToken,
  verifyRefreshToken,
  extractToken,
  getUserPhone,
  getAccessTokenMaxAgeMs
};

