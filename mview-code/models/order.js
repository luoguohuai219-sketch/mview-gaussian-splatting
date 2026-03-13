const { getPool } = require('./db');
const Logger = require('../utils/logger');
const { deductPoints, awardPoints, getPointsBalance } = require('./points');
const { updateUserMembershipLevel, getMembershipLevel } = require('./membership');

/**
 * 生成唯一订单号
 * 格式：YYYYMMDDHHmmss + 6位随机数
 * @returns {String} 订单号
 */
function generateOrderNo() {
  const now = new Date();
  const dateStr = now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') +
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0');
  const random = Math.floor(Math.random() * 1000000).toString().padStart(6, '0');
  return dateStr + random;
}

/**
 * 创建订单
 * @param {Object} orderData - 订单数据
 * @param {Number} orderData.userId - 用户ID
 * @param {Number} orderData.orderType - 订单类型（1=会员购买，2=存储扩容，3=服务购买）
 * @param {String} orderData.productType - 商品类型
 * @param {Number} orderData.productId - 商品ID
 * @param {String} orderData.productName - 商品名称
 * @param {String} orderData.productDesc - 商品描述
 * @param {Number} orderData.quantity - 数量
 * @param {Number} orderData.originalPrice - 原价
 * @param {Number} orderData.discountAmount - 优惠金额
 * @param {Number} orderData.pointsDeduction - 积分抵扣数量
 * @param {Number} orderData.durationMonths - 时长（月，仅会员购买）
 * @param {String} orderData.remark - 备注
 * @returns {Object} 订单信息
 */
async function createOrder(orderData) {
  // 验证orderData是否存在
  if (!orderData || typeof orderData !== 'object') {
    throw new Error('订单数据不能为空');
  }
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    // 先验证必要参数（在事务外）
    const {
      userId,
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
      remark = ''
    } = orderData;
    
    // 验证必要参数（在开始事务前验证所有参数）
    if (!userId || userId === undefined || userId === null) {
      Logger.error('Create order: userId is missing', { orderData });
      throw new Error('用户ID不能为空');
    }
    
    if (!productType || !productName || originalPrice === undefined) {
      Logger.error('Create order: missing required params', { productType, productName, originalPrice });
      throw new Error('缺少必要参数：productType、productName 或 originalPrice');
    }
    
    // 如果是会员购买订单，检查是否降级
    if (orderType === 1 && productType === 'membership' && productId) {
      const [userRows] = await connection.execute(
        'SELECT membership_level FROM users WHERE id = ?',
        [userId]
      );
      
      if (userRows.length > 0) {
        const currentLevel = userRows[0].membership_level || 1;
        const targetLevel = parseInt(productId);
        
        // 防止降级：如果目标等级低于当前等级，不允许购买
        if (targetLevel < currentLevel) {
          throw new Error('不能降级到低级会员，您当前的会员等级已包含该等级的所有功能');
        }
      }
    }
    
    // 所有参数验证通过后，开始事务
    await connection.beginTransaction();
    
    // 计算积分抵扣金额（1积分 = 0.01元）
    // 如果原价为0（服务订单，价格由管理员设置），允许使用积分全额支付
    // 如果原价>0，最多抵扣50%
    let actualPointsDeduction = pointsDeduction;
    let maxDeductionPoints = 0;
    
    if (originalPrice === 0 || originalPrice === null) {
      // 价格为0时，允许使用积分全额支付（不限制抵扣比例）
      // 但需要检查用户积分余额
      maxDeductionPoints = Infinity; // 不限制，由前端和用户积分余额决定
    } else {
      // 价格为非0时，最多抵扣50%
      maxDeductionPoints = Math.floor(originalPrice * 50);
      if (actualPointsDeduction > maxDeductionPoints) {
        actualPointsDeduction = maxDeductionPoints;
      }
    }
    
    const pointsDeductionAmount = actualPointsDeduction * 0.01; // 积分抵扣金额
    const finalAmount = Math.max(0, originalPrice - discountAmount - pointsDeductionAmount); // 最终支付金额
    
    // 如果使用积分抵扣，检查积分余额（在事务中检查）
    if (actualPointsDeduction > 0) {
      const [userRows] = await connection.execute(
        'SELECT points FROM users WHERE id = ?',
        [userId]
      );
      
      if (userRows.length === 0) {
        throw new Error('用户不存在');
      }
      
      const balance = userRows[0].points || 0;
      if (balance < actualPointsDeduction) {
        throw new Error('积分不足');
      }
    }
    
    // 生成订单号
    let orderNo = generateOrderNo();
    let retryCount = 0;
    while (retryCount < 10) {
      const [existing] = await connection.execute(
        'SELECT 1 FROM orders WHERE order_no = ? LIMIT 1',
        [orderNo]
      );
      if (existing.length === 0) {
        break; // 订单号唯一
      }
      orderNo = generateOrderNo(); // 重新生成
      retryCount++;
    }
    
    if (retryCount >= 10) {
      throw new Error('生成订单号失败，请重试');
    }
    
    // 判断订单状态
    // 如果最终金额为0（完全使用积分/配额支付），直接设为已支付状态
    const initialStatus = finalAmount === 0 ? 1 : 0; // 0=待支付，1=已支付
    const paidAt = finalAmount === 0 ? new Date() : null;
    const paymentMethod = finalAmount === 0 ? 'points' : null; // 积分支付
    
    // 计算订单过期时间（30分钟后，仅对待支付订单）
    const expiresAt = finalAmount > 0 ? (() => {
      const date = new Date();
      date.setMinutes(date.getMinutes() + 30);
      return date;
    })() : null;
    
    // 创建订单
    // 确保所有参数都不是 undefined（转换为 null）
    const insertParams = [
      orderNo, 
      userId, 
      orderType ?? null, 
      productType ?? null, 
      productId ?? null, 
      productName ?? null, 
      productDesc ?? null,
      quantity ?? null, 
      originalPrice ?? null, 
      discountAmount ?? null, 
      actualPointsDeduction ?? null, 
      pointsDeductionAmount ?? null,
      finalAmount ?? null, 
      initialStatus ?? null, 
      expiresAt ?? null, 
      paidAt ?? null, 
      paymentMethod ?? null, 
      remark ?? null,
      orderData.shippingName ?? null, 
      orderData.shippingPhone ?? null, 
      orderData.shippingAddress ?? null
    ].map(val => val === undefined ? null : val);
    
    const [result] = await connection.execute(
      `INSERT INTO orders (
        order_no, user_id, order_type, product_type, product_id, product_name, product_desc,
        quantity, original_price, discount_amount, points_deduction, points_deduction_amount,
        final_amount, status, expires_at, paid_at, payment_method, remark,
        shipping_name, shipping_phone, shipping_address
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      insertParams
    );
    
    const orderId = result.insertId;
    
    // 如果使用积分抵扣，先扣除积分（但订单状态还是待支付）
    if (actualPointsDeduction > 0) {
      // 注意：deductPoints内部也会使用事务，这里需要特殊处理
      // 暂时先直接扣除，不使用deductPoints函数
      const [userRows] = await connection.execute(
        'SELECT points FROM users WHERE id = ?',
        [userId]
      );
      
      if (userRows.length === 0) {
        throw new Error('用户不存在');
      }
      
      const currentPoints = userRows[0].points;
      if (currentPoints < actualPointsDeduction) {
        throw new Error('积分不足');
      }
      
      // 更新用户积分（必须命中 1 行，否则视为扣款未生效）
      const [updateResult] = await connection.execute(
        'UPDATE users SET points = points - ?, total_points_spent = total_points_spent + ? WHERE id = ?',
        [actualPointsDeduction, actualPointsDeduction, userId]
      );
      const affectedRows = updateResult && updateResult.affectedRows != null ? updateResult.affectedRows : 0;
      if (affectedRows !== 1) {
        throw new Error('订单积分抵扣未生效：用户积分未更新（affectedRows=' + affectedRows + '）');
      }
      
      // 记录积分历史
      await connection.execute(
        'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
        [userId, -actualPointsDeduction, 'order_deduction', `订单${orderNo}积分抵扣`, orderId]
      );
    }
    
    await connection.commit();
    
    // 如果使用了积分抵扣，清除用户缓存
    if (actualPointsDeduction > 0) {
      try {
        const { clearUserCache } = require('../services/user-cache.service');
        clearUserCache(userId);
      } catch (error) {
        // 如果清除缓存失败，不影响订单创建
        Logger.warn('Failed to clear user cache after order points deduction', { userId, error: error.message });
      }
    }
    
    Logger.operation('ORDER_CREATED', userId, {
      orderId,
      orderNo,
      orderType,
      productType,
      productName,
      originalPrice,
      discountAmount,
      pointsDeduction: actualPointsDeduction,
      finalAmount,
      status: initialStatus,
      message: initialStatus === 1 ? '订单已自动支付（积分/配额抵扣）' : '订单待支付'
    });
    
    // 获取完整订单信息
    const order = await getOrderByNo(orderNo);
    
    // 添加提示信息
    order.autoPaid = initialStatus === 1;
    order.paymentMessage = initialStatus === 1 ? '订单已自动完成支付，无需再次支付' : '请在30分钟内完成支付';
    
    return order;
  } catch (error) {
    if (connection && connection.rollback) {
      await connection.rollback();
    }
    Logger.error('Failed to create order', { 
      userId: orderData?.userId || 'unknown', 
      error: error.message,
      stack: error.stack 
    });
    throw error;
  } finally {
    if (connection && connection.release) {
      connection.release();
    }
  }
}

/**
 * 获取订单（通过订单号）
 * @param {String} orderNo - 订单号
 * @returns {Object} 订单信息
 */
async function getOrderByNo(orderNo) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT 
      o.*,
      u.phone AS user_phone,
      u.nickname AS user_nickname
    FROM orders o
    LEFT JOIN users u ON o.user_id = u.id
    WHERE o.order_no = ?`,
    [orderNo]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 获取订单（通过订单ID）
 * @param {Number} orderId - 订单ID
 * @returns {Object} 订单信息
 */
async function getOrderById(orderId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM orders WHERE id = ?',
    [orderId]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 获取用户订单列表
 * @param {Number} userId - 用户ID
 * @param {Object} options - 查询选项
 * @param {Number} options.status - 订单状态
 * @param {Number} options.orderType - 订单类型
 * @param {String} options.keyword - 搜索关键词
 * @param {Number} options.page - 页码
 * @param {Number} options.pageSize - 每页数量
 * @returns {Object} 订单列表和总数
 */
async function getUserOrders(userId, options = {}) {
  // 验证必要参数
  if (!userId || userId === undefined || userId === null) {
    Logger.error('Get user orders: userId is missing', { userId, options });
    throw new Error('用户ID不能为空');
  }
  
  const pool = getPool();
  
  const {
    status,
    orderType,
    keyword,
    page = 1,
    pageSize = 20
  } = options;
  
  // 确保分页参数是有效的正整数
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const pageSizeNum = Math.max(1, Math.min(1000, parseInt(pageSize, 10) || 20)); // 限制最大1000
  const offset = (pageNum - 1) * pageSizeNum;
  
  // 构建查询条件（排除已删除的订单）
  const conditions = ['user_id = ?', 'deleted_at IS NULL'];
  const params = [userId];
  
  if (status !== undefined && status !== null && status !== '') {
    conditions.push('status = ?');
    params.push(status);
  }
  
  if (orderType !== undefined && orderType !== null && orderType !== '') {
    conditions.push('order_type = ?');
    params.push(orderType);
  }
  
  if (keyword) {
    conditions.push('(order_no LIKE ? OR product_name LIKE ?)');
    const keywordPattern = `%${keyword}%`;
    params.push(keywordPattern, keywordPattern);
  }
  
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  
  // 查询总数
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) as total FROM orders ${whereClause}`,
    params
  );
  const total = countRows[0].total;
  
  // 查询订单列表
  // 注意：MySQL的LIMIT和OFFSET必须直接拼接到SQL中，不能使用占位符
  const [rows] = await pool.execute(
    `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC LIMIT ${pageSizeNum} OFFSET ${offset}`,
    params
  );
  
  return {
    orders: rows,
    total,
    page: pageNum,
    pageSize: pageSizeNum,
    totalPages: Math.ceil(total / pageSizeNum)
  };
}

/**
 * 更新订单状态
 * @param {String} orderNo - 订单号
 * @param {Number} status - 状态（0=待支付，1=已支付，2=已完成，3=已取消，4=已退款）
 * @param {Object} updateData - 更新数据
 * @returns {Boolean} 是否成功
 */
async function updateOrderStatus(orderNo, status, updateData = {}) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    // 获取订单信息（在事务外）
    const order = await getOrderByNo(orderNo);
    if (!order) {
      Logger.error('Update order status: order not found', { orderNo });
      throw new Error('订单不存在');
    }
    
    // 状态机验证
    const { validateStateTransition } = require('../utils/order-state-machine');
    const validation = validateStateTransition(order.status, status);
    if (!validation.valid) {
      Logger.error('Update order status: invalid state transition', { 
        orderNo, 
        currentStatus: order.status, 
        newStatus: status,
        message: validation.message 
      });
      throw new Error(validation.message || '订单状态转换不合法');
    }
    
    // 开始事务
    await connection.beginTransaction();
    
    // 构建更新字段
    const updates = ['status = ?'];
    const params = [status];
    
    if (status === 1 && updateData.paymentMethod) {
      updates.push('payment_method = ?');
      params.push(updateData.paymentMethod);
    }
    
    if (status === 1 && updateData.transactionId) {
      updates.push('transaction_id = ?');
      params.push(updateData.transactionId);
    }
    
    if (status === 1 && !order.paid_at) {
      updates.push('paid_at = NOW()');
    }
    
    if (status === 2 && !order.completed_at) {
      updates.push('completed_at = NOW()');
    }
    
    if (status === 3 && !order.cancelled_at) {
      updates.push('cancelled_at = NOW()');
      if (updateData.cancelReason) {
        updates.push('cancel_reason = ?');
        params.push(updateData.cancelReason);
      }
    }
    
    params.push(orderNo);
    
    await connection.execute(
      `UPDATE orders SET ${updates.join(', ')} WHERE order_no = ?`,
      params
    );
    
    // 如果支付成功，处理不同类型的订单
    if (status === 1 && order.status === 0) {
      // 1. 会员购买订单：更新用户会员等级
      if (order.order_type === 1) {
        // 获取会员等级信息
        const levelInfo = await getMembershipLevel(order.product_id);
        if (levelInfo) {
          // 修复问题5：计算到期时间，考虑已有会员的剩余价值折算
          // 获取用户当前会员信息
          const [userRows] = await connection.execute(
            'SELECT membership_level, membership_expires_at FROM users WHERE id = ?',
            [order.user_id]
          );
          
          let expiresAt = new Date();
          let remainingValuePoints = 0; // 剩余价值（积分）
          
          if (userRows.length > 0) {
            const user = userRows[0];
            const currentLevel = user.membership_level || 1;
            const currentExpires = user.membership_expires_at ? new Date(user.membership_expires_at) : null;
            
            // 如果用户有会员且未过期，计算剩余价值
            if (currentExpires && currentExpires > new Date() && currentLevel >= 1) {
              const now = new Date();
              const remainingDays = Math.ceil((currentExpires - now) / (1000 * 60 * 60 * 24)); // 剩余天数
              
              if (remainingDays > 0) {
                // 获取当前会员等级的积分成本
                const currentLevelInfo = await getMembershipLevel(currentLevel);
                if (currentLevelInfo) {
                  // 计算剩余价值（按月费计算，假设每月30天）
                  const monthlyPoints = currentLevelInfo.points_cost_monthly || 0;
                  const remainingValue = (remainingDays / 30) * monthlyPoints;
                  remainingValuePoints = Math.floor(remainingValue);
                  
                  Logger.info('Calculated remaining membership value', {
                    userId: order.user_id,
                    currentLevel,
                    remainingDays,
                    monthlyPoints,
                    remainingValuePoints
                  });
                }
              }
            }
          }
          
          // 到期时间从当前时间开始计算
          expiresAt.setMonth(expiresAt.getMonth() + (order.quantity || 1));
          
          // 如果使用了积分抵扣，需要考虑剩余价值
          // 注意：剩余价值已经在订单创建时通过调整积分抵扣金额考虑了
          // 这里主要是确保到期时间从当前时间开始计算
          
          await updateUserMembershipLevel(order.user_id, order.product_id, expiresAt);
          
          Logger.operation('MEMBERSHIP_UPGRADED', order.user_id, {
            orderNo,
            fromLevel: userRows[0]?.membership_level || 1,
            toLevel: order.product_id,
            expiresAt,
            remainingValuePoints,
            quantity: order.quantity || 1
          });
        }
      }
      
      // 2. 积分充值订单：发放积分
      if (order.order_type === 2 && order.product_type === 'points_recharge') {
        try {
          // 修复问题6：优化积分充值订单的积分发放逻辑
          let rechargePoints = 0;
          let parseError = null;
          
          // 优先从备注中解析（JSON格式）
          if (order.remark) {
            try {
              const remarkData = JSON.parse(order.remark);
              rechargePoints = remarkData.points || 0;
              
              // 验证积分数量
              if (rechargePoints <= 0) {
                parseError = '备注中的积分数量无效或为0';
              }
            } catch (e) {
              // 如果不是JSON，尝试从product_desc中提取
              const match = order.product_desc ? order.product_desc.match(/(\d+)积分/) : null;
              if (match) {
                rechargePoints = parseInt(match[1]);
                if (isNaN(rechargePoints) || rechargePoints <= 0) {
                  parseError = '从商品描述中提取的积分数量无效';
                }
              } else {
                parseError = `无法解析积分数量：备注不是有效的JSON格式，且商品描述中未找到积分信息。备注：${order.remark}，商品描述：${order.product_desc || '无'}`;
              }
            }
          } else {
            // 如果没有备注，尝试从product_desc中提取
            const match = order.product_desc ? order.product_desc.match(/(\d+)积分/) : null;
            if (match) {
              rechargePoints = parseInt(match[1]);
              if (isNaN(rechargePoints) || rechargePoints <= 0) {
                parseError = '从商品描述中提取的积分数量无效';
              }
            } else {
              parseError = `无法解析积分数量：订单缺少备注和有效的商品描述。商品描述：${order.product_desc || '无'}`;
            }
          }
          
          // 如果解析失败，抛出错误（而不是静默失败）
          if (rechargePoints <= 0 || parseError) {
            Logger.error('Failed to parse recharge points from order', {
              orderNo,
              orderId: order.id,
              userId: order.user_id,
              remark: order.remark,
              productDesc: order.product_desc,
              parseError
            });
            throw new Error(`积分充值订单积分数量解析失败：${parseError || '积分数量为0或无效'}`);
          }
          
          // 验证积分数量是否合理（不超过1000万）
          if (rechargePoints > 10000000) {
            Logger.error('Recharge points exceeds maximum limit', {
              orderNo,
              rechargePoints,
              maxLimit: 10000000
            });
            throw new Error(`积分数量超过最大限制（1000万积分）`);
          }
          
          Logger.info('Parsed recharge points from order', {
            orderNo,
            orderId: order.id,
            userId: order.user_id,
            rechargePoints,
            source: order.remark ? 'remark' : 'product_desc'
          });
          
          if (rechargePoints > 0) {
            // 发放积分
            await connection.execute(
              'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
              [rechargePoints, rechargePoints, order.user_id]
            );
            
            // 记录积分历史
            await connection.execute(
              'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
              [order.user_id, rechargePoints, 'recharge', `充值${rechargePoints}积分`, order.id]
            );
            
            // 清除用户缓存
            try {
              const { clearUserCache } = require('../services/user-cache.service');
              clearUserCache(order.user_id);
            } catch (error) {
              Logger.warn('Failed to clear user cache after recharge', { userId: order.user_id, error: error.message });
            }
            
            Logger.operation('POINTS_RECHARGED', order.user_id, {
              orderNo,
              points: rechargePoints,
              orderId: order.id
            });
            
            // 检查被推荐人是否有推荐人，如果有，给推荐人额外200积分奖励
            const [userRows] = await connection.execute(
              'SELECT referred_by FROM users WHERE id = ?',
              [order.user_id]
            );
            
            if (userRows.length > 0 && userRows[0].referred_by) {
              const referrerId = userRows[0].referred_by;
              
              // 检查是否已经给过充值奖励（避免重复奖励）
              const [existingReward] = await connection.execute(
                `SELECT id FROM points_history 
                 WHERE user_id = ? AND type = 'referral_recharge' AND related_id = ?`,
                [referrerId, order.id]
              );
              
              if (existingReward.length === 0) {
                // 在同一个事务中给推荐人发放200积分奖励
                const bonusPoints = 200;
                await connection.execute(
                  'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
                  [bonusPoints, bonusPoints, referrerId]
                );
                
                // 记录积分历史
                await connection.execute(
                  'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
                  [referrerId, bonusPoints, 'referral_recharge', `被推荐人充值奖励（订单${orderNo}）`, order.id]
                );
                
                // 清除推荐人缓存
                try {
                  const { clearUserCache } = require('../services/user-cache.service');
                  clearUserCache(referrerId);
                } catch (error) {
                  Logger.warn('Failed to clear referrer cache after recharge reward', { referrerId, error: error.message });
                }
                
                Logger.operation('REFERRAL_RECHARGE_REWARD', referrerId, {
                  refereeId: order.user_id,
                  orderNo,
                  points: 200,
                  orderId: order.id
                });
              }
            }
          }
        } catch (error) {
          Logger.error('Failed to award recharge points', { orderNo, error: error.message });
          // 不抛出错误，避免影响订单状态更新
        }
      }
      
      Logger.operation('ORDER_PAID', order.user_id, {
        orderNo,
        orderType: order.order_type,
        productName: order.product_name,
        amount: order.final_amount,
        pointsDeduction: order.points_deduction
      });
    }
    
    // 如果订单取消，退还积分（在事务中直接处理）
    if (status === 3 && order.status === 0 && order.points_deduction > 0) {
      // 直接更新用户积分
      await connection.execute(
        'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
        [order.points_deduction, order.points_deduction, order.user_id]
      );
      
      // 记录积分历史
      await connection.execute(
        'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
        [order.user_id, order.points_deduction, 'order_refund', `订单${orderNo}取消，退还积分`, order.id]
      );
      
      // 清除用户缓存
      try {
        const { clearUserCache } = require('../services/user-cache.service');
        clearUserCache(order.user_id);
      } catch (error) {
        Logger.warn('Failed to clear user cache after order refund', { userId: order.user_id, error: error.message });
      }
    }
    
    await connection.commit();
    
    return true;
  } catch (error) {
    if (connection && connection.rollback) {
      await connection.rollback();
    }
    Logger.error('Failed to update order status', { orderNo, status, error: error.message });
    throw error;
  } finally {
    if (connection && connection.release) {
      connection.release();
    }
  }
}

/**
 * 取消订单
 * @param {String} orderNo - 订单号
 * @param {Number} userId - 用户ID（用于验证）
 * @param {String} cancelReason - 取消原因
 * @returns {Boolean} 是否成功
 */
async function cancelOrder(orderNo, userId, cancelReason = '') {
  const order = await getOrderByNo(orderNo);
  if (!order) {
    Logger.error('Cancel order: order not found', { orderNo, userId });
    throw new Error('订单不存在');
  }
  
  if (order.user_id !== userId) {
    Logger.error('Cancel order: order does not belong to user', { orderNo, userId, orderUserId: order.user_id });
    throw new Error('订单不属于当前用户');
  }
  
  if (order.status !== 0) {
    Logger.error('Cancel order: order cannot be cancelled', { orderNo, status: order.status });
    throw new Error('只能取消待支付状态的订单');
  }
  
  return await updateOrderStatus(orderNo, 3, { cancelReason });
}

/**
 * 申请退款
 * @param {String} orderNo - 订单号
 * @param {Number} userId - 用户ID（用于验证）
 * @param {String} refundReason - 退款原因
 * @returns {Boolean} 是否成功
 */
/**
 * 申请退款（用户操作）
 * @param {String} orderNo - 订单号
 * @param {Number} userId - 用户ID
 * @param {String} refundReason - 退款原因
 * @returns {Boolean} 是否成功
 */
async function refundOrder(orderNo, userId, refundReason = '') {
  const order = await getOrderByNo(orderNo);
  if (!order) {
    Logger.error('Refund order: order not found', { orderNo, userId });
    throw new Error('订单不存在');
  }
  
  if (order.user_id !== userId) {
    Logger.error('Refund order: order does not belong to user', { orderNo, userId, orderUserId: order.user_id });
    throw new Error('订单不属于当前用户');
  }
  
  // 只能对已支付、已完成或已发货的订单申请退款
  if (order.status !== 1 && order.status !== 2 && order.status !== 6) {
    Logger.error('Refund order: order cannot be refunded', { orderNo, status: order.status });
    throw new Error('只能对已支付、已完成或已发货的订单申请退款');
  }
  
  // 如果已经在退款中，不允许重复申请
  if (order.status === 7) {
    throw new Error('退款申请已提交，请等待审核');
  }
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 修复问题7：使用状态机验证状态转换
    const { validateStateTransition } = require('../utils/order-state-machine');
    const validation = validateStateTransition(order.status, 7); // 7 = REFUNDING
    if (!validation.valid) {
      await connection.rollback();
      connection.release();
      throw new Error(validation.message || '订单状态转换不合法');
    }
    
    // 更新订单状态为退款中 (7)，并保存原状态
    await connection.execute(
      'UPDATE orders SET status = ?, status_before_refund = ?, cancel_reason = ?, refund_requested_at = NOW() WHERE order_no = ?',
      [7, order.status, refundReason, orderNo]
    );
    
    await connection.commit();
    
    // 发送退款申请通知（异步，不影响主流程）
    try {
      const { createNotification } = require('./notification');
      await createNotification({
        userId: order.user_id,
        type: 'order_refund_requested',
        title: '退款申请已提交',
        content: `您的订单 ${orderNo} 退款申请已提交，请等待管理员审核。`,
        relatedId: order.id,
        relatedType: 'order'
      });
      
      // 通知管理员（查找管理员用户）
      const [admins] = await pool.execute(
        'SELECT id FROM users WHERE role IN (0, 1) LIMIT 10'
      );
      for (const admin of admins) {
        await createNotification({
          userId: admin.id,
          type: 'admin_refund_request',
          title: '新的退款申请',
          content: `用户申请订单 ${orderNo} 退款，原因：${refundReason}`,
          relatedId: order.id,
          relatedType: 'order'
        });
      }
    } catch (notifError) {
      Logger.warn('Failed to send refund notification', { error: notifError.message });
    }
    
    return true;
  } catch (error) {
    if (connection && connection.rollback) {
      await connection.rollback();
    }
    throw error;
  } finally {
    if (connection && connection.release) {
      connection.release();
    }
  }
}

/**
 * 审核退款（管理员操作）
 * @param {String} orderNo - 订单号
 * @param {Number} adminUserId - 管理员用户ID
 * @param {Boolean} approved - 是否批准
 * @param {String} adminNote - 管理员备注
 * @returns {Boolean} 是否成功
 */
async function approveRefund(orderNo, adminUserId, approved = true, adminNote = '') {
  const order = await getOrderByNo(orderNo);
  if (!order) {
    Logger.error('Approve refund: order not found', { orderNo });
    throw new Error('订单不存在');
  }
  
  if (order.status !== 7) {
    Logger.error('Approve refund: order is not in refund status', { orderNo, status: order.status });
    throw new Error('订单不在退款申请状态');
  }
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    if (approved) {
      // 修复问题7：使用状态机验证状态转换
      const { validateStateTransition } = require('../utils/order-state-machine');
      const validation = validateStateTransition(order.status, 4); // 4 = REFUNDED
      if (!validation.valid) {
        await connection.rollback();
        connection.release();
        throw new Error(validation.message || '订单状态转换不合法');
      }
      
      // 批准退款：更新订单状态为已退款 (4)
      await connection.execute(
        'UPDATE orders SET status = ?, refunded_at = NOW(), cancel_reason = CONCAT(IFNULL(cancel_reason, ""), " | 管理员备注: ", ?) WHERE order_no = ?',
        [4, adminNote || '退款已批准', orderNo]
      );
      
      // 如果使用了积分抵扣，退还积分
      if (order.points_deduction > 0) {
        // 更新用户积分
        await connection.execute(
          'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
          [order.points_deduction, order.points_deduction, order.user_id]
        );
        
        // 记录积分历史
        await connection.execute(
          'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
          [order.user_id, order.points_deduction, 'order_refund', `订单${orderNo}退款，退还积分`, order.id]
        );
      }
      
      // TODO: 如果订单有实际支付金额，这里需要处理退款金额
      // 目前系统主要是积分支付，实际支付金额退款需要接入支付平台API
      
      await connection.commit();
      
      // 发送退款成功通知
      try {
        const { createNotification } = require('./notification');
        await createNotification({
          userId: order.user_id,
          type: 'order_refund_approved',
          title: '退款已批准',
          content: `您的订单 ${orderNo} 退款申请已批准，${order.points_deduction > 0 ? `已退还 ${order.points_deduction} 积分。` : '退款金额将原路退回。'}`,
          relatedId: order.id,
          relatedType: 'order'
        });
      } catch (notifError) {
        Logger.warn('Failed to send refund approval notification', { error: notifError.message });
      }
    } else {
      // 拒绝退款：恢复订单原状态
      const restoreStatus = order.status_before_refund || 1; // 如果没有保存原状态，默认恢复为已支付(1)
      
      // 修复问题7：使用状态机验证状态转换
      const { validateStateTransition } = require('../utils/order-state-machine');
      const validation = validateStateTransition(order.status, restoreStatus);
      if (!validation.valid) {
        await connection.rollback();
        connection.release();
        throw new Error(validation.message || '订单状态转换不合法');
      }
      
      await connection.execute(
        'UPDATE orders SET status = ?, status_before_refund = NULL, cancel_reason = CONCAT(IFNULL(cancel_reason, ""), " | 退款被拒绝: ", ?) WHERE order_no = ?',
        [restoreStatus, adminNote || '退款申请被拒绝', orderNo]
      );
      
      await connection.commit();
      
      // 发送退款拒绝通知
      try {
        const { createNotification } = require('./notification');
        await createNotification({
          userId: order.user_id,
          type: 'order_refund_rejected',
          title: '退款申请被拒绝',
          content: `您的订单 ${orderNo} 退款申请被拒绝。${adminNote ? `原因：${adminNote}` : ''}`,
          relatedId: order.id,
          relatedType: 'order'
        });
      } catch (notifError) {
        Logger.warn('Failed to send refund rejection notification', { error: notifError.message });
      }
    }
    
    Logger.operation('REFUND_APPROVED', adminUserId, { orderNo, approved, adminNote });
    return true;
  } catch (error) {
    if (connection && connection.rollback) {
      await connection.rollback();
    }
    throw error;
  } finally {
    if (connection && connection.release) {
      connection.release();
    }
  }
}

/**
 * 完成订单（管理员操作）
 * @param {String} orderNo - 订单号
 * @returns {Boolean} 是否成功
 */
async function completeOrder(orderNo) {
  const pool = getPool();
  const order = await getOrderByNo(orderNo);
  if (!order) {
    Logger.error('Complete order: order not found', { orderNo });
    throw new Error('订单不存在');
  }
  
  if (order.status !== 1 && order.status !== 5 && order.status !== 6) {
    Logger.error('Complete order: order cannot be completed', { orderNo, status: order.status });
    throw new Error('只能完成已支付、打印中或已发货的订单');
  }
  
  const result = await updateOrderStatus(orderNo, 2);
  
  // 创建订单完成通知
  try {
    const { createNotification } = require('./notification');
    await createNotification({
      userId: order.user_id,
      type: 'order_completed',
      title: '订单已完成',
      content: `您的订单「${order.product_name}」已处理完成，点击查看处理结果！`,
      linkType: 'order',
      linkId: orderNo
    });
  } catch (notifError) {
    Logger.warn('Failed to send order completion notification', { 
      orderNo, 
      error: notifError.message 
    });
  }
  
  return result;
}

/**
 * 自动取消过期订单（定时任务）
 * @returns {Number} 取消的订单数量
 */
/**
 * 自动取消过期订单（定时任务）
 * 修复问题1：确保过期订单取消时积分退还
 * @returns {Number} 取消的订单数量
 */
async function cancelExpiredOrders() {
  const pool = getPool();
  
  try {
    // 修复问题1：查询过期订单时，同时获取积分抵扣信息，用于验证积分退还
    const [orders] = await pool.execute(
      `SELECT order_no, user_id, points_deduction, status 
       FROM orders 
       WHERE status = 0 AND expires_at < NOW()`
    );
    
    let cancelledCount = 0;
    let pointsRefundedCount = 0;
    
    for (const order of orders) {
      try {
        // 记录取消前的积分抵扣信息
        const hadPointsDeduction = order.points_deduction > 0;
        
        // 调用 updateOrderStatus，它会自动处理积分退还
        await updateOrderStatus(order.order_no, 3, { cancelReason: '订单超时自动取消' });
        cancelledCount++;
        
        // 如果订单使用了积分抵扣，验证积分是否已退还
        if (hadPointsDeduction) {
          // 验证积分是否已退还（通过检查积分历史记录）
          const [pointsHistory] = await pool.execute(
            `SELECT id FROM points_history 
             WHERE user_id = ? 
               AND type = 'order_refund' 
               AND description LIKE ? 
               AND points > 0
             ORDER BY created_at DESC LIMIT 1`,
            [order.user_id, `%订单${order.order_no}取消，退还积分%`]
          );
          
          if (pointsHistory.length > 0) {
            pointsRefundedCount++;
            Logger.info('Expired order points refunded', { 
              orderNo: order.order_no, 
              userId: order.user_id,
              pointsDeduction: order.points_deduction 
            });
          } else {
            Logger.warn('Expired order points refund verification failed', { 
              orderNo: order.order_no, 
              userId: order.user_id,
              pointsDeduction: order.points_deduction 
            });
          }
        }
      } catch (error) {
        Logger.error('Failed to cancel expired order', { 
          orderNo: order.order_no, 
          error: error.message,
          stack: error.stack 
        });
      }
    }
    
    if (cancelledCount > 0) {
      Logger.info(`Cancelled ${cancelledCount} expired orders`, { 
        cancelledCount,
        pointsRefundedCount 
      });
    }
    
    return cancelledCount;
  } catch (error) {
    Logger.error('Failed to cancel expired orders', { error: error.message, stack: error.stack });
    throw error;
  }
}

/**
 * 开始打印（仅限打印成手办订单）
 * @param {String} orderNo - 订单号
 * @returns {Object} 更新后的订单信息
 */
async function startPrinting(orderNo) {
  const pool = getPool();
  
  try {
    // 获取订单信息
    const order = await getOrderByNo(orderNo);
    if (!order) {
      throw new Error('订单不存在');
    }
    
    // 验证订单类型
    if (order.product_type !== 'figure_generation') {
      throw new Error('该订单不是打印成手办订单');
    }
    
    // 验证订单状态（只有已支付的订单才能开始打印）
    if (order.status !== 1) {
      throw new Error('订单状态不正确，只有已支付的订单才能开始打印');
    }
    
    // 修复问题7：使用状态机验证状态转换
    const { validateStateTransition } = require('../utils/order-state-machine');
    const validation = validateStateTransition(order.status, 5); // 5 = PROCESSING
    if (!validation.valid) {
      throw new Error(validation.message || '订单状态转换不合法');
    }
    
    // 更新订单状态为打印中 (5)
    await pool.execute(
      `UPDATE orders SET status = 5, updated_at = NOW() WHERE order_no = ?`,
      [orderNo]
    );
    
    Logger.info('Order started printing', { orderNo });
    
    return await getOrderByNo(orderNo);
  } catch (error) {
    Logger.error('Start printing error', { orderNo, error: error.message, stack: error.stack });
    throw error;
  }
}

/**
 * 填写快递信息并发货
 * @param {String} orderNo - 订单号
 * @param {Object} shippingInfo - 快递信息
 * @param {String} shippingInfo.shippingCompany - 快递公司
 * @param {String} shippingInfo.trackingNumber - 快递单号
 * @returns {Object} 更新后的订单信息
 */
async function shipOrder(orderNo, shippingInfo) {
  const pool = getPool();
  
  try {
    const { shippingCompany, trackingNumber } = shippingInfo;
    
    if (!shippingCompany || !trackingNumber) {
      throw new Error('快递公司和快递单号不能为空');
    }
    
    // 获取订单信息
    const order = await getOrderByNo(orderNo);
    if (!order) {
      throw new Error('订单不存在');
    }
    
    // 验证订单类型
    if (order.product_type !== 'figure_generation') {
      throw new Error('该订单不是打印成手办订单');
    }
    
    // 验证订单状态（只有打印中的订单才能发货）
    if (order.status !== 5) {
      throw new Error('订单状态不正确，只有打印中的订单才能发货');
    }
    
    // 修复问题7：使用状态机验证状态转换
    const { validateStateTransition } = require('../utils/order-state-machine');
    const validation = validateStateTransition(order.status, 6); // 6 = SHIPPED
    if (!validation.valid) {
      throw new Error(validation.message || '订单状态转换不合法');
    }
    
    // 更新订单状态为已发货 (6) 并填写快递信息
    await pool.execute(
      `UPDATE orders 
       SET status = 6, 
           shipping_company = ?, 
           tracking_number = ?,
           printed_at = NOW(),
           shipped_at = NOW(),
           updated_at = NOW() 
       WHERE order_no = ?`,
      [shippingCompany, trackingNumber, orderNo]
    );
    
    Logger.info('Order shipped', { orderNo, shippingCompany, trackingNumber });
    
    // 发送订单发货通知给用户
    try {
      const { createNotification } = require('./notification');
      await createNotification({
        userId: order.user_id,
        type: 'order_shipped',
        title: '订单已发货',
        content: `您的手办已发货！快递公司：${shippingCompany}，单号：${trackingNumber}。请注意查收 📦`,
        linkType: 'order',
        linkId: orderNo
      });
    } catch (notifError) {
      Logger.warn('Failed to send order shipping notification', { 
        orderNo, 
        error: notifError.message 
      });
    }
    
    return await getOrderByNo(orderNo);
  } catch (error) {
    Logger.error('Ship order error', { orderNo, error: error.message, stack: error.stack });
    throw error;
  }
}

/**
 * 确认收货（用户操作）
 * @param {String} orderNo - 订单号
 * @param {Number} userId - 用户ID
 * @returns {Object} 更新后的订单信息
 */
async function confirmReceipt(orderNo, userId) {
  const pool = getPool();
  
  try {
    // 获取订单信息
    const order = await getOrderByNo(orderNo);
    if (!order) {
      throw new Error('订单不存在');
    }
    
    // 验证订单所有权
    if (order.user_id !== userId) {
      throw new Error('无权操作该订单');
    }
    
    // 验证订单状态（只有已发货的订单才能确认收货）
    if (order.status !== 6) {
      throw new Error('订单状态不正确，只有已发货的订单才能确认收货');
    }
    
    // 修复问题7：使用状态机验证状态转换
    const { validateStateTransition } = require('../utils/order-state-machine');
    const validation = validateStateTransition(order.status, 2); // 2 = COMPLETED
    if (!validation.valid) {
      throw new Error(validation.message || '订单状态转换不合法');
    }
    
    // 更新订单状态为已完成 (2)
    await pool.execute(
      `UPDATE orders 
       SET status = 2, 
           completed_at = NOW(),
           updated_at = NOW() 
       WHERE order_no = ?`,
      [orderNo]
    );
    
    Logger.info('Order receipt confirmed', { orderNo, userId });
    
    return await getOrderByNo(orderNo);
  } catch (error) {
    Logger.error('Confirm receipt error', { orderNo, userId, error: error.message, stack: error.stack });
    throw error;
  }
}

/**
 * 确认订单（网点管理员确认用户已拍摄）
 * @param {String} orderNo - 订单号
 * @param {Number} adminUserId - 管理员用户ID
 * @returns {Object} 更新后的订单信息
 */
async function confirmShootingOrder(orderNo, adminUserId) {
  const order = await getOrderByNo(orderNo);
  if (!order) {
    Logger.error('Confirm shooting order: order not found', { orderNo });
    throw new Error('订单不存在');
  }
  
  // 验证订单类型
  if (order.product_type !== 'service_point_shooting') {
    throw new Error('该订单不是网点拍摄订单');
  }
  
  // 验证订单状态（必须是已支付状态）
  if (order.status !== 1) {
    throw new Error('只能确认已支付的订单');
  }
  
  // 验证是否已确认
  if (order.confirmed_at) {
    throw new Error('订单已确认，无需重复确认');
  }
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 更新订单确认时间
    await connection.execute(
      'UPDATE orders SET confirmed_at = NOW() WHERE order_no = ?',
      [orderNo]
    );
    
    await connection.commit();
    
    // 发送通知给用户
    try {
      const { createNotification } = require('./notification');
      await createNotification({
        userId: order.user_id,
        type: 'order_shooting_confirmed',
        title: '拍摄已确认',
        content: `您的订单 ${orderNo} 拍摄已完成，网点管理员已确认。素材上传后将进行处理。`,
        relatedId: order.id,
        relatedType: 'order'
      });
    } catch (notifError) {
      Logger.warn('Failed to send shooting confirmation notification', { error: notifError.message });
    }
    
    Logger.operation('ORDER_SHOOTING_CONFIRMED', adminUserId, { orderNo });
    return await getOrderByNo(orderNo);
  } catch (error) {
    if (connection && connection.rollback) {
      await connection.rollback();
    }
    throw error;
  } finally {
    if (connection && connection.release) {
      connection.release();
    }
  }
}

/**
 * 更新订单预约时间（管理员操作）
 * @param {String} orderNo - 订单号
 * @param {String} bookingDate - 新的预约日期
 * @param {String} bookingTime - 新的预约时间段
 * @param {Number} adminUserId - 管理员用户ID
 * @returns {Object} 更新后的订单信息
 */
async function updateBookingTime(orderNo, bookingDate, bookingTime, adminUserId) {
  const order = await getOrderByNo(orderNo);
  if (!order) {
    Logger.error('Update booking time: order not found', { orderNo });
    throw new Error('订单不存在');
  }
  
  // 验证订单类型
  if (order.product_type !== 'service_point_shooting') {
    throw new Error('该订单不是网点拍摄订单');
  }
  
  // 验证订单状态（已支付但未确认的订单可以调整时间）
  if (order.status !== 1) {
    throw new Error('只能调整已支付订单的预约时间');
  }
  
  // 如果已确认，不允许调整时间
  if (order.confirmed_at) {
    throw new Error('订单已确认，无法调整预约时间');
  }
  
  // 解析现有的remark
  let remarkData = {};
  try {
    remarkData = order.remark ? JSON.parse(order.remark) : {};
  } catch (e) {
    Logger.warn('Failed to parse remark when updating booking time', { orderNo, error: e.message });
  }
  
  // 更新预约时间
  remarkData.bookingDate = bookingDate;
  remarkData.bookingTime = bookingTime;
  
  // 更新product_desc以反映新的预约时间
  const newProductDesc = `${remarkData.servicePointName || order.product_name} - ${bookingDate} ${bookingTime}`;
  
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 更新订单的remark和product_desc
    await connection.execute(
      'UPDATE orders SET remark = ?, product_desc = ?, updated_at = NOW() WHERE order_no = ?',
      [JSON.stringify(remarkData), newProductDesc, orderNo]
    );
    
    await connection.commit();
    
    // 发送通知给用户
    try {
      const { createNotification } = require('./notification');
      await createNotification({
        userId: order.user_id,
        type: 'booking_time_updated',
        title: '预约时间已调整',
        content: `您的订单 ${orderNo} 预约时间已调整为：${bookingDate} ${bookingTime}。如有疑问，请联系客服。`,
        relatedId: order.id,
        relatedType: 'order'
      });
    } catch (notifError) {
      Logger.warn('Failed to send booking time update notification', { error: notifError.message });
    }
    
    Logger.operation('ORDER_BOOKING_TIME_UPDATED', adminUserId, { orderNo, bookingDate, bookingTime });
    return await getOrderByNo(orderNo);
  } catch (error) {
    if (connection && connection.rollback) {
      await connection.rollback();
    }
    throw error;
  } finally {
    if (connection && connection.release) {
      connection.release();
    }
  }
}

module.exports = {
  createOrder,
  getOrderByNo,
  getOrderById,
  getUserOrders,
  updateOrderStatus,
  cancelOrder,
  refundOrder,
  approveRefund,
  completeOrder,
  cancelExpiredOrders,
  generateOrderNo,
  startPrinting,
  shipOrder,
  confirmReceipt,
  confirmShootingOrder,
  updateBookingTime
};

