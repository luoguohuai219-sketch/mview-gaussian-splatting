const { getPool } = require('./db');

/**
 * 获取用户列表（管理员）
 * @param {Object} options - 查询选项
 * @param {Number} options.page - 页码（默认1）
 * @param {Number} options.pageSize - 每页数量（默认20）
 * @param {String} options.search - 搜索关键词（手机号或昵称）
 * @param {Number} options.role - 角色筛选（0=普通用户，1=管理员）
 * @param {Number} options.status - 状态筛选（0=禁用，1=启用）
 * @returns {Object} 用户列表和总数
 */
async function getUserList(options = {}) {
  const pool = getPool();
  const {
    page = 1,
    pageSize = 20,
    search = '',
    role = null,
    status = null
  } = options;
  
  const offset = (page - 1) * pageSize;
  const conditions = [];
  const params = [];
  
  if (search) {
    conditions.push('(phone LIKE ? OR nickname LIKE ?)');
    const searchPattern = `%${search}%`;
    params.push(searchPattern, searchPattern);
  }
  
  if (role !== null) {
    conditions.push('role = ?');
    params.push(role);
  }
  
  if (status !== null) {
    conditions.push('status = ?');
    params.push(status);
  }
  
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  
  // 获取总数
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) as total FROM users ${whereClause}`,
    params
  );
  const total = countRows[0].total;
  
  // 获取用户列表
  // 注意：MySQL的LIMIT和OFFSET不能使用参数化查询，需要直接拼接数字
  const [rows] = await pool.execute(
    `SELECT id, phone, nickname, avatar_url, role, status, 
            storage_quota, storage_used, created_at, updated_at
     FROM users ${whereClause}
     ORDER BY created_at DESC
     LIMIT ${pageSize} OFFSET ${offset}`,
    params
  );
  
  return {
    users: rows,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize)
  };
}

/**
 * 获取系统统计数据（管理员）
 * @param {Object} options - 查询选项
 * @param {Number} options.cityId - 城市ID（可选，如果提供则只统计该城市的数据）
 * @param {String} options.province - 省份名称（可选）
 * @param {Number} options.outletId - 网点ID（可选）
 * @returns {Object} 统计数据
 */
async function getSystemStatistics(options = {}) {
  const pool = getPool();
  const { cityId, province, outletId } = options;

  const directControlledProvinces = ['北京', '上海', '天津', '重庆', '香港', '澳门', '香港特别行政区', '澳门特别行政区'];

  const getCityIdsByName = async (targetCityId) => {
    try {
      const [cityInfoRows] = await pool.execute('SELECT id, name, province FROM cities WHERE id = ? LIMIT 1', [targetCityId]);
      if (cityInfoRows.length === 0) {
        return [];
      }

      const cityInfo = cityInfoRows[0];
      const isDirectControlled = directControlledProvinces.includes(cityInfo.province);

      const duplicateSql = isDirectControlled
        ? 'SELECT id FROM cities WHERE name = ? AND province = ?'
        : 'SELECT id FROM cities WHERE name = ? AND name != province';

      const params = isDirectControlled ? [cityInfo.name, cityInfo.province] : [cityInfo.name];
      const [cityRows] = await pool.execute(duplicateSql, params);
      return cityRows.map(row => row.id);
    } catch (error) {
      console.error('Error querying duplicate cities:', error.message);
      return [];
    }
  };

  // 计算需要使用的城市 ID 列表（包括同名城市）
  let resolvedCityIds = [];
  if (cityId) {
    resolvedCityIds = await getCityIdsByName(cityId);
    if (resolvedCityIds.length === 0) {
      resolvedCityIds = [cityId];
    }
  }

  // 构建过滤条件
  let userFilter = '';
  let userParams = [];
  let fileFilter = '';
  let fileParams = [];

  if (outletId) {
    userFilter = 'WHERE u.outlet_id = ?';
    userParams = [outletId];
    fileFilter = 'WHERE a.outlet_id = ?';
    fileParams = [outletId];
  } else if (cityId) {
    if (resolvedCityIds.length > 1) {
      const placeholders = resolvedCityIds.map(() => '?').join(',');
      userFilter = `WHERE u.city_id IN (${placeholders})`;
      userParams = [...resolvedCityIds];
      fileFilter = `WHERE a.city_id IN (${placeholders})`;
      fileParams = [...resolvedCityIds];
    } else {
      userFilter = 'WHERE u.city_id = ?';
      userParams = [cityId];
      fileFilter = 'WHERE a.city_id = ?';
      fileParams = [cityId];
    }
  } else if (province) {
    userFilter = 'WHERE EXISTS (SELECT 1 FROM cities c WHERE c.id = u.city_id AND c.province = ?)';
    userParams = [province];
    fileFilter = 'WHERE EXISTS (SELECT 1 FROM cities c WHERE c.id = a.city_id AND c.province = ?)';
    fileParams = [province];
  }

  // 用户统计
  const [userStats] = await pool.execute(`
    SELECT
      COUNT(*) as totalUsers,
      SUM(CASE WHEN role = 1 THEN 1 ELSE 0 END) as adminUsers,
      SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) as activeUsers,
      SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) as disabledUsers,
      SUM(CASE WHEN DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) as todayNewUsers,
      SUM(CASE WHEN DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) as weekNewUsers,
      SUM(CASE WHEN DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) as monthNewUsers
    FROM users u
    ${userFilter}
  `, userParams);

  // 存储统计
  const [storageStats] = await pool.execute(`
    SELECT
      SUM(storage_quota) as totalQuota,
      SUM(storage_used) as totalUsed,
      AVG(storage_quota) as avgQuota,
      AVG(storage_used) as avgUsed
    FROM users u
    ${userFilter}
  `, userParams);

  // 文件统计
  const [fileStats] = await pool.execute(`
    SELECT
      COUNT(*) as totalFiles,
      SUM(size) as totalSize,
      SUM(CASE WHEN type = 'mview' THEN 1 ELSE 0 END) as mviewFiles,
      SUM(CASE WHEN type = 'ply' THEN 1 ELSE 0 END) as plyFiles,
      SUM(CASE WHEN type = 'image' THEN 1 ELSE 0 END) as imageFiles,
      SUM(CASE WHEN type = 'video' THEN 1 ELSE 0 END) as videoFiles,
      SUM(CASE WHEN type = 'audio' THEN 1 ELSE 0 END) as audioFiles,
      SUM(CASE WHEN DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) as todayUploads,
      SUM(CASE WHEN DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) as weekUploads,
      SUM(CASE WHEN DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) as monthUploads
    FROM assets a
    ${fileFilter}
  `, fileParams);

  // 分享统计
  let shareFilter = 'WHERE s.status = 1';
  let shareParams = [];
  if (outletId) {
    shareFilter = 'WHERE s.status = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u.outlet_id = ?)';
    shareParams = [outletId];
  } else if (cityId) {
    if (resolvedCityIds.length > 1) {
      const placeholders = resolvedCityIds.map(() => '?').join(',');
      shareFilter = `WHERE s.status = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u.city_id IN (${placeholders}))`;
      shareParams = [...resolvedCityIds];
    } else {
      shareFilter = 'WHERE s.status = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u.city_id = ?)';
      shareParams = [cityId];
    }
  } else if (province) {
    shareFilter = 'WHERE s.status = 1 AND EXISTS (SELECT 1 FROM users u JOIN cities c ON c.id = u.city_id WHERE u.id = s.user_id AND c.province = ?)';
    shareParams = [province];
  }
  const [shareStats] = await pool.execute(`
    SELECT
      COUNT(*) as totalShares,
      SUM(view_count) as totalViews,
      SUM(download_count) as totalDownloads
    FROM shares s
    ${shareFilter}
  `, shareParams);

  // 推荐统计
  let referralFilter = 'WHERE r.status = 1';
  let referralParams = [];
  if (outletId) {
    referralFilter = 'WHERE r.status = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = r.referrer_id AND u.outlet_id = ?)';
    referralParams = [outletId];
  } else if (cityId) {
    if (resolvedCityIds.length > 1) {
      const placeholders = resolvedCityIds.map(() => '?').join(',');
      referralFilter = `WHERE r.status = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = r.referrer_id AND u.city_id IN (${placeholders}))`;
      referralParams = [...resolvedCityIds];
    } else {
      referralFilter = 'WHERE r.status = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = r.referrer_id AND u.city_id = ?)';
      referralParams = [cityId];
    }
  } else if (province) {
    referralFilter = 'WHERE r.status = 1 AND EXISTS (SELECT 1 FROM users u JOIN cities c ON c.id = u.city_id WHERE u.id = r.referrer_id AND c.province = ?)';
    referralParams = [province];
  }
  const [referralStats] = await pool.execute(`
    SELECT
      COUNT(*) as totalReferrals,
      SUM(points_awarded) as totalPointsAwarded,
      SUM(CASE WHEN DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) as monthReferrals
    FROM referrals r
    ${referralFilter}
  `, referralParams);

  // 读取名称信息用于前端展示
  let outletName = null;
  let cityName = null;
  let provinceName = null;

  if (outletId) {
    const [outletRows] = await pool.execute('SELECT name FROM outlets WHERE id = ? LIMIT 1', [outletId]);
    if (outletRows.length > 0) {
      outletName = outletRows[0].name;
    }
  }

  if (cityId) {
    const [cityRows] = await pool.execute('SELECT name FROM cities WHERE id = ? LIMIT 1', [cityId]);
    if (cityRows.length > 0) {
      cityName = cityRows[0].name;
    }
  }

  if (province) {
    provinceName = province;
  } else if (!province && cityId) {
    const [cityRows] = await pool.execute('SELECT province FROM cities WHERE id = ? LIMIT 1', [cityId]);
    if (cityRows.length > 0) {
      provinceName = cityRows[0].province;
    }
  }

  return {
    users: userStats[0] || {},
    storage: storageStats[0] || {},
    files: fileStats[0] || {},
    shares: shareStats[0] || {},
    referrals: referralStats[0] || {},
    cityId: cityId || null,
    province: province || null,
    outletId: outletId || null,
    outletName,
    cityName,
    provinceName
  };
}

/**
 * 获取用户详情（管理员）
 * @param {Number} userId - 用户ID
 * @returns {Object|null} 用户详情
 */
async function getUserDetail(userId) {
  const pool = getPool();
  const [rows] = await pool.execute(`
    SELECT 
      u.id, u.phone, u.nickname, u.avatar_url, u.role, u.status,
      u.storage_quota, u.storage_used, u.points,
      u.bio, u.email, u.referral_code, u.referred_by,
      u.city_id, u.outlet_id, u.admin_level, u.admin_city_id, u.admin_outlet_id,
      u.membership_level,
      u.created_at, u.updated_at,
      c.name as city_name,
      c.code as city_code,
      o.name as outlet_name,
      o.code as outlet_code,
      ref.nickname as referrer_nickname, ref.phone as referrer_phone,
      ml.name as membership_name
    FROM users u
    LEFT JOIN cities c ON c.id = u.city_id
    LEFT JOIN outlets o ON o.id = u.outlet_id
    LEFT JOIN users ref ON u.referred_by = ref.id
    LEFT JOIN membership_levels ml ON ml.level = u.membership_level
    WHERE u.id = ?
  `, [userId]);
  
  if (rows.length === 0) {
    return null;
  }
  
  const user = rows[0];
  
  // 确保积分字段不为NULL
  if (user.points === null || user.points === undefined) {
    user.points = 0;
  } else {
    user.points = Number(user.points);
  }
  
  // 确保城市和网点名称字段存在
  user.city_name = user.city_name || null;
  user.city_code = user.city_code || null;
  user.outlet_name = user.outlet_name || null;
  user.outlet_code = user.outlet_code || null;
  user.membership_level = user.membership_level || 0;
  user.membership_name = user.membership_name || null;
  
  // 获取用户的文件统计
  const [fileStats] = await pool.execute(`
    SELECT 
      COUNT(*) as totalFiles,
      SUM(size) as totalSize,
      SUM(CASE WHEN type = 'mview' THEN 1 ELSE 0 END) as mviewFiles,
      SUM(CASE WHEN type = 'ply' THEN 1 ELSE 0 END) as plyFiles,
      SUM(CASE WHEN type = 'image' THEN 1 ELSE 0 END) as imageFiles,
      SUM(CASE WHEN type = 'video' THEN 1 ELSE 0 END) as videoFiles,
      SUM(CASE WHEN type = 'audio' THEN 1 ELSE 0 END) as audioFiles
    FROM assets
    WHERE user_id = ?
  `, [userId]);
  
  user.fileStats = fileStats[0] || {};
  
  // 获取用户的分享统计
  const [shareStats] = await pool.execute(`
    SELECT 
      COUNT(*) as totalShares,
      SUM(view_count) as totalViews,
      SUM(download_count) as totalDownloads
    FROM shares
    WHERE user_id = ? AND status = 1
  `, [userId]);
  
  user.shareStats = shareStats[0] || {};
  
  return user;
}

module.exports = {
  getUserList,
  getSystemStatistics,
  getUserDetail
};
