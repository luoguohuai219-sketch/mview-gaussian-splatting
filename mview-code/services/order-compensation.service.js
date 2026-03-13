/**
 * 订单补偿服务
 * 处理订单状态不一致的情况，实现补偿机制
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');
const { getOrderByNo, updateOrderStatus } = require('../models/order');
const { validateStateTransition } = require('../utils/order-state-machine');

/**
 * 补偿订单状态不一致
 * 检查订单状态与相关数据的一致性，并尝试修复
 * @param {String} orderNo - 订单号
 * @returns {Promise<{success: boolean, fixed: boolean, issues: Array}>}
 */
async function compensateOrder(orderNo) {
  const pool = getPool();
  const issues = [];
  let fixed = false;
  
  try {
    const order = await getOrderByNo(orderNo);
    if (!order) {
      return { success: false, fixed: false, issues: ['订单不存在'] };
    }
    
    // 检查1：订单状态与支付时间的一致性
    if (order.status === 1 && !order.paid_at) {
      issues.push('订单状态为已支付，但缺少支付时间');
      // 自动修复：设置支付时间
      await pool.execute(
        'UPDATE orders SET paid_at = NOW() WHERE order_no = ? AND paid_at IS NULL',
        [orderNo]
      );
      fixed = true;
      Logger.info('Order compensation: Fixed missing paid_at', { orderNo });
    }
    
    // 检查2：订单状态与完成时间的一致性
    if (order.status === 2 && !order.completed_at) {
      issues.push('订单状态为已完成，但缺少完成时间');
      // 自动修复：设置完成时间
      await pool.execute(
        'UPDATE orders SET completed_at = NOW() WHERE order_no = ? AND completed_at IS NULL',
        [orderNo]
      );
      fixed = true;
      Logger.info('Order compensation: Fixed missing completed_at', { orderNo });
    }
    
    // 检查3：积分扣除与订单状态的一致性
    if (order.points_deduction > 0 && order.status === 3) {
      // 订单已取消，检查积分是否已退还
      const [pointsHistory] = await pool.execute(
        'SELECT * FROM points_history WHERE related_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1',
        [order.id, 'order_refund']
      );
      
      if (pointsHistory.length === 0) {
        issues.push('订单已取消但积分未退还');
        // 自动修复：退还积分
        await pool.execute(
          'UPDATE users SET points = points + ?, total_points_earned = total_points_earned + ? WHERE id = ?',
          [order.points_deduction, order.points_deduction, order.user_id]
        );
        
        await pool.execute(
          'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
          [order.user_id, order.points_deduction, 'order_refund', `订单${orderNo}取消补偿，退还积分`, order.id]
        );
        
        fixed = true;
        Logger.info('Order compensation: Refunded points for cancelled order', { orderNo, points: order.points_deduction });
      }
    }
    
    // 检查4：会员订单与用户会员等级的一致性
    if (order.order_type === 1 && order.status === 1) {
      // 会员购买订单已支付，检查用户会员等级是否正确
      const [userRows] = await pool.execute(
        'SELECT membership_level, membership_expires_at FROM users WHERE id = ?',
        [order.user_id]
      );
      
      if (userRows.length > 0) {
        const user = userRows[0];
        const expectedLevel = parseInt(order.product_id);
        
        // 如果用户会员等级不正确，记录问题（但不自动修复，需要人工确认）
        if (user.membership_level !== expectedLevel) {
          issues.push(`用户会员等级(${user.membership_level})与订单等级(${expectedLevel})不一致`);
        }
      }
    }
    
    return { success: true, fixed, issues };
  } catch (error) {
    Logger.error('Order compensation failed', { orderNo, error: error.message });
    return { success: false, fixed: false, issues: [error.message] };
  }
}

/**
 * 批量补偿订单
 * 检查所有可能有问题的订单并尝试修复
 * @param {Object} options - 选项
 * @param {Number} options.limit - 每次处理的订单数量
 * @returns {Promise<{total: number, fixed: number, issues: Array}>}
 */
async function batchCompensateOrders(options = {}) {
  const pool = getPool();
  const limit = options.limit || 100;
  const issues = [];
  let fixed = 0;
  
  try {
    // 查找可能有问题的订单
    // 1. 已支付但没有支付时间的订单
    const [ordersWithoutPaidAt] = await pool.execute(
      `SELECT order_no FROM orders WHERE status = 1 AND paid_at IS NULL LIMIT ?`,
      [limit]
    );
    
    // 2. 已完成但没有完成时间的订单
    const [ordersWithoutCompletedAt] = await pool.execute(
      `SELECT order_no FROM orders WHERE status = 2 AND completed_at IS NULL LIMIT ?`,
      [limit]
    );
    
    // 3. 已取消但积分未退还的订单
    const [ordersWithoutRefund] = await pool.execute(
      `SELECT o.order_no, o.id, o.user_id, o.points_deduction 
       FROM orders o
       LEFT JOIN points_history ph ON ph.related_id = o.id AND ph.type = 'order_refund'
       WHERE o.status = 3 AND o.points_deduction > 0 AND ph.id IS NULL
       LIMIT ?`,
      [limit]
    );
    
    const allOrders = [
      ...ordersWithoutPaidAt.map(o => o.order_no),
      ...ordersWithoutCompletedAt.map(o => o.order_no),
      ...ordersWithoutRefund.map(o => o.order_no)
    ];
    
    const uniqueOrders = [...new Set(allOrders)];
    
    for (const orderNo of uniqueOrders) {
      const result = await compensateOrder(orderNo);
      if (result.fixed) {
        fixed++;
      }
      if (result.issues.length > 0) {
        issues.push({ orderNo, issues: result.issues });
      }
    }
    
    Logger.info('Batch order compensation completed', { total: uniqueOrders.length, fixed, issuesCount: issues.length });
    
    return { total: uniqueOrders.length, fixed, issues };
  } catch (error) {
    Logger.error('Batch order compensation failed', { error: error.message });
    return { total: 0, fixed: 0, issues: [error.message] };
  }
}

module.exports = {
  compensateOrder,
  batchCompensateOrders
};



