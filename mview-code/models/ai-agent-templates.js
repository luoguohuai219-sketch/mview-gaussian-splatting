/**
 * AI智能体模板管理模型
 * 提供模板的增删改查功能，以及基于模板创建智能体的功能
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取所有模板
 */
async function getAllTemplates(enabledOnly = false) {
  const pool = getPool();
  try {
    let sql = `SELECT * FROM ai_agent_templates`;
    const params = [];
    
    if (enabledOnly) {
      sql += ` WHERE enabled = 1`;
    }
    
    sql += ` ORDER BY usage_count DESC, created_at DESC`;
    
    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('获取模板列表失败:', error);
    throw error;
  }
}

/**
 * 根据分类获取模板
 */
async function getTemplatesByCategory(category, enabledOnly = false) {
  const pool = getPool();
  try {
    let sql = `SELECT * FROM ai_agent_templates WHERE category = ?`;
    const params = [category];
    
    if (enabledOnly) {
      sql += ` AND enabled = 1`;
    }
    
    sql += ` ORDER BY usage_count DESC, created_at DESC`;
    
    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('获取分类模板失败:', error);
    throw error;
  }
}

/**
 * 根据模板key获取模板
 */
async function getTemplateByKey(templateKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_agent_templates WHERE template_key = ?`,
      [templateKey]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取模板失败:', error);
    throw error;
  }
}

/**
 * 根据ID获取模板
 */
async function getTemplateById(templateId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_agent_templates WHERE id = ?`,
      [templateId]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取模板失败:', error);
    throw error;
  }
}

/**
 * 创建模板
 */
async function createTemplate(templateData, userId = null) {
  const pool = getPool();
  try {
    const {
      template_key,
      template_name,
      description,
      category,
      system_prompt_template,
      tools_config = [],
      llm_provider_key,
      knowledge_base_categories = [],
      temperature = 0.7,
      max_tokens = 2000,
      priority = 100,
      default_tags = [],
      metadata = {},
      variables = {},
      enabled = 1
    } = templateData;
    
    const [result] = await pool.execute(
      `INSERT INTO ai_agent_templates 
       (template_key, template_name, description, category, system_prompt_template,
        tools_config, llm_provider_key, knowledge_base_categories, temperature, max_tokens,
        priority, default_tags, metadata, variables, enabled, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        template_key,
        template_name,
        description,
        category,
        system_prompt_template,
        JSON.stringify(tools_config),
        llm_provider_key,
        JSON.stringify(knowledge_base_categories),
        temperature,
        max_tokens,
        priority,
        JSON.stringify(default_tags),
        JSON.stringify(metadata),
        JSON.stringify(variables),
        enabled,
        userId,
        userId
      ]
    );
    
    return result.insertId;
  } catch (error) {
    Logger.error('创建模板失败:', error);
    throw error;
  }
}

/**
 * 更新模板
 */
async function updateTemplate(templateId, templateData, userId = null) {
  const pool = getPool();
  try {
    const updates = [];
    const params = [];
    
    if (templateData.template_name !== undefined) {
      updates.push('template_name = ?');
      params.push(templateData.template_name);
    }
    if (templateData.description !== undefined) {
      updates.push('description = ?');
      params.push(templateData.description);
    }
    if (templateData.category !== undefined) {
      updates.push('category = ?');
      params.push(templateData.category);
    }
    if (templateData.system_prompt_template !== undefined) {
      updates.push('system_prompt_template = ?');
      params.push(templateData.system_prompt_template);
    }
    if (templateData.tools_config !== undefined) {
      updates.push('tools_config = ?');
      params.push(JSON.stringify(templateData.tools_config));
    }
    if (templateData.llm_provider_key !== undefined) {
      updates.push('llm_provider_key = ?');
      params.push(templateData.llm_provider_key);
    }
    if (templateData.knowledge_base_categories !== undefined) {
      updates.push('knowledge_base_categories = ?');
      params.push(JSON.stringify(templateData.knowledge_base_categories));
    }
    if (templateData.temperature !== undefined) {
      updates.push('temperature = ?');
      params.push(templateData.temperature);
    }
    if (templateData.max_tokens !== undefined) {
      updates.push('max_tokens = ?');
      params.push(templateData.max_tokens);
    }
    if (templateData.priority !== undefined) {
      updates.push('priority = ?');
      params.push(templateData.priority);
    }
    if (templateData.default_tags !== undefined) {
      updates.push('default_tags = ?');
      params.push(JSON.stringify(templateData.default_tags));
    }
    if (templateData.metadata !== undefined) {
      updates.push('metadata = ?');
      params.push(JSON.stringify(templateData.metadata));
    }
    if (templateData.variables !== undefined) {
      updates.push('variables = ?');
      params.push(JSON.stringify(templateData.variables));
    }
    if (templateData.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(templateData.enabled);
    }
    
    if (updates.length === 0) {
      return false;
    }
    
    updates.push('updated_by = ?');
    params.push(userId);
    params.push(templateId);
    
    const [result] = await pool.execute(
      `UPDATE ai_agent_templates 
       SET ${updates.join(', ')} 
       WHERE id = ?`,
      params
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新模板失败:', error);
    throw error;
  }
}

/**
 * 删除模板
 */
async function deleteTemplate(templateId, userId = null) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `DELETE FROM ai_agent_templates WHERE id = ?`,
      [templateId]
    );
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除模板失败:', error);
    throw error;
  }
}

/**
 * 增加模板使用次数
 */
async function incrementTemplateUsage(templateId) {
  const pool = getPool();
  try {
    await pool.execute(
      `UPDATE ai_agent_templates SET usage_count = usage_count + 1 WHERE id = ?`,
      [templateId]
    );
  } catch (error) {
    Logger.error('更新模板使用次数失败:', error);
    // 不抛出错误，因为这不是关键操作
  }
}

/**
 * 替换模板变量
 * @param {string} template - 模板字符串
 * @param {object} variables - 变量值对象
 * @returns {string} 替换后的字符串
 */
function replaceTemplateVariables(template, variables = {}) {
  if (!template) return '';
  
  let result = template;
  
  // 替换 {{变量名}} 格式的变量
  result = result.replace(/\{\{(\w+)\}\}/g, (match, varName) => {
    return variables[varName] !== undefined ? variables[varName] : match;
  });
  
  return result;
}

/**
 * 基于模板创建智能体
 * @param {number} templateId - 模板ID
 * @param {object} agentData - 智能体数据（会覆盖模板默认值）
 * @param {number} userId - 用户ID
 * @returns {number} 创建的智能体ID
 */
async function createAgentFromTemplate(templateId, agentData = {}, userId = null) {
  const pool = getPool();
  const { createAgent } = require('./ai-agents');
  const { updateAgentTags } = require('./ai-agent-tags');
  
  try {
    // 获取模板
    const template = await getTemplateById(templateId);
    if (!template) {
      throw new Error('模板不存在');
    }
    
    // 解析模板数据
    const templateTools = template.tools_config ? JSON.parse(template.tools_config) : [];
    const templateKb = template.knowledge_base_categories ? JSON.parse(template.knowledge_base_categories) : [];
    const templateTags = template.default_tags ? JSON.parse(template.default_tags) : [];
    const templateVariables = template.variables ? JSON.parse(template.variables) : {};
    const templateMetadata = template.metadata ? JSON.parse(template.metadata) : {};
    
    // 合并变量值（从agentData中获取，如果没有则使用模板默认值）
    const variableValues = {};
    Object.keys(templateVariables).forEach(varKey => {
      const varDef = templateVariables[varKey];
      variableValues[varKey] = agentData.variables?.[varKey] || varDef.default || '';
    });
    
    // 替换系统提示词中的变量
    const systemPrompt = replaceTemplateVariables(template.system_prompt_template, variableValues);
    
    // 构建智能体数据（agentData优先级高于模板默认值）
    const finalAgentData = {
      agent_key: agentData.agent_key || `agent_${Date.now()}`,
      agent_name: agentData.agent_name || template.template_name,
      description: agentData.description || template.description || '',
      system_prompt: agentData.system_prompt || systemPrompt,
      tools_config: agentData.tools_config || templateTools,
      llm_provider_key: agentData.llm_provider_key || template.llm_provider_key,
      knowledge_base_categories: agentData.knowledge_base_categories || templateKb,
      temperature: agentData.temperature !== undefined ? agentData.temperature : template.temperature,
      max_tokens: agentData.max_tokens !== undefined ? agentData.max_tokens : template.max_tokens,
      enabled: agentData.enabled !== undefined ? agentData.enabled : 1,
      is_default: agentData.is_default || 0,
      priority: agentData.priority !== undefined ? agentData.priority : template.priority,
      metadata: {
        ...templateMetadata,
        ...(agentData.metadata || {}),
        created_from_template: templateId,
        template_key: template.template_key
      }
    };
    
    // 创建智能体
    const agentId = await createAgent(finalAgentData, userId);
    
    // 设置标签
    const finalTags = agentData.tag_ids || templateTags;
    if (finalTags && finalTags.length > 0) {
      await updateAgentTags(agentId, finalTags, userId);
    }
    
    // 增加模板使用次数
    await incrementTemplateUsage(templateId);
    
    return agentId;
  } catch (error) {
    Logger.error('基于模板创建智能体失败:', error);
    throw error;
  }
}

module.exports = {
  getAllTemplates,
  getTemplatesByCategory,
  getTemplateByKey,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  incrementTemplateUsage,
  replaceTemplateVariables,
  createAgentFromTemplate
};
