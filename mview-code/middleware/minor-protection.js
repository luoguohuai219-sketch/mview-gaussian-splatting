/**
 * 未成年人保护中间件
 * 检查时间限制、使用时长限制、监护人同意等
 */

const minorProtectionService = require('../services/minor-protection.service');
const Logger = require('../utils/logger');

/**
 * 检查未成年人限制
 * 在关键接口应用此中间件，自动检查并限制未成年人使用
 */
async function checkMinorRestrictions(req, res, next) {
  try {
    const userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return next(); // 未登录用户不检查
    }

    // 综合检查所有限制条件
    const checkResult = await minorProtectionService.checkAllRestrictions(userId);
    
    if (!checkResult.allowed) {
      Logger.warn('Minor restriction triggered', {
        userId,
        reason: checkResult.reason,
        restrictionType: checkResult.restrictionType
      });
      
      return res.status(403).json({
        success: false,
        error: checkResult.reason,
        restrictionType: checkResult.restrictionType,
        restrictedUntil: checkResult.restrictedUntil,
        code: 'MINOR_RESTRICTION'
      });
    }

    // 将剩余时长信息附加到请求对象，供后续使用
    if (checkResult.restrictions) {
      req.minorUsageInfo = checkResult.restrictions;
    }

    next();
  } catch (error) {
    Logger.error('Check minor restrictions error', {
      userId: req.user?.id,
      error: error.message
    });
    // 出错时允许通过，避免影响正常使用
    next();
  }
}

/**
 * 仅检查时间限制（用于登录等场景）
 */
async function checkTimeRestrictionOnly(req, res, next) {
  try {
    const userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return next();
    }

    const timeCheck = await minorProtectionService.checkTimeRestriction(userId);
    if (timeCheck.isRestricted) {
      Logger.warn('Time restriction triggered', {
        userId,
        reason: timeCheck.reason
      });
      
      return res.status(403).json({
        success: false,
        error: timeCheck.reason,
        restrictedUntil: timeCheck.restrictedUntil,
        code: 'TIME_RESTRICTION'
      });
    }

    next();
  } catch (error) {
    Logger.error('Check time restriction error', {
      userId: req.user?.id,
      error: error.message
    });
    next();
  }
}

/**
 * 记录使用时长（用于请求完成后记录）
 */
async function recordUsage(req, res, next) {
  try {
    const userId = req.user?.id;
    if (userId === undefined || userId === null) {
      return next();
    }

    // 记录使用时长（每次请求记录1分钟）
    // 注意：这里使用简化的记录方式，实际应该根据请求处理时间计算
    await minorProtectionService.recordUsage(userId, 1);
    
    next();
  } catch (error) {
    Logger.error('Record usage error', {
      userId: req.user?.id,
      error: error.message
    });
    // 记录失败不影响请求处理
    next();
  }
}

module.exports = {
  checkMinorRestrictions,
  checkTimeRestrictionOnly,
  recordUsage
};
