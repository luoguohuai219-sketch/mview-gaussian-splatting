const { getPool } = require('./db');
const Logger = require('../utils/logger');
const { deductPoints, getPointsBalance } = require('./points');
const { updateUserMembershipLevel, getMembershipLevel } = require('./membership');

/**
 * 创建支付订单
 * @param {Number} userId - 用户ID
 * @param {Number} membershipLevel - 会员等级
 * @param {Number} durationMonths - 时长（月）
 * @param {Number} pointsDeduction - 积分抵扣数量
 * @returns {Object} 支付订单信息
 */
async function createPaymentOrder(userId, membershipLevel, durationMonths, pointsDeduction = 0) {
  const pool = getPool();
  
  try {
    await pool.execute('START TRANSACTION');
    
    // 获取用户当前会员等级和到期时间
    const [userRows] = await pool.execute(
      'SELECT membership_level, membership_expires_at FROM users WHERE id = ?',
      [userId]
    );
    
    if (userRows.length === 0) {
      throw new Error('User not found');
    }
    
    const currentLevel = userRows[0].membership_level || 1;
    const currentExpiresAt = userRows[0].membership_expires_at;
    
    // 防止降级：如果目标等级低于当前等级，不允许订阅
    if (membershipLevel < currentLevel) {
      throw new Error('不能降级到低级会员，您当前的会员等级已包含该等级的所有功能');
    }
    
    // 获取会员等级信息
    const levelInfo = await getMembershipLevel(membershipLevel);
    if (!levelInfo) {
      throw new Error('Invalid membership level');
    }
    
    // 获取当前等级信息（如果用户已有会员）
    let currentLevelInfo = null;
    if (currentLevel > 0 && currentLevel < membershipLevel) {
      currentLevelInfo = await getMembershipLevel(currentLevel);
    }
    
    // 计算新等级价格
    const newLevelPrice = durationMonths === 12 
      ? parseFloat(levelInfo.price_yearly || 0)
      : parseFloat(levelInfo.price_monthly || 0) * durationMonths;
    
    // 计算升级差价（如果用户已有未过期的低级会员）
    let originalPrice = newLevelPrice;
    let upgradeCredit = 0; // 当前会员剩余价值
    
    if (currentLevelInfo && currentExpiresAt && membershipLevel > currentLevel) {
      const expiresAt = new Date(currentExpiresAt);
      const now = new Date();
      
      // 检查会员是否过期
      if (expiresAt > now) {
        // 计算剩余天数
        const daysRemaining = Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24));
        const monthsRemaining = daysRemaining / 30; // 转换为月数
        
        if (monthsRemaining > 0) {
          // 计算当前等级剩余时间的价值
          const currentLevelMonthlyPrice = parseFloat(currentLevelInfo.price_monthly || 0);
          upgradeCredit = currentLevelMonthlyPrice * monthsRemaining;
          
          // 计算新等级相同时间的价格
          const newLevelMonthlyPrice = parseFloat(levelInfo.price_monthly || 0);
          const newLevelPriceForRemaining = newLevelMonthlyPrice * monthsRemaining;
          
          // 计算差价
          const priceDifference = newLevelPriceForRemaining - upgradeCredit;
          
          // 如果用户选择购买新的时长，需要加上新时长的价格
          if (durationMonths > monthsRemaining) {
            const additionalMonths = durationMonths - monthsRemaining;
            originalPrice = priceDifference + (newLevelMonthlyPrice * additionalMonths);
          } else {
            // 如果新时长小于等于剩余时间，只需要补差价
            originalPrice = Math.max(0, priceDifference);
          }
        }
      }
    }
    
    // 计算积分抵扣金额（1积分 = 0.01元，最多抵扣50%）
    let actualPointsDeduction = pointsDeduction;
    const maxDeductionPoints = Math.floor(originalPrice * 50); // 最多抵扣50%
    if (actualPointsDeduction > maxDeductionPoints) {
      actualPointsDeduction = maxDeductionPoints;
    }
    
    const pointsDeductionAmount = actualPointsDeduction * 0.01; // 积分抵扣金额
    const finalAmount = Math.max(0, originalPrice - pointsDeductionAmount); // 最终支付金额
    
    // 如果使用积分抵扣，检查积分余额
    if (actualPointsDeduction > 0) {
      const balance = await getPointsBalance(userId);
      if (balance < actualPointsDeduction) {
        throw new Error('积分不足');
      }
    }
    
    // 计算到期时间
    // 如果用户有未过期的会员，从当前到期时间开始延长
    // 否则从现在开始计算
    let expiresAt = new Date();
    if (currentExpiresAt && currentLevelInfo && membershipLevel > currentLevel) {
      const currentExpires = new Date(currentExpiresAt);
      const now = new Date();
      if (currentExpires > now) {
        // 从当前到期时间开始延长
        expiresAt = new Date(currentExpires);
        expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
      } else {
        // 会员已过期，从现在开始计算
        expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
      }
    } else {
      // 没有会员或同级，从现在开始计算
      expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
    }
    
    // 创建支付订单
    const [result] = await pool.execute(
      `INSERT INTO payments (user_id, membership_level, amount, points_deduction, points_deduction_amount, duration_months, expires_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      [userId, membershipLevel, finalAmount, actualPointsDeduction, pointsDeductionAmount, durationMonths, expiresAt]
    );
    
    const orderId = result.insertId;
    
    // 如果使用积分抵扣，先扣除积分（但订单状态还是待支付）
    if (actualPointsDeduction > 0) {
      await deductPoints(
        userId,
        actualPointsDeduction,
        'payment_deduction',
        `支付订单${orderId}积分抵扣`,
        orderId
      );
    }
    
    await pool.execute('COMMIT');
    
    Logger.operation('PAYMENT_ORDER_CREATED', userId, {
      orderId,
      membershipLevel,
      durationMonths,
      originalPrice,
      pointsDeduction: actualPointsDeduction,
      pointsDeductionAmount,
      finalAmount
    });
    
    return {
      orderId,
      membershipLevel,
      durationMonths,
      originalPrice,
      pointsDeduction: actualPointsDeduction,
      pointsDeductionAmount,
      finalAmount,
      expiresAt
    };
  } catch (error) {
    await pool.execute('ROLLBACK');
    Logger.error('Failed to create payment order', { userId, membershipLevel, error: error.message });
    throw error;
  }
}

/**
 * 更新支付订单状态
 * @param {Number} orderId - 订单ID
 * @param {Number} status - 状态（0=待支付，1=已支付，2=已取消，3=已退款）
 * @param {String} transactionId - 交易ID
 * @param {String} paymentMethod - 支付方式
 * @returns {Boolean} 是否成功
 */
async function updatePaymentOrderStatus(orderId, status, transactionId = null, paymentMethod = null) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 获取订单信息
    const [orders] = await connection.execute(
      'SELECT * FROM payments WHERE id = ?',
      [orderId]
    );
    
    if (orders.length === 0) {
      throw new Error('Order not found');
    }
    
    const order = orders[0];
    
    // 如果订单已经是已支付状态，不允许重复支付
    if (order.status === 1 && status === 1) {
      throw new Error('Order already paid');
    }
    
    // 更新订单状态
    const updates = ['status = ?'];
    const params = [status];
    
    if (transactionId) {
      updates.push('transaction_id = ?');
      params.push(transactionId);
    }
    
    if (paymentMethod) {
      updates.push('payment_method = ?');
      params.push(paymentMethod);
    }
    
    params.push(orderId);
    
    await connection.execute(
      `UPDATE payments SET ${updates.join(', ')} WHERE id = ?`,
      params
    );
    
    // 如果支付成功，更新用户会员等级
    if (status === 1 && order.status === 0) {
      await updateUserMembershipLevel(order.user_id, order.membership_level, order.expires_at);
      
      Logger.operation('PAYMENT_SUCCESS', order.user_id, {
        orderId,
        membershipLevel: order.membership_level,
        durationMonths: order.duration_months,
        amount: order.amount,
        pointsDeduction: order.points_deduction
      });
    }
    
    // 如果订单取消，退还积分（在事务中直接处理，避免嵌套事务）
    if (status === 2 && order.status === 0 && order.points_deduction > 0) {
      try {
        // 检查表是否存在
        await connection.execute('SELECT 1 FROM points_history LIMIT 1');
        
        // 更新用户积分
        await connection.execute(
          'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
          [order.points_deduction, order.points_deduction, order.user_id]
        );
        
        // 记录积分历史
        await connection.execute(
          'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
          [order.user_id, order.points_deduction, 'payment_refund', `支付订单${orderId}取消，退还积分`, orderId]
        );
        
        // 清除用户缓存
        try {
          const { clearUserCache } = require('../services/user-cache.service');
          clearUserCache(order.user_id);
        } catch (error) {
          console.warn('Failed to clear user cache after payment refund:', error);
        }
      } catch (pointsError) {
        // 兜底：points_history 操作失败时仍退还积分，但同时尝试写入历史记录
        Logger.warn('Failed to refund points via points_history, using fallback', { orderId, error: pointsError.message });
        await connection.execute(
          'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
          [order.points_deduction, order.points_deduction, order.user_id]
        );
        // 再次尝试写入历史（不依赖表检查）
        try {
          await connection.execute(
            'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
            [order.user_id, order.points_deduction, 'payment_refund', `支付订单${orderId}取消，退还积分`, orderId]
          );
        } catch (historyError) {
          Logger.warn('Failed to write payment_refund to points_history in fallback', { orderId, error: historyError.message });
        }
      }
    }
    
    await connection.commit();
    
    return true;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      Logger.error('Failed to rollback transaction', { orderId, status, error: rollbackError.message });
    }
    Logger.error('Failed to update payment order status', { orderId, status, error: error.message, stack: error.stack });
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 获取支付订单
 * @param {Number} orderId - 订单ID
 * @returns {Object} 订单信息
 */
async function getPaymentOrder(orderId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM payments WHERE id = ?',
    [orderId]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 获取用户的支付订单列表
 * @param {Number} userId - 用户ID
 * @param {Number} limit - 限制数量
 * @param {Number} offset - 偏移量
 * @returns {Array} 订单列表
 */
async function getUserPaymentOrders(userId, limit = 20, offset = 0) {
  const pool = getPool();
  const limitNum = parseInt(limit, 10);
  const offsetNum = parseInt(offset, 10);
  const [rows] = await pool.execute(
    `SELECT p.*, ml.name as membership_name
     FROM payments p
     LEFT JOIN membership_levels ml ON p.membership_level = ml.level
     WHERE p.user_id = ?
     ORDER BY p.created_at DESC
     LIMIT ${limitNum} OFFSET ${offsetNum}`,
    [userId]
  );
  return rows;
}

/**
 * 取消支付订单
 * @param {Number} orderId - 订单ID
 * @param {Number} userId - 用户ID（用于验证）
 * @returns {Boolean} 是否成功
 */
async function cancelPaymentOrder(orderId, userId) {
  const pool = getPool();
  
  // 验证订单属于该用户
  const order = await getPaymentOrder(orderId);
  if (!order) {
    throw new Error('Order not found');
  }
  
  if (order.user_id !== userId) {
    throw new Error('Order does not belong to user');
  }
  
  if (order.status !== 0) {
    throw new Error('Order cannot be cancelled');
  }
  
  return await updatePaymentOrderStatus(orderId, 2);
}

/**
 * 获取用户的订单列表
 * @param {Number} userId - 用户ID
 * @param {Object} options - 查询选项
 * @param {Number} options.page - 页码（默认1）
 * @param {Number} options.pageSize - 每页数量（默认20）
 * @returns {Object} 订单列表和总数
 */
async function listOrdersByUser(userId, options = {}) {
  const pool = getPool();
  const { page = 1, pageSize = 20 } = options;
  const offset = (page - 1) * pageSize;
  
  // 获取总数
  const [countRows] = await pool.execute(
    'SELECT COUNT(*) as total FROM payment_orders WHERE user_id = ?',
    [userId]
  );
  const total = countRows[0].total;
  
  // 获取订单列表
  const [rows] = await pool.execute(
    `SELECT 
      po.id,
      po.order_no,
      po.user_id,
      po.membership_level,
      po.duration_months,
      po.points_deduction,
      po.status,
      po.created_at,
      po.updated_at,
      ml.name as membership_name
    FROM payment_orders po
    LEFT JOIN membership_levels ml ON ml.level = po.membership_level
    WHERE po.user_id = ?
    ORDER BY po.created_at DESC
    LIMIT ${pageSize} OFFSET ${offset}`,
    [userId]
  );
  
  return {
    orders: rows,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize)
  };
}

module.exports = {
  createPaymentOrder,
  updatePaymentOrderStatus,
  getPaymentOrder,
  getUserPaymentOrders,
  cancelPaymentOrder,
  listOrdersByUser
};

