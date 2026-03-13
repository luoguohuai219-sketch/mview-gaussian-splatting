/**
 * 模型-供应商关联数据模型
 * 管理模型与供应商的关联关系（支持多供应商故障切换）
 */

const mysql = require('mysql2/promise');
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取模型关联的所有供应商
 * @param {string} modelKey - 模型标识
 * @returns {Promise<Array>} 供应商列表（按优先级排序）
 */
async function getModelProviders(modelKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT m.*, p.provider_name, p.provider_type, p.vendor, p.vendor_name,
              p.base_url, p.base_urls, p.api_key, p.api_keys, p.enabled as provider_enabled
       FROM ai_model_api_mapping m
       LEFT JOIN llm_provider_config p ON m.provider_key = p.provider_key
       WHERE m.model_key = ? AND m.enabled = 1
       ORDER BY m.priority ASC`,
      [modelKey]
    );
    return rows;
  } catch (error) {
    Logger.error('获取模型供应商列表失败:', error);
    throw error;
  }
}

/**
 * 获取供应商关联的所有模型
 * @param {string} providerKey - 供应商标识
 * @returns {Promise<Array>} 模型列表
 */
async function getProviderModels(providerKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT m.*, d.model_name, d.model_type, d.vendor, d.vendor_name
       FROM ai_model_api_mapping m
       LEFT JOIN ai_model_definition d ON m.model_key = d.model_key
       WHERE m.provider_key = ? AND m.enabled = 1
       ORDER BY m.priority ASC`,
      [providerKey]
    );
    return rows;
  } catch (error) {
    Logger.error('获取供应商模型列表失败:', error);
    throw error;
  }
}

/**
 * 添加模型-供应商关联
 * @param {string} modelKey - 模型标识
 * @param {string} providerKey - 供应商标识
 * @param {string} providerType - 供应商类型
 * @param {number} priority - 优先级
 * @param {Object} extraConfig - 额外配置
 * @returns {Promise<boolean>} 是否成功
 */
async function addModelProvider(modelKey, providerKey, providerType, priority = 100, extraConfig = null) {
  const pool = getPool();
  try {
    await pool.execute(
      `INSERT INTO ai_model_api_mapping 
       (model_key, provider_key, provider_type, priority, extra_config, enabled) 
       VALUES (?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE 
       priority = VALUES(priority),
       extra_config = VALUES(extra_config),
       enabled = 1`,
      [modelKey, providerKey, providerType, priority, extraConfig ? JSON.stringify(extraConfig) : null]
    );
    return true;
  } catch (error) {
    Logger.error('添加模型-供应商关联失败:', error);
    throw error;
  }
}

/**
 * 更新模型-供应商关联
 * @param {string} modelKey - 模型标识
 * @param {string} providerKey - 供应商标识
 * @param {Object} updateData - 更新数据 {priority, enabled, extraConfig}
 * @returns {Promise<boolean>} 是否成功
 */
async function updateModelProvider(modelKey, providerKey, updateData) {
  const pool = getPool();
  try {
    const updates = [];
    const params = [];

    if (updateData.priority !== undefined) {
      updates.push('priority = ?');
      params.push(updateData.priority);
    }
    if (updateData.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(updateData.enabled ? 1 : 0);
    }
    if (updateData.extraConfig !== undefined) {
      updates.push('extra_config = ?');
      params.push(updateData.extraConfig ? JSON.stringify(updateData.extraConfig) : null);
    }

    if (updates.length === 0) {
      return true;
    }

    params.push(modelKey, providerKey);

    await pool.execute(
      `UPDATE ai_model_api_mapping SET ${updates.join(', ')} 
       WHERE model_key = ? AND provider_key = ?`,
      params
    );

    return true;
  } catch (error) {
    Logger.error('更新模型-供应商关联失败:', error);
    throw error;
  }
}

/**
 * 删除模型-供应商关联
 * @param {string} modelKey - 模型标识
 * @param {string} providerKey - 供应商标识
 * @returns {Promise<boolean>} 是否成功
 */
async function removeModelProvider(modelKey, providerKey) {
  const pool = getPool();
  try {
    await pool.execute(
      'DELETE FROM ai_model_api_mapping WHERE model_key = ? AND provider_key = ?',
      [modelKey, providerKey]
    );
    return true;
  } catch (error) {
    Logger.error('删除模型-供应商关联失败:', error);
    throw error;
  }
}

/**
 * 获取模型的最佳可用供应商（按优先级，支持故障切换）
 * @param {string} modelKey - 模型标识
 * @returns {Promise<Object|null>} 供应商配置或null
 */
async function getBestAvailableProvider(modelKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT m.*, p.provider_name, p.provider_type, p.vendor, p.vendor_name,
              p.base_url, p.base_urls, p.api_key, p.api_keys, p.enabled as provider_enabled
       FROM ai_model_api_mapping m
       LEFT JOIN llm_provider_config p ON m.provider_key = p.provider_key
       WHERE m.model_key = ? AND m.enabled = 1 AND p.enabled = 1
       ORDER BY m.priority ASC
       LIMIT 1`,
      [modelKey]
    );
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    Logger.error('获取最佳可用供应商失败:', error);
    throw error;
  }
}

module.exports = {
  getModelProviders,
  getProviderModels,
  addModelProvider,
  updateModelProvider,
  removeModelProvider,
  getBestAvailableProvider
};
