const { getPool } = require('./db');

/**
 * 获取所有会员等级
 * @returns {Array} 会员等级列表
 */
async function getMembershipLevels() {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT * FROM membership_levels ORDER BY level ASC
  `);
  
  // 解析JSON字段（兼容字符串格式）
  return rows.map(level => ({
    ...level,
    features: level.features ? (typeof level.features === 'string' ? (() => { try { return JSON.parse(level.features); } catch(e) { return level.features.split(',').map(f => f.trim()); } })() : level.features) : []
  }));
}

/**
 * 获取指定会员等级
 * @param {Number} level - 等级编号
 * @returns {Object|null} 会员等级信息
 */
async function getMembershipLevel(level) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT * FROM membership_levels WHERE level = ?
  `, [level]);
  
  if (rows.length === 0) {
    return null;
  }
  
  const levelInfo = rows[0];
  return {
    level: levelInfo.level,
    name: levelInfo.name,
    storage_quota: levelInfo.storage_quota,
    max_file_size: levelInfo.max_file_size,
    features: levelInfo.features ? (typeof levelInfo.features === 'string' ? (() => { try { return JSON.parse(levelInfo.features); } catch(e) { return levelInfo.features.split(',').map(f => f.trim()); } })() : levelInfo.features) : [],
    price_monthly: levelInfo.price_monthly || 0,
    price_yearly: levelInfo.price_yearly || 0,
    points_cost_monthly: levelInfo.points_cost_monthly || 0,
    points_cost_yearly: levelInfo.points_cost_yearly || 0,
    is_free_eligible: levelInfo.is_free_eligible || false
  };
}

/**
 * 获取用户的会员信息
 * @param {Number} userId - 用户ID
 * @returns {Object} 用户会员信息
 */
async function getUserMembership(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      u.id,
      u.membership_level,
      u.membership_expires_at,
      u.storage_quota,
      u.storage_used,
      u.auto_renew_enabled,
      u.auto_renew_duration,
      u.last_renewal_notification_at,
      ml.name as membership_name,
      ml.storage_quota as level_storage_quota,
      ml.max_file_size,
      ml.features,
      ml.price_monthly,
      ml.price_yearly,
      ml.points_cost_monthly,
      ml.points_cost_yearly,
      ml.is_free_eligible
    FROM users u
    LEFT JOIN membership_levels ml ON u.membership_level = ml.level
    WHERE u.id = ?
  `, [userId]);
  
  if (rows.length === 0) {
    return null;
  }
  
  const user = rows[0];
  const now = new Date();
  const expiresAt = user.membership_expires_at ? new Date(user.membership_expires_at) : null;
  
  // 检查会员是否过期
  const isExpired = expiresAt ? expiresAt < now : false;
  const isActive = !isExpired && user.membership_level >= 1;
  
  // 修复问题3：如果过期，降级到标准版（level 1）
  // 使用数据库锁避免并发问题：只更新真正过期的会员，且会员等级大于1
  if (isExpired && user.membership_level > 1) {
    try {
      // 使用条件更新，确保只更新真正过期的会员，避免并发重复降级
      const [updateResult] = await pool.execute(`
        UPDATE users 
        SET membership_level = 1, 
            membership_expires_at = NULL,
            storage_quota = (SELECT storage_quota FROM membership_levels WHERE level = 1 LIMIT 1)
        WHERE id = ? 
          AND membership_level > 1 
          AND (membership_expires_at IS NULL OR membership_expires_at < NOW())
      `, [userId]);
      
      // 如果更新成功，更新返回数据
      if (updateResult.affectedRows > 0) {
        user.membership_level = 1;
        user.membership_name = '标准版';
        // 重新获取标准版信息
        const standardLevel = await getMembershipLevel(1);
        if (standardLevel) {
          user.level_storage_quota = standardLevel.storage_quota;
          user.max_file_size = standardLevel.max_file_size;
          user.features = standardLevel.features;
          user.points_cost_monthly = standardLevel.points_cost_monthly;
          user.points_cost_yearly = standardLevel.points_cost_yearly;
          user.is_free_eligible = standardLevel.is_free_eligible;
        }
        
        Logger.info('Membership auto-downgraded due to expiration', { userId, fromLevel: user.membership_level, toLevel: 1 });
      }
    } catch (downgradeError) {
      // 如果降级失败，记录日志但不影响查询结果
      Logger.warn('Failed to auto-downgrade expired membership', { userId, error: downgradeError.message });
    }
  }
  
  return {
    level: user.membership_level || 1,
    name: user.membership_name || '标准版',
    expiresAt: user.membership_expires_at,
    isActive,
    isExpired,
    daysRemaining: expiresAt && !isExpired 
      ? Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24)) 
      : null,
    storageQuota: user.level_storage_quota || user.storage_quota || (5 * 1024 * 1024 * 1024),
    storageUsed: user.storage_used || 0,
    maxFileSize: user.max_file_size || (100 * 1024 * 1024),
    features: user.features ? (typeof user.features === 'string' ? (() => { try { return JSON.parse(user.features); } catch(e) { return user.features.split(',').map(f => f.trim()); } })() : user.features) : [],
    priceMonthly: user.price_monthly || 0,
    priceYearly: user.price_yearly || 0,
    pointsCostMonthly: user.points_cost_monthly || 0,
    pointsCostYearly: user.points_cost_yearly || 0,
    isFreeEligible: user.is_free_eligible || false,
    autoRenewEnabled: user.auto_renew_enabled || false,
    autoRenewDuration: user.auto_renew_duration || 1,
    lastRenewalNotificationAt: user.last_renewal_notification_at
  };
}

/**
 * 更新用户会员等级
 * @param {Number} userId - 用户ID
 * @param {Number} level - 新等级
 * @param {Date} expiresAt - 到期时间
 * @returns {Boolean} 是否成功
 */
async function updateUserMembershipLevel(userId, level, expiresAt) {
  const pool = getPool();
  
  // 获取等级信息
  const levelInfo = await getMembershipLevel(level);
  if (!levelInfo) {
    throw new Error('Invalid membership level');
  }
  
  // 更新用户会员信息
  await pool.execute(`
    UPDATE users 
    SET membership_level = ?,
        membership_expires_at = ?,
        storage_quota = ?
    WHERE id = ?
  `, [level, expiresAt, levelInfo.storage_quota, userId]);
  
  return true;
}

/**
 * 创建会员升级记录
 * @param {Object} upgradeData - 升级数据
 * @returns {Number} 升级记录ID
 */
async function createUpgradeRecord(upgradeData) {
  const pool = getPool();
  const {
    userId,
    fromLevel,
    toLevel,
    durationMonths,
    paymentAmount = 0,
    expiresAt
  } = upgradeData;
  
  const [result] = await pool.execute(`
    INSERT INTO membership_upgrades 
    (user_id, from_level, to_level, duration_months, payment_amount, expires_at, status)
    VALUES (?, ?, ?, ?, ?, ?, 0)
  `, [userId, fromLevel, toLevel, durationMonths, paymentAmount, expiresAt]);
  
  return result.insertId;
}

/**
 * 完成会员升级支付
 * @param {Number} upgradeId - 升级记录ID
 * @param {String} paymentMethod - 支付方式
 * @param {String} transactionId - 交易ID
 * @returns {Boolean} 是否成功
 */
async function completeUpgradePayment(upgradeId, paymentMethod, transactionId) {
  const pool = getPool();
  
  // 获取升级记录
  const [rows] = await pool.execute(`
    SELECT * FROM membership_upgrades WHERE id = ? AND status = 0
  `, [upgradeId]);
  
  if (rows.length === 0) {
    throw new Error('Upgrade record not found or already processed');
  }
  
  const upgrade = rows[0];
  
  // 更新升级记录状态
  await pool.execute(`
    UPDATE membership_upgrades 
    SET status = 1,
        payment_method = ?,
        transaction_id = ?
    WHERE id = ?
  `, [paymentMethod, transactionId, upgradeId]);
  
  // 更新用户会员信息
  await updateUserMembershipLevel(upgrade.user_id, upgrade.to_level, upgrade.expires_at);
  
  return true;
}

/**
 * 检查用户是否可以上传文件（基于会员等级）
 * @param {Number} userId - 用户ID
 * @param {Number} fileSize - 文件大小（字节）
 * @returns {Object} 检查结果 {allowed: Boolean, reason: String, nextLevel?: Object}
 */
async function checkUploadPermission(userId, fileSize) {
  const membership = await getUserMembership(userId);
  
  // 检查文件大小限制
  if (fileSize > membership.maxFileSize) {
    // 查找下一等级的会员（可以上传更大文件的等级）
    let nextLevel = null;
    try {
      const allLevels = await getMembershipLevels();
      // 找到第一个文件大小限制大于当前文件大小的等级
      nextLevel = allLevels.find(level => 
        level.max_file_size > fileSize && level.level > membership.level
      );
      
      // 如果没找到，找最高等级的会员
      if (!nextLevel && allLevels.length > 0) {
        const sortedLevels = allLevels.sort((a, b) => b.level - a.level);
        nextLevel = sortedLevels[0];
      }
    } catch (error) {
      // 如果查找失败，忽略错误，继续返回基本错误信息
      console.warn('Failed to find next membership level', error);
    }
    
    // 构建错误信息，包含当前用户等级和升级建议
    let reason = `文件大小超过限制\n\n当前用户等级：${membership.name}\n当前最大文件大小：${formatBytes(membership.maxFileSize)}`;
    
    if (nextLevel) {
      reason += `\n\n💡 升级建议：\n升级到${nextLevel.name}可上传最大${formatBytes(nextLevel.max_file_size)}的文件`;
      if (nextLevel.pointsCostMonthly > 0 || nextLevel.priceMonthly > 0) {
        reason += `\n${nextLevel.name}价格：`;
        if (nextLevel.pointsCostMonthly > 0) {
          reason += ` ${nextLevel.pointsCostMonthly}积分/月`;
        }
        if (nextLevel.priceMonthly > 0) {
          reason += ` 或 ¥${nextLevel.priceMonthly}/月`;
        }
      }
    } else {
      // 如果没有找到下一等级，尝试找到最高等级
      try {
        const allLevels = await getMembershipLevels();
        if (allLevels.length > 0) {
          const sortedLevels = allLevels.sort((a, b) => b.level - a.level);
          const highestLevel = sortedLevels[0];
          if (highestLevel.level > membership.level) {
            reason += `\n\n💡 升级建议：\n升级到${highestLevel.name}可上传最大${formatBytes(highestLevel.max_file_size)}的文件`;
          }
        }
      } catch (error) {
        // 忽略错误
      }
    }
    
    return {
      allowed: false,
      reason: reason,
      currentLevel: {
        level: membership.level,
        name: membership.name,
        maxFileSize: membership.maxFileSize,
        maxFileSizeFormatted: formatBytes(membership.maxFileSize)
      },
      nextLevel: nextLevel ? {
        level: nextLevel.level,
        name: nextLevel.name,
        maxFileSize: nextLevel.max_file_size,
        maxFileSizeFormatted: formatBytes(nextLevel.max_file_size),
        priceMonthly: nextLevel.price_monthly || 0,
        priceYearly: nextLevel.price_yearly || 0,
        pointsCostMonthly: nextLevel.points_cost_monthly || 0,
        pointsCostYearly: nextLevel.points_cost_yearly || 0
      } : null
    };
  }
  
  // 检查存储配额
  const availableSpace = membership.storageQuota - membership.storageUsed;
  if (fileSize > availableSpace) {
    return {
      allowed: false,
      reason: '存储空间不足'
    };
  }
  
  return {
    allowed: true
  };
}

/**
 * 格式化字节数
 */
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
}

/**
 * 更新用户自动续费设置
 * @param {Number} userId - 用户ID
 * @param {Boolean} enabled - 是否开启自动续费
 * @param {Number} duration - 续费时长（1=月付，12=年付）
 * @returns {Boolean} 是否成功
 */
async function updateAutoRenewSettings(userId, enabled, duration = 1) {
  const pool = getPool();
  
  await pool.execute(`
    UPDATE users 
    SET auto_renew_enabled = ?,
        auto_renew_duration = ?
    WHERE id = ?
  `, [enabled ? 1 : 0, duration, userId]);
  
  // 清除用户缓存
  const userCacheService = require('../services/user-cache.service');
  userCacheService.clearUserCache(userId);
  
  return true;
}

/**
 * 自动续费会员（定时任务调用）
 * @param {Number} userId - 用户ID
 * @returns {Object} 续费结果 {success: Boolean, message: String}
 */
async function autoRenewMembership(userId) {
  const pool = getPool();
  const connection = await pool.getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 获取用户信息和会员信息
    const [userRows] = await connection.execute(`
      SELECT 
        u.id,
        u.membership_level,
        u.membership_expires_at,
        u.auto_renew_enabled,
        u.auto_renew_duration,
        u.points,
        ml.points_cost_monthly,
        ml.points_cost_yearly
      FROM users u
      LEFT JOIN membership_levels ml ON u.membership_level = ml.level
      WHERE u.id = ?
    `, [userId]);
    
    if (userRows.length === 0) {
      throw new Error('User not found');
    }
    
    const user = userRows[0];
    
    // 检查是否开启自动续费
    if (!user.auto_renew_enabled) {
      return { success: false, message: '自动续费未开启' };
    }
    
    // 检查会员等级
    if (!user.membership_level || user.membership_level <= 1) {
      return { success: false, message: '当前会员等级不支持自动续费' };
    }
    
    // 确定续费时长
    const durationMonths = user.auto_renew_duration === 12 ? 12 : 1;
    
    // 计算所需积分
    const pointsCost = durationMonths === 12 
      ? (user.points_cost_yearly || 0)
      : (user.points_cost_monthly || 0);
    
    // 检查积分是否足够
    const userPoints = Number(user.points) || 0;
    if (userPoints < pointsCost) {
      // 修复问题4：自动续费失败时发送用户通知
      await connection.rollback(); // 先回滚事务
      connection.release();
      
      try {
        const { createNotification } = require('./notification');
        await createNotification({
          userId,
          type: 'auto_renew_failed',
          title: '自动续费失败',
          content: `您的会员自动续费失败，积分不足（需要${pointsCost}积分，当前${userPoints}积分）。请及时充值或手动续费，以免会员过期。`,
          relatedId: null,
          relatedType: 'membership'
        });
        
        Logger.info('Sent auto renew failure notification', { userId, pointsCost, userPoints });
      } catch (notifError) {
        Logger.warn('Failed to send auto renew failure notification', { userId, error: notifError.message });
      }
      
      return { 
        success: false, 
        message: `积分不足，需要${pointsCost}积分，当前${userPoints}积分` 
      };
    }
    
    // 计算新的到期时间
    const now = new Date();
    let expiresAt = new Date();
    
    if (user.membership_expires_at) {
      const currentExpires = new Date(user.membership_expires_at);
      if (currentExpires > now) {
        // 从未到期时间开始延长
        expiresAt = new Date(currentExpires);
      }
    }
    
    expiresAt.setMonth(expiresAt.getMonth() + durationMonths);
    
    // 扣除积分（在事务中）
    // 检查积分余额
    const currentPoints = Number(user.points) || 0;
    if (currentPoints < pointsCost) {
      throw new Error(`积分不足，需要${pointsCost}积分，当前${currentPoints}积分`);
    }
    
    // 更新用户积分
    await connection.execute(
      'UPDATE users SET points = points - ?, total_points_spent = total_points_spent + ? WHERE id = ?',
      [pointsCost, pointsCost, userId]
    );
    
    // 记录积分历史
    await connection.execute(
      'INSERT INTO points_history (user_id, points, type, description, related_id) VALUES (?, ?, ?, ?, ?)',
      [userId, -pointsCost, 'auto_renew', `自动续费会员（${durationMonths === 12 ? '年付' : '月付'}）`, null]
    );
    
    // 更新会员到期时间
    await connection.execute(`
      UPDATE users 
      SET membership_expires_at = ?
      WHERE id = ?
    `, [expiresAt, userId]);
    
    // 记录续费订单
    const levelInfo = await getMembershipLevel(user.membership_level);
    if (levelInfo) {
      await connection.execute(`
        INSERT INTO orders (user_id, order_no, order_type, product_type, product_id, product_name, product_desc, quantity, original_price, discount_amount, points_deduction, final_amount, status, created_at, expires_at)
        VALUES (?, ?, 1, 'membership', ?, ?, ?, 1, 0, 0, ?, 0, 1, NOW(), ?)
      `, [
        userId,
        `AUTO-${Date.now()}-${userId}`,
        user.membership_level,
        levelInfo.name,
        `自动续费${levelInfo.name}（${durationMonths === 12 ? '年付' : '月付'}）`,
        pointsCost,
        expiresAt
      ]);
    }
    
    await connection.commit();
    
    // 清除用户缓存
    const userCacheService = require('../services/user-cache.service');
    userCacheService.clearUserCache(userId);
    
    return {
      success: true,
      message: `自动续费成功，会员已延长至${expiresAt.toLocaleDateString('zh-CN')}`,
      expiresAt
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * 检查需要自动续费的用户（定时任务调用）
 * @param {Number} daysBeforeExpiry - 到期前几天检查（默认1天）
 * @returns {Array} 需要续费的用户列表
 */
async function checkUsersForAutoRenew(daysBeforeExpiry = 1) {
  const pool = getPool();
  
  // 查找开启自动续费且即将到期的用户
  const [users] = await pool.execute(`
    SELECT 
      u.id,
      u.phone,
      u.membership_level,
      u.membership_expires_at,
      u.auto_renew_enabled,
      u.auto_renew_duration,
      u.last_renewal_notification_at,
      u.points,
      ml.points_cost_monthly,
      ml.points_cost_yearly
    FROM users u
    LEFT JOIN membership_levels ml ON u.membership_level = ml.level
    WHERE u.auto_renew_enabled = 1
      AND u.membership_level > 1
      AND u.membership_expires_at IS NOT NULL
      AND u.membership_expires_at > NOW()
      AND u.membership_expires_at <= DATE_ADD(NOW(), INTERVAL ? DAY)
      AND (u.last_renewal_notification_at IS NULL 
           OR u.last_renewal_notification_at < DATE_SUB(u.membership_expires_at, INTERVAL ? DAY))
  `, [daysBeforeExpiry, daysBeforeExpiry]);
  
  return users.map(user => ({
    id: user.id,
    phone: user.phone,
    membershipLevel: user.membership_level,
    expiresAt: user.membership_expires_at,
    autoRenewDuration: user.auto_renew_duration || 1,
    points: Number(user.points) || 0,
    pointsCostMonthly: user.points_cost_monthly || 0,
    pointsCostYearly: user.points_cost_yearly || 0,
    lastRenewalNotificationAt: user.last_renewal_notification_at
  }));
}

module.exports = {
  getMembershipLevels,
  getMembershipLevel,
  getUserMembership,
  updateUserMembershipLevel,
  createUpgradeRecord,
  completeUpgradePayment,
  checkUploadPermission,
  updateAutoRenewSettings,
  autoRenewMembership,
  checkUsersForAutoRenew
};

