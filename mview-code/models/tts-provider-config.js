/**
 * TTS 供应商配置（语音合成）
 * 表：tts_provider_config
 */
const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取启用的 TTS 供应商配置（按优先级取第一个）
 * @param {string} [providerKey] - 可选，指定 provider_key
 * @returns {Promise<Object|null>} { providerKey, providerName, baseUrl, appId, accessToken, cluster, defaultVoiceType, extraConfig }
 */
async function getTtsProviderConfig(providerKey = null) {
  const pool = getPool();
  try {
    let sql = 'SELECT * FROM tts_provider_config WHERE enabled = 1';
    const params = [];
    if (providerKey) {
      sql += ' AND provider_key = ?';
      params.push(providerKey);
    }
    sql += ' ORDER BY priority ASC LIMIT 1';
    const [rows] = await pool.execute(sql, params);
    if (rows.length === 0) return null;
    const row = rows[0];
    let extraConfig = {};
    if (row.extra_config) {
      try {
        extraConfig = typeof row.extra_config === 'string' ? JSON.parse(row.extra_config) : (row.extra_config || {});
      } catch (_) {}
    }
    return {
      providerKey: row.provider_key,
      providerName: row.provider_name,
      baseUrl: (row.base_url || '').replace(/\/+$/, ''),
      appId: row.app_id,
      accessToken: row.access_token,
      cluster: row.cluster || 'volcano_tts',
      defaultVoiceType: row.default_voice_type || 'zh_female_zhimi_emo_common',
      extraConfig
    };
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') return null;
    Logger.error('获取 TTS 配置失败:', error);
    throw error;
  }
}

module.exports = {
  getTtsProviderConfig
};
