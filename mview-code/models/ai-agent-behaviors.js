/**
 * 智能体行为管理模型
 * 管理虚拟人的行为规则、交互模式等
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取智能体的行为规则
 */
async function getAgentBehaviorRules(agentId, enabledOnly = false) {
  const pool = getPool();
  try {
    let sql = `SELECT * FROM ai_agent_behavior_rules WHERE agent_id = ?`;
    const params = [agentId];
    
    if (enabledOnly) {
      sql += ` AND enabled = 1`;
    }
    
    sql += ` ORDER BY priority ASC, id ASC`;
    
    const [rows] = await pool.execute(sql, params);
    return rows.map(row => ({
      ...row,
      rule_content: row.rule_content ? JSON.parse(row.rule_content) : {}
    }));
  } catch (error) {
    Logger.error('获取行为规则失败:', error);
    throw error;
  }
}

/**
 * 添加行为规则
 */
async function addBehaviorRule(agentId, ruleData, userId = null) {
  const pool = getPool();
  try {
    const {
      rule_type,
      rule_key,
      rule_name,
      rule_content,
      priority = 100,
      enabled = 1
    } = ruleData;
    
    const [result] = await pool.execute(
      `INSERT INTO ai_agent_behavior_rules 
       (agent_id, rule_type, rule_key, rule_name, rule_content, priority, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        agentId,
        rule_type,
        rule_key,
        rule_name,
        JSON.stringify(rule_content),
        priority,
        enabled
      ]
    );
    
    return result.insertId;
  } catch (error) {
    Logger.error('添加行为规则失败:', error);
    throw error;
  }
}

/**
 * 更新行为规则
 */
async function updateBehaviorRule(ruleId, ruleData, userId = null) {
  const pool = getPool();
  try {
    const updates = [];
    const params = [];
    
    if (ruleData.rule_name !== undefined) {
      updates.push('rule_name = ?');
      params.push(ruleData.rule_name);
    }
    if (ruleData.rule_content !== undefined) {
      updates.push('rule_content = ?');
      params.push(JSON.stringify(ruleData.rule_content));
    }
    if (ruleData.priority !== undefined) {
      updates.push('priority = ?');
      params.push(ruleData.priority);
    }
    if (ruleData.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(ruleData.enabled);
    }
    
    if (updates.length === 0) {
      return false;
    }
    
    params.push(ruleId);
    
    const [result] = await pool.execute(
      `UPDATE ai_agent_behavior_rules 
       SET ${updates.join(', ')} 
       WHERE id = ?`,
      params
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新行为规则失败:', error);
    throw error;
  }
}

/**
 * 删除行为规则
 */
async function deleteBehaviorRule(ruleId, userId = null) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `DELETE FROM ai_agent_behavior_rules WHERE id = ?`,
      [ruleId]
    );
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除行为规则失败:', error);
    throw error;
  }
}

/**
 * 获取智能体的交互模式
 */
async function getAgentInteractionModes(agentId, enabledOnly = false) {
  const pool = getPool();
  try {
    let sql = `SELECT * FROM ai_agent_interaction_modes WHERE agent_id = ?`;
    const params = [agentId];
    
    if (enabledOnly) {
      sql += ` AND enabled = 1`;
    }
    
    sql += ` ORDER BY priority ASC, id ASC`;
    
    const [rows] = await pool.execute(sql, params);
    return rows.map(row => ({
      ...row,
      mode_content: row.mode_content ? JSON.parse(row.mode_content) : {}
    }));
  } catch (error) {
    Logger.error('获取交互模式失败:', error);
    throw error;
  }
}

/**
 * 添加交互模式
 */
async function addInteractionMode(agentId, modeData, userId = null) {
  const pool = getPool();
  try {
    const {
      mode_type,
      mode_content,
      priority = 100,
      enabled = 1
    } = modeData;
    
    const [result] = await pool.execute(
      `INSERT INTO ai_agent_interaction_modes 
       (agent_id, mode_type, mode_content, priority, enabled)
       VALUES (?, ?, ?, ?, ?)`,
      [
        agentId,
        mode_type,
        JSON.stringify(mode_content),
        priority,
        enabled
      ]
    );
    
    return result.insertId;
  } catch (error) {
    Logger.error('添加交互模式失败:', error);
    throw error;
  }
}

/**
 * 更新交互模式
 */
async function updateInteractionMode(modeId, modeData, userId = null) {
  const pool = getPool();
  try {
    const updates = [];
    const params = [];
    
    if (modeData.mode_content !== undefined) {
      updates.push('mode_content = ?');
      params.push(JSON.stringify(modeData.mode_content));
    }
    if (modeData.priority !== undefined) {
      updates.push('priority = ?');
      params.push(modeData.priority);
    }
    if (modeData.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(modeData.enabled);
    }
    
    if (updates.length === 0) {
      return false;
    }
    
    params.push(modeId);
    
    const [result] = await pool.execute(
      `UPDATE ai_agent_interaction_modes 
       SET ${updates.join(', ')} 
       WHERE id = ?`,
      params
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新交互模式失败:', error);
    throw error;
  }
}

/**
 * 删除交互模式
 */
async function deleteInteractionMode(modeId, userId = null) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `DELETE FROM ai_agent_interaction_modes WHERE id = ?`,
      [modeId]
    );
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除交互模式失败:', error);
    throw error;
  }
}

/**
 * 记录行为日志
 */
async function logBehavior(agentId, behaviorData, userId = null) {
  const pool = getPool();
  try {
    const {
      interaction_type,
      behavior_data
    } = behaviorData;
    
    await pool.execute(
      `INSERT INTO ai_agent_behavior_logs 
       (agent_id, user_id, interaction_type, behavior_data)
       VALUES (?, ?, ?, ?)`,
      [
        agentId,
        userId,
        interaction_type,
        JSON.stringify(behavior_data)
      ]
    );
  } catch (error) {
    Logger.error('记录行为日志失败:', error);
    // 不抛出错误，因为日志记录不应该影响主流程
  }
}

/**
 * 获取智能体的行为统计
 */
async function getAgentBehaviorStats(agentId, startDate = null, endDate = null) {
  const pool = getPool();
  try {
    let sql = `
      SELECT 
        interaction_type,
        COUNT(*) as count,
        DATE(created_at) as date
      FROM ai_agent_behavior_logs
      WHERE agent_id = ?
    `;
    const params = [agentId];
    
    if (startDate) {
      sql += ` AND created_at >= ?`;
      params.push(startDate);
    }
    if (endDate) {
      sql += ` AND created_at <= ?`;
      params.push(endDate);
    }
    
    sql += ` GROUP BY interaction_type, DATE(created_at) ORDER BY date DESC, interaction_type`;
    
    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('获取行为统计失败:', error);
    throw error;
  }
}

module.exports = {
  getAgentBehaviorRules,
  addBehaviorRule,
  updateBehaviorRule,
  deleteBehaviorRule,
  getAgentInteractionModes,
  addInteractionMode,
  updateInteractionMode,
  deleteInteractionMode,
  logBehavior,
  getAgentBehaviorStats
};
