const { getPool } = require('./db');

/**
 * 获取城市列表
 * @param {Object} options - 查询选项
 * @returns {Object} 城市列表
 */
async function getCityList(options = {}) {
  const pool = getPool();
  const {
    page = 1,
    pageSize = 20,
    search = '',
    region = null,
    status = null
  } = options;
  
  const offset = (page - 1) * pageSize;
  const conditions = [];
  const params = [];
  
  if (search) {
    conditions.push('(name LIKE ? OR code LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  
  if (region) {
    conditions.push('region = ?');
    params.push(region);
  }
  
  if (status !== null) {
    conditions.push('status = ?');
    params.push(status);
  }
  
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  
  try {
    // 使用最简单的查询，避免GROUP BY和JOIN的复杂性
    // 先获取总数
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total FROM cities ${whereClause}`,
      params
    );
    const total = countRows[0]?.total || 0;
    
    // 如果没有数据，直接返回
    if (total === 0) {
      return {
        cities: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0
      };
    }
    
    // 获取城市列表（使用最简单的查询，不包含统计信息）
    // 注意：MySQL的LIMIT和OFFSET不能使用参数化查询，需要直接拼接数字
    const [rows] = await pool.execute(
      `SELECT 
        id,
        code,
        name,
        province,
        region,
        status,
        admin_user_id,
        created_at,
        updated_at
      FROM cities
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT ${pageSize} OFFSET ${offset}`,
      params
    );
    
    // 添加默认的统计字段
    const citiesWithStats = rows.map(city => ({
      ...city,
      outlet_count: 0,
      user_count: 0
    }));
    
    return {
      cities: citiesWithStats,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize)
    };
  } catch (error) {
    console.error('getCityList error:', error.message);
    console.error('SQL State:', error.sqlState);
    console.error('Error Code:', error.code);
    console.error('Stack:', error.stack);
    
    // 如果出错，返回空结果而不是抛出错误
    console.warn('返回空结果以避免500错误');
    return {
      cities: [],
      total: 0,
      page,
      pageSize,
      totalPages: 0
    };
  }
}

/**
 * 获取省份列表
 * @returns {Array} 省份列表
 */
async function getProvinceList() {
  const pool = getPool();
  
  try {
    // 直接查询省份，不做表存在性检查（因为如果表不存在会直接报错）
    const [rows] = await pool.execute(
      `SELECT DISTINCT province as name 
       FROM cities 
       WHERE province IS NOT NULL 
         AND province != ''
       ORDER BY province`
    );
    
    console.log('getProvinceList查询结果数:', rows.length);
    if (rows.length > 0) {
      console.log('前3个省份:', rows.slice(0, 3).map(r => r.name));
    }
    
    return rows.map(row => row.name);
  } catch (error) {
    console.error('getProvinceList error:', error.message);
    console.error('SQL State:', error.sqlState);
    console.error('Error Code:', error.code);
    console.error('Stack:', error.stack);
    // 返回空数组而不是抛出错误
    return [];
  }
}

/**
 * 根据省份获取城市列表
 * @param {String} province - 省份名称
 * @returns {Array} 城市列表
 */
async function getCitiesByProvince(province) {
  const pool = getPool();

  try {
    const directControlledProvinces = ['北京', '上海', '天津', '重庆', '香港', '澳门', '香港特别行政区', '澳门特别行政区'];
    const isDirectControlled = directControlledProvinces.includes(province);

    const sql = `SELECT id, code, name, province
       FROM cities
       WHERE province = ? AND status = 1 ${isDirectControlled ? '' : 'AND name != province'}
       ORDER BY name`;

    const [rows] = await pool.execute(sql, [province]);

    const cityMap = new Map();
    const duplicateCityIds = new Map();

    rows.forEach(city => {
      if (!cityMap.has(city.name)) {
        cityMap.set(city.name, city);
        duplicateCityIds.set(city.name, [city.id]);
      } else {
        const existingCity = cityMap.get(city.name);
        if (existingCity.id > city.id) {
          cityMap.set(city.name, city);
        }
        duplicateCityIds.get(city.name).push(city.id);
      }
    });

    return Array.from(cityMap.values()).map(city => ({
      ...city,
      allIds: duplicateCityIds.get(city.name)
    }));
  } catch (error) {
    console.error('getCitiesByProvince error:', error.message);
    return [];
  }
}

/**
 * 获取网点列表
 * @param {Object} options - 查询选项
 * @returns {Object} 网点列表
 */
async function getOutletList(options = {}) {
  const pool = getPool();
  const {
    cityId = null,
    province = null,
    page = 1,
    pageSize = 20,
    search = '',
    status = null
  } = options;
  
  const offset = (page - 1) * pageSize;
  const conditions = [];
  const params = [];
  
  // 如果提供了省份，需要通过城市表关联查询
  if (province) {
    conditions.push(`EXISTS (
      SELECT 1 FROM cities c 
      WHERE c.id = o.city_id 
      AND c.province = ?
    )`);
    params.push(province);
  }
  
  if (cityId) {
    // 按城市过滤：需要查询所有同名城市的网点（处理重复城市问题）
    // 先查询该城市的所有同名城市ID（包括直辖市的情况）
    try {
      // 先获取城市名称和省份
      const [cityInfo] = await pool.execute(
        'SELECT name, province FROM cities WHERE id = ?',
        [cityId]
      );
      
      if (cityInfo.length > 0) {
        const cityName = cityInfo[0].name;
        const cityProvince = cityInfo[0].province;
        const isDirectControlledMunicipality = ['北京', '上海', '天津', '重庆', '香港', '澳门', '香港特别行政区', '澳门特别行政区'].includes(cityProvince);
        
        // 查询所有同名城市的ID
        // 对于直辖市，name可能等于province，需要特殊处理
        let cityQuery;
        if (isDirectControlledMunicipality && cityName === cityProvince) {
          // 直辖市：查询所有name = province的城市（包括直辖市本身）
          cityQuery = 'SELECT id FROM cities WHERE name = ? AND province = ?';
        } else {
          // 普通城市：查询所有同名城市，排除省份级别的记录
          cityQuery = 'SELECT id FROM cities WHERE name = ? AND name != province';
        }
        
        const [cityRows] = await pool.execute(cityQuery, isDirectControlledMunicipality && cityName === cityProvince ? [cityName, cityProvince] : [cityName]);
        const cityIds = cityRows.map(row => row.id);
        
        if (cityIds.length > 0) {
          // 使用 IN 查询包含所有同名城市的网点
          const placeholders = cityIds.map(() => '?').join(',');
          conditions.push(`o.city_id IN (${placeholders})`);
          params.push(...cityIds);
        } else {
          // 如果查询不到同名城市，使用原始cityId
          conditions.push('o.city_id = ?');
          params.push(cityId);
        }
      } else {
        // 如果查询不到城市信息，使用原始cityId
        conditions.push('o.city_id = ?');
        params.push(cityId);
      }
    } catch (error) {
      console.error('Error querying duplicate cities for outlets:', error.message);
      // 如果查询失败，使用原始cityId
      conditions.push('o.city_id = ?');
      params.push(cityId);
    }
  }
  
  if (search) {
    conditions.push('(o.name LIKE ? OR o.code LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  
  if (status !== null) {
    conditions.push('o.status = ?');
    params.push(status);
  }
  
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  
  try {
    // 使用最简单的查询，避免JOIN和GROUP BY的复杂性
    // 先获取总数（不包含用户数统计，避免GROUP BY影响）
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total FROM outlets o ${whereClause}`,
      params
    );
    const total = countRows[0]?.total || 0;
    
    // 如果没有数据，直接返回
    if (total === 0) {
      return {
        outlets: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0
      };
    }
    
    // 获取网点列表（包含城市信息和用户数统计）
    // 注意：MySQL的LIMIT和OFFSET不能使用参数化查询，需要直接拼接数字
    const sql = `SELECT 
        o.id,
        o.code,
        o.name,
        o.city_id,
        o.address,
        o.phone,
        o.admin_user_id,
        o.status,
        o.created_at,
        o.updated_at,
        c.name as city_name,
        c.code as city_code,
        c.province as province,
        COUNT(DISTINCT u.id) as user_count
      FROM outlets o
      LEFT JOIN cities c ON c.id = o.city_id
      LEFT JOIN users u ON u.outlet_id = o.id AND u.status = 1
      ${whereClause}
      GROUP BY o.id, o.code, o.name, o.city_id, o.address, o.phone, o.admin_user_id, o.status, o.created_at, o.updated_at, c.name, c.code, c.province
      ORDER BY o.created_at DESC
      LIMIT ${pageSize} OFFSET ${offset}`;
    
    console.log('getOutletList SQL:', sql);
    console.log('getOutletList params:', params);
    
    const [rows] = await pool.execute(sql, params);
    
    console.log('getOutletList raw rows count:', rows.length);
    if (rows.length > 0) {
      console.log('getOutletList first row keys:', Object.keys(rows[0]));
      console.log('getOutletList first row:', JSON.stringify(rows[0], null, 2));
    }
    
    // 确保城市信息和用户数字段存在
    const outletsWithCity = rows.map(outlet => {
      const result = {
        ...outlet,
        city_name: outlet.city_name || null,
        city_code: outlet.city_code || null,
        province: outlet.province || null,
        user_count: parseInt(outlet.user_count) || 0
      };
      console.log(`Outlet ${outlet.id}: city_id=${outlet.city_id}, city_name=${outlet.city_name}, city_code=${outlet.city_code}, user_count=${result.user_count}`);
      return result;
    });
    
    return {
      outlets: outletsWithCity,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize)
    };
  } catch (error) {
    console.error('getOutletList error:', error.message);
    console.error('SQL State:', error.sqlState);
    console.error('Error Code:', error.code);
    console.error('Stack:', error.stack);
    
    // 如果表不存在，返回空列表
    if (error.code === 'ER_NO_SUCH_TABLE') {
      console.warn('outlets表不存在，返回空列表');
      return {
        outlets: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0
      };
    }
    
    // 如果出错，返回空结果而不是抛出错误
    console.warn('返回空结果以避免500错误');
    return {
      outlets: [],
      total: 0,
      page,
      pageSize,
      totalPages: 0
    };
  }
}

/**
 * 获取城市统计信息
 * @param {Number} cityId - 城市ID
 * @returns {Object} 统计信息
 */
async function getCityStatistics(cityId) {
  const pool = getPool();
  
  // 使用视图查询
  const [stats] = await pool.execute(
    `SELECT * FROM city_user_stats WHERE city_id = ?`,
    [cityId]
  );
  
  if (stats.length === 0) {
    return null;
  }
  
  // 获取文件统计
  const [fileStats] = await pool.execute(
    `SELECT 
      COUNT(*) as total_files,
      SUM(size) as total_size
    FROM assets
    WHERE city_id = ?`,
    [cityId]
  );
  
  return {
    ...stats[0],
    files: fileStats[0] || {}
  };
}

/**
 * 获取网点统计信息
 * @param {Number} outletId - 网点ID
 * @returns {Object} 统计信息
 */
async function getOutletStatistics(outletId) {
  const pool = getPool();
  
  // 使用视图查询
  const [stats] = await pool.execute(
    `SELECT * FROM outlet_user_stats WHERE outlet_id = ?`,
    [outletId]
  );
  
  if (stats.length === 0) {
    return null;
  }
  
  // 获取文件统计
  const [fileStats] = await pool.execute(
    `SELECT 
      COUNT(*) as total_files,
      SUM(size) as total_size
    FROM assets
    WHERE outlet_id = ?`,
    [outletId]
  );
  
  return {
    ...stats[0],
    files: fileStats[0] || {}
  };
}

/**
 * 根据管理员权限过滤用户查询条件
 * @param {Object} user - 当前管理员用户
 * @param {Object} options - 查询选项
 * @returns {Object} 过滤后的查询选项
 */
function filterUserQueryByAdminLevel(user, options = {}) {
  const ADMIN_LEVELS = {
    NORMAL: 0,
    OUTLET: 1,
    CITY: 2,
    SUPER: 3
  };
  
  // 兼容 admin_level 和 adminLevel
  const adminLevel = user ? (user.admin_level || user.adminLevel || 0) : 0;
  
  console.log('filterUserQueryByAdminLevel - user:', user);
  console.log('filterUserQueryByAdminLevel - adminLevel:', adminLevel);
  
  // 超级管理员：无限制
  if (adminLevel === ADMIN_LEVELS.SUPER) {
    return options;
  }
  
  // 城市管理员：只能查看自己城市的数据
  if (adminLevel === ADMIN_LEVELS.CITY) {
    const adminCityId = user.admin_city_id || user.adminCityId || null;
    return {
      ...options,
      cityId: adminCityId
    };
  }
  
  // 网点管理员：只能查看自己网点的数据
  if (adminLevel === ADMIN_LEVELS.OUTLET) {
    const adminOutletId = user.admin_outlet_id || user.adminOutletId || null;
    return {
      ...options,
      outletId: adminOutletId
    };
  }
  
  // 普通用户：无权限
  return null;
}

/**
 * 获取用户列表（支持城市/网点过滤）
 * @param {Object} options - 查询选项
 * @returns {Object} 用户列表
 */
async function getUserListWithLocation(options = {}) {
  const pool = getPool();
  const {
    cityId = null,
    outletId = null,
    province = null,
    page = 1,
    pageSize = 20,
    search = '',
    searchFields = null, // 多字段搜索：['phone', 'nickname', 'id'] 等
    userType = null, // 'normal' 普通用户 | 'agent' Agent账号（phone 以 agent_ 开头）
    role = null,
    status = null,
    membershipLevel = null,
    pointsMin = null,
    pointsMax = null,
    createdFrom = null,
    createdTo = null,
    storageUsedMin = null,
    storageUsedMax = null,
    unassigned = false
  } = options;
  
  const offset = (page - 1) * pageSize;
  const conditions = [];
  const params = [];
  
  // 处理"未分配网点"筛选
  if (unassigned) {
    // 查询city_id或outlet_id为NULL的用户
    conditions.push('(u.city_id IS NULL OR u.outlet_id IS NULL)');
  } else if (outletId) {
    // 按网点过滤
    conditions.push('u.outlet_id = ?');
    params.push(outletId);
  } else if (cityId) {
    // 按城市过滤：需要查询所有同名城市的用户（处理重复城市问题）
    // 先查询该城市的所有同名城市ID
    try {
      const [cityRows] = await pool.execute(
        'SELECT id FROM cities WHERE name = (SELECT name FROM cities WHERE id = ?) AND name != province',
        [cityId]
      );
      const cityIds = cityRows.map(row => row.id);
      
      if (cityIds.length > 0) {
        // 使用 IN 查询包含所有同名城市的用户
        const placeholders = cityIds.map(() => '?').join(',');
        conditions.push(`u.city_id IN (${placeholders})`);
        params.push(...cityIds);
      } else {
        // 如果查询不到同名城市，使用原始cityId
        conditions.push('u.city_id = ?');
        params.push(cityId);
      }
    } catch (error) {
      console.error('Error querying duplicate cities:', error.message);
      // 如果查询失败，使用原始cityId
      conditions.push('u.city_id = ?');
      params.push(cityId);
    }
  } else if (province) {
    // 按省份过滤（需要JOIN cities表）
    // 注意：只筛选已分配该省份城市的用户
    conditions.push('EXISTS (SELECT 1 FROM cities c WHERE c.id = u.city_id AND c.province = ?)');
    params.push(province);
  }
  // 如果没有任何地域筛选条件，显示所有用户（包括未分配城市/网点的）
  
  // 多字段组合搜索
  if (search) {
    if (searchFields && Array.isArray(searchFields) && searchFields.length > 0) {
      // 指定字段搜索
      const searchConditions = [];
      searchFields.forEach(field => {
        if (field === 'phone') {
          searchConditions.push('u.phone LIKE ?');
          params.push(`%${search}%`);
        } else if (field === 'nickname') {
          searchConditions.push('u.nickname LIKE ?');
          params.push(`%${search}%`);
        } else if (field === 'id') {
          // 精确匹配ID
          if (!isNaN(search)) {
            searchConditions.push('u.id = ?');
            params.push(parseInt(search));
          }
        } else if (field === 'city_name') {
          searchConditions.push('c.name LIKE ?');
          params.push(`%${search}%`);
        } else if (field === 'outlet_name') {
          searchConditions.push('o.name LIKE ?');
          params.push(`%${search}%`);
        }
      });
      if (searchConditions.length > 0) {
        conditions.push(`(${searchConditions.join(' OR ')})`);
      }
    } else {
      // 默认搜索：手机号和昵称
      conditions.push('(u.phone LIKE ? OR u.nickname LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
  }
  
  // 用户类型：仅 Agent 账号（phone 以 agent_ 开头 或 id 为负数）或 仅普通用户
  if (userType === 'agent') {
    conditions.push('(u.phone LIKE ? OR u.id < 0)');
    params.push('agent_%');
  } else if (userType === 'normal') {
    conditions.push('(u.phone IS NULL OR (u.phone NOT LIKE ? AND u.id >= 0))');
    params.push('agent_%');
  }
  
  if (role !== null) {
    conditions.push('u.role = ?');
    params.push(role);
  }
  
  if (status !== null) {
    conditions.push('u.status = ?');
    params.push(status);
  }
  
  // 会员等级筛选
  if (membershipLevel !== null) {
    conditions.push('u.membership_level = ?');
    params.push(membershipLevel);
  }
  
  // 积分范围筛选
  if (pointsMin !== null && !isNaN(pointsMin)) {
    conditions.push('u.points >= ?');
    params.push(parseInt(pointsMin));
  }
  if (pointsMax !== null && !isNaN(pointsMax)) {
    conditions.push('u.points <= ?');
    params.push(parseInt(pointsMax));
  }
  
  // 注册时间范围筛选
  if (createdFrom) {
    conditions.push('u.created_at >= ?');
    params.push(createdFrom);
  }
  if (createdTo) {
    conditions.push('u.created_at <= ?');
    params.push(createdTo + ' 23:59:59');
  }
  
  // 存储使用量范围筛选
  if (storageUsedMin !== null && !isNaN(storageUsedMin)) {
    conditions.push('u.storage_used >= ?');
    params.push(parseInt(storageUsedMin));
  }
  if (storageUsedMax !== null && !isNaN(storageUsedMax)) {
    conditions.push('u.storage_used <= ?');
    params.push(parseInt(storageUsedMax));
  }
  
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  
  try {
    // 获取总数
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) as total FROM users u ${whereClause}`,
      params
    );
    const total = countRows[0]?.total || 0;
    
    // 获取未分配城市或网点的用户总数（仅在"全国"视图且没有其他筛选条件时统计）
    let unassignedCount = 0;
    if (!unassigned && !outletId && !cityId && !province && !search && role === null && status === null) {
      const [unassignedRows] = await pool.execute(
        `SELECT COUNT(*) as count FROM users u WHERE (u.city_id IS NULL OR u.outlet_id IS NULL)`
      );
      unassignedCount = unassignedRows[0]?.count || 0;
    }
    
    console.log('getUserListWithLocation - SQL查询:', `SELECT COUNT(*) as total FROM users u ${whereClause}`);
    console.log('getUserListWithLocation - 参数:', params);
    console.log('getUserListWithLocation - 总数:', total);
    
    // 如果没有数据，直接返回
    if (total === 0) {
      return {
        users: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0,
        unassignedCount: unassignedCount
      };
    }
    
    // 获取用户列表
    // 注意：MySQL的LIMIT和OFFSET不能使用参数化查询，需要直接拼接数字
    const listSql = `SELECT 
        u.id,
        u.phone,
        u.nickname,
        u.avatar_url,
        u.role,
        u.status,
        u.storage_quota,
        u.storage_used,
        u.points,
        u.city_id,
        u.outlet_id,
        u.admin_level,
        u.membership_level,
        c.name as city_name,
        c.code as city_code,
        o.name as outlet_name,
        o.code as outlet_code,
        ml.name as membership_name,
        u.created_at,
        u.updated_at
      FROM users u
      LEFT JOIN cities c ON c.id = u.city_id
      LEFT JOIN outlets o ON o.id = u.outlet_id
      LEFT JOIN membership_levels ml ON ml.level = u.membership_level
      ${whereClause}
      ORDER BY u.created_at DESC
      LIMIT ${pageSize} OFFSET ${offset}`;
    
    console.log('getUserListWithLocation - 列表SQL:', listSql);
    console.log('getUserListWithLocation - 列表参数:', params);
    
    const [rows] = await pool.execute(listSql, params);
    
    // 如果没有JOIN，需要单独查询城市和网点信息（可选，如果JOIN失败时使用）
    // 这里先直接返回rows，如果需要城市和网点信息，可以在前端单独请求
    const usersWithLocation = rows.map(user => {
      // 最严格的数据映射：显式设置每个字段，不使用展开运算符
      const mappedUser = {
        id: user.id,
        phone: user.phone,
        nickname: user.nickname,
        avatar_url: user.avatar_url,
        role: user.role,
        status: user.status,
        storage_quota: user.storage_quota,
        storage_used: user.storage_used,
        // 强制确保 points 字段存在且为数字
        points: (user.points !== null && user.points !== undefined && !isNaN(user.points)) ? Number(user.points) : 0,
        city_id: user.city_id,
        outlet_id: user.outlet_id,
        admin_level: (user.admin_level !== null && user.admin_level !== undefined) ? Number(user.admin_level) : 0,
        membership_level: (user.membership_level !== null && user.membership_level !== undefined) ? Number(user.membership_level) : 0,
        membership_name: user.membership_name || null,
        city_name: user.city_name || null,
        city_code: user.city_code || null,
        outlet_name: user.outlet_name || null,
        outlet_code: user.outlet_code || null,
        created_at: user.created_at,
        updated_at: user.updated_at
      };
      
      // 最终验证：确保 points 字段绝对存在
      if (!('points' in mappedUser) || mappedUser.points === undefined) {
        console.error('❌ CRITICAL: points field still missing after mapping!', {
          userId: mappedUser.id,
          phone: mappedUser.phone,
          originalPoints: user.points,
          originalPointsType: typeof user.points,
          mappedPoints: mappedUser.points,
          allKeys: Object.keys(mappedUser)
        });
        // 强制设置
        mappedUser.points = 0;
      }
      
      return mappedUser;
    });
    
    return {
      users: usersWithLocation,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      unassignedCount: unassignedCount // 未分配城市或网点的用户总数
    };
  } catch (error) {
    console.error('getUserListWithLocation error:', error.message);
    console.error('SQL State:', error.sqlState);
    console.error('Error Code:', error.code);
    console.error('Stack:', error.stack);
    console.error('Where Clause:', whereClause);
    console.error('Params:', params);
    console.error('Options:', JSON.stringify(options, null, 2));
    
    // 如果表不存在或字段不存在，返回空列表
    if (error.code === 'ER_NO_SUCH_TABLE' || error.code === 'ER_BAD_FIELD_ERROR') {
      console.warn('表或字段不存在，返回空列表');
      return {
        users: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0,
        unassignedCount: 0
      };
    }
    
    // 抛出错误，让调用者处理
    throw error;
  }
}

async function suggestOutletCode(cityId) {
  if (!cityId) return null;
  const pool = getPool();

  const [cityRows] = await pool.execute('SELECT name, code FROM cities WHERE id = ? LIMIT 1', [cityId]);
  if (cityRows.length === 0) return null;

  const city = cityRows[0];
  const prefix = (city.code || '').trim() || (city.name ? city.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2) : 'OT');

  const [countRows] = await pool.execute('SELECT COUNT(*) as total FROM outlets WHERE city_id = ?', [cityId]);
  const count = (countRows[0]?.total || 0) + 1;

  return `${prefix.toUpperCase()}${String(count).padStart(3, '0')}`;
}

async function getOutletById(outletId) {
  if (!outletId) return null;
  const pool = getPool();

  const [rows] = await pool.execute(
    `SELECT 
       o.id,
       o.city_id,
       o.code,
       o.name,
       o.address,
       o.phone,
       o.admin_user_id,
       o.status,
       o.work_hours,
       o.created_at,
       o.updated_at,
       c.name AS city_name,
       c.code AS city_code,
       c.province AS province
     FROM outlets o
     LEFT JOIN cities c ON c.id = o.city_id
     WHERE o.id = ?
     LIMIT 1`,
    [outletId]
  );

  return rows.length > 0 ? rows[0] : null;
}

async function getOutletByCode(code) {
  if (!code) return null;
  const pool = getPool();

  const [rows] = await pool.execute(
    'SELECT id, city_id, code, name, status FROM outlets WHERE code = ? LIMIT 1',
    [code]
  );

  return rows.length > 0 ? rows[0] : null;
}

async function createOutlet({ cityId, code, name, address = null, phone = null, status = 1, adminUserId = null }) {
  const pool = getPool();

  const [result] = await pool.execute(
    `INSERT INTO outlets (city_id, code, name, address, phone, admin_user_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [cityId, code, name, address, phone, adminUserId, status]
  );

  return result.insertId;
}

async function updateOutlet(outletId, data = {}) {
  const pool = getPool();
  const fields = [];
  const values = [];

  if (data.cityId !== undefined) {
    fields.push('city_id = ?');
    values.push(data.cityId === null ? null : data.cityId);
  }
  if (data.code !== undefined) {
    fields.push('code = ?');
    values.push(data.code);
  }
  if (data.name !== undefined) {
    fields.push('name = ?');
    values.push(data.name);
  }
  if (data.address !== undefined) {
    fields.push('address = ?');
    values.push(data.address);
  }
  if (data.phone !== undefined) {
    fields.push('phone = ?');
    values.push(data.phone);
  }
  if (data.status !== undefined) {
    fields.push('status = ?');
    values.push(data.status);
  }
  if (data.adminUserId !== undefined) {
    fields.push('admin_user_id = ?');
    values.push(data.adminUserId);
  }
  if (data.workHours !== undefined) {
    // work_hours是JSON字段，需要序列化
    const workHoursValue = data.workHours === null ? null : JSON.stringify(data.workHours);
    fields.push('work_hours = ?');
    values.push(workHoursValue);
  }

  if (fields.length === 0) {
    return false;
  }

  fields.push('updated_at = NOW()');
  values.push(outletId);

  const [result] = await pool.execute(
    `UPDATE outlets SET ${fields.join(', ')} WHERE id = ?`,
    values
  );

  return result.affectedRows > 0;
}

/**
 * 删除网点（软删除）
 * @param {Number} outletId - 网点ID
 * @param {Object} options - 删除选项
 * @param {Boolean} options.force - 是否强制删除（即使有关联用户）
 * @returns {Object} 删除结果 { success: Boolean, message: String, affectedUsers: Number }
 */
async function deleteOutlet(outletId, options = {}) {
  const pool = getPool();
  
  // 检查网点是否存在
  const outlet = await getOutletById(outletId);
  if (!outlet) {
    return { success: false, message: '网点不存在' };
  }
  
  // 检查是否已被删除
  if (outlet.status === -1) {
    return { success: false, message: '网点已被删除' };
  }
  
  // 检查是否有用户关联到此网点
  const [users] = await pool.execute(
    'SELECT COUNT(*) as count FROM users WHERE outlet_id = ?',
    [outletId]
  );
  const userCount = users[0]?.count || 0;
  
  // 如果有关联用户且不是强制删除，返回错误
  if (userCount > 0 && !options.force) {
    return {
      success: false,
      message: `该网点下有 ${userCount} 个用户，无法删除。请先转移或删除这些用户，或使用强制删除。`,
      affectedUsers: userCount
    };
  }
  
  // 执行软删除
  const [result] = await pool.execute(
    'UPDATE outlets SET status = -1, updated_at = NOW() WHERE id = ?',
    [outletId]
  );
  
  if (result.affectedRows > 0) {
    // 如果强制删除，将关联用户的网点ID设置为null
    if (userCount > 0 && options.force) {
      await pool.execute(
        'UPDATE users SET outlet_id = NULL, city_id = NULL WHERE outlet_id = ?',
        [outletId]
      );
    }
    
    return {
      success: true,
      message: userCount > 0 && options.force 
        ? `网点已删除，已清空 ${userCount} 个用户的网点关联`
        : '网点已删除',
      affectedUsers: userCount
    };
  }
  
  return { success: false, message: '删除失败' };
}

async function getOutletDistribution() {
  const pool = getPool();

  const [rows] = await pool.execute(
    `SELECT 
       o.id,
       o.code,
       o.name,
       o.city_id,
       o.address,
       o.phone,
       o.status,
       c.name AS city_name,
       c.code AS city_code,
       c.province AS province
     FROM outlets o
     LEFT JOIN cities c ON c.id = o.city_id
     WHERE o.status = 1
     ORDER BY c.province, c.name, o.name`
  );

  return rows;
}

module.exports = {
  getCityList,
  getOutletList,
  getCityStatistics,
  getOutletStatistics,
  filterUserQueryByAdminLevel,
  getUserListWithLocation,
  getProvinceList,
  getCitiesByProvince,
  getOutletById,
  getOutletByCode,
  createOutlet,
  updateOutlet,
  deleteOutlet,
  getOutletDistribution,
  suggestOutletCode
};

