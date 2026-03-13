/**
 * 成本预算管理服务
 * 
 * 功能：
 * 1. 设置日/周/月预算上限
 * 2. 检查成本是否超预算
 * 3. 生成成本告警
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 获取预算设置
 */
async function getBudget() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT budget_type, budget_amount, alert_threshold FROM cost_budget ORDER BY budget_type'
    );
    
    const budget = {
      daily: 0,
      weekly: 0,
      monthly: 0,
      alertThreshold: 80
    };
    
    rows.forEach(row => {
      if (row.budget_type === 'daily') budget.daily = parseFloat(row.budget_amount) || 0;
      else if (row.budget_type === 'weekly') budget.weekly = parseFloat(row.budget_amount) || 0;
      else if (row.budget_type === 'monthly') budget.monthly = parseFloat(row.budget_amount) || 0;
      if (row.alert_threshold) budget.alertThreshold = row.alert_threshold;
    });
    
    return budget;
  } catch (error) {
    // 表不存在时返回默认值
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return { daily: 0, weekly: 0, monthly: 0, alertThreshold: 80 };
    }
    Logger.error('获取预算设置失败', { error: error.message });
    throw error;
  }
}

/**
 * 保存预算设置
 */
async function saveBudget(budget) {
  const pool = getPool();
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS cost_budget (
        id INT PRIMARY KEY AUTO_INCREMENT,
        budget_type ENUM('daily', 'weekly', 'monthly') NOT NULL,
        budget_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
        alert_threshold INT NOT NULL DEFAULT 80,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY unique_type (budget_type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    
    const { daily = 0, weekly = 0, monthly = 0, alertThreshold = 80 } = budget;
    
    // 使用 INSERT ... ON DUPLICATE KEY UPDATE
    await pool.execute(
      `INSERT INTO cost_budget (budget_type, budget_amount, alert_threshold) 
       VALUES ('daily', ?, ?), ('weekly', ?, ?), ('monthly', ?, ?)
       ON DUPLICATE KEY UPDATE 
         budget_amount = VALUES(budget_amount),
         alert_threshold = VALUES(alert_threshold)`,
      [daily, alertThreshold, weekly, alertThreshold, monthly, alertThreshold]
    );
    
    return true;
  } catch (error) {
    Logger.error('保存预算设置失败', { error: error.message });
    throw error;
  }
}

/**
 * 检查成本并生成告警
 */
async function checkCostAndAlert() {
  const pool = getPool();
  const { getAllAgentsCostSummary } = require('./agent-token-tracking');
  
  try {
    const budget = await getBudget();
    const alerts = [];
    
    // 检查日预算
    if (budget.daily > 0) {
      const daySummary = await getAllAgentsCostSummary({ period: 'day', limit: 1 });
      const dayCost = daySummary.reduce((sum, a) => sum + a.totalCost, 0);
      const dayUsage = (dayCost / budget.daily) * 100;
      
      if (dayUsage >= 100) {
        alerts.push({
          type: 'budget_exceeded',
          level: 'critical',
          title: '日预算已超支',
          message: `今日成本 ¥${dayCost.toFixed(2)}，已超过日预算 ¥${budget.daily.toFixed(2)}`,
          budgetType: 'daily',
          currentCost: dayCost,
          budgetAmount: budget.daily,
          usagePercentage: dayUsage
        });
      } else if (dayUsage >= budget.alertThreshold) {
        alerts.push({
          type: 'threshold_warning',
          level: 'warning',
          title: '日预算告警',
          message: `今日成本 ¥${dayCost.toFixed(2)}，已达到预算的 ${dayUsage.toFixed(1)}%`,
          budgetType: 'daily',
          currentCost: dayCost,
          budgetAmount: budget.daily,
          usagePercentage: dayUsage
        });
      }
    }
    
    // 检查周预算
    if (budget.weekly > 0) {
      const weekSummary = await getAllAgentsCostSummary({ period: 'week', limit: 1 });
      const weekCost = weekSummary.reduce((sum, a) => sum + a.totalCost, 0);
      const weekUsage = (weekCost / budget.weekly) * 100;
      
      if (weekUsage >= 100) {
        alerts.push({
          type: 'budget_exceeded',
          level: 'critical',
          title: '周预算已超支',
          message: `本周成本 ¥${weekCost.toFixed(2)}，已超过周预算 ¥${budget.weekly.toFixed(2)}`,
          budgetType: 'weekly',
          currentCost: weekCost,
          budgetAmount: budget.weekly,
          usagePercentage: weekUsage
        });
      } else if (weekUsage >= budget.alertThreshold) {
        alerts.push({
          type: 'threshold_warning',
          level: 'warning',
          title: '周预算告警',
          message: `本周成本 ¥${weekCost.toFixed(2)}，已达到预算的 ${weekUsage.toFixed(1)}%`,
          budgetType: 'weekly',
          currentCost: weekCost,
          budgetAmount: budget.weekly,
          usagePercentage: weekUsage
        });
      }
    }
    
    // 检查月预算
    if (budget.monthly > 0) {
      const monthSummary = await getAllAgentsCostSummary({ period: 'month', limit: 1 });
      const monthCost = monthSummary.reduce((sum, a) => sum + a.totalCost, 0);
      const monthUsage = (monthCost / budget.monthly) * 100;
      
      if (monthUsage >= 100) {
        alerts.push({
          type: 'budget_exceeded',
          level: 'critical',
          title: '月预算已超支',
          message: `本月成本 ¥${monthCost.toFixed(2)}，已超过月预算 ¥${budget.monthly.toFixed(2)}`,
          budgetType: 'monthly',
          currentCost: monthCost,
          budgetAmount: budget.monthly,
          usagePercentage: monthUsage
        });
      } else if (monthUsage >= budget.alertThreshold) {
        alerts.push({
          type: 'threshold_warning',
          level: 'warning',
          title: '月预算告警',
          message: `本月成本 ¥${monthCost.toFixed(2)}，已达到预算的 ${monthUsage.toFixed(1)}%`,
          budgetType: 'monthly',
          currentCost: monthCost,
          budgetAmount: budget.monthly,
          usagePercentage: monthUsage
        });
      }
    }
    
    // 保存告警到数据库
    if (alerts.length > 0) {
      await saveAlerts(alerts);
    }
    
    return alerts;
  } catch (error) {
    Logger.error('检查成本告警失败', { error: error.message });
    return [];
  }
}

/**
 * 保存告警到数据库
 */
async function saveAlerts(alerts) {
  const pool = getPool();
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS cost_alerts (
        id INT PRIMARY KEY AUTO_INCREMENT,
        alert_type VARCHAR(50) NOT NULL,
        alert_level ENUM('warning', 'critical') NOT NULL DEFAULT 'warning',
        title VARCHAR(200) NOT NULL,
        message TEXT,
        budget_type ENUM('daily', 'weekly', 'monthly') NULL,
        current_cost DECIMAL(10, 2) NULL,
        budget_amount DECIMAL(10, 2) NULL,
        usage_percentage DECIMAL(5, 2) NULL,
        is_read TINYINT(1) DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_created (created_at),
        INDEX idx_read (is_read)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    
    // 插入告警（只保存未读的，避免重复）
    for (const alert of alerts) {
      await pool.execute(
        `INSERT INTO cost_alerts 
         (alert_type, alert_level, title, message, budget_type, current_cost, budget_amount, usage_percentage)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          alert.type,
          alert.level,
          alert.title,
          alert.message,
          alert.budgetType || null,
          alert.currentCost || null,
          alert.budgetAmount || null,
          alert.usagePercentage || null
        ]
      );
    }
  } catch (error) {
    Logger.error('保存告警失败', { error: error.message });
  }
}

/**
 * 获取未读告警列表
 */
async function getAlerts(limit = 20) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT id, alert_type, alert_level, title, message, budget_type, 
              current_cost, budget_amount, usage_percentage, created_at
       FROM cost_alerts
       WHERE is_read = 0
       ORDER BY created_at DESC
       LIMIT ?`,
      [limit]
    );
    
    return rows.map(row => ({
      id: row.id,
      type: row.alert_type,
      level: row.alert_level,
      title: row.title,
      message: row.message,
      budgetType: row.budget_type,
      currentCost: parseFloat(row.current_cost) || 0,
      budgetAmount: parseFloat(row.budget_amount) || 0,
      usagePercentage: parseFloat(row.usage_percentage) || 0,
      createdAt: row.created_at
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取告警列表失败', { error: error.message });
    return [];
  }
}

module.exports = {
  getBudget,
  saveBudget,
  checkCostAndAlert,
  getAlerts
};
