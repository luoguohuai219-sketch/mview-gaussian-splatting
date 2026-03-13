const mysql = require('mysql2/promise');
const Logger = require('./logger');

function buildConnectionOptions() {
  return {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || '3d_album'
  };
}

async function columnExists(connection, table, column) {
  const [rows] = await connection.query(
    `SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [table, column]
  );
  return rows.length > 0;
}

async function ensureColumn(connection, table, column, definition) {
  if (await columnExists(connection, table, column)) {
    return;
  }
  await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
  Logger.info(`数据库列已添加: ${table}.${column}`);
}

async function ensureIndex(connection, table, indexName, definition) {
  const [rows] = await connection.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [indexName]);
  if (rows.length > 0) {
    return;
  }
  await connection.query(`ALTER TABLE \`${table}\` ADD INDEX \`${indexName}\` ${definition}`);
  Logger.info(`数据库索引已添加: ${table}.${indexName}`);
}

async function tableExists(connection, table) {
  const [rows] = await connection.query(
    `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1`,
    [table]
  );
  return rows.length > 0;
}

async function ensureAuthSchema(connection) {
  await ensureColumn(
    connection,
    'users',
    'role',
    "`role` TINYINT DEFAULT 0 COMMENT '用户角色：0=普通用户，1=管理员'"
  );
  await ensureColumn(
    connection,
    'users',
    'status',
    "`status` TINYINT DEFAULT 1 COMMENT '用户状态：1=正常，0=禁用'"
  );
  await ensureColumn(
    connection,
    'users',
    'password',
    "`password` VARCHAR(255) DEFAULT NULL COMMENT '密码哈希（用于系统账号等密码登录）'"
  );

  await connection.query(
    `CREATE TABLE IF NOT EXISTS sessions (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      user_id BIGINT,
      session_key VARCHAR(100) NOT NULL UNIQUE COMMENT '会话键（如：sms:phone 或 token:jwt）',
      session_value TEXT COMMENT '会话值（验证码、Token等）',
      expires_at DATETIME NOT NULL COMMENT '过期时间',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_session_key (session_key),
      INDEX idx_user_id (user_id),
      INDEX idx_expires_at (expires_at),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会话表：存储验证码、Token等'`
  );
}

async function ensureMembershipSchema(connection) {
  await ensureColumn(
    connection,
    'users',
    'membership_level',
    "`membership_level` TINYINT DEFAULT 1 COMMENT '会员等级：1=标准版，2=高级版，3=专业版'"
  );
  await ensureColumn(
    connection,
    'users',
    'membership_expires_at',
    "`membership_expires_at` DATETIME DEFAULT NULL COMMENT '会员到期时间'"
  );
  await ensureColumn(
    connection,
    'users',
    'auto_renew_enabled',
    "`auto_renew_enabled` BOOLEAN DEFAULT FALSE COMMENT '是否开启自动续费'"
  );
  await ensureColumn(
    connection,
    'users',
    'auto_renew_duration',
    "`auto_renew_duration` TINYINT DEFAULT 1 COMMENT '自动续费时长：1=月付，12=年付'"
  );
  await ensureColumn(
    connection,
    'users',
    'last_renewal_notification_at',
    "`last_renewal_notification_at` DATETIME DEFAULT NULL COMMENT '最后一次续费提醒时间'"
  );

  await connection.query(
    `CREATE TABLE IF NOT EXISTS membership_levels (
      id TINYINT PRIMARY KEY AUTO_INCREMENT,
      level TINYINT NOT NULL UNIQUE COMMENT '等级编号：1=标准版，2=高级版，3=专业版',
      name VARCHAR(50) NOT NULL COMMENT '等级名称',
      storage_quota BIGINT NOT NULL COMMENT '存储配额（字节）',
      max_file_size BIGINT DEFAULT 524288000 COMMENT '单文件最大大小（字节），默认500MB',
      features JSON COMMENT '功能列表',
      price_monthly DECIMAL(10,2) DEFAULT 0 COMMENT '月费价格',
      price_yearly DECIMAL(10,2) DEFAULT 0 COMMENT '年费价格',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员等级表'`
  );

  // 确保会员等级表有积分兑换相关字段（必须在插入数据之前）
  await ensureColumn(
    connection,
    'membership_levels',
    'points_cost_monthly',
    "`points_cost_monthly` INT DEFAULT 0 COMMENT '积分兑换月费'"
  );
  await ensureColumn(
    connection,
    'membership_levels',
    'points_cost_yearly',
    "`points_cost_yearly` INT DEFAULT 0 COMMENT '积分兑换年费'"
  );
  await ensureColumn(
    connection,
    'membership_levels',
    'is_free_eligible',
    "`is_free_eligible` BOOLEAN DEFAULT FALSE COMMENT '是否可通过任务免费获得'"
  );

  const defaultLevels = [
    {
      level: 1,
      name: '标准版',
      storageQuota: 5 * 1024 * 1024 * 1024, // 5GB阿里云存储
      maxFileSize: 20 * 1024 * 1024, // 20MB
      features: '["普通存储", "解算速度：正常通道", "模型精度：普通质量", "每月1次图生模型", "每月1次视频生成模型"]',
      priceMonthly: 9.9,
      priceYearly: 95.04, // 9.9 × 12 × 0.8 (年付8折)
      pointsCostMonthly: 990, // 9.9 × 100
      pointsCostYearly: 9504, // 95.04 × 100
      isFreeEligible: false
    },
    {
      level: 2,
      name: '高级版',
      storageQuota: 10 * 1024 * 1024 * 1024, // 10GB阿里云专属存储
      maxFileSize: 50 * 1024 * 1024, // 50MB
      features: '["专业存储", "解算速度：高速通道", "模型精度：高质量", "每月5次图生模型", "每月5次视频生成模型"]',
      priceMonthly: 29.9,
      priceYearly: 287.04, // 29.9 × 12 × 0.8 (年付8折)
      pointsCostMonthly: 2990, // 29.9 × 100
      pointsCostYearly: 28704, // 287.04 × 100
      isFreeEligible: false
    },
    {
      level: 3,
      name: '专业版',
      storageQuota: 10 * 1024 * 1024 * 1024, // 10GB
      maxFileSize: 100 * 1024 * 1024, // 100MB
      features: '["专业存储", "解算速度：急速优先通道", "模型精度：终极质量", "每月10次图生模型", "每月10次视频生成模型", "专业扫描2次"]',
      priceMonthly: 99.9,
      priceYearly: 959.04, // 99.9 × 12 × 0.8 (年付8折)
      pointsCostMonthly: 9990, // 99.9 × 100
      pointsCostYearly: 95904, // 959.04 × 100
      isFreeEligible: false
    }
  ];
  
  // 删除体验版（level 0）和旗舰版（level 4）
  try {
    await connection.query('DELETE FROM membership_levels WHERE level = 0 OR level = 4');
  } catch (error) {
    Logger.warn('Failed to delete old membership levels', { error: error.message });
  }
  
  // 将level 0的用户迁移到level 1（标准版）
  try {
    await connection.query('UPDATE users SET membership_level = 1 WHERE membership_level = 0');
  } catch (error) {
    Logger.warn('Failed to migrate users from level 0 to level 1', { error: error.message });
  }

  for (const level of defaultLevels) {
    await connection.query(
      `INSERT INTO membership_levels (level, name, storage_quota, max_file_size, features, price_monthly, price_yearly, points_cost_monthly, points_cost_yearly, is_free_eligible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         storage_quota = VALUES(storage_quota),
         max_file_size = VALUES(max_file_size),
         features = VALUES(features),
         price_monthly = VALUES(price_monthly),
         price_yearly = VALUES(price_yearly),
         points_cost_monthly = VALUES(points_cost_monthly),
         points_cost_yearly = VALUES(points_cost_yearly),
         is_free_eligible = VALUES(is_free_eligible)`,
      [
        level.level,
        level.name,
        level.storageQuota,
        level.maxFileSize,
        level.features,
        level.priceMonthly,
        level.priceYearly,
        level.pointsCostMonthly,
        level.pointsCostYearly,
        level.isFreeEligible
      ]
    );
  }

  await connection.query(
    `CREATE TABLE IF NOT EXISTS membership_benefits (
      id INT PRIMARY KEY AUTO_INCREMENT,
      level_id TINYINT NOT NULL COMMENT '会员等级ID',
      benefit_key VARCHAR(50) NOT NULL COMMENT '权益标识',
      benefit_name VARCHAR(100) NOT NULL COMMENT '权益名称',
      benefit_desc TEXT COMMENT '权益描述',
      enabled BOOLEAN DEFAULT TRUE COMMENT '是否启用',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (level_id) REFERENCES membership_levels(id) ON DELETE CASCADE,
      INDEX idx_level_id (level_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员权益表'`
  );

  try {
    await connection.query(
      `ALTER TABLE membership_benefits ADD UNIQUE KEY uniq_level_benefit (level_id, benefit_key)`
    );
  } catch (error) {
    if (error.code !== 'ER_DUP_KEYNAME') {
      throw error;
    }
  }

  const [levelRows] = await connection.query(
    `SELECT id, level FROM membership_levels`
  );
  const levelIdMap = new Map(levelRows.map(row => [row.level, row.id]));

  const benefits = [
    { level: 1, key: 'standard_storage', name: '标准存储', desc: '5GB存储空间' },
    { level: 1, key: 'unlimited_share', name: '无限分享', desc: '无限制分享次数' },
    { level: 1, key: 'basic_3d_view', name: '3D查看', desc: '支持PLY和Marmoset文件查看' },
    { level: 1, key: 'custom_thumbnail', name: '自定义缩略图', desc: '自定义文件缩略图' },
    { level: 1, key: 'folder_management', name: '文件夹管理', desc: '文件夹管理功能' },
    { level: 2, key: 'advanced_storage', name: '高级存储', desc: '10GB存储空间' },
    { level: 2, key: 'unlimited_share_pro', name: '无限分享', desc: '无限制分享次数' },
    { level: 2, key: 'advanced_3d', name: '高级3D功能', desc: '高级3D查看功能' },
    { level: 2, key: 'batch_operations', name: '批量操作', desc: '批量文件操作' },
    { level: 2, key: 'priority_support', name: '优先客服支持', desc: '优先客服支持' },
    { level: 3, key: 'professional_storage', name: '专业存储', desc: '20GB存储空间' },
    { level: 3, key: 'unlimited_share_professional', name: '无限分享', desc: '无限制分享次数' },
    { level: 3, key: 'all_features', name: '全部功能', desc: '解锁所有高级功能' },
    { level: 3, key: 'api_access', name: 'API访问', desc: 'API访问（限制）' },
    { level: 3, key: 'dedicated_support', name: '专属客服支持', desc: '专属客服支持' },
    { level: 3, key: 'data_statistics', name: '数据统计', desc: '数据统计功能' }
  ];

  for (const benefit of benefits) {
    const levelId = levelIdMap.get(benefit.level);
    if (!levelId) {
      continue;
    }
    await connection.query(
      `INSERT INTO membership_benefits (level_id, benefit_key, benefit_name, benefit_desc)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         benefit_name = VALUES(benefit_name),
         benefit_desc = VALUES(benefit_desc)`,
      [levelId, benefit.key, benefit.name, benefit.desc]
    );
  }

  await connection.query(
    `CREATE TABLE IF NOT EXISTS membership_upgrades (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      user_id BIGINT NOT NULL COMMENT '用户ID',
      from_level TINYINT DEFAULT 1 COMMENT '原等级',
      to_level TINYINT NOT NULL COMMENT '目标等级',
      duration_months INT NOT NULL COMMENT '时长（月）',
      payment_amount DECIMAL(10,2) DEFAULT 0 COMMENT '支付金额',
      payment_method VARCHAR(50) COMMENT '支付方式',
      transaction_id VARCHAR(100) COMMENT '交易ID',
      expires_at DATETIME NOT NULL COMMENT '到期时间',
      status TINYINT DEFAULT 0 COMMENT '状态：0=待支付，1=已支付，2=已取消',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_user_id (user_id),
      INDEX idx_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员升级记录表'`
  );

  await connection.query(`UPDATE users SET membership_level = 1 WHERE membership_level IS NULL OR membership_level = 0`);
}

async function ensureAssetProcessingSchema(connection) {
  await ensureColumn(
    connection,
    'assets',
    'processing_status',
    "`processing_status` TINYINT DEFAULT 0 COMMENT '处理状态：0=已就绪, 1=待处理, 2=处理中, 3=已处理'"
  );
  await ensureColumn(
    connection,
    'assets',
    'processing_source',
    "`processing_source` TINYINT DEFAULT 0 COMMENT '处理来源：0=用户直接, 1=用户待处理, 2=网点上传, 3=管理员成品'"
  );
  await ensureColumn(
    connection,
    'assets',
    'processing_notes',
    "`processing_notes` VARCHAR(255) DEFAULT NULL COMMENT '处理备注'"
  );
  await ensureColumn(
    connection,
    'assets',
    'last_processed_by',
    "`last_processed_by` BIGINT DEFAULT NULL COMMENT '最后处理人ID'"
  );
  await ensureColumn(
    connection,
    'assets',
    'processed_at',
    "`processed_at` DATETIME DEFAULT NULL COMMENT '处理完成时间'"
  );
  await ensureColumn(
    connection,
    'assets',
    'processing_updated_at',
    "`processing_updated_at` DATETIME DEFAULT NULL COMMENT '处理信息更新时间'"
  );

  await ensureIndex(connection, 'assets', 'idx_processing_status', '(processing_status)');
  await ensureIndex(connection, 'assets', 'idx_processing_source', '(processing_source)');

  const [constraints] = await connection.query(
    `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assets' AND CONSTRAINT_NAME = 'fk_assets_last_processed_by'`
  );
  if (constraints.length === 0) {
    try {
      await connection.query(
        `ALTER TABLE assets ADD CONSTRAINT fk_assets_last_processed_by FOREIGN KEY (last_processed_by) REFERENCES users(id) ON DELETE SET NULL`
      );
      Logger.info('数据库外键已添加: assets.fk_assets_last_processed_by');
    } catch (error) {
      if (error.code !== 'ER_CANNOT_ADD_FOREIGN' && error.code !== 'ER_DUP_KEYNAME') {
        throw error;
      }
      Logger.warn('数据库外键创建忽略', { error: error.message });
    }
  }
}

// 默认案例文件表：首次登录用户可见的示例资产
async function ensureDefaultCaseAssetsSchema(connection) {
  if (!(await tableExists(connection, 'default_case_assets'))) {
    Logger.info('创建 default_case_assets 表');
    await connection.query(`
      CREATE TABLE default_case_assets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        asset_id BIGINT NOT NULL COMMENT '资产ID',
        sort_order INT DEFAULT 0 COMMENT '展示顺序，越小越靠前',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_asset_id (asset_id),
        INDEX idx_sort_order (sort_order),
        FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='默认案例文件（新用户首次可见）'
    `);
  }
}

// 用户隐藏的案例资产表：用户选择「不再显示」后持久化
async function ensureUserDismissedCaseAssetsSchema(connection) {
  if (!(await tableExists(connection, 'user_dismissed_case_assets'))) {
    Logger.info('创建 user_dismissed_case_assets 表');
    await connection.query(`
      CREATE TABLE user_dismissed_case_assets (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        asset_id BIGINT NOT NULL COMMENT '案例资产ID',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_asset (user_id, asset_id),
        INDEX idx_user_id (user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户已隐藏的案例资产（不再显示）'
    `);
    Logger.info('user_dismissed_case_assets 表创建成功');
  }
}

async function ensureUserStatsSchema(connection) {
  // 确保 user_stats 表存在
  if (!(await tableExists(connection, 'user_stats'))) {
    Logger.info('创建 user_stats 表');
    await connection.query(`
      CREATE TABLE user_stats (
        user_id BIGINT PRIMARY KEY,
        total_online_time INT DEFAULT 0 COMMENT '总在线时长（秒）',
        today_online_time INT DEFAULT 0 COMMENT '今日在线时长（秒）',
        week_online_time INT DEFAULT 0 COMMENT '本周在线时长（秒）',
        month_online_time INT DEFAULT 0 COMMENT '本月在线时长（秒）',
        
        total_share_count INT DEFAULT 0 COMMENT '总分享次数',
        today_share_count INT DEFAULT 0 COMMENT '今日分享次数',
        week_share_count INT DEFAULT 0 COMMENT '本周分享次数',
        month_share_count INT DEFAULT 0 COMMENT '本月分享次数',
        
        total_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '累计消费金额',
        today_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '今日消费金额',
        week_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '本周消费金额',
        month_consumption DECIMAL(10,2) DEFAULT 0 COMMENT '本月消费金额',
        
        last_active_at DATETIME DEFAULT NULL COMMENT '最后活跃时间',
        stats_updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '统计更新时间',
        
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户统计数据'
    `);
    Logger.info('user_stats 表创建成功');
  }
  
  // 添加索引
  await ensureIndex(connection, 'user_stats', 'idx_user_stats_online_time', '(total_online_time)');
  await ensureIndex(connection, 'user_stats', 'idx_user_stats_share_count', '(total_share_count)');
  await ensureIndex(connection, 'user_stats', 'idx_user_stats_consumption', '(total_consumption)');
  await ensureIndex(connection, 'user_stats', 'idx_user_stats_last_active', '(last_active_at)');
}

async function ensurePointsSystemSchema(connection) {
  // 确保用户表有积分相关字段
  await ensureColumn(
    connection,
    'users',
    'points',
    "`points` INT DEFAULT 0 COMMENT '积分'"
  );
  await ensureColumn(
    connection,
    'users',
    'total_points_earned',
    "`total_points_earned` INT DEFAULT 0 COMMENT '累计获得积分'"
  );
  await ensureColumn(
    connection,
    'users',
    'total_points_spent',
    "`total_points_spent` INT DEFAULT 0 COMMENT '累计消耗积分'"
  );
  await ensureColumn(
    connection,
    'users',
    'checkin_streak',
    "`checkin_streak` INT DEFAULT 0 COMMENT '连续签到天数'"
  );
  await ensureColumn(
    connection,
    'users',
    'last_checkin_date',
    "`last_checkin_date` DATE COMMENT '最后签到日期'"
  );

  // 确保会员等级表有积分兑换相关字段
  await ensureColumn(
    connection,
    'membership_levels',
    'points_cost_monthly',
    "`points_cost_monthly` INT DEFAULT 0 COMMENT '积分兑换月费'"
  );
  await ensureColumn(
    connection,
    'membership_levels',
    'points_cost_yearly',
    "`points_cost_yearly` INT DEFAULT 0 COMMENT '积分兑换年费'"
  );
  await ensureColumn(
    connection,
    'membership_levels',
    'is_free_eligible',
    "`is_free_eligible` BOOLEAN DEFAULT FALSE COMMENT '是否可通过任务免费获得'"
  );

  // 创建积分记录表
  if (!(await tableExists(connection, 'points_history'))) {
    await connection.query(`
      CREATE TABLE points_history (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        points INT NOT NULL COMMENT '积分变动（正数为获得，负数为消耗）',
        type VARCHAR(50) NOT NULL COMMENT '类型：register, task, referral, exchange, checkin, etc.',
        description VARCHAR(200) COMMENT '描述',
        related_id BIGINT COMMENT '关联ID（如任务ID、推荐ID等）',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user_id (user_id),
        INDEX idx_type (type),
        INDEX idx_created_at (created_at),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='积分记录表'
    `);
    Logger.info('points_history 表创建成功');
  }

  // 创建任务表
  if (!(await tableExists(connection, 'tasks'))) {
    await connection.query(`
      CREATE TABLE tasks (
        id INT PRIMARY KEY AUTO_INCREMENT,
        task_key VARCHAR(50) NOT NULL UNIQUE COMMENT '任务标识',
        task_name VARCHAR(100) NOT NULL COMMENT '任务名称',
        task_type VARCHAR(50) NOT NULL COMMENT '类型：daily, growth, limited, newbie',
        description TEXT COMMENT '任务描述',
        points_reward INT NOT NULL COMMENT '积分奖励',
        condition_type VARCHAR(50) COMMENT '条件类型：count, duration, etc.',
        condition_value BIGINT COMMENT '条件值（使用BIGINT支持大数值如存储空间）',
        max_times INT DEFAULT 1 COMMENT '最大完成次数（0为无限制，daily类型按天计算）',
        enabled BOOLEAN DEFAULT TRUE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_task_type (task_type),
        INDEX idx_enabled (enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='任务表'
    `);
    Logger.info('tasks 表创建成功');
  }

  // 插入默认任务数据
  const defaultTasks = [
    // 每日任务
    { key: 'daily_checkin', name: '每日签到', type: 'daily', desc: '每天签到可获得10积分', points: 10, condition: 'count', value: 1, max: 1 },
    { key: 'daily_upload', name: '每日上传', type: 'daily', desc: '每天上传文件可获得5积分，最多3次', points: 5, condition: 'count', value: 1, max: 3 },
    { key: 'daily_share', name: '每日分享', type: 'daily', desc: '每天分享文件可获得5积分，最多3次', points: 5, condition: 'count', value: 1, max: 3 },
    { key: 'daily_browse', name: '每日浏览', type: 'daily', desc: '每天浏览3D模型可获得2积分，最多5次', points: 2, condition: 'count', value: 1, max: 5 },
    { key: 'daily_add_friend', name: '每日添加好友', type: 'daily', desc: '每天添加好友可获得10积分，最多1次', points: 10, condition: 'count', value: 1, max: 1 },
    // 成长任务
    { key: 'growth_upload_10', name: '上传10个文件', type: 'growth', desc: '累计上传10个文件', points: 50, condition: 'count', value: 10, max: 1 },
    { key: 'growth_upload_50', name: '上传50个文件', type: 'growth', desc: '累计上传50个文件', points: 200, condition: 'count', value: 50, max: 1 },
    { key: 'growth_upload_100', name: '上传100个文件', type: 'growth', desc: '累计上传100个文件', points: 500, condition: 'count', value: 100, max: 1 },
    { key: 'growth_share_10', name: '分享10次', type: 'growth', desc: '累计分享10次', points: 50, condition: 'count', value: 10, max: 1 },
    { key: 'growth_share_50', name: '分享50次', type: 'growth', desc: '累计分享50次', points: 200, condition: 'count', value: 50, max: 1 },
    { key: 'growth_share_100', name: '分享100次', type: 'growth', desc: '累计分享100次', points: 500, condition: 'count', value: 100, max: 1 },
    { key: 'growth_friend_5', name: '添加5个好友', type: 'growth', desc: '累计添加5个好友', points: 50, condition: 'count', value: 5, max: 1 },
    { key: 'growth_friend_10', name: '添加10个好友', type: 'growth', desc: '累计添加10个好友', points: 200, condition: 'count', value: 10, max: 1 },
    { key: 'growth_friend_20', name: '添加20个好友', type: 'growth', desc: '累计添加20个好友', points: 500, condition: 'count', value: 20, max: 1 },
    { key: 'growth_storage_1gb', name: '使用1GB存储', type: 'growth', desc: '累计使用1GB存储空间', points: 50, condition: 'count', value: 1073741824, max: 1 },
    { key: 'growth_storage_5gb', name: '使用5GB存储', type: 'growth', desc: '累计使用5GB存储空间', points: 200, condition: 'count', value: 5368709120, max: 1 },
    { key: 'growth_storage_10gb', name: '使用10GB存储', type: 'growth', desc: '累计使用10GB存储空间', points: 500, condition: 'count', value: 10737418240, max: 1 },
    // 新手任务
    { key: 'newbie_register', name: '注册账号', type: 'newbie', desc: '注册账号可获得100积分', points: 100, condition: 'count', value: 1, max: 1 },
    { key: 'newbie_profile', name: '完善资料', type: 'newbie', desc: '设置头像和昵称可获得50积分', points: 50, condition: 'count', value: 1, max: 1 },
    { key: 'newbie_upload', name: '首次上传', type: 'newbie', desc: '首次上传文件可获得50积分', points: 50, condition: 'count', value: 1, max: 1 },
    { key: 'newbie_share', name: '首次分享', type: 'newbie', desc: '首次分享文件可获得50积分', points: 50, condition: 'count', value: 1, max: 1 },
    { key: 'newbie_friend', name: '首次添加好友', type: 'newbie', desc: '首次添加好友可获得50积分', points: 50, condition: 'count', value: 1, max: 1 }
  ];

  for (const task of defaultTasks) {
    await connection.query(
      `INSERT INTO tasks (task_key, task_name, task_type, description, points_reward, condition_type, condition_value, max_times, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE)
       ON DUPLICATE KEY UPDATE
         task_name = VALUES(task_name),
         description = VALUES(description),
         points_reward = VALUES(points_reward),
         condition_type = VALUES(condition_type),
         condition_value = VALUES(condition_value),
         max_times = VALUES(max_times)`,
      [task.key, task.name, task.type, task.desc, task.points, task.condition, task.value, task.max]
    );
  }

  // 创建任务完成记录表
  if (!(await tableExists(connection, 'task_completions'))) {
    await connection.query(`
      CREATE TABLE task_completions (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        task_id INT NOT NULL COMMENT '任务ID',
        completed_count INT DEFAULT 1 COMMENT '完成次数',
        completed_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '完成时间',
        points_awarded INT NOT NULL COMMENT '获得的积分',
        INDEX idx_user_id (user_id),
        INDEX idx_task_id (task_id),
        INDEX idx_completed_at (completed_at),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='任务完成记录表'
    `);
    Logger.info('task_completions 表创建成功');
  }

  // 创建签到记录表
  if (!(await tableExists(connection, 'checkins'))) {
    await connection.query(`
      CREATE TABLE checkins (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        checkin_date DATE NOT NULL COMMENT '签到日期',
        points_awarded INT NOT NULL COMMENT '获得的积分',
        consecutive_days INT DEFAULT 1 COMMENT '连续签到天数',
        bonus_points INT DEFAULT 0 COMMENT '额外奖励积分',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_date (user_id, checkin_date),
        INDEX idx_user_id (user_id),
        INDEX idx_checkin_date (checkin_date),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='签到记录表'
    `);
    Logger.info('checkins 表创建成功');
  }

  // 创建积分兑换表
  if (!(await tableExists(connection, 'point_exchanges'))) {
    await connection.query(`
      CREATE TABLE point_exchanges (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        exchange_type VARCHAR(50) NOT NULL COMMENT '兑换类型：membership, storage, feature',
        exchange_item VARCHAR(100) NOT NULL COMMENT '兑换项目',
        points_cost INT NOT NULL COMMENT '消耗积分',
        duration INT COMMENT '时长（月）',
        amount BIGINT COMMENT '数量（如存储空间字节数）',
        status TINYINT DEFAULT 0 COMMENT '状态：0=待处理，1=已生效，2=已过期',
        expires_at DATETIME COMMENT '到期时间',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user_id (user_id),
        INDEX idx_status (status),
        INDEX idx_expires_at (expires_at),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='积分兑换表'
    `);
    Logger.info('point_exchanges 表创建成功');
  }

  // 创建支付记录表
  if (!(await tableExists(connection, 'payments'))) {
    await connection.query(`
      CREATE TABLE payments (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        membership_level TINYINT NOT NULL COMMENT '会员等级',
        amount DECIMAL(10,2) NOT NULL COMMENT '支付金额',
        points_deduction INT DEFAULT 0 COMMENT '积分抵扣',
        points_deduction_amount DECIMAL(10,2) DEFAULT 0 COMMENT '积分抵扣金额',
        payment_method VARCHAR(50) COMMENT '支付方式：wechat, alipay',
        transaction_id VARCHAR(100) COMMENT '交易ID',
        status TINYINT DEFAULT 0 COMMENT '状态：0=待支付，1=已支付，2=已取消，3=已退款',
        duration_months INT NOT NULL COMMENT '时长（月）',
        expires_at DATETIME COMMENT '到期时间',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_user_id (user_id),
        INDEX idx_status (status),
        INDEX idx_transaction_id (transaction_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付记录表'
    `);
    Logger.info('payments 表创建成功');
  }

  // 更新会员等级表，确保积分兑换价格正确（如果字段已存在）
  try {
    await connection.query(`
      UPDATE membership_levels SET 
        points_cost_monthly = 500,
        points_cost_yearly = 5000,
        is_free_eligible = TRUE
      WHERE level = 1
    `);
    
    await connection.query(`
      UPDATE membership_levels SET 
        points_cost_monthly = 1000,
        points_cost_yearly = 10000,
        is_free_eligible = FALSE
      WHERE level = 2
    `);
    
    await connection.query(`
      UPDATE membership_levels SET 
        points_cost_monthly = 2000,
        points_cost_yearly = 20000,
        is_free_eligible = FALSE
      WHERE level = 3
    `);
  } catch (error) {
    // 如果字段还不存在，忽略错误（会在ensureMembershipSchema中处理）
    Logger.warn('Failed to update membership levels points cost', { error: error.message });
  }
}

async function ensureOrderSystemSchema(connection) {
  // 创建 orders 表
  if (!(await tableExists(connection, 'orders'))) {
    await connection.query(`
      CREATE TABLE orders (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        order_no VARCHAR(32) NOT NULL UNIQUE COMMENT '订单编号（唯一）',
        user_id BIGINT NOT NULL COMMENT '用户ID',
        
        -- 订单类型和商品信息
        order_type TINYINT NOT NULL DEFAULT 1 COMMENT '订单类型：1=会员购买，2=存储扩容，3=服务购买',
        product_type VARCHAR(50) NOT NULL COMMENT '商品类型：membership/storage/service',
        product_id BIGINT COMMENT '商品ID（如会员等级ID）',
        product_name VARCHAR(200) NOT NULL COMMENT '商品名称',
        product_desc TEXT COMMENT '商品描述',
        quantity INT DEFAULT 1 COMMENT '数量',
        
        -- 价格信息
        original_price DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT '原价',
        discount_amount DECIMAL(10,2) DEFAULT 0.00 COMMENT '优惠金额',
        points_deduction INT DEFAULT 0 COMMENT '积分抵扣数量',
        points_deduction_amount DECIMAL(10,2) DEFAULT 0.00 COMMENT '积分抵扣金额',
        final_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT '最终支付金额',
        
        -- 订单状态
        status TINYINT NOT NULL DEFAULT 0 COMMENT '订单状态：0=待支付，1=已支付，2=已完成，3=已取消，4=已退款',
        
        -- 支付信息
        payment_method VARCHAR(50) COMMENT '支付方式：wechat/alipay/points/free',
        transaction_id VARCHAR(100) COMMENT '交易ID',
        paid_at DATETIME COMMENT '支付时间',
        
        -- 订单时间
        expires_at DATETIME COMMENT '订单过期时间（待支付订单）',
        completed_at DATETIME COMMENT '完成时间',
        cancelled_at DATETIME COMMENT '取消时间',
        
        -- 订单备注
        remark TEXT COMMENT '订单备注',
        cancel_reason VARCHAR(500) COMMENT '取消原因',
        
        -- 网点拍摄订单相关
        source_asset_count INT DEFAULT 0 COMMENT '源素材数量（网点上传）',
        result_asset_id BIGINT DEFAULT NULL COMMENT '生成结果资产ID（完成后）',
        
        -- 时间戳
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
        
        INDEX idx_user_id (user_id),
        INDEX idx_order_no (order_no),
        INDEX idx_status (status),
        INDEX idx_created_at (created_at),
        INDEX idx_order_type (order_type),
        INDEX idx_result_asset (result_asset_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单表'
    `);
    Logger.info('订单表 orders 已创建');
  }
  
  // 为已存在的 orders 表添加新字段
  await ensureColumn(
    connection,
    'orders',
    'source_asset_count',
    "`source_asset_count` INT DEFAULT 0 COMMENT '源素材数量（网点上传）'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'result_asset_id',
    "`result_asset_id` BIGINT DEFAULT NULL COMMENT '生成结果资产ID（完成后）'"
  );
  
  // 添加删除时间字段（软删除）
  await ensureColumn(
    connection,
    'orders',
    'deleted_at',
    "`deleted_at` DATETIME DEFAULT NULL COMMENT '删除时间（软删除）'"
  );
  
  // 添加退款时间字段
  await ensureColumn(
    connection,
    'orders',
    'refunded_at',
    "`refunded_at` DATETIME DEFAULT NULL COMMENT '退款时间'"
  );
  
  // 添加退款申请时间字段
  await ensureColumn(
    connection,
    'orders',
    'refund_requested_at',
    "`refund_requested_at` DATETIME DEFAULT NULL COMMENT '退款申请时间'"
  );
  
  // 添加退款前状态字段（用于拒绝退款时恢复状态）
  await ensureColumn(
    connection,
    'orders',
    'status_before_refund',
    "`status_before_refund` TINYINT DEFAULT NULL COMMENT '退款前的订单状态'"
  );
  
  // 添加网点确认时间字段（网点管理员确认用户已拍摄）
  await ensureColumn(
    connection,
    'orders',
    'confirmed_at',
    "`confirmed_at` DATETIME DEFAULT NULL COMMENT '网点确认时间（用户已拍摄）'"
  );
  
  // 添加索引
  await ensureIndex(
    connection,
    'orders',
    'idx_result_asset',
    '(result_asset_id)'
  );
  
  // 为 assets 表添加订单关联字段
  await ensureColumn(
    connection,
    'assets',
    'order_no',
    "`order_no` VARCHAR(32) DEFAULT NULL COMMENT '关联订单号'"
  );
  
  await ensureColumn(
    connection,
    'assets',
    'is_order_source',
    "`is_order_source` TINYINT(1) DEFAULT 0 COMMENT '是否为订单源素材（1=是，用户不可见）'"
  );
  
  // 添加索引
  await ensureIndex(
    connection,
    'assets',
    'idx_order_no',
    '(order_no)'
  );
  
  await ensureIndex(
    connection,
    'assets',
    'idx_is_order_source',
    '(is_order_source)'
  );
  
  // 添加打印成手办订单所需的字段
  await ensureColumn(
    connection,
    'orders',
    'tracking_number',
    "`tracking_number` VARCHAR(100) DEFAULT NULL COMMENT '快递单号'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'shipping_company',
    "`shipping_company` VARCHAR(50) DEFAULT NULL COMMENT '快递公司'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'shipping_address',
    "`shipping_address` TEXT DEFAULT NULL COMMENT '收货地址'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'shipping_phone',
    "`shipping_phone` VARCHAR(20) DEFAULT NULL COMMENT '收货人电话'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'shipping_name',
    "`shipping_name` VARCHAR(50) DEFAULT NULL COMMENT '收货人姓名'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'printed_at',
    "`printed_at` DATETIME DEFAULT NULL COMMENT '打印完成时间'"
  );
  
  await ensureColumn(
    connection,
    'orders',
    'shipped_at',
    "`shipped_at` DATETIME DEFAULT NULL COMMENT '发货时间'"
  );
  
  // 添加源素材下载时间字段（用于跟踪是否已下载）
  await ensureColumn(
    connection,
    'orders',
    'source_downloaded_at',
    "`source_downloaded_at` DATETIME DEFAULT NULL COMMENT '源素材下载时间（管理员下载记录）'"
  );
  
  Logger.info('打印成手办订单字段已添加完成');
}

async function ensureNotificationSchema(connection) {
  // 创建系统通知表
  await connection.query(
    `CREATE TABLE IF NOT EXISTS notifications (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      user_id BIGINT NOT NULL COMMENT '接收用户ID',
      type VARCHAR(50) NOT NULL COMMENT '通知类型：order_completed, order_shipped, points_earned等',
      title VARCHAR(200) NOT NULL COMMENT '通知标题',
      content TEXT COMMENT '通知内容',
      link_type VARCHAR(50) COMMENT '链接类型：order, asset, url等',
      link_id VARCHAR(100) COMMENT '链接ID：订单号、资产ID等',
      is_read TINYINT(1) DEFAULT 0 COMMENT '是否已读：0=未读，1=已读',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
      INDEX idx_user_id (user_id),
      INDEX idx_is_read (is_read),
      INDEX idx_created_at (created_at),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='系统通知表'`
  );
  Logger.info('系统通知表已确保存在');
}

async function ensureBackgroundModelsSchema(connection) {
  // 创建背景模型表
  if (!(await tableExists(connection, 'background_models'))) {
    await connection.query(`
      CREATE TABLE background_models (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        name VARCHAR(200) NOT NULL COMMENT '背景模型名称',
        category VARCHAR(50) COMMENT '分类（如：realistic, anime, movie等）',
        description TEXT COMMENT '描述',
        oss_key VARCHAR(500) NOT NULL COMMENT 'MinIO存储路径',
        thumbnail_url VARCHAR(500) COMMENT '缩略图URL',
        created_by BIGINT COMMENT '创建者ID（管理员）',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        status TINYINT DEFAULT 1 COMMENT '状态：1=启用，0=禁用',
        INDEX idx_category (category),
        INDEX idx_status (status),
        INDEX idx_created_by (created_by)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='背景模型表'
    `);
    Logger.info('background_models 表创建成功');
  }

  // 创建模型组合表
  if (!(await tableExists(connection, 'model_compositions'))) {
    await connection.query(`
      CREATE TABLE model_compositions (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL COMMENT '用户ID',
        asset_id BIGINT NOT NULL COMMENT '主模型资产ID',
        name VARCHAR(200) NOT NULL COMMENT '组合名称',
        composition_data JSON NOT NULL COMMENT '组合数据（包含主模型和背景模型的配置）',
        is_default TINYINT DEFAULT 0 COMMENT '是否为默认组合（每个资产只能有一个默认组合）',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_user_asset (user_id, asset_id),
        INDEX idx_asset_default (asset_id, is_default),
        INDEX idx_user_id (user_id),
        INDEX idx_asset_id (asset_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模型组合表'
    `);
    Logger.info('model_compositions 表创建成功');
  }

  Logger.info('背景模型功能数据库表已确保');

  // 创建背景模型分类表
  if (!(await tableExists(connection, 'background_model_categories'))) {
    await connection.query(`
      CREATE TABLE background_model_categories (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        name VARCHAR(50) NOT NULL COMMENT '分类名称',
        description TEXT COMMENT '分类描述',
        is_hidden TINYINT DEFAULT 0 COMMENT '是否隐藏：1=隐藏（仅管理员可见），0=显示',
        sort_order INT DEFAULT 0 COMMENT '排序权重',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY idx_name (name),
        INDEX idx_hidden (is_hidden),
        INDEX idx_sort (sort_order)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='背景模型分类表'
    `);
    
    // 迁移现有分类数据
    await connection.query(`
      INSERT IGNORE INTO background_model_categories (name)
      SELECT DISTINCT category FROM background_models WHERE category IS NOT NULL AND category != ''
    `);
    
    Logger.info('background_model_categories 表创建成功并已迁移数据');
  } else {
    // 确保 is_hidden 字段存在（针对已有表的情况）
    await ensureColumn(
      connection,
      'background_model_categories',
      'is_hidden',
      "`is_hidden` TINYINT DEFAULT 0 COMMENT '是否隐藏：1=隐藏（仅管理员可见），0=显示'"
    );
  }
}

async function ensureOutletWorkHoursSchema(connection) {
  // 为outlets表添加可预约时间设置字段
  await ensureColumn(
    connection,
    'outlets',
    'work_hours',
    "`work_hours` JSON DEFAULT NULL COMMENT '可预约时间段设置，格式：{\"startHour\":9,\"endHour\":18,\"lunchBreak\":{\"start\":12,\"end\":13},\"timeSlots\":[{\"start\":\"09:00\",\"end\":\"10:00\"},...]}'"
  );
  Logger.info('网点可预约时间字段已添加');
}

async function ensureBananaProTagsSortOrder(connection) {
  if (!(await tableExists(connection, 'banana_pro_template_tags'))) return;
  await ensureColumn(
    connection,
    'banana_pro_template_tags',
    'sort_order',
    "`sort_order` INT DEFAULT 0 COMMENT '排序权重（数字越大越靠前）' AFTER usage_count"
  );
  Logger.info('banana_pro_template_tags.sort_order 已确保');
}

async function ensureTripoConfigSchema(connection) {
  if (!(await tableExists(connection, 'tripo_config'))) {
    await connection.query(`
      CREATE TABLE tripo_config (
        id INT PRIMARY KEY AUTO_INCREMENT,
        email VARCHAR(255) COMMENT 'Tripo 登录邮箱',
        password VARCHAR(500) COMMENT 'Tripo 登录密码（网页自动化用）',
        api_key VARCHAR(500) COMMENT 'Tripo API Key（预留）',
        enabled TINYINT DEFAULT 1,
        use_api TINYINT DEFAULT 0,
        hunyuan_enabled TINYINT DEFAULT 0 COMMENT '是否启用混元自动生成：1=启用，0=禁用',
        hunyuan_secret_id VARCHAR(500) DEFAULT NULL COMMENT '混元3D API SecretId（可选，不填则用 .env.local）',
        hunyuan_secret_key VARCHAR(500) DEFAULT NULL COMMENT '混元3D API SecretKey（可选）',
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Tripo 3D 配置'
    `);
    Logger.info('tripo_config 表创建成功');
  } else {
    await ensureColumn(connection, 'tripo_config', 'hunyuan_enabled', "`hunyuan_enabled` TINYINT DEFAULT 0 COMMENT '是否启用混元自动生成：1=启用，0=禁用'");
    await ensureColumn(connection, 'tripo_config', 'hunyuan_secret_id', "`hunyuan_secret_id` VARCHAR(500) DEFAULT NULL COMMENT '混元3D API SecretId（可选）'");
    await ensureColumn(connection, 'tripo_config', 'hunyuan_secret_key', "`hunyuan_secret_key` VARCHAR(500) DEFAULT NULL COMMENT '混元3D API SecretKey（可选）'");
  }
  // 不再强制 enabled=1，尊重用户保存的勾选状态
}

async function ensurePlazaSchema(connection) {
  if (!(await tableExists(connection, 'plaza_posts'))) {
    await connection.query(`
      CREATE TABLE plaza_posts (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id VARCHAR(64) NOT NULL COMMENT '发布者：用户ID 或 agent_N（智能体）',
        user_name VARCHAR(100) NOT NULL,
        user_avatar VARCHAR(500) DEFAULT NULL,
        title VARCHAR(200) DEFAULT '',
        text TEXT,
        location VARCHAR(200) DEFAULT '',
        privacy ENUM('public','followers','private') DEFAULT 'public',
        category VARCHAR(50) DEFAULT 'recommend',
        media JSON COMMENT '[{type:image|video, url|data:...}]',
        like_count INT DEFAULT 0,
        comment_count INT DEFAULT 0,
        collect_count INT DEFAULT 0,
        source ENUM('manual','agent_tool','admin','scheduled') DEFAULT 'manual' COMMENT '来源',
        agent_id INT NULL COMMENT '智能体ID（user_id=agent_N 时）',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_user_id (user_id),
        INDEX idx_agent_id (agent_id),
        INDEX idx_created_at (created_at),
        INDEX idx_category (category)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='广场笔记'
    `);
    Logger.info('plaza_posts 表创建成功');
  }
  if (!(await tableExists(connection, 'ai_agent_plaza_config'))) {
    await connection.query(`
      CREATE TABLE ai_agent_plaza_config (
        id INT PRIMARY KEY AUTO_INCREMENT,
        agent_id INT NOT NULL UNIQUE,
        can_publish TINYINT DEFAULT 1 COMMENT '是否允许发布笔记',
        auto_publish_enabled TINYINT DEFAULT 0 COMMENT '是否开启自动发布',
        cron_expression VARCHAR(64) NULL COMMENT '如 0 9 * * * 表示每天9点',
        content_source ENUM('template','llm','manual_pool') DEFAULT 'manual_pool',
        content_config JSON COMMENT '根据 content_source 配置',
        last_auto_publish_at DATETIME NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_auto_publish (auto_publish_enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='智能体广场发布配置'
    `);
    Logger.info('ai_agent_plaza_config 表创建成功');
    try {
      await connection.query(`
        ALTER TABLE ai_agent_plaza_config
        ADD CONSTRAINT fk_plaza_config_agent
        FOREIGN KEY (agent_id) REFERENCES ai_agents(id) ON DELETE CASCADE
      `);
    } catch (fkErr) {
      Logger.warn('ai_agent_plaza_config 外键可能已存在或 ai_agents 表未创建', { error: fkErr.message });
    }
  }
}

async function ensureCompanionReportSchema(connection) {
  if (!(await tableExists(connection, 'user_agent_stats_daily'))) {
    await connection.query(`
      CREATE TABLE user_agent_stats_daily (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL,
        agent_id INT NOT NULL,
        stat_date DATE NOT NULL,
        message_count INT DEFAULT 0,
        session_count INT DEFAULT 0,
        total_chars INT DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_agent_date (user_id, agent_id, stat_date),
        INDEX idx_user_date (user_id, stat_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户-智能体日统计'
    `);
    Logger.info('user_agent_stats_daily 表创建成功');
  }
  if (!(await tableExists(connection, 'user_companion_reports'))) {
    await connection.query(`
      CREATE TABLE user_companion_reports (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL,
        period ENUM('week','month') NOT NULL DEFAULT 'week',
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        report_data JSON COMMENT 'topAgents, emotionKeywords, suggestions',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_period (user_id, period, period_start),
        INDEX idx_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='陪伴报告'
    `);
    Logger.info('user_companion_reports 表创建成功');
  }
}

async function ensureAgentUserMemoriesSchema(connection) {
  if (!(await tableExists(connection, 'agent_user_memories'))) {
    await connection.query(`
      CREATE TABLE agent_user_memories (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id BIGINT NOT NULL,
        agent_id INT NOT NULL,
        memory_key VARCHAR(100) NOT NULL COMMENT '如：用户姓名、偏好',
        memory_value TEXT,
        source_message_id BIGINT NULL,
        importance TINYINT NOT NULL DEFAULT 3 COMMENT '重要性 1=琐碎 2=次要 3=普通 4=重要 5=核心',
        source VARCHAR(20) NOT NULL DEFAULT 'inline' COMMENT '来源: inline/deepseek/regex/longterm',
        access_count INT NOT NULL DEFAULT 0 COMMENT '被注入prompt的次数',
        last_accessed_at DATETIME NULL COMMENT '最后一次被注入prompt的时间',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_agent_key (user_id, agent_id, memory_key),
        INDEX idx_user_agent (user_id, agent_id),
        INDEX idx_importance (user_id, agent_id, importance DESC)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户-智能体长期记忆'
    `);
    Logger.info('agent_user_memories 表创建成功');
  }
  // 增量迁移：为已有表添加 importance / source / access_count / last_accessed_at 列
  try {
    const [cols] = await connection.query('SHOW COLUMNS FROM agent_user_memories LIKE ?', ['importance']);
    if (cols.length === 0) {
      await connection.query(`ALTER TABLE agent_user_memories
        ADD COLUMN importance TINYINT NOT NULL DEFAULT 3 COMMENT '重要性 1-5' AFTER source_message_id,
        ADD COLUMN source VARCHAR(20) NOT NULL DEFAULT 'inline' COMMENT '来源' AFTER importance,
        ADD COLUMN access_count INT NOT NULL DEFAULT 0 AFTER source,
        ADD COLUMN last_accessed_at DATETIME NULL AFTER access_count,
        ADD INDEX idx_importance (user_id, agent_id, importance DESC)`);
      Logger.info('agent_user_memories 增量迁移完成（importance/source/access_count/last_accessed_at）');
    }
  } catch (e) {
    if (!e.message.includes('Duplicate')) Logger.warn('agent_user_memories 增量迁移跳过', { error: e.message });
  }

  // 增量迁移：添加 embedding / embedding_model 列（路径 C 语义检索）
  await ensureColumn(
    connection,
    'agent_user_memories',
    'embedding',
    "`embedding` JSON DEFAULT NULL COMMENT '512维向量 (text-embedding-v3)'"
  );
  await ensureColumn(
    connection,
    'agent_user_memories',
    'embedding_model',
    "`embedding_model` VARCHAR(30) DEFAULT NULL COMMENT '生成向量的模型名'"
  );
}

async function ensureUserFollowsSchema(connection) {
  if (!(await tableExists(connection, 'user_follows'))) {
    await connection.query(`
      CREATE TABLE user_follows (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        follower_id BIGINT NOT NULL COMMENT '关注者用户ID',
        followee_type ENUM('user','agent') NOT NULL COMMENT '被关注者类型',
        followee_id BIGINT NOT NULL COMMENT '被关注者ID（用户ID或智能体ID）',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_follow (follower_id, followee_type, followee_id),
        INDEX idx_follower (follower_id),
        INDEX idx_followee (followee_type, followee_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户关注（人+智能体）'
    `);
    Logger.info('user_follows 表创建成功');
  }
}

async function ensureGroupChatSchema(connection) {
  // 为messages表添加group_id字段，支持群聊消息
  await ensureColumn(
    connection,
    'messages',
    'group_id',
    "`group_id` BIGINT DEFAULT NULL COMMENT '群聊ID（如果为NULL则为私聊消息）', INDEX idx_group_id (group_id), FOREIGN KEY (group_id) REFERENCES friend_groups(id) ON DELETE CASCADE"
  );
  Logger.info('群聊消息字段已确保存在');
}

async function ensureDatabaseSchema() {
  // 添加连接超时设置，避免卡住
  const connectionOptions = {
    ...buildConnectionOptions(),
    connectTimeout: 10000, // 10秒超时
    acquireTimeout: 10000
  };
  const connection = await mysql.createConnection(connectionOptions);

  try {
    await ensureAuthSchema(connection);
    await ensureMembershipSchema(connection);
    await ensureAssetProcessingSchema(connection);
    await ensureDefaultCaseAssetsSchema(connection);
    await ensureUserDismissedCaseAssetsSchema(connection);
    await ensureUserStatsSchema(connection);
    await ensurePointsSystemSchema(connection);
    await ensureOrderSystemSchema(connection);
    await ensureNotificationSchema(connection);
    await ensureOutletWorkHoursSchema(connection);
    await ensureBackgroundModelsSchema(connection);
    await ensureGroupChatSchema(connection);
    await ensureTripoConfigSchema(connection);
    await ensureBananaProTagsSortOrder(connection);
    await ensurePlazaSchema(connection);
    await ensureUserFollowsSchema(connection);
    await ensureCompanionReportSchema(connection);
    await ensureAgentUserMemoriesSchema(connection);
  } finally {
    await connection.end();
  }
}

module.exports = {
  ensureDatabaseSchema
};


