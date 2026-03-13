/**
 * AI智能体管理模型
 * 提供智能体的增删改查功能
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取所有智能体
 */
async function getAllAgents(enabledOnly = false) {
  const pool = getPool();
  try {
    let sql = `SELECT * FROM ai_agents`;
    const params = [];
    
    if (enabledOnly) {
      sql += ` WHERE enabled = 1`;
    }
    
    sql += ` ORDER BY priority ASC, id ASC`;
    
    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    Logger.error('获取智能体列表失败:', error);
    throw error;
  }
}

/**
 * 分页获取智能体列表（支持搜索和筛选）
 */
async function getAgentsPaginated(options = {}) {
  const pool = getPool();
  try {
    const {
      page = 1,
      pageSize = 20,
      search = '',
      enabled = null,
      tagIds = [],
      llmProvider = null,
      hasTools = null,
      hasKb = null,
      continentId = null,
      countryId = null,
      cityId = null,
      regionId = null,
      districtId = null,
      sortBy = 'priority',
      sortOrder = 'asc'
    } = options;
    
    const offset = (page - 1) * pageSize;
    const params = [];
    let whereConditions = [];
    
    // 搜索条件（名称、标识、描述）
    if (search) {
      whereConditions.push(`(
        agent_name LIKE ? OR 
        agent_key LIKE ? OR 
        description LIKE ?
      )`);
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern);
    }
    
    // 启用状态筛选
    if (enabled !== null) {
      whereConditions.push(`enabled = ?`);
      params.push(enabled ? 1 : 0);
    }
    
    // LLM服务商筛选
    if (llmProvider) {
      whereConditions.push(`llm_provider_key = ?`);
      params.push(llmProvider);
    }
    
    // 是否有工具筛选
    if (hasTools !== null) {
      if (hasTools) {
        whereConditions.push(`JSON_LENGTH(tools_config) > 0`);
      } else {
        whereConditions.push(`(tools_config IS NULL OR JSON_LENGTH(tools_config) = 0)`);
      }
    }
    
    // 是否有知识库筛选
    if (hasKb !== null) {
      if (hasKb) {
        whereConditions.push(`JSON_LENGTH(knowledge_base_categories) > 0`);
      } else {
        whereConditions.push(`(knowledge_base_categories IS NULL OR JSON_LENGTH(knowledge_base_categories) = 0)`);
      }
    }
    
    // 地区筛选（按层级精确度筛选）- 需要 JOIN ai_agent_location_mapping 表
    let locationJoin = '';
    if (districtId || regionId || cityId || countryId || continentId) {
      locationJoin = `LEFT JOIN ai_agent_location_mapping loc ON a.id = loc.agent_id`;
      if (districtId) {
        whereConditions.push(`loc.district_id = ?`);
        params.push(districtId);
      } else if (regionId) {
        whereConditions.push(`loc.region_id = ?`);
        params.push(regionId);
      } else if (cityId) {
        whereConditions.push(`loc.city_id = ?`);
        params.push(cityId);
      } else if (countryId) {
        whereConditions.push(`loc.country_id = ?`);
        params.push(countryId);
      } else if (continentId) {
        whereConditions.push(`loc.continent_id = ?`);
        params.push(continentId);
      }
    }
    
    // 标签筛选（支持按年龄段匹配具体年龄）
    let joinClause = '';
    if (tagIds && tagIds.length > 0) {
      // 先获取年龄标签信息，以便按年龄段匹配具体年龄
      const [ageTags] = await pool.execute(`
        SELECT id, tag_value 
        FROM ai_agent_tags 
        WHERE id IN (${tagIds.map(() => '?').join(',')}) AND category_key = 'age'
      `, tagIds);
      
      // 分离年龄标签和其他标签
      const ageTagIds = ageTags.map(t => t.id);
      const otherTagIds = tagIds.filter(id => !ageTagIds.includes(id));
      
      // 构建年龄条件（根据年龄字段匹配年龄段）
      const ageConditions = [];
      for (const tag of ageTags) {
        const range = tag.tag_value; // 如 "3-6", "22-30", "80+"
        if (range && range.includes('-')) {
          const [min, max] = range.split('-').map(n => parseInt(n.trim()));
          ageConditions.push(`(a.age >= ${min} AND a.age <= ${max})`);
        } else if (range && range.endsWith('+')) {
          const min = parseInt(range.replace('+', '').trim());
          ageConditions.push(`(a.age >= ${min})`);
        }
      }
      
      // 构建标签筛选条件
      const tagFilterConditions = [];
      
      // 非年龄标签使用标签映射表
      if (otherTagIds.length > 0) {
        if (!joinClause) {
          joinClause = `INNER JOIN ai_agent_tag_mapping m ON a.id = m.agent_id`;
        }
        tagFilterConditions.push(`m.tag_id IN (${otherTagIds.map(() => '?').join(',')})`);
        params.push(...otherTagIds);
      }
      
      // 年龄标签：检查标签映射或年龄字段匹配
      if (ageTagIds.length > 0) {
        if (!joinClause && otherTagIds.length === 0) {
          // 只有年龄标签，使用LEFT JOIN以便支持年龄字段匹配
          joinClause = `LEFT JOIN ai_agent_tag_mapping m ON a.id = m.agent_id AND m.tag_id IN (${ageTagIds.map(() => '?').join(',')})`;
          params.push(...ageTagIds);
        } else if (!joinClause) {
          joinClause = `INNER JOIN ai_agent_tag_mapping m ON a.id = m.agent_id`;
        }
        
        if (ageConditions.length > 0) {
          // 要么有年龄标签映射，要么年龄字段匹配年龄段
          tagFilterConditions.push(`(m.tag_id IN (${ageTagIds.map(() => '?').join(',')}) OR ${ageConditions.join(' OR ')})`);
          params.push(...ageTagIds);
        } else {
          tagFilterConditions.push(`m.tag_id IN (${ageTagIds.map(() => '?').join(',')})`);
          params.push(...ageTagIds);
        }
      }
      
      // 如果只有年龄标签且没有其他标签，需要特殊处理
      if (ageTagIds.length > 0 && otherTagIds.length === 0 && ageConditions.length > 0) {
        // 使用年龄字段匹配，不需要JOIN
        whereConditions.push(`(${ageConditions.join(' OR ')})`);
      } else if (tagFilterConditions.length > 0) {
        whereConditions.push(`(${tagFilterConditions.join(' OR ')})`);
      }
    }
    
    // 排序
    const validSortFields = ['priority', 'created_at', 'usage_count', 'agent_name'];
    const sortField = validSortFields.includes(sortBy) ? sortBy : 'priority';
    const sortDir = sortOrder.toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    
    // 构建SQL（location JOIN 必须在 tag JOIN 之前或合并）
    let sql = `SELECT DISTINCT a.* FROM ai_agents a`;
    if (locationJoin) {
      sql += ` ${locationJoin}`;
    }
    if (joinClause) {
      sql += ` ${joinClause}`;
    }
    
    if (whereConditions.length > 0) {
      sql += ` WHERE ${whereConditions.join(' AND ')}`;
    }
    
    sql += ` ORDER BY a.${sortField} ${sortDir}, a.id ASC`;
    
    // 获取总数
    const countSql = sql.replace(/SELECT DISTINCT a\.\* FROM/, 'SELECT COUNT(DISTINCT a.id) as total FROM');
    const [countRows] = await pool.execute(countSql, params);
    const total = countRows[0]?.total || 0;
    
    // 分页（LIMIT和OFFSET必须是整数）
    const limitValue = parseInt(pageSize);
    const offsetValue = parseInt(offset);
    sql += ` LIMIT ${limitValue} OFFSET ${offsetValue}`;
    
    const [rows] = await pool.execute(sql, params);
    
    return {
      agents: rows,
      pagination: {
        page: parseInt(page),
        pageSize: parseInt(pageSize),
        total: total,
        totalPages: Math.ceil(total / pageSize)
      }
    };
  } catch (error) {
    Logger.error('分页获取智能体列表失败:', error);
    throw error;
  }
}

/**
 * 获取单个智能体
 */
async function getAgentById(agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_agents WHERE id = ?`,
      [agentId]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取智能体失败:', error);
    throw error;
  }
}

/**
 * 根据agent_key获取智能体
 */
async function getAgentByKey(agentKey) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_agents WHERE agent_key = ? AND enabled = 1`,
      [agentKey]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('根据key获取智能体失败:', error);
    throw error;
  }
}

/**
 * 获取默认智能体
 */
async function getDefaultAgent() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM ai_agents 
       WHERE is_default = 1 AND enabled = 1 
       ORDER BY priority ASC 
       LIMIT 1`
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取默认智能体失败:', error);
    throw error;
  }
}

/**
 * 创建智能体
 */
async function createAgent(agentData, userId = null) {
  const pool = getPool();
  try {
    const {
      agent_key,
      agent_name,
      description,
      system_prompt,
      tools_config = [],
      llm_provider_key,
      knowledge_base_categories = [],
      temperature = 0.7,
      max_tokens = 2000,
      enabled = 1,
      is_default = 0,
      priority = 100,
      metadata = {},
      avatar_url = null,
      personality = null,
      behavior_mode = 'professional',
      response_style = 'balanced',
      emotional_state = 'neutral',
      background_story = null,
      catchphrases = [],
      special_abilities = [],
      active_hours = null,
      response_speed = 'normal',
      age = null,
      height = null,
      weight = null,
      bust = null,
      waist = null,
      hips = null,
      application_types = ['chat'] // 默认至少包含chat
    } = agentData;
    
    // 如果设置为默认，先取消其他默认智能体
    if (is_default === 1) {
      await pool.execute(
        `UPDATE ai_agents SET is_default = 0 WHERE is_default = 1`
      );
    }
    
    const [result] = await pool.execute(
      `INSERT INTO ai_agents 
       (agent_key, agent_name, description, system_prompt, tools_config, 
        llm_provider_key, knowledge_base_categories, temperature, max_tokens,
        enabled, is_default, priority, metadata, avatar_url, personality,
        behavior_mode, response_style, emotional_state, background_story,
        catchphrases, special_abilities, active_hours, response_speed, age,
        height, weight, bust, waist, hips,
        created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        agent_key,
        agent_name,
        description,
        system_prompt,
        JSON.stringify(tools_config),
        llm_provider_key,
        JSON.stringify(knowledge_base_categories),
        temperature,
        max_tokens,
        enabled,
        is_default,
        priority,
        JSON.stringify(metadata),
        avatar_url,
        personality ? JSON.stringify(personality) : null,
        behavior_mode,
        response_style,
        emotional_state,
        background_story,
        JSON.stringify(catchphrases),
        JSON.stringify(special_abilities),
        active_hours ? JSON.stringify(active_hours) : null,
        response_speed,
        age !== null && age !== undefined ? parseInt(age) : null,
        height !== null && height !== undefined ? parseInt(height) : null,
        weight !== null && weight !== undefined ? parseFloat(weight) : null,
        bust !== null && bust !== undefined ? parseInt(bust) : null,
        waist !== null && waist !== undefined ? parseInt(waist) : null,
        hips !== null && hips !== undefined ? parseInt(hips) : null,
        userId,
        userId
      ]
    );
    
    const agentId = result.insertId;
    
    // 如果设置了年龄，自动匹配并分配年龄段标签
    if (age !== null && age !== undefined && age > 0) {
      await autoAssignAgeTag(agentId, parseInt(age));
    }
    
    return agentId;
  } catch (error) {
    Logger.error('创建智能体失败:', error);
    throw error;
  }
}

/**
 * 更新智能体
 */
async function updateAgent(agentId, agentData, userId = null) {
  const pool = getPool();
  try {
    const updates = [];
    const params = [];

    const normalizeJsonArray = (value) => {
      if (value === null || value === undefined || value === '') return null;
      if (Array.isArray(value)) return value;
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value);
          return Array.isArray(parsed) ? parsed : null;
        } catch (e) {
          return null;
        }
      }
      return null;
    };

    const normalizeJsonObject = (value) => {
      if (value === null || value === undefined || value === '') return null;
      if (typeof value === 'object' && !Array.isArray(value)) return value;
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value);
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
        } catch (e) {
          return null;
        }
      }
      return null;
    };
    
    if (agentData.agent_name !== undefined) {
      updates.push('agent_name = ?');
      params.push(agentData.agent_name);
    }
    if (agentData.description !== undefined) {
      updates.push('description = ?');
      params.push(agentData.description);
    }
    if (agentData.system_prompt !== undefined) {
      // 检查是否真的改变了（避免重复保存版本）
      const [currentAgent] = await pool.execute(
        'SELECT system_prompt FROM ai_agents WHERE id = ?',
        [agentId]
      );
      
      const oldPrompt = currentAgent[0]?.system_prompt || '';
      const newPrompt = agentData.system_prompt;
      
      // 如果 prompt 改变了，保存版本
      if (oldPrompt !== newPrompt) {
        try {
          const { savePromptVersion } = require('../services/agent-prompt-version');
          const changeNotes = agentData.prompt_change_notes || '系统自动保存';
          await savePromptVersion(agentId, newPrompt, changeNotes, userId);
        } catch (e) {
          // 如果版本保存失败，记录日志但不影响更新
          Logger.warn('保存Prompt版本失败，继续更新:', { agentId, error: e.message });
        }
      }
      
      updates.push('system_prompt = ?');
      params.push(agentData.system_prompt);
    }
    if (agentData.tools_config !== undefined) {
      updates.push('tools_config = ?');
      const normalizedTools = normalizeJsonArray(agentData.tools_config) || [];
      params.push(JSON.stringify(normalizedTools));
    }
    if (agentData.llm_provider_key !== undefined) {
      updates.push('llm_provider_key = ?');
      params.push(agentData.llm_provider_key);
    }
    if (agentData.knowledge_base_categories !== undefined) {
      updates.push('knowledge_base_categories = ?');
      const normalizedCategories = normalizeJsonArray(agentData.knowledge_base_categories) || [];
      params.push(JSON.stringify(normalizedCategories));
    }
    if (agentData.temperature !== undefined) {
      updates.push('temperature = ?');
      params.push(agentData.temperature);
    }
    if (agentData.max_tokens !== undefined) {
      updates.push('max_tokens = ?');
      params.push(agentData.max_tokens);
    }
    if (agentData.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(agentData.enabled);
    }
    if (agentData.is_default !== undefined) {
      try {
        if (agentData.is_default === 1) {
          await pool.execute(
            `UPDATE ai_agents SET is_default = 0 WHERE is_default = 1 AND id != ?`,
            [agentId]
          );
        }
      } catch (e) {
        Logger.warn('updateAgent: clear other default skip', { error: e.message });
      }
      updates.push('is_default = ?');
      params.push(agentData.is_default);
    }
    if (agentData.priority !== undefined) {
      updates.push('priority = ?');
      params.push(agentData.priority);
    }
    if (agentData.age !== undefined) {
      updates.push('age = ?');
      const newAge = agentData.age !== null && agentData.age !== undefined ? parseInt(agentData.age) : null;
      params.push(newAge);
      try {
        if (newAge !== null && newAge > 0) {
          await autoAssignAgeTag(agentId, newAge);
        } else if (newAge === null) {
          await removeAgeTags(agentId);
        }
      } catch (ageTagErr) {
        Logger.warn('updateAgent: age tag sync skip', { agentId, error: ageTagErr.message });
      }
    }
    if (agentData.height !== undefined) {
      updates.push('height = ?');
      params.push(agentData.height !== null && agentData.height !== undefined ? parseInt(agentData.height) : null);
    }
    if (agentData.weight !== undefined) {
      updates.push('weight = ?');
      params.push(agentData.weight !== null && agentData.weight !== undefined ? parseFloat(agentData.weight) : null);
    }
    if (agentData.bust !== undefined) {
      updates.push('bust = ?');
      params.push(agentData.bust !== null && agentData.bust !== undefined ? parseInt(agentData.bust) : null);
    }
    if (agentData.waist !== undefined) {
      updates.push('waist = ?');
      params.push(agentData.waist !== null && agentData.waist !== undefined ? parseInt(agentData.waist) : null);
    }
    if (agentData.hips !== undefined) {
      updates.push('hips = ?');
      params.push(agentData.hips !== null && agentData.hips !== undefined ? parseInt(agentData.hips) : null);
    }
    if (agentData.avatar_url !== undefined) {
      updates.push('avatar_url = ?');
      params.push(agentData.avatar_url || null);
    }
    if (agentData.personality !== undefined) {
      updates.push('personality = ?');
      params.push(agentData.personality ? (typeof agentData.personality === 'string' ? agentData.personality : JSON.stringify(agentData.personality)) : null);
    }
    if (agentData.background_story !== undefined) {
      updates.push('background_story = ?');
      params.push(agentData.background_story || null);
    }
    if (agentData.catchphrases !== undefined) {
      updates.push('catchphrases = ?');
      const normalizedCatchphrases = normalizeJsonArray(agentData.catchphrases);
      params.push(normalizedCatchphrases ? JSON.stringify(normalizedCatchphrases) : null);
    }
    if (agentData.special_abilities !== undefined) {
      updates.push('special_abilities = ?');
      const normalizedAbilities = normalizeJsonArray(agentData.special_abilities);
      params.push(normalizedAbilities ? JSON.stringify(normalizedAbilities) : null);
    }
    if (agentData.application_types !== undefined) {
      // 检查字段是否存在
      const [columns] = await pool.execute(`
        SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
          AND TABLE_NAME = 'ai_agents' 
          AND COLUMN_NAME = 'application_types'
      `);
      if (columns.length > 0) {
        updates.push('application_types = ?');
        const normalizedTypes = normalizeJsonArray(agentData.application_types);
        params.push(normalizedTypes ? JSON.stringify(normalizedTypes) : JSON.stringify(['chat']));
      }
    }
    if (agentData.album_required_hearts !== undefined) {
      const [albumHeartsCol] = await pool.execute(`
        SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agents' AND COLUMN_NAME = 'album_required_hearts'
      `);
      if (albumHeartsCol.length > 0) {
        const h = Math.max(0, Math.min(9999, parseInt(agentData.album_required_hearts, 10) || 0));
        updates.push('album_required_hearts = ?');
        params.push(h);
      }
    }
    if (agentData.metadata !== undefined) {
      try {
        const normalizedMetadata = normalizeJsonObject(agentData.metadata);
        const [metaCol] = await pool.execute(`
          SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agents' AND COLUMN_NAME = 'metadata'
        `);
        if (metaCol.length > 0) {
          if (normalizedMetadata) {
            const [existing] = await pool.execute('SELECT metadata FROM ai_agents WHERE id = ?', [agentId]);
            let existingMetadata = {};
            if (existing[0]?.metadata) {
              if (typeof existing[0].metadata === 'object') {
                existingMetadata = existing[0].metadata || {};
              } else {
                try {
                  existingMetadata = JSON.parse(existing[0].metadata);
                } catch (e) {
                  existingMetadata = {};
                }
              }
            }
            const mergedMetadata = { ...existingMetadata, ...normalizedMetadata };
            updates.push('metadata = ?');
            params.push(JSON.stringify(mergedMetadata));
          } else {
            updates.push('metadata = ?');
            params.push(null);
          }
        }
      } catch (metaErr) {
        Logger.warn('updateAgent: skip metadata update', { error: metaErr.message });
      }
    }
    
    if (updates.length === 0) {
      return false;
    }
    
    const [updatedByCol] = await pool.execute(`
      SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_agents' AND COLUMN_NAME = 'updated_by'
    `);
    if (updatedByCol.length > 0) {
      updates.push('updated_by = ?');
      params.push(userId);
    }
    params.push(agentId);
    
    const [result] = await pool.execute(
      `UPDATE ai_agents 
       SET ${updates.join(', ')} 
       WHERE id = ?`,
      params
    );

    // 同步到虚拟用户表，使聊天列表等处的智能体名称/头像保持最新
    if (result.affectedRows > 0) {
      try {
        const { syncAgentUserProfile } = require('./agent-user');
        await syncAgentUserProfile(agentId);
      } catch (err) {
        Logger.warn('syncAgentUserProfile after updateAgent', { agentId, error: err.message });
      }
    }
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('更新智能体失败:', error);
    throw error;
  }
}

/**
 * 删除智能体（软删除）
 */
async function deleteAgent(agentId, userId = null) {
  const pool = getPool();
  try {
    const [result] = await pool.execute(
      `UPDATE ai_agents 
       SET enabled = 0, updated_by = ? 
       WHERE id = ?`,
      [userId, agentId]
    );
    
    return result.affectedRows > 0;
  } catch (error) {
    Logger.error('删除智能体失败:', error);
    throw error;
  }
}

/**
 * 增加使用次数
 */
async function incrementUsageCount(agentId) {
  const pool = getPool();
  try {
    await pool.execute(
      `UPDATE ai_agents 
       SET usage_count = usage_count + 1 
       WHERE id = ?`,
      [agentId]
    );
  } catch (error) {
    Logger.error('更新使用次数失败:', error);
    // 不抛出错误，不影响主流程
  }
}

/**
 * 根据年龄自动匹配并分配年龄段标签
 */
async function autoAssignAgeTag(agentId, age) {
  const pool = getPool();
  try {
    // 查找匹配的年龄段标签
    const [tags] = await pool.execute(`
      SELECT id, tag_value 
      FROM ai_agent_tags 
      WHERE category_key = 'age' AND enabled = 1
      ORDER BY display_order ASC
    `);
    
    let matchedTagId = null;
    
    // 按顺序检查，找到第一个匹配的年龄段
    for (const tag of tags) {
      const range = tag.tag_value; // 如 "3-6", "22-30", "80+"
      if (range && range.includes('-')) {
        const [min, max] = range.split('-').map(n => parseInt(n.trim()));
        if (age >= min && age <= max) {
          matchedTagId = tag.id;
          break;
        }
      } else if (range && range.endsWith('+')) {
        const min = parseInt(range.replace('+', '').trim());
        if (age >= min) {
          matchedTagId = tag.id;
          break;
        }
      }
    }
    
    if (matchedTagId) {
      // 先移除该智能体的所有年龄段标签
      await pool.execute(`
        DELETE m FROM ai_agent_tag_mapping m
        INNER JOIN ai_agent_tags t ON m.tag_id = t.id
        WHERE m.agent_id = ? AND t.category_key = 'age'
      `, [agentId]);
      
      // 添加匹配的年龄段标签
      await pool.execute(`
        INSERT INTO ai_agent_tag_mapping (agent_id, tag_id)
        VALUES (?, ?)
        ON DUPLICATE KEY UPDATE agent_id = agent_id
      `, [agentId, matchedTagId]);
      
      Logger.info(`智能体 ${agentId} 年龄 ${age} 自动匹配年龄段标签 ${matchedTagId}`);
    }
  } catch (error) {
    Logger.warn('自动分配年龄段标签失败:', error);
    // 不抛出错误，避免影响主流程
  }
}

/**
 * 移除智能体的所有年龄段标签
 */
async function removeAgeTags(agentId) {
  const pool = getPool();
  try {
    await pool.execute(`
      DELETE m FROM ai_agent_tag_mapping m
      INNER JOIN ai_agent_tags t ON m.tag_id = t.id
      WHERE m.agent_id = ? AND t.category_key = 'age'
    `, [agentId]);
  } catch (error) {
    Logger.warn('移除年龄段标签失败:', error);
  }
}

/**
 * 获取智能体使用的 LLM 提供方列表（用于按模型分类/筛选）
 * @returns {Promise<Array<{ providerKey: string, count: number }>>}
 */
async function getAgentLLMProviders() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(`
      SELECT llm_provider_key AS providerKey, COUNT(*) AS count
      FROM ai_agents
      WHERE llm_provider_key IS NOT NULL AND llm_provider_key != ''
      GROUP BY llm_provider_key
      ORDER BY count DESC, llm_provider_key ASC
    `);
    return rows.map(r => ({ providerKey: r.providerKey || '', count: r.count || 0 }));
  } catch (error) {
    Logger.error('获取智能体LLM提供方列表失败:', error);
    throw error;
  }
}

module.exports = {
  getAllAgents,
  getAgentsPaginated,
  getAgentById,
  getAgentByKey,
  getDefaultAgent,
  createAgent,
  updateAgent,
  deleteAgent,
  incrementUsageCount,
  getAgentLLMProviders
};
