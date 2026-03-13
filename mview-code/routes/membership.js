// 会员系统相关路由
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const { getUserMembership, updateAutoRenewSettings } = require('../models/membership');

// 获取我的会员信息
router.get('/my', requireAuth, async (req, res) => {
  try {
    const membership = await getUserMembership(req.user.id);
    
    if (!membership) {
      return res.status(404).json(createError(ERROR_CODES.USER_NOT_FOUND, '用户不存在'));
    }
    
    res.json({
      success: true,
      membership
    });
  } catch (error) {
    Logger.error('Get membership info error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取会员信息失败'));
  }
});

// 更新自动续费设置
router.put('/auto-renew', requireAuth, async (req, res) => {
  try {
    const { enabled, duration } = req.body;
    
    if (typeof enabled !== 'boolean') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'enabled 参数无效'));
    }
    
    if (duration !== undefined && duration !== 1 && duration !== 12) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, 'duration 参数无效（只能是1或12）'));
    }
    
    await updateAutoRenewSettings(req.user.id, enabled, duration || 1);
    
    res.json({
      success: true,
      message: enabled ? '自动续费已开启' : '自动续费已关闭'
    });
  } catch (error) {
    Logger.error('Update auto renew settings error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '更新自动续费设置失败'));
  }
});

// 获取所有会员等级
router.get('/levels', requireAuth, async (req, res) => {
  try {
    const pool = getPool();
    
    const [rows] = await pool.execute(
      'SELECT * FROM membership_levels ORDER BY level'
    );
    
    // 解析JSON字段（兼容字符串格式）
    const parseFeatures = (features) => {
      if (!features) return [];
      if (typeof features === 'string') {
        try {
          return JSON.parse(features);
        } catch (e) {
          // 如果不是JSON，尝试按逗号分割
          return features.split(',').map(f => f.trim()).filter(f => f);
        }
      }
      return features;
    };
    
    const levels = rows.map(level => ({
      level: level.level,
      name: level.name,
      storage_quota: level.storage_quota,
      max_file_size: level.max_file_size,
      features: parseFeatures(level.features),
      price_monthly: level.price_monthly || 0,
      price_yearly: level.price_yearly || 0,
      points_cost_monthly: level.points_cost_monthly || 0,
      points_cost_yearly: level.points_cost_yearly || 0,
      is_free_eligible: level.is_free_eligible || false
    }));
    
    res.json({
      success: true,
      levels
    });
  } catch (error) {
    Logger.error('Get membership levels error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取会员等级失败'));
  }
});

module.exports = router;

