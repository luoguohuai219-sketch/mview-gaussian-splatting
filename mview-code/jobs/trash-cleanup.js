/**
 * 回收站自动清理定时任务（每 24 小时）
 */
const Logger = require('../utils/logger');
const { autoCleanTrash } = require('../routes/cloud');

function start() {
  setInterval(async () => {
    try {
      const result = await autoCleanTrash();
      if (result.cleaned > 0) {
        Logger.info(`回收站自动清理完成，已删除 ${result.cleaned} 个过期文件`);
      }
    } catch (error) {
      Logger.error('回收站自动清理失败', { error: error.message });
    }
  }, 24 * 60 * 60 * 1000);
}

module.exports = { start };
