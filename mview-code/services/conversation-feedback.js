/**
 * 对话评价服务
 * 
 * 功能：
 * 1. 记录用户对对话的评价（👍👎）
 * 2. 统计智能体的好评率
 * 3. 分析负面反馈原因
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 提交对话评价
 */
async function submitFeedback(feedbackData) {
  const pool = getPool();
  const {
    userId,
    agentId,
    messageId = null,
    conversationId = null,
    rating, // 'positive' or 'negative'
    feedbackText = null
  } = feedbackData;

  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS conversation_feedback (
        id INT PRIMARY KEY AUTO_INCREMENT,
        user_id INT NOT NULL,
        agent_id INT NOT NULL,
        message_id INT NULL,
        conversation_id VARCHAR(100) NULL,
        rating ENUM('positive', 'negative') NOT NULL,
        feedback_text TEXT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_user_agent (user_id, agent_id),
        INDEX idx_agent_rating (agent_id, rating),
        INDEX idx_created (created_at),
        INDEX idx_message (message_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 插入评价
    const [result] = await pool.execute(
      `INSERT INTO conversation_feedback 
       (user_id, agent_id, message_id, conversation_id, rating, feedback_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, agentId, messageId, conversationId, rating, feedbackText]
    );

    Logger.info('对话评价已提交', { userId, agentId, rating, feedbackId: result.insertId });
    return { success: true, feedbackId: result.insertId };
  } catch (error) {
    Logger.error('提交对话评价失败', { error: error.message, feedbackData });
    throw error;
  }
}

/**
 * 获取智能体的评价统计
 */
async function getAgentFeedbackStats(agentId, period = 'all') {
  const pool = getPool();
  
  try {
    let dateCondition = '';
    if (period === 'day') dateCondition = 'AND created_at >= CURDATE()';
    else if (period === 'week') dateCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    else if (period === 'month') dateCondition = 'AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';

    const [rows] = await pool.execute(
      `SELECT 
        rating,
        COUNT(*) as count
       FROM conversation_feedback
       WHERE agent_id = ? ${dateCondition}
       GROUP BY rating`,
      [agentId]
    );

    const stats = {
      positive: 0,
      negative: 0,
      total: 0,
      positiveRate: 0
    };

    rows.forEach(row => {
      if (row.rating === 'positive') stats.positive = row.count;
      else if (row.rating === 'negative') stats.negative = row.count;
    });

    stats.total = stats.positive + stats.negative;
    if (stats.total > 0) {
      stats.positiveRate = (stats.positive / stats.total * 100).toFixed(1);
    }

    return stats;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return { positive: 0, negative: 0, total: 0, positiveRate: 0 };
    }
    Logger.error('获取评价统计失败', { error: error.message, agentId });
    throw error;
  }
}

/**
 * 获取用户的评价列表
 */
async function getUserFeedback(userId, limit = 20) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT cf.*, a.agent_name, a.agent_key
       FROM conversation_feedback cf
       JOIN ai_agents a ON cf.agent_id = a.id
       WHERE cf.user_id = ?
       ORDER BY cf.created_at DESC
       LIMIT ?`,
      [userId, limit]
    );

    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取用户评价列表失败', { error: error.message, userId });
    return [];
  }
}

/**
 * 获取智能体的负面反馈列表（用于分析改进）
 */
async function getNegativeFeedback(agentId, limit = 50) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT cf.*, u.nickname, u.phone
       FROM conversation_feedback cf
       LEFT JOIN users u ON cf.user_id = u.id
       WHERE cf.agent_id = ? AND cf.rating = 'negative'
       ORDER BY cf.created_at DESC
       LIMIT ?`,
      [agentId, limit]
    );

    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取负面反馈失败', { error: error.message, agentId });
    return [];
  }
}

module.exports = {
  submitFeedback,
  getAgentFeedbackStats,
  getUserFeedback,
  getNegativeFeedback
};
