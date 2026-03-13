/**
 * 陪伴报告路由
 */

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getOrCreateReport } = require('../models/companion-report');

/**
 * GET /api/companion-report
 * 获取陪伴报告（周/月）
 * Query: period=week|month
 */
router.get('/', requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '请先登录'));
    }
    const period = req.query.period === 'month' ? 'month' : 'week';
    const report = await getOrCreateReport(userId, period);
    res.json({ success: true, report });
  } catch (e) {
    Logger.error('获取陪伴报告失败', { error: e.message });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取报告失败'));
  }
});

module.exports = router;
