/**
 * 陪伴报告模型
 * 统计用户与智能体对话数据，生成陪伴报告
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');
const { getAgentIdFromUserId } = require('./agent-user');
const { getAgentById } = require('./ai-agents');

/**
 * 获取或生成用户陪伴报告
 * @param {Number} userId
 * @param {String} period - week | month
 */
async function getOrCreateReport(userId, period = 'week') {
  const pool = getPool();
  const now = new Date();
  let periodStart, periodEnd;
  if (period === 'month') {
    periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  } else {
    const day = now.getDay();
    const diff = day === 0 ? 6 : day - 1;
    periodStart = new Date(now);
    periodStart.setDate(periodStart.getDate() - diff);
    periodStart.setHours(0, 0, 0, 0);
    periodEnd = new Date(periodStart);
    periodEnd.setDate(periodEnd.getDate() + 6);
  }
  const startStr = periodStart.toISOString().slice(0, 10);
  const endStr = periodEnd.toISOString().slice(0, 10);

  const [rows] = await pool.execute(
    'SELECT id, report_data, created_at FROM user_companion_reports WHERE user_id = ? AND period = ? AND period_start = ?',
    [userId, period, startStr]
  );
  if (rows.length > 0) {
    const r = rows[0];
    return {
      period,
      periodStart: startStr,
      periodEnd: endStr,
      topAgents: (r.report_data && r.report_data.topAgents) || [],
      emotionKeywords: (r.report_data && r.report_data.emotionKeywords) || [],
      suggestions: (r.report_data && r.report_data.suggestions) || [],
      generatedAt: r.created_at
    };
  }

  // 从 messages 表聚合（用户与智能体/用户私聊，peer_id 为对方 user_id）
  const [simpleStats] = await pool.execute(`
    SELECT 
      CASE WHEN m.sender_id = ? THEN m.receiver_id ELSE m.sender_id END as peer_id,
      COUNT(*) as message_count,
      SUM(LENGTH(COALESCE(m.content,''))) as total_chars
    FROM messages m
    WHERE (m.sender_id = ? OR m.receiver_id = ?)
      AND m.group_id IS NULL
      AND m.created_at >= ?
      AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY)
    GROUP BY peer_id
    ORDER BY message_count DESC
    LIMIT 5
  `, [userId, userId, userId, startStr, endStr]);

  // 解析 peer 名称：负 ID 为智能体虚拟用户
  const topAgents = [];
  for (let i = 0; i < simpleStats.length; i++) {
    const s = simpleStats[i];
    const agentId = getAgentIdFromUserId(s.peer_id);
    if (!agentId) continue; // 只统计智能体对话
    let name = '智能体';
    try {
      const agent = await getAgentById(agentId);
      if (agent) name = agent.agent_name || name;
    } catch (_) {}
    topAgents.push({
      agentId,
      name,
      messageCount: s.message_count || 0
    });
  }

  const reportData = {
    topAgents,
    emotionKeywords: [],
    suggestions: []
  };

  try {
    await pool.execute(
      `INSERT INTO user_companion_reports (user_id, period, period_start, period_end, report_data)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE report_data = VALUES(report_data), created_at = NOW()`,
      [userId, period, startStr, endStr, JSON.stringify(reportData)]
    );
  } catch (e) {
    Logger.warn('保存陪伴报告失败', { error: e.message });
  }

  return {
    period,
    periodStart: startStr,
    periodEnd: endStr,
    topAgents: reportData.topAgents,
    emotionKeywords: reportData.emotionKeywords,
    suggestions: reportData.suggestions,
    generatedAt: new Date().toISOString()
  };
}

module.exports = {
  getOrCreateReport
};
