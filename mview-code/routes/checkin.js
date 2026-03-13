// 签到系统相关路由
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { checkin, getCheckinStatus, getCheckinHistory } = require('../models/checkin');

// 签到
router.post('/', requireAuth, async (req, res) => {
  try {
    const result = await checkin(req.user.id);
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Checkin error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '签到失败'));
  }
});

// 获取签到状态
router.get('/status', requireAuth, async (req, res) => {
  try {
    const status = await getCheckinStatus(req.user.id);
    
    res.json({
      success: true,
      status
    });
  } catch (error) {
    Logger.error('Get checkin status error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取签到状态失败'));
  }
});

// 获取签到历史
router.get('/history', requireAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 30;
    const offset = (page - 1) * pageSize;
    
    const history = await getCheckinHistory(req.user.id, pageSize, offset);
    
    res.json({
      success: true,
      history,
      page,
      pageSize
    });
  } catch (error) {
    Logger.error('Get checkin history error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取签到历史失败'));
  }
});

module.exports = router;

