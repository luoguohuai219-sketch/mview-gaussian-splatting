/**
 * AI模型定义数据模型
 * 管理AI模型的基本信息（不包含API配置）
 */

const mysql = require('mysql2/promise');
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取所有模型定义
 * @param {Object} filters - 筛选条件 {vendor, model_type, enabled}
 * @returns {Promise<Array>} 模型列表
 */
async function getAllModelDefinitions(filters = {}) {
  const pool = getPool();
  try {
    let sql = 'SELECT * FROM ai_model_definition WHERE 1=1';
    const params = [];

    if (filters.vendor) {
      sql += ' AND vendor = ?';
      params.push(filters.vendor);
    }

    if (filters.model_type) {
      sql += ' AND model_type = ?';
      params.push(filters.model_type);
    }

    if (filters.enabled !== undefined) {
      sql += ' AND enabled = ?';
      params.push(filters.enabled ? 1 : 0);
    }

    sql += ' ORDER BY vendor, model_name';

    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('获取模型定义列表失败:', error);
    throw error;
  }
}

/**
 * 根据模型标识获取模型定义
 * @param {string} modelKey - 模型标识
 * @returns {Promise<Object|null>} 模型定义对象或null
 */
async function getModelDefinition(modelKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_model_definition WHERE model_key = ?',
      [modelKey]
    );
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    Logger.error('获取模型定义失败:', error);
    throw error;
  }
}

/**
 * 创建模型定义
 * @param {Object} modelData - 模型数据
 * @param {number} createdBy - 创建者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function createModelDefinition(modelData, createdBy) {
  const pool = getPool();
  try {
    const {
      modelKey,
      modelName,
      modelType,
      vendor,
      vendorName,
      description,
      enabled = true
    } = modelData;

    await pool.execute(
      `INSERT INTO ai_model_definition 
       (model_key, model_name, model_type, vendor, vendor_name, description, enabled, created_by) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [modelKey, modelName, modelType, vendor, vendorName, description || null, enabled ? 1 : 0, createdBy || null]
    );

    return true;
  } catch (error) {
    Logger.error('创建模型定义失败:', error);
    throw error;
  }
}

/**
 * 更新模型定义
 * @param {string} modelKey - 模型标识
 * @param {Object} modelData - 更新的数据
 * @param {number} updatedBy - 更新者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function updateModelDefinition(modelKey, modelData, updatedBy) {
  const pool = getPool();
  try {
    const {
      modelName,
      modelType,
      vendor,
      vendorName,
      description,
      enabled
    } = modelData;

    const updates = [];
    const params = [];

    if (modelName !== undefined) {
      updates.push('model_name = ?');
      params.push(modelName);
    }
    if (modelType !== undefined) {
      updates.push('model_type = ?');
      params.push(modelType);
    }
    if (vendor !== undefined) {
      updates.push('vendor = ?');
      params.push(vendor);
    }
    if (vendorName !== undefined) {
      updates.push('vendor_name = ?');
      params.push(vendorName);
    }
    if (description !== undefined) {
      updates.push('description = ?');
      params.push(description);
    }
    if (enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(enabled ? 1 : 0);
    }

    if (updates.length === 0) {
      return true;
    }

    updates.push('updated_by = ?');
    params.push(updatedBy || null);
    params.push(modelKey);

    await pool.execute(
      `UPDATE ai_model_definition SET ${updates.join(', ')} WHERE model_key = ?`,
      params
    );

    return true;
  } catch (error) {
    Logger.error('更新模型定义失败:', error);
    throw error;
  }
}

/**
 * 删除模型定义
 * @param {string} modelKey - 模型标识
 * @returns {Promise<boolean>} 是否成功
 */
async function deleteModelDefinition(modelKey) {
  const pool = getPool();
  try {
    await pool.execute('DELETE FROM ai_model_definition WHERE model_key = ?', [modelKey]);
    return true;
  } catch (error) {
    Logger.error('删除模型定义失败:', error);
    throw error;
  }
}

/**
 * 按厂商分组获取模型
 * @returns {Promise<Object>} 按厂商分组的模型对象
 */
async function getModelsByVendor() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_model_definition WHERE enabled = 1 
       ORDER BY vendor, 
         CASE WHEN vendor = 'google' THEN CASE model_key WHEN 'banana-pro' THEN 1 WHEN 'grsai-gemini' THEN 2 ELSE 3 END ELSE 0 END,
         model_name`
    );

    const grouped = {};
    rows.forEach(model => {
      if (!grouped[model.vendor]) {
        grouped[model.vendor] = {
          vendor: model.vendor,
          vendorName: model.vendor_name,
          models: []
        };
      }
      grouped[model.vendor].models.push(model);
    });

    return grouped;
  } catch (error) {
    Logger.error('按厂商分组获取模型失败:', error);
    throw error;
  }
}

module.exports = {
  getAllModelDefinitions,
  getModelDefinition,
  createModelDefinition,
  updateModelDefinition,
  deleteModelDefinition,
  getModelsByVendor
};
