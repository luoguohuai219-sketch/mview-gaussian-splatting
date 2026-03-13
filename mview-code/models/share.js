// 资源分享数据模型
const { getPool } = require('./db');
const crypto = require('crypto');
const { encrypt, decrypt } = require('../utils/encryption');

/**
 * 生成分享令牌
 * @returns {String} 随机生成的分享令牌
 */
function generateShareToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * 创建分享
 * @param {Number} userId - 分享者用户ID
 * @param {Number} assetId - 资源ID
 * @param {Object} options - 分享选项
 * @returns {Number} 分享ID
 */
async function createShare(userId, assetId, options = {}) {
  const pool = getPool();
  const {
    shareType = 2, // 默认公开链接
    password = null,
    expiresAt = null,
    allowDownload = false,
    allowComment = false
  } = options;

  const shareToken = generateShareToken();

  console.log('createShare called with:', {
    userId,
    assetId,
    shareType,
    hasPassword: !!password,
    passwordLength: password ? password.length : 0,
    expiresAt,
    allowDownload,
    allowComment,
    shareTokenLength: shareToken.length
  });

  try {
    // 加密密码（如果提供）
    const encryptedPassword = password ? encrypt(password) : null;
    
    const [result] = await pool.execute(`
      INSERT INTO shares (
        user_id, asset_id, share_type, share_token, password,
        expires_at, allow_download, allow_comment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [userId, assetId, shareType, shareToken, encryptedPassword, expiresAt, allowDownload, allowComment]);

    console.log('createShare INSERT successful, insertId:', result.insertId);
    return result.insertId;
  } catch (error) {
    console.error('createShare database error:', {
      message: error.message,
      code: error.code,
      errno: error.errno,
      sqlState: error.sqlState,
      sqlMessage: error.sqlMessage,
      stack: error.stack
    });
    throw error;
  }
}

/**
 * 根据令牌查找分享
 * @param {String} token - 分享令牌
 * @returns {Object|null} 分享记录，不存在返回null
 */
async function findShareByToken(token) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT s.*, a.name, a.type, a.size, a.oss_key, a.thumbnail_url, a.bg_color, a.camera_view,
           u.nickname as share_user_nickname, u.avatar_url as share_user_avatar, u.referral_code as share_user_referral_code
    FROM shares s
    JOIN assets a ON s.asset_id = a.id
    JOIN users u ON s.user_id = u.id
    WHERE s.share_token = ? AND s.status = 1
  `, [token]);

  if (rows.length === 0) {
    return null;
  }

  const share = rows[0];
  
  // 检查是否过期
  if (share.expires_at && new Date(share.expires_at) < new Date()) {
    return null;
  }

  return share;
}

/**
 * 获取用户的分享列表
 * @param {Number} userId - 用户ID
 * @returns {Array} 分享列表
 */
async function listSharesByUser(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT s.*, a.name as asset_name, a.type as asset_type
    FROM shares s
    JOIN assets a ON s.asset_id = a.id
    WHERE s.user_id = ? AND s.status = 1
    ORDER BY s.created_at DESC
  `, [userId]);
  return rows;
}

/**
 * 更新分享
 * @param {Number} shareId - 分享ID
 * @param {Number} userId - 用户ID（验证权限）
 * @param {Object} updates - 更新字段
 * @returns {Boolean} 是否更新成功
 */
async function updateShare(shareId, userId, updates) {
  const pool = getPool();
  
  // 验证分享属于该用户
  const [shares] = await pool.execute(
    'SELECT id FROM shares WHERE id = ? AND user_id = ?',
    [shareId, userId]
  );
  
  if (shares.length === 0) {
    return false;
  }

  const fields = [];
  const values = [];
  
  if (updates.password !== undefined) {
    fields.push('password = ?');
    // 加密密码（如果提供）
    values.push(updates.password ? encrypt(updates.password) : null);
  }
  if (updates.expiresAt !== undefined) {
    fields.push('expires_at = ?');
    values.push(updates.expiresAt);
  }
  if (updates.allowDownload !== undefined) {
    fields.push('allow_download = ?');
    values.push(updates.allowDownload);
  }
  if (updates.allowComment !== undefined) {
    fields.push('allow_comment = ?');
    values.push(updates.allowComment);
  }
  if (updates.status !== undefined) {
    fields.push('status = ?');
    values.push(updates.status);
  }

  if (fields.length === 0) {
    return true;
  }

  values.push(shareId);
  await pool.execute(
    `UPDATE shares SET ${fields.join(', ')} WHERE id = ?`,
    values
  );

  return true;
}

/**
 * 删除分享
 * @param {Number} shareId - 分享ID
 * @param {Number} userId - 用户ID（验证权限）
 * @returns {Boolean} 是否删除成功
 */
async function deleteShare(shareId, userId) {
  return await updateShare(shareId, userId, { status: 0 });
}

/**
 * 增加查看次数
 * @param {Number} shareId - 分享ID
 * @returns {Promise}
 */
async function incrementViewCount(shareId) {
  const pool = getPool();
  await pool.execute(
    'UPDATE shares SET view_count = view_count + 1 WHERE id = ?',
    [shareId]
  );
}

/**
 * 增加下载次数
 * @param {Number} shareId - 分享ID
 * @returns {Promise}
 */
async function incrementDownloadCount(shareId) {
  const pool = getPool();
  await pool.execute(
    'UPDATE shares SET download_count = download_count + 1 WHERE id = ?',
    [shareId]
  );
}

/**
 * 验证分享密码
 * @param {String} token - 分享令牌
 * @param {String} password - 密码
 * @returns {Boolean} 密码是否正确
 */
async function verifySharePassword(token, password) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT password FROM shares WHERE share_token = ? AND status = 1',
    [token]
  );
  
  if (rows.length === 0 || !rows[0].password) {
    return false;
  }
  
  const storedPassword = rows[0].password;
  
  // 尝试解密（新格式）或直接比较（旧格式兼容）
  try {
    const decryptedPassword = decrypt(storedPassword);
    return decryptedPassword === password;
  } catch (error) {
    // 如果解密失败，可能是旧格式的明文密码（向后兼容）
    return storedPassword === password;
  }
}

module.exports = {
  generateShareToken,
  createShare,
  findShareByToken,
  listSharesByUser,
  updateShare,
  deleteShare,
  incrementViewCount,
  incrementDownloadCount,
  verifySharePassword
};

