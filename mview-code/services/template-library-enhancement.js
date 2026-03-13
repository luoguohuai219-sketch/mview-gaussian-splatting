/**
 * 模板库增强服务
 * 
 * 功能：
 * 1. 模板分类管理
 * 2. 模板搜索和筛选
 * 3. 模板使用统计
 * 4. 模板版本管理
 * 5. 模板推荐
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');
const { getAllTemplates, getTemplatesByCategory, getTemplateById } = require('../models/ai-agent-templates');

/**
 * 搜索模板
 */
async function searchTemplates(keyword, options = {}) {
  const pool = getPool();
  const {
    category = null,
    enabledOnly = true,
    limit = 50,
    offset = 0
  } = options;

  try {
    let sql = `
      SELECT * FROM ai_agent_templates
      WHERE 1=1
    `;
    const params = [];

    if (enabledOnly) {
      sql += ` AND enabled = 1`;
    }

    if (category) {
      sql += ` AND category = ?`;
      params.push(category);
    }

    if (keyword) {
      sql += ` AND (
        template_name LIKE ? OR 
        description LIKE ? OR 
        template_key LIKE ?
      )`;
      const keywordPattern = `%${keyword}%`;
      params.push(keywordPattern, keywordPattern, keywordPattern);
    }

    sql += ` ORDER BY usage_count DESC, created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('搜索模板失败', { error: error.message });
    return [];
  }
}

/**
 * 获取模板分类列表
 */
async function getTemplateCategories() {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT 
        category,
        COUNT(*) as count,
        SUM(usage_count) as total_usage
       FROM ai_agent_templates
       WHERE enabled = 1
       GROUP BY category
       ORDER BY total_usage DESC`
    );

    return rows;
  } catch (error) {
    Logger.error('获取模板分类失败', { error: error.message });
    return [];
  }
}

/**
 * 获取热门模板（按使用次数）
 */
async function getPopularTemplates(limit = 10) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_agent_templates
       WHERE enabled = 1
       ORDER BY usage_count DESC, created_at DESC
       LIMIT ?`,
      [limit]
    );

    return rows;
  } catch (error) {
    Logger.error('获取热门模板失败', { error: error.message });
    return [];
  }
}

/**
 * 增加模板使用次数
 */
async function incrementTemplateUsage(templateId) {
  const pool = getPool();
  
  try {
    await pool.execute(
      'UPDATE ai_agent_templates SET usage_count = usage_count + 1 WHERE id = ?',
      [templateId]
    );
  } catch (error) {
    Logger.error('更新模板使用次数失败', { error: error.message, templateId });
  }
}

/**
 * 基于模板创建智能体（增强版，支持变量替换）
 */
async function createAgentFromTemplate(templateId, variables = {}) {
  const pool = getPool();
  const { createAgent } = require('../models/ai-agents');
  
  try {
    const template = await getTemplateById(templateId);
    if (!template) {
      throw new Error('模板不存在');
    }

    // 替换模板变量
    let systemPrompt = template.system_prompt_template;
    const templateVars = template.variables ? JSON.parse(template.variables) : {};
    
    // 使用提供的变量或默认值
    Object.keys(templateVars).forEach(key => {
      const value = variables[key] || templateVars[key]?.default || `{{${key}}}`;
      systemPrompt = systemPrompt.replace(new RegExp(`{{${key}}}`, 'g'), value);
    });

    // 创建智能体
    const agentData = {
      agent_name: variables.agent_name || template.template_name,
      agent_key: variables.agent_key || `agent_${Date.now()}`,
      description: variables.description || template.description,
      system_prompt: systemPrompt,
      llm_provider_key: variables.llm_provider_key || template.llm_provider_key,
      temperature: variables.temperature || template.temperature,
      max_tokens: variables.max_tokens || template.max_tokens,
      priority: variables.priority || template.priority,
      enabled: 1
    };

    const agentId = await createAgent(agentData);

    // 增加模板使用次数
    await incrementTemplateUsage(templateId);

    // 记录审计日志
    try {
      const { logOperation } = require('./audit-log');
      await logOperation({
        userId: variables.userId || null,
        operationType: 'create_agent_from_template',
        targetType: 'agent',
        targetId: agentId,
        description: `从模板 ${template.template_name} 创建智能体`,
        metadata: { templateId, templateKey: template.template_key }
      });
    } catch (e) {
      // 审计日志失败不影响主流程
    }

    return agentId;
  } catch (error) {
    Logger.error('从模板创建智能体失败', { error: error.message, templateId });
    throw error;
  }
}

/**
 * 获取模板统计
 */
async function getTemplateStats() {
  const pool = getPool();
  
  try {
    const [stats] = await pool.execute(
      `SELECT 
        COUNT(*) as total_templates,
        COUNT(CASE WHEN enabled = 1 THEN 1 END) as enabled_templates,
        SUM(usage_count) as total_usage,
        AVG(usage_count) as avg_usage
       FROM ai_agent_templates`
    );

    return stats[0] || {
      totalTemplates: 0,
      enabledTemplates: 0,
      totalUsage: 0,
      avgUsage: 0
    };
  } catch (error) {
    Logger.error('获取模板统计失败', { error: error.message });
    return { totalTemplates: 0, enabledTemplates: 0, totalUsage: 0, avgUsage: 0 };
  }
}

module.exports = {
  searchTemplates,
  getTemplateCategories,
  getPopularTemplates,
  incrementTemplateUsage,
  createAgentFromTemplate,
  getTemplateStats
};
