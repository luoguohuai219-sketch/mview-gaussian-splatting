/**
 * AI功能配置数据模型
 * 管理AI功能配置（图片生成、对话、语音、视频等）
 */

const mysql = require('mysql2/promise');
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取所有功能配置
 * @returns {Promise<Array>} 功能列表
 */
async function getAllFunctionConfigs() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_function_config ORDER BY function_key'
    );
    return rows;
  } catch (error) {
    Logger.error('获取功能配置列表失败:', error);
    throw error;
  }
}

/**
 * 根据功能标识获取功能配置
 * @param {string} functionKey - 功能标识
 * @returns {Promise<Object|null>} 功能配置对象或null
 */
async function getFunctionConfig(functionKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_function_config WHERE function_key = ?',
      [functionKey]
    );
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    Logger.error('获取功能配置失败:', error);
    throw error;
  }
}

/**
 * 获取功能关联的所有模型（按优先级排序）
 * @param {string} functionKey - 功能标识
 * @returns {Promise<Array>} 模型列表
 */
async function getFunctionModels(functionKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT m.*, d.model_name, d.model_type, d.vendor, d.vendor_name, d.description
       FROM ai_function_model_mapping m
       LEFT JOIN ai_model_definition d ON m.model_key = d.model_key
       WHERE m.function_key = ? AND m.enabled = 1 AND d.enabled = 1
       ORDER BY m.priority ASC`,
      [functionKey]
    );
    return rows;
  } catch (error) {
    Logger.error('获取功能模型列表失败:', error);
    throw error;
  }
}

/**
 * 添加功能-模型关联
 * @param {string} functionKey - 功能标识
 * @param {string} modelKey - 模型标识
 * @param {number} priority - 优先级
 * @param {number} weight - 权重
 * @param {Object} extraConfig - 额外配置
 * @returns {Promise<boolean>} 是否成功
 */
async function addFunctionModel(functionKey, modelKey, priority = 100, weight = 100, extraConfig = null) {
  const pool = getPool();
  try {
    await pool.execute(
      `INSERT INTO ai_function_model_mapping 
       (function_key, model_key, priority, weight, extra_config, enabled) 
       VALUES (?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE 
       priority = VALUES(priority),
       weight = VALUES(weight),
       extra_config = VALUES(extra_config),
       enabled = 1`,
      [functionKey, modelKey, priority, weight, extraConfig ? JSON.stringify(extraConfig) : null]
    );
    return true;
  } catch (error) {
    Logger.error('添加功能-模型关联失败:', error);
    throw error;
  }
}

/**
 * 更新功能-模型关联
 * @param {string} functionKey - 功能标识
 * @param {string} modelKey - 模型标识
 * @param {Object} updateData - 更新数据 {priority, enabled, weight, extraConfig}
 * @returns {Promise<boolean>} 是否成功
 */
async function updateFunctionModel(functionKey, modelKey, updateData) {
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
    if (updateData.weight !== undefined) {
      updates.push('weight = ?');
      params.push(updateData.weight);
    }
    if (updateData.extraConfig !== undefined) {
      updates.push('extra_config = ?');
      params.push(updateData.extraConfig ? JSON.stringify(updateData.extraConfig) : null);
    }

    if (updates.length === 0) {
      return true;
    }

    params.push(functionKey, modelKey);

    await pool.execute(
      `UPDATE ai_function_model_mapping SET ${updates.join(', ')} 
       WHERE function_key = ? AND model_key = ?`,
      params
    );

    return true;
  } catch (error) {
    Logger.error('更新功能-模型关联失败:', error);
    throw error;
  }
}

/**
 * 删除功能-模型关联
 * @param {string} functionKey - 功能标识
 * @param {string} modelKey - 模型标识
 * @returns {Promise<boolean>} 是否成功
 */
async function removeFunctionModel(functionKey, modelKey) {
  const pool = getPool();
  try {
    await pool.execute(
      'DELETE FROM ai_function_model_mapping WHERE function_key = ? AND model_key = ?',
      [functionKey, modelKey]
    );
    return true;
  } catch (error) {
    Logger.error('删除功能-模型关联失败:', error);
    throw error;
  }
}

/**
 * 获取功能的最佳可用模型（按优先级，支持故障切换）
 * @param {string} functionKey - 功能标识
 * @returns {Promise<Object|null>} 模型配置或null
 */
async function getBestAvailableModel(functionKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT m.*, d.model_name, d.model_type, d.vendor, d.vendor_name, d.description
       FROM ai_function_model_mapping m
       LEFT JOIN ai_model_definition d ON m.model_key = d.model_key
       WHERE m.function_key = ? AND m.enabled = 1 AND d.enabled = 1
       ORDER BY m.priority ASC
       LIMIT 1`,
      [functionKey]
    );
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    Logger.error('获取最佳可用模型失败:', error);
    throw error;
  }
}

module.exports = {
  getAllFunctionConfigs,
  getFunctionConfig,
  getFunctionModels,
  addFunctionModel,
  updateFunctionModel,
  removeFunctionModel,
  getBestAvailableModel
};
