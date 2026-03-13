// 订单系统相关路由
const express = require('express');
const router = express.Router();
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getPool } = require('../models/db');
const { createAsset } = require('../models/asset');
const { sanitizeFilename } = require('../utils/validator');
const storageService = require('../services/storage.service');

// 从app.js导入缓存和multer函数
// 缓存相关函数（从独立模块导入，避免循环依赖）
const { getCache, setCache, clearCache } = require('../utils/cache');

// upload 配置（延迟加载，避免循环依赖）
let upload = null;
function getUpload() {
  if (!upload) {
    try {
      const appModule = require('../app');
      upload = appModule.upload;
    } catch (e) {
      Logger.error('Failed to import upload from app', { error: e.message });
      upload = null;
    }
  }
  return upload;
}

// 创建订单
router.post('/', requireAuth, async (req, res) => {
  try {
    // 验证用户认证 - 添加详细日志
    Logger.info('Create order: Auth check', { 
      hasUser: !!req.user,
      userKeys: req.user ? Object.keys(req.user) : [],
      userId: req.user?.id,
      hasAuthHeader: !!req.headers.authorization
    });
    
    if (!req.user || !req.user.id) {
      Logger.error('Create order: req.user missing', { 
        hasUser: !!req.user, 
        userId: req.user?.id,
        headers: req.headers 
      });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未认证或认证已过期'));
    }
    
    Logger.info('Create order request', { 
      userId: req.user.id, 
      body: req.body 
    });
    
    const {
      orderType = 1,
      productType,
      productId,
      productName,
      productDesc = '',
      quantity = 1,
      originalPrice,
      discountAmount = 0,
      pointsDeduction = 0,
      durationMonths = 1,
      remark = '',
      shippingName,
      shippingPhone,
      shippingAddress
    } = req.body;
    
    if (!productType || !productName || originalPrice === undefined) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少必要参数'));
    }
    
    // 确保userId存在
    const userId = req.user?.id;
    if (!userId) {
      Logger.error('Create order: userId is missing from req.user', { 
        hasUser: !!req.user,
        userKeys: req.user ? Object.keys(req.user) : [],
        body: req.body 
      });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户ID获取失败，请重新登录'));
    }
    
    const { createOrder } = require('../models/order');
    // 确保所有参数都不是 undefined（转换为 null 或默认值）
    const order = await createOrder({
      userId: userId,
      orderType: orderType ?? null,
      productType: productType ?? null,
      productId: productId ?? null,
      productName: productName ?? null,
      productDesc: productDesc ?? null,
      quantity: quantity ?? null,
      originalPrice: originalPrice ?? null,
      discountAmount: discountAmount ?? null,
      pointsDeduction: pointsDeduction ?? null,
      durationMonths: durationMonths ?? null,
      remark: remark ?? null,
      shippingName: shippingName ?? null,
      shippingPhone: shippingPhone ?? null,
      shippingAddress: shippingAddress ?? null
    });
    
    res.json({
      success: true,
      order
    });
  } catch (error) {
    Logger.error('Create order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '创建订单失败'));
  }
});

// 获取订单列表
router.get('/', requireAuth, async (req, res) => {
  try {
    // 验证用户认证 - 添加详细日志
    Logger.info('Get orders: Auth check', { 
      hasUser: !!req.user,
      userKeys: req.user ? Object.keys(req.user) : [],
      userId: req.user?.id,
      hasAuthHeader: !!req.headers.authorization
    });
    
    if (!req.user || !req.user.id) {
      Logger.error('Get orders: req.user missing', { 
        hasUser: !!req.user, 
        userId: req.user?.id,
        headers: req.headers 
      });
      return res.status(401).json(createError(ERROR_CODES.UNAUTHORIZED, '用户未认证或认证已过期'));
    }
    
    const {
      status,
      orderType,
      keyword,
      page = 1,
      pageSize = 20
    } = req.query;
    
    const { getUserOrders } = require('../models/order');
    const result = await getUserOrders(req.user.id, {
      status: status !== undefined ? parseInt(status, 10) : undefined,
      orderType: orderType !== undefined ? parseInt(orderType, 10) : undefined,
      keyword,
      page: parseInt(page, 10),
      pageSize: parseInt(pageSize, 10)
    });
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Get orders error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取订单列表失败'));
  }
});

// 获取订单详情
router.get('/:orderNo', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    
    const { getOrderByNo } = require('../models/order');
    const order = await getOrderByNo(orderNo);
    
    if (!order) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    // 验证订单属于当前用户 或 当前用户是管理员
    if (order.user_id !== req.user.id && req.user.role !== 1) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问该订单'));
    }
    
    res.json({
      success: true,
      order
    });
  } catch (error) {
    Logger.error('Get order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取订单详情失败'));
  }
});

// 支付订单
router.post('/:orderNo/pay', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { paymentMethod = 'mock' } = req.body;
    
    const { getOrderByNo, updateOrderStatus } = require('../models/order');
    
    // 获取订单
    const order = await getOrderByNo(orderNo);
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
    
    // 安全修复：积分充值订单禁止模拟支付，必须由管理员审核或接入真实支付
    if (order.order_type === 2 && order.product_type === 'points_recharge') {
      Logger.warn('积分充值订单尝试模拟支付（已拒绝）', {
        orderNo,
        userId: req.user.id,
        amount: order.final_amount
      });
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '积分充值订单暂不支持在线支付，请联系管理员处理'));
    }
    
    // 如果是免费订单（金额为0），直接完成支付
    if (order.final_amount === 0 || order.final_amount <= 0.01) {
      const transactionId = `MOCK_${Date.now()}_${orderNo}`;
      await updateOrderStatus(orderNo, 1, {
        paymentMethod: 'free',
        transactionId
      });
      
      return res.json({
        success: true,
        message: '支付成功（免费订单）',
        transactionId
      });
    }
    
    // 模拟支付流程（实际应该调用微信支付/支付宝API）
    // 警告：当前为模拟支付，生产环境需接入真实支付
    Logger.warn('使用模拟支付（生产环境应禁用）', {
      orderNo,
      orderType: order.order_type,
      productType: order.product_type,
      amount: order.final_amount,
      userId: req.user.id
    });
    
    const transactionId = `MOCK_${Date.now()}_${orderNo}`;
    
    // 模拟支付成功（实际应该等待支付回调）
    await updateOrderStatus(orderNo, 1, {
      paymentMethod,
      transactionId
    });
    
    Logger.operation('ORDER_PAID', req.user.id, {
      orderNo,
      paymentMethod,
      transactionId,
      amount: order.final_amount
    });
    
    res.json({
      success: true,
      message: '支付成功',
      transactionId
    });
  } catch (error) {
    Logger.error('Pay order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '支付失败'));
  }
});

// 取消订单
router.post('/:orderNo/cancel', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { cancelReason = '' } = req.body;
    
    const { cancelOrder } = require('../models/order');
    await cancelOrder(orderNo, req.user.id, cancelReason);
    
    res.json({
      success: true,
      message: '订单已取消'
    });
  } catch (error) {
    Logger.error('Cancel order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '取消订单失败'));
  }
});

// 删除订单（仅允许删除已取消的订单）
router.delete('/:orderNo', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const userId = req.user.id;
    const pool = getPool();
    
    // 检查订单是否存在且属于该用户
    const [orders] = await pool.execute(
      'SELECT order_no, user_id, status FROM orders WHERE order_no = ?',
      [orderNo]
    );
    
    if (orders.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    const order = orders[0];
    
    if (order.user_id !== userId) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权删除此订单'));
    }
    
    // 只允许删除已取消的订单（status = 3）
    if (order.status !== 3) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '只能删除已取消的订单'));
    }
    
    // 删除订单（软删除：更新deleted_at字段）
    await pool.execute(
      'UPDATE orders SET deleted_at = NOW() WHERE order_no = ?',
      [orderNo]
    );
    
    Logger.operation('ORDER_DELETED', userId, { orderNo });
    
    res.json({
      success: true,
      message: '订单已删除'
    });
  } catch (error) {
    Logger.error('Delete order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '删除订单失败'));
  }
});

// 申请退款（用户操作）
router.post('/:orderNo/refund', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { refundReason = '' } = req.body;
    
    const { refundOrder } = require('../models/order');
    await refundOrder(orderNo, req.user.id, refundReason);
    
    res.json({
      success: true,
      message: '退款申请已提交，请等待管理员审核'
    });
  } catch (error) {
    Logger.error('Refund order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '申请退款失败'));
  }
});

// 审核退款（管理员操作）
router.post('/:orderNo/refund/approve', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { approved = true, adminNote = '' } = req.body;
    
    const { approveRefund } = require('../models/order');
    await approveRefund(orderNo, req.user.id, approved, adminNote);
    
    res.json({
      success: true,
      message: approved ? '退款已批准' : '退款申请已拒绝'
    });
  } catch (error) {
    Logger.error('Approve refund error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '审核退款失败'));
  }
});

// 确认订单（网点管理员确认用户已拍摄）
router.post('/:orderNo/confirm-shooting', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    
    const { confirmShootingOrder } = require('../models/order');
    const order = await confirmShootingOrder(orderNo, req.user.id);
    
    res.json({
      success: true,
      message: '订单已确认，可以上传素材',
      order
    });
  } catch (error) {
    Logger.error('Confirm shooting order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '确认订单失败'));
  }
});

// 更新订单预约时间（管理员操作）
router.put('/:orderNo/booking-time', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { bookingDate, bookingTime } = req.body;
    
    if (!bookingDate || !bookingTime) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '预约日期和时间段不能为空'));
    }
    
    // 验证日期格式
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(bookingDate)) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '预约日期格式不正确，应为YYYY-MM-DD'));
    }
    
    const { updateBookingTime } = require('../models/order');
    const order = await updateBookingTime(orderNo, bookingDate, bookingTime, req.user.id);
    
    res.json({
      success: true,
      message: '预约时间已更新',
      order
    });
  } catch (error) {
    Logger.error('Update booking time error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '更新预约时间失败'));
  }
});

// 获取订单源素材列表
router.get('/:orderNo/source-assets', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    
    // 验证订单存在
    const { getOrderByNo } = require('../models/order');
    const order = await getOrderByNo(orderNo);
    
    if (!order) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    // 验证权限：订单所有者或管理员
    if (order.user_id !== req.user.id && req.user.role !== 1 && req.user.role !== 0) {
      return res.status(403).json(createError(ERROR_CODES.FORBIDDEN, '无权访问该订单素材'));
    }
    
    // 查询订单关联的源素材
    const pool = getPool();
    const [assets] = await pool.execute(
      `SELECT 
        id, name, size, type, oss_key as ossKey, 
        created_at as createdAt
      FROM assets 
      WHERE order_no = ? AND is_order_source = 1
      ORDER BY created_at DESC`,
      [orderNo]
    );
    
    res.json({
      success: true,
      orderNo,
      sourceAssets: assets,
      totalCount: assets.length
    });
  } catch (error) {
    Logger.error('Get order source assets error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取订单素材失败'));
  }
});

// 完成订单（管理员操作）- 支持设置结果资产
router.post('/:orderNo/complete', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { resultAssetId, notes } = req.body;
    
    const { completeOrder } = require('../models/order');
    await completeOrder(orderNo);
    
    // 如果提供了结果资产ID，更新订单并将资产设置为用户可见
    if (resultAssetId) {
      const pool = getPool();
      
      // 获取订单的用户ID
      const [orderRows] = await pool.execute('SELECT user_id FROM orders WHERE order_no = ?', [orderNo]);
      if (!orderRows || orderRows.length === 0) {
        return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
      }
      const orderUserId = orderRows[0].user_id;
      
      // 更新订单的结果资产ID
      await pool.execute(
        'UPDATE orders SET result_asset_id = ? WHERE order_no = ?',
        [resultAssetId, orderNo]
      );
      
      // 将结果资产设置为待接收状态，并更新归属用户为订单用户
      // 这样确保资产会显示在订单用户的资产列表中
      await pool.execute(
        'UPDATE assets SET is_order_source = 2, user_id = ? WHERE id = ?',
        [orderUserId, resultAssetId]
      );
      
      // 清除用户资产缓存，确保前端能获取最新数据
      clearCache(`assets:user:${orderUserId}`);
      
      Logger.operation('ORDER_COMPLETED_WITH_RESULT', req.user.id, {
        orderNo,
        resultAssetId,
        notes
      });
    }
    
    res.json({
      success: true,
      message: '订单已完成'
    });
  } catch (error) {
    Logger.error('Complete order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '完成订单失败'));
  }
});

// 更新订单结果资产（用于重新上传已完成订单的结果）
router.post('/:orderNo/update-result', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { resultAssetId } = req.body;
    
    if (!resultAssetId) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '请提供结果资产ID'));
    }
    
    const pool = getPool();
    
    // 获取订单信息
    const [orderRows] = await pool.execute(
      'SELECT id, user_id, status, result_asset_id FROM orders WHERE order_no = ?',
      [orderNo]
    );
    
    if (!orderRows || orderRows.length === 0) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    const order = orderRows[0];
    const orderUserId = order.user_id;
    const oldResultAssetId = order.result_asset_id;
    
    // 更新订单的结果资产ID
    await pool.execute(
      'UPDATE orders SET result_asset_id = ? WHERE order_no = ?',
      [resultAssetId, orderNo]
    );
    
    // 将新结果资产设置为待接收状态，并更新归属用户为订单用户
    await pool.execute(
      'UPDATE assets SET is_order_source = 2, user_id = ? WHERE id = ?',
      [orderUserId, resultAssetId]
    );
    
    // 如果存在旧的结果资产，将其标记为已替换（is_order_source = 3 表示已替换）
    if (oldResultAssetId && oldResultAssetId !== resultAssetId) {
      await pool.execute(
        'UPDATE assets SET is_order_source = 3 WHERE id = ?',
        [oldResultAssetId]
      );
    }
    
    // 清除用户资产缓存，确保前端能获取最新数据
    clearCache(`assets:user:${orderUserId}`);
    
    Logger.operation('ORDER_RESULT_UPDATED', req.user.id, {
      orderNo,
      oldResultAssetId,
      newResultAssetId: resultAssetId
    });
    
    res.json({
      success: true,
      message: '订单结果已更新',
      oldResultAssetId,
      newResultAssetId: resultAssetId
    });
  } catch (error) {
    Logger.error('Update order result error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '更新订单结果失败'));
  }
});

// 开始打印（仅限打印成手办订单）
router.post('/:orderNo/start-printing', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    
    const { startPrinting } = require('../models/order');
    const order = await startPrinting(orderNo);
    
    Logger.operation('ORDER_START_PRINTING', req.user.id, { orderNo });
    
    res.json({
      success: true,
      message: '订单已开始打印',
      order: {
        orderNo: order.order_no,
        status: order.status,
        statusText: '打印中'
      }
    });
  } catch (error) {
    Logger.error('Start printing error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '开始打印失败'));
  }
});

// 填写快递信息并发货
router.post('/:orderNo/ship', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { shippingCompany, trackingNumber } = req.body;
    
    if (!shippingCompany || !trackingNumber) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '快递公司和快递单号不能为空'));
    }
    
    const { shipOrder } = require('../models/order');
    const order = await shipOrder(orderNo, { shippingCompany, trackingNumber });
    
    Logger.operation('ORDER_SHIPPED', req.user.id, { 
      orderNo, 
      shippingCompany, 
      trackingNumber 
    });
    
    // TODO: 发送短信通知用户
    // const notificationMessage = `【3D相册】您的手办已发货！快递公司：${shippingCompany}，单号：${trackingNumber}。请注意查收 📦`;
    
    res.json({
      success: true,
      message: '订单已发货',
      order: {
        orderNo: order.order_no,
        status: order.status,
        statusText: '已发货',
        shippingInfo: {
          company: order.shipping_company,
          trackingNumber: order.tracking_number,
          shippedAt: order.shipped_at
        }
      }
    });
  } catch (error) {
    Logger.error('Ship order error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '发货失败'));
  }
});

// 确认收货（用户操作）
router.post('/:orderNo/confirm-receipt', requireAuth, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const userId = req.user.id;
    
    const { confirmReceipt } = require('../models/order');
    const order = await confirmReceipt(orderNo, userId);
    
    Logger.operation('ORDER_RECEIPT_CONFIRMED', userId, { orderNo });
    
    res.json({
      success: true,
      message: '确认收货成功',
      order: {
        orderNo: order.order_no,
        status: order.status,
        statusText: '已完成'
      }
    });
  } catch (error) {
    Logger.error('Confirm receipt error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '确认收货失败'));
  }
});

// 网点上传素材到订单（网点员工或管理员）
// 注意：这个路由的路径是 /api/service-point/orders/:orderNo/upload
// 但功能上属于订单系统，所以放在这里
router.post('/:orderNo/upload', requireAuth, (req, res, next) => {
  const uploadMiddleware = getUpload();
  if (uploadMiddleware) {
    return uploadMiddleware.single('mviewFile')(req, res, next);
  }
  return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '文件上传功能未初始化'));
}, async (req, res) => {
  try {
    const { orderNo } = req.params;
    const { description } = req.body;
    
    if (!req.file) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '没有选择文件'));
    }
    
    // 验证订单存在
    const { getOrderByNo } = require('../models/order');
    const order = await getOrderByNo(orderNo);
    
    if (!order) {
      return res.status(404).json(createError(ERROR_CODES.NOT_FOUND, '订单不存在'));
    }
    
    // 验证订单类型（只有网点拍摄订单才能上传素材）
    if (order.product_type !== 'service_point_shooting') {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '该订单不支持上传素材'));
    }
    
    // 验证订单已确认（用户已拍摄）
    if (!order.confirmed_at) {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '订单尚未确认，请先确认用户已拍摄'));
    }
    
    // MinIO 路径：uploads/service_point_orders/{orderNo}/
    if (storageService.isMinioEnabled() && req.file.buffer) {
      const sanitizedFileName = sanitizeFilename(req.file.originalname);
      const ossKey = `uploads/service_point_orders/${orderNo}/${Date.now()}-${sanitizedFileName}`;
      
      // 上传到MinIO（直接使用 minioClient）
      const Minio = require('minio');
      const minioClient = new Minio.Client({
        endPoint: process.env.MINIO_ENDPOINT || 'localhost',
        port: parseInt(process.env.MINIO_PORT || '9000', 10),
        useSSL: String(process.env.MINIO_USE_SSL || 'false') === 'true',
        accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
        secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
      });
      
      const bucketName = process.env.MINIO_BUCKET || '3d-album-files';
      
      // 确保bucket存在
      const bucketExists = await minioClient.bucketExists(bucketName).catch(() => false);
      if (!bucketExists) {
        await minioClient.makeBucket(bucketName, 'us-east-1');
      }
      
      // 上传文件
      await minioClient.putObject(
        bucketName,
        ossKey,
        req.file.buffer,
        req.file.size,
        { 'Content-Type': req.file.mimetype || 'application/octet-stream' }
      );
      
      // 创建资产记录（标记为订单源素材，用户不可见）
      const userId = order.user_id;
      const assetId = await createAsset({
        userId,
        name: sanitizedFileName,
        ossKey,
        size: req.file.size,
        type: req.file.mimetype,
        orderNo: orderNo,
        isOrderSource: 1 // 标记为订单源素材
      });
      
      // 更新订单的源素材数量
      const pool = getPool();
      await pool.execute(
        'UPDATE orders SET source_asset_count = source_asset_count + 1 WHERE order_no = ?',
        [orderNo]
      );
      
      Logger.operation('SERVICE_POINT_UPLOAD', req.user.id, {
        orderNo,
        assetId,
        fileName: sanitizedFileName,
        size: req.file.size,
        description
      });
      
      res.json({
        success: true,
        message: '素材上传成功',
        assetId,
        fileName: sanitizedFileName,
        orderNo,
        sourceAssetCount: order.source_asset_count + 1
      });
    } else {
      return res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, 'MinIO未启用'));
    }
  } catch (error) {
    Logger.error('Service point upload error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '上传素材失败: ' + error.message));
  }
});

module.exports = router;

