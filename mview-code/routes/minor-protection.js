/**
 * 未成年人保护相关路由
 * 包括监护人同意机制、使用时长查询等
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const minorProtectionService = require('../services/minor-protection.service');
const smsService = require('../services/sms.service');
const sessionService = require('../services/session.service');

/**
 * 提交监护人手机号并发送验证码
 * POST /api/minor-protection/guardian/verify
 */
router.post('/guardian/verify', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { guardianPhone } = req.body;

    if (!guardianPhone) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '监护人手机号不能为空'));
    }

    // 验证手机号格式
    if (!/^1[3-9]\d{9}$/.test(guardianPhone)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '监护人手机号格式不正确'));
    }

    // 检查是否为未成年人
    const minorInfo = await minorProtectionService.checkIfMinor(userId);
    if (!minorInfo.isMinor) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '您不是未成年人，无需监护人同意'));
    }

    // 发送验证码到监护人手机
    try {
      await smsService.sendCode(guardianPhone, 'guardian_consent');
      Logger.info('Guardian verification code sent', { userId, guardianPhone });
    } catch (error) {
      Logger.error('Failed to send guardian verification code', { userId, guardianPhone, error: error.message });
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '发送验证码失败，请稍后重试'));
    }

    // 保存监护人手机号（待验证）
    const pool = getPool();
    await pool.execute(
      'UPDATE users SET guardian_phone = ? WHERE id = ?',
      [guardianPhone, userId]
    );

    Logger.operation('GUARDIAN_PHONE_SUBMITTED', userId, { guardianPhone });

    res.json({
      success: true,
      message: '验证码已发送到监护人手机，请监护人输入验证码完成同意'
    });
  } catch (error) {
    Logger.error('Guardian verify error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '提交监护人手机号失败: ' + error.message));
  }
});

/**
 * 验证监护人验证码并完成同意
 * POST /api/minor-protection/guardian/consent
 */
router.post('/guardian/consent', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { code } = req.body;

    if (!code) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '验证码不能为空'));
    }

    // 检查是否为未成年人
    const minorInfo = await minorProtectionService.checkIfMinor(userId);
    if (!minorInfo.isMinor) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '您不是未成年人，无需监护人同意'));
    }

    // 获取监护人手机号
    const pool = getPool();
    const [users] = await pool.execute(
      'SELECT guardian_phone FROM users WHERE id = ?',
      [userId]
    );

    if (users.length === 0 || !users[0].guardian_phone) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请先提交监护人手机号'));
    }

    const guardianPhone = users[0].guardian_phone;

    // 验证验证码
    const storedCode = await sessionService.getCode(guardianPhone);
    if (!storedCode) {
      return res.status(400).json(createError(ERROR_CODES.CODE_EXPIRED, '验证码已过期，请重新获取'));
    }

    if (storedCode !== code) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_CODE, '验证码错误'));
    }

    // 验证码正确，删除验证码
    await sessionService.deleteCode(guardianPhone);

    // 完成监护人同意
    await pool.execute(
      'UPDATE users SET guardian_consent = 1, guardian_consent_at = NOW() WHERE id = ?',
      [userId]
    );

    Logger.operation('GUARDIAN_CONSENT_COMPLETED', userId, { guardianPhone });

    res.json({
      success: true,
      message: '监护人同意已完成，您现在可以使用服务'
    });
  } catch (error) {
    Logger.error('Guardian consent error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '完成监护人同意失败: ' + error.message));
  }
});

/**
 * 获取未成年人使用限制信息
 * GET /api/minor-protection/restrictions
 */
router.get('/restrictions', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;

    // 检查是否为未成年人
    const minorInfo = await minorProtectionService.checkIfMinor(userId);
    if (!minorInfo.isMinor) {
      return res.json({
        success: true,
        isMinor: false,
        message: '您不是未成年人，无使用限制'
      });
    }

    // 获取所有限制信息
    const usageCheck = await minorProtectionService.checkDailyUsageLimit(userId);
    const timeCheck = await minorProtectionService.checkTimeRestriction(userId);
    const consentCheck = await minorProtectionService.checkGuardianConsent(userId);

    res.json({
      success: true,
      isMinor: true,
      restrictions: {
        remainingMinutes: usageCheck.remainingMinutes || 0,
        limitMinutes: usageCheck.limitMinutes || 90,
        usedMinutes: usageCheck.usedMinutes || 0,
        isTimeRestricted: timeCheck.isRestricted || false,
        restrictedUntil: timeCheck.restrictedUntil || null,
        hasGuardianConsent: consentCheck.hasConsent || false,
        guardianConsentAt: consentCheck.consentAt || null
      }
    });
  } catch (error) {
    Logger.error('Get restrictions error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取限制信息失败: ' + error.message));
  }
});

/**
 * 更新用户出生日期（用于年龄验证）
 * PUT /api/minor-protection/birth-date
 */
router.put('/birth-date', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { birthDate } = req.body;

    if (!birthDate) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '出生日期不能为空'));
    }

    // 验证日期格式
    const date = new Date(birthDate);
    if (isNaN(date.getTime())) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '出生日期格式不正确'));
    }

    // 检查日期是否合理（不能是未来日期，不能超过150年前）
    const now = new Date();
    const minDate = new Date(now.getFullYear() - 150, 0, 1);
    if (date > now || date < minDate) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '出生日期不在合理范围内'));
    }

    // 更新出生日期
    const pool = getPool();
    await pool.execute(
      'UPDATE users SET birth_date = ? WHERE id = ?',
      [birthDate, userId]
    );

    // 重新检查年龄并更新验证状态
    const minorInfo = await minorProtectionService.checkIfMinor(userId);

    Logger.operation('BIRTH_DATE_UPDATED', userId, { birthDate, isMinor: minorInfo.isMinor });

    res.json({
      success: true,
      message: '出生日期已更新',
      isMinor: minorInfo.isMinor,
      age: minorInfo.age || null
    });
  } catch (error) {
    Logger.error('Update birth date error', { userId: req.user?.id, error: error.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '更新出生日期失败: ' + error.message));
  }
});

module.exports = router;
