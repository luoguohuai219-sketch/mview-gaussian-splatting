/**
 * 自动规则引擎
 * 
 * 功能：
 * 1. 定义自动化规则（条件+动作）
 * 2. 定期检查规则条件
 * 3. 自动执行动作
 * 4. 记录执行日志
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 创建规则
 */
async function createRule(ruleData) {
  const pool = getPool();
  const {
    ruleName,
    ruleType,
    description,
    conditions, // JSON对象
    actions, // JSON对象
    targetType = 'agent',
    targetFilter = null,
    enabled = true,
    priority = 100,
    createdBy
  } = ruleData;

  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS automation_rules (
        id INT PRIMARY KEY AUTO_INCREMENT,
        rule_name VARCHAR(200) NOT NULL,
        rule_type VARCHAR(50) NOT NULL,
        description TEXT,
        conditions JSON NOT NULL,
        actions JSON NOT NULL,
        target_type ENUM('agent', 'user', 'conversation', 'system') DEFAULT 'agent',
        target_filter JSON NULL,
        enabled TINYINT(1) DEFAULT 1,
        priority INT DEFAULT 100,
        trigger_count INT DEFAULT 0,
        last_triggered_at DATETIME NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_by INT,
        INDEX idx_type (rule_type),
        INDEX idx_enabled (enabled),
        INDEX idx_priority (priority)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const [result] = await pool.execute(
      `INSERT INTO automation_rules 
       (rule_name, rule_type, description, conditions, actions, target_type, target_filter, enabled, priority, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ruleName,
        ruleType,
        description || null,
        JSON.stringify(conditions),
        JSON.stringify(actions),
        targetType,
        targetFilter ? JSON.stringify(targetFilter) : null,
        enabled ? 1 : 0,
        priority,
        createdBy
      ]
    );

    Logger.info('自动化规则已创建', { ruleId: result.insertId, ruleName });
    return result.insertId;
  } catch (error) {
    Logger.error('创建规则失败', { error: error.message, ruleData });
    throw error;
  }
}

/**
 * 检查规则条件是否满足
 */
async function checkRuleCondition(rule, target) {
  const conditions = typeof rule.conditions === 'string' 
    ? JSON.parse(rule.conditions) 
    : rule.conditions;

  for (const condition of conditions) {
    const { metric, operator, value } = condition;
    const targetValue = target[metric];

    if (targetValue === undefined || targetValue === null) {
      return false;
    }

    let result = false;
    switch (operator) {
      case '>':
        result = parseFloat(targetValue) > parseFloat(value);
        break;
      case '>=':
        result = parseFloat(targetValue) >= parseFloat(value);
        break;
      case '<':
        result = parseFloat(targetValue) < parseFloat(value);
        break;
      case '<=':
        result = parseFloat(targetValue) <= parseFloat(value);
        break;
      case '==':
        result = String(targetValue) === String(value);
        break;
      case '!=':
        result = String(targetValue) !== String(value);
        break;
      case 'in':
        result = Array.isArray(value) && value.includes(targetValue);
        break;
      case 'not_in':
        result = Array.isArray(value) && !value.includes(targetValue);
        break;
      default:
        result = false;
    }

    if (!result) {
      return false; // 任一条件不满足则返回false
    }
  }

  return true; // 所有条件都满足
}

/**
 * 执行规则动作
 */
async function executeRuleAction(rule, target) {
  const actions = typeof rule.actions === 'string' 
    ? JSON.parse(rule.actions) 
    : rule.actions;

  const results = [];

  for (const action of actions) {
    try {
      const { action: actionType, value, params = {} } = action;
      let result = null;

      switch (actionType) {
        case 'set_status':
          // 设置智能体状态
          if (rule.target_type === 'agent') {
            const { updateAgent } = require('../models/ai-agents');
            await updateAgent(target.id, { lifecycle_status: value });
            result = `智能体状态已设置为: ${value}`;
          }
          break;

        case 'set_quality_grade':
          // 设置质量等级
          if (rule.target_type === 'agent') {
            const { updateAgent } = require('../models/ai-agents');
            await updateAgent(target.id, { quality_grade: value });
            result = `质量等级已设置为: ${value}`;
          }
          break;

        case 'send_alert':
          // 发送告警
          const { checkCostAndAlert } = require('./cost-budget-manager');
          await checkCostAndAlert();
          result = '告警已发送';
          break;

        case 'archive':
          // 归档
          if (rule.target_type === 'agent') {
            const { updateAgent } = require('../models/ai-agents');
            await updateAgent(target.id, { 
              lifecycle_status: 'archived',
              archived_at: new Date()
            });
            result = '智能体已归档';
          }
          break;

        case 'pause':
          // 暂停
          if (rule.target_type === 'agent') {
            const { updateAgent } = require('../models/ai-agents');
            await updateAgent(target.id, { enabled: 0 });
            result = '智能体已暂停';
          }
          break;

        case 'log':
          // 仅记录日志
          Logger.info('规则执行', { ruleId: rule.id, target, action });
          result = '已记录日志';
          break;

        default:
          result = `未知动作类型: ${actionType}`;
      }

      results.push({ action: actionType, result, success: result !== null });
    } catch (error) {
      results.push({ action: action.action, result: error.message, success: false });
    }
  }

  return results;
}

/**
 * 执行规则检查（对所有启用的规则）
 */
async function runRuleEngine(targetType = 'agent') {
  const pool = getPool();
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS automation_rule_logs (
        id INT PRIMARY KEY AUTO_INCREMENT,
        rule_id INT NOT NULL,
        target_type VARCHAR(50) NOT NULL,
        target_id INT NOT NULL,
        trigger_reason TEXT,
        action_result TEXT,
        executed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_rule (rule_id),
        INDEX idx_target (target_type, target_id),
        INDEX idx_executed (executed_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 获取所有启用的规则（按优先级排序）
    const [rules] = await pool.execute(
      `SELECT * FROM automation_rules 
       WHERE enabled = 1 AND target_type = ?
       ORDER BY priority ASC`,
      [targetType]
    );

    if (rules.length === 0) {
      return { checked: 0, triggered: 0 };
    }

    // 获取目标列表
    let targets = [];
    if (targetType === 'agent') {
      const { getAllAgents } = require('../models/ai-agents');
      targets = await getAllAgents(false);
    }
    // 可以扩展其他target_type

    let triggeredCount = 0;

    // 对每个规则检查每个目标
    for (const rule of rules) {
      for (const target of targets) {
        try {
          // 检查条件
          const conditionMet = await checkRuleCondition(rule, target);
          
          if (conditionMet) {
            // 执行动作
            const actionResults = await executeRuleAction(rule, target);
            
            // 更新规则统计
            await pool.execute(
              `UPDATE automation_rules 
               SET trigger_count = trigger_count + 1,
                   last_triggered_at = NOW()
               WHERE id = ?`,
              [rule.id]
            );

            // 记录执行日志
            await pool.execute(
              `INSERT INTO automation_rule_logs 
               (rule_id, target_type, target_id, trigger_reason, action_result)
               VALUES (?, ?, ?, ?, ?)`,
              [
                rule.id,
                targetType,
                target.id,
                `条件满足: ${JSON.stringify(rule.conditions)}`,
                JSON.stringify(actionResults)
              ]
            );

            triggeredCount++;
            Logger.info('规则已触发', { ruleId: rule.id, ruleName: rule.rule_name, targetId: target.id });
          }
        } catch (error) {
          Logger.error('规则检查失败', { ruleId: rule.id, targetId: target.id, error: error.message });
        }
      }
    }

    return { checked: rules.length * targets.length, triggered: triggeredCount };
  } catch (error) {
    Logger.error('规则引擎执行失败', { error: error.message });
    return { checked: 0, triggered: 0 };
  }
}

/**
 * 获取规则列表
 */
async function getRules(options = {}) {
  const pool = getPool();
  const { enabled = null, ruleType = null, limit = 100 } = options;
  
  try {
    let sql = 'SELECT * FROM automation_rules WHERE 1=1';
    const params = [];

    if (enabled !== null) {
      sql += ' AND enabled = ?';
      params.push(enabled ? 1 : 0);
    }
    if (ruleType) {
      sql += ' AND rule_type = ?';
      params.push(ruleType);
    }

    sql += ' ORDER BY priority ASC, created_at DESC LIMIT ?';
    params.push(limit);

    const [rows] = await pool.execute(sql, params);
    
    return rows.map(row => ({
      ...row,
      conditions: row.conditions ? JSON.parse(row.conditions) : [],
      actions: row.actions ? JSON.parse(row.actions) : [],
      targetFilter: row.target_filter ? JSON.parse(row.target_filter) : null,
      enabled: row.enabled === 1
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取规则列表失败', { error: error.message });
    return [];
  }
}

module.exports = {
  createRule,
  checkRuleCondition,
  executeRuleAction,
  runRuleEngine,
  getRules
};
