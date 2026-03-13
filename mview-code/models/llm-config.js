/**
 * LLM服务商配置模型
 * 用于管理多个AI模型服务商的配置（OpenAI、Claude、火山引擎、百度文心、阿里通义等）
 */
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 解析 llm_provider_config 单行结果为统一格式
 */
function parseProviderConfigRow(config) {
  return {
    id: config.id,
    providerKey: config.provider_key,
    providerName: config.provider_name,
    providerType: config.provider_type,
    apiKey: config.api_key,
    apiKeys: Array.isArray(config.api_keys) ? config.api_keys : (config.api_keys ? JSON.parse(config.api_keys) : null),
    baseUrl: config.base_url,
    baseUrls: Array.isArray(config.base_urls) ? config.base_urls : (config.base_urls ? JSON.parse(config.base_urls) : null),
    modelName: config.model_name,
    modelNames: Array.isArray(config.model_names) ? config.model_names : (config.model_names ? JSON.parse(config.model_names) : null),
    extraConfig: config.extra_config ? (typeof config.extra_config === 'object' ? config.extra_config : JSON.parse(config.extra_config)) : null,
    priority: config.priority,
    enabled: config.enabled === 1,
    description: config.description,
    createdAt: config.created_at,
    updatedAt: config.updated_at
  };
}

/**
 * 获取LLM服务商配置（仅返回已启用的）
 * @param {string} providerKey - 服务商标识（如：'volcengine'、'openai'）
 * @returns {Promise<Object|null>} 配置对象或null
 */
async function getLLMProviderConfig(providerKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM llm_provider_config WHERE provider_key = ? AND enabled = 1',
      [providerKey]
    );
    
    if (rows.length === 0) {
      return null;
    }
    
    return parseProviderConfigRow(rows[0]);
  } catch (error) {
    Logger.error('获取LLM服务商配置失败:', error);
    throw error;
  }
}

/**
 * 根据 providerKey 获取配置（不限制 enabled，供管理端编辑用）
 * @param {string} providerKey - 服务商标识
 * @returns {Promise<Object|null>} 配置对象或null
 */
async function getLLMProviderConfigByKey(providerKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM llm_provider_config WHERE provider_key = ?',
      [providerKey]
    );
    if (rows.length === 0) return null;
    return parseProviderConfigRow(rows[0]);
  } catch (error) {
    Logger.error('获取LLM服务商配置失败:', error);
    throw error;
  }
}

/**
 * 获取所有启用的LLM服务商配置（按优先级排序）
 * @returns {Promise<Array>} 配置列表
 */
async function getAllEnabledLLMProviders() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM llm_provider_config WHERE enabled = 1 ORDER BY priority ASC, created_at DESC'
    );
    
    return rows.map(row => ({
      id: row.id,
      providerKey: row.provider_key,
      providerName: row.provider_name,
      providerType: row.provider_type,
      apiKey: row.api_key,
      apiKeys: Array.isArray(row.api_keys) ? row.api_keys : (row.api_keys ? JSON.parse(row.api_keys) : null),
      baseUrl: row.base_url,
      baseUrls: Array.isArray(row.base_urls) ? row.base_urls : (row.base_urls ? JSON.parse(row.base_urls) : null),
      modelName: row.model_name,
      modelNames: Array.isArray(row.model_names) ? row.model_names : (row.model_names ? JSON.parse(row.model_names) : null),
      extraConfig: row.extra_config ? (typeof row.extra_config === 'object' ? row.extra_config : JSON.parse(row.extra_config)) : null,
      priority: row.priority,
      enabled: row.enabled === 1,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('LLM服务商配置表不存在，请执行迁移脚本: sql/add_llm_provider_config.sql');
      return [];
    }
    Logger.error('获取所有LLM服务商配置失败:', error);
    throw error;
  }
}

/**
 * 获取所有LLM服务商配置（管理员用，包括禁用的）
 * @returns {Promise<Array>} 配置列表
 */
async function getAllLLMProviders() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM llm_provider_config ORDER BY priority ASC, created_at DESC'
    );
    
    return rows.map(row => ({
      id: row.id,
      providerKey: row.provider_key,
      providerName: row.provider_name,
      providerType: row.provider_type,
      apiKey: row.api_key,
      apiKeys: Array.isArray(row.api_keys) ? row.api_keys : (row.api_keys ? JSON.parse(row.api_keys) : null),
      baseUrl: row.base_url,
      baseUrls: Array.isArray(row.base_urls) ? row.base_urls : (row.base_urls ? JSON.parse(row.base_urls) : null),
      modelName: row.model_name,
      modelNames: Array.isArray(row.model_names) ? row.model_names : (row.model_names ? JSON.parse(row.model_names) : null),
      extraConfig: row.extra_config ? (typeof row.extra_config === 'object' ? row.extra_config : JSON.parse(row.extra_config)) : null,
      priority: row.priority,
      enabled: row.enabled === 1,
      description: row.description,
      createdBy: row.created_by,
      updatedBy: row.updated_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('LLM服务商配置表不存在，请执行迁移脚本: sql/add_llm_provider_config.sql');
      return [];
    }
    Logger.error('获取所有LLM服务商配置失败:', error);
    throw error;
  }
}

/**
 * 更新LLM服务商配置
 * @param {string} providerKey - 服务商标识
 * @param {Object} configData - 配置数据
 * @param {number} updatedBy - 更新者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function updateLLMProviderConfig(providerKey, configData, updatedBy) {
  const pool = getPool();
  try {
    const {
      providerName,
      providerType,
      apiKey,
      apiKeys,
      baseUrl,
      baseUrls,
      modelName,
      modelNames,
      extraConfig,
      priority,
      enabled,
      description
    } = configData;
    
    // 构建更新字段
    const updateFields = [];
    const updateValues = [];
    
    if (providerName !== undefined) {
      updateFields.push('provider_name = ?');
      updateValues.push(providerName);
    }
    if (providerType !== undefined) {
      updateFields.push('provider_type = ?');
      updateValues.push(providerType);
    }
    if (apiKey !== undefined) {
      updateFields.push('api_key = ?');
      updateValues.push(apiKey);
    }
    if (apiKeys !== undefined) {
      updateFields.push('api_keys = ?');
      updateValues.push(JSON.stringify(apiKeys));
    }
    if (baseUrl !== undefined) {
      updateFields.push('base_url = ?');
      updateValues.push(baseUrl);
    }
    if (baseUrls !== undefined) {
      updateFields.push('base_urls = ?');
      updateValues.push(JSON.stringify(baseUrls));
    }
    if (modelName !== undefined) {
      updateFields.push('model_name = ?');
      updateValues.push(modelName);
    }
    if (modelNames !== undefined) {
      updateFields.push('model_names = ?');
      updateValues.push(JSON.stringify(modelNames));
    }
    if (extraConfig !== undefined) {
      updateFields.push('extra_config = ?');
      updateValues.push(JSON.stringify(extraConfig));
    }
    if (priority !== undefined) {
      updateFields.push('priority = ?');
      updateValues.push(priority);
    }
    if (enabled !== undefined) {
      updateFields.push('enabled = ?');
      updateValues.push(enabled ? 1 : 0);
    }
    if (description !== undefined) {
      updateFields.push('description = ?');
      updateValues.push(description);
    }
    
    if (updateFields.length === 0) {
      return false;
    }
    
    updateFields.push('updated_by = ?');
    updateValues.push(updatedBy);
    updateValues.push(providerKey);
    
    const [result] = await pool.execute(
      `UPDATE llm_provider_config SET ${updateFields.join(', ')} WHERE provider_key = ?`,
      updateValues
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新LLM服务商配置失败:', error);
    throw error;
  }
}

/**
 * 创建LLM服务商配置
 * @param {Object} configData - 配置数据
 * @param {number} createdBy - 创建者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function createLLMProviderConfig(configData, createdBy) {
  const pool = getPool();
  try {
    const {
      providerKey,
      providerName,
      providerType,
      apiKey,
      apiKeys,
      baseUrl,
      baseUrls,
      modelName,
      modelNames,
      extraConfig,
      priority = 100,
      enabled = true,
      description
    } = configData;
    
    // 检查表是否存在
    try {
      await pool.execute('SELECT 1 FROM llm_provider_config LIMIT 1');
    } catch (tableError) {
      if (tableError.code === 'ER_NO_SUCH_TABLE') {
        Logger.error('LLM服务商配置表不存在，请先执行SQL脚本创建表');
        throw new Error('数据库表不存在，请执行 sql/add_llm_provider_config.sql 创建表');
      }
      throw tableError;
    }
    
    await pool.execute(
      `INSERT INTO llm_provider_config 
       (provider_key, provider_name, provider_type, api_key, api_keys, base_url, base_urls, 
        model_name, model_names, extra_config, priority, enabled, description, created_by) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        providerKey,
        providerName,
        providerType,
        apiKey || null,
        apiKeys ? JSON.stringify(apiKeys) : null,
        baseUrl || null,
        baseUrls ? JSON.stringify(baseUrls) : null,
        modelName || null,
        modelNames ? JSON.stringify(modelNames) : null,
        extraConfig ? JSON.stringify(extraConfig) : null,
        priority,
        enabled ? 1 : 0,
        description || null,
        createdBy || null
      ]
    );
    
    return true;
  } catch (error) {
    Logger.error('创建LLM服务商配置失败:', error);
    throw error;
  }
}

/**
 * 获取最佳可用的LLM服务商（按优先级，支持故障切换）
 * @returns {Promise<Object|null>} 配置对象或null
 */
async function getBestAvailableLLMProvider() {
  const providers = await getAllEnabledLLMProviders();
  if (providers.length === 0) {
    return null;
  }
  // 返回优先级最高的（priority最小）
  return providers[0];
}

/**
 * 获取系统默认对话供应商 key（system_config.default_chat_provider_key）
 * @returns {Promise<string|null>}
 */
async function getDefaultChatProviderKey() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT config_value FROM system_config WHERE config_key = ? AND config_value IS NOT NULL AND config_value != \'\'',
      ['default_chat_provider_key']
    );
    return rows[0] ? String(rows[0].config_value).trim() : null;
  } catch (e) {
    return null;
  }
}

/**
 * 设置系统默认对话供应商 key
 * @param {string|null} providerKey
 * @returns {Promise<boolean>}
 */
async function setDefaultChatProviderKey(providerKey) {
  const pool = getPool();
  try {
    await pool.execute(
      'INSERT INTO system_config (config_key, config_value, description) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)',
      ['default_chat_provider_key', providerKey || null, '系统默认对话供应商（llm_provider_config.provider_key）']
    );
    return true;
  } catch (e) {
    Logger.warn('setDefaultChatProviderKey 失败（可能未执行 sql/add_system_config.sql）', e.message);
    return false;
  }
}

/**
 * 获取系统默认对话供应商（优先使用 system_config，否则按优先级取第一个已启用）
 * @returns {Promise<Object|null>}
 */
async function getDefaultChatProvider() {
  const key = await getDefaultChatProviderKey();
  if (key) {
    const provider = await getLLMProviderConfig(key);
    if (provider && provider.enabled) return provider;
  }
  return getBestAvailableLLMProvider();
}

module.exports = {
  getLLMProviderConfig,
  getLLMProviderConfigByKey,
  getAllEnabledLLMProviders,
  getAllLLMProviders,
  updateLLMProviderConfig,
  createLLMProviderConfig,
  getBestAvailableLLMProvider,
  getDefaultChatProviderKey,
  setDefaultChatProviderKey,
  getDefaultChatProvider
};
