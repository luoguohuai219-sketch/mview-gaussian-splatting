/**
 * 订单状态机
 * 定义订单状态的合法转换规则
 */

// 订单状态定义
const ORDER_STATUS = {
  PENDING: 0,      // 待支付
  PAID: 1,         // 已支付
  COMPLETED: 2,    // 已完成
  CANCELLED: 3,    // 已取消
  REFUNDED: 4,     // 已退款
  PROCESSING: 5,   // 处理中/打印中
  SHIPPED: 6,      // 已发货
  REFUNDING: 7     // 退款中
};

// 状态转换规则
const STATE_TRANSITIONS = {
  [ORDER_STATUS.PENDING]: [ORDER_STATUS.PAID, ORDER_STATUS.CANCELLED], // 待支付 -> 已支付/已取消
  [ORDER_STATUS.PAID]: [ORDER_STATUS.COMPLETED, ORDER_STATUS.PROCESSING, ORDER_STATUS.REFUNDED, ORDER_STATUS.REFUNDING], // 已支付 -> 已完成/处理中/已退款/退款中
  [ORDER_STATUS.PROCESSING]: [ORDER_STATUS.COMPLETED, ORDER_STATUS.SHIPPED], // 处理中 -> 已完成/已发货
  [ORDER_STATUS.SHIPPED]: [ORDER_STATUS.COMPLETED, ORDER_STATUS.REFUNDING], // 已发货 -> 已完成/退款中
  [ORDER_STATUS.REFUNDING]: [ORDER_STATUS.REFUNDED, ORDER_STATUS.PAID], // 退款中 -> 已退款/已支付（拒绝退款）
  [ORDER_STATUS.COMPLETED]: [ORDER_STATUS.REFUNDING], // 已完成 -> 退款中
  [ORDER_STATUS.CANCELLED]: [], // 已取消（终态）
  [ORDER_STATUS.REFUNDED]: [] // 已退款（终态）
};

/**
 * 验证状态转换是否合法
 * @param {Number} currentStatus - 当前状态
 * @param {Number} newStatus - 新状态
 * @returns {Object} {valid: boolean, message?: string}
 */
function validateStateTransition(currentStatus, newStatus) {
  // 相同状态转换（允许，幂等操作）
  if (currentStatus === newStatus) {
    return { valid: true };
  }
  
  // 检查是否在允许的转换列表中
  const allowedTransitions = STATE_TRANSITIONS[currentStatus] || [];
  
  if (!allowedTransitions.includes(newStatus)) {
    return {
      valid: false,
      message: `不允许从状态 ${getStatusName(currentStatus)} 转换到 ${getStatusName(newStatus)}`
    };
  }
  
  return { valid: true };
}

/**
 * 获取状态名称
 * @param {Number} status - 状态码
 * @returns {String} 状态名称
 */
function getStatusName(status) {
  const statusNames = {
    [ORDER_STATUS.PENDING]: '待支付',
    [ORDER_STATUS.PAID]: '已支付',
    [ORDER_STATUS.COMPLETED]: '已完成',
    [ORDER_STATUS.CANCELLED]: '已取消',
    [ORDER_STATUS.REFUNDED]: '已退款',
    [ORDER_STATUS.PROCESSING]: '处理中/打印中',
    [ORDER_STATUS.SHIPPED]: '已发货',
    [ORDER_STATUS.REFUNDING]: '退款中'
  };
  return statusNames[status] || `未知状态(${status})`;
}

/**
 * 检查订单是否可以执行某个操作
 * @param {Number} status - 订单状态
 * @param {String} action - 操作类型（pay, cancel, complete, refund）
 * @returns {boolean} 是否可以执行
 */
function canPerformAction(status, action) {
  const actionToStatus = {
    pay: ORDER_STATUS.PAID,
    cancel: ORDER_STATUS.CANCELLED,
    complete: ORDER_STATUS.COMPLETED,
    refund: ORDER_STATUS.REFUNDED
  };
  
  const targetStatus = actionToStatus[action];
  if (!targetStatus) return false;
  
  const result = validateStateTransition(status, targetStatus);
  return result.valid;
}

module.exports = {
  ORDER_STATUS,
  validateStateTransition,
  getStatusName,
  canPerformAction
};



