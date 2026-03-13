/**
 * 智能体多级地区管理模型
 * 支持大洲 -> 国家 -> 城市 -> 地方的层级结构
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取所有大洲
 */
async function getAllContinents() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_continents WHERE enabled = 1 ORDER BY display_order ASC, id ASC'
    );
    return rows;
  } catch (error) {
    Logger.error('获取大洲列表失败:', error);
    throw error;
  }
}

/**
 * 获取所有国家
 */
async function getAllCountries() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_countries WHERE enabled = 1 ORDER BY display_order ASC, id ASC'
    );
    return rows;
  } catch (error) {
    Logger.error('获取国家列表失败:', error);
    throw error;
  }
}

/**
 * 根据大洲获取国家列表
 */
async function getCountriesByContinent(continentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_countries WHERE continent_id = ? AND enabled = 1 ORDER BY display_order ASC, id ASC',
      [continentId]
    );
    return rows;
  } catch (error) {
    Logger.error('获取国家列表失败:', error);
    throw error;
  }
}

/**
 * 根据国家获取城市列表
 */
async function getCitiesByCountry(countryId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_cities WHERE country_id = ? AND enabled = 1 ORDER BY display_order ASC, id ASC',
      [countryId]
    );
    return rows;
  } catch (error) {
    Logger.error('获取城市列表失败:', error);
    throw error;
  }
}

/**
 * 根据城市获取地方列表（市）
 */
async function getRegionsByCity(cityId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_regions WHERE city_id = ? AND enabled = 1 ORDER BY display_order ASC, id ASC',
      [cityId]
    );
    return rows;
  } catch (error) {
    Logger.error('获取地方列表失败:', error);
    throw error;
  }
}

/**
 * 根据地方/市获取区县列表
 */
async function getDistrictsByRegion(regionId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_districts WHERE region_id = ? AND enabled = 1 ORDER BY display_order ASC, id ASC',
      [regionId]
    );
    return rows;
  } catch (error) {
    Logger.error('获取区县列表失败:', error);
    throw error;
  }
}

/**
 * 获取智能体的地区信息
 */
async function getAgentLocation(agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(`
      SELECT 
        m.*,
        c.continent_key, c.continent_name,
        co.country_key, co.country_name,
        ci.city_key, ci.city_name,
        r.region_key, r.region_name,
        d.district_key, d.district_name
      FROM ai_agent_location_mapping m
      LEFT JOIN ai_agent_continents c ON m.continent_id = c.id
      LEFT JOIN ai_agent_countries co ON m.country_id = co.id
      LEFT JOIN ai_agent_cities ci ON m.city_id = ci.id
      LEFT JOIN ai_agent_regions r ON m.region_id = r.id
      LEFT JOIN ai_agent_districts d ON m.district_id = d.id
      WHERE m.agent_id = ?
    `, [agentId]);
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取智能体地区信息失败:', error);
    throw error;
  }
}

/**
 * 设置智能体的地区信息
 */
async function setAgentLocation(agentId, locationData) {
  const pool = getPool();
  try {
    const { continentId, countryId, cityId, regionId, districtId } = locationData;
    
    // 检查是否已存在
    const [existing] = await pool.execute(
      'SELECT id FROM ai_agent_location_mapping WHERE agent_id = ?',
      [agentId]
    );
    
    if (existing.length > 0) {
      // 更新
      await pool.execute(
        `UPDATE ai_agent_location_mapping 
         SET continent_id = ?, country_id = ?, city_id = ?, region_id = ?, district_id = ?
         WHERE agent_id = ?`,
        [continentId || null, countryId || null, cityId || null, regionId || null, districtId || null, agentId]
      );
    } else {
      // 插入
      await pool.execute(
        `INSERT INTO ai_agent_location_mapping 
         (agent_id, continent_id, country_id, city_id, region_id, district_id) 
         VALUES (?, ?, ?, ?, ?, ?)`,
        [agentId, continentId || null, countryId || null, cityId || null, regionId || null, districtId || null]
      );
    }
    
    return true;
  } catch (error) {
    Logger.error('设置智能体地区信息失败:', error);
    throw error;
  }
}

/**
 * 删除智能体的地区信息
 */
async function deleteAgentLocation(agentId) {
  const pool = getPool();
  try {
    await pool.execute(
      'DELETE FROM ai_agent_location_mapping WHERE agent_id = ?',
      [agentId]
    );
    return true;
  } catch (error) {
    Logger.error('删除智能体地区信息失败:', error);
    throw error;
  }
}

module.exports = {
  getAllContinents,
  getAllCountries,
  getCountriesByContinent,
  getCitiesByCountry,
  getRegionsByCity,
  getDistrictsByRegion,
  getAgentLocation,
  setAgentLocation,
  deleteAgentLocation
};
