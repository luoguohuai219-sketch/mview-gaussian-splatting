/**
 * 长期记忆汇总提取服务
 * 
 * 定期汇总用户与智能体的对话历史，用 LLM 提取有价值的长期记忆
 * 与现有的单条对话提取（低成本方案）并行工作：
 * 
 * - 低成本方案（已有）：每条对话实时提取关键事实（名字、年龄、城市等）
 * - 长期汇总方案（本文件）：定期汇总30天对话，提取深层偏好、行为模式、重要事件等
 * 
 * 触发方式：
 * 1. 对话量达到阈值时自动触发（如50条以上）
 * 2. 管理员手动触发
 * 3. 定时任务（可选）
 * 
 * 支持模型：千问/百炼、DeepSeek、豆包（通过 getAnalysisLLMConfig 自动选择）
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// ===== 长期记忆提取 Prompt =====
const LONG_TERM_MEMORY_PROMPT = `你是一个用户行为分析专家。分析用户与AI助手的长期对话历史，提取有价值的长期记忆。

**输出要求**：仅输出一个 JSON 对象，不要输出任何其他文字。

**提取原则**：
1. 只提取用户**明确说出**的信息，不要猜测
2. 长期偏好需要**多次出现**才能提取（至少2次以上的证据）
3. 重要事件需要**明确表达**（如"我决定..."、"我计划..."）
4. confidence < 0.6 的不提取
5. 用简洁的语言总结

**输出格式**：
{
  "keyFacts": [
    {"key": "信息类型", "value": "具体内容", "confidence": 0.0-1.0}
  ],
  "longTermPreferences": [
    {"key": "偏好类型", "value": "具体描述", "confidence": 0.0-1.0}
  ],
  "importantEvents": [
    {"key": "事件类型", "value": "具体描述", "confidence": 0.0-1.0}
  ],
  "emotionTrends": [
    {"key": "情感类型", "value": "具体描述", "confidence": 0.0-1.0}
  ]
}

**各分类说明**：
- keyFacts：姓名、年龄、城市、职业、兴趣爱好等基础事实
- longTermPreferences：聊天时间偏好、话题偏好、回复风格偏好、饮食偏好等
- importantEvents：重要决定、重要计划、重要变化（如换工作、搬家、恋爱等）
- emotionTrends：近期情感变化、压力来源、快乐来源

**规则**：
- 每个分类最多5条
- 如果某个分类没有发现信息，返回空数组
- 不要重复已有的 keyFacts（如名字、城市等已由实时提取覆盖）
- 重点关注**实时提取难以捕获的**长期模式和趋势`;

// ===== 汇总提取冷却控制 =====
const extractionCache = new Map(); // userId_agentId -> { timestamp, status, messageCountAtExtraction }
const MIN_SAFETY_INTERVAL = 1 * 24 * 60 * 60 * 1000; // 最短安全间隔1天（防止极端情况重复调用）
const MIN_MESSAGES_THRESHOLD = 15; // 首次触发降低到15条（早期就开始汇总记忆）
const MESSAGE_INCREMENT_TRIGGER = 30; // 每新增30条对话触发一次提取（从50降低）
const MAX_TIME_INTERVAL = 5 * 24 * 60 * 60 * 1000; // 最大间隔5天（从7天缩短）

/**
 * 汇总提取用户的长期记忆
 * 
 * @param {number} userId - 用户ID
 * @param {number} agentId - 智能体ID
 * @param {Object} options - 可选参数
 * @param {number} options.days - 汇总的天数（默认30天）
 * @param {number} options.messageLimit - 消息条数限制（默认200条）
 * @param {boolean} options.force - 强制执行（跳过冷却检查）
 * @returns {Promise<Object|null>} 提取的长期记忆
 */
async function extractLongTermMemories(userId, agentId, options = {}) {
  const { days = 30, messageLimit = 200, force = false } = options;
  const cacheKey = `${userId}_${agentId}`;

  // 1. 安全冷却检查（最短1天，防止重复调用）
  if (!force) {
    const cached = extractionCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < MIN_SAFETY_INTERVAL) {
      const hoursLeft = Math.round((MIN_SAFETY_INTERVAL - (Date.now() - cached.timestamp)) / 3600000);
      Logger.debug(`[长期记忆] 用户 ${userId} 安全冷却中（${hoursLeft}小时后解除）`);
      return null;
    }
  }

  // 2. 检查辅助LLM是否可用
  const { getAnalysisLLMConfig, callAnalysisLLM } = require('./deepseek-topic-extractor');
  const config = await getAnalysisLLMConfig();
  if (!config.available) {
    Logger.debug('[长期记忆] 辅助LLM不可用，跳过');
    return null;
  }

  // 3. 获取智能体的虚拟用户ID（用于查询对话记录）
  let agentUserId;
  try {
    const { ensureAgentUser } = require('../models/agent-user');
    agentUserId = await ensureAgentUser(agentId);
  } catch (e) {
    Logger.warn('[长期记忆] 获取智能体虚拟用户ID失败', { agentId, error: e.message });
    return null;
  }

  // 4. 获取用户与智能体的对话历史
  const pool = getPool();
  let conversations;
  try {
    [conversations] = await pool.execute(
      `SELECT 
        m.sender_id,
        m.content,
        m.created_at
      FROM messages m
      WHERE ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
        AND m.created_at > DATE_SUB(NOW(), INTERVAL ? DAY)
        AND m.content IS NOT NULL
        AND m.content != ''
        AND m.status != 0
        AND m.message_type = 1
        AND (m.group_id IS NULL)
      ORDER BY m.created_at ASC
      LIMIT ?`,
      [userId, agentUserId, agentUserId, userId, days, messageLimit]
    );
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('[长期记忆] messages 表不存在');
      return null;
    }
    // 如果 group_id 字段不存在，去掉该条件重试
    if (e.message && e.message.includes('group_id')) {
      try {
        [conversations] = await pool.execute(
          `SELECT 
            m.sender_id,
            m.content,
            m.created_at
          FROM messages m
          WHERE ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
            AND m.created_at > DATE_SUB(NOW(), INTERVAL ? DAY)
            AND m.content IS NOT NULL
            AND m.content != ''
            AND m.status != 0
            AND m.message_type = 1
          ORDER BY m.created_at ASC
          LIMIT ?`,
          [userId, agentUserId, agentUserId, userId, days, messageLimit]
        );
      } catch (e2) {
        Logger.warn('[长期记忆] 查询对话历史失败', { userId, error: e2.message });
        return null;
      }
    } else {
      Logger.warn('[长期记忆] 查询对话历史失败', { userId, error: e.message });
      return null;
    }
  }

  if (!conversations || conversations.length < MIN_MESSAGES_THRESHOLD) {
    Logger.debug(`[长期记忆] 用户 ${userId} 对话历史不足（${conversations?.length || 0}条，最少需要${MIN_MESSAGES_THRESHOLD}条），跳过`);
    return null;
  }

  // 5. 构建对话历史文本（限制总Token，节省成本）
  const MAX_CHARS = 6000; // 约2000-3000 tokens
  let conversationText = '';
  let firstDate = null;
  let lastDate = null;

  for (const conv of conversations) {
    const content = (conv.content || '').trim();
    if (!content || content.length < 2) continue;

    // 跳过系统消息或图片链接
    if (content.startsWith('http') || content.startsWith('[图片]') || content.startsWith('[系统]')) continue;

    const date = new Date(conv.created_at).toLocaleDateString('zh-CN');
    const role = conv.sender_id === userId ? '用户' : 'AI';

    if (conversationText.length + content.length + 20 > MAX_CHARS) {
      break;
    }

    conversationText += `[${date}] ${role}：${content}\n`;

    if (!firstDate) firstDate = date;
    lastDate = date;
  }

  if (conversationText.length < 200) {
    Logger.debug(`[长期记忆] 用户 ${userId} 有效对话内容太短（${conversationText.length}字），跳过`);
    return null;
  }

  // 6. 调用LLM提取长期记忆
  try {
    Logger.info(`[长期记忆] 开始分析用户 ${userId} 的 ${conversations.length} 条对话（${firstDate} 至 ${lastDate}），使用 ${config.source}(${config.model})`);

    const analysisText = `以下是用户与AI助手的对话历史（共 ${conversations.length} 条，时间范围：${firstDate} 至 ${lastDate}）：

${conversationText}

请分析并提取有价值的长期记忆。`;

    const result = await callAnalysisLLM(
      LONG_TERM_MEMORY_PROMPT,
      analysisText,
      config
    );

    // 7. 验证和过滤提取的记忆
    const extracted = {
      keyFacts: filterMemories(result.keyFacts, 0.6),
      longTermPreferences: filterMemories(result.longTermPreferences, 0.6),
      importantEvents: filterMemories(result.importantEvents, 0.7), // 重要事件要求更高置信度
      emotionTrends: filterMemories(result.emotionTrends, 0.6)
    };

    // 8. 保存到数据库
    const { upsertMemory } = require('../models/agent-user-memories');
    let savedCount = 0;

    // 保存各类记忆（使用前缀区分来源）
    const memoryGroups = [
      { items: extracted.keyFacts, prefix: '' },
      { items: extracted.longTermPreferences, prefix: '长期偏好_' },
      { items: extracted.importantEvents, prefix: '重要事件_' },
      { items: extracted.emotionTrends, prefix: '情感趋势_' }
    ];

    // 收集所有待 embedding 的文本，批量生成
    const allMemories = [];
    for (const group of memoryGroups) {
      for (const memory of group.items) {
        const memoryKey = group.prefix + memory.key;
        const imp = group.prefix.includes('重要事件') ? 4 : (group.prefix.includes('长期偏好') ? 3 : (group.prefix ? 2 : 3));
        allMemories.push({ memoryKey, value: memory.value, importance: imp });
      }
    }

    // 批量生成 embedding（异步，不阻塞保存）
    let embeddings = [];
    try {
      const { generateEmbeddings } = require('./memory-embedding.service');
      const texts = allMemories.map(m => `${m.memoryKey}：${m.value}`);
      embeddings = await generateEmbeddings(texts);
    } catch (_) { /* embedding 不可用时静默跳过 */ }

    for (let i = 0; i < allMemories.length; i++) {
      const { memoryKey, value, importance } = allMemories[i];
      try {
        await upsertMemory(userId, agentId, memoryKey, value, null, {
          importance,
          source: 'longterm'
        });
        // 如果有 embedding，写入
        if (embeddings[i]) {
          try {
            const { EMBEDDING_MODEL } = require('./memory-embedding.service');
            const pool = getPool();
            await pool.execute(
              `UPDATE agent_user_memories SET embedding = ?, embedding_model = ?
               WHERE user_id = ? AND agent_id = ? AND memory_key = ?`,
              [JSON.stringify(embeddings[i]), EMBEDDING_MODEL, userId, agentId, memoryKey]
            );
          } catch (_) { /* 列不存在等情况，静默跳过 */ }
        }
        savedCount++;
      } catch (e) {
        Logger.warn(`[长期记忆] 保存记忆失败: ${memoryKey}`, { error: e.message });
      }
    }

    // 9. 更新冷却缓存
    extractionCache.set(cacheKey, { timestamp: Date.now(), status: 'success' });

    Logger.info(`[长期记忆] 用户 ${userId} 提取完成，保存 ${savedCount} 条长期记忆`, {
      keyFacts: extracted.keyFacts.length,
      preferences: extracted.longTermPreferences.length,
      events: extracted.importantEvents.length,
      emotions: extracted.emotionTrends.length,
      model: `${config.source}(${config.model})`
    });

    return extracted;
  } catch (e) {
    Logger.warn('[长期记忆] LLM分析失败', { userId, agentId, error: e.message });
    extractionCache.set(cacheKey, { timestamp: Date.now(), status: 'failed' });
    return null;
  }
}

/**
 * 过滤和验证记忆数组
 */
function filterMemories(memories, minConfidence) {
  if (!Array.isArray(memories)) return [];
  return memories
    .filter(m => m && m.key && m.value && typeof m.confidence === 'number' && m.confidence >= minConfidence)
    .map(m => ({
      key: String(m.key).trim().substring(0, 50),      // 限制key长度
      value: String(m.value).trim().substring(0, 200),  // 限制value长度
      confidence: Math.min(1, Math.max(0, m.confidence))
    }))
    .slice(0, 5); // 每类最多5条
}

/**
 * 检查是否需要触发长期记忆提取（对话量阈值）
 * 在聊天接口中异步调用，不阻塞主流程
 * 
 * @param {number} userId - 用户ID
 * @param {number} agentId - 智能体ID
 */
async function maybeTriggerLongTermExtraction(userId, agentId) {
  const cacheKey = `${userId}_${agentId}`;

  // 快速安全冷却检查（内存级，不查库，最短1天间隔）
  const cached = extractionCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < MIN_SAFETY_INTERVAL) {
    return; // 安全冷却期内，直接跳过
  }

  try {
    const pool = getPool();

    let agentUserId;
    try {
      const { ensureAgentUser } = require('../models/agent-user');
      agentUserId = await ensureAgentUser(agentId);
    } catch (e) {
      return; // 获取不到虚拟用户ID，跳过
    }

    // 1. 查询上次提取的时间
    const [memRows] = await pool.execute(
      `SELECT updated_at FROM agent_user_memories 
       WHERE user_id = ? AND agent_id = ? AND memory_key LIKE '长期偏好_%'
       ORDER BY updated_at DESC LIMIT 1`,
      [userId, agentId]
    ).catch(() => [[]]);

    const lastExtractionTime = memRows.length > 0 
      ? new Date(memRows[0].updated_at) 
      : null;

    // 2. 查询上次提取以来的新对话数量
    let newMessageCount = 0;
    let totalMessageCount = 0;

    if (lastExtractionTime) {
      // 有提取记录：计算上次提取后的新消息数
      const [newCountRows] = await pool.execute(
        `SELECT COUNT(*) as c FROM messages 
         WHERE sender_id = ? AND receiver_id = ?
           AND created_at > ?
           AND status != 0 AND message_type = 1`,
        [userId, agentUserId, lastExtractionTime]
      );
      newMessageCount = newCountRows[0]?.c || 0;

      // 同时查总量（用于日志）
      const [totalRows] = await pool.execute(
        `SELECT COUNT(*) as c FROM messages 
         WHERE sender_id = ? AND receiver_id = ?
           AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
           AND status != 0 AND message_type = 1`,
        [userId, agentUserId]
      );
      totalMessageCount = totalRows[0]?.c || 0;
    } else {
      // 从未提取过：查30天内总量
      const [countRows] = await pool.execute(
        `SELECT COUNT(*) as c FROM messages 
         WHERE sender_id = ? AND receiver_id = ?
           AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
           AND status != 0 AND message_type = 1`,
        [userId, agentUserId]
      );
      totalMessageCount = countRows[0]?.c || 0;
      newMessageCount = totalMessageCount; // 全部都是"新的"
    }

    // 3. 判断是否触发提取
    let shouldTrigger = false;
    let triggerReason = '';

    if (!lastExtractionTime) {
      // 首次提取：达到30条即触发
      if (totalMessageCount >= MIN_MESSAGES_THRESHOLD) {
        shouldTrigger = true;
        triggerReason = `首次提取（总量${totalMessageCount}条 >= ${MIN_MESSAGES_THRESHOLD}）`;
      }
    } else {
      const timeSinceLastExtraction = Date.now() - lastExtractionTime.getTime();

      // 对话量驱动：每新增50条触发一次
      if (newMessageCount >= MESSAGE_INCREMENT_TRIGGER) {
        shouldTrigger = true;
        triggerReason = `新增${newMessageCount}条对话（>= ${MESSAGE_INCREMENT_TRIGGER}条触发）`;
      }
      // 时间兜底：超过7天且有新对话，也触发
      else if (timeSinceLastExtraction >= MAX_TIME_INTERVAL && newMessageCount >= 10) {
        shouldTrigger = true;
        triggerReason = `已超${Math.round(timeSinceLastExtraction / 86400000)}天 + ${newMessageCount}条新对话（时间兜底）`;
      }
    }

    if (shouldTrigger) {
      Logger.info(`[长期记忆] 用户 ${userId} 触发长期记忆提取 — ${triggerReason}`);
      await extractLongTermMemories(userId, agentId);
    }
  } catch (e) {
    Logger.debug('[长期记忆] 阈值检查失败（不影响主流程）', { userId, error: e.message });
  }
}

/**
 * 获取用户的长期记忆摘要（管理员查看用）
 * 
 * @param {number} userId - 用户ID
 * @param {number} agentId - 智能体ID
 * @returns {Promise<Object>} 长期记忆摘要
 */
async function getLongTermMemorySummary(userId, agentId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT memory_key, memory_value, updated_at 
       FROM agent_user_memories 
       WHERE user_id = ? AND agent_id = ?
       ORDER BY updated_at DESC`,
      [userId, agentId]
    );

    const summary = {
      keyFacts: [],
      longTermPreferences: [],
      importantEvents: [],
      emotionTrends: [],
      other: []
    };

    for (const row of rows) {
      const item = {
        key: row.memory_key,
        value: row.memory_value,
        updatedAt: row.updated_at
      };

      if (row.memory_key.startsWith('长期偏好_')) {
        summary.longTermPreferences.push(item);
      } else if (row.memory_key.startsWith('重要事件_')) {
        summary.importantEvents.push(item);
      } else if (row.memory_key.startsWith('情感趋势_')) {
        summary.emotionTrends.push(item);
      } else {
        summary.keyFacts.push(item);
      }
    }

    return summary;
  } catch (e) {
    Logger.warn('[长期记忆] 获取摘要失败', { userId, agentId, error: e.message });
    return null;
  }
}

module.exports = {
  extractLongTermMemories,
  maybeTriggerLongTermExtraction,
  getLongTermMemorySummary,
  MIN_MESSAGES_THRESHOLD,
  MESSAGE_INCREMENT_TRIGGER,
  MAX_TIME_INTERVAL,
  MIN_SAFETY_INTERVAL
};
