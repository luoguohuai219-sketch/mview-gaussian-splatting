const { getPool } = require('./db');

/**
 * 记录用户同意
 * @param {Number} userId - 用户ID
 * @param {String} consentType - 同意类型：privacy_policy, user_agreement
 * @param {String} version - 政策版本号
 * @param {String} ipAddress - IP地址
 * @param {String} userAgent - 用户代理
 * @returns {Promise<Number>} 插入的记录ID
 */
async function recordUserConsent(userId, consentType, version, ipAddress, userAgent) {
  const pool = getPool();
  const [result] = await pool.execute(
    `INSERT INTO user_consents (user_id, consent_type, version, consented_at, ip_address, user_agent)
     VALUES (?, ?, ?, NOW(), ?, ?)`,
    [userId, consentType, version, ipAddress, userAgent]
  );
  return result.insertId;
}

/**
 * 检查用户是否已同意指定版本的政策
 * @param {Number} userId - 用户ID
 * @param {String} consentType - 同意类型：privacy_policy, user_agreement
 * @param {String} version - 政策版本号
 * @returns {Promise<Boolean>} 是否已同意
 */
async function hasUserConsented(userId, consentType, version) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT id FROM user_consents 
     WHERE user_id = ? AND consent_type = ? AND version = ?
     ORDER BY consented_at DESC LIMIT 1`,
    [userId, consentType, version]
  );
  return rows.length > 0;
}

/**
 * 获取用户最新的同意记录
 * @param {Number} userId - 用户ID
 * @param {String} consentType - 同意类型：privacy_policy, user_agreement
 * @returns {Promise<Object|null>} 同意记录
 */
async function getLatestConsent(userId, consentType) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT * FROM user_consents 
     WHERE user_id = ? AND consent_type = ?
     ORDER BY consented_at DESC LIMIT 1`,
    [userId, consentType]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 获取用户的所有同意记录
 * @param {Number} userId - 用户ID
 * @returns {Promise<Array>} 同意记录列表
 */
async function getUserConsents(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(
    `SELECT * FROM user_consents 
     WHERE user_id = ?
     ORDER BY consented_at DESC`,
    [userId]
  );
  return rows;
}

module.exports = {
  recordUserConsent,
  hasUserConsented,
  getLatestConsent,
  getUserConsents
};
