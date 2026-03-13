/**
 * 多层级管理员权限中间件
 */

const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');

// 管理员级别枚举
const ADMIN_LEVELS = {
  NORMAL: 0,        // 普通用户
  OUTLET: 1,        // 网点管理员
  CITY: 2,          // 城市管理员
  SUPER: 3          // 超级管理员
};

/**
 * 检查管理员权限
 * @param {Object} user - 用户对象
 * @param {Number} requiredLevel - 需要的管理员级别
 * @param {Object} options - 选项
 * @param {Number} options.cityId - 城市ID（用于城市管理员权限检查）
 * @param {Number} options.outletId - 网点ID（用于网点管理员权限检查）
 * @returns {Boolean} 是否有权限
 */
function checkAdminPermission(user, requiredLevel, options = {}) {
  if (!user || user.admin_level < requiredLevel) {
    return false;
  }
  
  // 超级管理员：所有权限
  if (user.admin_level === ADMIN_LEVELS.SUPER) {
    return true;
  }
  
  // 城市管理员：只能管理自己的城市
  if (user.admin_level === ADMIN_LEVELS.CITY) {
    if (options.cityId !== undefined && options.cityId !== null) {
      return user.admin_city_id === options.cityId;
    }
    return true; // 如果没有指定cityId，允许查看（会通过其他过滤）
  }
  
  // 网点管理员：只能管理自己的网点
  if (user.admin_level === ADMIN_LEVELS.OUTLET) {
    if (options.outletId !== undefined && options.outletId !== null) {
      return user.admin_outlet_id === options.outletId;
    }
    return true; // 如果没有指定outletId，允许查看（会通过其他过滤）
  }
  
  return false;
}

/**
 * 要求管理员权限（多层级）
 * @param {Number} requiredLevel - 需要的最低管理员级别
 * @param {Object} options - 选项
 * @returns {Function} Express中间件
 */
function requireAdminLevel(requiredLevel, options = {}) {
  return async (req, res, next) => {
    if (!req.user) {
      Logger.operation('UNAUTHORIZED_ACCESS', null, {
        path: req.path,
        method: req.method,
        reason: 'not authenticated'
      });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '需要先登录'));
    }
    
    const user = req.user;
    
    // 检查管理员级别
    if (user.admin_level < requiredLevel) {
      Logger.operation('UNAUTHORIZED_ACCESS', user.id, {
        path: req.path,
        method: req.method,
        requiredLevel,
        userLevel: user.admin_level
      });
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '权限不足'));
    }
    
    // 从请求中提取cityId和outletId
    const cityId = options.checkCity ? 
      (req.params.cityId || req.query.cityId || req.body.cityId || null) : null;
    const outletId = options.checkOutlet ? 
      (req.params.outletId || req.query.outletId || req.body.outletId || null) : null;
    
    // 检查城市/网点权限
    if (!checkAdminPermission(user, requiredLevel, { cityId, outletId })) {
      Logger.operation('UNAUTHORIZED_ACCESS', user.id, {
        path: req.path,
        method: req.method,
        requiredLevel,
        cityId,
        outletId,
        userCityId: user.admin_city_id,
        userOutletId: user.admin_outlet_id
      });
      
      let errorMsg = '权限不足';
      if (user.admin_level === ADMIN_LEVELS.CITY && cityId && cityId !== user.admin_city_id) {
        errorMsg = '只能访问自己城市的数据';
      } else if (user.admin_level === ADMIN_LEVELS.OUTLET && outletId && outletId !== user.admin_outlet_id) {
        errorMsg = '只能访问自己网点的数据';
      }
      
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, errorMsg));
    }
    
    // 将权限信息附加到请求对象
    req.adminLevel = user.admin_level;
    req.adminCityId = user.admin_city_id;
    req.adminOutletId = user.admin_outlet_id;
    
    next();
  };
}

/**
 * 便利函数：要求超级管理员
 */
const requireSuperAdmin = requireAdminLevel(ADMIN_LEVELS.SUPER);

/**
 * 便利函数：要求城市管理员或以上
 */
const requireCityAdmin = requireAdminLevel(ADMIN_LEVELS.CITY, { checkCity: true });

/**
 * 便利函数：要求网点管理员或以上
 */
const requireOutletAdmin = requireAdminLevel(ADMIN_LEVELS.OUTLET, { checkOutlet: true });

/**
 * 获取用户可访问的数据范围
 * @param {Object} user - 用户对象
 * @returns {Object} 数据范围 { cityId, outletId }
 */
function getUserDataScope(user) {
  if (!user || user.admin_level === ADMIN_LEVELS.NORMAL) {
    return { cityId: null, outletId: null };
  }
  
  if (user.admin_level === ADMIN_LEVELS.SUPER) {
    return { cityId: null, outletId: null }; // 超级管理员：无限制
  }
  
  if (user.admin_level === ADMIN_LEVELS.CITY) {
    return { cityId: user.admin_city_id, outletId: null };
  }
  
  if (user.admin_level === ADMIN_LEVELS.OUTLET) {
    return { cityId: null, outletId: user.admin_outlet_id };
  }
  
  return { cityId: null, outletId: null };
}

module.exports = {
  ADMIN_LEVELS,
  checkAdminPermission,
  requireAdminLevel,
  requireSuperAdmin,
  requireCityAdmin,
  requireOutletAdmin,
  getUserDataScope
};

