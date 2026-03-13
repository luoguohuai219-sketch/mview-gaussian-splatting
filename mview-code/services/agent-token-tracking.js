/**
 * 智能体 Token 消耗追踪服务
 * 
 * 功能：
 * 1. 记录每次对话的 token 消耗
 * 2. 计算每个智能体的日/周/月成本
 * 3. 成本异常预警
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// 模型定价（元/1000 tokens）
// 注意：这是估算值，实际价格可能变化
const MODEL_PRICING = {
  // 阿里云千问
  'qwen-plus-latest': { input: 0.012, output: 0.012 },
  'qwen-plus': { input: 0.012, output: 0.012 },
  'qwen-turbo': { input: 0.003, output: 0.003 },
  // 火山引擎豆包
  'doubao-seed-1-8-251228': { input: 0.001, output: 0.001 },
  'doubao-seed-2.0-lite': { input: 0.0006, output: 0.0036 }, // 2.0 Lite：0.6/3.6 元/百万 tokens
  'doubao-lite-4k': { input: 0.0005, output: 0.0005 },
  'doubao-pro-4k': { input: 0.002, output: 0.002 },
  // 默认（保守估算）
  'default': { input: 0.01, output: 0.01 }
};

/**
 * 记录 Token 消耗
 * @param {Object} usageData - 使用数据
 * @param {number} usageData.agentId - 智能体ID
 * @param {number} usageData.userId - 用户ID（可选）
 * @param {number} usageData.inputTokens - 输入token数
 * @param {number} usageData.outputTokens - 输出token数
 * @param {string} usageData.modelName - 模型名称
 * @returns {Promise<number>} 记录ID
 */
async function recordTokenUsage(usageData) {
  const pool = getPool();
  const {
    agentId,
    userId = null,
    inputTokens = 0,
    outputTokens = 0,
    modelName = 'default'
  } = usageData;

  try {
    // 计算成本
    const pricing = MODEL_PRICING[modelName] || MODEL_PRICING.default;
    const estimatedCost = (inputTokens / 1000) * pricing.input + (outputTokens / 1000) * pricing.output;

    // 插入记录
    const [result] = await pool.execute(
      `INSERT INTO agent_token_usage 
       (agent_id, user_id, input_tokens, output_tokens, model_name, estimated_cost)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [agentId, userId, inputTokens, outputTokens, modelName, estimatedCost]
    );

    return result.insertId;
  } catch (error) {
    // 如果表不存在或插入失败，记录日志但不影响主流程
    Logger.warn('记录Token消耗失败:', { agentId, userId, error: error.message });
    return null;
  }
}

/**
 * 从流式响应中提取 token 信息并记录
 * @param {Object} params - 参数
 * @param {number} params.agentId - 智能体ID
 * @param {number} params.userId - 用户ID
 * @param {string} params.modelName - 模型名称
 * @param {Object} params.usage - token使用信息（从API响应中提取）
 */
async function recordTokenUsageFromStream(params) {
  const { agentId, userId, modelName, usage } = params;

  if (!usage || (!usage.prompt_tokens && !usage.completion_tokens && !usage.total_tokens)) {
    // 如果没有token信息，尝试估算（基于消息长度）
    // 这里可以添加估算逻辑，但为了准确性，暂时跳过
    return;
  }

  const inputTokens = usage.prompt_tokens || 0;
  const outputTokens = usage.completion_tokens || 0;

  await recordTokenUsage({
    agentId,
    userId,
    inputTokens,
    outputTokens,
    modelName
  });
}

/**
 * 获取智能体的成本统计
 * @param {number} agentId - 智能体ID
 * @param {Object} options - 选项
 * @param {string} options.period - 时间周期：day/week/month
 * @param {Date} options.startDate - 开始日期
 * @param {Date} options.endDate - 结束日期
 * @returns {Object} 成本统计
 */
async function getAgentCostSummary(agentId, options = {}) {
  const pool = getPool();
  const { period = 'day', startDate = null, endDate = null } = options;

  try {
    let timeCondition = '';
    const params = [agentId];

    if (period === 'day') {
      timeCondition = 'AND DATE(created_at) = CURDATE()';
    } else if (period === 'week') {
      timeCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    } else if (period === 'month') {
      timeCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    } else if (startDate && endDate) {
      timeCondition = 'AND created_at >= ? AND created_at <= ?';
      params.push(startDate, endDate);
    }

    const [stats] = await pool.execute(`
      SELECT 
        COUNT(*) as request_count,
        SUM(input_tokens) as total_input_tokens,
        SUM(output_tokens) as total_output_tokens,
        SUM(input_tokens + output_tokens) as total_tokens,
        SUM(estimated_cost) as total_cost,
        AVG(estimated_cost) as avg_cost_per_request,
        MIN(estimated_cost) as min_cost,
        MAX(estimated_cost) as max_cost
      FROM agent_token_usage
      WHERE agent_id = ? ${timeCondition}
    `, params);

    return {
      agentId,
      period,
      requestCount: stats[0]?.request_count || 0,
      totalInputTokens: stats[0]?.total_input_tokens || 0,
      totalOutputTokens: stats[0]?.total_output_tokens || 0,
      totalTokens: stats[0]?.total_tokens || 0,
      totalCost: parseFloat(stats[0]?.total_cost || 0),
      avgCostPerRequest: parseFloat(stats[0]?.avg_cost_per_request || 0),
      minCost: parseFloat(stats[0]?.min_cost || 0),
      maxCost: parseFloat(stats[0]?.max_cost || 0)
    };
  } catch (error) {
    Logger.error('获取智能体成本统计失败:', { agentId, error: error.message });
    throw error;
  }
}

/**
 * 获取所有智能体的成本汇总
 * @param {Object} options - 选项
 * @returns {Array} 成本汇总列表
 */
async function getAllAgentsCostSummary(options = {}) {
  const pool = getPool();
  const { period = 'day', limit = 50 } = options;

  try {
    let timeCondition = '';
    if (period === 'day') {
      timeCondition = 'AND DATE(u.created_at) = CURDATE()';
    } else if (period === 'week') {
      timeCondition = 'AND u.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    } else if (period === 'month') {
      timeCondition = 'AND u.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    }

    const [stats] = await pool.execute(`
      SELECT 
        a.id as agent_id,
        a.agent_name,
        a.agent_key,
        COUNT(u.id) as request_count,
        SUM(u.input_tokens) as total_input_tokens,
        SUM(u.output_tokens) as total_output_tokens,
        SUM(u.estimated_cost) as total_cost
      FROM ai_agents a
      LEFT JOIN agent_token_usage u ON a.id = u.agent_id ${timeCondition}
      WHERE a.enabled = 1
      GROUP BY a.id, a.agent_name, a.agent_key
      HAVING total_cost > 0
      ORDER BY total_cost DESC
      LIMIT ?
    `, [limit]);

    return stats.map(s => ({
      agentId: s.agent_id,
      agentName: s.agent_name,
      agentKey: s.agent_key,
      requestCount: s.request_count || 0,
      totalInputTokens: s.total_input_tokens || 0,
      totalOutputTokens: s.total_output_tokens || 0,
      totalCost: parseFloat(s.total_cost || 0)
    }));
  } catch (error) {
    Logger.error('获取所有智能体成本汇总失败:', error);
    throw error;
  }
}

/**
 * 检查成本异常（单智能体日成本 > 阈值）
 * @param {number} threshold - 阈值（元）
 * @param {string} period - 时间周期
 * @returns {Array} 异常智能体列表
 */
async function checkCostAnomalies(threshold = 10, period = 'day') {
  const pool = getPool();
  
  try {
    let timeCondition = '';
    if (period === 'day') {
      timeCondition = 'AND DATE(created_at) = CURDATE()';
    } else if (period === 'week') {
      timeCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    } else if (period === 'month') {
      timeCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    }

    const [anomalies] = await pool.execute(`
      SELECT 
        a.id as agent_id,
        a.agent_name,
        SUM(u.estimated_cost) as total_cost,
        COUNT(u.id) as request_count
      FROM ai_agents a
      JOIN agent_token_usage u ON a.id = u.agent_id
      WHERE a.enabled = 1 ${timeCondition}
      GROUP BY a.id, a.agent_name
      HAVING total_cost > ?
      ORDER BY total_cost DESC
    `, [threshold]);

    return anomalies.map(a => ({
      agentId: a.agent_id,
      agentName: a.agent_name,
      totalCost: parseFloat(a.total_cost),
      requestCount: a.request_count
    }));
  } catch (error) {
    Logger.error('检查成本异常失败:', error);
    return [];
  }
}

module.exports = {
  recordTokenUsage,
  recordTokenUsageFromStream,
  getAgentCostSummary,
  getAllAgentsCostSummary,
  checkCostAnomalies,
  MODEL_PRICING
};
