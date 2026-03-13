/**
 * 智能体质量评分服务
 * 
 * 基于5个维度自动计算智能体质量评分：
 * 1. 活跃度（25%）：近7天对话量
 * 2. 粘性（25%）：用户复聊率
 * 3. 深度（20%）：平均对话轮次
 * 4. 覆盖（15%）：好友数占比
 * 5. 配置完整度（15%）：是否有头像/描述/标签等
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// 评分维度权重
const WEIGHTS = {
  activity: 0.25,    // 活跃度
  stickiness: 0.25,   // 粘性
  depth: 0.20,        // 深度
  coverage: 0.15,     // 覆盖
  completeness: 0.15  // 配置完整度
};

// 评分等级阈值
const GRADE_THRESHOLDS = {
  S: 90,
  A: 70,
  B: 50,
  C: 30,
  D: 0
};

/**
 * 计算单个智能体的质量评分
 * @param {number} agentId - 智能体ID
 * @param {Object} options - 选项
 * @returns {Object} 评分结果
 */
async function calculateAgentQualityScore(agentId, options = {}) {
  const pool = getPool();
  const { days = 7 } = options;

  try {
    // 1. 获取智能体信息
    const [agents] = await pool.execute(
      `SELECT id, agent_name, avatar_url, description, personality, background_story, 
              usage_count, enabled, lifecycle_status
       FROM ai_agents WHERE id = ?`,
      [agentId]
    );

    if (agents.length === 0) {
      throw new Error('智能体不存在');
    }

    const agent = agents[0];

    // 2. 获取智能体对应的用户ID（通过 phone = 'agent_{id}' 匹配）
    const [users] = await pool.execute(
      `SELECT id FROM users WHERE phone = ? LIMIT 1`,
      [`agent_${agentId}`]
    );

    if (users.length === 0) {
      // 如果没有对应的用户，返回基础分（仅配置完整度）
      return calculateCompletenessOnly(agent);
    }

    const agentUserId = users[0].id;

    // 3. 计算活跃度（近N天对话量）
    const [activityStats] = await pool.execute(`
      SELECT COUNT(*) as message_count
      FROM messages
      WHERE (sender_id = ? OR receiver_id = ?)
        AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
        AND status != 0
        AND (group_id IS NULL OR group_id = 0)
    `, [agentUserId, agentUserId, days]);

    const messageCount = activityStats[0]?.message_count || 0;

    // 计算全平台平均值（用于归一化）
    const [avgStats] = await pool.execute(`
      SELECT AVG(msg_count) as avg_messages
      FROM (
        SELECT COUNT(*) as msg_count
        FROM messages m
        JOIN users u ON (m.sender_id = u.id OR m.receiver_id = u.id) AND u.phone LIKE 'agent_%'
        WHERE m.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
          AND m.status != 0
          AND (m.group_id IS NULL OR m.group_id = 0)
        GROUP BY u.id
      ) as agent_stats
    `, [days]);

    const avgMessages = avgStats[0]?.avg_messages || 1;
    const activityScore = Math.min((messageCount / avgMessages) * 50, 100); // 归一化到0-100

    // 4. 计算粘性（用户复聊率：对话≥2次的用户占比）
    const [stickinessStats] = await pool.execute(`
      SELECT 
        COUNT(DISTINCT CASE WHEN msg_count >= 2 THEN user_id END) as repeat_users,
        COUNT(DISTINCT user_id) as total_users
      FROM (
        SELECT 
          CASE 
            WHEN sender_id = ? THEN receiver_id
            ELSE sender_id
          END as user_id,
          COUNT(*) as msg_count
        FROM messages
        WHERE (sender_id = ? OR receiver_id = ?)
          AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
          AND status != 0
          AND (group_id IS NULL OR group_id = 0)
        GROUP BY user_id
      ) as user_stats
    `, [agentUserId, agentUserId, agentUserId, days]);

    const repeatUsers = stickinessStats[0]?.repeat_users || 0;
    const totalChatUsers = stickinessStats[0]?.total_users || 0;
    const stickinessScore = totalChatUsers > 0 ? (repeatUsers / totalChatUsers) * 100 : 0;

    // 5. 计算深度（平均对话轮次）
    const [depthStats] = await pool.execute(`
      SELECT AVG(conversation_turns) as avg_turns
      FROM (
        SELECT 
          DATE(created_at) as date,
          CASE 
            WHEN sender_id = ? THEN receiver_id
            ELSE sender_id
          END as user_id,
          COUNT(*) as conversation_turns
        FROM messages
        WHERE (sender_id = ? OR receiver_id = ?)
          AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
          AND status != 0
          AND (group_id IS NULL OR group_id = 0)
        GROUP BY DATE(created_at), user_id
      ) as conv_stats
    `, [agentUserId, agentUserId, agentUserId, days]);

    const avgTurns = depthStats[0]?.avg_turns || 0;
    const depthScore = Math.min((avgTurns / 20) * 100, 100); // 上限20轮

    // 6. 计算覆盖（好友数 / 总用户数）
    // 智能体好友关系存储在friends表中（friend_id指向智能体用户）
    const [coverageStats] = await pool.execute(`
      SELECT COUNT(*) as friend_count
      FROM friends f
      JOIN users u ON f.friend_id = u.id
      WHERE u.phone = ? AND f.status = 1
    `, [`agent_${agentId}`]);

    const friendCount = coverageStats[0]?.friend_count || 0;

    // 获取总用户数
    const [totalUserStats] = await pool.execute(`SELECT COUNT(*) as total FROM users WHERE phone NOT LIKE 'agent_%'`);
    const totalUsers = totalUserStats[0]?.total || 1;

    const coverageScore = Math.min((friendCount / totalUsers) * 100, 100);

    // 7. 计算配置完整度
    const completenessScore = calculateCompletenessScore(agent);

    // 8. 综合评分
    const finalScore = (
      activityScore * WEIGHTS.activity +
      stickinessScore * WEIGHTS.stickiness +
      depthScore * WEIGHTS.depth +
      coverageScore * WEIGHTS.coverage +
      completenessScore * WEIGHTS.completeness
    );

    // 9. 确定等级
    const grade = getGradeFromScore(finalScore);

    return {
      agentId,
      agentName: agent.agent_name,
      score: Math.round(finalScore * 100) / 100,
      grade,
      breakdown: {
        activity: Math.round(activityScore * 100) / 100,
        stickiness: Math.round(stickinessScore * 100) / 100,
        depth: Math.round(depthScore * 100) / 100,
        coverage: Math.round(coverageScore * 100) / 100,
        completeness: Math.round(completenessScore * 100) / 100
      },
      metrics: {
        messageCount,
        avgMessages: Math.round(avgMessages * 100) / 100,
        repeatUsers,
        totalChatUsers,
        avgTurns: Math.round(avgTurns * 100) / 100,
        friendCount,
        totalUsers: totalUsers
      }
    };
  } catch (error) {
    Logger.error('计算智能体质量评分失败:', { agentId, error: error.message });
    throw error;
  }
}

/**
 * 计算配置完整度
 */
function calculateCompletenessScore(agent) {
  let score = 0;
  const checks = {
    avatar_url: agent.avatar_url ? 1 : 0,
    description: agent.description ? 1 : 0,
    personality: agent.personality ? 1 : 0,
    background_story: agent.background_story ? 1 : 0
  };

  const total = Object.keys(checks).length;
  const passed = Object.values(checks).reduce((sum, v) => sum + v, 0);

  return (passed / total) * 100;
}

/**
 * 仅计算配置完整度（用于无对话记录的智能体）
 */
function calculateCompletenessOnly(agent) {
  const completenessScore = calculateCompletenessScore(agent);
  return {
    agentId: agent.id,
    agentName: agent.agent_name,
    score: Math.round(completenessScore * WEIGHTS.completeness * 100) / 100,
    grade: getGradeFromScore(completenessScore * WEIGHTS.completeness),
    breakdown: {
      activity: 0,
      stickiness: 0,
      depth: 0,
      coverage: 0,
      completeness: Math.round(completenessScore * 100) / 100
    },
    metrics: {
      messageCount: 0,
      avgMessages: 0,
      repeatUsers: 0,
      totalChatUsers: 0,
      avgTurns: 0,
      friendCount: 0,
      totalUsers: 0
    }
  };
}

/**
 * 根据分数确定等级
 */
function getGradeFromScore(score) {
  if (score >= GRADE_THRESHOLDS.S) return 'S';
  if (score >= GRADE_THRESHOLDS.A) return 'A';
  if (score >= GRADE_THRESHOLDS.B) return 'B';
  if (score >= GRADE_THRESHOLDS.C) return 'C';
  return 'D';
}

/**
 * 批量计算所有上线智能体的质量评分
 * @param {Object} options - 选项
 * @returns {Object} 批量评分结果
 */
async function batchCalculateQualityScores(options = {}) {
  const pool = getPool();
  const { onlyLive = true } = options;

  try {
    // 获取所有需要评分的智能体
    let sql = `SELECT id FROM ai_agents WHERE enabled = 1`;
    if (onlyLive) {
      sql += ` AND (lifecycle_status = 'live' OR lifecycle_status IS NULL)`;
    }

    const [agents] = await pool.execute(sql);

    const results = {
      total: agents.length,
      success: 0,
      failed: 0,
      updated: 0,
      details: []
    };

    for (const agent of agents) {
      try {
        const scoreResult = await calculateAgentQualityScore(agent.id, options);

        // 更新数据库
        await pool.execute(
          `UPDATE ai_agents 
           SET quality_score = ?, quality_grade = ?, last_scored_at = NOW()
           WHERE id = ?`,
          [scoreResult.score, scoreResult.grade, agent.id]
        );

        results.success++;
        results.updated++;
        results.details.push({
          agentId: agent.id,
          agentName: scoreResult.agentName,
          score: scoreResult.score,
          grade: scoreResult.grade,
          status: 'success'
        });
      } catch (error) {
        results.failed++;
        results.details.push({
          agentId: agent.id,
          status: 'failed',
          error: error.message
        });
        Logger.warn('批量评分-单条失败:', { agentId: agent.id, error: error.message });
      }
    }

    Logger.info('批量质量评分完成:', {
      total: results.total,
      success: results.success,
      failed: results.failed,
      updated: results.updated
    });

    return results;
  } catch (error) {
    Logger.error('批量计算质量评分失败:', error);
    throw error;
  }
}

/**
 * 获取质量评分排行
 * @param {Object} options - 选项
 * @returns {Array} 排行列表
 */
async function getQualityRanking(options = {}) {
  const pool = getPool();
  const { limit = 20, grade = null, minScore = null } = options;

  try {
    let sql = `
      SELECT id, agent_key, agent_name, avatar_url, quality_score, quality_grade, 
             usage_count, last_scored_at
      FROM ai_agents
      WHERE enabled = 1 AND quality_score > 0
    `;

    const params = [];

    if (grade) {
      sql += ` AND quality_grade = ?`;
      params.push(grade);
    }

    if (minScore !== null) {
      sql += ` AND quality_score >= ?`;
      params.push(minScore);
    }

    sql += ` ORDER BY quality_score DESC, usage_count DESC LIMIT ?`;
    params.push(limit);

    const [agents] = await pool.execute(sql, params);

    return agents.map(a => ({
      id: a.id,
      agentKey: a.agent_key,
      agentName: a.agent_name,
      avatarUrl: a.avatar_url,
      qualityScore: a.quality_score,
      qualityGrade: a.quality_grade,
      usageCount: a.usage_count,
      lastScoredAt: a.last_scored_at
    }));
  } catch (error) {
    Logger.error('获取质量评分排行失败:', error);
    throw error;
  }
}

module.exports = {
  calculateAgentQualityScore,
  batchCalculateQualityScores,
  getQualityRanking,
  getGradeFromScore
};
