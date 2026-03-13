/**
 * 用户行为追踪服务
 * 
 * 追踪用户与智能体的隐式行为信号：
 * 1. 浏览智能体主页（view）
 * 2. 聊天时长和深度（chat_session）
 * 3. 聊天话题分析（topic_analysis）
 * 4. 点击但未关注（click_no_follow）
 * 
 * 这些数据用于推荐系统推断用户未明确表达的偏好
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// ===== 行为类型定义 =====
const BEHAVIOR_TYPES = {
  VIEW_PROFILE: 'view_profile',       // 浏览智能体主页
  START_CHAT: 'start_chat',           // 开始聊天
  END_CHAT: 'end_chat',               // 结束聊天
  LONG_CHAT: 'long_chat',             // 长时间聊天（>10条消息）
  DEEP_CHAT: 'deep_chat',             // 深度对话（平均消息长度>50字）
  FOLLOW: 'follow',                   // 关注
  UNFOLLOW: 'unfollow',               // 取消关注
  CLICK_RECOMMEND: 'click_recommend', // 点击推荐的智能体
  IGNORE_RECOMMEND: 'ignore_recommend' // 忽略推荐
};

// 行为权重（用于画像更新）
const BEHAVIOR_SIGNAL_WEIGHTS = {
  [BEHAVIOR_TYPES.VIEW_PROFILE]: 1,
  [BEHAVIOR_TYPES.START_CHAT]: 2,
  [BEHAVIOR_TYPES.LONG_CHAT]: 5,
  [BEHAVIOR_TYPES.DEEP_CHAT]: 4,
  [BEHAVIOR_TYPES.FOLLOW]: 8,
  [BEHAVIOR_TYPES.UNFOLLOW]: -3,
  [BEHAVIOR_TYPES.CLICK_RECOMMEND]: 1.5,
  [BEHAVIOR_TYPES.IGNORE_RECOMMEND]: -0.5
};

/**
 * 记录用户行为事件
 */
async function trackBehavior(userId, agentId, behaviorType, metadata = {}) {
  if (!userId || !agentId || !behaviorType) return;
  
  const pool = getPool();
  try {
    await pool.execute(
      `INSERT INTO user_agent_behaviors 
       (user_id, agent_id, behavior_type, metadata, created_at)
       VALUES (?, ?, ?, ?, NOW())`,
      [userId, agentId, behaviorType, JSON.stringify(metadata)]
    );
  } catch (e) {
    // 如果表不存在，静默失败（不影响主流程）
    if (e.code === 'ER_NO_SUCH_TABLE') {
      Logger.warn('user_agent_behaviors 表不存在，跳过行为追踪');
    } else {
      Logger.warn('行为追踪记录失败', { userId, agentId, behaviorType, error: e.message });
    }
  }
}

/**
 * 获取用户的行为数据汇总
 */
async function getUserBehaviorSummary(userId, days = 30) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT behavior_type, COUNT(*) as count, 
              COUNT(DISTINCT agent_id) as unique_agents
       FROM user_agent_behaviors
       WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL ${days} DAY)
       GROUP BY behavior_type`,
      [userId]
    );
    
    const summary = {};
    rows.forEach(r => {
      summary[r.behavior_type] = {
        count: r.count,
        uniqueAgents: r.unique_agents
      };
    });
    
    return summary;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return {};
    Logger.warn('获取行为汇总失败', { userId, error: e.message });
    return {};
  }
}

/**
 * 获取用户最近浏览过但未关注的智能体
 * 这些是用户有兴趣但没有"承认"的（隐式信号）
 */
async function getViewedButNotFollowed(userId, limit = 20) {
  const pool = getPool();
  try {
    const [rows] = await pool.execute(
      `SELECT b.agent_id, COUNT(*) as view_count, MAX(b.created_at) as last_viewed
       FROM user_agent_behaviors b
       WHERE b.user_id = ?
         AND b.behavior_type = 'view_profile'
         AND b.created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
         AND b.agent_id NOT IN (
           SELECT followee_id FROM user_follows
           WHERE follower_id = ? AND followee_type = 'agent'
         )
       GROUP BY b.agent_id
       HAVING view_count >= 2
       ORDER BY view_count DESC, last_viewed DESC
       LIMIT ${limit}`,
      [userId, userId]
    );
    
    return rows;
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return [];
    Logger.warn('获取浏览未关注智能体失败', { userId, error: e.message });
    return [];
  }
}

/**
 * 分析用户聊天话题偏好（双模式：关键词 + DeepSeek LLM）
 * 
 * 策略：
 * 1. 先用关键词快速分析（毫秒级，零成本）
 * 2. 如果 DeepSeek 可用，异步触发 LLM 深度分析
 * 3. 下次调用时，融合两个结果返回
 * 
 * @param {number} userId - 用户ID
 * @param {number} limit - 分析的消息条数
 * @param {Object} options - 选项
 * @param {boolean} options.useDeepSeek - 是否使用 DeepSeek（默认true）
 * @param {boolean} options.keywordOnly - 仅关键词模式（默认false）
 * @returns {Promise<Object>} 话题分数
 */
async function analyzeChatTopics(userId, limit = 100, options = {}) {
  const { useDeepSeek = true, keywordOnly = false } = options;
  const pool = getPool();
  
  try {
    const [messages] = await pool.execute(
      `SELECT content FROM messages 
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       ORDER BY created_at DESC
       LIMIT ${limit}`,
      [userId]
    );
    
    if (messages.length === 0) return {};
    
    // ===== 模式1：关键词快速分析（始终执行）=====
    const topicKeywords = {
      'tech': ['代码', '程序', '编程', '技术', '软件', '开发', '电脑', '手机', 'AI', '人工智能'],
      'emotion': ['心情', '感觉', '开心', '难过', '压力', '焦虑', '孤独', '想你', '喜欢', '爱'],
      'work': ['工作', '项目', '老板', '加班', '同事', '面试', '工资', '升职', '创业'],
      'food': ['吃', '美食', '餐厅', '做饭', '外卖', '好吃', '食物', '菜'],
      'travel': ['旅行', '旅游', '出去玩', '景点', '酒店', '飞机', '度假'],
      'learning': ['学习', '考试', '作业', '课', '书', '知识', '教'],
      'entertainment': ['电影', '电视剧', '游戏', '音乐', '歌', '综艺', '动漫', '小说'],
      'health': ['运动', '健身', '减肥', '睡觉', '健康', '医院', '生病'],
      'creative': ['设计', '画画', '创作', '艺术', '灵感', '写作', '摄影'],
      'relationship': ['朋友', '恋爱', '男朋友', '女朋友', '家人', '父母', '结婚'],
      'finance': ['理财', '投资', '股票', '基金', '赚钱', '工资', '存钱', '信用卡'],
      'pets': ['猫', '狗', '宠物', '铲屎', '遛狗', '猫咪', '狗狗'],
      'fashion': ['穿搭', '衣服', '化妆', '护肤', '时尚', '品牌', '发型'],
      'parenting': ['孩子', '宝宝', '育儿', '幼儿园', '小学', '家长', '辅导']
    };
    
    const allText = messages.map(m => m.content).join(' ');
    const keywordScores = {};
    
    Object.entries(topicKeywords).forEach(([topic, keywords]) => {
      let score = 0;
      keywords.forEach(kw => {
        const regex = new RegExp(kw, 'gi');
        const matches = allText.match(regex);
        if (matches) score += matches.length;
      });
      if (score > 0) keywordScores[topic] = score;
    });
    
    // 按分数排序
    const sortedKeywordScores = Object.entries(keywordScores)
      .sort((a, b) => b[1] - a[1])
      .reduce((acc, [topic, score]) => {
        acc[topic] = score;
        return acc;
      }, {});

    // 如果仅关键词模式或不使用 DeepSeek，直接返回
    if (keywordOnly || !useDeepSeek) {
      return sortedKeywordScores;
    }

    // ===== 模式2：DeepSeek LLM 深度分析（异步融合）=====
    try {
      const { getHybridTopicAnalysis, extractTopicsWithDeepSeek } = require('./deepseek-topic-extractor');
      
      // 异步触发 DeepSeek 分析（不阻塞当前返回）
      extractTopicsWithDeepSeek(userId, { messageLimit: limit }).catch(e => 
        Logger.debug('[话题分析] DeepSeek 异步分析失败（不影响主流程）', { error: e.message })
      );

      // 尝试融合已有的 DeepSeek 结果
      const hybridResult = await getHybridTopicAnalysis(userId, sortedKeywordScores);
      return hybridResult;
    } catch (e) {
      // DeepSeek 服务不可用时，降级为纯关键词
      Logger.debug('[话题分析] DeepSeek 不可用，使用关键词模式', { error: e.message });
      return sortedKeywordScores;
    }
  } catch (e) {
    Logger.warn('聊天话题分析失败', { userId, error: e.message });
    return {};
  }
}

/**
 * 确保行为追踪表存在
 */
async function ensureBehaviorTable() {
  const pool = getPool();
  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS user_agent_behaviors (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        agent_id INT NOT NULL,
        behavior_type VARCHAR(50) NOT NULL,
        metadata JSON,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user_behavior (user_id, behavior_type),
        INDEX idx_agent_behavior (agent_id, behavior_type),
        INDEX idx_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    Logger.info('user_agent_behaviors 表已确保存在');
    return true;
  } catch (e) {
    Logger.error('创建行为追踪表失败', { error: e.message });
    return false;
  }
}

module.exports = {
  trackBehavior,
  getUserBehaviorSummary,
  getViewedButNotFollowed,
  analyzeChatTopics,
  ensureBehaviorTable,
  BEHAVIOR_TYPES,
  BEHAVIOR_SIGNAL_WEIGHTS
};
