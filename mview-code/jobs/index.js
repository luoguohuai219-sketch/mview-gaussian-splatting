/**
 * 定时任务统一启动入口
 * 仅在非测试环境启动，由 server.js 在加载时调用。
 */
const config = require('../config');
const Logger = require('../utils/logger');

function start() {
  if (config.isTest) {
    return;
  }
  require('./trash-cleanup').start();
  require('./order-cancel').start();
  require('./membership-reminder').start();
  require('./membership-auto-renew').start();
  Logger.info('定时任务已启动（回收站清理、订单取消、会员提醒、会员自动续费）');
}

module.exports = { start };
