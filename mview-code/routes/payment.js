// 支付系统相关路由
const express = require('express');
const router = express.Router();
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { incrementConsumption } = require('../models/user-stats');
const { requireAuth } = require('../middleware/auth');

// 创建支付订单
router.post('/create', requireAuth, async (req, res) => {
  try {
    const { membershipLevel, durationMonths, pointsDeduction } = req.body;
    
    if (!membershipLevel || !durationMonths) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少必要参数'));
    }
    
    if (durationMonths <= 0 || durationMonths > 12) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '时长必须在1-12个月之间'));
    }
    
    const { createPaymentOrder } = require('../models/payment');
    const order = await createPaymentOrder(
      req.user.id,
      membershipLevel,
      durationMonths,
      pointsDeduction || 0
    );
    
    res.json({
      success: true,
      order
    });
  } catch (error) {
    Logger.error('Create payment order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '创建支付订单失败'));
  }
});

// 获取支付订单列表
router.get('/orders', requireAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    const offset = (page - 1) * pageSize;
    
    const { getUserPaymentOrders } = require('../models/payment');
    const orders = await getUserPaymentOrders(req.user.id, pageSize, offset);
    
    res.json({
      success: true,
      orders,
      page,
      pageSize
    });
  } catch (error) {
    Logger.error('Get payment orders error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取支付订单失败'));
  }
});

// 获取支付订单详情
router.get('/orders/:orderId', requireAuth, async (req, res) => {
  try {
    const orderId = parseInt(req.params.orderId, 10);
    
    if (!orderId || Number.isNaN(orderId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单ID无效'));
    }
    
    const { getPaymentOrder } = require('../models/payment');
    const order = await getPaymentOrder(orderId);
    
    if (!order) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    // 验证订单属于当前用户
    if (order.user_id !== req.user.id) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问该订单'));
    }
    
    res.json({
      success: true,
      order
    });
  } catch (error) {
    Logger.error('Get payment order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取订单详情失败'));
  }
});

// 取消支付订单
router.post('/orders/:orderId/cancel', requireAuth, async (req, res) => {
  try {
    const orderId = parseInt(req.params.orderId, 10);
    
    if (!orderId || Number.isNaN(orderId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单ID无效'));
    }
    
    const { cancelPaymentOrder } = require('../models/payment');
    await cancelPaymentOrder(orderId, req.user.id);
    
    res.json({
      success: true,
      message: '订单已取消'
    });
  } catch (error) {
    Logger.error('Cancel payment order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '取消订单失败'));
  }
});

// 支付回调（微信支付/支付宝）
router.post('/callback', async (req, res) => {
  try {
    const { orderId, transactionId, paymentMethod, status } = req.body;
    
    if (!orderId || !transactionId || !paymentMethod) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少必要参数'));
    }
    
    const { updatePaymentOrderStatus, getPaymentOrder } = require('../models/payment');
    
    // 验证订单存在
    const order = await getPaymentOrder(orderId);
    if (!order) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    // 更新订单状态
    if (status === 'success' || status === 1) {
      await updatePaymentOrderStatus(orderId, 1, transactionId, paymentMethod);
      
      // 更新消费统计（只有实际支付金额大于0时才统计）
      if (order.amount > 0.01) {
        incrementConsumption(order.user_id, order.amount).catch(err => {
          Logger.warn('Failed to increment consumption in callback', { userId: order.user_id, orderId, amount: order.amount, error: err.message });
        });
      }
      
      res.json({ success: true, message: '支付成功' });
    } else {
      await updatePaymentOrderStatus(orderId, 2, transactionId, paymentMethod);
      res.json({ success: true, message: '支付失败' });
    }
  } catch (error) {
    Logger.error('Payment callback error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '处理支付回调失败'));
  }
});

// 模拟支付（用于测试，半年内以免费为主）
router.post('/orders/:orderId/pay', requireAuth, async (req, res) => {
  try {
    const orderId = parseInt(req.params.orderId, 10);
    const { paymentMethod = 'mock' } = req.body;
    
    if (!orderId || Number.isNaN(orderId)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单ID无效'));
    }
    
    const { getPaymentOrder, updatePaymentOrderStatus } = require('../models/payment');
    
    // 获取订单
    const order = await getPaymentOrder(orderId);
    if (!order) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    // 验证订单属于当前用户
    if (order.user_id !== req.user.id) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问该订单'));
    }
    
    // 验证订单状态
    if (order.status !== 0) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单状态不正确'));
    }
    
    // 如果是免费订单（金额为0），直接完成支付
    if (order.amount === 0 || order.amount <= 0.01) {
      const transactionId = `MOCK_${Date.now()}_${orderId}`;
      await updatePaymentOrderStatus(orderId, 1, transactionId, paymentMethod);
      
      return res.json({
        success: true,
        message: '支付成功（免费订单）',
        transactionId
      });
    }
    
    // 模拟支付流程（实际应该调用微信支付/支付宝API）
    // 这里返回支付信息，前端需要调用实际的支付SDK
    const transactionId = `MOCK_${Date.now()}_${orderId}`;
    
    // 模拟支付成功（实际应该等待支付回调）
    // 半年内以免费为主，所以这里直接完成支付
    await updatePaymentOrderStatus(orderId, 1, transactionId, paymentMethod);
    
    // 更新消费统计（只有实际支付金额大于0时才统计）
    if (order.amount > 0.01) {
      incrementConsumption(req.user.id, order.amount).catch(err => {
        Logger.warn('Failed to increment consumption', { userId: req.user.id, orderId, amount: order.amount, error: err.message });
      });
    }
    
    Logger.operation('PAYMENT_COMPLETED', req.user.id, {
      orderId,
      paymentMethod,
      transactionId,
      amount: order.amount
    });
    
    res.json({
      success: true,
      message: '支付成功',
      transactionId,
      order
    });
  } catch (error) {
    Logger.error('Pay order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '支付失败'));
  }
});

module.exports = router;

