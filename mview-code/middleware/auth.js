const { verifyToken, extractToken } = require('../utils/jwt');
const { getPool } = require('../models/db');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const tokenBlacklistService = require('../services/token-blacklist.service');
const userCacheService = require('../services/user-cache.service');

/**
 * 认证中间件：验证JWT Token
 * 验证成功后，将用户信息附加到 req.user
 */
async function requireAuth(req, res, next) {
  // 从请求头提取Token
  const token = extractToken(req);
  
  if (!token) {
    return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要登录'));
  }
  
  // 检查Token是否在黑名单中
  const isBlacklisted = await tokenBlacklistService.isBlacklisted(token);
  if (isBlacklisted) {
    Logger.operation('TOKEN_BLACKLISTED', null, { ip: req.ip });
    return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, 'Token已失效，请重新登录'));
  }
  
  // 验证Token
  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, 'Token无效或已过期'));
  }
  
  // 🔒 数据隔离：验证 Token 中的 userId（注意：userId=0 是合法的系统账号，不能用 !userId 判断）
  if (decoded.userId === undefined || decoded.userId === null) {
    Logger.error('Token missing userId', { decoded });
    return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, 'Token格式错误'));
  }
  
  // 验证用户是否存在且状态正常（使用缓存）
  try {
    const user = await userCacheService.getUserById(decoded.userId);
    
    if (!user) {
      Logger.error('User not found in cache/database', { tokenUserId: decoded.userId });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户不存在'));
    }
    
    // 🔒 数据隔离：双重验证，确保缓存的用户ID与Token中的ID一致（用 Number 比较，兼容 DB 返回的字符串如 "0"）
    if (Number(user.id) !== Number(decoded.userId)) {
      Logger.error('User ID mismatch in auth middleware!', { 
        tokenUserId: decoded.userId, 
        cachedUserId: user.id,
        cachedPhone: user.phone 
      });
      // 清除可能错误的缓存
      userCacheService.clearUserCache(decoded.userId);
      userCacheService.clearUserCache(user.id);
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户数据错误，请重新登录'));
    }
    
    if (Number(user.status) !== 1) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '用户已被禁用'));
    }
    
    // 将用户信息附加到请求对象
    req.user = {
      id: user.id,
      phone: user.phone,
      nickname: user.nickname,
      role: user.role || 0,
      admin_level: user.admin_level || 0,
      admin_city_id: user.admin_city_id || null,
      admin_outlet_id: user.admin_outlet_id || null
    };
    
    // 🔒 数据隔离：记录日志，便于调试
    Logger.info('Auth middleware success', { 
      userId: req.user.id, 
      phone: req.user.phone,
      path: req.path 
    });
    
    next();
  } catch (error) {
    Logger.error('Auth middleware error', { error: error.message, stack: error.stack });
    return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '认证验证失败'));
  }
}

/**
 * 管理员权限中间件
 * 必须在 requireAuth 之后使用
 */
function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要先登录'));
  }
  
  if (req.user.role !== 1) {
    Logger.operation('UNAUTHORIZED_ACCESS', req.user.id, {
      path: req.path,
      method: req.method,
      requiredRole: 'admin',
      userRole: req.user.role
    });
    return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '需要管理员权限'));
  }
  
  next();
}

/**
 * 可选认证中间件：如果提供了Token则验证，否则跳过
 * 用于一些公开接口，但如果有Token则使用用户信息
 */
async function optionalAuth(req, res, next) {
  const token = extractToken(req);
  
  if (!token) {
    req.user = null;
    return next();
  }
  
  // 检查Token是否在黑名单中
  const isBlacklisted = await tokenBlacklistService.isBlacklisted(token);
  if (isBlacklisted) {
    req.user = null;
    return next(); // 黑名单Token，但不阻止访问（可选认证）
  }
  
  const decoded = verifyToken(token);
  if (!decoded) {
    req.user = null;
    return next();
  }
  
  try {
    // 使用缓存服务获取用户信息
    const user = await userCacheService.getUserById(decoded.userId);
    
    if (user && user.status === 1) {
      req.user = {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname,
        role: user.role || 0,
        admin_level: user.admin_level || 0,
        admin_city_id: user.admin_city_id || null,
        admin_outlet_id: user.admin_outlet_id || null
      };
    } else {
      req.user = null;
    }
    
    next();
  } catch (error) {
    Logger.error('Optional auth middleware error', { error: error.message });
    req.user = null;
    next();
  }
}

module.exports = {
  requireAuth,
  requireAdmin,
  optionalAuth
};

