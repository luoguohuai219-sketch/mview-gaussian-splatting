const { getPool } = require('./db');

async function createAsset({
  userId,
  name,
  type,
  size,
  ossKey,
  thumbnailUrl,
  processingStatus = 0,
  processingSource = 0,
  processingNotes = null,
  processingUpdatedBy = null,
  orderNo = null,
  isOrderSource = 0
}) {
  const pool = getPool();
  const [result] = await pool.execute(
    `INSERT INTO assets 
      (user_id, name, type, size, oss_key, thumbnail_url, processing_status, processing_source, processing_notes, processed_at, processing_updated_at, last_processed_by, order_no, is_order_source)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      userId,
      name,
      type,
      size,
      ossKey,
      thumbnailUrl || null,
      processingStatus,
      processingSource,
      processingNotes || null,
      processingStatus === 3 ? new Date() : null,
      (processingStatus !== 0 || processingSource !== 0 || processingNotes) ? new Date() : null,
      processingUpdatedBy || null,
      orderNo,
      isOrderSource
    ]
  );
  return result.insertId;
}

async function listAssetsByUser(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT 
       id,
       name,
       type,
       size,
       oss_key AS ossKey,
       thumbnail_url AS thumbnailUrl,
       local_missing AS localMissing,
       processing_status AS processingStatus,
       processing_source AS processingSource,
       processing_notes AS processingNotes,
       processing_updated_at AS processingUpdatedAt,
       last_processed_by AS processingUpdatedBy,
       processed_at AS processedAt,
       bg_color AS bgColor,
       camera_view AS cameraView,
       composition_data AS compositionData,
       order_no AS orderNo,
       is_order_source AS isOrderSource,
       created_at AS createdAt
     FROM assets 
     WHERE user_id=? AND (is_order_source = 0 OR is_order_source = 2 OR is_order_source IS NULL)
     ORDER BY is_order_source DESC, created_at DESC`,
    [userId]
  );
  return rows;
}

/**
 * 根据ID获取资产
 * @param {Number} assetId - 资产ID
 * @returns {Object|null} 资产信息
 */
async function getAssetById(assetId) {
  if (!assetId) {
    return null;
  }
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT 
       id,
       name,
       type,
       size,
       oss_key,
       oss_key AS ossKey,
       thumbnail_url AS thumbnailUrl,
       local_missing AS localMissing,
       processing_status AS processingStatus,
       processing_source AS processingSource,
       processing_notes AS processingNotes,
       processing_updated_at AS processingUpdatedAt,
       last_processed_by AS processingUpdatedBy,
       processed_at AS processedAt,
       bg_color AS bgColor,
       camera_view AS cameraView,
       composition_data AS compositionData,
       user_id AS userId,
       created_at AS createdAt
     FROM assets 
     WHERE id = ?`,
    [assetId]
  );
  if (rows.length === 0) {
    return null;
  }
  const asset = rows[0];
  // 确保 oss_key 字段存在（兼容两种命名）
  if (!asset.oss_key && asset.ossKey) {
    asset.oss_key = asset.ossKey;
  }
  return asset;
}

async function existsByOssKey(ossKey) {
  const pool = getPool();
  const [rows] = await pool.execute('SELECT id FROM assets WHERE oss_key=? LIMIT 1', [ossKey]);
  return rows.length > 0 ? rows[0].id : null;
}

// 批量检查多个ossKey是否存在
async function existsByOssKeys(ossKeys) {
  if (!ossKeys || ossKeys.length === 0) return new Map();
  const pool = getPool();
  const placeholders = ossKeys.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT id, oss_key AS ossKey FROM assets WHERE oss_key IN (${placeholders})`,
    ossKeys
  );
  const map = new Map();
  rows.forEach(row => map.set(row.ossKey, row.id));
  return map;
}

// 批量更新local_missing状态
async function batchUpdateLocalMissing(updates) {
  if (!updates || updates.length === 0) return 0;
  const pool = getPool();
  // 使用事务批量更新
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    let affectedRows = 0;
    for (const { id, localMissing } of updates) {
      const [result] = await connection.execute(
        'UPDATE assets SET local_missing = ? WHERE id = ?',
        [localMissing, id]
      );
      affectedRows += result.affectedRows || 0;
    }
    await connection.commit();
    return affectedRows;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function listAllOssKeys() {
  const pool = getPool();
  const [rows] = await pool.execute('SELECT id, oss_key AS ossKey FROM assets');
  return rows;
}

async function deleteByIds(ids) {
  if (!ids || ids.length === 0) return 0;
  const pool = getPool();
  const [result] = await pool.query(`DELETE FROM assets WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  return result.affectedRows || 0;
}

async function updateAsset(id, fields) {
  const allowed = ['name', 'oss_key', 'local_missing', 'thumbnail_url', 'bg_color', 'camera_view', 'processing_status', 'processing_source', 'processing_notes', 'processing_updated_at', 'last_processed_by'];
  const setParts = [];
  const values = [];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(fields, key) && fields[key] !== undefined) {
      setParts.push(`${key} = ?`);
      values.push(fields[key]);
    }
  }
  if (setParts.length === 0) return 0;
  values.push(id);
  const pool = getPool();
  const [result] = await pool.execute(`UPDATE assets SET ${setParts.join(', ')} WHERE id = ?`, values);
  return result.affectedRows || 0;
}

async function updateAssetProcessing(id, { status, source, notes, updatedBy }) {
  const pool = getPool();
  const setParts = [];
  const values = [];

  let statusInt;
  if (status !== undefined && status !== null) {
    setParts.push('processing_status = ?');
    statusInt = parseInt(status, 10);
    values.push(statusInt);
    setParts.push('processed_at = ?');
    values.push(statusInt === 3 ? new Date() : null);
  }

  if (source !== undefined && source !== null) {
    setParts.push('processing_source = ?');
    values.push(parseInt(source, 10));
  }

  if (notes !== undefined) {
    setParts.push('processing_notes = ?');
    values.push(notes || null);
  }

  setParts.push('processing_updated_at = ?');
  values.push(new Date());

  if (updatedBy !== undefined) {
    setParts.push('last_processed_by = ?');
    values.push(updatedBy || null);
  }

  if (setParts.length === 0) {
    return 0;
  }

  values.push(id);
  const [result] = await pool.execute(`UPDATE assets SET ${setParts.join(', ')} WHERE id = ?`, values);
  return result.affectedRows || 0;
}

// 检查文件名是否已存在（按用户ID和文件名）
async function existsByName(userId, fileName) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT id, name, oss_key AS ossKey FROM assets WHERE user_id=? AND name=? LIMIT 1',
    [userId, fileName]
  );
  return rows.length > 0 ? rows[0] : null;
}

// 批量检查多个文件名是否已存在
async function existsByNames(userId, fileNames) {
  if (!fileNames || fileNames.length === 0) return new Map();
  const pool = getPool();
  const placeholders = fileNames.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT id, name, oss_key AS ossKey FROM assets WHERE user_id=? AND name IN (${placeholders})`,
    [userId, ...fileNames]
  );
  const map = new Map();
  rows.forEach(row => map.set(row.name, row));
  return map;
}

module.exports = { 
  createAsset, 
  listAssetsByUser, 
  getAssetById,  // 新增：根据ID获取资产
  existsByOssKey, 
  existsByOssKeys,  // 新增：批量检查
  listAllOssKeys, 
  deleteByIds, 
  updateAsset,
  batchUpdateLocalMissing,  // 新增：批量更新
  existsByName,  // 按文件名检查
  existsByNames,  // 批量按文件名检查
  updateAssetProcessing
};


