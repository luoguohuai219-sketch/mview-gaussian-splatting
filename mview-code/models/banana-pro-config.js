/**
 * BananaPro API配置模型
 */
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取API配置
 * @param {string} configKey - 配置键（如：'grsai'）
 * @returns {Promise<Object|null>} 配置对象或null
 */
async function getApiConfig(configKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM banana_pro_api_config WHERE config_key = ? AND enabled = 1',
      [configKey]
    );
    
    if (rows.length === 0) {
      return null;
    }
    
    const config = rows[0];
    
    // 解析JSON字段（MySQL驱动可能已自动解析）
    const result = {
      configKey: config.config_key,
      configName: config.config_name,
      apiKey: config.api_key,
      apiKeys: Array.isArray(config.api_keys) ? config.api_keys : (config.api_keys ? JSON.parse(config.api_keys) : null),
      baseUrl: config.base_url,
      baseUrls: Array.isArray(config.base_urls) ? config.base_urls : (config.base_urls ? JSON.parse(config.base_urls) : null),
      enabled: config.enabled === 1,
      description: config.description,
      createdAt: config.created_at,
      updatedAt: config.updated_at
    };
    
    return result;
  } catch (error) {
    Logger.error('获取BananaPro API配置失败:', error);
    throw error;
  }
}

/**
 * 获取所有API配置（管理员用）
 * @returns {Promise<Array>} 配置列表
 */
async function getAllApiConfigs() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM banana_pro_api_config ORDER BY created_at DESC'
    );
    
    return rows.map(row => ({
      id: row.id,
      configKey: row.config_key,
      configName: row.config_name,
      apiKey: row.api_key,
      apiKeys: Array.isArray(row.api_keys) ? row.api_keys : (row.api_keys ? JSON.parse(row.api_keys) : null),
      baseUrl: row.base_url,
      baseUrls: Array.isArray(row.base_urls) ? row.base_urls : (row.base_urls ? JSON.parse(row.base_urls) : null),
      enabled: row.enabled === 1,
      description: row.description,
      createdBy: row.created_by,
      updatedBy: row.updated_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  } catch (error) {
    // 如果是表不存在错误，返回空数组而不是抛出错误
    if (error.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('BananaPro API配置表不存在，请执行迁移脚本: sql/add_banana_pro_api_config.sql');
      return [];
    }
    Logger.error('获取所有BananaPro API配置失败:', error);
    throw error;
  }
}

/**
 * 更新API配置
 * @param {string} configKey - 配置键
 * @param {Object} configData - 配置数据
 * @param {number} updatedBy - 更新者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function updateApiConfig(configKey, configData, updatedBy) {
  const pool = getPool();
  try {
    const {
      configName,
      apiKey,
      apiKeys,
      baseUrl,
      baseUrls,
      enabled,
      description
    } = configData;
    
    // 构建更新字段
    const updateFields = [];
    const updateValues = [];
    
    if (configName !== undefined) {
      updateFields.push('config_name = ?');
      updateValues.push(configName);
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
    updateValues.push(configKey);
    
    const [result] = await pool.execute(
      `UPDATE banana_pro_api_config SET ${updateFields.join(', ')} WHERE config_key = ?`,
      updateValues
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新BananaPro API配置失败:', error);
    throw error;
  }
}

/**
 * 创建API配置
 * @param {Object} configData - 配置数据
 * @param {number} createdBy - 创建者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function createApiConfig(configData, createdBy) {
  const pool = getPool();
  try {
    const {
      configKey,
      configName,
      apiKey,
      apiKeys,
      baseUrl,
      baseUrls,
      enabled = true,
      description
    } = configData;
    
    // 检查表是否存在
    try {
      await pool.execute('SELECT 1 FROM banana_pro_api_config LIMIT 1');
    } catch (tableError) {
      if (tableError.code === 'ER_NO_SUCH_TABLE') {
        Logger.error('BananaPro API配置表不存在，请先执行SQL脚本创建表');
        throw new Error('数据库表不存在，请执行 sql/add_banana_pro_api_config_v2.sql 创建表');
      }
      throw tableError;
    }
    
    await pool.execute(
      `INSERT INTO banana_pro_api_config 
       (config_key, config_name, api_key, api_keys, base_url, base_urls, enabled, description, created_by) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        configKey,
        configName,
        apiKey || null,
        apiKeys ? JSON.stringify(apiKeys) : null,
        baseUrl || null,
        baseUrls ? JSON.stringify(baseUrls) : null,
        enabled ? 1 : 0,
        description || null,
        createdBy || null
      ]
    );
    
    return true;
  } catch (error) {
    Logger.error('创建BananaPro API配置失败:', error);
    throw error;
  }
}

module.exports = {
  getApiConfig,
  getAllApiConfigs,
  updateApiConfig,
  createApiConfig
};
