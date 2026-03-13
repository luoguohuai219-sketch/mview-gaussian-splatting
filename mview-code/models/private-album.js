/**
 * 私密相册模型
 * 支持用户(owner_type=user)与智能体(owner_type=agent)
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 按拥有者获取相册列表
 */
async function getAlbumsByOwner(ownerType, ownerId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM private_albums WHERE owner_type = ? AND owner_id = ? ORDER BY updated_at DESC',
      [ownerType, ownerId]
    );
    return rows.map(normalizeAlbum);
  } catch (error) {
    Logger.error('获取私密相册列表失败', { ownerType, ownerId, error: error.message });
    throw error;
  }
}

/**
 * 获取单本相册（含媒体列表）
 */
async function getAlbumById(albumId, ownerType, ownerId) {
  const pool = getPool();
  try {
    const [albums] = await pool.execute(
      'SELECT * FROM private_albums WHERE id = ? AND owner_type = ? AND owner_id = ?',
      [albumId, ownerType, ownerId]
    );
    if (!albums || albums.length === 0) return null;
    const album = normalizeAlbum(albums[0]);
    const [mediaRows] = await pool.execute(
      'SELECT * FROM private_album_media WHERE album_id = ? ORDER BY sort_order ASC, id ASC',
      [albumId]
    );
    album.media = (mediaRows || []).map(normalizeMedia);
    return album;
  } catch (error) {
    Logger.error('获取私密相册详情失败', { albumId, error: error.message });
    throw error;
  }
}

/**
 * 创建相册
 */
async function createAlbum(ownerType, ownerId, name) {
  const pool = getPool();
  const albumName = (name || '未命名相册').substring(0, 100);
  try {
    const [result] = await pool.execute(
      'INSERT INTO private_albums (owner_type, owner_id, name) VALUES (?, ?, ?)',
      [ownerType, ownerId, albumName]
    );
    return result.insertId;
  } catch (error) {
    Logger.error('创建私密相册失败', { ownerType, ownerId, error: error.message });
    throw error;
  }
}

/**
 * 更新相册（名称、封面）
 */
async function updateAlbum(albumId, ownerType, ownerId, data) {
  const pool = getPool();
  const updates = [];
  const values = [];
  if (data.name !== undefined) {
    updates.push('name = ?');
    values.push((data.name || '未命名相册').substring(0, 100));
  }
  if (data.coverOssKey !== undefined) {
    updates.push('cover_oss_key = ?');
    values.push(data.coverOssKey || null);
  }
  if (data.requiredHearts !== undefined) {
    const h = Math.max(0, Math.min(9999, parseInt(data.requiredHearts, 10) || 0));
    updates.push('required_hearts = ?');
    values.push(h);
  }
  if (data.purchaseMessage !== undefined) {
    updates.push('purchase_message = ?');
    values.push((data.purchaseMessage || '').trim().substring(0, 500) || null);
  }
  if (updates.length === 0) return;
  values.push(albumId, ownerType, ownerId);
  try {
    await pool.execute(
      `UPDATE private_albums SET ${updates.join(', ')} WHERE id = ? AND owner_type = ? AND owner_id = ?`,
      values
    );
  } catch (error) {
    Logger.error('更新私密相册失败', { albumId, error: error.message });
    throw error;
  }
}

/**
 * 删除相册
 */
async function deleteAlbum(albumId, ownerType, ownerId) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      'DELETE FROM private_albums WHERE id = ? AND owner_type = ? AND owner_id = ?',
      [albumId, ownerType, ownerId]
    );
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除私密相册失败', { albumId, error: error.message });
    throw error;
  }
}

/**
 * 向相册添加媒体
 */
async function addAlbumMedia(albumId, ownerType, ownerId, ossKey, mediaType = 'image', sortOrder = 0) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT id FROM private_albums WHERE id = ? AND owner_type = ? AND owner_id = ?',
      [albumId, ownerType, ownerId]
    );
    if (!rows || rows.length === 0) return null;
    const [result] = await pool.execute(
      'INSERT INTO private_album_media (album_id, oss_key, media_type, sort_order) VALUES (?, ?, ?, ?)',
      [albumId, (ossKey || '').substring(0, 500), mediaType === 'video' ? 'video' : 'image', sortOrder]
    );
    return result.insertId;
  } catch (error) {
    Logger.error('添加相册媒体失败', { albumId, error: error.message });
    throw error;
  }
}

/**
 * 从相册删除媒体
 */
async function removeAlbumMedia(mediaId, albumId, ownerType, ownerId) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      'DELETE m FROM private_album_media m INNER JOIN private_albums a ON m.album_id = a.id WHERE m.id = ? AND m.album_id = ? AND a.owner_type = ? AND a.owner_id = ?',
      [mediaId, albumId, ownerType, ownerId]
    );
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除相册媒体失败', { mediaId, albumId, error: error.message });
    throw error;
  }
}

/**
 * 更新相册内媒体顺序（按 mediaIds 数组顺序写入 sort_order 0,1,2,...）
 */
async function updateMediaOrder(albumId, ownerType, ownerId, mediaIds) {
  if (!Array.isArray(mediaIds) || mediaIds.length === 0) return;
  const pool = getPool();
  for (let i = 0; i < mediaIds.length; i++) {
    const mediaId = parseInt(mediaIds[i], 10);
    if (isNaN(mediaId)) continue;
    await pool.execute(
      'UPDATE private_album_media m INNER JOIN private_albums a ON m.album_id = a.id SET m.sort_order = ? WHERE m.id = ? AND m.album_id = ? AND a.owner_type = ? AND a.owner_id = ?',
      [i, mediaId, albumId, ownerType, ownerId]
    );
  }
}

function normalizeAlbum(row) {
  const requiredHearts = row.required_hearts != null ? Math.max(0, parseInt(row.required_hearts, 10) || 0) : 0;
  return {
    id: row.id,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    name: row.name || '未命名相册',
    coverOssKey: row.cover_oss_key || null,
    requiredHearts: Math.min(9999, requiredHearts),
    purchaseMessage: row.purchase_message != null ? String(row.purchase_message).trim() : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function normalizeMedia(row) {
  return {
    id: row.id,
    albumId: row.album_id,
    ossKey: row.oss_key,
    mediaType: row.media_type || 'image',
    sortOrder: row.sort_order,
    createdAt: row.created_at
  };
}

/**
 * 批量获取各相册首图 oss_key（用于列表展示模糊封面）
 * @param {number[]} albumIds
 * @returns {Promise<Map<number, string>>} albumId -> ossKey
 */
async function getFirstMediaOssKeyByAlbumIds(albumIds) {
  if (!Array.isArray(albumIds) || albumIds.length === 0) return new Map();
  const pool = getPool();
  const placeholders = albumIds.map(() => '?').join(',');
  try {
    const [rows] = await pool.execute(
      `SELECT m.album_id, m.oss_key FROM private_album_media m
       WHERE m.album_id IN (${placeholders}) AND NOT EXISTS (
         SELECT 1 FROM private_album_media m2 WHERE m2.album_id = m.album_id
         AND (COALESCE(m2.sort_order, 0) < COALESCE(m.sort_order, 0)
              OR (COALESCE(m2.sort_order, 0) = COALESCE(m.sort_order, 0) AND m2.id < m.id))
       )`,
      albumIds
    );
    const map = new Map();
    (rows || []).forEach((r) => {
      const aid = r.album_id != null ? Number(r.album_id) : r.album_id;
      if (aid != null) map.set(aid, r.oss_key || null);
    });
    return map;
  } catch (error) {
    Logger.error('获取相册首图失败', { albumIds, error: error.message });
    return new Map();
  }
}

/** 获取打开相册所需心意（0=免费）；若表无该列则返回 0 */
async function getRequiredHearts(ownerType, ownerId) {
  const pool = getPool();
  const table = ownerType === 'agent' ? 'ai_agents' : 'users';
  try {
    const [rows] = await pool.execute(
      `SELECT album_required_hearts FROM ${table} WHERE id = ?`,
      [ownerId]
    );
    if (!rows || rows.length === 0) return 0;
    const v = rows[0].album_required_hearts;
    return typeof v === 'number' ? Math.max(0, v) : Math.max(0, parseInt(v, 10) || 0);
  } catch (e) {
    if (e.code === 'ER_BAD_FIELD_ERROR') return 0;
    throw e;
  }
}

/** 设置打开相册所需心意（仅本人/管理员）；若表无该列则忽略 */
async function setRequiredHearts(ownerType, ownerId, hearts) {
  const pool = getPool();
  const h = Math.max(0, Math.min(9999, parseInt(hearts, 10) || 0));
  const table = ownerType === 'agent' ? 'ai_agents' : 'users';
  try {
    await pool.execute(
      `UPDATE ${table} SET album_required_hearts = ? WHERE id = ?`,
      [h, ownerId]
    );
  } catch (e) {
    if (e.code === 'ER_BAD_FIELD_ERROR') return h;
    throw e;
  }
  return h;
}

/** 是否已解锁该对方的相册 */
async function hasUnlocked(viewerUserId, ownerType, ownerId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT id FROM private_album_unlocks WHERE viewer_user_id = ? AND owner_type = ? AND owner_id = ?',
      [viewerUserId, ownerType, ownerId]
    );
    return rows && rows.length > 0;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return false;
    throw e;
  }
}

/** 记录解锁（付心意后调用） */
async function createUnlock(viewerUserId, ownerType, ownerId) {
  const pool = getPool();
  await pool.execute(
    'INSERT INTO private_album_unlocks (viewer_user_id, owner_type, owner_id) VALUES (?, ?, ?)',
    [viewerUserId, ownerType, ownerId]
  );
}

/** 是否已解锁该相册（按相册） */
async function hasUnlockedAlbum(viewerUserId, albumId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT id FROM album_unlocks WHERE viewer_user_id = ? AND album_id = ?',
      [viewerUserId, albumId]
    );
    return rows && rows.length > 0;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return false;
    throw e;
  }
}

/** 记录按相册解锁（付心意后调用） */
async function createUnlockAlbum(viewerUserId, albumId) {
  const pool = getPool();
  await pool.execute(
    'INSERT INTO album_unlocks (viewer_user_id, album_id) VALUES (?, ?)',
    [viewerUserId, albumId]
  );
}

/**
 * 获取拥有者下各相册的销售统计：解锁人数、收益积分（用于「我的私密相册」展示）
 */
async function getAlbumStatsForOwner(ownerType, ownerId) {
  const pool = getPool();
  try {
    const [albums] = await pool.execute(
      'SELECT id, name FROM private_albums WHERE owner_type = ? AND owner_id = ? ORDER BY updated_at DESC',
      [ownerType, ownerId]
    );
    if (!albums || albums.length === 0) return [];
    const albumIds = albums.map(a => a.id);
    const placeholders = albumIds.map(() => '?').join(',');
    const [unlockRows] = await pool.execute(
      `SELECT album_id, COUNT(*) as cnt FROM album_unlocks WHERE album_id IN (${placeholders}) GROUP BY album_id`,
      albumIds
    );
    const unlockMap = {};
    (unlockRows || []).forEach(r => { unlockMap[r.album_id] = r.cnt || 0; });
    let revenueMap = {};
    try {
      const [revRows] = await pool.execute(
        `SELECT related_id AS album_id, SUM(points) AS total FROM points_history WHERE type = 'album_income' AND related_id IN (${placeholders}) GROUP BY related_id`,
        albumIds
      );
      (revRows || []).forEach(r => { revenueMap[r.album_id] = r.total > 0 ? r.total : 0; });
    } catch (e) {
      if (e.code !== 'ER_NO_SUCH_TABLE') Logger.warn('getAlbumStatsForOwner points_history', { error: e.message });
    }
    return albums.map(a => ({
      albumId: a.id,
      name: a.name || '未命名相册',
      unlockCount: unlockMap[a.id] || 0,
      revenuePoints: revenueMap[a.id] || 0
    }));
  } catch (error) {
    Logger.error('获取相册销售统计失败', { ownerType, ownerId, error: error.message });
    return [];
  }
}

/**
 * 获取单本相册的销售统计（解锁人数、收益积分）
 */
async function getSingleAlbumStats(albumId) {
  const pool = getPool();
  try {
    const [unlockRows] = await pool.execute('SELECT COUNT(*) AS cnt FROM album_unlocks WHERE album_id = ?', [albumId]);
    const unlockCount = (unlockRows && unlockRows[0] && unlockRows[0].cnt) ? parseInt(unlockRows[0].cnt, 10) : 0;
    let revenuePoints = 0;
    try {
      const [revRows] = await pool.execute(
        'SELECT COALESCE(SUM(points), 0) AS total FROM points_history WHERE type = ? AND related_id = ?',
        ['album_income', albumId]
      );
      revenuePoints = (revRows && revRows[0] && revRows[0].total != null) ? parseInt(revRows[0].total, 10) : 0;
    } catch (e) {
      if (e.code !== 'ER_NO_SUCH_TABLE') Logger.warn('getSingleAlbumStats points_history', { error: e.message });
    }
    return { unlockCount, revenuePoints };
  } catch (error) {
    Logger.error('获取单相册统计失败', { albumId, error: error.message });
    return { unlockCount: 0, revenuePoints: 0 };
  }
}

module.exports = {
  getAlbumsByOwner,
  getAlbumById,
  createAlbum,
  updateAlbum,
  deleteAlbum,
  addAlbumMedia,
  removeAlbumMedia,
  updateMediaOrder,
  getFirstMediaOssKeyByAlbumIds,
  getRequiredHearts,
  setRequiredHearts,
  hasUnlocked,
  createUnlock,
  hasUnlockedAlbum,
  createUnlockAlbum,
  getAlbumStatsForOwner,
  getSingleAlbumStats
};
