const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 创建背景模型
 */
async function createBackgroundModel(data) {
  const pool = getPool();
  const { name, category, description, ossKey, thumbnailUrl, createdBy } = data;
  
  Logger.debug('Creating background model', { 
    name, 
    category, 
    description: description?.substring(0, 50) || null,
    ossKey, 
    thumbnailUrl, 
    createdBy 
  });
  
  try {
    const [result] = await pool.execute(
      `INSERT INTO background_models (name, category, description, oss_key, thumbnail_url, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [name, category, description, ossKey, thumbnailUrl, createdBy]
    );
    
    Logger.info('Background model created successfully', { insertId: result.insertId });
    return result.insertId;
  } catch (error) {
    Logger.error('Failed to create background model in database', { 
      error: error.message, 
      code: error.code,
      errno: error.errno,
      sqlState: error.sqlState,
      stack: error.stack,
      data: { name, category, ossKey, thumbnailUrl, createdBy }
    });
    throw error;
  }
}

/**
 * 列出背景模型
 */
async function listBackgroundModels(filters = {}, isAdmin = false) {
  const pool = getPool();
  let query = `
    SELECT m.*, c.is_hidden as category_hidden 
    FROM background_models m
    LEFT JOIN background_model_categories c ON m.category = c.name
    WHERE 1=1
  `;
  const params = [];
  
  // 如果不是管理员，过滤掉隐藏分类的模型
  if (!isAdmin) {
    query += ' AND (c.is_hidden = 0 OR c.is_hidden IS NULL)';
  }
  
  if (filters.category) {
    query += ' AND m.category = ?';
    params.push(filters.category);
  }
  
  if (filters.status !== undefined) {
    query += ' AND m.status = ?';
    params.push(filters.status);
  }
  
  query += ' ORDER BY m.created_at DESC';
  
  const [rows] = await pool.execute(query, params);
  return rows;
}

/**
 * 根据ID获取背景模型
 */
async function getBackgroundModelById(id) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM background_models WHERE id = ?',
    [id]
  );
  
  if (rows.length === 0) {
    return null;
  }
  
  return rows[0];
}

/**
 * 更新背景模型
 */
async function updateBackgroundModel(id, data) {
  const pool = getPool();
  const fields = [];
  const values = [];
  
  if (data.name !== undefined) {
    fields.push('name = ?');
    values.push(data.name);
  }
  if (data.category !== undefined) {
    fields.push('category = ?');
    values.push(data.category);
  }
  if (data.description !== undefined) {
    fields.push('description = ?');
    values.push(data.description);
  }
  if (data.ossKey !== undefined) {
    fields.push('oss_key = ?');
    values.push(data.ossKey);
  }
  if (data.thumbnailUrl !== undefined) {
    fields.push('thumbnail_url = ?');
    values.push(data.thumbnailUrl);
  }
  if (data.status !== undefined) {
    fields.push('status = ?');
    values.push(data.status);
  }
  
  if (fields.length === 0) {
    return false;
  }
  
  values.push(id);
  const [result] = await pool.execute(
    `UPDATE background_models SET ${fields.join(', ')} WHERE id = ?`,
    values
  );
  
  return result.affectedRows > 0;
}

/**
 * 删除背景模型
 */
async function deleteBackgroundModel(id) {
  const pool = getPool();
  const [result] = await pool.execute(
    'DELETE FROM background_models WHERE id = ?',
    [id]
  );
  
  return result.affectedRows > 0;
}

/**
 * 获取背景模型分类列表
 */
async function getBackgroundModelCategories(includeHidden = false) {
  const pool = getPool();
  let query = 'SELECT name, is_hidden, sort_order FROM background_model_categories WHERE 1=1';
  const params = [];
  if (!includeHidden) {
    query += ' AND is_hidden = 0';
  }
  query += ' ORDER BY sort_order ASC, name ASC';
  const [rows] = await pool.execute(query, params);
  return rows;
}

/**
 * 创建或更新分类（upsert）
 */
async function upsertCategory(name, description = null, isHidden = false) {
  const pool = getPool();
  const [result] = await pool.execute(
    `INSERT INTO background_model_categories (name, description, is_hidden)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
     description = VALUES(description),
     is_hidden = VALUES(is_hidden)`,
    [name, description, isHidden ? 1 : 0]
  );
  return result.insertId || result.affectedRows > 0;
}

/**
 * 更新分类的可见性
 */
async function updateCategoryVisibility(name, isHidden) {
  const pool = getPool();
  const [result] = await pool.execute(
    'UPDATE background_model_categories SET is_hidden = ? WHERE name = ?',
    [isHidden ? 1 : 0, name]
  );
  return result.affectedRows > 0;
}

/**
 * 重命名分类
 */
async function renameCategory(oldName, newName) {
  const pool = getPool();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    
    // 更新分类表
    await connection.execute(
      'UPDATE background_model_categories SET name = ? WHERE name = ?',
      [newName, oldName]
    );
    
    // 更新模型表的分类字段
    await connection.execute(
      'UPDATE background_models SET category = ? WHERE category = ?',
      [newName, oldName]
    );
    
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 删除分类
 */
async function deleteCategory(name) {
  const pool = getPool();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    
    // 将使用该分类的模型的分类字段设为 NULL
    await connection.execute(
      'UPDATE background_models SET category = NULL WHERE category = ?',
      [name]
    );
    
    // 删除分类
    await connection.execute(
      'DELETE FROM background_model_categories WHERE name = ?',
      [name]
    );
    
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 更新分类排序
 */
async function reorderCategories(categoryNames) {
  const pool = getPool();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    
    // 遍历列表，更新每个分类的排序权重
    // 列表前面的权重更高（倒序存储，或者正序存储前端倒序显示）
    // 这里假设前端传来的列表是按显示顺序（从上到下）
    // 我们用 sort_order 存储权重，越大的越靠前
    const total = categoryNames.length;
    for (let i = 0; i < total; i++) {
      const name = categoryNames[i];
      const sortOrder = total - i; // 第一名权重最高
      
      // 先检查分类是否存在，不存在则创建（为了兼容旧数据）
      // 但通常前端传来的都是存在的
      await connection.execute(
        'UPDATE background_model_categories SET sort_order = ? WHERE name = ?',
        [sortOrder, name]
      );
    }
    
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  createBackgroundModel,
  listBackgroundModels,
  getBackgroundModelById,
  updateBackgroundModel,
  deleteBackgroundModel,
  getBackgroundModelCategories,
  upsertCategory,
  deleteCategory,
  updateCategoryVisibility,
  renameCategory,
  reorderCategories
};
