/**
 * 智能体推荐模型
 * score = α * 兴趣匹配度 + β * 热度(usage_count) + γ * 新鲜度
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');
const { getFolloweeIds } = require('./follow');

// 场景 -> 偏好 tag_key（性格/爱好）
const SCENE_TAG_KEYS = {
  'feeling_down': ['empathetic', 'optimistic', 'calm'],     // 心情不好
  'want_chat': ['outgoing', 'humorous', 'optimistic'],      // 想聊天
  'want_learn': ['analytical', 'logical', 'serious'],       // 想学习
  'want_relax': ['calm', 'humorous', 'creative'],           // 想放松
  'want_inspire': ['creative', 'optimistic', 'analytical']  // 想灵感
};

/**
 * 获取用户兴趣标签（从关注的智能体聚合）
 */
async function getUserInterestTagKeys(userId) {
  const { agentIds } = await getFolloweeIds(userId);
  if (!agentIds || agentIds.length === 0) return [];
  const pool = getPool();
  const placeholders = agentIds.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT DISTINCT t.tag_key FROM ai_agent_tag_mapping m
     JOIN ai_agent_tags t ON m.tag_id = t.id
     WHERE m.agent_id IN (${placeholders})
       AND t.enabled = 1
       AND t.category_key IN ('hobby','personality')`,
    agentIds
  );
  return rows.map(r => r.tag_key);
}

/**
 * 获取智能体推荐列表
 * @param {Object} options - { userId, scene, limit, page }
 */
async function getRecommendedAgents(options = {}) {
  const pool = getPool();
  const {
    userId = null,
    scene = null,
    limit = 20,
    page = 1
  } = options;

  const offset = Math.max(0, (page - 1) * limit);
  const limitNum = Math.min(50, Math.max(1, limit));

  try {
    const [agents] = await pool.execute(
      `SELECT id, agent_key, agent_name, description, avatar_url, usage_count, priority, created_at, personality
       FROM ai_agents WHERE enabled = 1 ORDER BY priority ASC, id ASC`
    );
    if (agents.length === 0) {
      return { agents: [], total: 0, page: 1, pageSize: limitNum };
    }

    const agentIds = agents.map(a => a.id);

    // 获取所有智能体的 tag_key、tag_name（hobby, personality）
    const [tagRows] = await pool.execute(
      `SELECT m.agent_id, t.tag_key, t.tag_name, t.category_key
       FROM ai_agent_tag_mapping m
       JOIN ai_agent_tags t ON m.tag_id = t.id
       WHERE m.agent_id IN (${agentIds.map(() => '?').join(',')})
         AND t.enabled = 1
         AND t.category_key IN ('hobby','personality')`,
      agentIds
    );
    const agentTagMap = {};
    const agentTagListMap = {};
    tagRows.forEach(r => {
      if (!agentTagMap[r.agent_id]) agentTagMap[r.agent_id] = [];
      agentTagMap[r.agent_id].push(r.tag_key);
      if (!agentTagListMap[r.agent_id]) agentTagListMap[r.agent_id] = [];
      agentTagListMap[r.agent_id].push({ tag_key: r.tag_key, tag_name: r.tag_name || r.tag_key });
    });

    let userTagKeys = [];
    if (userId) {
      userTagKeys = await getUserInterestTagKeys(userId);
    }

    const sceneTagKeys = scene && SCENE_TAG_KEYS[scene] ? SCENE_TAG_KEYS[scene] : [];
    const preferredTags = [...new Set([...userTagKeys, ...sceneTagKeys])];

    const maxUsage = Math.max(...agents.map(a => (a.usage_count || 0)), 1);
    const now = Date.now();

    const scored = agents.map(a => {
      const tags = agentTagMap[a.id] || [];
      const matchCount = preferredTags.length > 0
        ? tags.filter(t => preferredTags.includes(t)).length
        : 0;
      const interestMatch = preferredTags.length > 0
        ? matchCount / preferredTags.length
        : 0.5;
      const usageNorm = (a.usage_count || 0) / maxUsage;
      const createdTs = a.created_at ? new Date(a.created_at).getTime() : 0;
      const freshness = createdTs > 0 ? Math.max(0, 1 - (now - createdTs) / (365 * 24 * 3600 * 1000)) : 0.5;

      const alpha = 0.5;
      const beta = 0.3;
      const gamma = 0.2;
      const score = alpha * interestMatch + beta * usageNorm + gamma * freshness;

      return {
        ...a,
        _score: score,
        _interestMatch: interestMatch
      };
    });

    scored.sort((a, b) => b._score - a._score);

    const paginated = scored.slice(offset, offset + limitNum);
    const result = paginated.map(a => {
      const { _score, _interestMatch, ...rest } = a;
      rest.tags = agentTagListMap[a.id] || [];
      return rest;
    });

    return {
      agents: result,
      total: scored.length,
      page,
      pageSize: limitNum
    };
  } catch (e) {
    Logger.error('智能体推荐失败', { error: e.message });
    throw e;
  }
}

module.exports = {
  getRecommendedAgents,
  SCENE_TAG_KEYS
};
