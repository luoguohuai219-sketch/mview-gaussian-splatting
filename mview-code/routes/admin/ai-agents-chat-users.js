/**
 * 管理后台：智能体指定聊天人管理（获取/设置/清除）
 */
const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../../middleware/auth');
const Logger = require('../../utils/logger');
const { getPool } = require('../../models/db');

// 获取智能体的指定聊天人列表
router.get('/ai-agents/:agentId/chat-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const pool = getPool();
    const [users] = await pool.execute(`
      SELECT u.id, u.phone, u.nickname, u.avatar_url, acu.status, acu.priority, acu.created_at
      FROM ai_agent_chat_users acu
      INNER JOIN users u ON acu.user_id = u.id
      WHERE acu.agent_id = ? AND acu.status = 1
      ORDER BY acu.priority ASC, acu.created_at ASC
    `, [agentId]);
    res.json({ success: true, users: users || [] });
  } catch (error) {
    Logger.error('获取智能体指定聊天人失败:', error);
    res.status(500).json({ success: false, error: '获取失败: ' + error.message });
  }
});

// 设置智能体的指定聊天人
router.put('/ai-agents/:agentId/chat-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const { userIds } = req.body;
    if (!Array.isArray(userIds)) {
      return res.status(400).json({ success: false, error: 'userIds必须是数组' });
    }
    const pool = getPool();
    const [agents] = await pool.execute('SELECT id FROM ai_agents WHERE id = ?', [agentId]);
    if (agents.length === 0) {
      return res.status(404).json({ success: false, error: '智能体不存在' });
    }
    if (userIds.length > 0) {
      const placeholders = userIds.map(() => '?').join(',');
      const [users] = await pool.execute(
        `SELECT id FROM users WHERE id IN (${placeholders})`,
        userIds
      );
      if (users.length !== userIds.length) {
        return res.status(400).json({ success: false, error: '部分用户不存在' });
      }
    }
    await pool.execute('DELETE FROM ai_agent_chat_users WHERE agent_id = ?', [agentId]);
    if (userIds.length > 0) {
      const values = userIds.map(() => `(?, ?, 1, 100, NOW(), NOW())`).join(', ');
      const params = userIds.flatMap(userId => [agentId, userId]);
      await pool.execute(
        `INSERT INTO ai_agent_chat_users (agent_id, user_id, status, priority, created_at, updated_at) VALUES ${values}`,
        params
      );
    }
    Logger.operation('AGENT_CHAT_USERS_UPDATED', req.user.id, { agentId, userIds });
    res.json({ success: true, message: `已设置 ${userIds.length} 个指定聊天人` });
  } catch (error) {
    Logger.error('设置智能体指定聊天人失败:', error);
    res.status(500).json({ success: false, error: '设置失败: ' + error.message });
  }
});

// 清除智能体的指定聊天人（允许所有用户聊天）
router.delete('/ai-agents/:agentId/chat-users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const agentId = parseInt(req.params.agentId);
    const pool = getPool();
    await pool.execute('DELETE FROM ai_agent_chat_users WHERE agent_id = ?', [agentId]);
    Logger.operation('AGENT_CHAT_USERS_CLEARED', req.user.id, { agentId });
    res.json({ success: true, message: '已清除指定聊天人，所有用户都可以聊天' });
  } catch (error) {
    Logger.error('清除智能体指定聊天人失败:', error);
    res.status(500).json({ success: false, error: '清除失败: ' + error.message });
  }
});

module.exports = router;
