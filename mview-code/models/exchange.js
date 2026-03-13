const { getPool } = require('./db');
const Logger = require('../utils/logger');
const { deductPoints } = require('./points');
const { updateUserMembershipLevel } = require('./membership');

/**
 * 兑换会员
 * @param {Number} userId - 用户ID
 * @param {Number} membershipLevel - 会员等级
 * @param {Number} durationMonths - 时长（月）
 * @returns {Object} 兑换结果
 */
async function exchangeMembership(userId, membershipLevel, durationMonths = 1) {
  const pool = getPool();
  
  try {
    await pool.execute('START TRANSACTION');
    
    // 获取用户当前会员等级
    const [userRows] = await pool.execute(
      'SELECT membership_level FROM users WHERE id = ?',
      [userId]
    );
    
    if (userRows.length === 0) {
      throw new Error('User not found');
    }
    
    const currentLevel = userRows[0].membership_level || 1;
    
    // 防止降级：如果目标等级低于当前等级，不允许兑换
    if (membershipLevel < currentLevel) {
      throw new Error('不能降级到低级会员，您当前的会员等级已包含该等级的所有功能');
    }
    
    // 获取用户当前会员信息（包括到期时间）
    const [userInfoRows] = await pool.execute(
      'SELECT membership_level, membership_expires_at FROM users WHERE id = ?',
      [userId]
    );
    
    if (userInfoRows.length === 0) {
      throw new Error('User not found');
    }
    
    const currentExpiresAt = userInfoRows[0].membership_expires_at;
    
    // 获取会员等级信息
    const { getMembershipLevel } = require('./membership');
    const levelInfo = await getMembershipLevel(membershipLevel);
    
    if (!levelInfo) {
      throw new Error('Invalid membership level');
    }
    
    // 获取当前等级信息（如果用户已有会员）
    let currentLevelInfo = null;
    if (currentLevel > 0 && currentLevel < membershipLevel) {
      currentLevelInfo = await getMembershipLevel(currentLevel);
    }
    
    // 计算新等级所需积分
    let pointsCost = levelInfo.points_cost_monthly * durationMonths;
    let upgradeCreditPoints = 0; // 当前会员剩余价值（积分）
    
    // 如果用户有未过期的低级会员，计算差价
    if (currentLevelInfo && currentExpiresAt && membershipLevel > currentLevel) {
      const expiresAt = new Date(currentExpiresAt);
      const now = new Date();
      
      if (expiresAt > now) {
        // 计算剩余天数
        const daysRemaining = Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24));
        const monthsRemaining = daysRemaining / 30;
        
        if (monthsRemaining > 0) {
          // 计算当前等级剩余时间的积分价值
          const currentLevelPointsMonthly = currentLevelInfo.points_cost_monthly || 0;
          upgradeCreditPoints = currentLevelPointsMonthly * monthsRemaining;
          
          // 计算新等级相同时间的积分价格
          const newLevelPointsMonthly = levelInfo.points_cost_monthly || 0;
          const newLevelPointsForRemaining = newLevelPointsMonthly * monthsRemaining;
          
          // 计算积分差价
          const pointsDifference = newLevelPointsForRemaining - upgradeCreditPoints;
          
          // 如果用户选择兑换新的时长，需要加上新时长的积分
          if (durationMonths > monthsRemaining) {
            const additionalMonths = durationMonths - monthsRemaining;
            pointsCost = pointsDifference + (newLevelPointsMonthly * additionalMonths);
          } else {
            // 如果新时长小于等于剩余时间，只需要补积分差价
            pointsCost = Math.max(0, pointsDifference);
          }
        }
      }
    }
    
    // 检查积分余额
    const { getPointsBalance } = require('./points');
    const balance = await getPointsBalance(userId);
    
    if (balance < pointsCost) {
      throw new Error('Insufficient points');
    }
    
    // 计算到期时间
    // 如果用户有未过期的会员，从当前到期时间开始延长
    // 否则从现在开始计算
    let expiresAt = new Date();
    if (currentExpiresAt && currentLevelInfo && membershipLevel > currentLevel) {
      const currentExpires = new Date(currentExpiresAt);
      const now = new Date();
      if (currentExpires > now) {
        // 从当前到期时间开始延长
        expiresAt = new Date(currentExpires);
        expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
      } else {
        // 会员已过期，从现在开始计算
        expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
      }
    } else {
      // 没有会员或同级，从现在开始计算
      expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
    }
    
    // 扣除积分
    const exchangeDescription = upgradeCreditPoints > 0 
      ? `升级会员：${currentLevelInfo.name} → ${levelInfo.name}（补差价${pointsCost}积分，剩余${Math.ceil((new Date(currentExpiresAt) - new Date()) / (1000 * 60 * 60 * 24))}天）`
      : `兑换会员：${levelInfo.name}（${durationMonths}个月）`;
    
    await deductPoints(
      userId,
      pointsCost,
      'exchange',
      exchangeDescription,
      null
    );
    
    // 更新会员等级
    await updateUserMembershipLevel(userId, membershipLevel, expiresAt);
    
    // 记录兑换
    await pool.execute(
      'INSERT INTO point_exchanges (user_id, exchange_type, exchange_item, points_cost, duration, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, 'membership', levelInfo.name, pointsCost, durationMonths, 1, expiresAt]
    );
    
    await pool.execute('COMMIT');
    
    Logger.operation('EXCHANGE_MEMBERSHIP', userId, {
      membershipLevel,
      durationMonths,
      pointsCost,
      expiresAt
    });
    
    return {
      success: true,
      membershipLevel,
      durationMonths,
      pointsCost,
      expiresAt
    };
  } catch (error) {
    await pool.execute('ROLLBACK');
    Logger.error('Failed to exchange membership', { userId, membershipLevel, error: error.message });
    throw error;
  }
}

/**
 * 兑换存储空间
 * @param {Number} userId - 用户ID
 * @param {Number} storageGB - 存储空间（GB）
 * @returns {Object} 兑换结果
 */
async function exchangeStorage(userId, storageGB) {
  const pool = getPool();
  
  try {
    await pool.execute('START TRANSACTION');
    
    // 计算所需积分（5GB = 200积分）
    const pointsCost = storageGB * 40; // 每GB 40积分
    
    // 检查积分余额
    const { getPointsBalance } = require('./points');
    const balance = await getPointsBalance(userId);
    
    if (balance < pointsCost) {
      throw new Error('Insufficient points');
    }
    
    // 计算存储空间（字节）
    const storageBytes = storageGB * 1024 * 1024 * 1024;
    
    // 扣除积分
    await deductPoints(
      userId,
      pointsCost,
      'exchange',
      `兑换存储空间：${storageGB}GB`,
      null
    );
    
    // 更新用户存储配额
    await pool.execute(
      'UPDATE users SET storage_quota = storage_quota + ? WHERE id = ?',
      [storageBytes, userId]
    );
    
    // 记录兑换
    await pool.execute(
      'INSERT INTO point_exchanges (user_id, exchange_type, exchange_item, points_cost, amount, status) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, 'storage', `${storageGB}GB存储空间`, pointsCost, storageBytes, 1]
    );
    
    await pool.execute('COMMIT');
    
    Logger.operation('EXCHANGE_STORAGE', userId, {
      storageGB,
      storageBytes,
      pointsCost
    });
    
    return {
      success: true,
      storageGB,
      storageBytes,
      pointsCost
    };
  } catch (error) {
    await pool.execute('ROLLBACK');
    Logger.error('Failed to exchange storage', { userId, storageGB, error: error.message });
    throw error;
  }
}

/**
 * 兑换功能
 * @param {Number} userId - 用户ID
 * @param {String} feature - 功能名称
 * @param {Number} durationMonths - 时长（月）
 * @returns {Object} 兑换结果
 */
async function exchangeFeature(userId, feature, durationMonths = 1) {
  const pool = getPool();
  
  try {
    await pool.execute('START TRANSACTION');
    
    // 功能积分价格映射
    const featurePrices = {
      'unlimited_share': 100,
      'advanced_3d': 200,
      'api_access': 500
    };
    
    const pointsCost = (featurePrices[feature] || 0) * durationMonths;
    
    if (pointsCost === 0) {
      throw new Error('Invalid feature');
    }
    
    // 检查积分余额
    const { getPointsBalance } = require('./points');
    const balance = await getPointsBalance(userId);
    
    if (balance < pointsCost) {
      throw new Error('Insufficient points');
    }
    
    // 计算到期时间
    const expiresAt = new Date();
    expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
    
    // 扣除积分
    await deductPoints(
      userId,
      pointsCost,
      'exchange',
      `兑换功能：${feature}（${durationMonths}个月）`,
      null
    );
    
    // 记录兑换
    await pool.execute(
      'INSERT INTO point_exchanges (user_id, exchange_type, exchange_item, points_cost, duration, status, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, 'feature', feature, pointsCost, durationMonths, 1, expiresAt]
    );
    
    await pool.execute('COMMIT');
    
    Logger.operation('EXCHANGE_FEATURE', userId, {
      feature,
      durationMonths,
      pointsCost,
      expiresAt
    });
    
    return {
      success: true,
      feature,
      durationMonths,
      pointsCost,
      expiresAt
    };
  } catch (error) {
    await pool.execute('ROLLBACK');
    Logger.error('Failed to exchange feature', { userId, feature, error: error.message });
    throw error;
  }
}

/**
 * 获取兑换选项
 * @returns {Object} 兑换选项
 */
async function getExchangeOptions() {
  const { getMembershipLevel } = require('./membership');
  const pool = getPool();
  
  // 获取所有会员等级
  const [levelRows] = await pool.execute(
    'SELECT level, name, points_cost_monthly, points_cost_yearly, is_free_eligible FROM membership_levels ORDER BY level'
  );
  
  const membershipLevels = levelRows
    .filter(level => level.points_cost_monthly > 0 || level.is_free_eligible)
    .map(level => ({
      level: level.level,
      name: level.name,
      pointsCostMonthly: level.points_cost_monthly || 0,
      pointsCostYearly: level.points_cost_yearly || 0,
      isFreeEligible: level.is_free_eligible || false
    }));
  
  return {
    membership: membershipLevels,
    storage: [
      { gb: 5, pointsCost: 200 },
      { gb: 10, pointsCost: 400 },
      { gb: 20, pointsCost: 800 }
    ],
    features: [
      { key: 'unlimited_share', name: '无限分享', pointsCostMonthly: 100 },
      { key: 'advanced_3d', name: '高级3D功能', pointsCostMonthly: 200 },
      { key: 'api_access', name: 'API访问', pointsCostMonthly: 500 }
    ]
  };
}

module.exports = {
  exchangeMembership,
  exchangeStorage,
  exchangeFeature,
  getExchangeOptions
};

