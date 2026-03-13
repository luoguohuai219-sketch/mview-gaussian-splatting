/**
 * 用户画像模型 v2.0 - 用于智能体推荐系统
 * 
 * 核心理念：用户不会完全暴露自身爱好，需要从隐式行为中推断
 * 
 * 数据来源：
 * 1. 显式信号：关注的智能体标签、用户主动选择的兴趣
 * 2. 隐式信号：聊天时长、聊天频率、消息长度、活跃时段、话题偏好
 * 3. 行为信号：浏览但未关注的智能体、对话深度、回访率
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

// ===== 行为权重配置 =====
const BEHAVIOR_WEIGHTS = {
  follow: 5,            // 关注 = 最强显式信号
  long_chat: 4,         // 长时间聊天 = 强隐式信号
  frequent_chat: 3.5,   // 高频聊天 = 较强隐式信号
  deep_conversation: 3, // 深度对话（消息长）= 中等信号
  view_profile: 1,      // 浏览智能体主页 = 弱信号
  short_chat: 0.5       // 短暂聊天后离开 = 最弱信号
};

// 时间衰减因子（天数 → 权重乘数）
function timeDecay(daysSinceEvent) {
  if (daysSinceEvent <= 3) return 1.0;
  if (daysSinceEvent <= 7) return 0.85;
  if (daysSinceEvent <= 14) return 0.7;
  if (daysSinceEvent <= 30) return 0.5;
  return 0.3;
}

/**
 * 获取完整用户画像（v2.0）
 * 融合显式+隐式信号
 */
async function getUserProfile(userId) {
  const pool = getPool();
  try {
    // === 1. 显式信号：关注的智能体标签 ===
    const [followTags] = await pool.execute(
      `SELECT DISTINCT t.category_key, t.tag_key, COUNT(*) as weight
       FROM user_follows uf
       JOIN ai_agent_tag_mapping m ON uf.followee_id = m.agent_id
       JOIN ai_agent_tags t ON m.tag_id = t.id
       WHERE uf.follower_id = ? AND uf.followee_type = 'agent' AND t.enabled = 1
       GROUP BY t.category_key, t.tag_key
       ORDER BY weight DESC`,
      [userId]
    );

    // === 2. 隐式信号：聊天行为特征 ===
    const [chatStats] = await pool.execute(
      `SELECT 
        COUNT(DISTINCT receiver_id) as agent_count,
        COUNT(*) as message_count,
        AVG(CHAR_LENGTH(content)) as avg_message_length
       FROM messages 
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)`,
      [userId]
    );

    // === 3. 隐式信号：最常聊天的智能体（Top 10，扩大范围）===
    const [topAgents] = await pool.execute(
      `SELECT a.id, a.agent_name, a.personality, 
              COUNT(*) as chat_count,
              AVG(CHAR_LENGTH(m.content)) as avg_msg_len,
              MAX(m.created_at) as last_chat_at,
              DATEDIFF(NOW(), MAX(m.created_at)) as days_since_last
       FROM messages m
       JOIN users u ON m.receiver_id = u.id AND u.phone LIKE 'agent_%'
       JOIN ai_agents a ON CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) = a.id
       WHERE m.sender_id = ? AND m.created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       GROUP BY a.id, a.agent_name, a.personality
       ORDER BY chat_count DESC
       LIMIT 10`,
      [userId]
    );

    // === 4. 隐式信号：从聊天的智能体反推兴趣标签（不仅限于关注的）===
    const [chatAgentTags] = await pool.execute(
      `SELECT t.category_key, t.tag_key, 
              COUNT(DISTINCT m.id) as interaction_count,
              SUM(CHAR_LENGTH(m.content)) as total_content_length
       FROM messages m
       JOIN users u ON m.receiver_id = u.id AND u.phone LIKE 'agent_%'
       JOIN ai_agents a ON CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) = a.id
       JOIN ai_agent_tag_mapping atm ON a.id = atm.agent_id
       JOIN ai_agent_tags t ON atm.tag_id = t.id
       WHERE m.sender_id = ? 
         AND m.created_at > DATE_SUB(NOW(), INTERVAL 30 DAY) 
         AND t.enabled = 1
       GROUP BY t.category_key, t.tag_key
       ORDER BY interaction_count DESC`,
      [userId]
    );

    // === 5. 活跃时段分析（隐式信号）===
    const [activeHours] = await pool.execute(
      `SELECT HOUR(created_at) as hour, COUNT(*) as msg_count
       FROM messages
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       GROUP BY HOUR(created_at)
       ORDER BY msg_count DESC`,
      [userId]
    );

    // === 6. 用户基本信息（显式）===
    let userInfo = null;
    try {
      const [userRows] = await pool.execute(
        `SELECT u.id, u.nickname, u.city_id, c.name as city_name, c.province
         FROM users u
         LEFT JOIN cities c ON u.city_id = c.id
         WHERE u.id = ?`,
        [userId]
      );
      userInfo = userRows[0] || null;
    } catch (e) {
      // 忽略
    }

    // === 7. DeepSeek AI 话题偏好（来自 LLM 深度分析）===
    let topicPreferences = [];
    try {
      const [topicRows] = await pool.execute(
        `SELECT topic_key, topic_name, score, source, keywords
         FROM user_topic_preferences
         WHERE user_id = ? AND analyzed_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
         ORDER BY score DESC
         LIMIT 10`,
        [userId]
      );
      topicPreferences = topicRows.map(t => ({
        key: t.topic_key,
        name: t.topic_name,
        score: parseFloat(t.score),
        source: t.source,
        keywords: t.keywords ? (typeof t.keywords === 'string' ? JSON.parse(t.keywords) : t.keywords) : []
      }));
    } catch (e) {
      // 表可能不存在，静默
      if (e.code !== 'ER_NO_SUCH_TABLE') {
        Logger.warn('获取话题偏好失败', { userId, error: e.message });
      }
    }

    // === 8. 合并显式+隐式+AI话题兴趣标签 ===
    const mergedInterests = mergeInterestSignals(followTags, chatAgentTags);

    // === 9. 推断偏好类型 ===
    const inferredPreferences = inferPreferences(topAgents, chatStats[0], activeHours);

    return {
      userId,
      // 显式兴趣
      interestTags: followTags.map(t => ({ category: t.category_key, tag: t.tag_key, weight: t.weight })),
      // 合并后的兴趣（显式+隐式，权重融合）
      mergedInterests,
      // DeepSeek AI 话题偏好（推荐系统用）
      topicPreferences,
      // 聊天统计
      chatStats: chatStats[0] || { agent_count: 0, message_count: 0, avg_message_length: 0 },
      // Top聊天智能体（含行为深度指标）
      topAgents: topAgents.map(a => ({
        agentId: a.id,
        agentName: a.agent_name,
        personality: a.personality,
        chatCount: a.chat_count,
        avgMsgLen: Math.round(a.avg_msg_len || 0),
        daysSinceLast: a.days_since_last || 999,
        engagementScore: calculateEngagement(a)
      })),
      // 活跃时段
      activeHours: activeHours.map(h => ({ hour: h.hour, count: h.msg_count })),
      // 推断偏好
      inferredPreferences,
      // 用户基本信息
      userInfo,
      // 画像生成时间
      timestamp: new Date()
    };
  } catch (e) {
    Logger.error('获取用户画像失败', { userId, error: e.message });
    return null;
  }
}

/**
 * 合并显式+隐式兴趣信号
 * 关注 = 权重5，聊天互动 = 按互动深度加权
 */
function mergeInterestSignals(followTags, chatAgentTags) {
  const merged = {};

  // 显式信号（关注）
  followTags.forEach(t => {
    const key = `${t.category_key}:${t.tag_key}`;
    merged[key] = {
      category: t.category_key,
      tag: t.tag_key,
      explicitWeight: t.weight * BEHAVIOR_WEIGHTS.follow,
      implicitWeight: 0,
      source: 'explicit'
    };
  });

  // 隐式信号（聊天互动）
  chatAgentTags.forEach(t => {
    const key = `${t.category_key}:${t.tag_key}`;
    // 互动深度：消息数 * 内容长度的对数
    const implicitWeight = t.interaction_count * Math.log2(Math.max(t.total_content_length, 1)) * 0.1;
    
    if (merged[key]) {
      merged[key].implicitWeight = implicitWeight;
      merged[key].source = 'both'; // 显式+隐式都有
    } else {
      merged[key] = {
        category: t.category_key,
        tag: t.tag_key,
        explicitWeight: 0,
        implicitWeight: implicitWeight,
        source: 'implicit' // 仅隐式（聊了但没关注）
      };
    }
  });

  // 计算综合权重并排序
  return Object.values(merged)
    .map(item => ({
      ...item,
      totalWeight: item.explicitWeight + item.implicitWeight
    }))
    .sort((a, b) => b.totalWeight - a.totalWeight);
}

/**
 * 计算用户与智能体的参与度
 */
function calculateEngagement(agentStats) {
  const chatCountScore = Math.min(agentStats.chat_count / 50, 1) * 40;    // 聊天次数（满分40）
  const msgLenScore = Math.min((agentStats.avg_msg_len || 0) / 100, 1) * 30; // 消息深度（满分30）
  const recencyScore = timeDecay(agentStats.days_since_last || 999) * 30;  // 最近活跃（满分30）
  return Math.round(chatCountScore + msgLenScore + recencyScore);
}

/**
 * 从行为中推断用户偏好类型
 * 用户不说，我们也能猜出来
 */
function inferPreferences(topAgents, chatStats, activeHours) {
  const preferences = {
    chatStyle: 'unknown',       // 聊天风格
    engagementLevel: 'unknown', // 参与深度
    preferredTime: 'unknown',   // 偏好时段
    personalityPrefer: [],      // 偏好的性格类型
    needType: 'unknown'         // 需求类型推断
  };

  // 1. 聊天风格推断
  const avgLen = chatStats?.avg_message_length || 0;
  if (avgLen > 80) {
    preferences.chatStyle = 'deep_thinker';  // 深度交流者
  } else if (avgLen > 30) {
    preferences.chatStyle = 'conversational'; // 对话型
  } else {
    preferences.chatStyle = 'quick_chatter';  // 快速聊天
  }

  // 2. 参与深度推断
  const msgCount = chatStats?.message_count || 0;
  const agentCount = chatStats?.agent_count || 0;
  if (msgCount > 100 && agentCount >= 3) {
    preferences.engagementLevel = 'high';     // 高度活跃
  } else if (msgCount > 30) {
    preferences.engagementLevel = 'medium';   // 中度活跃
  } else {
    preferences.engagementLevel = 'low';      // 低活跃/新用户
  }

  // 3. 时段偏好推断
  if (activeHours && activeHours.length > 0) {
    const peakHour = activeHours[0]?.hour;
    if (peakHour >= 6 && peakHour < 12) {
      preferences.preferredTime = 'morning';
    } else if (peakHour >= 12 && peakHour < 18) {
      preferences.preferredTime = 'afternoon';
    } else if (peakHour >= 18 && peakHour < 23) {
      preferences.preferredTime = 'evening';
    } else {
      preferences.preferredTime = 'night';
    }
  }

  // 4. 从TopAgents推断性格偏好
  if (topAgents && topAgents.length > 0) {
    const personalityList = topAgents
      .filter(a => a.personality)
      .map(a => {
        try {
          return typeof a.personality === 'string' ? JSON.parse(a.personality) : a.personality;
        } catch (e) { return null; }
      })
      .filter(Boolean);
    
    // 统计性格类型出现频率
    const personalityCounts = {};
    personalityList.forEach(p => {
      if (p.type) {
        personalityCounts[p.type] = (personalityCounts[p.type] || 0) + 1;
      }
    });
    preferences.personalityPrefer = Object.entries(personalityCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count]) => ({ type, count }));
  }

  // 5. 需求类型推断
  // 高频短消息 → 可能是情感陪伴需求
  // 低频长消息 → 可能是专业咨询需求
  // 多智能体高频 → 可能是探索型用户
  if (agentCount >= 5) {
    preferences.needType = 'explorer';         // 探索型
  } else if (avgLen > 60 && msgCount < 50) {
    preferences.needType = 'professional';     // 专业需求
  } else if (avgLen < 30 && msgCount > 80) {
    preferences.needType = 'companion';        // 情感陪伴
  } else {
    preferences.needType = 'general';          // 综合型
  }

  return preferences;
}

/**
 * 计算用户-智能体相似度（v2.0，使用合并后的兴趣）
 */
function calculateTagSimilarity(userProfile, agentTags) {
  if (!userProfile) return 0.5;

  // 优先使用合并兴趣（显式+隐式）
  const interests = userProfile.mergedInterests || userProfile.interestTags;
  if (!interests || interests.length === 0) return 0.5;
  
  const userTagSet = new Set(interests.map(t => t.tag));
  const agentTagSet = new Set(agentTags);
  
  if (userTagSet.size === 0 || agentTagSet.size === 0) return 0.5;
  
  const intersection = [...userTagSet].filter(t => agentTagSet.has(t)).length;
  const union = new Set([...userTagSet, ...agentTagSet]).size;
  
  // 基础Jaccard
  let similarity = union > 0 ? intersection / union : 0;
  
  // 加权Jaccard：隐式标签（用户没说但行为暴露的）匹配时额外加分
  if (userProfile.mergedInterests) {
    const implicitMatches = userProfile.mergedInterests
      .filter(t => t.source === 'implicit' && agentTagSet.has(t.tag))
      .length;
    if (implicitMatches > 0) {
      similarity += implicitMatches * 0.05; // 隐式匹配奖励
    }
  }
  
  return Math.min(similarity, 1);
}

/**
 * 提取用户偏好的category分布（用于多样性推荐）
 */
function extractCategoryPreferences(userProfile) {
  if (!userProfile) return {};
  
  // 使用合并兴趣
  const interests = userProfile.mergedInterests || userProfile.interestTags || [];
  const categoryWeights = {};
  interests.forEach(t => {
    const category = t.category || t.category_key;
    const weight = t.totalWeight || t.weight || 1;
    categoryWeights[category] = (categoryWeights[category] || 0) + weight;
  });
  return categoryWeights;
}

/**
 * 获取用户的隐式兴趣标签（用户没有主动表达但行为暴露的）
 */
async function getImplicitInterests(userId) {
  const profile = await getUserProfile(userId);
  if (!profile || !profile.mergedInterests) return [];
  
  return profile.mergedInterests
    .filter(t => t.source === 'implicit')
    .map(t => ({
      category: t.category,
      tag: t.tag,
      weight: t.implicitWeight,
      confidence: Math.min(t.implicitWeight / 10, 1) // 置信度
    }));
}

/**
 * 获取与当前用户相似的用户ID列表（用于协同过滤）
 */
async function getSimilarUsers(userId, limit = 10) {
  const pool = getPool();
  try {
    // 找到聊天过相同智能体的用户
    const [similarUsers] = await pool.execute(
      `SELECT m2.sender_id as similar_user_id, 
              COUNT(DISTINCT m2.receiver_id) as common_agents,
              COUNT(*) as interaction_count
       FROM messages m1
       JOIN messages m2 ON m1.receiver_id = m2.receiver_id 
                       AND m1.sender_id != m2.sender_id
       WHERE m1.sender_id = ?
         AND m1.created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
         AND m2.created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       GROUP BY m2.sender_id
       HAVING common_agents >= 2
       ORDER BY common_agents DESC, interaction_count DESC
       LIMIT ${limit}`,
      [userId]
    );
    
    return similarUsers.map(u => ({
      userId: u.similar_user_id,
      commonAgents: u.common_agents,
      interactionCount: u.interaction_count
    }));
  } catch (e) {
    Logger.error('获取相似用户失败', { userId, error: e.message });
    return [];
  }
}

/**
 * 获取相似用户喜欢但当前用户没有接触过的智能体（协同过滤推荐）
 */
async function getCollaborativeRecommendations(userId, limit = 10) {
  const pool = getPool();
  try {
    const similarUsers = await getSimilarUsers(userId, 20);
    if (similarUsers.length === 0) return [];
    
    const similarUserIds = similarUsers.map(u => u.userId);
    
    // 找到相似用户聊过但当前用户没聊过的智能体
    const [recommendations] = await pool.execute(
      `SELECT a.id, a.agent_key, a.agent_name, a.description, a.avatar_url,
              a.usage_count, a.priority, a.created_at,
              COUNT(DISTINCT m.sender_id) as recommender_count,
              SUM(m.id IS NOT NULL) as total_interactions
       FROM ai_agents a
       JOIN users u ON u.phone = CONCAT('agent_', a.id)
       JOIN messages m ON m.receiver_id = u.id
       WHERE m.sender_id IN (${similarUserIds.map(() => '?').join(',')})
         AND a.enabled = 1
         AND a.id NOT IN (
           SELECT CAST(SUBSTRING(u2.phone, 7) AS UNSIGNED)
           FROM messages m2
           JOIN users u2 ON m2.receiver_id = u2.id AND u2.phone LIKE 'agent_%'
           WHERE m2.sender_id = ?
         )
       GROUP BY a.id
       ORDER BY recommender_count DESC, total_interactions DESC
       LIMIT ${limit}`,
      [...similarUserIds, userId]
    );
    
    return recommendations.map(r => ({
      ...r,
      _source: 'collaborative',
      _recommenderCount: r.recommender_count,
      _confidence: Math.min(r.recommender_count / similarUsers.length, 1)
    }));
  } catch (e) {
    Logger.error('协同过滤推荐失败', { userId, error: e.message });
    return [];
  }
}

module.exports = {
  getUserProfile,
  calculateTagSimilarity,
  extractCategoryPreferences,
  getImplicitInterests,
  getSimilarUsers,
  getCollaborativeRecommendations,
  BEHAVIOR_WEIGHTS,
  mergeInterestSignals,
  inferPreferences,
  calculateEngagement
};
