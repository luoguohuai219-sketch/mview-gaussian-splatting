/**
 * 智能体虚拟用户管理
 * 为智能体创建虚拟用户记录，使其可以作为好友添加
 */

const { getPool } = require('./db');
const { getAgentById } = require('./ai-agents');

/**
 * 确保智能体对应的虚拟用户存在
 * @param {Number} agentId - 智能体ID
 * @returns {Number} 虚拟用户ID
 */
async function ensureAgentUser(agentId) {
  const pool = getPool();
  
  // 获取智能体信息
  const agent = await getAgentById(agentId);
  if (!agent) {
    throw new Error('智能体不存在');
  }
  
  // 虚拟用户的phone格式：agent_{agentId}
  const agentPhone = `agent_${agentId}`;
  
  // 查找是否已存在该虚拟用户
  const [existing] = await pool.execute(
    'SELECT id FROM users WHERE phone = ?',
    [agentPhone]
  );
  
  if (existing.length > 0) {
    const userId = existing[0].id;
    // 更新用户信息（确保头像、昵称等是最新的）
    await pool.execute(
      `UPDATE users 
       SET nickname = ?, 
           avatar_url = ?,
           role = 0,
           status = 1,
           updated_at = NOW()
       WHERE id = ?`,
      [
        agent.agent_name || `智能体${agentId}`,
        agent.avatar_url || null,
        userId
      ]
    );
    return userId;
  }
  
  // 创建新的虚拟用户
  // 使用负数ID范围作为智能体虚拟用户ID（避免与真实用户冲突）
  // 例如：-1, -2, -3... 对应 agent_1, agent_2, agent_3...
  const virtualUserId = -agentId;
  
  try {
    await pool.execute(
      `INSERT INTO users (id, phone, nickname, avatar_url, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 1, NOW(), NOW())`,
      [
        virtualUserId,
        agentPhone,
        agent.agent_name || `智能体${agentId}`,
        agent.avatar_url || null
      ]
    );
    return virtualUserId;
  } catch (error) {
    // 如果ID冲突，尝试使用AUTO_INCREMENT
    if (error.code === 'ER_DUP_ENTRY' || error.message.includes('PRIMARY')) {
      // 先插入一个临时用户，然后更新ID
      const [tempResult] = await pool.execute(
        `INSERT INTO users (phone, nickname, avatar_url, role, status, created_at, updated_at)
         VALUES (?, ?, ?, 0, 1, NOW(), NOW())`,
        [
          agentPhone + '-temp',
          agent.agent_name || `智能体${agentId}`,
          agent.avatar_url || null
        ]
      );
      const tempId = tempResult.insertId;
      
      // 尝试更新ID为负数
      try {
        await pool.execute('UPDATE users SET id = ?, phone = ? WHERE id = ?', [
          virtualUserId,
          agentPhone,
          tempId
        ]);
        return virtualUserId;
      } catch (updateError) {
        // 如果更新失败，返回临时ID（这种情况应该很少见）
        console.warn(`无法将智能体${agentId}的虚拟用户ID设置为${virtualUserId}，使用临时ID: ${tempId}`);
        return tempId;
      }
    }
    throw error;
  }
}

/**
 * 检查用户是否为智能体虚拟用户
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否为智能体虚拟用户
 */
function isAgentUser(userId) {
  return userId < 0 || (typeof userId === 'string' && userId.startsWith('agent_'));
}

/**
 * 从虚拟用户ID获取智能体ID
 * @param {Number} userId - 虚拟用户ID（负数）
 * @returns {Number} 智能体ID
 */
function getAgentIdFromUserId(userId) {
  if (userId < 0) {
    return -userId;
  }
  return null;
}

/**
 * 从虚拟用户phone获取智能体ID
 * @param {String} phone - 虚拟用户phone（格式：agent_{agentId}）
 * @returns {Number|null} 智能体ID，如果不是智能体用户返回null
 */
function getAgentIdFromPhone(phone) {
  if (phone && phone.startsWith('agent_')) {
    const agentId = parseInt(phone.replace('agent_', ''));
    return isNaN(agentId) ? null : agentId;
  }
  return null;
}

/**
 * 获取智能体虚拟用户信息（包含智能体详细信息）
 * @param {Number} userId - 虚拟用户ID
 * @returns {Object|null} 包含用户和智能体信息的对象
 */
async function getAgentUserInfo(userId) {
  const pool = getPool();
  const agentId = getAgentIdFromUserId(userId);
  
  if (!agentId) {
    return null;
  }
  
  // 获取用户信息
  const [users] = await pool.execute(
    'SELECT id, phone, nickname, avatar_url, role, status FROM users WHERE id = ?',
    [userId]
  );
  
  if (users.length === 0) {
    return null;
  }
  
  const user = users[0];
  
  // 获取智能体信息
  const agent = await getAgentById(agentId);
  
  return {
    ...user,
    agent: agent,
    isAgent: true
  };
}

/**
 * 同步智能体虚拟用户的昵称和头像（后台修改智能体名称/头像后调用，前端列表会同步显示）
 * @param {Number} agentId - 智能体ID
 */
async function syncAgentUserProfile(agentId) {
  const pool = getPool();
  const agent = await getAgentById(agentId);
  if (!agent) return;
  const agentPhone = `agent_${agentId}`;
  await pool.execute(
    `UPDATE users SET nickname = ?, avatar_url = ?, updated_at = NOW() WHERE phone = ?`,
    [agent.agent_name || `智能体${agentId}`, agent.avatar_url || null, agentPhone]
  );
}

module.exports = {
  ensureAgentUser,
  isAgentUser,
  getAgentIdFromUserId,
  getAgentIdFromPhone,
  getAgentUserInfo,
  syncAgentUserProfile
};
