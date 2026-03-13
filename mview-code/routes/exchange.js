// 兑换系统相关路由
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getExchangeOptions, exchangeMembership, exchangeStorage, exchangeFeature } = require('../models/exchange');

// 获取兑换选项
router.get('/options', requireAuth, async (req, res) => {
  try {
    const options = await getExchangeOptions();
    
    res.json({
      success: true,
      options
    });
  } catch (error) {
    Logger.error('Get exchange options error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取兑换选项失败'));
  }
});

// 兑换会员
router.post('/membership', requireAuth, async (req, res) => {
  try {
    const { membershipLevel, durationMonths } = req.body;
    
    if (!membershipLevel || !durationMonths) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少必要参数'));
    }
    
    const result = await exchangeMembership(req.user.id, membershipLevel, durationMonths);
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Exchange membership error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '兑换会员失败'));
  }
});

// 兑换存储空间
router.post('/storage', requireAuth, async (req, res) => {
  try {
    const { storageGB } = req.body;
    
    if (!storageGB || storageGB <= 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少必要参数'));
    }
    
    const result = await exchangeStorage(req.user.id, storageGB);
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Exchange storage error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '兑换存储空间失败'));
  }
});

// 兑换功能
router.post('/feature', requireAuth, async (req, res) => {
  try {
    const { feature, durationMonths } = req.body;
    
    if (!feature || !durationMonths) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少必要参数'));
    }
    
    const result = await exchangeFeature(req.user.id, feature, durationMonths);
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Exchange feature error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '兑换功能失败'));
  }
});

module.exports = router;

