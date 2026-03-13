// 默认案例文件（新用户首次登录可见）
const { getPool } = require('./db');
const { getAssetById } = require('./asset');

/**
 * 获取所有案例资产 ID（按 sort_order）
 */
async function listCaseAssetIds() {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT asset_id FROM default_case_assets ORDER BY sort_order ASC, id ASC'
  );
  return rows.map((r) => r.asset_id);
}

/**
 * 获取案例资产列表（含资产详情，供前端展示）
 */
async function listCaseAssets() {
  const ids = await listCaseAssetIds();
  if (ids.length === 0) return [];
  const assets = [];
  for (const id of ids) {
    const asset = await getAssetById(id);
    if (asset) assets.push(asset);
  }
  return assets;
}

/**
 * 添加案例资产
 */
async function addCaseAsset(assetId) {
  const pool = getPool();
  const [maxOrder] = await pool.execute(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM default_case_assets'
  );
  const sortOrder = maxOrder[0]?.next_order ?? 1;
  await pool.execute(
    'INSERT INTO default_case_assets (asset_id, sort_order) VALUES (?, ?) ON DUPLICATE KEY UPDATE sort_order = VALUES(sort_order)',
    [assetId, sortOrder]
  );
}

/**
 * 移除案例资产
 */
async function removeCaseAsset(assetId) {
  const pool = getPool();
  const [result] = await pool.execute(
    'DELETE FROM default_case_assets WHERE asset_id = ?',
    [assetId]
  );
  return result.affectedRows > 0;
}

/**
 * 判断资产是否为案例资产（用于缩略图/下载权限）
 */
async function isCaseAsset(assetId) {
  if (!assetId) return false;
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT 1 FROM default_case_assets WHERE asset_id = ? LIMIT 1',
    [assetId]
  );
  return rows.length > 0;
}

/**
 * 更新案例排序
 */
async function updateCaseAssetOrder(orderedAssetIds) {
  const pool = getPool();
  for (let i = 0; i < orderedAssetIds.length; i++) {
    await pool.execute(
      'UPDATE default_case_assets SET sort_order = ? WHERE asset_id = ?',
      [i, orderedAssetIds[i]]
    );
  }
}

/**
 * 获取用户已隐藏的案例资产 ID 列表
 */
async function listDismissedCaseAssetIds(userId) {
  if (userId === undefined || userId === null) return [];
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT asset_id FROM user_dismissed_case_assets WHERE user_id = ?',
      [userId]
    );
    return rows.map((r) => r.asset_id);
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return [];
    throw e;
  }
}

/**
 * 用户隐藏案例资产（不再显示）
 */
async function dismissCaseAssetForUser(userId, assetId) {
  if (userId === undefined || userId === null) return false;
  const pool = getPool();
  try {
    await pool.execute(
      'INSERT IGNORE INTO user_dismissed_case_assets (user_id, asset_id) VALUES (?, ?)',
      [userId, assetId]
    );
    return true;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return false;
    throw e;
  }
}

module.exports = {
  listCaseAssetIds,
  listCaseAssets,
  addCaseAsset,
  removeCaseAsset,
  isCaseAsset,
  updateCaseAssetOrder,
  listDismissedCaseAssetIds,
  dismissCaseAssetForUser
};
