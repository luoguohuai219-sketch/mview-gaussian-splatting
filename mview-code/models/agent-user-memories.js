/**
 * 用户-智能体长期记忆
 * 存储关键事实（如姓名、偏好）供 system_prompt 注入
 * 
 * 记忆来源：
 * 1. 实时提取（低成本）：每条对话提取关键事实，key 无前缀
 * 2. 长期汇总提取（高价值）：定期汇总对话，key 有前缀（长期偏好_、重要事件_、情感趋势_）
 * 
 * 记忆重要性（importance 1-5）：
 * 5 = 核心（姓名、生日、职业等身份信息）
 * 4 = 重要（重大生活事件、强烈偏好）
 * 3 = 普通（一般偏好、兴趣爱好）
 * 2 = 次要（情绪状态、临时计划）
 * 1 = 琐碎（聊天风格、短期话题）
 * 
 * 记忆衰减规则（模拟人类记忆 Ebbinghaus 遗忘曲线）：
 * - 核心记忆(5)：永不衰减
 * - 重要记忆(4)：30天未访问降1级
 * - 普通记忆(3)：14天未访问降1级
 * - 次要记忆(2)：7天未访问降1级
 * - 琐碎记忆(1)：3天未访问可被淘汰
 * - 被频繁访问的记忆 access_count 越高越不容易衰减（复习效应）
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

const MAX_MEMORIES_PER_AGENT = 200;

// 记忆 key → 默认重要性映射
const IMPORTANCE_MAP = {
  '用户名字': 5, '昵称': 5, '姓名': 5,
  '年龄': 5, '生日': 5, '性别': 5,
  '职业': 4, '工作': 4,
  '所在城市': 4, '地区': 4, '家乡': 4,
  '感情状态': 4, '恋爱状态': 4,
  '兴趣爱好': 3, '饮食偏好': 3, '不喜欢的': 3,
  '宠物': 3, '重要的人': 3, '家人': 3, '朋友': 3,
  '重要约定或计划': 3, '重大事件': 4,
  '最近的计划': 2, '想做的事情': 2,
  '情绪状态': 2, '今天心情': 2, '近况': 2,
  '聊天风格': 1, '称呼偏好': 2, '话题兴趣': 2,
  '提到的人物': 2, '近期关注': 2,
};

/**
 * 根据 memory_key 自动推断重要性
 */
function inferImportance(memoryKey) {
  if (!memoryKey) return 3;
  for (const [pattern, importance] of Object.entries(IMPORTANCE_MAP)) {
    if (memoryKey.includes(pattern)) return importance;
  }
  if (memoryKey.startsWith('长期偏好_')) return 3;
  if (memoryKey.startsWith('重要事件_')) return 4;
  if (memoryKey.startsWith('情感趋势_')) return 2;
  return 3;
}

/**
 * 获取用户对某智能体的记忆（供 LLM 注入）— 旧版全量检索
 * 按重要性优先排序，同时更新 access_count 和 last_accessed_at
 * 注意：新流程应使用 getRelevantMemories() 语义检索
 */
async function getMemories(userId, agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT id, memory_key, memory_value, importance, source, access_count FROM agent_user_memories
       WHERE user_id = ? AND agent_id = ?
       ORDER BY importance DESC, updated_at DESC
       LIMIT ${MAX_MEMORIES_PER_AGENT}`,
      [userId, agentId]
    );
    if (rows.length > 0) {
      const ids = rows.map(r => r.id);
      pool.execute(
        `UPDATE agent_user_memories SET access_count = access_count + 1, last_accessed_at = NOW() WHERE id IN (${ids.join(',')})`
      ).catch(() => {});
    }
    return rows;
  } catch (e) {
    Logger.error('获取用户记忆失败', { userId, agentId, error: e.message });
    return [];
  }
}

/**
 * 三层语义检索：L0(核心必注) + L1(语义 top-K) + 降级兜底
 *
 * @param {number} userId
 * @param {number} agentId
 * @param {string} currentMessage - 用户当前消息（用于语义匹配）
 * @param {Object} opts - { topK: 8 }
 * @returns {Promise<Array>} 与 getMemories 返回格式一致
 */
async function getRelevantMemories(userId, agentId, currentMessage, opts = {}) {
  const { topK = 8 } = opts;
  const pool = getPool();

  try {
    // 1. 加载该用户全部记忆（含 embedding）
    let rows;
    try {
      [rows] = await pool.execute(
        `SELECT id, memory_key, memory_value, importance, source, access_count, embedding
         FROM agent_user_memories
         WHERE user_id = ? AND agent_id = ?
         ORDER BY importance DESC, updated_at DESC
         LIMIT ${MAX_MEMORIES_PER_AGENT}`,
        [userId, agentId]
      );
    } catch (colErr) {
      // embedding 列不存在时回退到不带 embedding 的查询
      if (colErr.message && colErr.message.includes('embedding')) {
        return getMemories(userId, agentId);
      }
      throw colErr;
    }

    if (!rows || rows.length === 0) return [];

    // 2. 分离 L0（核心身份，importance=5）
    const l0 = rows.filter(r => r.importance >= 5);
    const rest = rows.filter(r => r.importance < 5);

    // 3. 尝试语义检索
    const { generateEmbedding, cosineSimilarity, isEmbeddingAvailable } = require('../services/memory-embedding.service');
    const embeddingEnabled = await isEmbeddingAvailable();

    let l1;
    if (embeddingEnabled && currentMessage && currentMessage.trim().length >= 2) {
      const msgEmbedding = await generateEmbedding(currentMessage);

      if (msgEmbedding) {
        // 为每条记忆计算综合得分：70% 语义相似度 + 30% importance 加权
        const scored = rest.map(r => {
          let memEmb = r.embedding;
          if (typeof memEmb === 'string') {
            try { memEmb = JSON.parse(memEmb); } catch (_) { memEmb = null; }
          }
          const sim = (Array.isArray(memEmb) && memEmb.length > 0)
            ? cosineSimilarity(msgEmbedding, memEmb)
            : 0;
          const impScore = (r.importance || 3) / 5;
          return { ...r, _score: sim > 0 ? 0.7 * sim + 0.3 * impScore : impScore * 0.3, _sim: sim };
        });

        scored.sort((a, b) => b._score - a._score);
        l1 = scored.slice(0, topK);

        Logger.debug('[记忆检索] 语义检索完成', {
          userId, agentId, total: rows.length, l0: l0.length,
          l1TopScore: l1[0]?._score?.toFixed(3), l1TopSim: l1[0]?._sim?.toFixed(3)
        });
      } else {
        // embedding 生成失败，按 importance 降级
        l1 = rest.slice(0, topK);
      }
    } else {
      // embedding 不可用或消息过短，按 importance 降级
      l1 = rest.slice(0, topK);
    }

    const selected = [...l0, ...l1];

    // 4. 异步更新 access_count
    if (selected.length > 0) {
      const ids = selected.map(r => r.id);
      pool.execute(
        `UPDATE agent_user_memories SET access_count = access_count + 1, last_accessed_at = NOW() WHERE id IN (${ids.join(',')})`
      ).catch(() => {});
    }

    // 清除 embedding 字段（不需要传给上层）
    return selected.map(({ embedding, _score, _sim, ...rest }) => rest);
  } catch (e) {
    Logger.error('语义记忆检索失败，回退到全量', { userId, agentId, error: e.message });
    return getMemories(userId, agentId);
  }
}

/**
 * 格式化记忆为可注入 system_prompt 的文本
 * 自动区分基础信息和长期记忆，分别呈现
 */
function formatMemoriesForPrompt(memories) {
  if (!memories || memories.length === 0) return '';

  const basicFacts = [];
  const longTermPrefs = [];
  const importantEvents = [];
  const emotionTrends = [];
  const recentContext = [];

  for (const m of memories) {
    const key = m.memory_key || '';
    const value = m.memory_value || '';
    if (!value) continue;

    if (key.startsWith('长期偏好_')) {
      longTermPrefs.push(`- ${key.replace('长期偏好_', '')}：${value}`);
    } else if (key.startsWith('重要事件_')) {
      importantEvents.push(`- ${key.replace('重要事件_', '')}：${value}`);
    } else if (key.startsWith('情感趋势_')) {
      emotionTrends.push(`- ${key.replace('情感趋势_', '')}：${value}`);
    } else {
      const imp = m.importance || 3;
      if (imp >= 3) {
        basicFacts.push(`- ${key}：${value}`);
      } else {
        recentContext.push(`- ${key}：${value}`);
      }
    }
  }

  let result = '';
  if (basicFacts.length > 0) {
    result += '已知用户信息：\n' + basicFacts.join('\n');
  }
  if (recentContext.length > 0) {
    result += '\n\n近期了解到的：\n' + recentContext.join('\n');
  }
  if (longTermPrefs.length > 0) {
    result += '\n\n用户长期偏好（从历史对话中总结）：\n' + longTermPrefs.join('\n');
  }
  if (importantEvents.length > 0) {
    result += '\n\n用户近期重要事件：\n' + importantEvents.join('\n');
  }
  if (emotionTrends.length > 0) {
    result += '\n\n用户近期情感状态：\n' + emotionTrends.join('\n');
  }

  return result.trim();
}

/**
 * 写入/更新记忆（支持 importance 和 source）
 * @param {number} userId
 * @param {number} agentId
 * @param {string} memoryKey
 * @param {string} memoryValue
 * @param {number|null} sourceMessageId
 * @param {Object} opts - { importance, source }
 */
async function upsertMemory(userId, agentId, memoryKey, memoryValue, sourceMessageId = null, opts = {}) {
  const pool = getPool();
  const importance = opts.importance || inferImportance(memoryKey);
  const source = opts.source || 'inline';

  try {
    const [existing] = await pool.execute(
      'SELECT id, importance FROM agent_user_memories WHERE user_id = ? AND agent_id = ? AND memory_key = ? LIMIT 1',
      [userId, agentId, memoryKey]
    );
    if (existing.length > 0) {
      const newImportance = (source === 'decay')
        ? importance
        : Math.max(existing[0].importance || 3, importance);
      await pool.execute(
        `UPDATE agent_user_memories SET memory_value = ?, source_message_id = ?, importance = ?, source = ?,
         updated_at = NOW() WHERE user_id = ? AND agent_id = ? AND memory_key = ?`,
        [memoryValue, sourceMessageId, newImportance, source, userId, agentId, memoryKey]
      );
      // 内容变更时异步刷新 embedding
      if (source !== 'decay') {
        generateAndSaveEmbedding(userId, agentId, memoryKey, `${memoryKey}：${memoryValue}`).catch(() => {});
      }
      return true;
    }

    // 新记忆：检查上限，淘汰最不重要且最久未访问的
    const [count] = await pool.execute(
      'SELECT COUNT(*) as c FROM agent_user_memories WHERE user_id = ? AND agent_id = ?',
      [userId, agentId]
    );
    if (count[0].c >= MAX_MEMORIES_PER_AGENT) {
      // 淘汰策略：先淘汰重要性最低的，同重要性淘汰最久未更新的
      const [oldest] = await pool.execute(
        `SELECT id FROM agent_user_memories WHERE user_id = ? AND agent_id = ?
         ORDER BY importance ASC, COALESCE(last_accessed_at, created_at) ASC LIMIT 1`,
        [userId, agentId]
      );
      if (oldest.length > 0) {
        await pool.execute('DELETE FROM agent_user_memories WHERE id = ?', [oldest[0].id]);
      }
    }

    // 尝试插入（含 importance / source 列，兼容旧表无这些列的情况）
    try {
      await pool.execute(
        `INSERT INTO agent_user_memories (user_id, agent_id, memory_key, memory_value, source_message_id, importance, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, agentId, memoryKey, memoryValue, sourceMessageId, importance, source]
      );
    } catch (insertErr) {
      if (insertErr.message && insertErr.message.includes('Unknown column')) {
        await pool.execute(
          'INSERT INTO agent_user_memories (user_id, agent_id, memory_key, memory_value, source_message_id) VALUES (?, ?, ?, ?, ?)',
          [userId, agentId, memoryKey, memoryValue, sourceMessageId]
        );
      } else {
        throw insertErr;
      }
    }

    // 异步生成 embedding（不阻塞主流程）
    generateAndSaveEmbedding(userId, agentId, memoryKey, `${memoryKey}：${memoryValue}`).catch(() => {});

    return true;
  } catch (e) {
    Logger.error('写入记忆失败', { userId, agentId, memoryKey, error: e.message });
    throw e;
  }
}

/**
 * 获取用户对某智能体的记忆条数（快速计数）
 */
async function getMemoryCount(userId, agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      'SELECT COUNT(*) as c FROM agent_user_memories WHERE user_id = ? AND agent_id = ?',
      [userId, agentId]
    );
    return rows[0]?.c || 0;
  } catch (e) {
    return 0;
  }
}

/**
 * 删除记忆
 */
async function deleteMemory(userId, agentId, memoryKey) {
  const pool = getPool();
  const [r] = await pool.execute(
    'DELETE FROM agent_user_memories WHERE user_id = ? AND agent_id = ? AND memory_key = ?',
    [userId, agentId, memoryKey]
  );
  return r.affectedRows > 0;
}

/**
 * 记忆衰减：按 Ebbinghaus 遗忘曲线定期降级不重要/不活跃的记忆
 * 建议每天执行一次
 */
async function decayMemories() {
  const pool = getPool();
  let decayed = 0;
  let removed = 0;

  try {
    // 1. 琐碎记忆(importance=1)：3天未访问 → 删除
    const [r1] = await pool.execute(
      `DELETE FROM agent_user_memories
       WHERE importance = 1
         AND COALESCE(last_accessed_at, updated_at) < DATE_SUB(NOW(), INTERVAL 3 DAY)
         AND access_count < 3`
    );
    removed += r1.affectedRows;

    // 2. 次要记忆(importance=2)：7天未访问且访问次数<5 → 降为1
    const [r2] = await pool.execute(
      `UPDATE agent_user_memories SET importance = 1, source = 'decay'
       WHERE importance = 2
         AND COALESCE(last_accessed_at, updated_at) < DATE_SUB(NOW(), INTERVAL 7 DAY)
         AND access_count < 5`
    );
    decayed += r2.affectedRows;

    // 3. 普通记忆(importance=3)：14天未访问且访问次数<10 → 降为2
    const [r3] = await pool.execute(
      `UPDATE agent_user_memories SET importance = 2, source = 'decay'
       WHERE importance = 3
         AND COALESCE(last_accessed_at, updated_at) < DATE_SUB(NOW(), INTERVAL 14 DAY)
         AND access_count < 10`
    );
    decayed += r3.affectedRows;

    // 4. 重要记忆(importance=4)：30天未访问且访问次数<15 → 降为3
    const [r4] = await pool.execute(
      `UPDATE agent_user_memories SET importance = 3, source = 'decay'
       WHERE importance = 4
         AND COALESCE(last_accessed_at, updated_at) < DATE_SUB(NOW(), INTERVAL 30 DAY)
         AND access_count < 15`
    );
    decayed += r4.affectedRows;

    // 核心记忆(importance=5)永不衰减

    if (decayed > 0 || removed > 0) {
      Logger.info(`[记忆衰减] 降级 ${decayed} 条，淘汰 ${removed} 条`);
    }
    return { decayed, removed };
  } catch (e) {
    Logger.warn('[记忆衰减] 执行失败', { error: e.message });
    return { decayed: 0, removed: 0 };
  }
}

/**
 * 管理端：分页列出用户-智能体记忆，支持按用户、智能体筛选
 */
async function listMemoriesForAdmin(opts = {}) {
  const pool = getPool();
  const { userId, agentId, page = 1, limit = 50 } = opts;
  const offset = Math.max(0, (Number(page) || 1) - 1) * Math.min(100, Math.max(1, Number(limit) || 50));
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 50));

  let where = ['1=1'];
  const params = [];
  if (userId != null && userId !== '') {
    where.push('m.user_id = ?');
    params.push(userId);
  }
  if (agentId != null && agentId !== '') {
    where.push('m.agent_id = ?');
    params.push(agentId);
  }
  const whereClause = where.join(' AND ');

  try {
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM agent_user_memories m WHERE ${whereClause}`,
      params
    );
    const total = countRows[0] ? Number(countRows[0].total) : 0;

    // 兼容旧表：动态检测是否有 importance 列
    let selectCols = 'm.id, m.user_id, m.agent_id, m.memory_key, m.memory_value, m.source_message_id, m.created_at, m.updated_at';
    try {
      const [testCols] = await pool.execute("SHOW COLUMNS FROM agent_user_memories LIKE 'importance'");
      if (testCols.length > 0) {
        selectCols += ', m.importance, m.source, m.access_count';
      }
    } catch (_) {}

    const [rows] = await pool.execute(
      `SELECT ${selectCols},
              u.phone AS user_phone, u.nickname AS user_nickname,
              a.agent_name AS agent_name, a.agent_key AS agent_key
       FROM agent_user_memories m
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN ai_agents a ON a.id = m.agent_id
       WHERE ${whereClause}
       ORDER BY m.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );
    const list = (rows || []).map(r => ({
      id: r.id,
      userId: r.user_id,
      agentId: r.agent_id,
      memoryKey: r.memory_key,
      memoryValue: r.memory_value,
      sourceMessageId: r.source_message_id,
      importance: r.importance || 3,
      source: r.source || 'unknown',
      accessCount: r.access_count || 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      userPhone: r.user_phone || null,
      userNickname: r.user_nickname || null,
      agentName: r.agent_name || null,
      agentKey: r.agent_key || null
    }));
    return { list, total };
  } catch (e) {
    Logger.error('listMemoriesForAdmin 失败', { error: e.message });
    return { list: [], total: 0 };
  }
}

/**
 * 按智能体+用户列表批量查询记忆条数
 */
async function getMemoryCountsByAgentAndUsers(agentId, userIds) {
  if (!userIds || userIds.length === 0) return {};
  const pool = getPool();
  try {
    const placeholders = userIds.map(() => '?').join(',');
    const [rows] = await pool.execute(
      `SELECT user_id, COUNT(*) AS cnt FROM agent_user_memories 
       WHERE agent_id = ? AND user_id IN (${placeholders}) 
       GROUP BY user_id`,
      [agentId, ...userIds]
    );
    const out = {};
    (rows || []).forEach(r => { out[r.user_id] = Number(r.cnt) || 0; });
    return out;
  } catch (e) {
    Logger.error('getMemoryCountsByAgentAndUsers 失败', { agentId, error: e.message });
    return {};
  }
}

/**
 * 异步为单条记忆生成 embedding 并写入数据库
 * 失败时静默跳过，不影响主流程
 */
async function generateAndSaveEmbedding(userId, agentId, memoryKey, text) {
  try {
    const { generateEmbedding, EMBEDDING_MODEL } = require('../services/memory-embedding.service');
    const embedding = await generateEmbedding(text);
    if (!embedding) return;

    const pool = getPool();
    await pool.execute(
      `UPDATE agent_user_memories SET embedding = ?, embedding_model = ?
       WHERE user_id = ? AND agent_id = ? AND memory_key = ?`,
      [JSON.stringify(embedding), EMBEDDING_MODEL, userId, agentId, memoryKey]
    );
  } catch (e) {
    // embedding 列可能不存在（旧表），静默跳过
    if (e.message && e.message.includes('Unknown column')) return;
    Logger.debug('[Embedding] 写入失败', { userId, agentId, memoryKey, error: e.message });
  }
}

module.exports = {
  getMemories,
  getRelevantMemories,
  formatMemoriesForPrompt,
  upsertMemory,
  deleteMemory,
  getMemoryCount,
  decayMemories,
  inferImportance,
  listMemoriesForAdmin,
  getMemoryCountsByAgentAndUsers,
  generateAndSaveEmbedding,
  MAX_MEMORIES_PER_AGENT,
  IMPORTANCE_MAP
};
