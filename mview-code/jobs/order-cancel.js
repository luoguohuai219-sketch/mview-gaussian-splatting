/**
 * 订单超时自动取消定时任务（每 5 分钟）
 */
const Logger = require('../utils/logger');

function start() {
  setInterval(async () => {
    try {
      const { cancelExpiredOrders } = require('../models/order');
      const cancelledCount = await cancelExpiredOrders();
      if (cancelledCount > 0) {
        Logger.info(`订单超时自动取消完成，已取消 ${cancelledCount} 个过期订单`);
      }
    } catch (error) {
      Logger.error('订单超时自动取消失败', { error: error.message });
    }
  }, 5 * 60 * 1000);
}

module.exports = { start };
