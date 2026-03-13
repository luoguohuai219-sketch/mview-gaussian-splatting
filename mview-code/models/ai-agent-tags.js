/**
 * AI智能体标签管理模型
 * 支持多维度分类（性别、年龄、职业、爱好等）
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');
const crypto = require('crypto');

function slugifyTagKey(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function fallbackTagKey(text) {
  const hash = crypto.createHash('md5').update(String(text)).digest('hex').slice(0, 8);
  return `custom_${hash}`;
}

/**
 * 获取所有标签分类
 */
async function getAllTagCategories() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_tag_categories WHERE enabled = 1 ORDER BY display_order ASC, id ASC'
    );
    return rows;
  } catch (error) {
    Logger.error('获取标签分类列表失败:', error);
    throw error;
  }
}

/**
 * 获取标签分类（按category_key）
 */
async function getTagCategoryByKey(categoryKey) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM ai_agent_tag_categories WHERE category_key = ? LIMIT 1',
    [categoryKey]
  );
  return rows[0] || null;
}

/**
 * 创建标签分类
 */
async function createTagCategory({ category_key, category_name, category_type = 'multiple', description = null, display_order = 100 }) {
  const pool = getPool();
  await pool.execute(
    `INSERT INTO ai_agent_tag_categories (category_key, category_name, category_type, description, display_order, enabled)
     VALUES (?, ?, ?, ?, ?, 1)`,
    [category_key, category_name, category_type, description, display_order]
  );
  return getTagCategoryByKey(category_key);
}

/**
 * 获取标签（按分类+名称）
 */
async function getTagByCategoryAndName(categoryKey, tagName) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM ai_agent_tags WHERE category_key = ? AND tag_name = ? LIMIT 1',
    [categoryKey, tagName]
  );
  return rows[0] || null;
}

/**
 * 获取标签（按分类+key）
 */
async function getTagByCategoryAndKey(categoryKey, tagKey) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT * FROM ai_agent_tags WHERE category_key = ? AND tag_key = ? LIMIT 1',
    [categoryKey, tagKey]
  );
  return rows[0] || null;
}

/**
 * 创建标签
 */
async function createTag({
  category_key,
  tag_key,
  tag_name,
  tag_value = null,
  description = null,
  icon = null,
  color = null,
  display_order = 100
}) {
  const pool = getPool();
  await pool.execute(
    `INSERT INTO ai_agent_tags
     (category_key, tag_key, tag_name, tag_value, description, icon, color, display_order, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [category_key, tag_key, tag_name, tag_value, description, icon, color, display_order]
  );
  return getTagByCategoryAndKey(category_key, tag_key);
}

/**
 * 确保标签和分类存在（不存在则创建）
 */
async function ensureTags(tags = []) {
  const pool = getPool();
  if (!Array.isArray(tags) || tags.length === 0) {
    return { tagIds: [], tags: [] };
  }

  const categoryDefaults = {
    personality: { name: '性格', type: 'multiple', order: 6 },
    background: { name: '背景', type: 'single', order: 20 },
    catchphrase: { name: '口头禅', type: 'multiple', order: 21 },
    ability: { name: '特殊能力', type: 'multiple', order: 22 },
    body_profile: { name: '身体信息', type: 'multiple', order: 23 },
    region: { name: '地区', type: 'single', order: 7 }
  };

  const ensuredTags = [];
  const tagIds = [];

  for (const tagInput of tags) {
    if (!tagInput || !tagInput.categoryKey || !tagInput.tagName) {
      continue;
    }

    const categoryKey = tagInput.categoryKey;
    const tagName = String(tagInput.tagName).trim();
    if (!tagName) continue;

    let category = await getTagCategoryByKey(categoryKey);
    if (!category) {
      const defaults = categoryDefaults[categoryKey] || { name: categoryKey, type: 'multiple', order: 100 };
      category = await createTagCategory({
        category_key: categoryKey,
        category_name: tagInput.categoryName || defaults.name,
        category_type: tagInput.categoryType || defaults.type,
        description: tagInput.categoryDescription || null,
        display_order: defaults.order
      });
    }

    // 优先按名称匹配
    let tag = await getTagByCategoryAndName(categoryKey, tagName);
    if (!tag) {
      let tagKey = tagInput.tagKey ? String(tagInput.tagKey) : slugifyTagKey(tagName);
      if (!tagKey) {
        tagKey = fallbackTagKey(tagName);
      }

      // 如果key已被占用且名称不同，使用hash key
      const existingByKey = await getTagByCategoryAndKey(categoryKey, tagKey);
      if (existingByKey && existingByKey.tag_name !== tagName) {
        tagKey = fallbackTagKey(`${tagName}_${Date.now()}`);
      }

      tag = await createTag({
        category_key: categoryKey,
        tag_key: tagKey,
        tag_name: tagName,
        tag_value: tagInput.tagValue || null,
        description: tagInput.description || null,
        icon: tagInput.icon || null,
        color: tagInput.color || null,
        display_order: tagInput.displayOrder || 100
      });
    }

    if (tag) {
      ensuredTags.push(tag);
      tagIds.push(tag.id);
    }
  }

  return { tagIds, tags: ensuredTags };
}

/**
 * 根据分类获取标签列表
 */
async function getTagsByCategory(categoryKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_tags WHERE category_key = ? AND enabled = 1 ORDER BY display_order ASC, id ASC',
      [categoryKey]
    );
    return rows;
  } catch (error) {
    Logger.error('获取标签列表失败:', error);
    throw error;
  }
}

/**
 * 获取所有标签（按分类分组）
 */
async function getAllTagsGrouped() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT t.*, c.category_name, c.category_type 
       FROM ai_agent_tags t
       LEFT JOIN ai_agent_tag_categories c ON t.category_key = c.category_key
       WHERE t.enabled = 1 AND c.enabled = 1
       ORDER BY c.display_order ASC, t.display_order ASC, t.id ASC`
    );
    
    // 按分类分组
    const grouped = {};
    rows.forEach(tag => {
      if (!grouped[tag.category_key]) {
        grouped[tag.category_key] = {
          category_key: tag.category_key,
          category_name: tag.category_name,
          category_type: tag.category_type,
          tags: []
        };
      }
      grouped[tag.category_key].tags.push(tag);
    });
    
    return Object.values(grouped);
  } catch (error) {
    Logger.error('获取分组标签列表失败:', error);
    throw error;
  }
}

/**
 * 获取智能体的所有标签
 */
async function getAgentTags(agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT t.*, c.category_key, c.category_name, c.category_type
       FROM ai_agent_tag_mapping m
       LEFT JOIN ai_agent_tags t ON m.tag_id = t.id
       LEFT JOIN ai_agent_tag_categories c ON t.category_key = c.category_key
       WHERE m.agent_id = ? AND t.enabled = 1
       ORDER BY c.display_order ASC, t.display_order ASC`,
      [agentId]
    );
    return rows;
  } catch (error) {
    Logger.error('获取智能体标签失败:', error);
    throw error;
  }
}

/**
 * 为智能体添加标签
 */
async function addAgentTag(agentId, tagId) {
  const pool = getPool();
  try {
    await pool.execute(
      'INSERT IGNORE INTO ai_agent_tag_mapping (agent_id, tag_id) VALUES (?, ?)',
      [agentId, tagId]
    );
    return true;
  } catch (error) {
    Logger.error('添加智能体标签失败:', error);
    throw error;
  }
}

/**
 * 为智能体批量添加标签
 */
async function addAgentTags(agentId, tagIds) {
  const pool = getPool();
  try {
    if (!tagIds || tagIds.length === 0) {
      return true;
    }
    
    const values = tagIds.map(tagId => [agentId, tagId]);
    await pool.query(
      'INSERT IGNORE INTO ai_agent_tag_mapping (agent_id, tag_id) VALUES ?',
      [values]
    );
    return true;
  } catch (error) {
    Logger.error('批量添加智能体标签失败:', error);
    throw error;
  }
}

/**
 * 移除智能体的标签
 */
async function removeAgentTag(agentId, tagId) {
  const pool = getPool();
  try {
    await pool.execute(
      'DELETE FROM ai_agent_tag_mapping WHERE agent_id = ? AND tag_id = ?',
      [agentId, tagId]
    );
    return true;
  } catch (error) {
    Logger.error('移除智能体标签失败:', error);
    throw error;
  }
}

/**
 * 更新智能体的标签（先删除所有，再添加新的）
 */
async function updateAgentTags(agentId, tagIds) {
  const pool = getPool();
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      // 删除所有现有标签
      await connection.execute(
        'DELETE FROM ai_agent_tag_mapping WHERE agent_id = ?',
        [agentId]
      );
      
      // 添加新标签
      if (tagIds && tagIds.length > 0) {
        const values = tagIds.map(tagId => [agentId, tagId]);
        await connection.query(
          'INSERT INTO ai_agent_tag_mapping (agent_id, tag_id) VALUES ?',
          [values]
        );
      }
      
      // 提交事务
      await connection.commit();
      return true;
    } catch (error) {
      // 回滚事务
      await connection.rollback();
      throw error;
    }
  } catch (error) {
    Logger.error('更新智能体标签失败:', error);
    throw error;
  } finally {
    if (connection) {
      try {
        connection.release();
      } catch (releaseError) {
        Logger.warn('释放标签更新连接失败:', releaseError);
      }
    }
  }
}

/**
 * 根据标签筛选智能体
 */
async function getAgentsByTags(tagIds, enabledOnly = false) {
  const pool = getPool();
  try {
    if (!tagIds || tagIds.length === 0) {
      return [];
    }
    
    let sql = `
      SELECT DISTINCT a.*
      FROM ai_agents a
      INNER JOIN ai_agent_tag_mapping m ON a.id = m.agent_id
      WHERE m.tag_id IN (${tagIds.map(() => '?').join(',')})
    `;
    const params = [...tagIds];
    
    if (enabledOnly) {
      sql += ' AND a.enabled = 1';
    }
    
    sql += ' ORDER BY a.priority ASC, a.id ASC';
    
    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('根据标签筛选智能体失败:', error);
    throw error;
  }
}

/**
 * 根据多个分类的标签筛选智能体（AND关系）
 */
async function getAgentsByCategoryTags(categoryTags, enabledOnly = false) {
  const pool = getPool();
  try {
    // categoryTags格式: { 'gender': [tagId1, tagId2], 'age': [tagId3] }
    const categories = Object.keys(categoryTags);
    if (categories.length === 0) {
      return [];
    }
    
    let sql = `
      SELECT DISTINCT a.*
      FROM ai_agents a
    `;
    const params = [];
    
    // 为每个分类创建JOIN
    categories.forEach((categoryKey, index) => {
      const tagIds = categoryTags[categoryKey];
      if (tagIds && tagIds.length > 0) {
        sql += `
          INNER JOIN ai_agent_tag_mapping m${index} ON a.id = m${index}.agent_id
          INNER JOIN ai_agent_tags t${index} ON m${index}.tag_id = t${index}.id
        `;
        sql += ` AND t${index}.category_key = ? AND t${index}.id IN (${tagIds.map(() => '?').join(',')})`;
        params.push(categoryKey, ...tagIds);
      }
    });
    
    sql += ' WHERE 1=1';
    
    if (enabledOnly) {
      sql += ' AND a.enabled = 1';
    }
    
    sql += ' ORDER BY a.priority ASC, a.id ASC';
    
    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('根据分类标签筛选智能体失败:', error);
    throw error;
  }
}

module.exports = {
  getAllTagCategories,
  getTagsByCategory,
  getAllTagsGrouped,
  getAgentTags,
  addAgentTag,
  addAgentTags,
  removeAgentTag,
  updateAgentTags,
  getAgentsByTags,
  getAgentsByCategoryTags,
  getTagCategoryByKey,
  createTagCategory,
  getTagByCategoryAndName,
  getTagByCategoryAndKey,
  createTag,
  ensureTags
};
