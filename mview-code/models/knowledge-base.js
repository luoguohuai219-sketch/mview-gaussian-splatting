/**
 * 知识库检索模型
 * 提供知识库的增删改查和检索功能
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取所有知识库分类
 */
async function getAllCategories() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM knowledge_base_category 
       WHERE enabled = 1 
       ORDER BY priority ASC, id ASC`
    );
    return rows;
  } catch (error) {
    Logger.error('获取知识库分类失败:', error);
    throw error;
  }
}

/**
 * 获取单个知识库分类
 */
async function getCategoryById(categoryId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM knowledge_base_category WHERE id = ? AND enabled = 1`,
      [categoryId]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取知识库分类失败:', error);
    throw error;
  }
}

/**
 * 获取分类下的所有知识条目
 */
async function getItemsByCategory(categoryId, limit = 100) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM knowledge_base_item 
       WHERE category_id = ? AND enabled = 1 
       ORDER BY usage_count DESC, id DESC 
       LIMIT ?`,
      [categoryId, limit]
    );
    return rows;
  } catch (error) {
    Logger.error('获取知识条目失败:', error);
    throw error;
  }
}

/**
 * 语义检索（基于关键词和全文搜索）
 * 这是一个简化版本，使用MySQL的全文搜索
 * 后续可以升级为向量数据库（如Pinecone、Milvus）
 */
async function searchKnowledge(query, categoryId = null, limit = 5) {
  const pool = getPool();
  try {
    let sql = `
      SELECT 
        kb.*,
        kbc.category_name,
        kbc.category_key,
        (
          MATCH(kb.title) AGAINST(? IN NATURAL LANGUAGE MODE) * 2 +
          MATCH(kb.content) AGAINST(? IN NATURAL LANGUAGE MODE) +
          (CASE WHEN JSON_SEARCH(kb.keywords, 'one', ?) IS NOT NULL THEN 1 ELSE 0 END)
        ) AS relevance_score
      FROM knowledge_base_item kb
      INNER JOIN knowledge_base_category kbc ON kb.category_id = kbc.id
      WHERE kb.enabled = 1 AND kbc.enabled = 1
    `;
    
    const params = [query, query, query];
    
    if (categoryId) {
      sql += ` AND kb.category_id = ?`;
      params.push(categoryId);
    }
    
    sql += `
      HAVING relevance_score > 0
      ORDER BY relevance_score DESC, kb.usage_count DESC
      LIMIT ?
    `;
    params.push(limit);
    
    const [rows] = await pool.execute(sql, params);
    
    // 更新使用次数
    if (rows.length > 0) {
      const itemIds = rows.map(row => row.id);
      await pool.execute(
        `UPDATE knowledge_base_item 
         SET usage_count = usage_count + 1 
         WHERE id IN (${itemIds.map(() => '?').join(',')})`,
        itemIds
      );
    }
    
    return rows;
  } catch (error) {
    Logger.error('知识库检索失败:', error);
    // 如果全文搜索失败，使用LIKE作为降级方案
    return await searchKnowledgeFallback(query, categoryId, limit);
  }
}

/**
 * 降级检索方案（使用LIKE）
 */
async function searchKnowledgeFallback(query, categoryId = null, limit = 5) {
  const pool = getPool();
  try {
    let sql = `
      SELECT 
        kb.*,
        kbc.category_name,
        kbc.category_key
      FROM knowledge_base_item kb
      INNER JOIN knowledge_base_category kbc ON kb.category_id = kbc.id
      WHERE kb.enabled = 1 AND kbc.enabled = 1
        AND (kb.title LIKE ? OR kb.content LIKE ?)
    `;
    
    const searchPattern = `%${query}%`;
    const params = [searchPattern, searchPattern];
    
    if (categoryId) {
      sql += ` AND kb.category_id = ?`;
      params.push(categoryId);
    }
    
    sql += ` ORDER BY kb.usage_count DESC, kb.id DESC LIMIT ?`;
    params.push(limit);
    
    const [rows] = await pool.execute(sql, params);
    
    // 更新使用次数
    if (rows.length > 0) {
      const itemIds = rows.map(row => row.id);
      await pool.execute(
        `UPDATE knowledge_base_item 
         SET usage_count = usage_count + 1 
         WHERE id IN (${itemIds.map(() => '?').join(',')})`,
        itemIds
      );
    }
    
    return rows;
  } catch (error) {
    Logger.error('知识库降级检索失败:', error);
    return [];
  }
}

/**
 * 根据分类键获取知识条目
 */
async function getItemsByCategoryKey(categoryKey, limit = 10) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT 
        kb.*,
        kbc.category_name,
        kbc.category_key
       FROM knowledge_base_item kb
       INNER JOIN knowledge_base_category kbc ON kb.category_id = kbc.id
       WHERE kbc.category_key = ? AND kb.enabled = 1 AND kbc.enabled = 1
       ORDER BY kb.usage_count DESC, kb.id DESC
       LIMIT ?`,
      [categoryKey, limit]
    );
    return rows;
  } catch (error) {
    Logger.error('根据分类键获取知识条目失败:', error);
    throw error;
  }
}

/**
 * 创建知识条目
 */
async function createKnowledgeItem(itemData, userId = null) {
  const pool = getPool();
  try {
    const {
      category_id,
      title,
      content,
      keywords = [],
      metadata = {},
      enabled = 1
    } = itemData;
    
    const [result] = await pool.execute(
      `INSERT INTO knowledge_base_item 
       (category_id, title, content, keywords, metadata, enabled, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        category_id,
        title,
        content,
        JSON.stringify(keywords),
        JSON.stringify(metadata),
        enabled,
        userId,
        userId
      ]
    );
    
    return result.insertId;
  } catch (error) {
    Logger.error('创建知识条目失败:', error);
    throw error;
  }
}

/**
 * 更新知识条目
 */
async function updateKnowledgeItem(itemId, itemData, userId = null) {
  const pool = getPool();
  try {
    const updates = [];
    const params = [];
    
    if (itemData.title !== undefined) {
      updates.push('title = ?');
      params.push(itemData.title);
    }
    if (itemData.content !== undefined) {
      updates.push('content = ?');
      params.push(itemData.content);
    }
    if (itemData.keywords !== undefined) {
      updates.push('keywords = ?');
      params.push(JSON.stringify(itemData.keywords));
    }
    if (itemData.metadata !== undefined) {
      updates.push('metadata = ?');
      params.push(JSON.stringify(itemData.metadata));
    }
    if (itemData.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(itemData.enabled);
    }
    if (itemData.category_id !== undefined) {
      updates.push('category_id = ?');
      params.push(itemData.category_id);
    }
    
    if (updates.length === 0) {
      return false;
    }
    
    updates.push('updated_by = ?');
    params.push(userId);
    params.push(itemId);
    
    const [result] = await pool.execute(
      `UPDATE knowledge_base_item 
       SET ${updates.join(', ')} 
       WHERE id = ?`,
      params
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新知识条目失败:', error);
    throw error;
  }
}

/**
 * 删除知识条目（软删除）
 */
async function deleteKnowledgeItem(itemId, userId = null) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `UPDATE knowledge_base_item 
       SET enabled = 0, updated_by = ? 
       WHERE id = ?`,
      [userId, itemId]
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除知识条目失败:', error);
    throw error;
  }
}

/**
 * 获取单个知识条目
 */
async function getKnowledgeItemById(itemId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT 
        kb.*,
        kbc.category_name,
        kbc.category_key
       FROM knowledge_base_item kb
       INNER JOIN knowledge_base_category kbc ON kb.category_id = kbc.id
       WHERE kb.id = ? AND kb.enabled = 1`,
      [itemId]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取知识条目失败:', error);
    throw error;
  }
}

module.exports = {
  getAllCategories,
  getCategoryById,
  getItemsByCategory,
  searchKnowledge,
  getItemsByCategoryKey,
  createKnowledgeItem,
  updateKnowledgeItem,
  deleteKnowledgeItem,
  getKnowledgeItemById
};
