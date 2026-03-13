// 任务系统相关路由
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { createError, ERROR_CODES } = require('../utils/error-handler');
const Logger = require('../utils/logger');
const { getPool } = require('../models/db');
const { getTasks, getUserTaskProgress, completeTask, completeTaskByKey } = require('../models/tasks');

// 获取任务列表（增强版，包含详细进度）
router.get('/', requireAuth, async (req, res) => {
  try {
    const { type } = req.query;
    
    const tasks = await getTasks(type || null);
    const progress = await getUserTaskProgress(req.user.id, type || null);
    
    // 合并任务和进度
    const tasksWithProgress = tasks.map(task => {
      const progressItem = progress.find(p => p.id === task.id);
      return {
        ...task,
        completedCount: progressItem?.completedCount || progressItem?.completed_count || 0,
        isCompleted: progressItem?.is_completed || false,
        progressPercent: progressItem?.progress_percent || 0,
        actualProgress: progressItem?.actualProgress || (progressItem?.completedCount || progressItem?.completed_count || 0),
        canComplete: !(progressItem?.is_completed || false) && (task.max_times === 0 || (progressItem?.completedCount || progressItem?.completed_count || 0) < task.max_times)
      };
    });
    
    res.json({
      success: true,
      tasks: tasksWithProgress
    });
  } catch (error) {
    Logger.error('Get tasks error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取任务列表失败'));
  }
});

// 完成任务
router.post('/complete', requireAuth, async (req, res) => {
  try {
    const { taskKey, taskId, progress } = req.body;
    
    let result;
    if (taskKey) {
      result = await completeTaskByKey(req.user.id, taskKey, progress || 1);
    } else if (taskId) {
      result = await completeTask(req.user.id, taskId, progress || 1);
    } else {
      return res.status(400).json(createError(ERROR_CODES.INVALID_REQUEST, '缺少任务标识'));
    }
    
    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    Logger.error('Complete task error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, error.message || '完成任务失败'));
  }
});

// 获取推荐任务（根据用户行为推荐）
router.get('/recommended', requireAuth, async (req, res) => {
  try {
    const pool = getPool();
    const userId = req.user.id;
    
    // 获取用户行为数据
    const [userStats] = await pool.execute(
      'SELECT storage_used, total_points_earned FROM users WHERE id = ?',
      [userId]
    );
    const user = userStats[0];
    
    // 获取用户已完成的任务
    const [completedTasks] = await pool.execute(
      'SELECT DISTINCT task_id FROM task_completions WHERE user_id = ?',
      [userId]
    );
    const completedTaskIds = completedTasks.map(t => t.task_id);
    
    // 获取所有任务
    const allTasks = await getTasks(null);
    const progress = await getUserTaskProgress(userId, null);
    
    // 推荐逻辑
    const recommended = [];
    
    // 1. 推荐未完成的成长任务（按积分奖励排序）
    const growthTasks = allTasks.filter(t => 
      t.task_type === 'growth' && 
      !completedTaskIds.includes(t.id) &&
      t.enabled
    );
    
    // 根据用户当前状态推荐
    growthTasks.forEach(task => {
      const progressItem = progress.find(p => p.id === task.id);
      const progressPercent = progressItem?.progress_percent || 0;
      
      // 如果进度超过50%，优先推荐
      if (progressPercent >= 50 && progressPercent < 100) {
        recommended.push({
          ...task,
          reason: '即将完成',
          priority: 1,
          progressPercent,
          completedCount: progressItem?.completedCount || 0
        });
      } else if (progressPercent < 50 && progressPercent > 0) {
        recommended.push({
          ...task,
          reason: '进行中',
          priority: 2,
          progressPercent,
          completedCount: progressItem?.completedCount || 0
        });
      } else {
        recommended.push({
          ...task,
          reason: '新任务',
          priority: 3,
          progressPercent: 0,
          completedCount: 0
        });
      }
    });
    
    // 2. 推荐每日任务（如果今天还没完成）
    const dailyTasks = allTasks.filter(t => 
      t.task_type === 'daily' && 
      t.enabled
    );
    
    dailyTasks.forEach(task => {
      const progressItem = progress.find(p => p.id === task.id);
      const isCompleted = progressItem?.is_completed || false;
      
      if (!isCompleted) {
        recommended.push({
          ...task,
          reason: '每日任务',
          priority: 0, // 每日任务优先级最高
          progressPercent: progressItem?.progress_percent || 0,
          completedCount: progressItem?.completedCount || 0
        });
      }
    });
    
    // 按优先级和积分奖励排序
    recommended.sort((a, b) => {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      return b.points_reward - a.points_reward;
    });
    
    res.json({
      success: true,
      recommended: recommended.slice(0, 10) // 返回前10个推荐任务
    });
  } catch (error) {
    Logger.error('Get recommended tasks error', { error: error.message, stack: error.stack });
    res.status(500).json(createError(ERROR_CODES.INTERNAL_ERROR, '获取推荐任务失败'));
  }
});

module.exports = router;

