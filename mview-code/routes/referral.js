// 推荐系统相关路由
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getOrCreateReferralCode, findUserByReferralCode, createReferral, getReferralStats } = require('../models/referral');
const qrcode = require('qrcode');

// 获取推荐二维码
router.get('/qrcode', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // 获取或创建推荐码
    const referralCode = await getOrCreateReferralCode(userId);
    
    // 生成推荐链接
    const referralUrl = `${process.env.FRONTEND_URL || 'http://localhost:8081'}/register?ref=${referralCode}`;
    
    // 生成二维码
    const qrCodeDataUrl = await qrcode.toDataURL(referralUrl, {
      errorCorrectionLevel: 'M',
      type: 'image/png',
      width: 300,
      margin: 1
    });
    
    res.json({
      success: true,
      referralCode,
      referralUrl,
      qrcode: qrCodeDataUrl
    });
  } catch (error) {
    Logger.error('Get referral qrcode error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取推荐二维码失败'));
  }
});

// 获取推荐统计
router.get('/stats', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const stats = await getReferralStats(userId);
    
    res.json({
      success: true,
      totalReferrals: stats.totalReferrals,
      totalPoints: stats.totalPoints,
      recentReferrals: stats.recentReferrals.map(r => ({
        userId: r.referee_id,
        nickname: r.nickname,
        phone: r.phone,
        registeredAt: r.created_at,
        pointsAwarded: r.points_awarded
      }))
    });
  } catch (error) {
    Logger.error('Get referral stats error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取推荐统计失败'));
  }
});

module.exports = router;

