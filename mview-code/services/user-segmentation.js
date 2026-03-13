/**
 * 用户分群服务
 * 
 * 自动将用户分为7类：
 * - new_user:     新用户（注册≤7天）
 * - active_user:  活跃用户（7天内对话≥5次）
 * - silent_user:  沉默用户（7-30天无对话）
 * - churned_user: 流失用户（30天+无对话）
 * - high_value:   高价值用户（付费会员 or 高频使用）
 * - social_user:  社交型用户（好友≥10 or 频繁互动）
 * - explorer_user:探索型用户（对话过≥10个不同智能体）
 * 
 * 每个用户可同时属于多个分群（标签叠加）
 */

const { getPool } = require('../models/db');
const Logger = require('../utils/logger');

// 分群定义
const SEGMENT_DEFINITIONS = {
  new_user: {
    name: '新用户',
    description: '注册≤7天',
    color: '#4CAF50',
    strategy: '推荐入门级智能体，主动引导'
  },
  active_user: {
    name: '活跃用户',
    description: '7天内对话≥5次',
    color: '#2196F3',
    strategy: '推荐进阶智能体，推新品'
  },
  silent_user: {
    name: '沉默用户',
    description: '7-30天无对话',
    color: '#FF9800',
    strategy: '主动召回，推荐变化大的新智能体'
  },
  churned_user: {
    name: '流失用户',
    description: '30天+无对话',
    color: '#f44336',
    strategy: '强召回 + 推荐变化大的新智能体'
  },
  high_value: {
    name: '高价值用户',
    description: '付费会员 or 高频使用',
    color: '#9C27B0',
    strategy: '效果优先策略，VIP智能体'
  },
  social_user: {
    name: '社交型用户',
    description: '好友≥10 or 频繁互动',
    color: '#00BCD4',
    strategy: '推荐社交属性强的智能体'
  },
  explorer_user: {
    name: '探索型用户',
    description: '对话过≥10个不同智能体',
    color: '#FF5722',
    strategy: '推荐小众/新领域智能体'
  }
};

/**
 * 获取所有用户的分群统计
 * @returns {Object} 分群统计数据
 */
async function getUserSegmentStats() {
  const pool = getPool();

  try {
    // 获取总用户数（非智能体用户）
    const [totalResult] = await pool.execute(
      `SELECT COUNT(*) as total FROM users WHERE role = 0 AND phone NOT LIKE 'agent_%'`
    );
    const totalUsers = totalResult[0]?.total || 0;

    // 1. 新用户（注册≤7天）
    const [newUsers] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM users 
       WHERE role = 0 AND phone NOT LIKE 'agent_%'
       AND created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)`
    );

    // 2. 活跃用户（7天内有≥5条消息）
    const [activeUsers] = await pool.execute(
      `SELECT COUNT(DISTINCT sender_id) as cnt FROM messages 
       WHERE created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
       AND sender_id IN (SELECT id FROM users WHERE role = 0 AND phone NOT LIKE 'agent_%')
       GROUP BY sender_id HAVING COUNT(*) >= 5`
    );
    // COUNT DISTINCT of the grouped result
    const activeCount = activeUsers.length;

    // 3. 沉默用户（7-30天无对话）
    const [silentUsers] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM users u
       WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
       AND u.id NOT IN (
         SELECT DISTINCT sender_id FROM messages 
         WHERE created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
       )
       AND u.id IN (
         SELECT DISTINCT sender_id FROM messages 
         WHERE created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       )`
    );

    // 4. 流失用户（30天+无对话）
    const [churnedUsers] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM users u
       WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
       AND u.created_at < DATE_SUB(NOW(), INTERVAL 30 DAY)
       AND u.id NOT IN (
         SELECT DISTINCT sender_id FROM messages 
         WHERE created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
       )`
    );

    // 5. 高价值用户（有付费记录 或 7天内≥15条消息）
    const [highValueUsers] = await pool.execute(
      `SELECT COUNT(DISTINCT u.id) as cnt FROM users u
       WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
       AND (
         u.is_member = 1
         OR u.id IN (
           SELECT sender_id FROM messages 
           WHERE created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
           GROUP BY sender_id HAVING COUNT(*) >= 15
         )
       )`
    );

    // 6. 社交型用户（好友≥10）
    const [socialUsers] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM (
         SELECT user_id, COUNT(*) as friend_count FROM friends 
         WHERE user_id IN (SELECT id FROM users WHERE role = 0 AND phone NOT LIKE 'agent_%')
         GROUP BY user_id HAVING friend_count >= 10
       ) t`
    );

    // 7. 探索型用户（对话过≥10个不同智能体）
    const [explorerUsers] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM (
         SELECT m.sender_id, COUNT(DISTINCT CAST(SUBSTRING(u2.phone, 7) AS UNSIGNED)) as agent_count
         FROM messages m
         JOIN users u2 ON m.receiver_id = u2.id AND u2.phone LIKE 'agent_%'
         WHERE m.sender_id IN (SELECT id FROM users WHERE role = 0 AND phone NOT LIKE 'agent_%')
         GROUP BY m.sender_id HAVING agent_count >= 10
       ) t`
    );

    // 平均对话量（全局）
    const [avgMessages] = await pool.execute(
      `SELECT AVG(msg_count) as avg_msgs FROM (
         SELECT sender_id, COUNT(*) as msg_count FROM messages 
         WHERE created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
         AND sender_id IN (SELECT id FROM users WHERE role = 0 AND phone NOT LIKE 'agent_%')
         GROUP BY sender_id
       ) t`
    );

    // 上周同期数据（计算环比）
    const [lastWeekActive] = await pool.execute(
      `SELECT COUNT(DISTINCT sender_id) as cnt FROM messages 
       WHERE created_at BETWEEN DATE_SUB(NOW(), INTERVAL 14 DAY) AND DATE_SUB(NOW(), INTERVAL 7 DAY)
       AND sender_id IN (SELECT id FROM users WHERE role = 0 AND phone NOT LIKE 'agent_%')`
    );

    const segments = {
      new_user: {
        ...SEGMENT_DEFINITIONS.new_user,
        count: newUsers[0]?.cnt || 0,
        percentage: totalUsers > 0 ? ((newUsers[0]?.cnt || 0) / totalUsers * 100).toFixed(1) + '%' : '0%'
      },
      active_user: {
        ...SEGMENT_DEFINITIONS.active_user,
        count: activeCount,
        percentage: totalUsers > 0 ? (activeCount / totalUsers * 100).toFixed(1) + '%' : '0%'
      },
      silent_user: {
        ...SEGMENT_DEFINITIONS.silent_user,
        count: silentUsers[0]?.cnt || 0,
        percentage: totalUsers > 0 ? ((silentUsers[0]?.cnt || 0) / totalUsers * 100).toFixed(1) + '%' : '0%'
      },
      churned_user: {
        ...SEGMENT_DEFINITIONS.churned_user,
        count: churnedUsers[0]?.cnt || 0,
        percentage: totalUsers > 0 ? ((churnedUsers[0]?.cnt || 0) / totalUsers * 100).toFixed(1) + '%' : '0%'
      },
      high_value: {
        ...SEGMENT_DEFINITIONS.high_value,
        count: highValueUsers[0]?.cnt || 0,
        percentage: totalUsers > 0 ? ((highValueUsers[0]?.cnt || 0) / totalUsers * 100).toFixed(1) + '%' : '0%'
      },
      social_user: {
        ...SEGMENT_DEFINITIONS.social_user,
        count: socialUsers[0]?.cnt || 0,
        percentage: totalUsers > 0 ? ((socialUsers[0]?.cnt || 0) / totalUsers * 100).toFixed(1) + '%' : '0%'
      },
      explorer_user: {
        ...SEGMENT_DEFINITIONS.explorer_user,
        count: explorerUsers[0]?.cnt || 0,
        percentage: totalUsers > 0 ? ((explorerUsers[0]?.cnt || 0) / totalUsers * 100).toFixed(1) + '%' : '0%'
      }
    };

    return {
      totalUsers,
      segments,
      averageMessagesPerWeek: Math.round(avgMessages[0]?.avg_msgs || 0),
      weekOverWeek: {
        activeUsers: {
          current: activeCount,
          previous: lastWeekActive[0]?.cnt || 0,
          change: lastWeekActive[0]?.cnt > 0
            ? ((activeCount - lastWeekActive[0].cnt) / lastWeekActive[0].cnt * 100).toFixed(1) + '%'
            : 'N/A'
        }
      },
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    Logger.error('[用户分群] 统计失败:', { error: error.message });
    throw error;
  }
}

/**
 * 获取指定分群的用户列表
 * @param {string} segment - 分群类型
 * @param {Object} options - 分页选项
 * @returns {Object} 用户列表
 */
async function getSegmentUsers(segment, options = {}) {
  const pool = getPool();
  const { limit = 20, offset = 0 } = options;

  try {
    let sql = '';
    const params = [];

    switch (segment) {
      case 'new_user':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at 
               FROM users u
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               AND u.created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
               ORDER BY u.created_at DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      case 'active_user':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at, COUNT(m.id) as msg_count
               FROM users u
               JOIN messages m ON u.id = m.sender_id AND m.created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               GROUP BY u.id HAVING msg_count >= 5
               ORDER BY msg_count DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      case 'silent_user':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at,
                 (SELECT MAX(created_at) FROM messages WHERE sender_id = u.id) as last_message_at
               FROM users u
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               AND u.id NOT IN (
                 SELECT DISTINCT sender_id FROM messages WHERE created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
               )
               AND u.id IN (
                 SELECT DISTINCT sender_id FROM messages WHERE created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
               )
               ORDER BY last_message_at DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      case 'churned_user':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at,
                 (SELECT MAX(created_at) FROM messages WHERE sender_id = u.id) as last_message_at
               FROM users u
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               AND u.created_at < DATE_SUB(NOW(), INTERVAL 30 DAY)
               AND u.id NOT IN (
                 SELECT DISTINCT sender_id FROM messages WHERE created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
               )
               ORDER BY u.created_at DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      case 'high_value':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at, u.is_member,
                 COALESCE(msg_stats.msg_count, 0) as recent_messages
               FROM users u
               LEFT JOIN (
                 SELECT sender_id, COUNT(*) as msg_count FROM messages 
                 WHERE created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
                 GROUP BY sender_id
               ) msg_stats ON u.id = msg_stats.sender_id
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               AND (u.is_member = 1 OR msg_stats.msg_count >= 15)
               ORDER BY msg_stats.msg_count DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      case 'social_user':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at, 
                 COUNT(f.friend_id) as friend_count
               FROM users u
               JOIN friends f ON u.id = f.user_id
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               GROUP BY u.id HAVING friend_count >= 10
               ORDER BY friend_count DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      case 'explorer_user':
        sql = `SELECT u.id, u.nickname, u.avatar_url, u.created_at,
                 COUNT(DISTINCT CAST(SUBSTRING(u2.phone, 7) AS UNSIGNED)) as agent_count
               FROM users u
               JOIN messages m ON u.id = m.sender_id
               JOIN users u2 ON m.receiver_id = u2.id AND u2.phone LIKE 'agent_%'
               WHERE u.role = 0 AND u.phone NOT LIKE 'agent_%'
               GROUP BY u.id HAVING agent_count >= 10
               ORDER BY agent_count DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);
        break;

      default:
        return { users: [], total: 0 };
    }

    const [users] = await pool.execute(sql, params);
    return { users, total: users.length };
  } catch (error) {
    Logger.error('[用户分群] 获取分群用户失败:', { segment, error: error.message });
    throw error;
  }
}

/**
 * 判断用户属于哪些分群
 * @param {number} userId - 用户ID
 * @returns {Array<string>} 分群列表
 */
async function getUserSegments(userId) {
  const pool = getPool();
  const segments = [];

  try {
    // 用户基本信息
    const [userRows] = await pool.execute(
      `SELECT id, created_at, is_member FROM users WHERE id = ?`, [userId]
    );
    if (userRows.length === 0) return segments;
    const user = userRows[0];

    const daysSinceRegistration = (Date.now() - new Date(user.created_at).getTime()) / (24 * 3600 * 1000);

    // 新用户
    if (daysSinceRegistration <= 7) segments.push('new_user');

    // 7天消息数
    const [msgStats] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM messages 
       WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 7 DAY)`,
      [userId]
    );
    const recentMsgCount = msgStats[0]?.cnt || 0;

    // 活跃用户
    if (recentMsgCount >= 5) segments.push('active_user');

    // 高价值用户
    if (user.is_member === 1 || recentMsgCount >= 15) segments.push('high_value');

    // 沉默/流失
    if (recentMsgCount === 0) {
      const [anyRecent] = await pool.execute(
        `SELECT COUNT(*) as cnt FROM messages 
         WHERE sender_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 30 DAY)`,
        [userId]
      );
      if (anyRecent[0]?.cnt > 0) {
        segments.push('silent_user');
      } else if (daysSinceRegistration > 30) {
        segments.push('churned_user');
      }
    }

    // 社交型
    const [friendStats] = await pool.execute(
      `SELECT COUNT(*) as cnt FROM friends WHERE user_id = ?`, [userId]
    );
    if (friendStats[0]?.cnt >= 10) segments.push('social_user');

    // 探索型
    const [agentStats] = await pool.execute(
      `SELECT COUNT(DISTINCT CAST(SUBSTRING(u2.phone, 7) AS UNSIGNED)) as cnt
       FROM messages m
       JOIN users u2 ON m.receiver_id = u2.id AND u2.phone LIKE 'agent_%'
       WHERE m.sender_id = ?`,
      [userId]
    );
    if (agentStats[0]?.cnt >= 10) segments.push('explorer_user');

    return segments;
  } catch (error) {
    Logger.warn('[用户分群] 获取用户分群失败:', { userId, error: error.message });
    return segments;
  }
}

module.exports = {
  getUserSegmentStats,
  getSegmentUsers,
  getUserSegments,
  SEGMENT_DEFINITIONS
};
