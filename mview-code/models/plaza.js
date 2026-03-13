/**
 * 广场笔记模型
 * 支持用户与智能体发布，管理员代发、定时自动发布
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 创建笔记
 */
async function createPost(data) {
  const pool = getPool();
  const {
    userId,
    userName,
    userAvatar = null,
    title = '',
    text = '',
    location = '',
    privacy = 'public',
    category = 'recommend',
    media = [],
    source = 'manual',
    agentId = null
  } = data;

  try {
    const [result] = await pool.execute(
      `INSERT INTO plaza_posts 
       (user_id, user_name, user_avatar, title, text, location, privacy, category, media, source, agent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(userId),
        userName || '用户',
        userAvatar || null,
        (title || '').substring(0, 200),
        text || '',
        (location || '').substring(0, 200),
        ['public', 'followers', 'private'].includes(privacy) ? privacy : 'public',
        (category || 'recommend').substring(0, 50),
        JSON.stringify(Array.isArray(media) ? media : []),
        ['manual', 'agent_tool', 'admin', 'scheduled'].includes(source) ? source : 'manual',
        agentId
      ]
    );
    return result.insertId;
  } catch (error) {
    Logger.error('创建广场笔记失败', { error: error.message });
    throw error;
  }
}

/**
 * 分页获取笔记列表（按分类）
 */
async function getPosts(options = {}) {
  const pool = getPool();
  const {
    category = 'recommend',
    page = 1,
    pageSize = 20,
    userId = null,
    followeeIds = null
  } = options;

  const offset = Math.max(0, (page - 1) * pageSize);
  const limit = Math.min(100, Math.max(1, pageSize));
  const params = [];

  let where = " `privacy` = 'public' ";
  if (userId) {
    where += ' AND user_id = ? ';
    params.push(String(userId));
  } else if (Array.isArray(followeeIds) && followeeIds.length > 0) {
    const placeholders = followeeIds.map(() => '?').join(',');
    where += ` AND user_id IN (${placeholders}) `;
    params.push(...followeeIds.map(String));
  }
  if (category && category !== 'recommend') {
    where += ' AND category = ? ';
    params.push(category);
  }

  try {
    const limitNum = parseInt(limit, 10) || 20;
    const offsetNum = parseInt(offset, 10) || 0;
    const [rows] = await pool.execute(
      `SELECT * FROM plaza_posts WHERE ${where} ORDER BY created_at DESC LIMIT ${limitNum} OFFSET ${offsetNum}`,
      params
    );
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total FROM plaza_posts WHERE ${where}`,
      params
    );
    const total = countRows[0]?.total || 0;
    return {
      posts: rows.map(normalizePost),
      total,
      page,
      pageSize: limit
    };
  } catch (error) {
    Logger.error('获取广场笔记失败', { error: error.message });
    throw error;
  }
}

/**
 * 获取指定用户的笔记列表（个人主页）
 */
async function getPostsByUser(userId, options = {}) {
  return getPosts({
    ...options,
    userId: String(userId)
  });
}

/**
 * 获取单条笔记
 */
async function getPostById(id) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute('SELECT * FROM plaza_posts WHERE id = ?', [id]);
    return rows[0] ? normalizePost(rows[0]) : null;
  } catch (error) {
    Logger.error('获取广场笔记失败', { error: error.message });
    throw error;
  }
}

function normalizePost(row) {
  if (!row) return null;
  let media = [];
  try {
    media = typeof row.media === 'string' ? JSON.parse(row.media || '[]') : (row.media || []);
  } catch (e) {
    media = [];
  }
  return {
    id: String(row.id),
    userId: row.user_id,
    userName: row.user_name,
    userAvatar: row.user_avatar,
    title: row.title || '',
    text: row.text || '',
    location: row.location || '',
    privacy: row.privacy || 'public',
    category: row.category || 'recommend',
    media,
    likeCount: row.like_count || 0,
    commentCount: row.comment_count || 0,
    collectCount: row.collect_count || 0,
    source: row.source || 'manual',
    agentId: row.agent_id,
    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now()
  };
}

/**
 * 获取智能体广场发布配置
 */
async function getAgentPlazaConfig(agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM ai_agent_plaza_config WHERE agent_id = ?',
      [agentId]
    );
    return rows[0] || null;
  } catch (error) {
    Logger.error('获取智能体广场配置失败', { error: error.message });
    throw error;
  }
}

/**
 * 获取所有开启定时发布的智能体配置
 */
async function getAgentsWithAutoPublish() {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT c.*, a.agent_name, a.avatar_url 
       FROM ai_agent_plaza_config c
       JOIN ai_agents a ON c.agent_id = a.id
       WHERE c.auto_publish_enabled = 1 
         AND c.can_publish = 1 
         AND a.enabled = 1
         AND c.cron_expression IS NOT NULL
         AND c.cron_expression != ''`
    );
    return rows;
  } catch (error) {
    Logger.error('获取自动发布智能体失败', { error: error.message });
    throw error;
  }
}

/**
 * 更新智能体广场配置
 */
async function upsertAgentPlazaConfig(agentId, data) {
  const pool = getPool();
  const {
    canPublish = 1,
    autoPublishEnabled = 0,
    cronExpression = null,
    contentSource = 'manual_pool',
    contentConfig = null
  } = data;

  try {
    const config = JSON.stringify(contentConfig || {});
    await pool.execute(
      `INSERT INTO ai_agent_plaza_config 
       (agent_id, can_publish, auto_publish_enabled, cron_expression, content_source, content_config)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         can_publish = VALUES(can_publish),
         auto_publish_enabled = VALUES(auto_publish_enabled),
         cron_expression = VALUES(cron_expression),
         content_source = VALUES(content_source),
         content_config = VALUES(content_config),
         updated_at = CURRENT_TIMESTAMP`,
      [agentId, canPublish ? 1 : 0, autoPublishEnabled ? 1 : 0, cronExpression || null, contentSource, config]
    );
    return true;
  } catch (error) {
    Logger.error('更新智能体广场配置失败', { error: error.message });
    throw error;
  }
}

/**
 * 更新最后自动发布时间
 */
async function updateLastAutoPublishAt(agentId) {
  const pool = getPool();
  try {
    await pool.execute(
      'UPDATE ai_agent_plaza_config SET last_auto_publish_at = NOW() WHERE agent_id = ?',
      [agentId]
    );
    return true;
  } catch (error) {
    Logger.error('更新最后自动发布时间失败', { error: error.message });
    throw error;
  }
}

/**
 * 更新笔记（仅更新可编辑字段）
 */
async function updatePost(id, data) {
  const pool = getPool();
  const {
    title,
    text,
    location,
    privacy,
    category,
    media,
    userName,
    userAvatar
  } = data;
  try {
    const updates = [];
    const values = [];
    if (title !== undefined) {
      updates.push('title = ?');
      values.push((title || '').substring(0, 200));
    }
    if (text !== undefined) {
      updates.push('text = ?');
      values.push(text || '');
    }
    if (location !== undefined) {
      updates.push('location = ?');
      values.push((location || '').substring(0, 200));
    }
    if (privacy !== undefined && ['public', 'followers', 'private'].includes(privacy)) {
      updates.push('privacy = ?');
      values.push(privacy);
    }
    if (category !== undefined) {
      updates.push('category = ?');
      values.push((category || 'recommend').substring(0, 50));
    }
    if (media !== undefined) {
      updates.push('media = ?');
      values.push(JSON.stringify(Array.isArray(media) ? media : []));
    }
    if (userName !== undefined) {
      updates.push('user_name = ?');
      values.push(userName || '用户');
    }
    if (userAvatar !== undefined) {
      updates.push('user_avatar = ?');
      values.push(userAvatar);
    }
    if (updates.length === 0) return null;
    updates.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    await pool.execute(
      `UPDATE plaza_posts SET ${updates.join(', ')} WHERE id = ?`,
      values
    );
    return getPostById(id);
  } catch (error) {
    Logger.error('更新广场笔记失败', { error: error.message });
    throw error;
  }
}

/**
 * 删除笔记
 */
async function deletePost(id) {
  const pool = getPool();
  try {
    const [result] = await pool.execute('DELETE FROM plaza_posts WHERE id = ?', [id]);
    return (result && result.affectedRows) > 0;
  } catch (error) {
    Logger.error('删除广场笔记失败', { error: error.message });
    throw error;
  }
}

module.exports = {
  createPost,
  getPosts,
  getPostsByUser,
  getPostById,
  getAgentPlazaConfig,
  getAgentsWithAutoPublish,
  upsertAgentPlazaConfig,
  updateLastAutoPublishAt,
  updatePost,
  deletePost
};
