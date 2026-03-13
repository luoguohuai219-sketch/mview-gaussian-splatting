/**
 * Prompt相似度检测服务
 * 
 * 功能：
 * 1. 计算智能体Prompt之间的相似度
 * 2. 检测重复/相似的Prompt
 * 3. 提供Prompt优化建议
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 计算两个文本的余弦相似度
 */
function cosineSimilarity(text1, text2) {
  // 简单的词频向量化
  const words1 = text1.toLowerCase().split(/\s+/).filter(w => w.length > 2);
  const words2 = text2.toLowerCase().split(/\s+/).filter(w => w.length > 2);
  
  const allWords = new Set([...words1, ...words2]);
  const vec1 = Array.from(allWords).map(w => words1.filter(x => x === w).length);
  const vec2 = Array.from(allWords).map(w => words2.filter(x => x === w).length);
  
  // 计算余弦相似度
  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;
  
  for (let i = 0; i < vec1.length; i++) {
    dotProduct += vec1[i] * vec2[i];
    norm1 += vec1[i] * vec1[i];
    norm2 += vec2[i] * vec2[i];
  }
  
  if (norm1 === 0 || norm2 === 0) return 0;
  return dotProduct / (Math.sqrt(norm1) * Math.sqrt(norm2));
}

/**
 * 计算两个Prompt的相似度
 */
async function calculateSimilarity(agentId1, agentId2) {
  const pool = getPool();
  
  try {
    const [agents] = await pool.execute(
      `SELECT id, agent_name, system_prompt FROM ai_agents WHERE id IN (?, ?)`,
      [agentId1, agentId2]
    );

    if (agents.length !== 2) {
      throw new Error('智能体不存在');
    }

    const prompt1 = agents.find(a => a.id === agentId1).system_prompt || '';
    const prompt2 = agents.find(a => a.id === agentId2).system_prompt || '';

    if (!prompt1 || !prompt2) {
      return { similarity: 0, method: 'cosine' };
    }

    const similarity = cosineSimilarity(prompt1, prompt2);

    // 保存相似度记录
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS prompt_similarity (
        id INT PRIMARY KEY AUTO_INCREMENT,
        agent_id_1 INT NOT NULL,
        agent_id_2 INT NOT NULL,
        similarity_score DECIMAL(5,4) NOT NULL,
        comparison_method VARCHAR(50) DEFAULT 'cosine',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY unique_pair (agent_id_1, agent_id_2),
        INDEX idx_score (similarity_score),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await pool.execute(
      `INSERT INTO prompt_similarity (agent_id_1, agent_id_2, similarity_score, comparison_method)
       VALUES (?, ?, ?, 'cosine')
       ON DUPLICATE KEY UPDATE 
         similarity_score = VALUES(similarity_score),
         updated_at = NOW()`,
      [Math.min(agentId1, agentId2), Math.max(agentId1, agentId2), similarity]
    );

    return { similarity, method: 'cosine' };
  } catch (error) {
    Logger.error('计算Prompt相似度失败', { error: error.message, agentId1, agentId2 });
    throw error;
  }
}

/**
 * 批量计算所有智能体的Prompt相似度
 */
async function batchCalculateSimilarity(threshold = 0.8) {
  const pool = getPool();
  
  try {
    const [agents] = await pool.execute(
      `SELECT id, agent_name, system_prompt FROM ai_agents WHERE enabled = 1 AND system_prompt IS NOT NULL AND system_prompt != ''`
    );

    const similarPairs = [];
    
    // 两两比较
    for (let i = 0; i < agents.length; i++) {
      for (let j = i + 1; j < agents.length; j++) {
        try {
          const result = await calculateSimilarity(agents[i].id, agents[j].id);
          if (result.similarity >= threshold) {
            similarPairs.push({
              agentId1: agents[i].id,
              agentName1: agents[i].agent_name,
              agentId2: agents[j].id,
              agentName2: agents[j].agent_name,
              similarity: result.similarity
            });
          }
        } catch (e) {
          Logger.warn('计算相似度失败', { agent1: agents[i].id, agent2: agents[j].id, error: e.message });
        }
      }
    }

    Logger.info('批量计算相似度完成', { total: agents.length, similarPairs: similarPairs.length });
    return similarPairs.sort((a, b) => b.similarity - a.similarity);
  } catch (error) {
    Logger.error('批量计算相似度失败', { error: error.message });
    throw error;
  }
}

/**
 * 获取与指定智能体相似的智能体列表
 */
async function getSimilarAgents(agentId, threshold = 0.7, limit = 10) {
  const pool = getPool();
  
  try {
    const [rows] = await pool.execute(
      `SELECT 
        ps.agent_id_1,
        ps.agent_id_2,
        ps.similarity_score,
        CASE 
          WHEN ps.agent_id_1 = ? THEN ps.agent_id_2
          ELSE ps.agent_id_1
        END as similar_agent_id,
        a.agent_name,
        a.agent_key
       FROM prompt_similarity ps
       JOIN ai_agents a ON (
         CASE 
           WHEN ps.agent_id_1 = ? THEN a.id = ps.agent_id_2
           ELSE a.id = ps.agent_id_1
         END
       )
       WHERE (ps.agent_id_1 = ? OR ps.agent_id_2 = ?)
         AND ps.similarity_score >= ?
       ORDER BY ps.similarity_score DESC
       LIMIT ?`,
      [agentId, agentId, agentId, agentId, threshold, limit]
    );

    return rows.map(row => ({
      agentId: row.similar_agent_id,
      agentName: row.agent_name,
      agentKey: row.agent_key,
      similarity: parseFloat(row.similarity_score)
    }));
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return [];
    }
    Logger.error('获取相似智能体失败', { error: error.message, agentId });
    return [];
  }
}

module.exports = {
  calculateSimilarity,
  batchCalculateSimilarity,
  getSimilarAgents
};
