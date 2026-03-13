/**
 * 辅助分析LLM服务（话题提取 / 记忆提取 / 意图情感分析）
 * 
 * 用途：利用 LLM 从用户聊天内容中提取话题、记忆和兴趣偏好
 * 比简单关键词匹配更准确，能理解上下文和隐含意图
 * 
 * 支持模型（按优先级查找）：
 * 1. 千问/百炼（阿里云）— 推荐，指令遵循好，JSON输出稳定
 * 2. DeepSeek — 备选
 * 3. 火山引擎/豆包 — 备选
 * 
 * 配置来源（优先级）：
 * 1. ai_model_api_mapping 中关联的 provider
 * 2. llm_provider_config 中的 provider
 * 3. 环境变量兜底
 * 
 * 注意：此服务异步调用，不阻塞主流程。调用频率受限（每用户每天最多分析1次）
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// ===== 配置 =====
const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode';
const DEFAULT_MODEL = 'qwen-plus';

// 话题分类体系（与关键词版保持一致，方便对接推荐系统）
const TOPIC_CATEGORIES = {
  tech: '科技/编程',
  emotion: '情感/心理',
  work: '职场/工作',
  food: '美食/烹饪',
  travel: '旅行/出游',
  learning: '学习/教育',
  entertainment: '影视/游戏/音乐',
  health: '健康/运动',
  creative: '创作/艺术',
  relationship: '社交/人际关系',
  finance: '理财/投资',
  lifestyle: '生活方式',
  pets: '宠物',
  fashion: '时尚/穿搭',
  news: '时事/新闻',
  philosophy: '思考/哲学',
  parenting: '育儿/家庭'
};

// 话题提取 System Prompt
const TOPIC_EXTRACTION_PROMPT = `你是一个话题分析助手。分析用户的聊天内容，提取用户感兴趣的话题。

**输出要求**：仅输出一个 JSON 对象，不要输出任何其他文字。

**话题分类**（只能从以下类别中选择）：
${Object.entries(TOPIC_CATEGORIES).map(([key, name]) => `- ${key}: ${name}`).join('\n')}

**输出格式**：
{
  "topics": [
    { "key": "话题key", "score": 0.0-1.0的置信度, "keywords": ["提取到的关键词"] },
    ...
  ],
  "user_traits": {
    "mood": "积极/消极/中性",
    "communication_style": "简洁/详细/随意/正式",
    "age_group": "estimated age range or null"
  }
}

**分析规则**：
1. score 表示用户对该话题的兴趣强度（0.1=偶尔提及, 0.5=有兴趣, 0.8=非常感兴趣, 1.0=核心兴趣）
2. 最多返回 8 个话题
3. 只返回有证据支撑的话题，不要猜测
4. keywords 提取用户原文中的关键词（最多3个）
5. user_traits 中无法判断的字段填 null`;

// 记忆增强提取 System Prompt
const MEMORY_EXTRACTION_PROMPT = `你是一个用户信息提取助手。从用户的聊天消息中尽可能多地提取有价值的个人信息。

**输出要求**：仅输出一个 JSON 对象，不要输出任何其他文字。

**输出格式**：
{
  "memories": [
    { "key": "信息类型", "value": "提取到的值", "confidence": 0.0-1.0, "importance": 1-5 },
    ...
  ]
}

**可提取的信息类型（尽可能多提取）**：
核心身份(importance=5)：用户名字/昵称、年龄/生日、性别
重要背景(importance=4)：职业/工作、所在城市/地区、家乡、感情状态、重大生活事件
日常偏好(importance=3)：兴趣爱好、饮食偏好、不喜欢的事物、宠物、重要的人(家人/朋友名字)
近期动态(importance=2)：最近的计划、想做的事情、近况/近期关注、情绪状态、今天发生的事
交流特征(importance=1-2)：聊天时间偏好、称呼偏好、话题兴趣、提到的人物、语气风格

**规则**：
1. 只提取用户明确说出或强烈暗示的信息，不要凭空推测
2. confidence 表示确定程度（0.4=有线索, 0.6=可能, 0.8=比较确定, 1.0=非常确定）
3. importance 表示信息重要性（1=琐碎 2=次要 3=普通 4=重要 5=核心）
4. 如果没有发现任何信息，返回空数组 {"memories": []}
5. 忽略用户在问问题而非陈述的情况（如"你几岁"不是用户信息）
6. 宁可多提取、低置信度，也不要漏掉有价值的信息
7. 即使是简短对话（如"我下班了"→ 近况=刚下班），也要尝试提取
8. 从对话语境推断：如用户说"加班到现在"→ 近况=加班中，情绪状态=可能疲惫`;

// ===== 获取辅助分析LLM配置（千问优先 → DeepSeek → 豆包 → 环境变量）=====
async function getDeepSeekConfig() {
  try {
    const { getBestAvailableProvider } = require('../models/ai-model-api-mapping');
    
    // 优先级1：千问/百炼（指令遵循好，JSON输出稳定，成本低）
    for (const modelKey of ['qwen-plus', 'qwen-plus-latest', 'qwen-turbo', 'qwen-max']) {
      try {
        const provider = await getBestAvailableProvider(modelKey);
        if (provider) {
          const baseUrl = extractValue(provider.base_url, provider.base_urls);
          const apiKey = extractValue(provider.api_key, provider.api_keys);
          const model = extractValue(provider.model_name, provider.model_names) || 'qwen-plus';
          if (baseUrl && apiKey) {
            Logger.debug('[辅助LLM] 使用千问/百炼', { model, source: modelKey });
            return { baseUrl: normalizeBaseUrl(baseUrl), apiKey, model, available: true, source: modelKey };
          }
        }
      } catch (e) { /* 继续 */ }
    }

    // 优先级2：DeepSeek（原有逻辑）
    for (const modelKey of ['deepseek-topic', 'deepseek-v3', 'deepseek-chat']) {
      try {
        const provider = await getBestAvailableProvider(modelKey);
        if (provider) {
          const baseUrl = extractValue(provider.base_url, provider.base_urls);
          const apiKey = extractValue(provider.api_key, provider.api_keys);
          const model = extractValue(provider.model_name, provider.model_names) || 'deepseek-chat';
          if (baseUrl && apiKey) {
            Logger.debug('[辅助LLM] 使用DeepSeek', { model, source: modelKey });
            return { baseUrl: normalizeBaseUrl(baseUrl), apiKey, model, available: true, source: modelKey };
          }
        }
      } catch (e) { /* 继续 */ }
    }
    
    // 优先级3：豆包/火山引擎
    for (const modelKey of ['doubao-pro-4k', 'doubao-lite-4k', 'doubao-pro-32k']) {
      try {
        const provider = await getBestAvailableProvider(modelKey);
        if (provider) {
          const baseUrl = extractValue(provider.base_url, provider.base_urls);
          const apiKey = extractValue(provider.api_key, provider.api_keys);
          const model = extractValue(provider.model_name, provider.model_names) || modelKey;
          if (baseUrl && apiKey) {
            Logger.debug('[辅助LLM] 使用豆包/火山引擎', { model, source: modelKey });
            return { baseUrl: normalizeBaseUrl(baseUrl), apiKey, model, available: true, source: modelKey };
          }
        }
      } catch (e) { /* 继续 */ }
    }

    // 优先级4：从 llm_provider_config 表查找（按provider_key）
    const { getLLMProviderConfig } = require('../models/llm-config');
    for (const providerKey of ['bailian', 'dashscope', 'aliyun', 'aliyun-deepseek', 'deepseek', 'volcengine']) {
      try {
        const config = await getLLMProviderConfig(providerKey);
        if (config) {
          const baseUrl = (config.baseUrl || '').replace(/\/$/, '');
          const apiKey = config.apiKey || (config.apiKeys && config.apiKeys[0]);
          const model = config.modelName || (config.modelNames && config.modelNames[0]) || DEFAULT_MODEL;
          if (baseUrl && apiKey) {
            Logger.debug('[辅助LLM] 从provider配置获取', { provider: providerKey, model });
            return { baseUrl: normalizeBaseUrl(baseUrl), apiKey, model, available: true, source: providerKey };
          }
        }
      } catch (e) { /* 继续 */ }
    }
    
    // 优先级5：从所有已启用的provider中找一个能用的
    try {
      const { getAllEnabledLLMProviders } = require('../models/llm-config');
      const allProviders = await getAllEnabledLLMProviders();
      if (allProviders && allProviders.length > 0) {
        // 优先选择非主聊天模型（避免影响主对话），找第一个有apiKey的
        for (const p of allProviders) {
          const baseUrl = p.baseUrl || (p.baseUrls && p.baseUrls[0]);
          const apiKey = p.apiKey || (p.apiKeys && p.apiKeys[0]);
          if (baseUrl && apiKey) {
            const model = p.modelName || (p.modelNames && p.modelNames[0]) || DEFAULT_MODEL;
            Logger.debug('[辅助LLM] 使用任意可用provider', { provider: p.providerKey, model });
            return { baseUrl: normalizeBaseUrl(baseUrl), apiKey, model, available: true, source: p.providerKey };
          }
        }
      }
    } catch (e) { /* 继续 */ }
  } catch (e) {
    Logger.warn('[辅助LLM] 从数据库获取配置失败', { error: e.message });
  }

  // 优先级6：环境变量兜底（DeepSeek或千问）
  const qwenKey = process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY;
  if (qwenKey) {
    return { 
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', 
      apiKey: qwenKey, 
      model: process.env.QWEN_MODEL || 'qwen-plus', 
      available: true, source: 'env-qwen' 
    };
  }
  
  const dsKey = process.env.DEEPSEEK_API_KEY;
  if (dsKey) {
    const dsBase = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
    return { baseUrl: dsBase, apiKey: dsKey, model: process.env.DEEPSEEK_MODEL || 'deepseek-chat', available: true, source: 'env-deepseek' };
  }

  Logger.warn('[辅助LLM] 未找到任何可用的LLM配置，辅助AI功能将降级');
  return { available: false };
}

// 别名导出（向后兼容 + 语义清晰）
const getAnalysisLLMConfig = getDeepSeekConfig;

/**
 * 规范化 baseUrl（确保以 /v1 结尾用于 OpenAI 兼容接口）
 */
function normalizeBaseUrl(url) {
  if (!url) return url;
  url = url.replace(/\/+$/, '');
  // 百炼的 compatible-mode 路径已经包含 /v1
  if (url.includes('/compatible-mode/v1')) return url;
  if (url.includes('/compatible-mode')) return url + '/v1';
  // 其他provider，确保有 /v1
  if (!url.endsWith('/v1')) {
    // 但不要给已有路径的URL加 /v1（如 api.deepseek.com 本身就是根路径）
    // DeepSeek / OpenAI 兼容的 endpoint 直接用 baseUrl + /chat/completions
  }
  return url;
}

function extractValue(direct, jsonArray) {
  if (direct) return direct;
  if (!jsonArray) return null;
  if (Array.isArray(jsonArray)) return jsonArray[0];
  try { return JSON.parse(jsonArray)[0]; } catch { return null; }
}

// ===== 调用辅助LLM API（OpenAI兼容格式，适用于千问/DeepSeek/豆包）=====
async function callAnalysisLLM(systemPrompt, userContent, config) {
  // 构建请求URL：baseUrl可能已包含 /v1，也可能不包含
  let url = config.baseUrl;
  if (!url.endsWith('/chat/completions')) {
    if (!url.endsWith('/v1')) {
      url += '/v1';
    }
    url += '/chat/completions';
  }

  const body = {
    model: config.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ],
    temperature: 0.1,  // 低温度，确保输出稳定
    max_tokens: 1024
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`辅助LLM(${config.source}) API ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error(`辅助LLM(${config.source}) 未返回有效内容`);

  // 清理可能的 markdown 包裹
  const jsonStr = content.replace(/^```(?:json)?\n?|\n?```$/g, '').trim();
  return JSON.parse(jsonStr);
}

// 向后兼容别名
const callDeepSeek = callAnalysisLLM;

// ===== 话题频率控制（P1：动态冷却时间）=====
const topicAnalysisCache = new Map(); // userId -> { timestamp, result }
const ANALYSIS_COOLDOWN_LONG = 12 * 60 * 60 * 1000; // 最长12小时（效果优先，从24h缩短）
const ANALYSIS_COOLDOWN_SHORT = 2 * 60 * 60 * 1000; // 最短2小时（效果优先，从4h缩短）

/**
 * 计算动态冷却时间（基于用户消息量）
 * @param {number} userId - 用户ID
 * @returns {Promise<number>} 冷却时间（毫秒）
 */
async function calculateDynamicCooldown(userId) {
  try {
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT COUNT(*) as msg_count
       FROM messages
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)`,
      [userId]
    );
    
    const msgCount = rows[0]?.msg_count || 0;
    
    // 动态冷却（效果优先 — 全部缩短）：
    // - 0-10条：12小时（新用户也要及时分析）
    // - 11-30条：6小时（正常用户）
    // - 31-50条：4小时（活跃用户）
    // - 50+条：2小时（高活跃用户）
    if (msgCount === 0) return ANALYSIS_COOLDOWN_LONG;
    if (msgCount <= 10) return ANALYSIS_COOLDOWN_LONG;
    if (msgCount <= 30) return 6 * 60 * 60 * 1000;
    if (msgCount <= 50) return 4 * 60 * 60 * 1000;
    return ANALYSIS_COOLDOWN_SHORT;
  } catch (e) {
    Logger.warn('[话题分析] 计算冷却时间失败，使用默认值', { error: e.message });
    return ANALYSIS_COOLDOWN_LONG;
  }
}

/**
 * 使用 DeepSeek 提取聊天话题
 * 
 * @param {number} userId - 用户ID
 * @param {Object} options - 可选参数
 * @param {number} options.messageLimit - 分析的消息条数（默认50）
 * @param {boolean} options.force - 强制分析（跳过冷却）
 * @returns {Promise<{ topics: Array, userTraits: Object, source: string } | null>}
 */
async function extractTopicsWithDeepSeek(userId, options = {}) {
  const { messageLimit = 50, force = false } = options;

  // 1. 检查冷却时间（P1：动态冷却）
  if (!force) {
    const cached = topicAnalysisCache.get(userId);
    if (cached) {
      const cooldown = await calculateDynamicCooldown(userId);
      if (Date.now() - cached.timestamp < cooldown) {
        Logger.debug(`[话题提取] 用户 ${userId} 在冷却期内（${Math.round(cooldown / 3600000)}小时），返回缓存结果`);
        return cached.result;
      }
    }
  }

  // 2. 检查辅助LLM是否可用
  const config = await getDeepSeekConfig();
  if (!config.available) {
    Logger.debug('[话题提取] 辅助LLM不可用（千问/DeepSeek/豆包均未配置），跳过LLM话题提取');
    return null;
  }

  // 3. 获取用户最近聊天内容
  const pool = getPool();
  let messages;
  try {
    [messages] = await pool.execute(
      `SELECT content FROM messages 
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       ORDER BY created_at DESC
       LIMIT ${messageLimit}`,
      [userId]
    );
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('[话题提取] messages 表不存在');
      return null;
    }
    throw e;
  }

  if (!messages || messages.length === 0) {
    Logger.debug(`[话题提取] 用户 ${userId} 没有最近消息`);
    return null;
  }

  // 4. 拼接消息（限制总长度，节省 Token）
  const MAX_CHARS = 3000;
  let combinedText = '';
  for (const m of messages) {
    if (!m.content) continue;
    const text = m.content.trim();
    if (combinedText.length + text.length > MAX_CHARS) break;
    combinedText += text + '\n';
  }

  if (combinedText.length < 20) {
    Logger.debug(`[话题提取] 用户 ${userId} 消息内容太短，跳过`);
    return null;
  }

  // 5. 调用 DeepSeek 提取话题
  try {
    Logger.info(`[话题提取] 开始用 ${config.source}(${config.model}) 分析用户 ${userId} 的 ${messages.length} 条消息`);

    const result = await callAnalysisLLM(
      TOPIC_EXTRACTION_PROMPT,
      `以下是用户最近的聊天消息（共 ${messages.length} 条），请分析用户的兴趣话题：\n\n${combinedText}`,
      config
    );

    // 6. 验证和规范化结果
    const topics = (result.topics || [])
      .filter(t => t.key && TOPIC_CATEGORIES[t.key] && typeof t.score === 'number')
      .map(t => ({
        key: t.key,
        name: TOPIC_CATEGORIES[t.key],
        score: Math.min(1, Math.max(0, t.score)),
        keywords: Array.isArray(t.keywords) ? t.keywords.slice(0, 3) : []
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    const userTraits = result.user_traits || {};

    const output = { topics, userTraits, source: 'deepseek', analyzedMessages: messages.length };

    // 7. 缓存结果
    topicAnalysisCache.set(userId, { timestamp: Date.now(), result: output });

    // 8. 持久化到数据库（异步，不阻塞返回）
    saveTopicsToDB(userId, topics).catch(e => 
      Logger.warn('[话题提取] 保存话题到数据库失败', { error: e.message })
    );

    Logger.info(`[话题提取] 用户 ${userId} 提取到 ${topics.length} 个话题`, {
      topics: topics.map(t => `${t.key}(${t.score})`).join(', ')
    });

    return output;
  } catch (e) {
    Logger.warn(`[话题提取] LLM分析失败(${config.source})`, { userId, error: e.message });
    return null;
  }
}

/**
 * 使用 DeepSeek 从单条对话中提取用户记忆
 * 比正则更准确，能理解上下文
 * 
 * @param {number} userId - 用户ID
 * @param {number} agentId - 智能体ID
 * @param {string} userInput - 用户输入
 * @param {string} assistantResponse - 智能体回复
 * @returns {Promise<Array<{key: string, value: string, confidence: number}> | null>}
 */
async function extractMemoriesWithDeepSeek(userId, agentId, userInput, assistantResponse, opts = {}) {
  const minLen = opts.earlyStage ? 2 : 6;
  if (!userInput || userInput.trim().length < minLen) return null;

  const config = await getDeepSeekConfig();
  if (!config.available) return null;

  try {
    const dialogText = `用户说: ${userInput.trim()}\nAI回复: ${(assistantResponse || '').trim().slice(0, 300)}`;

    const prompt = opts.earlyStage
      ? MEMORY_EXTRACTION_PROMPT + '\n\n**特别注意**：这是与用户的早期对话，请尽可能多地提取信息，哪怕是不太确定的线索也要记录（confidence可以低至0.4）。初次印象很重要！'
      : MEMORY_EXTRACTION_PROMPT;

    const result = await callAnalysisLLM(
      prompt,
      dialogText,
      config
    );

    const confidenceThreshold = opts.earlyStage ? 0.3 : 0.4;
    const saveThreshold = opts.earlyStage ? 0.4 : 0.5;

    const memories = (result.memories || [])
      .filter(m => m.key && m.value && m.confidence >= confidenceThreshold)
      .map(m => ({
        key: m.key,
        value: String(m.value).trim(),
        confidence: Math.min(1, Math.max(0, m.confidence)),
        importance: Math.min(5, Math.max(1, m.importance || 3))
      }));

    if (memories.length > 0) {
      Logger.info(`[记忆提取-LLM] 用户 ${userId} 通过${config.source}(${config.model})提取到 ${memories.length} 条信息${opts.earlyStage ? '(早期加速)' : ''}`, {
        keys: memories.map(m => `${m.key}(${m.confidence})`).join(', ')
      });

      const { upsertMemory } = require('../models/agent-user-memories');
      for (const m of memories) {
        if (m.confidence >= saveThreshold) {
          await upsertMemory(userId, agentId, m.key, m.value, null, {
            importance: m.importance,
            source: 'deepseek'
          });
        }
      }
    }

    return memories;
  } catch (e) {
    Logger.warn('[记忆提取-LLM] 失败', { userId, agentId, error: e.message });
    return null;
  }
}

// ===== 话题持久化 =====
async function saveTopicsToDB(userId, topics) {
  if (!topics || topics.length === 0) return;
  
  const pool = getPool();
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_topic_preferences (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        topic_key VARCHAR(50) NOT NULL,
        topic_name VARCHAR(100),
        score DECIMAL(3,2) DEFAULT 0.5,
        keywords JSON,
        source ENUM('keyword', 'deepseek', 'manual') DEFAULT 'deepseek',
        analyzed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_topic (user_id, topic_key),
        INDEX idx_user_score (user_id, score DESC)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 使用 UPSERT 更新话题分数
    for (const topic of topics) {
      await pool.execute(
        `INSERT INTO user_topic_preferences 
         (user_id, topic_key, topic_name, score, keywords, source, analyzed_at)
         VALUES (?, ?, ?, ?, ?, 'deepseek', NOW())
         ON DUPLICATE KEY UPDATE
           score = VALUES(score),
           topic_name = VALUES(topic_name),
           keywords = VALUES(keywords),
           source = VALUES(source),
           analyzed_at = VALUES(analyzed_at)`,
        [userId, topic.key, topic.name, topic.score, JSON.stringify(topic.keywords)]
      );
    }
  } catch (e) {
    // 静默失败
    Logger.warn('[话题持久化] 失败', { userId, error: e.message });
  }
}

/**
 * 获取用户的话题偏好（优先从DB缓存读取，避免频繁调用LLM）
 * 
 * @param {number} userId
 * @returns {Promise<Array<{key: string, name: string, score: number}>>}
 */
async function getUserTopicPreferences(userId) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT topic_key, topic_name, score, keywords, source, analyzed_at
       FROM user_topic_preferences
       WHERE user_id = ? AND analyzed_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
       ORDER BY score DESC
       LIMIT 10`,
      [userId]
    );
    return rows.map(r => ({
      key: r.topic_key,
      name: r.topic_name,
      score: parseFloat(r.score),
      keywords: r.keywords ? JSON.parse(r.keywords) : [],
      source: r.source,
      analyzedAt: r.analyzed_at
    }));
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return [];
    Logger.warn('[话题偏好] 查询失败', { userId, error: e.message });
    return [];
  }
}

/**
 * 混合话题分析：优先使用 DeepSeek，不可用时回退到关键词匹配
 * 
 * @param {number} userId
 * @param {Object} keywordTopics - 关键词匹配的话题结果（来自 analyzeChatTopics）
 * @returns {Promise<Object>} 合并后的话题分数
 */
async function getHybridTopicAnalysis(userId, keywordTopics = {}) {
  // 1. 尝试获取 DeepSeek 分析结果（从缓存或DB）
  const deepseekTopics = await getUserTopicPreferences(userId);

  // 2. 如果没有 DeepSeek 结果，尝试触发一次分析
  if (deepseekTopics.length === 0) {
    const freshResult = await extractTopicsWithDeepSeek(userId, { force: false });
    if (freshResult && freshResult.topics.length > 0) {
      return mergeTopicSources(freshResult.topics.reduce((acc, t) => {
        acc[t.key] = t.score * 10; // 归一化到关键词同级别
        return acc;
      }, {}), keywordTopics);
    }
  }

  // 3. 有 DeepSeek 结果，与关键词结果融合
  if (deepseekTopics.length > 0) {
    const deepseekMap = {};
    deepseekTopics.forEach(t => {
      deepseekMap[t.key] = t.score * 10; // 归一化
    });
    return mergeTopicSources(deepseekMap, keywordTopics);
  }

  // 4. 只有关键词结果
  return keywordTopics;
}

/**
 * 融合两个话题源的分数
 * DeepSeek 权重 0.7，关键词权重 0.3
 */
function mergeTopicSources(deepseekTopics, keywordTopics) {
  const allKeys = new Set([...Object.keys(deepseekTopics), ...Object.keys(keywordTopics)]);
  const merged = {};

  allKeys.forEach(key => {
    const dsScore = deepseekTopics[key] || 0;
    const kwScore = keywordTopics[key] || 0;

    if (dsScore > 0 && kwScore > 0) {
      // 两个源都有：加权融合（DeepSeek权重更高）
      merged[key] = dsScore * 0.7 + kwScore * 0.3;
    } else if (dsScore > 0) {
      // 只有 DeepSeek：权重稍降（可能是关键词未覆盖的话题）
      merged[key] = dsScore * 0.8;
    } else {
      // 只有关键词：权重稍降
      merged[key] = kwScore * 0.6;
    }
  });

  // 按分数排序
  return Object.entries(merged)
    .sort((a, b) => b[1] - a[1])
    .reduce((acc, [key, score]) => {
      acc[key] = Math.round(score * 100) / 100;
      return acc;
    }, {});
}

/**
 * 检查辅助LLM（话题提取等）是否可用
 */
async function isDeepSeekTopicAvailable() {
  const config = await getDeepSeekConfig();
  return config.available;
}

// 语义清晰的别名
const isAnalysisLLMAvailable = isDeepSeekTopicAvailable;

module.exports = {
  extractTopicsWithDeepSeek,
  extractMemoriesWithDeepSeek,
  getUserTopicPreferences,
  getHybridTopicAnalysis,
  isDeepSeekTopicAvailable,
  getDeepSeekConfig,       // 向后兼容（被 agent-prompt-builder.js 等多处引用）
  getAnalysisLLMConfig,    // 语义清晰的别名
  TOPIC_CATEGORIES
};
