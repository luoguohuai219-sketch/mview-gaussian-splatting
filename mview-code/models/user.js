const { getPool } = require('./db');

/**
 * 确保本地用户存在（向后兼容）
 * 用于没有用户认证时，创建默认本地用户
 */
async function ensureLocalUser() {
  const pool = getPool();
  await pool.execute(
    'INSERT IGNORE INTO users (id, phone, nickname, role, status, admin_level) VALUES (1, ?, ?, 1, 1, 3)',
    ['local', '本地用户']
  );
  await pool.execute(
    'UPDATE users SET role = 1, status = 1, admin_level = 3, admin_city_id = NULL, admin_outlet_id = NULL WHERE id = 1'
  );
  const [rows] = await pool.execute('SELECT id FROM users WHERE id = 1');
  return rows[0]?.id || 1;
}

/**
 * 确保系统客服助手用户存在
 * 用于接收用户反馈消息 & 上传系统案例资产
 * 系统账号可使用 phone='system-service' + 固定密码在前端登录
 */
async function ensureSystemServiceUser() {
  const pool = getPool();
  const systemUserId = 0; // 使用ID=0作为系统客服助手
  const systemPhone = 'system-service'; // 使用特殊的phone，避免冲突
  const systemPassword = process.env.SYSTEM_SERVICE_PASSWORD || 'system-service-2024'; // 可从环境变量配置
  
  // 先检查ID=0的用户是否已存在
  const [existingById] = await pool.execute('SELECT id FROM users WHERE id = ?', [systemUserId]);
  
  if (existingById.length === 0) {
    // 检查是否已存在phone='system-service'的用户
    const [existingByPhone] = await pool.execute('SELECT id FROM users WHERE phone = ?', [systemPhone]);
    
    if (existingByPhone.length > 0) {
      // 如果存在phone='system-service'但ID不是0的用户，更新其ID为0（需要先删除ID=0的记录，但这不应该存在）
      const existingId = existingByPhone[0].id;
      if (existingId !== systemUserId) {
        // 将现有用户的ID更新为0（需要确保ID=0不存在）
        await pool.execute('UPDATE users SET id = ? WHERE id = ?', [systemUserId, existingId]);
      }
    } else {
      // 如果不存在，尝试插入ID=0的用户
      try {
        await pool.execute(
          'INSERT INTO users (id, phone, nickname, role, status, avatar_url, created_at) VALUES (?, ?, ?, 0, 1, ?, NOW())',
          [systemUserId, systemPhone, '系统账号', '/images/service-avatar.png']
        );
      } catch (insertError) {
        // 如果插入失败（可能是因为AUTO_INCREMENT限制），使用临时ID然后更新
        if (insertError.code === 'ER_BAD_NULL_ERROR' || insertError.message.includes('AUTO_INCREMENT') || insertError.code === 'ER_DUP_ENTRY') {
          // 先插入一个临时用户
          const [tempResult] = await pool.execute(
            'INSERT INTO users (phone, nickname, role, status, avatar_url) VALUES (?, ?, 0, 1, ?)',
            [systemPhone + '-temp', '系统账号', '/images/service-avatar.png']
          );
          const tempId = tempResult.insertId;
          // 更新临时用户的ID为0和phone为system-service
          await pool.execute('UPDATE users SET id = ?, phone = ? WHERE id = ?', [systemUserId, systemPhone, tempId]);
        } else {
          throw insertError;
        }
      }
    }
  }
  
  // 确保系统用户信息正确（无论是否刚创建），并设置密码（用于前端登录）
  // 提升系统账号权限：membership_level=2（高级版）可上传最大50MB文件，storage_quota 按会员等级
  const bcrypt = require('bcrypt');
  const hashedPassword = await bcrypt.hash(systemPassword, 10);
  const systemMembershipLevel = 2; // 高级版
  const systemStorageQuota = 50 * 1024 * 1024 * 1024; // 50GB
  await pool.execute(
    'UPDATE users SET phone = ?, nickname = ?, password = ?, role = 0, status = 1, avatar_url = ?, membership_level = ?, storage_quota = ? WHERE id = ?',
    [systemPhone, '系统账号', hashedPassword, '/images/service-avatar.png', systemMembershipLevel, systemStorageQuota, systemUserId]
  );
  
  // 验证用户存在
  const [rows] = await pool.execute('SELECT id FROM users WHERE id = ?', [systemUserId]);
  return rows.length > 0 ? rows[0].id : systemUserId;
}

/**
 * 检查是否为系统客服助手用户
 * @param {Number} userId - 用户ID
 * @returns {Boolean} 是否为系统客服助手
 */
function isSystemServiceUser(userId) {
  return userId === 0 || userId === '0';
}

/**
 * 根据手机号查找用户
 * @param {String} phone - 手机号
 * @returns {Object|null} 用户对象，不存在返回null
 */
async function findByPhone(phone) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT id, phone, nickname, avatar_url, role, status, storage_quota, storage_used, bio, email, admin_level, admin_city_id, admin_outlet_id, city_id, outlet_id, created_at FROM users WHERE phone = ?',
    [phone]
  );
  return rows.length > 0 ? rows[0] : null;
}

/** 根据手机号查找用户（含 password，仅用于登录校验，勿用于其他场景） */
async function findByPhoneWithPassword(phone) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT id, phone, nickname, avatar_url, role, status, password, created_at FROM users WHERE phone = ?',
    [phone]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 根据ID查找用户
 * @param {Number} id - 用户ID
 * @returns {Object|null} 用户对象，不存在返回null
 */
async function findById(id) {
  const pool = getPool();
  const [rows] = await pool.execute(
    'SELECT id, phone, nickname, avatar_url, role, status, storage_quota, storage_used, bio, email, admin_level, admin_city_id, admin_outlet_id, city_id, outlet_id, created_at FROM users WHERE id = ?',
    [id]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * 创建新用户
 * @param {Object} userData - 用户数据
 * @param {String} userData.phone - 手机号
 * @param {String} userData.nickname - 昵称（可选）
 * @param {Number} userData.role - 角色（默认0=普通用户）
 * @param {Number} userData.cityId - 城市ID（可选）
 * @param {Number} userData.referredBy - 推荐人ID（可选）
 * @returns {Number} 新创建的用户ID
 */
async function createUser(userData) {
  const pool = getPool();
  const { phone, nickname, role = 0, referredBy = null, cityId = null } = userData;
  
  // 新用户默认5GB存储空间（标准版）
  const defaultStorageQuota = 5 * 1024 * 1024 * 1024; // 5GB
  const defaultPoints = 100; // 注册奖励100积分
  const defaultMembershipLevel = 1; // 默认标准版（level 1）
  
  const [result] = await pool.execute(
    'INSERT INTO users (phone, nickname, role, status, storage_quota, referred_by, city_id, points, total_points_earned, membership_level) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)',
    [phone, nickname || `用户${phone.slice(-4)}`, role, defaultStorageQuota, referredBy, cityId, defaultPoints, defaultPoints, defaultMembershipLevel]
  );
  
  const userId = result.insertId;
  
  // 记录注册积分
  try {
    const { awardPoints } = require('./points');
    await awardPoints(userId, defaultPoints, 'register', '注册奖励', null);
  } catch (error) {
    // 如果积分系统还没初始化，忽略错误
    console.warn('Failed to award registration points:', error.message);
  }
  
  return userId;
}

/**
 * 更新用户信息
 * @param {Number} id - 用户ID
 * @param {Object} fields - 要更新的字段
 * @returns {Boolean} 是否更新成功
 */
async function updateUser(id, fields) {
  const pool = getPool();
  const allowed = ['nickname', 'avatar_url', 'role', 'status', 'storage_quota', 'storage_used', 'bio', 'email', 'city_id', 'outlet_id', 'admin_level', 'admin_city_id', 'admin_outlet_id', 'membership_level'];
  const updates = [];
  const values = [];
  
  for (const [key, value] of Object.entries(fields)) {
    if (allowed.includes(key)) {
      updates.push(`${key} = ?`);
      values.push(value);
    }
  }
  
  if (updates.length === 0) {
    return false;
  }
  
  values.push(id);
  await pool.execute(
    `UPDATE users SET ${updates.join(', ')} WHERE id = ?`,
    values
  );
  
  return true;
}

/**
 * 更新用户存储使用量
 * @param {Number} id - 用户ID
 * @param {Number} delta - 存储量变化（正数增加，负数减少）
 * @returns {Boolean} 是否更新成功
 */
async function updateStorageUsed(id, delta) {
  const pool = getPool();
  await pool.execute(
    'UPDATE users SET storage_used = GREATEST(0, storage_used + ?) WHERE id = ?',
    [delta, id]
  );
  return true;
}

module.exports = {
  ensureLocalUser,
  ensureSystemServiceUser,
  isSystemServiceUser,
  findByPhone,
  findByPhoneWithPassword,
  findById,
  createUser,
  updateUser,
  updateStorageUsed
};
