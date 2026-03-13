/**
 * 智能体 Prompt 版本管理服务
 * 
 * 功能：
 * 1. 每次修改 system_prompt 自动保存版本
 * 2. 可回滚到任意历史版本
 * 3. 可对比两个版本的差异
 * 4. 可记录每个版本的效果评分
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

/**
 * 保存 Prompt 版本
 * @param {number} agentId - 智能体ID
 * @param {string} systemPrompt - 系统提示词
 * @param {string} changeNotes - 修改说明
 * @param {number} userId - 操作者ID
 * @returns {Promise<number>} 版本号
 */
async function savePromptVersion(agentId, systemPrompt, changeNotes = '', userId = null) {
  const pool = getPool();
  
  try {
    // 1. 获取当前最大版本号
    const [versions] = await pool.execute(
      `SELECT MAX(version) as max_version FROM ai_agent_prompt_versions WHERE agent_id = ?`,
      [agentId]
    );

    const nextVersion = (versions[0]?.max_version || 0) + 1;

    // 2. 将当前激活版本设为非激活
    await pool.execute(
      `UPDATE ai_agent_prompt_versions SET is_active = 0 WHERE agent_id = ? AND is_active = 1`,
      [agentId]
    );

    // 3. 插入新版本
    const [result] = await pool.execute(
      `INSERT INTO ai_agent_prompt_versions 
       (agent_id, version, system_prompt, change_notes, is_active, created_by)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [agentId, nextVersion, systemPrompt, changeNotes, userId]
    );

    Logger.info('保存Prompt版本成功:', { agentId, version: nextVersion });
    return nextVersion;
  } catch (error) {
    Logger.error('保存Prompt版本失败:', { agentId, error: error.message });
    throw error;
  }
}

/**
 * 获取智能体的所有 Prompt 版本
 * @param {number} agentId - 智能体ID
 * @returns {Promise<Array>} 版本列表
 */
async function getPromptVersions(agentId) {
  const pool = getPool();
  
  try {
    const [versions] = await pool.execute(
      `SELECT id, version, system_prompt, change_notes, is_active, 
              performance_score, created_by, created_at
       FROM ai_agent_prompt_versions
       WHERE agent_id = ?
       ORDER BY version DESC`,
      [agentId]
    );

    return versions.map(v => ({
      id: v.id,
      version: v.version,
      systemPrompt: v.system_prompt,
      changeNotes: v.change_notes,
      isActive: v.is_active === 1,
      performanceScore: v.performance_score ? parseFloat(v.performance_score) : null,
      createdBy: v.created_by,
      createdAt: v.created_at
    }));
  } catch (error) {
    Logger.error('获取Prompt版本列表失败:', { agentId, error: error.message });
    throw error;
  }
}

/**
 * 激活指定版本（回滚）
 * @param {number} agentId - 智能体ID
 * @param {number} version - 版本号
 * @param {number} userId - 操作者ID
 * @returns {Promise<boolean>} 是否成功
 */
async function activatePromptVersion(agentId, version, userId = null) {
  const pool = getPool();
  
  try {
    await pool.execute('START TRANSACTION');

    // 1. 获取指定版本
    const [versions] = await pool.execute(
      `SELECT system_prompt FROM ai_agent_prompt_versions 
       WHERE agent_id = ? AND version = ?`,
      [agentId, version]
    );

    if (versions.length === 0) {
      throw new Error(`版本 ${version} 不存在`);
    }

    const targetPrompt = versions[0].system_prompt;

    // 2. 将当前激活版本设为非激活
    await pool.execute(
      `UPDATE ai_agent_prompt_versions SET is_active = 0 WHERE agent_id = ? AND is_active = 1`,
      [agentId]
    );

    // 3. 激活指定版本
    await pool.execute(
      `UPDATE ai_agent_prompt_versions SET is_active = 1 WHERE agent_id = ? AND version = ?`,
      [agentId, version]
    );

    // 4. 更新智能体的 system_prompt
    await pool.execute(
      `UPDATE ai_agents SET system_prompt = ?, updated_by = ? WHERE id = ?`,
      [targetPrompt, userId, agentId]
    );

    await pool.execute('COMMIT');

    Logger.info('激活Prompt版本成功:', { agentId, version });
    return true;
  } catch (error) {
    await pool.execute('ROLLBACK');
    Logger.error('激活Prompt版本失败:', { agentId, version, error: error.message });
    throw error;
  }
}

/**
 * 对比两个版本的差异
 * @param {number} agentId - 智能体ID
 * @param {number} version1 - 版本1
 * @param {number} version2 - 版本2
 * @returns {Promise<Object>} 差异信息
 */
async function comparePromptVersions(agentId, version1, version2) {
  const pool = getPool();
  
  try {
    const [versions] = await pool.execute(
      `SELECT version, system_prompt, change_notes, created_at
       FROM ai_agent_prompt_versions
       WHERE agent_id = ? AND version IN (?, ?)
       ORDER BY version ASC`,
      [agentId, version1, version2]
    );

    if (versions.length !== 2) {
      throw new Error('版本不存在');
    }

    const v1 = versions.find(v => v.version === version1);
    const v2 = versions.find(v => v.version === version2);

    // 简单的文本差异（可以后续使用 diff 库）
    const prompt1 = v1.system_prompt || '';
    const prompt2 = v2.system_prompt || '';

    return {
      version1: {
        version: v1.version,
        prompt: prompt1,
        changeNotes: v1.change_notes,
        createdAt: v1.created_at
      },
      version2: {
        version: v2.version,
        prompt: prompt2,
        changeNotes: v2.change_notes,
        createdAt: v2.created_at
      },
      diff: {
        lengthDiff: prompt2.length - prompt1.length,
        isSame: prompt1 === prompt2
      }
    };
  } catch (error) {
    Logger.error('对比Prompt版本失败:', { agentId, version1, version2, error: error.message });
    throw error;
  }
}

/**
 * 更新版本的效果评分
 * @param {number} agentId - 智能体ID
 * @param {number} version - 版本号
 * @param {number} performanceScore - 效果评分（0-100）
 * @returns {Promise<boolean>} 是否成功
 */
async function updateVersionPerformanceScore(agentId, version, performanceScore) {
  const pool = getPool();
  
  try {
    await pool.execute(
      `UPDATE ai_agent_prompt_versions 
       SET performance_score = ? 
       WHERE agent_id = ? AND version = ?`,
      [performanceScore, agentId, version]
    );

    Logger.info('更新版本效果评分成功:', { agentId, version, performanceScore });
    return true;
  } catch (error) {
    Logger.error('更新版本效果评分失败:', { agentId, version, error: error.message });
    throw error;
  }
}

module.exports = {
  savePromptVersion,
  getPromptVersions,
  activatePromptVersion,
  comparePromptVersions,
  updateVersionPerformanceScore
};
