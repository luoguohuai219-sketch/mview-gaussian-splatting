/**
 * 对话抽样审核服务
 * 
 * 功能：
 * 1. 自动抽样对话进行审核
 * 2. 管理员审核对话质量
 * 3. 标记问题对话
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 自动抽样对话（按智能体、按时间、按用户）
 */
async function sampleConversations(options = {}) {
  const pool = getPool();
  const {
    agentId = null,
    sampleRate = 0.05, // 5%抽样率
    minMessages = 5, // 最少消息数
    maxSamples = 100 // 最多抽样数
  } = options;

  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS conversation_audit (
        id INT PRIMARY KEY AUTO_INCREMENT,
        agent_id INT NOT NULL,
        user_id INT NOT NULL,
        conversation_id VARCHAR(100) NOT NULL,
        message_count INT DEFAULT 0,
        audit_status ENUM('pending', 'reviewed', 'flagged', 'approved') DEFAULT 'pending',
        quality_score DECIMAL(3,1) NULL,
        issues TEXT NULL,
        reviewer_id INT NULL,
        reviewed_at DATETIME NULL,
        review_notes TEXT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_agent_status (agent_id, audit_status),
        INDEX idx_status (audit_status),
        INDEX idx_created (created_at),
        INDEX idx_reviewer (reviewer_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 查询符合条件的对话
    let sql = `
      SELECT 
        m.receiver_id as agent_user_id,
        m.sender_id as user_id,
        COUNT(DISTINCT DATE(m.created_at)) as session_days,
        COUNT(m.id) as message_count,
        MIN(m.created_at) as first_message,
        MAX(m.created_at) as last_message,
        GROUP_CONCAT(DISTINCT CAST(SUBSTRING(u.phone, 7) AS UNSIGNED)) as agent_ids
      FROM messages m
      JOIN users u ON m.receiver_id = u.id
      WHERE u.phone LIKE 'agent_%'
        AND m.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
    `;

    const params = [];
    if (agentId) {
      sql += ` AND CAST(SUBSTRING(u.phone, 7) AS UNSIGNED) = ?`;
      params.push(agentId);
    }

    sql += `
      GROUP BY m.receiver_id, m.sender_id
      HAVING message_count >= ?
      ORDER BY RAND()
      LIMIT ?
    `;
    params.push(minMessages, maxSamples);

    const [conversations] = await pool.execute(sql, params);

    // 检查哪些对话已经审核过
    const existingAudits = new Set();
    if (conversations.length > 0) {
      const conversationIds = conversations.map(c => 
        `agent_${c.agent_ids.split(',')[0]}_user_${c.user_id}`
      );
      const placeholders = conversationIds.map(() => '?').join(',');
      const [existing] = await pool.execute(
        `SELECT conversation_id FROM conversation_audit 
         WHERE conversation_id IN (${placeholders})`,
        conversationIds
      );
      existing.forEach(e => existingAudits.add(e.conversation_id));
    }

    // 插入新的审核记录（只插入未审核的）
    const samples = [];
    for (const conv of conversations) {
      const conversationId = `agent_${conv.agent_ids.split(',')[0]}_user_${conv.user_id}`;
      if (existingAudits.has(conversationId)) continue;

      // 按抽样率决定是否插入
      if (Math.random() > sampleRate) continue;

      const [result] = await pool.execute(
        `INSERT INTO conversation_audit 
         (agent_id, user_id, conversation_id, message_count)
         VALUES (?, ?, ?, ?)`,
        [parseInt(conv.agent_ids.split(',')[0]), conv.user_id, conversationId, conv.message_count]
      );

      samples.push({
        id: result.insertId,
        agentId: parseInt(conv.agent_ids.split(',')[0]),
        userId: conv.user_id,
        conversationId,
        messageCount: conv.message_count
      });
    }

    Logger.info('对话抽样完成', { total: conversations.length, sampled: samples.length });
    return samples;
  } catch (error) {
    Logger.error('对话抽样失败', { error: error.message });
    throw error;
  }
}

/**
 * 审核对话
 */
async function reviewConversation(auditId, reviewData) {
  const pool = getPool();
  const {
    reviewerId,
    auditStatus, // 'reviewed', 'flagged', 'approved'
    qualityScore = null, // 1-5
    issues = null, // JSON字符串
    reviewNotes = null
  } = reviewData;

  try {
    await pool.execute(
      `UPDATE conversation_audit 
       SET audit_status = ?,
           quality_score = ?,
           issues = ?,
           reviewer_id = ?,
           reviewed_at = NOW(),
           review_notes = ?
       WHERE id = ?`,
      [auditStatus, qualityScore, issues, reviewerId, reviewNotes, auditId]
    );

    Logger.info('对话审核完成', { auditId, reviewerId, auditStatus });
    return { success: true };
  } catch (error) {
    Logger.error('审核对话失败', { error: error.message, auditId });
    throw error;
  }
}

/**
 * 获取待审核对话列表
 */
async function getPendingAudits(agentId = null, limit = 50) {
  const pool = getPool();
  
  try {
    let sql = `
      SELECT ca.*, a.agent_name, a.agent_key, u.nickname, u.phone
      FROM conversation_audit ca
      JOIN ai_agents a ON ca.agent_id = a.id
      LEFT JOIN users u ON ca.user_id = u.id
      WHERE ca.audit_status = 'pending'
    `;
    const params = [];

    if (agentId) {
      sql += ` AND ca.agent_id = ?`;
      params.push(agentId);
    }

    sql += ` ORDER BY ca.created_at DESC LIMIT ?`;
    params.push(limit);

    const [rows] = await pool.execute(sql, params);
    return rows;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取待审核列表失败', { error: error.message });
    return [];
  }
}

/**
 * 获取对话审核统计
 */
async function getAuditStats(agentId = null) {
  const pool = getPool();
  
  try {
    let sql = `
      SELECT 
        audit_status,
        COUNT(*) as count,
        AVG(quality_score) as avg_score
      FROM conversation_audit
      WHERE 1=1
    `;
    const params = [];

    if (agentId) {
      sql += ` AND agent_id = ?`;
      params.push(agentId);
    }

    sql += ` GROUP BY audit_status`;

    const [rows] = await pool.execute(sql, params);

    const stats = {
      pending: 0,
      reviewed: 0,
      flagged: 0,
      approved: 0,
      avgQualityScore: 0
    };

    let totalScore = 0;
    let scoreCount = 0;

    rows.forEach(row => {
      stats[row.audit_status] = row.count;
      if (row.avg_score) {
        totalScore += parseFloat(row.avg_score) * row.count;
        scoreCount += row.count;
      }
    });

    if (scoreCount > 0) {
      stats.avgQualityScore = (totalScore / scoreCount).toFixed(1);
    }

    return stats;
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return { pending: 0, reviewed: 0, flagged: 0, approved: 0, avgQualityScore: 0 };
    }
    Logger.error('获取审核统计失败', { error: error.message });
    return { pending: 0, reviewed: 0, flagged: 0, approved: 0, avgQualityScore: 0 };
  }
}

module.exports = {
  sampleConversations,
  reviewConversation,
  getPendingAudits,
  getAuditStats
};
