/**
 * Tripo 3D 配置模型
 * 管理 Tripo 网页自动化账号与 API Key
 */
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取 Tripo 配置（供内部使用，返回完整配置）
 */
async function getTripoConfig() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute('SELECT * FROM tripo_config ORDER BY id DESC LIMIT 1');
    if (!rows || rows.length === 0) return null;
    const r = rows[0];
    return {
      id: r.id,
      email: r.email || null,
      password: r.password || null,
      apiKey: r.api_key || null,
      enabled: r.enabled === 1,
      useApi: r.use_api === 1,
      hunyuanEnabled: (r.hunyuan_enabled !== undefined && r.hunyuan_enabled !== null) ? r.hunyuan_enabled === 1 : false,
      hunyuanSecretId: (r.hunyuan_secret_id != null && r.hunyuan_secret_id !== '') ? r.hunyuan_secret_id : null,
      hunyuanSecretKey: (r.hunyuan_secret_key != null && r.hunyuan_secret_key !== '') ? r.hunyuan_secret_key : null,
      description: r.description
    };
  } catch (e) {
    Logger.error('getTripoConfig error', { error: e.message });
    return null;
  }
}

/**
 * 获取 Tripo 配置（供管理端展示，密码与 API Key 脱敏）
 */
async function getTripoConfigForAdmin() {
  const c = await getTripoConfig();
  if (!c) return null;
  return {
    ...c,
    password: c.password ? '********' : '',
    passwordSet: !!c.password,
    apiKey: c.apiKey ? '********' : '',
    apiKeySet: !!c.apiKey,
    hunyuanSecretId: c.hunyuanSecretId ? '********' : '',
    hunyuanSecretIdSet: !!c.hunyuanSecretId,
    hunyuanSecretKey: c.hunyuanSecretKey ? '********' : '',
    hunyuanSecretKeySet: !!c.hunyuanSecretKey
  };
}

/**
 * 更新 Tripo 配置
 * @param {Object} data - { email, password, apiKey, enabled, useApi }
 */
async function updateTripoConfig(data) {
  const pool = getPool();
  const { email, password, apiKey, enabled, useApi, hunyuanEnabled, hunyuanSecretId, hunyuanSecretKey } = data;
  const pwdVal = (password && typeof password === 'string' && password.trim() !== '' && password !== '********') ? password.trim() : null;
  const hunyuanIdVal = (hunyuanSecretId && typeof hunyuanSecretId === 'string' && hunyuanSecretId.trim() !== '' && hunyuanSecretId !== '********') ? hunyuanSecretId.trim() : null;
  const hunyuanKeyVal = (hunyuanSecretKey && typeof hunyuanSecretKey === 'string' && hunyuanSecretKey.trim() !== '' && hunyuanSecretKey !== '********') ? hunyuanSecretKey.trim() : null;
  try {
    const [rows] = await pool.execute('SELECT id FROM tripo_config ORDER BY id DESC LIMIT 1');
    if (!rows || rows.length === 0) {
      await pool.execute(
        'INSERT INTO tripo_config (email, password, api_key, enabled, use_api, hunyuan_enabled, hunyuan_secret_id, hunyuan_secret_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [email || '', pwdVal, apiKey || '', enabled ? 1 : 0, useApi ? 1 : 0, hunyuanEnabled ? 1 : 0, hunyuanIdVal, hunyuanKeyVal]
      );
    } else {
      const updates = [];
      const params = [];
      if (email !== undefined) { updates.push('email = ?'); params.push(email || ''); }
      if (pwdVal !== null) {
        updates.push('password = ?');
        params.push(pwdVal);
      }
      if (apiKey !== undefined) { updates.push('api_key = ?'); params.push(apiKey || ''); }
      // 勾选状态始终更新（enabled、hunyuanEnabled 后端必传）
      if (enabled !== undefined) { updates.push('enabled = ?'); params.push(enabled ? 1 : 0); }
      if (useApi !== undefined) { updates.push('use_api = ?'); params.push(useApi ? 1 : 0); }
      if (hunyuanEnabled !== undefined) { updates.push('hunyuan_enabled = ?'); params.push(hunyuanEnabled ? 1 : 0); }
      if (hunyuanSecretId !== undefined && hunyuanSecretId !== '********') { updates.push('hunyuan_secret_id = ?'); params.push(hunyuanIdVal); }
      if (hunyuanSecretKey !== undefined && hunyuanSecretKey !== '********') { updates.push('hunyuan_secret_key = ?'); params.push(hunyuanKeyVal); }
      if (updates.length > 0) {
        params.push(rows[0].id);
        await pool.execute(`UPDATE tripo_config SET ${updates.join(', ')} WHERE id = ?`, params);
      }
    }
    return true;
  } catch (e) {
    Logger.error('updateTripoConfig error', { error: e.message });
    throw e;
  }
}

module.exports = {
  getTripoConfig,
  getTripoConfigForAdmin,
  updateTripoConfig
};
