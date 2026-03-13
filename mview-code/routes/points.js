// 积分系统相关路由
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const { getPointsBalance, getPointsStats, getPointsHistory, getMonthlyPointsStats, getAvailableMonths, ensurePointsHistoryBackfill } = require('../models/points');
const { getGiftPointsById, getGiftNameById } = require('../config/chat-gifts');

// 获取积分余额
router.get('/balance', requireAuth, async (req, res) => {
  try {
    const balance = await getPointsBalance(req.user.id);
    const stats = await getPointsStats(req.user.id);
    
    res.json({
      success: true,
      balance,
      stats
    });
  } catch (error) {
    Logger.error('Get points balance error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取积分余额失败'));
  }
});

// 获取积分记录
router.get('/history', requireAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 50;
    const offset = (page - 1) * pageSize;
    const yearMonth = req.query.yearMonth || null; // YYYY-MM 格式
    const type = req.query.type || 'all'; // 'all' | 'earned' | 'spent'
    const userId = req.user.id;

    // 🔍 调试日志：打印请求参数
    Logger.info('💰 [GET /api/points/history] 请求参数', {
      userId,
      page,
      pageSize,
      offset,
      yearMonth,
      type,
      userInfo: req.user
    });

    let history = await getPointsHistory(userId, pageSize, offset, yearMonth, type);

    // 🔍 调试日志：打印查询结果
    Logger.info('💰 [GET /api/points/history] 查询结果', {
      userId,
      historyCount: history.length,
      firstRecord: history.length > 0 ? history[0] : null
    });

    // 无流水但有余额时自动补写一条「历史余额补录」，便于老账户看到积分变化说明
    if (history.length === 0 && !yearMonth) {
      const didBackfill = await ensurePointsHistoryBackfill(userId);
      if (didBackfill) {
        history = await getPointsHistory(userId, pageSize, offset, null, type);
      }
    }

    // 统一流水条目的时间格式（ISO 字符串），避免不同驱动返回 Date 导致前端显示异常
    const stats = await getPointsStats(userId);
    if (history.length === 0 && stats && (stats.totalEarned > 0 || stats.totalSpent > 0)) {
      Logger.warn('Points history empty but user has stats', { userId, totalEarned: stats.totalEarned, totalSpent: stats.totalSpent });
    }
    history = history.map(row => ({
      ...row,
      created_at: row.created_at ? (typeof row.created_at === 'string' ? row.created_at : new Date(row.created_at).toISOString()) : null
    }));

    // 如果指定了月份，获取月度统计
    let monthlyStats = null;
    if (yearMonth) {
      monthlyStats = await getMonthlyPointsStats(userId, yearMonth);
    }

    // 获取可用的年月列表
    let availableMonths = [];
    try {
      availableMonths = await getAvailableMonths(userId);
    } catch (error) {
      Logger.error('getAvailableMonths error', { userId, error: error.message, stack: error.stack });
      // 如果获取可用月份失败，不影响主流程，返回空数组
      availableMonths = [];
    }

    res.json({
      success: true,
      history,
      page,
      pageSize,
      yearMonth,
      type,
      monthlyStats,
      availableMonths
    });
  } catch (error) {
    Logger.error('Get points history error', { 
      userId: req.user ? req.user.id : 'unknown',
      error: error.message, 
      stack: error.stack,
      code: error.code,
      sql: error.sql
    });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取积分记录失败'));
  }
});

// 图像生成积分规则（服务端唯一数据源，禁止客户端传入任意 points）
const POINTS_BY_RESOLUTION = { '1K': 15, '2K': 20, '4K': 25 };
const VALID_RESOLUTIONS = ['1K', '2K', '4K'];

// 扣除积分（安全修复：type 白名单，积分由服务端按业务计算，不信任客户端传入的 points）
router.post('/deduct', requireAuth, async (req, res) => {
  try {
    const { type = 'image_generation', resolution, count = 1, description = '', relatedId = null, giftId = null } = req.body;
    
    // type 白名单：仅允许客户端调用的业务类型
    const ALLOWED_TYPES = ['image_generation', 'chat_gift'];
    if (!ALLOWED_TYPES.includes(type)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不支持的扣除类型'));
    }
    
    let points;
    let finalDescription = description;
    
    if (type === 'image_generation') {
      // 服务端根据 resolution 和 count 计算积分，不信任客户端传入的 points
      if (!resolution || !VALID_RESOLUTIONS.includes(String(resolution).toUpperCase())) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的分辨率，仅支持 1K/2K/4K'));
      }
      const resKey = String(resolution).toUpperCase();
      const pointsPerImage = POINTS_BY_RESOLUTION[resKey] || 15;
      const countNum = Math.max(1, Math.min(parseInt(count, 10) || 1, 10));
      points = pointsPerImage * countNum;
      finalDescription = finalDescription || `生成图像 (${resKey}分辨率，${countNum}张)`;
    } else if (type === 'chat_gift') {
      if (!giftId) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择礼物'));
      }
      points = getGiftPointsById(giftId);
      const giftName = getGiftNameById(giftId);
      if (points == null || !giftName) {
        return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的礼物'));
      }
      finalDescription = finalDescription || `聊天礼物：${giftName}`;
    } else {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '不支持的扣除类型'));
    }
    
    if (!points || points <= 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '积分数量无效'));
    }
    
    // 检查积分余额
    const balance = await getPointsBalance(req.user.id);
    if (balance < points) {
      return res.status(400).json(createError(ERROR_CODES.INSUFFICIENT_POINTS, `积分不足，当前余额：${balance}，需要：${points}`));
    }
    
    // 扣除积分
    const { deductPoints, awardPoints } = require('../models/points');
    await deductPoints(req.user.id, points, type, finalDescription, relatedId);
    
    // 聊天礼物：收礼方（用户）获得等额积分；relatedId 为负表示智能体，不发放积分
    if (type === 'chat_gift' && relatedId != null) {
      const recipientId = typeof relatedId === 'number' ? relatedId : parseInt(relatedId, 10);
      if (recipientId > 0) {
        try {
          const giftName = getGiftNameById(giftId) || '礼物';
          await awardPoints(recipientId, points, 'chat_gift_receive', `收到礼物：${giftName}`, req.user.id);
        } catch (awardErr) {
          Logger.warn('Chat gift: award points to recipient failed', { recipientId, points, error: awardErr.message });
          // 发送方已扣费，收礼方发放失败仅打日志，不回滚（可后续补发）
        }
      }
    }
    
    // 获取扣除后的余额
    const newBalance = await getPointsBalance(req.user.id);
    
    res.json({
      success: true,
      message: '积分扣除成功',
      deducted: points,
      balance: newBalance
    });
  } catch (error) {
    Logger.error('Deduct points error', { error: error.message, stack: error.stack });
    if (error.message === 'Insufficient points') {
      return res.status(400).json(createError(ERROR_CODES.INSUFFICIENT_POINTS, '积分不足'));
    }
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '扣除积分失败'));
  }
});

// 获取积分排行榜
router.get('/leaderboard', requireAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    const offset = (page - 1) * pageSize;
    const type = req.query.type || 'total'; // total, monthly, weekly
    
    const pool = getPool();
    
    let query = '';
    let params = [];
    
    if (type === 'monthly') {
      // 本月积分排行榜
      query = `
        SELECT 
          u.id,
          u.phone,
          u.nickname,
          u.avatar_url,
          COALESCE(SUM(CASE WHEN DATE(ph.created_at) >= DATE_FORMAT(NOW(), '%Y-%m-01') AND ph.points > 0 THEN ph.points ELSE 0 END), 0) as monthly_points,
          u.points as total_points,
          ROW_NUMBER() OVER (ORDER BY monthly_points DESC) as rank
        FROM users u
        LEFT JOIN points_history ph ON u.id = ph.user_id
        WHERE u.status = 1
        GROUP BY u.id, u.phone, u.nickname, u.avatar_url, u.points
        ORDER BY monthly_points DESC, u.id ASC
        LIMIT ? OFFSET ?
      `;
      params = [pageSize, offset];
    } else if (type === 'weekly') {
      // 本周积分排行榜
      query = `
        SELECT 
          u.id,
          u.phone,
          u.nickname,
          u.avatar_url,
          COALESCE(SUM(CASE WHEN DATE(ph.created_at) >= DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY) AND ph.points > 0 THEN ph.points ELSE 0 END), 0) as weekly_points,
          u.points as total_points,
          ROW_NUMBER() OVER (ORDER BY weekly_points DESC) as rank
        FROM users u
        LEFT JOIN points_history ph ON u.id = ph.user_id
        WHERE u.status = 1
        GROUP BY u.id, u.phone, u.nickname, u.avatar_url, u.points
        ORDER BY weekly_points DESC, u.id ASC
        LIMIT ? OFFSET ?
      `;
      params = [pageSize, offset];
    } else {
      // 总积分排行榜
      query = `
        SELECT 
          u.id,
          u.phone,
          u.nickname,
          u.avatar_url,
          u.points as total_points,
          u.total_points_earned,
          ROW_NUMBER() OVER (ORDER BY u.points DESC, u.total_points_earned DESC) as rank
        FROM users u
        WHERE u.status = 1
        ORDER BY u.points DESC, u.total_points_earned DESC
        LIMIT ? OFFSET ?
      `;
      params = [pageSize, offset];
    }
    
    const [rows] = await pool.execute(query, params);
    
    // 获取当前用户的排名
    let userRank = null;
    if (type === 'monthly') {
      const [rankRows] = await pool.execute(`
        SELECT rank FROM (
          SELECT 
            u.id,
            ROW_NUMBER() OVER (ORDER BY COALESCE(SUM(CASE WHEN DATE(ph.created_at) >= DATE_FORMAT(NOW(), '%Y-%m-01') AND ph.points > 0 THEN ph.points ELSE 0 END), 0) DESC) as rank
          FROM users u
          LEFT JOIN points_history ph ON u.id = ph.user_id
          WHERE u.status = 1
          GROUP BY u.id
        ) as ranked WHERE id = ?
      `, [req.user.id]);
      userRank = rankRows[0]?.rank || null;
    } else if (type === 'weekly') {
      const [rankRows] = await pool.execute(`
        SELECT rank FROM (
          SELECT 
            u.id,
            ROW_NUMBER() OVER (ORDER BY COALESCE(SUM(CASE WHEN DATE(ph.created_at) >= DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY) AND ph.points > 0 THEN ph.points ELSE 0 END), 0) DESC) as rank
          FROM users u
          LEFT JOIN points_history ph ON u.id = ph.user_id
          WHERE u.status = 1
          GROUP BY u.id
        ) as ranked WHERE id = ?
      `, [req.user.id]);
      userRank = rankRows[0]?.rank || null;
    } else {
      const [rankRows] = await pool.execute(`
        SELECT rank FROM (
          SELECT 
            u.id,
            ROW_NUMBER() OVER (ORDER BY u.points DESC, u.total_points_earned DESC) as rank
          FROM users u
          WHERE u.status = 1
        ) as ranked WHERE id = ?
      `, [req.user.id]);
      userRank = rankRows[0]?.rank || null;
    }
    
    res.json({
      success: true,
      leaderboard: rows.map(row => ({
        userId: row.id,
        phone: row.phone,
        nickname: row.nickname || (row.phone ? `用户${String(row.phone).slice(-4)}` : '用户'),
        avatarUrl: row.avatar_url,
        points: type === 'monthly' ? row.monthly_points : (type === 'weekly' ? row.weekly_points : row.total_points),
        totalPoints: row.total_points,
        rank: row.rank
      })),
      userRank,
      page,
      pageSize,
      type
    });
  } catch (error) {
    Logger.error('Get leaderboard error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取排行榜失败'));
  }
});

// 充值套餐定义（服务端唯一数据源，禁止客户端传入任意 amount/points）
// 营销设计：1元=100积分基准；推荐只标 1 个（太多等于没有），当前标 50 元主力档
const RECHARGE_PACKAGES = [
  { id: 1, amount: 10, points: 1000, bonus: 0, label: '10元' },
  { id: 2, amount: 30, points: 3000, bonus: 150, label: '30元（送150积分）' },
  { id: 3, amount: 50, points: 5000, bonus: 500, label: '50元（送500积分）', recommended: true },   // 唯一推荐：主力档
  { id: 4, amount: 100, points: 10000, bonus: 1500, label: '100元（送1500积分）' },
  { id: 5, amount: 200, points: 20000, bonus: 4000, label: '200元（送4000积分）' },
  { id: 6, amount: 500, points: 50000, bonus: 12500, label: '500元（送12500积分）' }
];

// 创建积分充值订单（安全修复：只接受 packageId，从服务端套餐获取 amount/points）
router.post('/recharge', requireAuth, async (req, res) => {
  try {
    const { packageId } = req.body;
    const userId = req.user.id;
    
    if (!packageId || typeof packageId !== 'number' && typeof packageId !== 'string') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请选择充值套餐'));
    }
    
    const pkgId = parseInt(packageId, 10);
    const pkg = RECHARGE_PACKAGES.find(p => p.id === pkgId);
    
    if (!pkg) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '无效的充值套餐'));
    }
    
    const amount = pkg.amount;
    const points = pkg.points + pkg.bonus;
    
    // 创建充值订单（使用服务端计算的 amount 和 points，不信任客户端）
    const { createOrder } = require('../models/order');
    const orderData = {
      userId,
      orderType: 2, // 积分充值
      productType: 'points_recharge',
      productId: pkgId,
      productName: '积分充值',
      productDesc: `充值${points}积分`,
      quantity: 1,
      originalPrice: amount,
      discountAmount: 0,
      pointsDeduction: 0,
      remark: JSON.stringify({ amount, points, packageId: pkgId, type: 'recharge' })
    };
    
    const order = await createOrder(orderData);
    
    // 积分充值订单需要支付，不会自动支付
    // 支付完成后，在支付回调中发放积分
    // 这里先返回订单信息，等待支付完成
    
    res.json({
      success: true,
      order,
      message: '订单已创建，请完成支付后积分将自动到账'
    });
  } catch (error) {
    Logger.error('Create points recharge order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '创建充值订单失败: ' + error.message));
  }
});

// 获取积分充值套餐列表
router.get('/recharge/packages', requireAuth, async (req, res) => {
  try {
    res.json({
      success: true,
      packages: RECHARGE_PACKAGES
    });
  } catch (error) {
    Logger.error('Get recharge packages error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取充值套餐失败'));
  }
});

module.exports = router;

