const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 创建模型组合
 */
async function createModelComposition(data) {
  const pool = getPool();
  const { userId, assetId, name, compositionData, isDefault } = data;
  
  // 如果设置为默认组合，先取消其他默认组合
  if (isDefault) {
    await pool.execute(
      'UPDATE model_compositions SET is_default = 0 WHERE asset_id = ? AND user_id = ?',
      [assetId, userId]
    );
  }
  
  const [result] = await pool.execute(
    `INSERT INTO model_compositions (user_id, asset_id, name, composition_data, is_default)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, assetId, name, JSON.stringify(compositionData), isDefault ? 1 : 0]
  );
  
  return result.insertId;
}

/**
 * 获取资产的所有组合列表
 */
async function listCompositionsByAsset(assetId, userId = null) {
  const pool = getPool();
  let query = 'SELECT * FROM model_compositions WHERE asset_id = ?';
  const params = [assetId];
  
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }
  
  query += ' ORDER BY is_default DESC, created_at DESC';
  
  const [rows] = await pool.execute(query, params);
  
  // 解析JSON数据
  return rows.map(row => ({
    ...row,
    compositionData: typeof row.composition_data === 'string' 
      ? JSON.parse(row.composition_data) 
      : row.composition_data
  }));
}

/**
 * 获取用户的默认组合
 */
async function getDefaultComposition(assetId, userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM model_compositions WHERE asset_id = ? AND user_id = ? AND is_default = 1 LIMIT 1',
    [assetId, userId]
  );
  
  if (rows.length === 0) {
    return null;
  }
  
  const row = rows[0];
  return {
    ...row,
    compositionData: typeof row.composition_data === 'string' 
      ? JSON.parse(row.composition_data) 
      : row.composition_data
  };
}

/**
 * 根据ID获取组合
 */
async function getCompositionById(id) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM model_compositions WHERE id = ?',
    [id]
  );
  
  if (rows.length === 0) {
    return null;
  }
  
  const row = rows[0];
  return {
    ...row,
    compositionData: typeof row.composition_data === 'string' 
      ? JSON.parse(row.composition_data) 
      : row.composition_data
  };
}

/**
 * 更新模型组合
 */
async function updateModelComposition(id, data, userId) {
  const pool = getPool();
  
  // 验证所有权
  const [existing] = await pool.execute(
    'SELECT user_id FROM model_compositions WHERE id = ?',
    [id]
  );
  
  if (existing.length === 0) {
    throw new Error('组合不存在');
  }
  
  if (existing[0].user_id !== userId) {
    throw new Error('无权限修改此组合');
  }
  
  const fields = [];
  const values = [];
  
  if (data.name !== undefined) {
    fields.push('name = ?');
    values.push(data.name);
  }
  if (data.compositionData !== undefined) {
    fields.push('composition_data = ?');
    values.push(JSON.stringify(data.compositionData));
  }
  if (data.isDefault !== undefined) {
    fields.push('is_default = ?');
    values.push(data.isDefault ? 1 : 0);
    
    // 如果设置为默认，取消其他默认组合
    if (data.isDefault) {
      const [assetRow] = await pool.execute(
        'SELECT asset_id FROM model_compositions WHERE id = ?',
        [id]
      );
      if (assetRow.length > 0) {
        await pool.execute(
          'UPDATE model_compositions SET is_default = 0 WHERE asset_id = ? AND user_id = ? AND id != ?',
          [assetRow[0].asset_id, userId, id]
        );
      }
    }
  }
  
  if (fields.length === 0) {
    return false;
  }
  
  values.push(id);
  const [result] = await pool.execute(
    `UPDATE model_compositions SET ${fields.join(', ')} WHERE id = ?`,
    values
  );
  
  return result.affectedRows > 0;
}

/**
 * 删除模型组合
 */
async function deleteModelComposition(id, userId) {
  const pool = getPool();
  
  // 验证所有权
  const [existing] = await pool.execute(
    'SELECT user_id FROM model_compositions WHERE id = ?',
    [id]
  );
  
  if (existing.length === 0) {
    throw new Error('组合不存在');
  }
  
  if (existing[0].user_id !== userId) {
    throw new Error('无权限删除此组合');
  }
  
  const [result] = await pool.execute(
    'DELETE FROM model_compositions WHERE id = ?',
    [id]
  );
  
  return result.affectedRows > 0;
}

module.exports = {
  createModelComposition,
  listCompositionsByAsset,
  getDefaultComposition,
  getCompositionById,
  updateModelComposition,
  deleteModelComposition
};


