/**
 * 智能体推荐算法 v3.0 - 分层推荐版
 * 
 * 核心理念：用户不会完全暴露自身爱好
 * 
 * 三层推荐架构：
 * 第1层：粗筛（SQL预过滤）→ ~200候选
 *   - lifecycle_status = 'live'
 *   - quality_grade IN ('S','A','B') 
 *   - 用户兴趣标签初步匹配
 * 
 * 第2层：精排（内存计算）→ ~50结果
 *   - 个性化匹配分(40%) + 质量分(20%) + 热度分(15%)
 *   - 新鲜度分(10%) + 发现度分(10%) + 趋势分(5%)
 * 
 * 第3层：多样性重排 → 最终10-20推荐
 *   - 性别多样性 / 场景多样性 / 新旧混合
 *   - 探索项插入(20%)
 * 
 * 多源推荐策略：
 * 1. 个性化推荐（Content-Based + 隐式信号）
 * 2. 热门趋势（Trending）
 * 3. 猜你喜欢（Inferred，基于隐式行为）
 * 4. 发现新领域（Discovery，主动打破信息茧房）
 * 5. 相似用户推荐（Collaborative Filtering）
 * 6. 新人优选（New Arrivals with quality gate）
 * 7. 场景推荐（Context-Aware）
 * 
 * 混合排序策略：
 * FinalScore = PersonalizationScore × W1 + TrendingBonus × W2 
 *            + DiscoveryBonus × W3 + QualityScore × W4
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');
const { getFolloweeIds } = require('./follow');
const { 
  getUserProfile, 
  calculateTagSimilarity, 
  extractCategoryPreferences,
  getCollaborativeRecommendations 
} = require('./user-profile');
const { buildCacheKey, getCache, setCache, invalidateUserCache } = require('../services/recommend-cache');

// ===== 配置参数 =====
const WEIGHTS = {
  personalization: 0.35,  // 个性化权重（降低，给其他源留空间）
  quality: 0.20,           // 质量权重
  popularity: 0.15,        // 热度权重
  freshness: 0.10,         // 新鲜度权重
  discovery: 0.10,         // 发现新领域权重
  trending: 0.10           // 趋势权重
};

const EXPLORATION_RATE = 0.2; // 探索率：20%推荐随机/新颖智能体

// 多源混合比例
const SOURCE_MIX = {
  personalized: 0.40,    // 40% 个性化推荐
  trending: 0.15,        // 15% 热门趋势
  discovery: 0.15,       // 15% 发现新领域
  collaborative: 0.15,   // 15% 相似用户推荐
  newArrivals: 0.10,     // 10% 新智能体
  surprise: 0.05         // 5%  惊喜推荐（完全随机高质量）
};

// 冷启动配置（新用户/低活跃用户）
const COLD_START_MIX = {
  trending: 0.30,         // 30% 热门（最安全的选择）
  quality: 0.25,          // 25% 高质量
  newArrivals: 0.20,      // 20% 新智能体
  discovery: 0.15,        // 15% 发现
  surprise: 0.10          // 10% 惊喜
};

// 场景 -> 推荐偏好
const SCENE_PREFERENCES = {
  'feeling_down': {
    preferredTags: ['empathetic', 'optimistic', 'calm', 'supportive'],
    avoidTags: ['serious', 'critical'],
    contextWeight: 1.2
  },
  'want_chat': {
    preferredTags: ['outgoing', 'humorous', 'friendly', 'talkative'],
    avoidTags: ['introverted', 'shy'],
    contextWeight: 1.1
  },
  'want_learn': {
    preferredTags: ['analytical', 'logical', 'patient', 'teacher', 'professor'],
    preferredOccupations: ['teacher', 'professor', 'scientist', 'expert'],
    contextWeight: 1.3
  },
  'want_relax': {
    preferredTags: ['calm', 'humorous', 'creative', 'gentle'],
    preferredHobbies: ['music', 'art', 'reading', 'meditation'],
    contextWeight: 1.15
  },
  'want_inspire': {
    preferredTags: ['creative', 'optimistic', 'visionary', 'inspiring'],
    preferredOccupations: ['artist', 'writer', 'entrepreneur'],
    contextWeight: 1.25
  },
  'morning': {
    preferredTags: ['energetic', 'optimistic', 'motivating'],
    contextWeight: 1.0
  },
  'evening': {
    preferredTags: ['calm', 'empathetic', 'relaxing'],
    contextWeight: 1.0
  },
  'work_help': {
    preferredTags: ['professional', 'efficient', 'analytical'],
    preferredOccupations: ['consultant', 'manager', 'expert'],
    contextWeight: 1.2
  },
  'creative_work': {
    preferredTags: ['creative', 'innovative', 'artistic'],
    preferredOccupations: ['designer', 'artist', 'writer'],
    contextWeight: 1.2
  }
};

// 话题→智能体标签映射（DeepSeek话题 → 智能体标签关键词）
const TOPIC_TAG_MAPPING = {
  'tech': ['programmer', 'developer', 'tech', 'coding', 'IT', '程序', '技术', '开发'],
  'emotion': ['empathetic', 'emotional', 'caring', 'supportive', '温暖', '关心', '陪伴'],
  'work': ['professional', 'manager', 'consultant', 'career', '职场', '工作'],
  'food': ['chef', 'foodie', 'cooking', '美食', '料理'],
  'travel': ['traveler', 'adventurer', '旅行', '探险'],
  'learning': ['teacher', 'professor', 'tutor', 'education', '教育', '学习', '知识'],
  'entertainment': ['gamer', 'musician', 'movie', 'anime', '游戏', '音乐', '动漫'],
  'health': ['fitness', 'doctor', 'health', 'sports', '健身', '运动', '健康'],
  'creative': ['artist', 'designer', 'writer', 'creative', '艺术', '设计', '创作'],
  'relationship': ['counselor', 'relationship', 'social', '社交', '情感'],
  'finance': ['financial', 'investor', 'business', '理财', '投资'],
  'pets': ['animal', 'pet', 'cat', 'dog', '宠物', '猫', '狗'],
  'fashion': ['fashion', 'beauty', 'style', '时尚', '穿搭'],
  'parenting': ['parent', 'family', 'education', '育儿', '家庭']
};

/**
 * 计算个性化匹配分数（v2.2：使用合并后的兴趣 + DeepSeek话题偏好）
 */
function calculatePersonalizationScore(userProfile, agent, agentTags, scene) {
  let score = 0;
  
  // 1. 基于兴趣标签的相似度（使用增强版，含隐式信号）
  const tagSimilarity = calculateTagSimilarity(userProfile, agentTags.map(t => t.tag_key));
  score += tagSimilarity * 0.4;
  
  // 2. 场景匹配度
  if (scene && SCENE_PREFERENCES[scene]) {
    const scenePref = SCENE_PREFERENCES[scene];
    const matchedPreferred = agentTags.filter(t => 
      scenePref.preferredTags?.includes(t.tag_key) ||
      scenePref.preferredOccupations?.includes(t.tag_key) ||
      scenePref.preferredHobbies?.includes(t.tag_key)
    ).length;
    const matchedAvoided = agentTags.filter(t => scenePref.avoidTags?.includes(t.tag_key)).length;
    
    const sceneMatch = matchedPreferred > 0 ? Math.min(matchedPreferred / 3, 1) : 0;
    const scenePenalty = matchedAvoided > 0 ? matchedAvoided * 0.1 : 0;
    score += (sceneMatch - scenePenalty) * 0.25;
  }
  
  // 3. 用户偏好的性格类型匹配（从行为推断）
  if (userProfile.inferredPreferences?.personalityPrefer?.length > 0) {
    const agentPersonality = parsePersonality(agent.personality);
    const preferTypes = userProfile.inferredPreferences.personalityPrefer.map(p => p.type);
    if (agentPersonality?.type && preferTypes.includes(agentPersonality.type)) {
      score += 0.1;
    }
  }
  
  // 4. DeepSeek AI 话题偏好匹配（AI深度分析用户兴趣 → 匹配智能体标签）
  if (userProfile.topicPreferences && userProfile.topicPreferences.length > 0) {
    const agentTagKeys = agentTags.map(t => t.tag_key.toLowerCase());
    const agentDesc = ((agent.description || '') + ' ' + (agent.agent_name || '')).toLowerCase();
    
    let topicMatchScore = 0;
    let topicCount = 0;
    
    userProfile.topicPreferences.forEach(topic => {
      const mappedTags = TOPIC_TAG_MAPPING[topic.key] || [];
      const matched = mappedTags.some(tag => 
        agentTagKeys.some(ak => ak.includes(tag.toLowerCase())) || 
        agentDesc.includes(tag.toLowerCase())
      );
      if (matched) {
        topicMatchScore += topic.score; // DeepSeek 给出的兴趣强度
        topicCount++;
      }
    });
    
    if (topicCount > 0) {
      // 归一化：最多 0.2 分加成
      score += Math.min(topicMatchScore / userProfile.topicPreferences.length, 1) * 0.2;
    }
  }
  
  // 5. 参与度加权：用户高频互动的智能体不需要再推荐
  if (userProfile.topAgents && userProfile.topAgents.length > 0) {
    const topAgentIds = userProfile.topAgents.map(a => a.agentId);
    if (topAgentIds.includes(agent.id)) {
      score *= 0.3;
    }
  }
  
  return Math.max(0, Math.min(1, score));
}

/**
 * 解析性格JSON
 */
function parsePersonality(personality) {
  if (!personality) return null;
  try {
    return typeof personality === 'string' ? JSON.parse(personality) : personality;
  } catch (e) {
    return null;
  }
}

/**
 * 计算质量评分
 */
function calculateQualityScore(agent, avgUsage) {
  const popularityScore = avgUsage > 0 ? Math.min(agent.usage_count / avgUsage, 2) / 2 : 0.3;
  const descScore = agent.description && agent.description.length > 50 ? 1 : 0.5;
  const promptScore = agent.system_prompt && agent.system_prompt.length > 100 ? 1 : 0.7;
  const tagScore = agent.tag_count > 3 ? 1 : agent.tag_count / 3;
  
  return (popularityScore * 0.4 + descScore * 0.2 + promptScore * 0.2 + tagScore * 0.2);
}

/**
 * 计算新鲜度分数
 */
function calculateFreshnessScore(createdAt) {
  if (!createdAt) return 0.5;
  const now = Date.now();
  const created = new Date(createdAt).getTime();
  const ageInDays = (now - created) / (24 * 3600 * 1000);
  
  if (ageInDays < 7) return 1.0;   // 一周内：最高分
  if (ageInDays < 30) return 0.9;
  if (ageInDays < 90) return 0.7;
  if (ageInDays < 180) return 0.5;
  return 0.3;
}

/**
 * 计算热门趋势分数（近期增长势头）
 */
async function calculateTrendingScores(pool, agentIds) {
  try {
    // 获取近7天的消息增长趋势
    const [recentStats] = await pool.execute(
      `SELECT 
        CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) as agent_id,
        COUNT(*) as recent_messages,
        COUNT(DISTINCT m.sender_id) as recent_unique_users
       FROM messages m
       JOIN users u ON m.receiver_id = u.id AND u.phone LIKE 'agent_%'
       WHERE m.created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
         AND CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) IN (${agentIds.map(() => '?').join(',')})
       GROUP BY agent_id`,
      agentIds
    );
    
    // 获取前30天的平均水平作为基线
    const [baselineStats] = await pool.execute(
      `SELECT 
        CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) as agent_id,
        COUNT(*) / 4 as avg_weekly_messages,
        COUNT(DISTINCT m.sender_id) / 4 as avg_weekly_users
       FROM messages m
       JOIN users u ON m.receiver_id = u.id AND u.phone LIKE 'agent_%'
       WHERE m.created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
         AND m.created_at <= DATE_SUB(NOW(), INTERVAL 7 DAY)
         AND CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) IN (${agentIds.map(() => '?').join(',')})
       GROUP BY agent_id`,
      agentIds
    );
    
    const baselineMap = {};
    baselineStats.forEach(b => {
      baselineMap[b.agent_id] = {
        avgWeeklyMessages: b.avg_weekly_messages || 0,
        avgWeeklyUsers: b.avg_weekly_users || 0
      };
    });
    
    const trendingMap = {};
    recentStats.forEach(r => {
      const baseline = baselineMap[r.agent_id] || { avgWeeklyMessages: 0, avgWeeklyUsers: 0 };
      
      // 增长率 = (本周 - 平均) / max(平均, 1)
      const msgGrowth = baseline.avgWeeklyMessages > 0
        ? (r.recent_messages - baseline.avgWeeklyMessages) / baseline.avgWeeklyMessages
        : (r.recent_messages > 5 ? 1 : 0.5); // 新智能体如果有5+消息也算趋势
      
      const userGrowth = baseline.avgWeeklyUsers > 0
        ? (r.recent_unique_users - baseline.avgWeeklyUsers) / baseline.avgWeeklyUsers
        : (r.recent_unique_users > 3 ? 1 : 0.3);
      
      // 趋势分数：消息增长*0.4 + 用户增长*0.6（用户增长更重要）
      trendingMap[r.agent_id] = {
        score: Math.max(0, Math.min(1, (msgGrowth * 0.4 + userGrowth * 0.6 + 1) / 2)),
        recentMessages: r.recent_messages,
        recentUsers: r.recent_unique_users,
        msgGrowth: Math.round(msgGrowth * 100),
        userGrowth: Math.round(userGrowth * 100)
      };
    });
    
    return trendingMap;
  } catch (e) {
    Logger.warn('计算趋势分数失败', { error: e.message });
    return {};
  }
}

/**
 * 计算发现分数（用于打破信息茧房）
 * 核心思路：推荐用户从未接触过的标签类别
 */
function calculateDiscoveryScore(userProfile, agentTags) {
  if (!userProfile || !userProfile.mergedInterests || userProfile.mergedInterests.length === 0) {
    return 0.7; // 没有画像数据 = 什么都是新的，高发现分
  }
  
  const userCategories = new Set(userProfile.mergedInterests.map(t => t.category));
  const userTags = new Set(userProfile.mergedInterests.map(t => t.tag));
  
  let novelTags = 0;
  let novelCategories = 0;
  let totalTags = agentTags.length || 1;
  
  agentTags.forEach(t => {
    if (!userTags.has(t.tag_key)) novelTags++;
    if (!userCategories.has(t.category)) novelCategories++;
  });
  
  // 标签新颖度 + 类别新颖度
  const tagNovelty = novelTags / totalTags;
  const categoryNovelty = novelCategories / totalTags;
  
  // 但不能全是新的（太远离用户兴趣也不好）
  // 最佳是 50-70% 新颖度（有交集但也有新东西）
  const optimalNovelty = 1 - Math.abs(tagNovelty - 0.6) * 2;
  
  return Math.max(0, Math.min(1, optimalNovelty * 0.6 + categoryNovelty * 0.4));
}

/**
 * 多样性优化：MMR（最大边际相关性）算法
 */
function optimizeDiversity(scoredAgents, userProfile, topK = 20) {
  if (scoredAgents.length <= topK) return scoredAgents;
  
  const selected = [];
  const remaining = [...scoredAgents];
  const lambda = 0.7;
  
  selected.push(remaining.shift());
  
  while (selected.length < topK && remaining.length > 0) {
    let maxScore = -Infinity;
    let maxIdx = 0;
    
    remaining.forEach((agent, idx) => {
      const relevance = agent._finalScore;
      const diversity = Math.min(
        ...selected.map(s => {
          const selectedTags = new Set(s.tags?.map(t => t.tag_key) || []);
          const agentTags = new Set(agent.tags?.map(t => t.tag_key) || []);
          const intersection = [...selectedTags].filter(t => agentTags.has(t)).length;
          const union = new Set([...selectedTags, ...agentTags]).size;
          return 1 - (union > 0 ? intersection / union : 0);
        })
      );
      
      const mmrScore = lambda * relevance + (1 - lambda) * diversity;
      
      if (mmrScore > maxScore) {
        maxScore = mmrScore;
        maxIdx = idx;
      }
    });
    
    selected.push(remaining[maxIdx]);
    remaining.splice(maxIdx, 1);
  }
  
  return selected;
}

/**
 * 交叉插入：将不同来源的推荐交叉混合
 * 避免同源扎堆，提供多样化的列表
 */
function interleaveResults(sourceResults) {
  const result = [];
  const sources = Object.entries(sourceResults).filter(([, items]) => items.length > 0);
  
  if (sources.length === 0) return result;
  
  const seenIds = new Set();
  let roundRobin = 0;
  let hasMore = true;
  
  while (hasMore) {
    hasMore = false;
    for (const [sourceName, items] of sources) {
      if (roundRobin < items.length) {
        const item = items[roundRobin];
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          result.push({ ...item, _recommendSource: sourceName });
        }
        hasMore = true;
      }
    }
    roundRobin++;
  }
  
  return result;
}

/**
 * 探索机制：ε-greedy
 */
function applyExploration(agents, explorationRate = EXPLORATION_RATE) {
  const explorationCount = Math.floor(agents.length * explorationRate);
  if (explorationCount === 0) return agents;
  
  const highScore = agents.slice(0, Math.floor(agents.length * (1 - explorationRate)));
  const lowScore = agents.slice(Math.floor(agents.length * (1 - explorationRate)));
  
  const explored = [];
  for (let i = 0; i < explorationCount && lowScore.length > 0; i++) {
    const randomIdx = Math.floor(Math.random() * lowScore.length);
    explored.push(lowScore[randomIdx]);
    lowScore.splice(randomIdx, 1);
  }
  
  return [...highScore, ...explored];
}

/**
 * 第1层：SQL粗筛 - 预过滤候选智能体
 * 当智能体数量达到1000+时，先用SQL快速筛选出候选集
 * 
 * @param {Object} pool - 数据库连接池
 * @param {Object} userProfile - 用户画像
 * @param {string} scene - 场景
 * @param {number} maxCandidates - 最大候选数
 * @returns {Array} 候选智能体列表
 */
async function preFilterCandidates(pool, userProfile, scene, maxCandidates = 200) {
  // 检查是否有 lifecycle_status 和 quality_grade 字段
  let hasLifecycle = false;
  let hasQuality = false;
  try {
    const [cols] = await pool.execute(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS 
       WHERE TABLE_NAME = 'ai_agents' AND COLUMN_NAME IN ('lifecycle_status', 'quality_grade')
       AND TABLE_SCHEMA = DATABASE()`
    );
    const colNames = cols.map(c => c.COLUMN_NAME);
    hasLifecycle = colNames.includes('lifecycle_status');
    hasQuality = colNames.includes('quality_grade');
  } catch (e) {
    // 忽略，使用旧逻辑
  }

  // 构建SQL：根据可用字段动态过滤
  let sql = `SELECT id, agent_key, agent_name, description, avatar_url, usage_count, priority, 
                    created_at, personality, system_prompt, gender`;
  
  if (hasQuality) sql += `, quality_score, quality_grade`;
  if (hasLifecycle) sql += `, lifecycle_status`;
  
  sql += ` FROM ai_agents WHERE enabled = 1`;

  // 生命周期过滤：仅上线状态
  if (hasLifecycle) {
    sql += ` AND (lifecycle_status = 'live' OR lifecycle_status IS NULL)`;
  }

  // 质量过滤：排除D级（当有足够多智能体时）
  if (hasQuality) {
    sql += ` AND (quality_grade IS NULL OR quality_grade != 'D' OR quality_score IS NULL OR quality_score = 0)`;
  }

  sql += ` ORDER BY priority ASC, usage_count DESC LIMIT ?`;

  const [agents] = await pool.execute(sql, [maxCandidates]);
  return { agents, hasLifecycle, hasQuality };
}

/**
 * 获取智能体推荐列表 v3.0（分层推荐 + 缓存）
 * 
 * 三层架构：
 * 1. SQL粗筛 → 200候选
 * 2. 内存精排 → 50结果
 * 3. 多样性重排 → 10-20推荐
 * 
 * @param {Object} options
 * @param {number} options.userId - 用户ID
 * @param {string} options.scene - 场景
 * @param {number} options.limit - 返回数量
 * @param {number} options.page - 页码
 * @param {string} options.source - 指定推荐源
 * @param {boolean} options.enableDiversity - 是否启用多样性优化
 * @param {boolean} options.enableExploration - 是否启用探索机制
 * @param {boolean} options.noCache - 跳过缓存
 */
async function getRecommendedAgents(options = {}) {
  const pool = getPool();
  const {
    userId = null,
    scene = null,
    limit = 20,
    page = 1,
    source = null,
    enableDiversity = true,
    enableExploration = true,
    noCache = false
  } = options;

  const offset = Math.max(0, (page - 1) * limit);
  const limitNum = Math.min(50, Math.max(1, limit));

  // === 缓存检查 ===
  if (!noCache) {
    const cacheKey = buildCacheKey('recommendation', { userId, scene, source, page, limit: limitNum });
    const cached = getCache('recommendation', cacheKey);
    if (cached) {
      Logger.debug('[推荐] 命中缓存', { userId, scene, source });
      return { ...cached, fromCache: true };
    }
  }

  try {
    // ========== 第1层：SQL粗筛 ==========
    let { agents, hasQuality } = await preFilterCandidates(pool, null, scene, 200);
    // 降级：若因 lifecycle/quality 过滤导致无候选，则仅按 enabled=1 再查一次，避免推荐永远为空
    if (agents.length === 0) {
      const [fallbackRows] = await pool.execute(
        `SELECT id, agent_key, agent_name, description, avatar_url, usage_count, priority, created_at, personality, system_prompt, gender
         FROM ai_agents WHERE enabled = 1 ORDER BY priority ASC, usage_count DESC LIMIT 200`
      );
      agents = fallbackRows || [];
    }
    if (agents.length === 0) {
      return { agents: [], total: 0, page, pageSize: limitNum, sources: {} };
    }

    // 获取用户画像（带缓存）
    let userProfile = null;
    let isColdStart = true;
    if (userId) {
      const profileCacheKey = buildCacheKey('profile', { userId });
      userProfile = getCache('profile', profileCacheKey);
      if (!userProfile) {
        userProfile = await getUserProfile(userId);
        if (userProfile) {
          setCache('profile', profileCacheKey, userProfile);
        }
      }
      isColdStart = !userProfile || 
        (userProfile.chatStats?.message_count || 0) < 10 ||
        (userProfile.mergedInterests?.length || 0) < 2;
    }

    const agentIds = agents.map(a => a.id);

    // 获取智能体标签
    const [tagRows] = await pool.execute(
      `SELECT m.agent_id, t.tag_key, t.tag_name, t.category_key, c.category_name
       FROM ai_agent_tag_mapping m
       JOIN ai_agent_tags t ON m.tag_id = t.id
       LEFT JOIN ai_agent_tag_categories c ON t.category_key = c.category_key
       WHERE m.agent_id IN (${agentIds.map(() => '?').join(',')}) AND t.enabled = 1`,
      agentIds
    );
    
    const agentTagMap = {};
    const agentTagListMap = {};
    tagRows.forEach(r => {
      if (!agentTagMap[r.agent_id]) agentTagMap[r.agent_id] = [];
      agentTagMap[r.agent_id].push({ tag_key: r.tag_key, category: r.category_key });
      if (!agentTagListMap[r.agent_id]) agentTagListMap[r.agent_id] = [];
      agentTagListMap[r.agent_id].push({ 
        tag_key: r.tag_key, 
        tag_name: r.tag_name || r.tag_key,
        category_key: r.category_key,
        category_name: r.category_name
      });
    });

    // 计算平均使用量
    const avgUsage = agents.reduce((sum, a) => sum + (a.usage_count || 0), 0) / agents.length;

    // 获取热门趋势数据（带缓存）
    const trendingCacheKey = buildCacheKey('trending', { agentIds: agentIds.length });
    let trendingMap = getCache('trending', trendingCacheKey);
    if (!trendingMap) {
      trendingMap = await calculateTrendingScores(pool, agentIds);
      setCache('trending', trendingCacheKey, trendingMap);
    }

    // ========== 第2层：内存精排 ==========
    const scored = agents.map(a => {
      const tags = agentTagMap[a.id] || [];
      const tagList = agentTagListMap[a.id] || [];
      
      const personalizationScore = userProfile 
        ? calculatePersonalizationScore(userProfile, a, tags, scene)
        : 0.5;
      
      const qualityScore = hasQuality && a.quality_score
        ? a.quality_score / 100  // 数据库里是0-100，归一化到0-1
        : calculateQualityScore({ ...a, tag_count: tags.length }, avgUsage);
      
      const freshnessScore = calculateFreshnessScore(a.created_at);
      const trendingScore = trendingMap[a.id]?.score || 0.3;
      const discoveryScore = calculateDiscoveryScore(userProfile, tags);
      
      const contextWeight = scene && SCENE_PREFERENCES[scene] 
        ? SCENE_PREFERENCES[scene].contextWeight 
        : 1.0;
      
      // 冷启动vs标准权重
      const weights = isColdStart ? 
        { personalization: 0.10, quality: 0.25, popularity: 0.25,
          freshness: 0.15, discovery: 0.15, trending: 0.10 } 
        : WEIGHTS;
      
      const popularityNorm = avgUsage > 0 
        ? Math.min((a.usage_count || 0) / avgUsage, 2) / 2 
        : 0.3;

      // 质量等级加权（S/A级额外加分）
      let gradeBonus = 0;
      if (hasQuality && a.quality_grade) {
        const bonusMap = { 'S': 0.15, 'A': 0.08, 'B': 0, 'C': -0.05 };
        gradeBonus = bonusMap[a.quality_grade] || 0;
      }
      
      const finalScore = (
        personalizationScore * weights.personalization * contextWeight +
        qualityScore * weights.quality +
        popularityNorm * weights.popularity +
        freshnessScore * weights.freshness +
        discoveryScore * weights.discovery +
        trendingScore * weights.trending +
        gradeBonus
      );
      
      return {
        ...a,
        tags: tagList,
        _finalScore: finalScore,
        _personalizationScore: personalizationScore,
        _qualityScore: qualityScore,
        _freshnessScore: freshnessScore,
        _trendingScore: trendingScore,
        _discoveryScore: discoveryScore,
        _trendingData: trendingMap[a.id] || null
      };
    });

    // 如果指定了单一推荐源
    if (source) {
      const result = await getSingleSourceResult(source, scored, userProfile, userId, {
        page, limitNum, offset, pool, isColdStart
      });
      // 缓存结果
      if (!noCache) {
        const cacheKey = buildCacheKey('recommendation', { userId, scene, source, page, limit: limitNum });
        setCache('recommendation', cacheKey, result);
      }
      return result;
    }

    // 多源混合推荐
    const mixConfig = isColdStart ? COLD_START_MIX : SOURCE_MIX;
    const totalSlots = limitNum;
    
    const sourceSlots = {};
    Object.entries(mixConfig).forEach(([srcName, ratio]) => {
      sourceSlots[srcName] = Math.max(1, Math.round(totalSlots * ratio));
    });

    const sourceResults = {};
    
    if (!isColdStart && sourceSlots.personalized) {
      sourceResults.personalized = [...scored]
        .sort((a, b) => b._personalizationScore - a._personalizationScore)
        .slice(0, sourceSlots.personalized);
    }
    
    sourceResults.trending = [...scored]
      .sort((a, b) => b._trendingScore - a._trendingScore)
      .slice(0, sourceSlots.trending || 3);
    
    sourceResults.discovery = [...scored]
      .sort((a, b) => b._discoveryScore - a._discoveryScore)
      .slice(0, sourceSlots.discovery || 3);
    
    sourceResults.newArrivals = [...scored]
      .filter(a => {
        const ageInDays = (Date.now() - new Date(a.created_at).getTime()) / (24 * 3600 * 1000);
        return ageInDays < 30 && a._qualityScore > 0.5;
      })
      .sort((a, b) => b._freshnessScore - a._freshnessScore)
      .slice(0, sourceSlots.newArrivals || 2);
    
    if (isColdStart && sourceSlots.quality) {
      sourceResults.quality = [...scored]
        .sort((a, b) => b._qualityScore - a._qualityScore)
        .slice(0, sourceSlots.quality);
    }
    
    const qualityFiltered = scored.filter(a => a._qualityScore > 0.6);
    if (qualityFiltered.length > 0) {
      const shuffled = qualityFiltered.sort(() => Math.random() - 0.5);
      sourceResults.surprise = shuffled.slice(0, sourceSlots.surprise || 1);
    }

    if (userId && !isColdStart && sourceSlots.collaborative) {
      try {
        const collabRecs = await getCollaborativeRecommendations(userId, sourceSlots.collaborative);
        if (collabRecs.length > 0) {
          sourceResults.collaborative = collabRecs;
        }
      } catch (e) {
        Logger.warn('协同过滤推荐异常', { error: e.message });
      }
    }

    // 交叉混合
    let mixed = interleaveResults(sourceResults);
    
    if (mixed.length < limitNum) {
      const mixedIds = new Set(mixed.map(a => a.id));
      const fillers = scored
        .filter(a => !mixedIds.has(a.id))
        .sort((a, b) => b._finalScore - a._finalScore)
        .slice(0, limitNum - mixed.length)
        .map(a => ({ ...a, _recommendSource: 'general' }));
      mixed = [...mixed, ...fillers];
    }

    // ========== 第3层：多样性重排 ==========
    if (enableDiversity && userProfile) {
      mixed = optimizeDiversity(mixed, userProfile, Math.min(mixed.length, limitNum * 2));
    }

    // 性别多样性保证
    mixed = ensureGenderDiversity(mixed, limitNum);
    
    if (enableExploration && mixed.length > limitNum) {
      mixed = applyExploration(mixed, EXPLORATION_RATE);
    }
    
    const paginated = mixed.slice(offset, offset + limitNum);
    
    const result = paginated.map(a => {
      const { _finalScore, _personalizationScore, _qualityScore, _freshnessScore,
              _trendingScore, _discoveryScore, _trendingData, system_prompt, 
              quality_score, quality_grade, lifecycle_status, ...rest } = a;
      return rest;
    });

    const sourceCounts = {};
    result.forEach(a => {
      const src = a._recommendSource || 'general';
      sourceCounts[src] = (sourceCounts[src] || 0) + 1;
    });

    const finalResult = {
      agents: result,
      total: scored.length,
      page,
      pageSize: limitNum,
      algorithm: 'v3.0-layered',
      isColdStart,
      sourceMix: sourceCounts
    };

    // 缓存结果
    if (!noCache) {
      const cacheKey = buildCacheKey('recommendation', { userId, scene, source, page, limit: limitNum });
      setCache('recommendation', cacheKey, finalResult);
    }

    return finalResult;
  } catch (e) {
    Logger.error('智能体推荐失败', { error: e.message, stack: e.stack });
    throw e;
  }
}

/**
 * 性别多样性保证
 * 确保推荐列表中不会只有同一性别的智能体
 */
function ensureGenderDiversity(agents, targetCount) {
  if (agents.length <= 3) return agents;

  const genderGroups = { male: [], female: [], other: [] };
  agents.forEach(a => {
    const gender = (a.gender || '').toLowerCase();
    if (gender === 'male' || gender === '男') genderGroups.male.push(a);
    else if (gender === 'female' || gender === '女') genderGroups.female.push(a);
    else genderGroups.other.push(a);
  });

  // 如果某性别占比超过70%，进行重排
  const total = agents.length;
  const maxRatio = 0.7;
  
  for (const [gender, group] of Object.entries(genderGroups)) {
    if (group.length / total > maxRatio) {
      // 截取该性别到70%
      const maxCount = Math.floor(targetCount * maxRatio);
      const trimmedGroup = group.slice(0, maxCount);
      // 用其他性别补充
      const others = agents.filter(a => !trimmedGroup.includes(a));
      return [...trimmedGroup, ...others].slice(0, agents.length);
    }
  }

  return agents;
}

/**
 * 获取单一来源的推荐结果
 */
async function getSingleSourceResult(source, scored, userProfile, userId, { page, limitNum, offset, pool, isColdStart }) {
  let filtered = [];
  
  switch (source) {
    case 'trending':
      filtered = [...scored].sort((a, b) => b._trendingScore - a._trendingScore);
      break;
    case 'discovery':
      filtered = [...scored].sort((a, b) => b._discoveryScore - a._discoveryScore);
      break;
    case 'newArrivals':
      filtered = scored.filter(a => {
        const ageInDays = (Date.now() - new Date(a.created_at).getTime()) / (24 * 3600 * 1000);
        return ageInDays < 30;
      }).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      break;
    case 'quality':
      filtered = [...scored].sort((a, b) => b._qualityScore - a._qualityScore);
      break;
    case 'personalized':
      filtered = [...scored].sort((a, b) => b._personalizationScore - a._personalizationScore);
      break;
    case 'collaborative':
      if (userId) {
        const collabRecs = await getCollaborativeRecommendations(userId, limitNum);
        return {
          agents: collabRecs.map(a => {
            const { _source, _recommenderCount, _confidence, system_prompt, ...rest } = a;
            return rest;
          }),
          total: collabRecs.length,
          page,
          pageSize: limitNum,
          algorithm: 'v2.1-collaborative',
          source: 'collaborative'
        };
      }
      filtered = [...scored].sort((a, b) => b._finalScore - a._finalScore);
      break;
    default:
      filtered = [...scored].sort((a, b) => b._finalScore - a._finalScore);
  }
  
  const paginated = filtered.slice(offset, offset + limitNum);
  const result = paginated.map(a => {
    const { _finalScore, _personalizationScore, _qualityScore, _freshnessScore,
            _trendingScore, _discoveryScore, _trendingData, system_prompt, ...rest } = a;
    return { ...rest, _recommendSource: source };
  });
  
  return {
    agents: result,
    total: filtered.length,
    page,
    pageSize: limitNum,
    algorithm: `v2.1-${source}`,
    source
  };
}

/**
 * 计算单个智能体的推荐评分
 */
function calculateAgentScore(agent, agentTags = [], avgUsage = 0) {
  try {
    const qualityScore = calculateQualityScore({ 
      ...agent, 
      tag_count: agentTags.length 
    }, avgUsage);
    
    const freshnessScore = calculateFreshnessScore(agent.created_at);
    
    const popularityScore = avgUsage > 0 
      ? Math.min((agent.usage_count || 0) / avgUsage, 2) / 2 
      : 0.3;
    
    const baseScore = (
      qualityScore * WEIGHTS.quality +
      popularityScore * WEIGHTS.popularity +
      freshnessScore * WEIGHTS.freshness
    ) / (WEIGHTS.quality + WEIGHTS.popularity + WEIGHTS.freshness);
    
    return {
      baseScore: Math.round(baseScore * 100) / 100,
      qualityScore: Math.round(qualityScore * 100) / 100,
      popularityScore: Math.round(popularityScore * 100) / 100,
      freshnessScore: Math.round(freshnessScore * 100) / 100,
      tagCount: agentTags.length
    };
  } catch (e) {
    Logger.error('计算智能体评分失败', { agentId: agent.id, error: e.message });
    return {
      baseScore: 0.5,
      qualityScore: 0.5,
      popularityScore: 0.5,
      freshnessScore: 0.5,
      tagCount: 0
    };
  }
}

/**
 * 获取推荐源列表（前端Tab用）
 */
function getRecommendSources() {
  return [
    { key: 'mixed', name: '为你推荐', icon: '✨', description: '综合多种策略的个性化推荐' },
    { key: 'trending', name: '热门趋势', icon: '🔥', description: '近期最受欢迎的智能体' },
    { key: 'discovery', name: '发现新领域', icon: '🔮', description: '探索你还没接触过的领域' },
    { key: 'newArrivals', name: '新人驾到', icon: '🆕', description: '新上线的高质量智能体' },
    { key: 'collaborative', name: '猜你喜欢', icon: '💡', description: '和你兴趣相似的用户都在聊' },
    { key: 'quality', name: '品质优选', icon: '👑', description: '经过筛选的优质智能体' }
  ];
}

module.exports = {
  getRecommendedAgents,
  calculateAgentScore,
  getRecommendSources,
  invalidateUserCache,
  SCENE_PREFERENCES,
  WEIGHTS,
  SOURCE_MIX,
  COLD_START_MIX
};
