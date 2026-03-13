/**
 * 其它服务 API 配置（天气、地图等）
 * 表：other_service_api_config
 */
const { getPool } = require('./db');
const Logger = require('../utils/logger');

function parseRow(row) {
  if (!row) return null;
  let extraConfig = {};
  if (row.extra_config) {
    try {
      extraConfig = typeof row.extra_config === 'string' ? JSON.parse(row.extra_config) : (row.extra_config || {});
    } catch (_) {}
  }
  return {
    id: row.id,
    serviceType: row.service_type,
    providerKey: row.provider_key,
    providerName: row.provider_name,
    apiKey: row.api_key || '',
    baseUrl: row.base_url || '',
    extraConfig,
    priority: row.priority,
    enabled: row.enabled === 1,
    description: row.description || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/** 供管理端列表使用：不返回明文 Key，只返回 hasApiKey 与占位 */
function parseRowForList(row) {
  const parsed = parseRow(row);
  if (!parsed) return null;
  return {
    ...parsed,
    apiKey: parsed.apiKey ? '********' : '',
    hasApiKey: !!(parsed.apiKey && String(parsed.apiKey).trim())
  };
}

/**
 * 获取指定服务类型下所有已启用的配置（按优先级排序，供业务端依次尝试/降级）
 * 返回带真实 apiKey 的配置，仅服务端使用
 */
async function getEnabledProvidersOrdered(serviceType) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM other_service_api_config WHERE service_type = ? AND enabled = 1 ORDER BY priority ASC',
      [serviceType]
    );
    return rows.map(parseRow);
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return [];
    Logger.error('获取其它服务API列表失败', { serviceType, error: e.message });
    throw e;
  }
}

/**
 * 获取指定服务类型下已启用的配置（按优先级取第一个）
 */
async function getEnabledProvider(serviceType) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM other_service_api_config WHERE service_type = ? AND enabled = 1 ORDER BY priority ASC LIMIT 1',
      [serviceType]
    );
    return rows.length ? parseRow(rows[0]) : null;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return null;
    Logger.error('获取其它服务API配置失败', { serviceType, error: e.message });
    throw e;
  }
}

/**
 * 获取所有配置（按服务类型、优先级排序，供管理后台列表）
 */
async function getAll(options = {}) {
  const pool = getPool();
  try {
    let sql = 'SELECT * FROM other_service_api_config WHERE 1=1';
    const params = [];
    if (options.serviceType) {
      sql += ' AND service_type = ?';
      params.push(options.serviceType);
    }
    sql += ' ORDER BY service_type ASC, priority ASC, id ASC';
    const [rows] = await pool.execute(sql, params);
    return rows.map(parseRowForList);
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return [];
    Logger.error('获取其它服务API列表失败', { error: e.message });
    throw e;
  }
}

/**
 * 按 id 更新配置（api_key、base_url、enabled、priority、description）
 */
async function updateById(id, data) {
  const pool = getPool();
  const updates = [];
  const values = [];
  const apiKeyVal = data.apiKey !== undefined ? data.apiKey : data.api_key;
  if (apiKeyVal !== undefined) {
    updates.push('api_key = ?');
    values.push(apiKeyVal != null ? String(apiKeyVal).trim() || null : null);
  }
  if (data.baseUrl !== undefined) {
    updates.push('base_url = ?');
    values.push(data.baseUrl != null ? String(data.baseUrl).trim() || null : null);
  }
  if (data.enabled !== undefined) {
    updates.push('enabled = ?');
    values.push(data.enabled ? 1 : 0);
  }
  if (data.priority !== undefined) {
    updates.push('priority = ?');
    values.push(parseInt(data.priority, 10));
  }
  if (data.description !== undefined) {
    updates.push('description = ?');
    values.push(String(data.description));
  }
  if (updates.length === 0) {
    const [rows] = await pool.execute('SELECT * FROM other_service_api_config WHERE id = ?', [id]);
    return rows[0] ? parseRow(rows[0]) : null;
  }
  updates.push('updated_at = NOW()');
  values.push(id);
  try {
    await pool.execute(
      `UPDATE other_service_api_config SET ${updates.join(', ')} WHERE id = ?`,
      values
    );
    const [rows] = await pool.execute('SELECT * FROM other_service_api_config WHERE id = ?', [id]);
    return rows[0] ? parseRow(rows[0]) : null;
  } catch (e) {
    Logger.error('更新其它服务API配置失败', { id, error: e.message });
    throw e;
  }
}

module.exports = {
  getEnabledProvider,
  getEnabledProvidersOrdered,
  getAll,
  updateById,
  parseRow
};
