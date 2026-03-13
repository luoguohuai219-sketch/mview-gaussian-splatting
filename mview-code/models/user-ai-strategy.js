/**
 * 用户AI策略管理模型
 * 
 * 策略模式：
 * - effect_first: 效果优先（付费会员、新用户）
 * - cost_first: 成本优先（长期未付费用户）
 * - auto: 自动判断（根据用户状态）
 */

const { getPool } = require('./db');
const Logger = require('../utils/logger');

/**
 * 获取用户的AI策略模式
 * @param {number} userId - 用户ID
 * @returns {Promise<'effect_first'|'cost_first'>} 策略模式
 */
async function getUserAIStrategy(userId) {
  if (!userId) return 'cost_first'; // 未登录用户默认成本优先

  try {
    const pool = getPool();
    
    // 1. 检查是否有手动配置
    const [rows] = await pool.execute(
      `SELECT strategy_mode, manual_override FROM user_ai_strategy WHERE user_id = ?`,
      [userId]
    );

    if (rows.length > 0 && rows[0].manual_override === 1) {
      // 管理员手动设置，直接返回
      const mode = rows[0].strategy_mode;
      if (mode === 'effect_first' || mode === 'cost_first') {
        return mode;
      }
    }

    // 2. 自动判断逻辑
    return await autoDetermineStrategy(userId);
  } catch (error) {
    Logger.warn('[AI策略] 获取用户策略失败，默认成本优先', { userId, error: error.message });
    return 'cost_first';
  }
}

/**
 * 自动判断用户策略
 * @param {number} userId - 用户ID
 * @returns {Promise<'effect_first'|'cost_first'>}
 */
async function autoDetermineStrategy(userId) {
  try {
    const pool = getPool();
    
    // 查询用户信息
    const [userRows] = await pool.execute(
      `SELECT membership_level, created_at FROM users WHERE id = ?`,
      [userId]
    );

    if (userRows.length === 0) return 'cost_first';

    const user = userRows[0];
    const membershipLevel = user.membership_level || 0;
    const createdAt = new Date(user.created_at);
    const daysSinceRegister = Math.floor((Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24));

    // 规则1：付费会员 → 效果优先
    if (membershipLevel > 0) {
      Logger.info(`[AI策略] 用户 ${userId} 是付费会员，使用效果优先`);
      return 'effect_first';
    }

    // 规则2：新用户（注册30天内）→ 效果优先（吸引用户）
    if (daysSinceRegister <= 30) {
      Logger.info(`[AI策略] 用户 ${userId} 是新用户（${daysSinceRegister}天），使用效果优先`);
      return 'effect_first';
    }

    // 规则3：检查是否有付费记录（查询订单表，如果有付费历史也优先）
    try {
      const [orderRows] = await pool.execute(
        `SELECT COUNT(*) as count FROM orders 
         WHERE user_id = ? AND status = 'paid' AND created_at > DATE_SUB(NOW(), INTERVAL 90 DAY)
         LIMIT 1`,
        [userId]
      );
      if (orderRows[0]?.count > 0) {
        Logger.info(`[AI策略] 用户 ${userId} 90天内有付费记录，使用效果优先`);
        return 'effect_first';
      }
    } catch (e) {
      // orders表可能不存在，忽略
    }

    // 规则4：长期未付费用户（注册>30天且无付费）→ 成本优先
    Logger.info(`[AI策略] 用户 ${userId} 长期未付费（${daysSinceRegister}天），使用成本优先`);
    return 'cost_first';
  } catch (error) {
    Logger.warn('[AI策略] 自动判断失败，默认成本优先', { userId, error: error.message });
    return 'cost_first';
  }
}

/**
 * 设置用户AI策略（管理员手动设置）
 * @param {number} userId - 用户ID
 * @param {'effect_first'|'cost_first'|'auto'} strategyMode - 策略模式
 * @param {string} reason - 设置原因
 * @returns {Promise<void>}
 */
async function setUserAIStrategy(userId, strategyMode, reason = '') {
  if (!userId) throw new Error('用户ID不能为空');
  if (!['effect_first', 'cost_first', 'auto'].includes(strategyMode)) {
    throw new Error('策略模式无效');
  }

  try {
    const pool = getPool();
    
    await pool.execute(
      `INSERT INTO user_ai_strategy (user_id, strategy_mode, manual_override, reason)
       VALUES (?, ?, 1, ?)
       ON DUPLICATE KEY UPDATE
         strategy_mode = VALUES(strategy_mode),
         manual_override = 1,
         reason = VALUES(reason),
         updated_at = NOW()`,
      [userId, strategyMode, reason]
    );

    Logger.info(`[AI策略] 管理员设置用户 ${userId} 策略为 ${strategyMode}`, { reason });
  } catch (error) {
    Logger.error('[AI策略] 设置用户策略失败', { userId, strategyMode, error: error.message });
    throw error;
  }
}

/**
 * 清除手动设置，恢复自动判断
 * @param {number} userId - 用户ID
 * @returns {Promise<void>}
 */
async function clearManualStrategy(userId) {
  if (!userId) throw new Error('用户ID不能为空');

  try {
    const pool = getPool();
    
    await pool.execute(
      `UPDATE user_ai_strategy 
       SET manual_override = 0, reason = NULL, updated_at = NOW()
       WHERE user_id = ?`,
      [userId]
    );

    Logger.info(`[AI策略] 清除用户 ${userId} 的手动设置，恢复自动判断`);
  } catch (error) {
    Logger.error('[AI策略] 清除手动设置失败', { userId, error: error.message });
    throw error;
  }
}

/**
 * 获取用户策略详情（包含自动判断结果）
 * @param {number} userId - 用户ID
 * @returns {Promise<{strategyMode: string, isManual: boolean, reason: string, autoResult: string}>}
 */
async function getUserStrategyDetail(userId) {
  if (!userId) {
    return {
      strategyMode: 'cost_first',
      isManual: false,
      reason: '',
      autoResult: 'cost_first'
    };
  }

  try {
    const pool = getPool();
    
    // 查询手动配置
    const [rows] = await pool.execute(
      `SELECT strategy_mode, manual_override, reason FROM user_ai_strategy WHERE user_id = ?`,
      [userId]
    );

    const isManual = rows.length > 0 && rows[0].manual_override === 1;
    const manualMode = rows.length > 0 ? rows[0].strategy_mode : null;
    
    // 自动判断结果
    const autoResult = await autoDetermineStrategy(userId);
    
    // 最终策略
    const strategyMode = isManual && manualMode !== 'auto' 
      ? manualMode 
      : autoResult;

    return {
      strategyMode,
      isManual,
      reason: rows[0]?.reason || '',
      autoResult
    };
  } catch (error) {
    Logger.warn('[AI策略] 获取策略详情失败', { userId, error: error.message });
    return {
      strategyMode: 'cost_first',
      isManual: false,
      reason: '',
      autoResult: 'cost_first'
    };
  }
}

/**
 * 批量获取用户策略列表（管理员用）
 * @param {Object} options - 查询选项
 * @param {number} options.page - 页码
 * @param {number} options.pageSize - 每页数量
 * @param {string} options.strategyMode - 筛选策略模式
 * @returns {Promise<{list: Array, total: number}>}
 */
async function getUserStrategyList(options = {}) {
  const { page = 1, pageSize = 20, strategyMode = null } = options;
  const offset = (page - 1) * pageSize;

  try {
    const pool = getPool();
    
    let whereClause = '';
    const params = [];
    
    if (strategyMode && strategyMode !== 'all') {
      whereClause = 'WHERE s.strategy_mode = ?';
      params.push(strategyMode);
    }

    // 查询总数
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total 
       FROM user_ai_strategy s
       ${whereClause}`,
      params
    );
    const total = countRows[0]?.total || 0;

    // 查询列表
    const [rows] = await pool.execute(
      `SELECT 
         s.user_id,
         s.strategy_mode,
         s.manual_override,
         s.reason,
         s.updated_at,
         u.phone,
         u.nickname,
         u.membership_level,
         u.created_at as user_created_at
       FROM user_ai_strategy s
       LEFT JOIN users u ON s.user_id = u.id
       ${whereClause}
       ORDER BY s.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    return {
      list: rows.map(r => ({
        userId: r.user_id,
        phone: r.phone,
        nickname: r.nickname,
        membershipLevel: r.membership_level,
        userCreatedAt: r.user_created_at,
        strategyMode: r.strategy_mode,
        isManual: r.manual_override === 1,
        reason: r.reason,
        updatedAt: r.updated_at
      })),
      total,
      page,
      pageSize
    };
  } catch (error) {
    Logger.error('[AI策略] 获取策略列表失败', { error: error.message });
    return { list: [], total: 0, page, pageSize };
  }
}

module.exports = {
  getUserAIStrategy,
  setUserAIStrategy,
  clearManualStrategy,
  getUserStrategyDetail,
  getUserStrategyList,
  autoDetermineStrategy
};
