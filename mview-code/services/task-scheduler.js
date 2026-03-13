/**
 * 定时任务调度器
 * 
 * 功能：
 * 1. 统一管理所有定时任务
 * 2. 支持Cron表达式
 * 3. 任务执行日志
 * 4. 任务失败重试
 */

const Logger = require('../utils/logger');
const { getPool } = require('../models/db');

// 任务注册表
const tasks = new Map();

/**
 * 注册定时任务
 */
function registerTask(name, schedule, handler, options = {}) {
  tasks.set(name, {
    name,
    schedule, // Cron表达式或时间间隔（毫秒）
    handler,
    enabled: options.enabled !== false,
    retryCount: options.retryCount || 0,
    retryDelay: options.retryDelay || 5000,
    lastRun: null,
    nextRun: null,
    runCount: 0,
    errorCount: 0
  });
  
  Logger.info('定时任务已注册', { name, schedule });
}

/**
 * 启动任务调度器
 */
function startScheduler() {
  // 每分钟检查一次需要执行的任务
  setInterval(async () => {
    const now = new Date();
    for (const [name, task] of tasks.entries()) {
      if (!task.enabled) continue;
      
      // 简单的时间匹配（支持固定时间，如 "09:00"）
      if (typeof task.schedule === 'string' && task.schedule.includes(':')) {
        const [hour, minute] = task.schedule.split(':').map(Number);
        if (now.getHours() === hour && now.getMinutes() === minute) {
          // 避免同一分钟内重复执行
          if (task.lastRun && 
              now.getTime() - task.lastRun.getTime() < 60000) {
            continue;
          }
          await executeTask(name, task);
        }
      } else if (typeof task.schedule === 'number') {
        // 时间间隔（毫秒）
        if (!task.lastRun || 
            now.getTime() - task.lastRun.getTime() >= task.schedule) {
          await executeTask(name, task);
        }
      }
    }
  }, 60000); // 每分钟检查一次
  
  Logger.info('定时任务调度器已启动', { taskCount: tasks.size });
}

/**
 * 执行任务
 */
async function executeTask(name, task) {
  task.lastRun = new Date();
  task.runCount++;
  
  try {
    Logger.info('执行定时任务', { name });
    await task.handler();
    task.errorCount = 0; // 重置错误计数
    Logger.info('定时任务执行成功', { name });
  } catch (error) {
    task.errorCount++;
    Logger.error('定时任务执行失败', { name, error: error.message });
    
    // 重试逻辑
    if (task.retryCount > 0 && task.errorCount <= task.retryCount) {
      setTimeout(async () => {
        try {
          await task.handler();
          task.errorCount = 0;
          Logger.info('定时任务重试成功', { name });
        } catch (retryError) {
          Logger.error('定时任务重试失败', { name, error: retryError.message });
        }
      }, task.retryDelay);
    }
  }
}

/**
 * 手动触发任务
 */
async function triggerTask(name) {
  const task = tasks.get(name);
  if (!task) {
    throw new Error(`任务 ${name} 不存在`);
  }
  await executeTask(name, task);
}

/**
 * 获取任务列表
 */
function getTasks() {
  return Array.from(tasks.values()).map(t => ({
    name: t.name,
    schedule: t.schedule,
    enabled: t.enabled,
    lastRun: t.lastRun,
    runCount: t.runCount,
    errorCount: t.errorCount
  }));
}

module.exports = {
  registerTask,
  startScheduler,
  triggerTask,
  getTasks
};
