/**
 * 人设漂移监控服务
 * 
 * 功能：
 * 1. 建立智能体人设基准
 * 2. 定期检测人设是否漂移
 * 3. 生成漂移报告
 * 4. 发送告警
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 提取关键词（从system_prompt中提取）
 */
function extractKeywords(text) {
  if (!text) return [];
  
  // 简单的关键词提取：去除常见停用词，提取重要词汇
  const stopWords = new Set(['的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好', '自己', '这']);
  
  const words = text
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9\s]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length >= 2 && !stopWords.has(w));
  
  // 统计词频
  const wordFreq = {};
  words.forEach(w => {
    wordFreq[w] = (wordFreq[w] || 0) + 1;
  });
  
  // 返回前20个高频词
  return Object.entries(wordFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([word]) => word);
}

/**
 * 计算两个关键词集合的相似度
 */
function calculateKeywordSimilarity(keywords1, keywords2) {
  if (!keywords1 || !keywords2 || keywords1.length === 0 || keywords2.length === 0) {
    return 0;
  }
  
  const set1 = new Set(keywords1);
  const set2 = new Set(keywords2);
  
  const intersection = [...set1].filter(x => set2.has(x)).length;
  const union = new Set([...set1, ...set2]).size;
  
  return union > 0 ? (intersection / union) * 100 : 0;
}

/**
 * 建立人设基准
 */
async function establishBaseline(agentId) {
  const pool = getPool();
  const { getAgentById } = require('../models/ai-agents');
  
  try {
    const agent = await getAgentById(agentId);
    if (!agent) {
      throw new Error('智能体不存在');
    }

    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS persona_drift_monitoring (
        id INT PRIMARY KEY AUTO_INCREMENT,
        agent_id INT NOT NULL,
        baseline_personality JSON NOT NULL,
        baseline_keywords JSON NULL,
        current_personality JSON NULL,
        current_keywords JSON NULL,
        drift_score DECIMAL(5,2) DEFAULT 0.00,
        drift_detected_at DATETIME NULL,
        drift_reason TEXT NULL,
        monitoring_enabled TINYINT(1) DEFAULT 1,
        alert_threshold DECIMAL(5,2) DEFAULT 50.00,
        last_checked_at DATETIME NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY unique_agent (agent_id),
        INDEX idx_drift_score (drift_score),
        INDEX idx_last_checked (last_checked_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const baselinePersonality = agent.personality ? JSON.parse(agent.personality) : {};
    const baselineKeywords = extractKeywords(agent.system_prompt || '');

    // 插入或更新基准
    await pool.execute(
      `INSERT INTO persona_drift_monitoring 
       (agent_id, baseline_personality, baseline_keywords, monitoring_enabled)
       VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         baseline_personality = VALUES(baseline_personality),
         baseline_keywords = VALUES(baseline_keywords),
         updated_at = NOW()`,
      [
        agentId,
        JSON.stringify(baselinePersonality),
        JSON.stringify(baselineKeywords)
      ]
    );

    Logger.info('人设基准已建立', { agentId });
    return true;
  } catch (error) {
    Logger.error('建立人设基准失败', { error: error.message, agentId });
    throw error;
  }
}

/**
 * 检测人设漂移
 */
async function detectPersonaDrift(agentId) {
  const pool = getPool();
  const { getAgentById } = require('../models/ai-agents');
  
  try {
    // 确保表存在
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS persona_drift_history (
        id INT PRIMARY KEY AUTO_INCREMENT,
        agent_id INT NOT NULL,
        drift_score DECIMAL(5,2) NOT NULL,
        drift_details JSON NULL,
        detected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_agent (agent_id),
        INDEX idx_detected (detected_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // 获取监控配置
    const [monitoring] = await pool.execute(
      'SELECT * FROM persona_drift_monitoring WHERE agent_id = ?',
      [agentId]
    );

    if (monitoring.length === 0) {
      // 如果没有基准，先建立
      await establishBaseline(agentId);
      return { driftScore: 0, detected: false };
    }

    const config = monitoring[0];
    if (!config.monitoring_enabled) {
      return { driftScore: 0, detected: false };
    }

    // 获取当前智能体信息
    const agent = await getAgentById(agentId);
    if (!agent) {
      throw new Error('智能体不存在');
    }

    const baselinePersonality = JSON.parse(config.baseline_personality || '{}');
    const baselineKeywords = JSON.parse(config.baseline_keywords || '[]');
    const currentPersonality = agent.personality ? JSON.parse(agent.personality) : {};
    const currentKeywords = extractKeywords(agent.system_prompt || '');

    // 计算漂移分数
    let driftScore = 0;
    const driftReasons = [];

    // 1. 关键词相似度（权重50%）
    const keywordSimilarity = calculateKeywordSimilarity(baselineKeywords, currentKeywords);
    const keywordDrift = 100 - keywordSimilarity;
    driftScore += keywordDrift * 0.5;
    if (keywordDrift > 30) {
      driftReasons.push(`关键词相似度下降 ${keywordDrift.toFixed(1)}%`);
    }

    // 2. 性格特征变化（权重50%）
    const personalityKeys = new Set([...Object.keys(baselinePersonality), ...Object.keys(currentPersonality)]);
    let personalityDrift = 0;
    personalityKeys.forEach(key => {
      const baselineValue = baselinePersonality[key];
      const currentValue = currentPersonality[key];
      if (baselineValue !== undefined && currentValue !== undefined) {
        if (typeof baselineValue === 'number' && typeof currentValue === 'number') {
          personalityDrift += Math.abs(baselineValue - currentValue) / Math.max(Math.abs(baselineValue), 1) * 100;
        } else if (baselineValue !== currentValue) {
          personalityDrift += 50; // 类型变化或值变化
        }
      } else if (baselineValue !== currentValue) {
        personalityDrift += 30; // 新增或删除特征
      }
    });
    driftScore += (personalityDrift / personalityKeys.size) * 0.5;
    if (personalityDrift > 20) {
      driftReasons.push(`性格特征发生变化`);
    }

    // 更新监控记录
    const alertThreshold = parseFloat(config.alert_threshold) || 50.0;
    const detected = driftScore >= alertThreshold;

    await pool.execute(
      `UPDATE persona_drift_monitoring 
       SET current_personality = ?,
           current_keywords = ?,
           drift_score = ?,
           drift_detected_at = ${detected ? 'NOW()' : 'drift_detected_at'},
           drift_reason = ?,
           last_checked_at = NOW()
       WHERE agent_id = ?`,
      [
        JSON.stringify(currentPersonality),
        JSON.stringify(currentKeywords),
        driftScore,
        driftReasons.join('; ') || null,
        agentId
      ]
    );

    // 如果检测到漂移，记录历史
    if (detected) {
      await pool.execute(
        `INSERT INTO persona_drift_history (agent_id, drift_score, drift_details)
         VALUES (?, ?, ?)`,
        [
          agentId,
          driftScore,
          JSON.stringify({
            keywordSimilarity,
            keywordDrift,
            personalityDrift,
            reasons: driftReasons
          })
        ]
      );

      Logger.warn('检测到人设漂移', { agentId, driftScore, reasons: driftReasons });
    }

    return {
      driftScore: parseFloat(driftScore.toFixed(2)),
      detected,
      reasons: driftReasons
    };
  } catch (error) {
    Logger.error('检测人设漂移失败', { error: error.message, agentId });
    throw error;
  }
}

/**
 * 批量检测所有智能体的人设漂移
 */
async function batchDetectPersonaDrift(limit = 100) {
  const pool = getPool();
  
  try {
    const [agents] = await pool.execute(
      `SELECT id FROM ai_agents 
       WHERE enabled = 1 AND lifecycle_status = 'live'
       LIMIT ?`,
      [limit]
    );

    const results = [];
    for (const agent of agents) {
      try {
        const result = await detectPersonaDrift(agent.id);
        results.push({ agentId: agent.id, ...result });
      } catch (error) {
        Logger.warn('检测人设漂移失败', { agentId: agent.id, error: error.message });
      }
    }

    const detectedCount = results.filter(r => r.detected).length;
    Logger.info('批量检测人设漂移完成', { total: agents.length, detected: detectedCount });
    
    return results;
  } catch (error) {
    Logger.error('批量检测人设漂移失败', { error: error.message });
    return [];
  }
}

/**
 * 获取人设漂移报告
 */
async function getPersonaDriftReport(agentId) {
  const pool = getPool();
  
  try {
    const [monitoring] = await pool.execute(
      'SELECT * FROM persona_drift_monitoring WHERE agent_id = ?',
      [agentId]
    );

    if (monitoring.length === 0) {
      return null;
    }

    const [history] = await pool.execute(
      `SELECT * FROM persona_drift_history 
       WHERE agent_id = ?
       ORDER BY detected_at DESC
       LIMIT 10`,
      [agentId]
    );

    return {
      ...monitoring[0],
      baselinePersonality: JSON.parse(monitoring[0].baseline_personality || '{}'),
      baselineKeywords: JSON.parse(monitoring[0].baseline_keywords || '[]'),
      currentPersonality: monitoring[0].current_personality ? JSON.parse(monitoring[0].current_personality) : null,
      currentKeywords: monitoring[0].current_keywords ? JSON.parse(monitoring[0].current_keywords) : null,
      history: history.map(h => ({
        ...h,
        driftDetails: h.drift_details ? JSON.parse(h.drift_details) : null
      }))
    };
  } catch (error) {
    Logger.error('获取人设漂移报告失败', { error: error.message, agentId });
    return null;
  }
}

module.exports = {
  establishBaseline,
  detectPersonaDrift,
  batchDetectPersonaDrift,
  getPersonaDriftReport
};
